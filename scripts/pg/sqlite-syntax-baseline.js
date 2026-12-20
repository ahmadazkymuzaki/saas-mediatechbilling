#!/usr/bin/env node
'use strict';

/**
 * Inventaris sintaks dialek SQLite di kode runtime (Phase 8, audit pragmatis — keputusan user 2026-12-20).
 *
 * Mode PostgreSQL menjalankan SQL lama lewat services/pg/sqlTranslator, dan mode SQLite (produksi saat ini)
 * masih memakainya apa adanya. Karena itu sintaks ini belum dihapus; yang dijaga adalah:
 *   - jumlahnya per file TIDAK BOLEH BERTAMBAH dibanding baseline (kode baru wajib SQL netral / native PG),
 *   - akses driver sqlite3 langsung hanya di adapter (services/dbConnection.js).
 *
 * Pemakaian:
 *   node scripts/pg/sqlite-syntax-baseline.js            ringkasan jumlah per pola
 *   node scripts/pg/sqlite-syntax-baseline.js --write    tulis ulang baseline (setelah sintaks dikurangi)
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const RUNTIME = ['app.js', 'config', 'controllers', 'middleware', 'routes', 'services', 'utils'];
const BASELINE_FILE = path.join(ROOT, 'tests', 'saas', 'fixtures', 'sqlite-syntax-baseline.json');

/** Pola dari brief Phase 8 butir 1. Kata kunci SQL dicocokkan tanpa peduli huruf besar/kecil. */
const PATTERNS = {
    "require('sqlite3')": /require\(\s*['"]sqlite3['"]\s*\)/g,
    'new sqlite3.Database': /new\s+sqlite3\.Database\b/g,
    PRAGMA: /\bPRAGMA\b/gi,
    sqlite_master: /\bsqlite_master\b/gi,
    'ATTACH DATABASE': /\bATTACH\s+DATABASE\b/gi,
    'INSERT OR IGNORE': /\bINSERT\s+OR\s+IGNORE\b/gi,
    'INSERT OR REPLACE': /\bINSERT\s+OR\s+REPLACE\b/gi,
    "datetime('now'": /\bdatetime\(\s*['"]now['"]/gi,
    'strftime(': /\bstrftime\s*\(/gi,
    'julianday(': /\bjulianday\s*\(/gi,
    'logs_db.': /\blogs_db\./gi,
};

/** Satu-satunya file yang boleh memuat driver sqlite3 (adapter mode lama; tidak dipakai saat DB_ENGINE=postgres). */
const DRIVER_ALLOWLIST = new Set(['services/dbConnection.js']);
const DRIVER_PATTERNS = ["require('sqlite3')", 'new sqlite3.Database'];

function listFiles() {
    const out = [];
    const walk = (rel) => {
        const abs = path.join(ROOT, rel);
        const st = fs.statSync(abs);
        if (st.isFile()) {
            if (rel.endsWith('.js')) out.push(rel.split(path.sep).join('/'));
            return;
        }
        for (const name of fs.readdirSync(abs)) {
            if (name === 'node_modules' || name.startsWith('.')) continue;
            walk(path.join(rel, name));
        }
    };
    for (const r of RUNTIME) if (fs.existsSync(path.join(ROOT, r))) walk(r);
    return out.sort();
}

/** { file: { pola: jumlah } } — hanya file/pola dengan jumlah > 0. */
function scan() {
    const result = {};
    for (const file of listFiles()) {
        const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
        for (const [name, re] of Object.entries(PATTERNS)) {
            const n = (text.match(re) || []).length;
            if (!n) continue;
            (result[file] ||= {})[name] = n;
        }
    }
    return result;
}

function totals(map) {
    const t = Object.fromEntries(Object.keys(PATTERNS).map((k) => [k, 0]));
    for (const counts of Object.values(map)) for (const [k, n] of Object.entries(counts)) t[k] += n;
    return t;
}

function readBaseline() {
    return JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')).files;
}

/** Bandingkan hasil scan dengan baseline: kenaikan = pelanggaran; penurunan = baseline boleh diperketat. */
function compare(current, baseline) {
    const increased = [];
    const decreased = [];
    const files = new Set([...Object.keys(current), ...Object.keys(baseline)]);
    for (const file of files) {
        for (const name of Object.keys(PATTERNS)) {
            const now = (current[file] || {})[name] || 0;
            const base = (baseline[file] || {})[name] || 0;
            if (now > base) increased.push({ file, pattern: name, baseline: base, now });
            else if (now < base) decreased.push({ file, pattern: name, baseline: base, now });
        }
    }
    return { increased, decreased };
}

module.exports = { PATTERNS, RUNTIME, DRIVER_ALLOWLIST, DRIVER_PATTERNS, BASELINE_FILE, listFiles, scan, totals, readBaseline, compare };

if (require.main === module) {
    const current = scan();
    if (process.argv.includes('--write')) {
        fs.mkdirSync(path.dirname(BASELINE_FILE), { recursive: true });
        const body = {
            note: 'Baseline sintaks SQLite di kode runtime. Jumlah per file tidak boleh naik (tests/saas/static-sql-audit.test.js). Perbarui dengan: node scripts/pg/sqlite-syntax-baseline.js --write',
            totals: totals(current),
            files: current,
        };
        fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(body, null, 2)}\n`);
        console.log(`Baseline ditulis: ${path.relative(ROOT, BASELINE_FILE)} (${Object.keys(current).length} file)`);
    }
    const t = totals(current);
    for (const [k, n] of Object.entries(t)) console.log(`${k.padEnd(22)} ${String(n).padStart(5)}`);
    if (fs.existsSync(BASELINE_FILE)) {
        const { increased, decreased } = compare(current, readBaseline());
        console.log(`Dibanding baseline: ${increased.length} kenaikan, ${decreased.length} penurunan`);
        for (const d of increased) console.log(`  NAIK  ${d.file}  ${d.pattern}: ${d.baseline} → ${d.now}`);
        if (increased.length) process.exitCode = 1;
    }
}
