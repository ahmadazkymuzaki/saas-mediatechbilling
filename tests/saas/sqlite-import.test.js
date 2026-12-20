'use strict';

// Phase 7: scripts/pg/migrate-sqlite-to-pg.js — impor SQLite → PostgreSQL (dry-run, commit, --replace, nilai buruk,
// baris yatim, fidelitas baca aplikasi). Fixture SQLite kecil memakai id NEGATIF agar tidak bentrok dengan data
// tenant lain di DB dev dan tidak menaikkan sequence.

require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const sqlite3 = require('sqlite3');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'pg', 'migrate-sqlite-to-pg.js');
const sfx = crypto.randomBytes(3).toString('hex');
const SLUG = `zz-imp-${sfx}`;
const BAD_SLUG = `zz-impbad-${sfx}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-import-test-'));
const goodDir = path.join(tmp, 'good');
const badDir = path.join(tmp, 'bad');
const FK = { table: 'public.technician_activities', name: 'fk_technician_activities_technician_id' };
let fkWasValid = null;

async function owner(fn) {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
        return await fn(c);
    } finally {
        await c.end();
    }
}

function makeDb(file, statements) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(file, (err) => {
            if (err) return reject(err);
            db.exec(statements.join(';\n'), (e) => db.close(() => (e ? reject(e) : resolve())));
        });
    });
}

async function makeFixture(dir, { badValue = false } = {}) {
    fs.mkdirSync(dir, { recursive: true });
    await makeDb(path.join(dir, 'billing.db'), [
        'CREATE TABLE packages (id INTEGER PRIMARY KEY, name TEXT NOT NULL, speed TEXT NOT NULL, price REAL NOT NULL)',
        "INSERT INTO packages VALUES (-101, 'Paket Uji 10M', '10 Mbps', 150000)",
        'CREATE TABLE customers (id INTEGER PRIMARY KEY, username TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, package_id INTEGER, odp_id INTEGER, join_date TEXT, onu_index INTEGER)',
        `INSERT INTO customers VALUES (-201, 'zzimp_a', 'Pelanggan A', '0811', ${badValue ? "'abc'" : '-101'}, '', '2026-04-27', '0/2:12')`,
        "INSERT INTO customers VALUES (-202, 'zzimp_b', 'Pelanggan B', '0812', -101, NULL, '2026-03-22 16:08:36', NULL)",
        'CREATE TABLE invoices (id INTEGER PRIMARY KEY, customer_id INTEGER, package_id INTEGER, invoice_number TEXT NOT NULL, amount DECIMAL NOT NULL, due_date DATE NOT NULL, status TEXT, payment_date DATETIME, created_at DATETIME)',
        "INSERT INTO invoices VALUES (-301, -201, -101, 'INV-ZZ-1', 150000, '2026-05-01', 'paid', '2026-04-12T07:02:44.205Z', '2026-04-01 10:00:00.123')",
        "INSERT INTO invoices VALUES (-302, -202, -101, 'INV-ZZ-2', 150000.5, '2026-05-01', 'unpaid', NULL, '2026-04-01 10:00:00')",
        'CREATE TABLE technician_activities (id INTEGER PRIMARY KEY, technician_id INTEGER NOT NULL, activity_type TEXT NOT NULL, description TEXT NOT NULL, created_at DATETIME)',
        "INSERT INTO technician_activities VALUES (-401, -999, 'login', 'teknisi sudah dihapus', '2026-03-12 08:00:00')",
    ]);
    await makeDb(path.join(dir, 'logs.db'), [
        'CREATE TABLE monitor_logs (id INTEGER PRIMARY KEY, monitor_id INTEGER, status TEXT, ping_ms INTEGER, timestamp DATETIME)',
        "INSERT INTO monitor_logs VALUES (-501, 1, 'up', 12, '2026-12-01 00:00:00')",
        'CREATE TABLE downtime_logs (id INTEGER PRIMARY KEY, note TEXT)',
    ]);
    await makeDb(path.join(dir, 'mediatech_gis.sqlite'), ['CREATE TABLE IF NOT EXISTS _unused_placeholder (x INTEGER)', 'DROP TABLE _unused_placeholder']);
}

function runImport(dir, slug, extra = []) {
    const res = spawnSync(process.execPath, [SCRIPT, '--data-dir', dir, '--tenant', slug, '--regular-tenant', '--report', path.join(tmp, `${slug}.md`), ...extra], {
        cwd: ROOT,
        env: { ...process.env, IMPORT_VERBOSE: '' },
        encoding: 'utf8',
        timeout: 120000,
    });
    return { code: res.status, out: `${res.stdout}\n${res.stderr}` };
}

const tenantOf = (slug) => owner(async (c) => (await c.query('SELECT id, is_default, status FROM public.tenants WHERE slug = $1', [slug])).rows[0]);

before(async () => {
    await makeFixture(goodDir);
    await makeFixture(badDir, { badValue: true });
    fkWasValid = await owner(async (c) => {
        const r = await c.query('SELECT convalidated FROM pg_constraint WHERE conname = $1 AND conrelid = $2::regclass', [FK.name, FK.table]);
        return r.rows.length ? r.rows[0].convalidated : null;
    });
});

after(async () => {
    const ids = (await owner((c) => c.query('SELECT id FROM public.tenants WHERE slug = ANY($1)', [[SLUG, BAD_SLUG]]))).rows.map((r) => r.id);
    if (ids.length) await owner((c) => purgeTenants(c, ids));
    // Bila test ini yang mengubah FK menjadi NOT VALID (DB tanpa data impor), kembalikan seperti semula.
    if (fkWasValid === true) await owner((c) => c.query(`ALTER TABLE ${FK.table} VALIDATE CONSTRAINT "${FK.name}"`));
    fs.rmSync(tmp, { recursive: true, force: true });
    await require('../../services/pgPool').close();
});

test('normalize: konversi aman per tipe target; nilai yang tidak aman ditolak, bukan ditebak', () => {
    const { normalize } = require(SCRIPT);
    const col = (udt) => ({ udt });
    assert.deepStrictEqual(normalize('', col('int8'), 'int'), { v: null, note: "'' → NULL" });
    assert.strictEqual(normalize('42', col('int8'), 'int').v, 42);
    assert.strictEqual(normalize('true', col('int2'), 'int').v, 1);
    assert.ok(normalize('abc', col('int8'), 'int').err);
    assert.ok(normalize(1.5, col('int8'), 'int').err);
    assert.ok(normalize(40000, col('int2'), 'int').err);
    assert.strictEqual(normalize('2026-04-12T07:02:44.205Z', col('timestamptz'), 'ts').v, '2026-04-12T07:02:44.205Z');
    assert.strictEqual(normalize('2026-04-01 10:00', col('timestamptz'), 'ts').v, '2026-04-01 10:00');
    assert.ok(normalize('0000-00-00 00:00:00', col('timestamptz'), 'ts').err);
    assert.ok(normalize('kemarin', col('timestamptz'), 'ts').err);
    assert.deepStrictEqual(normalize('2026-05-01 08:00:00', col('date'), 'date'), { v: '2026-05-01', note: 'waktu dibuang (kolom DATE)' });
    assert.strictEqual(normalize('a\u0000b', col('text'), 'text').v, 'ab');
    assert.strictEqual(normalize(7, col('text'), 'text').v, '7');
    assert.ok(normalize('{rusak', col('jsonb'), 'json').err);
});

test('zonedToWib & nowWibSql: hanya nilai berzona yang digeser +7 jam; kolom UTC tidak termasuk', () => {
    const { zonedToWib, TZ_TO_WIB_COLUMNS } = require(SCRIPT);
    const { nowWibSql } = require('../../utils/billingPeriod');
    assert.deepStrictEqual(zonedToWib('2026-04-12T07:02:44.205Z'), { v: '2026-04-12 14:02:44', converted: true });
    assert.deepStrictEqual(zonedToWib('2026-12-31T22:00:00+00:00'), { v: '2027-01-01 05:00:00', converted: true });
    assert.deepStrictEqual(zonedToWib('2026-04-12 07:02:44'), { v: '2026-04-12 07:02:44', converted: false });
    assert.deepStrictEqual(zonedToWib(null), { v: null, converted: false });
    assert.ok(TZ_TO_WIB_COLUMNS.has('public.invoices.payment_date'));
    assert.ok(!TZ_TO_WIB_COLUMNS.has('public.customer_usage.last_updated'), 'kolom berkonvensi UTC tidak dikonversi');
    assert.strictEqual(nowWibSql(Date.UTC(2026, 3, 12, 20, 30, 0)), '2026-04-13 03:30:00');
});

test('dry-run: semua tahap dijalankan lalu ROLLBACK — tenant & baris tidak tersimpan', async () => {
    const r = runImport(goodDir, SLUG, ['--dry-run']);
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /DRY RUN selesai \(ROLLBACK\)/);
    assert.match(r.out, /verifikasi 5\/5 OK/);
    assert.strictEqual(await tenantOf(SLUG), undefined);
});

test('nilai yang tidak bisa dikonversi: impor dibatalkan seluruhnya dan dilaporkan per kolom/id', async () => {
    const r = runImport(badDir, BAD_SLUG);
    assert.strictEqual(r.code, 1, r.out);
    assert.match(r.out, /public\.customers\.package_id \(id -201\): teks bukan bilangan bulat/);
    assert.ok(!r.out.includes('abc'), 'isi nilai tidak dicetak');
    assert.strictEqual(await tenantOf(BAD_SLUG), undefined, 'tenant ikut di-ROLLBACK');
});

test('impor: data masuk ke tenant, dinormalisasi, terverifikasi; baris yatim dipertahankan', async () => {
    const r = runImport(goodDir, SLUG);
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /Impor selesai \(COMMIT\)/);
    assert.match(r.out, /5 diimpor \+ 1 dilewati = 6 tabel sumber; verifikasi 5\/5 OK/);
    const t = await tenantOf(SLUG);
    assert.ok(t && t.is_default === false && t.status === 'active');

    const rows = await owner(async (c) => ({
        customers: (await c.query('SELECT id, odp_id, onu_index, package_id FROM public.customers WHERE tenant_id = $1 ORDER BY id', [t.id])).rows,
        invoices: (await c.query("SELECT id, amount, to_char(payment_date AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.MS') AS pd FROM public.invoices WHERE tenant_id = $1 ORDER BY id", [t.id])).rows,
        orphan: (await c.query('SELECT count(*)::int AS n FROM public.technician_activities WHERE tenant_id = $1', [t.id])).rows[0].n,
        fk: (await c.query('SELECT convalidated FROM pg_constraint WHERE conname = $1 AND conrelid = $2::regclass', [FK.name, FK.table])).rows[0],
        seq: (await c.query("SELECT last_value FROM public.customers_id_seq")).rows[0],
    }));
    assert.deepStrictEqual(rows.customers.map((x) => [Number(x.id), x.odp_id, x.onu_index, Number(x.package_id)]), [
        [-202, null, null, -101],
        [-201, null, '0/2:12', -101],
    ]);
    assert.deepStrictEqual(rows.invoices.map((x) => [Number(x.id), Number(x.amount), x.pd]), [
        [-302, 150000.5, null],
        [-301, 150000, '2026-04-12 14:02:44.000'], // ISO-UTC → WIB-naif (keputusan §12.4)
    ]);
    assert.strictEqual(rows.orphan, 1, 'baris yatim tidak dihapus');
    assert.strictEqual(rows.fk.convalidated, false, 'FK dengan baris yatim menjadi NOT VALID');
    assert.ok(Number(rows.seq.last_value) > 0, 'id negatif tidak menurunkan sequence');

    const report = fs.readFileSync(path.join(tmp, `${SLUG}.md`), 'utf8');
    assert.match(report, /\*\*5\/5 OK\*\*/);
    assert.match(report, /`logs\.downtime_logs` \| — \| - \| 0 \| - \| dilewati/);
    assert.match(report, /odp_id: '' → NULL ×1/);
    assert.match(report, /payment_date: ISO-UTC → WIB-naif \(\+7 jam\) ×1/);
    assert.ok(!report.includes('Pelanggan A') && !report.includes('0811'), 'laporan tanpa isi data pelanggan');
});

test('jalankan ulang: ditolak tanpa --replace; --replace hanya mengganti data tenant ini', async () => {
    const again = runImport(goodDir, SLUG);
    assert.strictEqual(again.code, 1);
    assert.match(again.out, /sudah berisi data .*--replace/s);

    // Hanya tenant nyata (bukan zz-* milik suite lain yang berjalan paralel dan sedang membuat/menghapus data)
    const NON_TEST_CUSTOMERS = "SELECT count(*)::int AS n FROM public.customers c JOIN public.tenants t ON t.id = c.tenant_id WHERE t.slug NOT LIKE 'zz-%'";
    const before = await owner(async (c) => (await c.query(NON_TEST_CUSTOMERS)).rows[0].n);
    const r = runImport(goodDir, SLUG, ['--replace']);
    assert.strictEqual(r.code, 0, r.out);
    const t = await tenantOf(SLUG);
    const after = await owner(async (c) => ({
        mine: (await c.query('SELECT count(*)::int AS n FROM public.customers WHERE tenant_id = $1', [t.id])).rows[0].n,
        all: (await c.query(NON_TEST_CUSTOMERS)).rows[0].n,
    }));
    assert.strictEqual(after.mine, 2);
    assert.strictEqual(after.all, before, 'tenant lain tidak tersentuh');
});

test('--verify-only: nilai yang dibaca aplikasi (pgPool, RLS) sama dengan SQLite', () => {
    const res = spawnSync(process.execPath, [SCRIPT, '--verify-only', '--data-dir', goodDir, '--tenant', SLUG, '--report', path.join(tmp, 'fidelity.md')], {
        cwd: ROOT,
        env: process.env,
        encoding: 'utf8',
        timeout: 120000,
    });
    assert.strictEqual(res.status, 0, `${res.stdout}\n${res.stderr}`);
    assert.match(res.stdout, /tabel dengan nilai berbeda: 0/);
    const md = fs.readFileSync(path.join(tmp, 'fidelity.md'), 'utf8');
    // ISO-UTC di kolom berkonvensi WIB: dikonversi dan cocok dengan nilai harapan
    assert.match(md, /## ISO-UTC dikonversi[^#]*`public\.invoices` \| payment_date ×1/);
});
