#!/usr/bin/env node
'use strict';

/**
 * Validator SQL statis terhadap PostgreSQL.
 *
 * 1. Mengekstrak string SQL (literal & template literal) dari kode runtime memakai parser acorn.
 * 2. Menerjemahkannya dengan services/pg/sqlTranslator (persis seperti runtime DB_ENGINE=postgres).
 * 3. Menjalankan `PREPARE` di PostgreSQL di dalam transaksi yang di-ROLLBACK — query hanya di-parse
 *    dan dianalisis (kolom, tipe, GROUP BY, fungsi), TIDAK dieksekusi dan tidak menyentuh data.
 *
 * Template literal dengan ${…} diganti stub bila konteksnya jelas (placeholder IN (…), klausa WHERE);
 * yang lain dicatat "tidak tervalidasi" agar ditinjau manual.
 *
 * Pemakaian: node scripts/pg/validate-sql.js [--json out.json] [--md docs/saas/pg-sql-validation-report.md] [--file path]
 * Exit code 1 bila ada error.
 */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');
const walk = require('acorn-walk');
const { Client } = require('pg');
const { translate } = require('../../services/pg/sqlTranslator');
const { SchemaMetadata } = require('../../services/pg/schemaMetadata');

const ROOT = path.join(__dirname, '..', '..');
const DIRS = ['app.js', 'olt.js', 'config', 'controllers', 'middleware', 'routes', 'services', 'utils', 'workers'];
const SQL_START = /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH|REPLACE)\b/i;
/** Cukup terlihat seperti statement SQL utuh (bukan kata tunggal seperti 'update'). */
function looksLikeSql(text) {
    const t = String(text).trim();
    if (!SQL_START.test(t) || t.split(/\s+/).length < 3) return false;
    return /^\s*SELECT\b[\s\S]+\b(FROM|AS|\d|'|\()/i.test(t) || /^\s*(INSERT|REPLACE)\b[\s\S]*\bINTO\b/i.test(t) || /^\s*UPDATE\s+[\w."]+\s+SET\b/i.test(t) || /^\s*DELETE\s+FROM\b/i.test(t) || /^\s*WITH\b[\s\S]+\bAS\s*\(/i.test(t);
}

function argVal(name) {
    const i = process.argv.indexOf(name);
    return i > -1 ? process.argv[i + 1] : null;
}

function listFiles() {
    const only = argVal('--file');
    if (only) return [path.resolve(only)];
    const out = [];
    const rec = (p) => {
        const st = fs.statSync(p);
        if (st.isDirectory()) {
            if (/node_modules|[\\/]public$/.test(p)) return;
            for (const f of fs.readdirSync(p)) rec(path.join(p, f));
        } else if (p.endsWith('.js')) out.push(p);
    };
    for (const d of DIRS) {
        const p = path.join(ROOT, d);
        if (fs.existsSync(p)) rec(p);
    }
    return out;
}

/** Stub untuk ekspresi ${…} di template literal. null = tidak bisa divalidasi. */
function stubFor(exprSrc, before, after, consts) {
    const b = before.replace(/\s+$/, '');
    const a = after.replace(/^\s+/, '');
    // Konstanta string di file yang sama: const VALID = `lat IS NOT NULL`
    if (consts && Object.prototype.hasOwnProperty.call(consts, exprSrc.trim())) return consts[exprSrc.trim()];
    // Subquery dinamis: FROM (${sql}) → subquery minimal
    if (/FROM\s*\($/i.test(b)) return 'SELECT 1 AS id';
    // Ekspresi boolean dinamis di dalam kurung
    if (/(NOT|AND|OR|WHERE)\s*\($/i.test(b)) return 'TRUE';
    // INSERT INTO t (a, b) VALUES ${rows.map(() => '(?, ?)')} → satu baris (?, ?)
    const ins = b.match(/\(([^()]*)\)\s*VALUES$/i);
    if (ins) return `(${ins[1].split(',').map(() => '?').join(', ')})`;
    // IN (${ids.map(() => '?').join(',')}) / VALUES (${placeholders})
    if (/\?/.test(exprSrc) && /map|join|fill|repeat|placeholder/i.test(exprSrc)) return '?';
    if (/placeholders?$/i.test(exprSrc.trim())) return '?';
    if (/\bIN\s*\($/i.test(b)) return '?';
    // WHERE ${where} / AND ${cond}
    if (/(WHERE|AND|OR|ON|\()$/i.test(b) && /where|cond|filter|clause|criteria|sql|scope/i.test(exprSrc)) return 'TRUE';
    if (/^(WHERE)\b/i.test(a) === false && /(WHERE)$/i.test(b)) return 'TRUE';
    // ${whereClause} berisi 'WHERE …' utuh
    if (/where/i.test(exprSrc) && /(FROM\s+[\w."]+(\s+\w+)?|JOIN\s+[^)]+)$/i.test(b)) return '';
    // ORDER BY ${col} / LIMIT ${n}
    if (/(ORDER\s+BY|GROUP\s+BY)$/i.test(b)) return '1';
    if (/(LIMIT|OFFSET)$/i.test(b)) return '10';
    // Angka/nilai di posisi ekspresi (= ${x}, (${x}), , ${x})
    if (/(=|<|>|,|\(|\+|-|\*)$/.test(b) && /^(\)|,|AND|OR|$|\s|;|ORDER|LIMIT|GROUP)/i.test(a || '')) return '0';
    // Kolom tambahan opsional ", ${extraCols}" → dihapus
    if (/(extra|optional|additional)/i.test(exprSrc)) return '';
    return null;
}

function extract(file) {
    const src = fs.readFileSync(file, 'utf8');
    let ast;
    try {
        ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, locations: true });
    } catch (e) {
        try {
            ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true, locations: true });
        } catch (e2) {
            return { error: `parse gagal: ${e.message}`, items: [] };
        }
    }
    const items = [];
    const seen = new Set();
    const consts = {};
    walk.simple(ast, {
        VariableDeclarator(d) {
            if (d.id.type !== 'Identifier' || !d.init) return;
            if (d.init.type === 'Literal' && typeof d.init.value === 'string') consts[d.id.name] = d.init.value;
            else if (d.init.type === 'TemplateLiteral' && d.init.expressions.length === 0) consts[d.id.name] = d.init.quasis[0].value.cooked;
        },
    });
    walk.full(ast, (node) => {
        if (node.type === 'Literal' && typeof node.value === 'string' && looksLikeSql(node.value)) {
            items.push({ line: node.loc.start.line, sql: node.value, templated: false });
        } else if (node.type === 'TemplateLiteral') {
            const first = node.quasis[0].value.cooked || '';
            if (!SQL_START.test(first) && !(node.expressions.length && SQL_START.test(node.quasis.map((q) => q.value.cooked).join(' ')) && /^\s*$/.test(first) === false)) {
                if (!SQL_START.test(first)) return;
            }
            let sql = '';
            let ok = true;
            node.quasis.forEach((q, i) => {
                sql += q.value.cooked;
                if (i < node.expressions.length) {
                    const ex = node.expressions[i];
                    const exSrc = src.slice(ex.start, ex.end);
                    const stub = stubFor(exSrc, sql, node.quasis[i + 1].value.cooked || '', consts);
                    if (stub === null) ok = false;
                    sql += stub === null ? '/*?*/' : stub;
                }
            });
            const key = `${node.start}`;
            if (seen.has(key)) return;
            seen.add(key);
            if (!looksLikeSql(sql.replace(/\/\*\?\*\//g, 'x'))) return;
            items.push({ line: node.loc.start.line, sql, templated: node.expressions.length > 0, unresolved: !ok });
        }
    });
    return { items };
}

async function main() {
    const url = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
    const client = new Client({ connectionString: url, options: '-c TimeZone=UTC -c search_path=public,gis,logs' });
    await client.connect();
    const meta = await new SchemaMetadata().load(client);
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.bypass_rls', 'on', true)");

    const results = [];
    const stats = { files: 0, statements: 0, ok: 0, errors: 0, translateErrors: 0, unresolved: 0, skipped: 0 };
    let n = 0;
    for (const file of listFiles()) {
        const rel = path.relative(ROOT, file).replace(/\\/g, '/');
        const { items, error } = extract(file);
        stats.files++;
        if (error) results.push({ file: rel, line: 0, kind: 'parse', message: error });
        for (const it of items) {
            // Tabel FreeRADIUS berada di MySQL terpisah (getRadiusPool), bukan bagian skema PostgreSQL
            if (/\brad(check|reply|usergroup|acct|groupcheck|groupreply|postauth)\b/i.test(it.sql)) continue;
            stats.statements++;
            if (it.unresolved) {
                stats.unresolved++;
                results.push({ file: rel, line: it.line, kind: 'unresolved', message: 'template ${…} tidak dapat di-stub', sql: it.sql });
                continue;
            }
            let t;
            try {
                t = translate(it.sql, [], { metadata: meta, returningId: false, forceTranslate: true });
            } catch (e) {
                stats.translateErrors++;
                results.push({ file: rel, line: it.line, kind: 'translate', message: e.message, sql: it.sql });
                continue;
            }
            if (t.sql === null) { stats.skipped++; continue; }
            const name = `v${n++}`;
            await client.query('SAVEPOINT sp');
            try {
                await client.query(`PREPARE ${name} AS ${t.sql}`);
                // PREPARE hanya parse/analyze. Target ON CONFLICT baru dicocokkan ke indeks unik saat planning,
                // jadi rencanakan (tanpa eksekusi) dengan parameter NULL agar "no unique or exclusion constraint" terdeteksi.
                if (/\bON\s+CONFLICT\b/i.test(t.sql)) {
                    const nParams = Math.max(0, ...[...t.sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
                    await client.query(`EXPLAIN (COSTS OFF) EXECUTE ${name}${nParams ? `(${Array(nParams).fill('NULL').join(', ')})` : ''}`);
                }
                await client.query(`DEALLOCATE ${name}`);
                await client.query('RELEASE SAVEPOINT sp');
                stats.ok++;
            } catch (e) {
                await client.query('ROLLBACK TO SAVEPOINT sp');
                stats.errors++;
                results.push({ file: rel, line: it.line, kind: 'pg', code: e.code, message: e.message, sql: it.sql, translated: t.sql, templated: it.templated });
            }
        }
    }
    await client.query('ROLLBACK');
    await client.end();

    // Cek silang ke SQLite (read-only): error yang juga gagal di SQLite = bug lama, bukan regresi migrasi.
    await crossCheckSqlite(results, stats);
    applyAllowlist(results, stats);

    const jsonOut = argVal('--json');
    if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ stats, results }, null, 1));
    const mdOut = argVal('--md');
    if (mdOut) writeMarkdown(mdOut, stats, results);

    console.log(JSON.stringify(stats));
    const byKind = results.reduce((a, r) => ((a[r.kind] = (a[r.kind] || 0) + 1), a), {});
    console.log('per jenis:', JSON.stringify(byKind));
    const byCode = results.filter((r) => r.kind === 'pg').reduce((a, r) => ((a[r.code] = (a[r.code] || 0) + 1), a), {});
    console.log('per kode PG:', JSON.stringify(byCode));
    process.exit(stats.errors + stats.translateErrors > 0 ? 1 : 0);
}

function applyAllowlist(results, stats) {
    const file = path.join(__dirname, 'validate-sql.allow.json');
    if (!fs.existsSync(file)) return;
    const { entries = [] } = JSON.parse(fs.readFileSync(file, 'utf8'));
    stats.allowlisted = 0;
    for (const r of results) {
        if (r.kind !== 'pg') continue;
        const hit = entries.find((e) => e.file === r.file && r.sql.includes(e.match));
        if (!hit) continue;
        r.kind = 'allowlisted';
        r.message += ` — diverifikasi manual: ${hit.reason}`;
        stats.errors--;
        stats.allowlisted++;
    }
}

async function crossCheckSqlite(results, stats) {
    let sqlite3;
    try {
        sqlite3 = require('sqlite3');
    } catch (_) {
        return;
    }
    const file = path.join(ROOT, 'data', 'billing.db');
    if (!fs.existsSync(file)) return;
    const db = await new Promise((res, rej) => {
        const d = new sqlite3.Database(file, sqlite3.OPEN_READONLY, (e) => (e ? rej(e) : res(d)));
    });
    const logs = path.join(ROOT, 'data', 'logs.db');
    if (fs.existsSync(logs)) await new Promise((res) => db.run(`ATTACH DATABASE '${logs.replace(/'/g, "''")}' AS logs_db`, () => res()));
    stats.preexisting = 0;
    for (const r of results) {
        if (r.kind !== 'pg' && r.kind !== 'translate') continue;
        const err = await new Promise((res) => {
            const st = db.prepare(r.sql, (e) => res(e || null));
            if (st) st.finalize(() => {});
        });
        if (err) {
            r.sqliteError = err.message;
            r.kind = 'preexisting';
            stats.preexisting++;
            if (r.code) stats.errors--;
            else stats.translateErrors--;
        }
    }
    await new Promise((res) => db.close(() => res()));
}

function writeMarkdown(file, stats, results) {
    const L = ['# Laporan Validasi SQL terhadap PostgreSQL', '', `Dihasilkan: ${new Date().toISOString()} oleh \`scripts/pg/validate-sql.js\` (PREPARE dalam transaksi ROLLBACK, tanpa eksekusi).`, '',
        `| Statement | OK | Error PG | Error translator | Template tak ter-stub | Di-skip |`, '|---:|---:|---:|---:|---:|---:|',
        `| ${stats.statements} | ${stats.ok} | ${stats.errors} | ${stats.translateErrors} | ${stats.unresolved} | ${stats.skipped} |`, ''];
    for (const kind of ['pg', 'translate', 'parse', 'allowlisted', 'preexisting', 'unresolved']) {
        const rs = results.filter((r) => r.kind === kind);
        if (!rs.length) continue;
        L.push(`## ${kind} (${rs.length})`, '');
        for (const r of rs) {
            L.push(`- \`${r.file}:${r.line}\` ${r.code ? `[${r.code}] ` : ''}${r.message.replace(/\s+/g, ' ')}${r.sqliteError ? ` — SQLite juga gagal: ${r.sqliteError}` : ''}${r.templated ? ' _(template ${…} di-stub: periksa manual, bisa artefak validator)_' : ''}`);
        }
        L.push('');
    }
    fs.writeFileSync(file, L.join('\n') + '\n');
}

if (require.main === module) {
    main().catch((e) => {
        console.error('Validasi gagal dijalankan:', e.message);
        process.exit(2);
    });
}

module.exports = { extract };
