#!/usr/bin/env node
'use strict';

/**
 * Generator DDL PostgreSQL dari skema SQLite produksi (READ-ONLY).
 *
 * Membaca:  data/billing.db, data/logs.db, data/mediatech_gis.sqlite
 * Menulis:  migrations/postgres/003..007_*.sql  +  docs/saas/pg-schema-generation-report.md
 *
 * Aturan utama (lihat docs/saas/pg-saas-audit.md §4):
 *  - Tabel tenant-scoped mendapat kolom terakhir `tenant_id uuid NOT NULL DEFAULT <setting sesi>`.
 *  - PK `id INTEGER` → BIGSERIAL; PK/UNIQUE natural → composite (tenant_id, …).
 *  - INTEGER → BIGINT (kolom berisi teks non-angka → TEXT); BOOLEAN → SMALLINT (D3);
 *    REAL → DOUBLE PRECISION; DECIMAL → NUMERIC; BLOB → BYTEA.
 *  - DATETIME/TIMESTAMP/DATE dan kolom TEXT bernama tanggal yang SELURUH isinya tanggal
 *    → TIMESTAMPTZ (D2), dengan COMMENT 'fmt:…' agar format keluaran sama seperti SQLite.
 *  - CHECK, UNIQUE, index (termasuk partial & DESC), FK, dan trigger ikut diport.
 *
 * Jalankan: node scripts/pg/generate-schema-from-sqlite.js [--data-dir data]
 * Hasil generator WAJIB direview & di-commit; migrasi tidak boleh di-generate ulang setelah dipakai produksi.
 */

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3');
const { translate } = require('../../services/pg/sqlTranslator');

const ROOT = path.join(__dirname, '..', '..');
const argDir = process.argv.indexOf('--data-dir');
const DATA_DIR = path.resolve(ROOT, argDir > -1 ? process.argv[argDir + 1] : 'data');
const OUT_DIR = path.join(ROOT, 'migrations', 'postgres');

const SOURCES = [
    { schema: 'public', file: 'billing.db' },
    { schema: 'logs', file: 'logs.db' },
    { schema: 'gis', file: 'mediatech_gis.sqlite' },
];

/** Tabel platform-global: tanpa tenant_id & tanpa RLS. */
const GLOBAL_TABLES = new Set([
    'public.migrations',
    'public.noc_permissions',
    'public.security_rate_counters',
    'public.security_used_captcha_tokens',
    'gis.gis_meta',
]);

/** Tabel yang tidak dibuat (lihat audit §1.3). */
const SKIP_TABLES = new Set(['logs.downtime_logs']);

const TENANT_COL_DEFAULT = "(NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid";

const DATE_NAME_RE = /(_at|_date|_time|_on|_until|_since|^date|^timestamp|^time|_timestamp|_wib|_datetime)$/i;
const RE_SPACE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;
const RE_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;
const RE_MINUTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const RE_DATE = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------------------
function open(file) {
    return new sqlite3.Database(file, sqlite3.OPEN_READONLY);
}
function all(db, sql, params = []) {
    return new Promise((res, rej) => db.all(sql, params, (e, r) => (e ? rej(e) : res(r))));
}
const q = (id) => `"${String(id).replace(/"/g, '""')}"`;

function domainOf(table) {
    if (/^(access_points|ap_snmp|acs|acsl_|cable_|coverage_areas|customer_connections|customer_usage|device_metrics|fo_|hotspot_|isolir_|metro_|mikrotik_|monitor|network_segments|noc_|odp|olt|onu_|poles|pppoe_|routers|service_health|wireguard|downtime_logs)/.test(table)) return 'network';
    if (/^(apk_|attendance|employee_faces|backup_|recovery_jobs|bot_|chatbot_|digital_signature|invoice_signatures|registration_signatures|email_|verified_emails|fcm_|push_templates|hris_|payrolls|inventory_|gold_|products|installation_|technician|telegram_|wa_|whatsapp_|live_chats|security_|oauth_|user_oauth|schedules|migrations|megadata_|audit_logs_legacy|app_settings|provisioning_tokens|service_requests)/.test(table)) return 'ops';
    return 'billing';
}

function extractChecks(sql) {
    const out = [];
    const re = /\bCHECK\s*\(/gi;
    let m;
    while ((m = re.exec(sql))) {
        let depth = 0;
        let i = m.index + m[0].length - 1;
        const start = i;
        for (; i < sql.length; i++) {
            if (sql[i] === '(') depth++;
            else if (sql[i] === ')') { depth--; if (depth === 0) break; }
            else if (sql[i] === "'") { i = sql.indexOf("'", i + 1); }
        }
        out.push(sql.slice(start + 1, i).trim());
        re.lastIndex = i;
    }
    return out;
}

function classifyDateValues(values) {
    const counts = { space: 0, iso: 0, minute: 0, date: 0, bad: 0 };
    const bad = [];
    for (const raw of values) {
        if (raw === null || raw === undefined) continue;
        if (typeof raw === 'number') { counts.bad++; if (bad.length < 3) bad.push(raw); continue; }
        const v = String(raw).trim();
        if (v === '') continue; // '' → NULL saat import
        if (RE_SPACE.test(v)) counts.space++;
        else if (RE_MINUTE.test(v)) counts.minute++;
        else if (RE_ISO.test(v)) counts.iso++;
        else if (RE_DATE.test(v)) counts.date++;
        else { counts.bad++; if (bad.length < 3) bad.push(v); }
    }
    const total = counts.space + counts.iso + counts.minute + counts.date;
    let fmt = 'space';
    const best = Math.max(counts.space, counts.iso, counts.minute, counts.date);
    if (best === counts.iso && counts.iso > 0) fmt = 'iso';
    if (best === counts.minute && counts.minute > 0) fmt = 'minute';
    if (best === counts.date && counts.date > 0 && counts.date >= counts.space) fmt = 'date';
    if (best === counts.space && counts.space > 0) fmt = 'space';
    return { counts, total, bad, fmt };
}

function translateDefault(dflt, pgType, report, where) {
    if (dflt === null || dflt === undefined) return null;
    let d = String(dflt).trim();
    while (/^\(.*\)$/s.test(d) && balanced(d.slice(1, -1))) d = d.slice(1, -1).trim();
    if (/^NULL$/i.test(d)) return null;
    const isTs = pgType === 'timestamptz';
    const isText = pgType === 'text';
    const isNum = /^(bigint|smallint|numeric|double precision)$/.test(pgType);
    const nowExpr = (plus7) => (plus7 ? "(now() + interval '7 hours')" : 'now()');
    const asText = (e) => `to_char(${e} AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`;
    if (/^CURRENT_TIMESTAMP$/i.test(d) || /^datetime\s*\(\s*'now'\s*\)$/i.test(d)) {
        return isTs ? nowExpr(false) : isText ? asText(nowExpr(false)) : null;
    }
    if (/^datetime\s*\(\s*'now'\s*,\s*'\+7 hours'\s*\)$/i.test(d)) {
        return isTs ? nowExpr(true) : isText ? asText(nowExpr(true)) : null;
    }
    if (/^CURRENT_DATE$/i.test(d) || /^date\s*\(\s*'now'\s*\)$/i.test(d)) return isTs || pgType === 'date' ? 'CURRENT_DATE' : isText ? "to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD')" : null;
    if (/^-?\d+(\.\d+)?$/.test(d)) {
        if (isTs || pgType === 'date') { report.droppedDefaults.push(`${where} DEFAULT ${d} (kolom tanggal)`); return null; }
        return d;
    }
    if (/^(TRUE|FALSE)$/i.test(d)) return isNum ? (/^TRUE$/i.test(d) ? '1' : '0') : `'${d.toLowerCase()}'`;
    let lit = null;
    if (/^'(.*)'$/s.test(d)) lit = d.slice(1, -1).replace(/''/g, "'");
    else if (/^"(.*)"$/s.test(d)) lit = d.slice(1, -1).replace(/""/g, '"');
    if (lit !== null) {
        if (isNum) {
            if (/^-?\d+(\.\d+)?$/.test(lit)) return lit;
            if (/^(true|false)$/i.test(lit)) return /^true$/i.test(lit) ? '1' : '0';
            report.droppedDefaults.push(`${where} DEFAULT '${lit}' (bukan angka)`);
            return null;
        }
        if (isTs || pgType === 'date') {
            if (lit === '' ) { report.droppedDefaults.push(`${where} DEFAULT '' (kolom tanggal)`); return null; }
            return `'${lit.replace(/'/g, "''")}'`;
        }
        return `'${lit.replace(/'/g, "''")}'`;
    }
    throw new Error(`Default tidak dikenali di ${where}: ${dflt}`);
}

function balanced(s) {
    let d = 0;
    for (const ch of s) {
        if (ch === '(') d++;
        if (ch === ')') d--;
        if (d < 0) return false;
    }
    return d === 0;
}

// ---------------------------------------------------------------------------
async function inspect(src) {
    const file = path.join(DATA_DIR, src.file);
    if (!fs.existsSync(file)) throw new Error(`File tidak ditemukan: ${file}`);
    const db = open(file);
    const ic = await all(db, 'PRAGMA quick_check');
    if (ic[0].quick_check !== 'ok') throw new Error(`${src.file} tidak lolos quick_check: ${ic[0].quick_check}`);
    const objs = await all(db, "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name");
    const tables = [];
    for (const o of objs.filter((x) => x.type === 'table')) {
        if (/_(node|parent|rowid)$/.test(o.name) && objs.some((x) => x.type === 'table' && /VIRTUAL/i.test(x.sql || '') && o.name.startsWith(x.name + '_'))) continue;
        const virtual = /CREATE\s+VIRTUAL/i.test(o.sql || '');
        const cols = virtual ? [] : await all(db, `PRAGMA table_info(${q(o.name)})`);
        const fks = virtual ? [] : await all(db, `PRAGMA foreign_key_list(${q(o.name)})`);
        const idxList = virtual ? [] : await all(db, `PRAGMA index_list(${q(o.name)})`);
        const indexes = [];
        for (const ix of idxList) {
            const xi = await all(db, `PRAGMA index_xinfo(${q(ix.name)})`);
            const sqlRow = objs.find((x) => x.type === 'index' && x.name === ix.name);
            indexes.push({
                name: ix.name,
                unique: !!ix.unique,
                origin: ix.origin,
                partial: !!ix.partial,
                cols: xi.filter((c) => c.key).map((c) => ({ name: c.name, desc: !!c.desc })),
                sql: sqlRow ? sqlRow.sql : null,
            });
        }
        // Profil data per kolom
        const profile = {};
        for (const c of cols) {
            const rows = await all(db, `SELECT ${q(c.name)} AS v, typeof(${q(c.name)}) AS t FROM ${q(o.name)} WHERE ${q(c.name)} IS NOT NULL`);
            profile[c.name] = rows;
        }
        tables.push({ name: o.name, sql: o.sql, virtual, cols, fks, indexes, profile });
    }
    const triggers = objs.filter((x) => x.type === 'trigger').map((x) => ({ name: x.name, table: x.tbl_name, sql: x.sql }));
    db.close();
    return { ...src, tables, triggers };
}

function decideColumn(schema, table, c, prof, report) {
    const declared = String(c.type || '').toUpperCase().trim();
    const where = `${schema}.${table}.${c.name}`;
    const values = prof.map((r) => r.v);
    const nonEmptyText = prof.filter((r) => r.t === 'text' && String(r.v).trim() !== '');
    let pgType;
    let fmt = null;

    const dateCandidate = /DATE|TIME/.test(declared) || (/^(TEXT|VARCHAR|CHAR|)/.test(declared) && !/INT|REAL|DEC|NUM|BOOL|BLOB/.test(declared) && DATE_NAME_RE.test(c.name));
    if (dateCandidate && !/INT|REAL|DEC|NUM|BOOL|BLOB/.test(declared)) {
        const cls = classifyDateValues(values);
        const declaredDate = /DATE|TIME/.test(declared);
        if (cls.counts.bad > 0) {
            pgType = 'text';
            report.dateKeptText.push(`${where} (${declared || 'untyped'}): ${cls.counts.bad} nilai bukan tanggal, contoh ${JSON.stringify(cls.bad)}`);
        } else if (!declaredDate && /^'/.test(String(c.dflt_value || '')) && !RE_SPACE.test(String(c.dflt_value).slice(1, -1))) {
            pgType = 'text';
            report.dateKeptText.push(`${where} (${declared || 'untyped'}): default bukan tanggal ${c.dflt_value}`);
        } else if (declared === 'DATE' && cls.counts.space + cls.counts.iso + cls.counts.minute === 0) {
            pgType = 'date';
        } else {
            pgType = 'timestamptz';
            fmt = cls.total ? cls.fmt : declared === 'DATE' ? 'date' : 'space';
            if (!declaredDate) report.textToTimestamptz.push(`${where} (${cls.total} nilai, fmt ${fmt})`);
            const kinds = Object.entries(cls.counts).filter(([k, n]) => n > 0 && k !== 'bad').map(([k]) => k);
            if (kinds.length > 1) report.mixedDateFormats.push(`${where}: ${JSON.stringify(cls.counts)} → output fmt:${fmt}`);
        }
        return { pgType, fmt };
    }
    if (/INT/.test(declared)) {
        const nonNumeric = nonEmptyText.filter((r) => !/^-?\d+$/.test(String(r.v).trim()));
        if (nonNumeric.length) {
            report.numericToText.push(`${where} (${declared}): ${nonNumeric.length} nilai non-angka, contoh ${JSON.stringify(nonNumeric.slice(0, 3).map((r) => r.v))}`);
            return { pgType: 'text' };
        }
        if (nonEmptyText.length) report.textInNumeric.push(`${where}: ${nonEmptyText.length} angka tersimpan sebagai teks (dikonversi saat import)`);
        if (prof.some((r) => r.t === 'real' && !Number.isInteger(r.v))) {
            report.numericToText.push(`${where} (${declared}): berisi pecahan → NUMERIC`);
            return { pgType: 'numeric' };
        }
        return { pgType: 'bigint' };
    }
    if (/BOOL/.test(declared)) return { pgType: 'smallint' };
    if (/REAL|FLOA|DOUB/.test(declared)) {
        const bad = nonEmptyText.filter((r) => Number.isNaN(Number(r.v)));
        if (bad.length) { report.numericToText.push(`${where} (${declared}): ${bad.length} nilai non-angka`); return { pgType: 'text' }; }
        return { pgType: 'double precision' };
    }
    if (/DEC|NUM/.test(declared)) {
        const bad = nonEmptyText.filter((r) => Number.isNaN(Number(r.v)));
        if (bad.length) { report.numericToText.push(`${where} (${declared}): ${bad.length} nilai non-angka`); return { pgType: 'text' }; }
        return { pgType: 'numeric' };
    }
    if (/BLOB/.test(declared)) return { pgType: 'bytea' };
    return { pgType: 'text' };
}

function buildTable(src, t, report, ctx) {
    const schema = src.schema;
    const full = `${schema}.${t.name}`;
    const tenant = !GLOBAL_TABLES.has(full);
    const lines = [];
    const after = []; // index, comment
    const colTypes = {};

    if (t.virtual) {
        // gis_feature_rtree: R-Tree SQLite → tabel bbox biasa + GiST
        lines.push(`    id BIGINT PRIMARY KEY`);
        for (const c of ['min_lng', 'max_lng', 'min_lat', 'max_lat']) lines.push(`    ${c} DOUBLE PRECISION NOT NULL`);
        lines.push(`    tenant_id UUID NOT NULL DEFAULT ${TENANT_COL_DEFAULT} REFERENCES public.tenants(id) ON DELETE RESTRICT`);
        after.push(`CREATE INDEX IF NOT EXISTS idx_gis_rtree_bbox ON ${schema}.${q(t.name)} USING GIST (box(point(min_lng, min_lat), point(max_lng, max_lat)));`);
        after.push(`CREATE INDEX IF NOT EXISTS idx_gis_rtree_tenant ON ${schema}.${q(t.name)} (tenant_id);`);
        ctx.tableInfo[full] = { tenant, cols: { id: 'bigint', min_lng: 'double precision', max_lng: 'double precision', min_lat: 'double precision', max_lat: 'double precision' } };
        return `CREATE TABLE IF NOT EXISTS ${schema}.${q(t.name)} (\n${lines.join(',\n')}\n);\n${after.join('\n')}\n`;
    }

    const pkCols = t.cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
    const serialId = pkCols.length === 1 && pkCols[0].name === 'id' && /INT/i.test(pkCols[0].type || '');

    for (const c of t.cols) {
        const { pgType, fmt } = serialId && c.name === 'id' ? { pgType: 'bigserial' } : decideColumn(schema, t.name, c, t.profile[c.name] || [], report);
        colTypes[c.name] = pgType === 'bigserial' ? 'bigint' : pgType;
        let def = `    ${q(c.name)} ${pgType.toUpperCase()}`;
        if (pgType === 'bigserial') def += ' PRIMARY KEY';
        if (c.notnull && pgType !== 'bigserial') def += ' NOT NULL';
        if (pgType !== 'bigserial') {
            const d = translateDefault(c.dflt_value, pgType, report, `${full}.${c.name}`);
            if (d !== null) def += ` DEFAULT ${d}`;
        }
        lines.push(def);
        if (fmt && fmt !== 'space') after.push(`COMMENT ON COLUMN ${schema}.${q(t.name)}.${q(c.name)} IS 'fmt:${fmt}';`);
    }
    if (tenant) lines.push(`    tenant_id UUID NOT NULL DEFAULT ${TENANT_COL_DEFAULT} REFERENCES public.tenants(id) ON DELETE RESTRICT`);

    if (!serialId && pkCols.length) {
        const cols = pkCols.map((c) => q(c.name));
        lines.push(`    PRIMARY KEY (${(tenant ? ['tenant_id', ...cols] : cols).join(', ')})`);
    } else if (!serialId && !pkCols.length) {
        report.noPk.push(full);
    }

    // UNIQUE dari definisi tabel (autoindex)
    for (const ix of t.indexes.filter((i) => i.origin === 'u')) {
        const cols = ix.cols.map((c) => q(c.name));
        lines.push(`    UNIQUE (${(tenant ? ['tenant_id', ...cols] : cols).join(', ')})`);
    }

    // CHECK
    for (const expr of extractChecks(t.sql || '')) {
        let pgExpr;
        try {
            pgExpr = translate(expr, [], { forceTranslate: true }).sql;
        } catch (e) {
            report.checksSkipped.push(`${full}: CHECK (${expr}) — ${e.message}`);
            continue;
        }
        // Kolom yang berubah jadi timestamptz/date tidak boleh dibandingkan dengan fungsi string
        lines.push(`    CHECK (${pgExpr})`);
        report.checks++;
    }

    // Index buatan (origin 'c')
    for (const ix of t.indexes.filter((i) => i.origin === 'c')) {
        const cols = ix.cols.map((c) => `${q(c.name)}${c.desc ? ' DESC' : ''}`);
        if (cols.some((c) => c.startsWith('"null"') || c === '""')) {
            report.indexesSkipped.push(`${full}.${ix.name}: index ekspresi`);
            continue;
        }
        const allCols = tenant ? ['tenant_id', ...cols] : cols;
        let whereSql = '';
        if (ix.partial && ix.sql) {
            const wm = ix.sql.match(/\bWHERE\b([\s\S]+)$/i);
            if (wm) whereSql = ' WHERE ' + translate(wm[1].trim(), [], { forceTranslate: true }).sql;
        }
        after.push(`CREATE ${ix.unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS ${q(ix.name)} ON ${schema}.${q(t.name)} (${allCols.join(', ')})${whereSql};`);
        ctx.indexCount++;
    }
    // Index tenant untuk filter RLS (PK natural sudah diawali tenant_id)
    if (tenant && serialId) {
        after.push(`CREATE INDEX IF NOT EXISTS ${q(`idx_${t.name}_tenant`)} ON ${schema}.${q(t.name)} (tenant_id, id);`);
    } else if (tenant && !pkCols.length) {
        after.push(`CREATE INDEX IF NOT EXISTS ${q(`idx_${t.name}_tenant`)} ON ${schema}.${q(t.name)} (tenant_id);`);
    }

    ctx.tableInfo[full] = { tenant, cols: colTypes, fks: t.fks, serialId };
    const head = `CREATE TABLE IF NOT EXISTS ${schema}.${q(t.name)} (\n${lines.join(',\n')}\n);`;
    return [head, ...after].join('\n') + '\n';
}

function buildForeignKeys(src, ctx, report) {
    const out = [];
    for (const t of src.tables) {
        const full = `${src.schema}.${t.name}`;
        const info = ctx.tableInfo[full];
        if (!info || !t.fks.length) continue;
        const groups = new Map();
        for (const f of t.fks) {
            if (!groups.has(f.id)) groups.set(f.id, []);
            groups.get(f.id).push(f);
        }
        for (const [id, fs_] of groups) {
            const parent = `${src.schema}.${fs_[0].table}`;
            const pinfo = ctx.tableInfo[parent];
            const childCols = fs_.map((f) => f.from);
            const parentCols = fs_.map((f) => f.to || 'id');
            if (!pinfo) { report.fksSkipped.push(`${full}(${childCols}) → ${parent}: tabel induk tidak ada`); continue; }
            const typeMismatch = childCols.some((c, i) => {
                const ct = info.cols[c];
                const pt = pinfo.cols[parentCols[i]];
                return !ct || !pt || (ct !== pt && !(['bigint', 'numeric'].includes(ct) && pt === 'bigint'));
            });
            if (typeMismatch) {
                report.fksSkipped.push(`${full}(${childCols.join(',')} ${childCols.map((c) => info.cols[c])}) → ${parent}(${parentCols.join(',')}): tipe kolom berbeda`);
                continue;
            }
            const onDel = fs_[0].on_delete && fs_[0].on_delete !== 'NO ACTION' ? ` ON DELETE ${fs_[0].on_delete}` : '';
            const onUpd = fs_[0].on_update && fs_[0].on_update !== 'NO ACTION' ? ` ON UPDATE ${fs_[0].on_update}` : '';
            const name = `fk_${t.name}_${childCols.join('_')}`.slice(0, 63);
            out.push(`ALTER TABLE ${src.schema}.${q(t.name)} ADD CONSTRAINT ${q(name)} FOREIGN KEY (${childCols.map(q).join(', ')}) REFERENCES ${src.schema}.${q(fs_[0].table)} (${parentCols.map(q).join(', ')})${onDel}${onUpd};`);
            report.fks++;
        }
    }
    return out;
}

function buildTriggers(src, ctx, report) {
    const out = [];
    for (const tr of src.triggers) {
        const full = `${src.schema}.${tr.table}`;
        const info = ctx.tableInfo[full];
        const body = tr.sql.replace(/\s+/g, ' ');
        const m = body.match(/AFTER UPDATE (?:OF [\w, ]+ )?ON (\w+)(?: FOR EACH ROW)?(?: WHEN [^B]+)? BEGIN UPDATE (\w+) SET (\w+) = (.+?) WHERE (\w+) = (?:NEW|OLD)\.(\w+);? END$/i);
        if (m && m[1] === m[2]) {
            const col = m[3];
            const expr = m[4].replace(/^\((.*)\)$/, '$1').trim();
            const zone = /\+7 hours/i.test(expr) ? 'wib' : 'utc';
            const kind = info.cols[col] === 'timestamptz' ? 'ts' : 'text';
            out.push(`DROP TRIGGER IF EXISTS ${q(tr.name)} ON ${src.schema}.${q(tr.table)};`);
            out.push(`CREATE TRIGGER ${q(tr.name)} BEFORE UPDATE ON ${src.schema}.${q(tr.table)} FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('${col}', '${zone}', '${kind}');`);
            report.triggers.push(`${tr.name}: ${col} = ${expr} → trg_touch_column(${zone}, ${kind})`);
            continue;
        }
        if (/^update_odp_used_ports_(insert|delete|change)$/.test(tr.name)) {
            const kind = tr.name.split('_').pop();
            const timing = kind === 'insert' ? 'AFTER INSERT' : kind === 'delete' ? 'AFTER DELETE' : 'AFTER UPDATE OF odp_id';
            const when = kind === 'change' ? ' WHEN (NEW.odp_id IS DISTINCT FROM OLD.odp_id)' : '';
            out.push(`DROP TRIGGER IF EXISTS ${q(tr.name)} ON ${src.schema}.${q(tr.table)};`);
            out.push(`CREATE TRIGGER ${q(tr.name)} ${timing} ON ${src.schema}.${q(tr.table)} FOR EACH ROW${when} EXECUTE FUNCTION public.trg_odp_used_ports_${kind}();`);
            report.triggers.push(`${tr.name}: dipindah ke trg_odp_used_ports_${kind}()`);
            continue;
        }
        throw new Error(`Trigger tidak dikenali (perlu port manual): ${tr.name}\n${tr.sql}`);
    }
    return out;
}

// ---------------------------------------------------------------------------
async function main() {
    const report = {
        dateKeptText: [], textToTimestamptz: [], mixedDateFormats: [], numericToText: [], textInNumeric: [],
        droppedDefaults: [], checksSkipped: [], indexesSkipped: [], fksSkipped: [], noPk: [], triggers: [],
        checks: 0, fks: 0,
    };
    const ctx = { tableInfo: {}, indexCount: 0 };
    const srcs = [];
    for (const s of SOURCES) srcs.push(await inspect(s));

    const header = (title) => `-- ${title}\n-- DIHASILKAN OTOMATIS oleh scripts/pg/generate-schema-from-sqlite.js dari skema SQLite produksi.\n-- Sudah direview; jangan di-generate ulang setelah dipakai produksi (buat migrasi baru).\n\n`;
    const buckets = { billing: [], network: [], ops: [] };
    const counts = { public: 0, logs: 0, gis: 0 };
    let pub, logs, gis;
    for (const src of srcs) {
        if (src.schema === 'public') pub = src;
        if (src.schema === 'logs') logs = src;
        if (src.schema === 'gis') gis = src;
    }

    for (const t of pub.tables) {
        if (SKIP_TABLES.has(`public.${t.name}`)) continue;
        buckets[domainOf(t.name)].push(buildTable(pub, t, report, ctx));
        counts.public++;
    }
    const pubFks = buildForeignKeys(pub, ctx, report);
    const pubTriggers = buildTriggers(pub, ctx, report);

    const write = (file, title, body) => fs.writeFileSync(path.join(OUT_DIR, file), header(title) + body);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    write('003_public_billing_and_crm.sql', 'Schema public: billing, pelanggan, keuangan, agen/kolektor/kasir, voucher, CMS', buckets.billing.join('\n'));
    write('004_public_network_noc_fnms.sql', 'Schema public: jaringan, MikroTik, OLT, NOC, FNMS/ODP, ACS, monitoring', buckets.network.join('\n'));
    write('005_public_ops_hris_tte_wa_fcm.sql', 'Schema public: operasional, HRIS, TTE, WhatsApp, FCM, backup, keamanan + FK & trigger lintas modul',
        buckets.ops.join('\n') + '\n-- ===== Foreign key schema public (dibuat setelah semua tabel ada) =====\n' + pubFks.join('\n') +
        '\n\n-- ===== Trigger (port dari SQLite) =====\n' + pubTriggers.join('\n') + '\n');

    const gisBody = [];
    for (const t of gis.tables) { gisBody.push(buildTable(gis, t, report, ctx)); counts.gis++; }
    gisBody.push(...buildForeignKeys(gis, ctx, report), ...buildTriggers(gis, ctx, report));
    write('006_gis_schema_and_gist_index.sql', 'Schema gis (dari mediatech_gis.sqlite) + GiST bbox index pengganti R-Tree', gisBody.join('\n'));

    const logBody = [];
    for (const t of logs.tables) {
        if (SKIP_TABLES.has(`logs.${t.name}`)) continue;
        logBody.push(buildTable(logs, t, report, ctx));
        counts.logs++;
    }
    logBody.push(...buildForeignKeys(logs, ctx, report), ...buildTriggers(logs, ctx, report));
    write('007_logs_schema_and_indexes.sql', 'Schema logs (dari logs.db). logs.downtime_logs tidak dibuat: tabel live ada di public (audit §1.3)', logBody.join('\n'));

    // Manifest tabel untuk test & import
    const manifest = Object.entries(ctx.tableInfo).map(([full, i]) => ({ table: full, tenant: i.tenant, columns: i.cols }));
    fs.writeFileSync(path.join(OUT_DIR, 'schema-manifest.json'), JSON.stringify({ generatedAt: new Date().toISOString(), counts, tables: manifest }, null, 1) + '\n');

    // Laporan
    const L = [];
    L.push('# Laporan Generator Skema PostgreSQL');
    L.push('');
    L.push(`Dihasilkan: ${new Date().toISOString()} dari \`${path.relative(ROOT, DATA_DIR)}\` (read-only).`);
    L.push('');
    L.push(`Tabel: public ${counts.public} · gis ${counts.gis} · logs ${counts.logs} · **total ${counts.public + counts.gis + counts.logs}** · index ${ctx.indexCount} · CHECK ${report.checks} · FK ${report.fks} · trigger ${report.triggers.length}`);
    const sec = (title, arr, note) => {
        L.push('', `## ${title} (${arr.length})`, '');
        if (note) L.push(note, '');
        if (!arr.length) L.push('_Tidak ada._');
        for (const a of arr) L.push(`- ${a}`);
    };
    sec('Kolom TEXT bernama tanggal → TIMESTAMPTZ', report.textToTimestamptz, 'Seluruh isi kolom terbukti tanggal valid.');
    sec('Kolom tanggal yang tetap TEXT', report.dateKeptText, 'Isi tidak seluruhnya tanggal, atau tabel kosong tanpa bukti.');
    sec('Kolom tanggal dengan format campuran', report.mixedDateFormats, 'Disimpan sebagai TIMESTAMPTZ; keluaran memakai format dominan.');
    sec('Kolom numerik → TEXT/NUMERIC (isi tidak cocok tipe)', report.numericToText);
    sec('Angka tersimpan sebagai teks (dikonversi saat import)', report.textInNumeric);
    sec('Default yang dibuang', report.droppedDefaults);
    sec('FK yang tidak dibuat', report.fksSkipped);
    sec('CHECK yang tidak diport', report.checksSkipped);
    sec('Index yang tidak diport', report.indexesSkipped);
    sec('Tabel tanpa PK', report.noPk);
    sec('Trigger', report.triggers);
    fs.writeFileSync(path.join(ROOT, 'docs', 'saas', 'pg-schema-generation-report.md'), L.join('\n') + '\n');

    console.log(`OK: public=${counts.public} gis=${counts.gis} logs=${counts.logs} total=${counts.public + counts.gis + counts.logs} index=${ctx.indexCount} check=${report.checks} fk=${report.fks} trigger=${report.triggers.length}`);
    console.log(`TEXT→timestamptz=${report.textToTimestamptz.length} dateKeptText=${report.dateKeptText.length} mixed=${report.mixedDateFormats.length} numericToText=${report.numericToText.length} fkSkipped=${report.fksSkipped.length} checkSkipped=${report.checksSkipped.length} defaultsDropped=${report.droppedDefaults.length}`);
}

main().catch((e) => {
    console.error('GAGAL:', e.message);
    process.exit(1);
});
