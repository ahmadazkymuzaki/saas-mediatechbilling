'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { translate, splitStatements, SqlTranslateError } = require('../../services/pg/sqlTranslator');

// Metadata tiruan (bentuk sama dengan SchemaMetadata)
const meta = {
    tables: {
        app_settings: { hasId: true, tenantScoped: true, uniques: [{ primary: true, cols: ['id'] }, { primary: false, cols: ['tenant_id', 'key'] }] },
        whatsapp_templates: { hasId: true, tenantScoped: true, uniques: [{ primary: true, cols: ['tenant_id', 'id'] }] },
        noc_permissions: { hasId: false, tenantScoped: false, uniques: [{ primary: true, cols: ['code'] }] },
        customers: { hasId: true, tenantScoped: true, uniques: [{ primary: true, cols: ['id'] }, { primary: false, cols: ['tenant_id', 'username'] }] },
        olt_onu_state: { hasId: false, tenantScoped: true, uniques: [{ primary: true, cols: ['tenant_id', 'olt_id', 'onu_index'] }] },
    },
    getTable(n) { return this.tables[n] || null; },
    pickConflictTarget(n, cols) {
        const t = this.tables[n];
        for (const u of t.uniques) {
            const need = u.cols.filter((c) => c !== 'tenant_id');
            if (need.every((c) => cols.includes(c))) return u.cols;
        }
        return null;
    },
};
const tr = (sql, params = [], opts = {}) => translate(sql, params, { metadata: meta, ...opts });

test('placeholder ? → $n, tidak menyentuh isi string literal', () => {
    const r = tr("SELECT * FROM customers WHERE name = ? AND note = 'apa? ya' AND id = ?", ['a', 5]);
    assert.strictEqual(r.sql, "SELECT * FROM customers WHERE name = $1 AND note = 'apa? ya' AND id = $2");
    assert.deepStrictEqual(r.params, ['a', 5]);
});

test('komentar SQL & escape kutip tetap utuh', () => {
    const r = tr("SELECT 'it''s ?' AS x -- komentar ?\n, ? AS y", [1]);
    assert.strictEqual(r.sql, "SELECT 'it''s ?' AS x -- komentar ?\n, $1 AS y");
});

test('query native PostgreSQL ($1) tidak diterjemahkan', () => {
    const sql = 'SELECT * FROM t WHERE a LIKE $1';
    const r = tr(sql, ['x']);
    assert.strictEqual(r.sql, sql);
    assert.strictEqual(r.native, true);
});

test('LIKE → ILIKE (SQLite LIKE case-insensitive), NOT LIKE juga', () => {
    assert.strictEqual(tr('SELECT 1 FROM c WHERE a LIKE ? AND b NOT LIKE ?', ['%x%', 'y']).sql, 'SELECT 1 FROM c WHERE CAST(a AS TEXT) ILIKE $1 AND CAST(b AS TEXT) NOT ILIKE $2');
});

test('datetime/date/strftime/julianday dengan modifier', () => {
    assert.strictEqual(tr("SELECT datetime('now')").sql, 'SELECT now()');
    assert.strictEqual(tr("SELECT datetime('now', '+7 hours')").sql, "SELECT (now() + interval '+7 hours')");
    assert.strictEqual(tr("DELETE FROM x WHERE created_at < datetime('now', '-30 days')").sql, "DELETE FROM x WHERE created_at < (now() + interval '-30 days')");
    assert.strictEqual(tr("SELECT date('now')").sql, 'SELECT (now())::date');
    assert.strictEqual(tr('SELECT date(created_at) FROM x').sql, 'SELECT ((created_at)::timestamptz)::date FROM x');
    assert.strictEqual(tr("SELECT strftime('%Y-%m', paid_at) FROM p").sql, "SELECT to_char((paid_at)::timestamptz, 'YYYY-MM') FROM p");
    assert.strictEqual(tr("SELECT strftime('%Y-%m-%dT%H:%M', x) FROM p").sql, "SELECT to_char((x)::timestamptz, 'YYYY-MM-DD\"T\"HH24:MI') FROM p");
    assert.match(tr("SELECT julianday('now') - julianday(due_date) FROM i").sql, /EXTRACT\(EPOCH FROM now\(\)\) \/ 86400\.0 \+ 2440587\.5\) - \(EXTRACT\(EPOCH FROM \(due_date\)::timestamptz\)/);
    assert.strictEqual(tr("SELECT date('now', 'start of month')").sql, "SELECT (date_trunc('month', now()))::date");
});

test('modifier dinamis & urutan parameter tetap benar', () => {
    const r = tr("SELECT * FROM j WHERE a = ? AND locked_at <= datetime('now', ?) AND b = ?", [1, '-60 seconds', 2]);
    assert.strictEqual(r.sql, 'SELECT * FROM j WHERE a = $1 AND locked_at <= (now() + ($2)::interval) AND b = $3');
    assert.deepStrictEqual(r.params, [1, '-60 seconds', 2]);
    const r2 = tr("SELECT datetime('now', '-' || ? || ' days')", [7]);
    assert.strictEqual(r2.sql, "SELECT (now() + ('-' || $1 || ' days')::interval)");
});

test('strftime %s dan %w', () => {
    assert.strictEqual(tr("SELECT strftime('%s', 'now')").sql, 'SELECT (EXTRACT(EPOCH FROM now())::bigint)');
    assert.strictEqual(tr("SELECT strftime('%w', d) FROM t").sql, 'SELECT ((EXTRACT(DOW FROM (d)::timestamptz)::int)::text) FROM t');
});

test('INSERT OR IGNORE → ON CONFLICT DO NOTHING', () => {
    assert.strictEqual(tr('INSERT OR IGNORE INTO noc_permissions (code, name) VALUES (?, ?)', ['a', 'b']).sql,
        'INSERT INTO noc_permissions (code, name) VALUES ($1, $2) ON CONFLICT DO NOTHING');
});

test('INSERT OR REPLACE → ON CONFLICT (tenant_id, key) DO UPDATE', () => {
    assert.strictEqual(tr('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', ['k', 'v']).sql,
        'INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (tenant_id, key) DO UPDATE SET value = EXCLUDED.value');
    assert.strictEqual(tr('REPLACE INTO olt_onu_state (olt_id, onu_index, status) VALUES (?,?,?)', [1, '0/1:2', 'up']).sql,
        'INSERT INTO olt_onu_state (olt_id, onu_index, status) VALUES ($1,$2,$3) ON CONFLICT (tenant_id, olt_id, onu_index) DO UPDATE SET status = EXCLUDED.status');
});

test('INSERT OR REPLACE tanpa kolom unik yang tercakup → error jelas', () => {
    assert.throws(() => tr('INSERT OR REPLACE INTO customers (name) VALUES (?)', ['x']), SqlTranslateError);
});

test('ON CONFLICT(kolom) pada tabel tenant mendapat tenant_id', () => {
    assert.strictEqual(tr('INSERT INTO customers (username, name) VALUES (?, ?) ON CONFLICT(username) DO UPDATE SET name = excluded.name', ['u', 'n']).sql,
        'INSERT INTO customers (username, name) VALUES ($1, $2) ON CONFLICT (tenant_id, username) DO UPDATE SET name = excluded.name');
});

test('RETURNING id otomatis untuk lastID hanya bila tabel punya id', () => {
    assert.strictEqual(tr('INSERT INTO customers (name) VALUES (?)', ['x'], { returningId: true }).sql, 'INSERT INTO customers (name) VALUES ($1) RETURNING id');
    assert.strictEqual(tr('INSERT INTO olt_onu_state (olt_id) VALUES (?)', [1], { returningId: true }).sql, 'INSERT INTO olt_onu_state (olt_id) VALUES ($1)');
    assert.strictEqual(tr('INSERT OR IGNORE INTO customers (name) VALUES (?)', ['x'], { returningId: true }).sql,
        'INSERT INTO customers (name) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id');
});

test('logs_db. → logs., IFNULL, GROUP_CONCAT, MAX(a,b), ROUND(x,n), ==, COLLATE NOCASE', () => {
    assert.strictEqual(tr('SELECT * FROM logs_db.activity_logs').sql, 'SELECT * FROM logs.activity_logs');
    assert.strictEqual(tr('SELECT IFNULL(a, 0) FROM t').sql, 'SELECT COALESCE(a, 0) FROM t');
    assert.strictEqual(tr('SELECT GROUP_CONCAT(name) FROM t').sql, "SELECT string_agg(CAST(name AS TEXT), ',') FROM t");
    assert.strictEqual(tr("SELECT GROUP_CONCAT(DISTINCT name, '; ') FROM t").sql, "SELECT string_agg(DISTINCT CAST(name AS TEXT), '; ') FROM t");
    assert.strictEqual(tr('SELECT MAX(a, b), MAX(c) FROM t').sql, 'SELECT GREATEST(a, b), MAX(c) FROM t');
    assert.strictEqual(tr('SELECT ROUND(x, 2) FROM t').sql, 'SELECT round(CAST(x AS NUMERIC), 2) FROM t');
    assert.strictEqual(tr('SELECT 1 FROM t WHERE a == ? ORDER BY name COLLATE NOCASE', [1]).sql, 'SELECT 1 FROM t WHERE a = $1 ORDER BY name');
});

test('string ber-kutip ganda gaya SQLite menjadi literal bila dipakai sebagai nilai', () => {
    assert.strictEqual(tr('SELECT * FROM t WHERE status = "active" AND "name" IS NOT NULL').sql, `SELECT * FROM t WHERE status = 'active' AND "name" IS NOT NULL`);
    assert.strictEqual(tr('SELECT * FROM t WHERE s IN ("a", "b")').sql, "SELECT * FROM t WHERE s IN ('a', 'b')");
});

test('PRAGMA: table_info → katalog, lainnya di-skip', () => {
    const r = tr('PRAGMA table_info(customers)');
    assert.match(r.sql, /FROM pg_attribute/);
    assert.match(r.sql, /c\.relname = 'customers'/);
    assert.strictEqual(tr('PRAGMA journal_mode = WAL').sql, null);
    assert.strictEqual(tr('PRAGMA foreign_keys = ON').sql, null);
    assert.match(tr('PRAGMA logs_db.table_info(activity_logs)').sql, /'logs'/);
});

test('sqlite_master → subquery katalog PostgreSQL', () => {
    const r = tr("SELECT name FROM sqlite_master WHERE type='table' AND name = ?", ['customers']);
    assert.match(r.sql, /FROM \(SELECT 'table'::text AS type/);
    assert.match(r.sql, /AS sqlite_master WHERE type='table' AND name = \$1$/);
});

test('ATTACH, CREATE TRIGGER, VACUUM di-skip', () => {
    assert.strictEqual(tr("ATTACH DATABASE 'x.db' AS logs_db").sql, null);
    assert.strictEqual(tr('CREATE TRIGGER IF NOT EXISTS t AFTER UPDATE ON x BEGIN UPDATE x SET a=1; END').sql, null);
    assert.strictEqual(tr('VACUUM').sql, null);
});

test('DDL: AUTOINCREMENT, DATETIME, BOOLEAN, ADD COLUMN IF NOT EXISTS', () => {
    assert.strictEqual(tr('CREATE TABLE IF NOT EXISTS z (id INTEGER PRIMARY KEY AUTOINCREMENT, at DATETIME DEFAULT CURRENT_TIMESTAMP, ok BOOLEAN, r REAL)').sql,
        'CREATE TABLE IF NOT EXISTS z (id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP, ok SMALLINT, r DOUBLE PRECISION)');
    assert.strictEqual(tr('ALTER TABLE customers ADD COLUMN foo TEXT').sql, 'ALTER TABLE customers ADD COLUMN IF NOT EXISTS foo TEXT');
});

test('BEGIN IMMEDIATE → BEGIN', () => {
    assert.strictEqual(tr('BEGIN IMMEDIATE TRANSACTION').sql, 'BEGIN');
    assert.strictEqual(tr('BEGIN EXCLUSIVE').sql, 'BEGIN');
});

test('parameter: undefined → null, boolean → 1/0, named params objek', () => {
    assert.deepStrictEqual(tr('SELECT ?, ?, ?', [undefined, true, false]).params, [null, 1, 0]);
    const r = translate('SELECT * FROM t WHERE a = $a AND b = :b', { $a: 1, b: 2 }, { metadata: meta, forceTranslate: true });
    assert.strictEqual(r.sql, 'SELECT * FROM t WHERE a = $1 AND b = $2');
    assert.deepStrictEqual(r.params, [1, 2]);
});

test('kata "update(" / kolom bertitik tidak dianggap fungsi date()', () => {
    assert.strictEqual(tr('UPDATE t SET a = ? WHERE x.date = ?', [1, 2]).sql, 'UPDATE t SET a = $1 WHERE x.date = $2');
});

test('splitStatements menghormati literal', () => {
    assert.deepStrictEqual(splitStatements("INSERT INTO a VALUES ('x;y'); DELETE FROM b;"), ["INSERT INTO a VALUES ('x;y')", 'DELETE FROM b']);
});

test('alias camelCase & alias kutip tunggal dipertahankan (SQLite row.totalCount)', () => {
    const r = translate("SELECT COUNT(*) AS totalCount, SUM(x) AS 'total sum' FROM (SELECT 1 AS innerCnt) sub WHERE sub.innerCnt > ? ORDER BY totalCount", [1]);
    assert.equal(r.sql, 'SELECT COUNT(*) AS "totalCount", SUM(x) AS "total sum" FROM (SELECT 1 AS "innerCnt") sub WHERE sub."innerCnt" > $1 ORDER BY "totalCount"');
});

test('fungsi string menerima nilai non-teks (substr tanggal, length angka)', () => {
    const r = translate('SELECT substr(collected_at, 1, 7) AS ym, length(id) FROM t WHERE substring(x FROM 2) = ?', ['a']);
    assert.equal(r.sql, 'SELECT substr(CAST(collected_at AS TEXT), 1, 7) AS ym, length(CAST(id AS TEXT)) FROM t WHERE substring(x FROM 2) = $1');
});

test("perbandingan = '' pada kondisi di-cast ke TEXT, assignment SET tidak", () => {
    const r = translate("UPDATE t SET note = '', x = ? WHERE (stale_since IS NULL OR o.stale_since = '') AND name != ''", [1]);
    assert.equal(r.sql, "UPDATE t SET note = '', x = $1 WHERE (stale_since IS NULL OR CAST(o.stale_since AS TEXT) = '') AND CAST(name AS TEXT) != ''");
});

test('komentar pembuka tidak menyembunyikan DDL (file .sql legacy)', () => {
    const r = translate('-- tabel FCM\n/* catatan */\nCREATE TABLE IF NOT EXISTS fcm_x (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at DATETIME)', []);
    assert.equal(r.sql, 'CREATE TABLE IF NOT EXISTS fcm_x (id BIGSERIAL PRIMARY KEY, created_at TIMESTAMPTZ)');
    assert.equal(translate('-- hanya komentar\n', []).sql, null);
});

test("printf('%0Nd', x) → lpad; format lain ditolak jelas (Phase 8)", () => {
    const r = tr("SELECT 'PSB-' || printf('%04d', c.id) AS n FROM customers c");
    assert.strictEqual(r.sql, "SELECT 'PSB-' || lpad(CAST(CAST(c.id AS BIGINT) AS TEXT), 4, '0') AS n FROM customers c");
    assert.match(tr("SELECT printf('%d', 5) AS n").sql, /CAST\(CAST\(5 AS BIGINT\) AS TEXT\)/);
    assert.throws(() => tr("SELECT printf('%.2f', 5) AS n"), SqlTranslateError);
});
