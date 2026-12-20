'use strict';

// Phase 8 butir 1, audit pragmatis (keputusan user 2026-12-20): mode SQLite produksi tetap jalan sampai cutover,
// jadi sintaks SQLite di kode runtime belum dihapus. Yang dibuktikan di sini:
//   1. driver sqlite3 hanya disentuh adapter services/dbConnection.js, dan adapter itu tidak dimuat di mode PostgreSQL;
//   2. jumlah sintaks SQLite per file tidak bertambah dibanding baseline (kode baru wajib SQL netral / native PG);
//   3. setiap string SQL statis, setelah diterjemahkan seperti di runtime, lolos PREPARE di PostgreSQL (0 error);
//   4. setiap pola SQLite dari brief diterjemahkan menjadi SQL PostgreSQL tanpa sisa sintaks SQLite.
require('dotenv').config({ quiet: true });

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const audit = require('../../scripts/pg/sqlite-syntax-baseline');
const ROOT = path.resolve(__dirname, '..', '..');

test('driver sqlite3 hanya di adapter services/dbConnection.js', () => {
    const current = audit.scan();
    const offenders = [];
    for (const [file, counts] of Object.entries(current)) {
        for (const p of audit.DRIVER_PATTERNS) if (counts[p] && !audit.DRIVER_ALLOWLIST.has(file)) offenders.push(`${file}: ${p} ×${counts[p]}`);
    }
    assert.deepStrictEqual(offenders, [], 'akses sqlite3 langsung di luar adapter');
    // Tidak ada file runtime yang memuat driver sqlite3 lewat jalur lain (mis. require('sqlite3/lib/…'))
    for (const file of audit.listFiles()) {
        if (audit.DRIVER_ALLOWLIST.has(file)) continue;
        const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
        assert.ok(!/require\(\s*['"]sqlite3\//.test(text), `${file} memuat submodul sqlite3`);
    }
});

test('mode PostgreSQL: adapter tidak memuat driver sqlite3', () => {
    const r = spawnSync(
        process.execPath,
        ['-e', `
            process.env.DB_ENGINE = 'postgres';
            require('./services/dbService');
            require('./services/database');
            const loaded = Object.keys(require.cache).some((k) => /[\\\\/]node_modules[\\\\/]sqlite3[\\\\/]/.test(k));
            console.log(JSON.stringify({ loaded }));
            process.exit(0);
        `],
        { cwd: ROOT, encoding: 'utf8', timeout: 60000, env: { ...process.env, DB_ENGINE: 'postgres' } }
    );
    assert.strictEqual(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.strictEqual(out.loaded, false, 'sqlite3 ter-require saat DB_ENGINE=postgres');
});

test('sintaks SQLite per file tidak bertambah dibanding baseline', () => {
    const { increased, decreased } = audit.compare(audit.scan(), audit.readBaseline());
    const msg = increased.map((d) => `${d.file} ${d.pattern}: ${d.baseline} → ${d.now}`).join('\n');
    assert.deepStrictEqual(increased, [], `Sintaks SQLite baru di kode runtime — tulis SQL netral/native PG:\n${msg}`);
    if (decreased.length) {
        // Bukan kegagalan: baseline boleh diperketat (node scripts/pg/sqlite-syntax-baseline.js --write)
        console.log(`[static-sql-audit] ${decreased.length} pola berkurang; baseline bisa diperbarui.`);
    }
});

test('validator: semua SQL statis runtime lolos PREPARE PostgreSQL setelah diterjemahkan (0 error)', () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mt-vsql-')), 'r.json');
    try {
        const r = spawnSync(process.execPath, ['scripts/pg/validate-sql.js', '--json', out], { cwd: ROOT, encoding: 'utf8', timeout: 240000 });
        assert.ok(fs.existsSync(out), `validator tidak menulis laporan: ${r.stderr || r.stdout}`);
        const { stats, results } = JSON.parse(fs.readFileSync(out, 'utf8'));
        const errors = results.filter((x) => x.kind === 'error' || x.kind === 'translate');
        assert.strictEqual(stats.errors, 0, errors.slice(0, 5).map((e) => `${e.file}:${e.line} ${e.message}`).join('\n'));
        assert.strictEqual(stats.translateErrors, 0);
        assert.ok(stats.statements > 2500, `cakupan validator terlalu kecil (${stats.statements})`);
        assert.strictEqual(r.status, 0, r.stderr);
    } finally {
        fs.rmSync(path.dirname(out), { recursive: true, force: true });
    }
});

test('setiap pola SQLite dari brief diterjemahkan tanpa sisa sintaks SQLite', () => {
    const { translate } = require('../../services/pg/sqlTranslator');
    const meta = {
        getTable: () => ({ hasId: true, tenantScoped: true, uniques: [{ primary: true, cols: ['id'] }, { primary: false, cols: ['tenant_id', 'key'] }] }),
        pickConflictTarget: () => ['tenant_id', 'key'],
    };
    const samples = [
        "INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)",
        "INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)",
        "SELECT * FROM invoices WHERE created_at > datetime('now', '-7 days')",
        "SELECT strftime('%Y-%m', created_at) AS m FROM invoices",
        "SELECT julianday('now') - julianday(due_date) AS d FROM invoices",
        "SELECT * FROM logs_db.monitor_logs",
        "SELECT name FROM sqlite_master WHERE type = 'table'",
    ];
    for (const sql of samples) {
        const r = translate(sql, ['a', 'b'], { metadata: meta });
        assert.ok(r.sql, `${sql} tidak boleh dilewati`);
        for (const [name, re] of Object.entries(audit.PATTERNS)) {
            // sqlite_master diterjemahkan jadi subquery katalog PG beralias "sqlite_master": yang dilarang hanya referensi tabelnya
            const check = name === 'sqlite_master' ? /\bFROM\s+sqlite_master\b/gi : re;
            check.lastIndex = 0;
            assert.ok(!check.test(r.sql), `${name} tersisa setelah terjemahan: ${r.sql.slice(0, 200)}`);
        }
    }
    // PRAGMA & ATTACH: tidak pernah dikirim ke PostgreSQL
    for (const sql of ["ATTACH DATABASE 'x.db' AS logs_db", 'PRAGMA journal_mode = WAL', 'PRAGMA logs_db.wal_checkpoint(TRUNCATE)']) {
        const r = translate(sql, [], { metadata: meta });
        assert.ok(r.skipped && r.sql === null, `${sql} harus dilewati, bukan dikirim`);
    }
});
