'use strict';

// Wizard migrasi SQLite lewat HTTP (app.js ASLI, boot aman): guard peran, upload multipart, analisis, eksekusi,
// polling status, isolasi job antar workspace, dan halaman superadmin. DB TERISOLASI: <DB>_smoke.
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';

const withDb = (url, db) => {
    const u = new URL(url);
    u.pathname = `/${db}`;
    return u.toString();
};
const SOURCE_DB = new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '');
const SMOKE_DB = process.env.SAAS_TEST_SMOKE_DB || (SOURCE_DB.endsWith('_smoke') ? SOURCE_DB : `${SOURCE_DB}_smoke`);
if (!/_smoke$/.test(SMOKE_DB)) throw new Error(`Test ini hanya boleh berjalan di DB berakhiran _smoke (${SMOKE_DB})`);
process.env.DATABASE_URL = withDb(process.env.DATABASE_URL, SMOKE_DB);
if (process.env.APP_DATABASE_URL) process.env.APP_DATABASE_URL = withDb(process.env.APP_DATABASE_URL, SMOKE_DB);

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const sqlite3 = require('sqlite3');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');
const { startApp, makeClient } = require('./_appServer');

const pg = require('../../services/pgPool');
const platformAuth = require('../../services/saas/platformAuthService');
const importer = require('../../services/saasSqliteImporterService');

const sfx = Date.now().toString(36);
const QUOTA = JSON.stringify({ max_customers: 100, max_routers: 10, max_olts: 10, max_aps: 10, max_admins: 10 });
const T = {
    a: { id: crypto.randomUUID(), slug: `zz-mig-a-${sfx}`, password: `Mig-${sfx}-a` },
    b: { id: crypto.randomUUID(), slug: `zz-mig-b-${sfx}`, password: `Mig-${sfx}-b` },
};
const SA = { email: `sa-mig-${sfx}@example.test`, password: `Super-${sfx}-Rahasia99` };
const BASE = '/admin/settings/migrate-sqlite';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-mig-http-'));
const dbFile = path.join(tmp, 'billing.db');
let app;
let http;

const host = (t) => `${t.slug}.localhost`;
const loc = (r) => {
    const l = r.headers.location || '';
    return l.startsWith('http') ? new URL(l).pathname + new URL(l).search : l;
};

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

async function login(t, username) {
    http.jars.delete(host(t));
    const r = await http.request('POST', host(t), '/admin/login', { form: { username, password: t.password } });
    assert.strictEqual(r.json && r.json.success, true, r.text.slice(0, 300));
}

before(async () => {
    await makeDb(dbFile, [
        'CREATE TABLE packages (id INTEGER PRIMARY KEY, name TEXT, price TEXT, speed TEXT)',
        'CREATE TABLE customers (id INTEGER PRIMARY KEY, username TEXT, name TEXT, phone TEXT, package_id INTEGER, join_date TEXT, status TEXT)',
        'CREATE TABLE invoices (id INTEGER PRIMARY KEY, customer_id INTEGER, package_id INTEGER, invoice_number TEXT, amount TEXT, due_date TEXT, status TEXT)',
        "INSERT INTO packages VALUES (1, 'Paket 10M', '100000', '10M'), (2, 'Paket 20M', '150000', '20M')",
        "INSERT INTO customers VALUES (1, 'http-c1', 'Pelanggan Satu', '0812990001', 2, '', 'active'), (2, 'http-c2', 'Pelanggan Dua', '0812990002', 1, '2024-01-01', 'active')",
        "INSERT INTO invoices VALUES (1, 1, 2, 'INV-H1', '150000', '2024-02-10', 'unpaid'), (2, 2, 1, 'INV-H2', '', '2024-02-10', 'unpaid')",
    ]);
    await owner(async (c) => {
        for (const t of Object.values(T)) {
            await c.query("INSERT INTO public.tenants (id, slug, name, status, custom_quota) VALUES ($1, $2, $3, 'active', $4::jsonb)", [t.id, t.slug, `ISP Mig ${t.slug}`, QUOTA]);
            const hash = await bcrypt.hash(t.password, 10);
            await c.query("INSERT INTO admins (tenant_id, username, name, password, role, is_active) VALUES ($1, 'owner', 'Pemilik', $2, 'super_admin', 1)", [t.id, hash]);
            await c.query("INSERT INTO admins (tenant_id, username, name, password, role, is_active) VALUES ($1, 'staf', 'Staf', $2, 'admin', 1)", [t.id, hash]);
        }
    });
    await platformAuth.createSuperadmin({ email: SA.email, name: 'SA Migrasi', password: SA.password });
    app = await startApp({ readyTimeoutMs: 180000 });
    http = makeClient(app.port);
});

after(async () => {
    if (app) await app.stop();
    await owner(async (c) => {
        await purgeTenants(c, Object.values(T).map((t) => t.id));
        await c.query("DELETE FROM public.saas_audit_logs WHERE actor_type = 'superadmin' AND actor_id IN (SELECT id::text FROM public.saas_superadmins WHERE email = $1)", [SA.email]);
        await c.query('DELETE FROM public.saas_superadmins WHERE email = $1', [SA.email]);
    });
    fs.rmSync(tmp, { recursive: true, force: true });
    await pg.close();
});

test('hanya pemilik workspace (super_admin) yang bisa membuka wizard', async () => {
    await login(T.a, 'staf');
    let r = await http.request('GET', host(T.a), BASE, { accept: 'text/html' });
    assert.strictEqual(r.status, 403);
    await login(T.a, 'owner');
    r = await http.request('GET', host(T.a), BASE, { accept: 'text/html' });
    assert.strictEqual(r.status, 200);
    assert.match(r.text, /Langkah 1/);
});

test('upload → analisis → eksekusi → laporan; file sementara dihapus; job tidak terbaca workspace lain', async () => {
    await login(T.a, 'owner');
    let r = await http.request('POST', host(T.a), `${BASE}/analyze`, {
        accept: 'text/html',
        multipart: { files: { billing_db: { filename: 'billing.txt', content: fs.readFileSync(dbFile) } } },
    });
    assert.strictEqual(r.status, 400);
    assert.match(r.text, /berekstensi \.db/);

    r = await http.request('POST', host(T.a), `${BASE}/analyze`, {
        accept: 'text/html',
        multipart: { files: { billing_db: { filename: 'billing.db', content: fs.readFileSync(dbFile) } } },
    });
    assert.strictEqual(r.status, 303, r.text.slice(0, 400));
    const jobUuid = new URLSearchParams(loc(r).split('?')[1]).get('job');
    assert.ok(jobUuid);
    r = await http.request('GET', host(T.a), loc(r), { accept: 'text/html' });
    assert.strictEqual(r.status, 200);
    assert.match(r.text, /Hasil analisis/);
    assert.match(r.text, /Mulai migrasi sekarang/);
    assert.ok(fs.existsSync(importer.jobDir(jobUuid)));

    // Workspace B tidak bisa membaca / mengeksekusi job workspace A
    await login(T.b, 'owner');
    r = await http.request('GET', host(T.b), `${BASE}/jobs/${jobUuid}/status`);
    assert.strictEqual(r.status, 404);
    r = await http.request('POST', host(T.b), `${BASE}/jobs/${jobUuid}/execute`, { accept: 'text/html', form: { mode: 'merge' } });
    assert.strictEqual(r.status, 404);

    r = await http.request('POST', host(T.a), `${BASE}/jobs/${jobUuid}/execute`, { accept: 'text/html', form: { mode: 'merge', quotaOverride: '1' } });
    assert.strictEqual(r.status, 303, r.text.slice(0, 400));
    let status = null;
    for (let i = 0; i < 60; i += 1) {
        const s = await http.request('GET', host(T.a), `${BASE}/jobs/${jobUuid}/status`);
        status = s.json && s.json.status;
        if (status !== 'running') break;
        await new Promise((res) => setTimeout(res, 500));
    }
    assert.strictEqual(status, 'completed');
    r = await http.request('GET', host(T.a), `${BASE}?job=${jobUuid}`, { accept: 'text/html' });
    assert.match(r.text, /Migrasi selesai/);
    assert.ok(!fs.existsSync(importer.jobDir(jobUuid)), 'file sementara tidak terhapus');

    const rows = await owner((c) =>
        c.query(
            `SELECT c.username, p.name FROM customers c JOIN packages p ON p.id = c.package_id
              WHERE c.tenant_id = $1 AND p.tenant_id = $1 ORDER BY 1`,
            [T.a.id]
        )
    );
    assert.deepStrictEqual(rows.rows.map((x) => [x.username, x.name]), [['http-c1', 'Paket 20M'], ['http-c2', 'Paket 10M']]);
    const audit = await owner((c) => c.query("SELECT count(*)::int AS n FROM saas_audit_logs WHERE tenant_id = $1 AND action = 'tenant.quota_override_import'", [T.a.id]));
    assert.strictEqual(audit.rows[0].n, 0, 'admin tenant tidak boleh memicu override kuota');
});

test('superadmin: halaman import workspace tampil (RBAC tenants.manage)', async () => {
    http.jars.delete('localhost');
    let r = await http.request('POST', 'localhost', '/superadmin/login', { form: { email: SA.email, password: SA.password }, accept: 'text/html' });
    assert.strictEqual(r.status, 303);
    r = await http.request('GET', 'localhost', `/superadmin/tenants/${T.b.id}/import-sqlite`, { accept: 'text/html' });
    assert.strictEqual(r.status, 200, r.text.slice(0, 300));
    assert.match(r.text, /Import SQLite/);
    assert.match(r.text, /Langkah 1/);
    r = await http.request('GET', 'localhost', `/superadmin/tenants/${T.b.id}`, { accept: 'text/html' });
    assert.match(r.text, /import-sqlite/);
});
