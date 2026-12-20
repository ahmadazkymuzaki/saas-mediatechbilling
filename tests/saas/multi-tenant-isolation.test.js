'use strict';

// Phase 8 butir 3: isolasi multi-tenant end-to-end lewat app.js ASLI (boot aman, tanpa worker/koneksi keluar).
// Dua tenant (isp-alpha & isp-beta) dengan username admin "admin", nomor invoice, serial ONU, dan kode ODP yang SAMA
// (membuktikan composite UNIQUE per tenant). Dari sesi isp-alpha: daftar tidak memuat data isp-beta, akses/ubah/hapus
// ID milik isp-beta dijawab 403/404 dan barisnya tetap utuh; kuota paket menolak pelanggan/router/OLT/AP berlebih.
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');
const { startApp, makeClient } = require('./_appServer');

const pg = require('../../services/pgPool');
const { runWithTenant } = require('../../services/tenantContext');

const sfx = Date.now().toString(36);
const PLAN_CODE = `zz-iso-${sfx}`;
const SHARED = { invoice: `INV-ZZ-${sfx}`, odp: `ODP-ZZ-${sfx}`, onuSn: `ZTEGZZ${sfx}`.toUpperCase(), phone: '081199900001' };
const T = {
    alpha: { id: crypto.randomUUID(), slug: `zz-isp-alpha-${sfx}`, label: 'Alpha', password: `Alpha-${sfx}-pw` },
    beta: { id: crypto.randomUUID(), slug: `zz-isp-beta-${sfx}`, label: 'Beta', password: `Beta-${sfx}-pw` },
};
let planId;
let app;
let http;

async function owner(fn) {
    const c = new Client({ connectionString: process.env.DATABASE_URL, options: '-c search_path=public,gis,logs' });
    await c.connect();
    try {
        return await fn(c);
    } finally {
        await c.end();
    }
}

const host = (t) => `${t.slug}.localhost`;
const one = async (c, sql, params) => (await c.query(sql, params)).rows[0];

async function seedTenant(c, t, n) {
    await c.query("INSERT INTO public.tenants (id, slug, name, status, plan_id) VALUES ($1, $2, $3, 'active', $4)", [t.id, t.slug, `ISP ${t.label} ${sfx}`, planId]);
    const hash = await bcrypt.hash(t.password, 10);
    t.adminId = (await one(c, "INSERT INTO admins (tenant_id, username, name, password, role, is_active) VALUES ($1, 'admin', $2, $3, 'admin', 1) RETURNING id", [t.id, `Admin ${t.label}`, hash])).id;
    const pkg = (await one(c, "INSERT INTO packages (tenant_id, name, speed, price) VALUES ($1, $2, '20 Mbps', 150000) RETURNING id", [t.id, `Paket ${t.label} ${sfx}`])).id;
    t.customerName = `Pelanggan ${t.label} ${sfx}`;
    t.customerId = (await one(c, 'INSERT INTO customers (tenant_id, username, name, phone, package_id) VALUES ($1, $2, $3, $4, $5) RETURNING id', [t.id, `${t.label.toLowerCase()}-${sfx}`, t.customerName, SHARED.phone, pkg])).id;
    t.invoiceId = (await one(c, "INSERT INTO invoices (tenant_id, customer_id, package_id, invoice_number, amount, due_date, status) VALUES ($1, $2, $3, $4, 150000, '2026-12-31', 'unpaid') RETURNING id", [t.id, t.customerId, pkg, SHARED.invoice])).id;
    t.routerId = (await one(c, "INSERT INTO routers (tenant_id, name, ip_address, username, password) VALUES ($1, $2, $3, 'api', 'x') RETURNING id", [t.id, `Router ${t.label} ${sfx}`, `192.0.2.${n}`])).id;
    t.oltId = (await one(c, "INSERT INTO olts (tenant_id, name, ip_address, username, password, brand) VALUES ($1, $2, $3, 'admin', 'x', 'zte') RETURNING id", [t.id, `OLT ${t.label} ${sfx}`, `192.0.2.${n + 10}`])).id;
    t.onuId = (await one(c, 'INSERT INTO onu_devices (tenant_id, name, serial_number) VALUES ($1, $2, $3) RETURNING id', [t.id, `ONU ${t.label} ${sfx}`, SHARED.onuSn])).id;
    t.apId = (await one(c, "INSERT INTO access_points (tenant_id, name, ip_address) VALUES ($1, $2, $3) RETURNING id", [t.id, `AP ${t.label} ${sfx}`, `192.0.2.${n + 20}`])).id;
    t.odpId = (await one(c, 'INSERT INTO odps (tenant_id, name, code, latitude, longitude) VALUES ($1, $2, $3, -7.1, 110.4) RETURNING id', [t.id, SHARED.odp, SHARED.odp])).id;
    t.gisUuid = crypto.randomUUID();
    await c.query("INSERT INTO gis.gis_features (tenant_id, uuid, layer_code, name, status, latitude, longitude, geometry_type) VALUES ($1, $2, 'odp', $3, 'active', -7.1, 110.4, 'Point')", [t.id, t.gisUuid, `Fitur ${t.label} ${sfx}`]);
}

/** Snapshot baris milik tenant (koneksi owner, tanpa RLS) untuk membuktikan tidak ada yang berubah. */
async function snapshot(t) {
    return owner(async (c) => {
        const q = async (sql, p) => (await c.query(sql, p)).rows;
        return {
            customer: await q('SELECT id, name, phone FROM customers WHERE id = $1', [t.customerId]),
            invoice: await q('SELECT id, status, amount FROM invoices WHERE id = $1', [t.invoiceId]),
            router: await q('SELECT id, name, ip_address FROM routers WHERE id = $1', [t.routerId]),
            olt: await q('SELECT id, name, ip_address FROM olts WHERE id = $1', [t.oltId]),
            ap: await q('SELECT id, name, ip_address FROM access_points WHERE id = $1', [t.apId]),
            odp: await q('SELECT id, name, code FROM odps WHERE id = $1', [t.odpId]),
            gis: await q('SELECT uuid, name, deleted_at FROM gis.gis_features WHERE uuid = $1', [t.gisUuid]),
        };
    });
}

before(async () => {
    await owner(async (c) => {
        // Kuota pas dengan data awal: setiap penambahan harus ditolak
        planId = (await one(
            c,
            `INSERT INTO public.saas_plans (code, name, price_monthly, price_yearly, max_customers, max_routers, max_olts, max_aps, max_admins, features, trial_days, is_public, is_active, sort_order)
             VALUES ($1, $2, 100000, 1000000, 1, 1, 1, 1, 2, '{"gis_fnms": true, "noc_olt": true, "mikrotik_snmp": true}'::jsonb, 14, false, true, 999) RETURNING id`,
            [PLAN_CODE, `Paket Isolasi ${sfx}`]
        )).id;
        await seedTenant(c, T.alpha, 1);
        await seedTenant(c, T.beta, 2);
    });
    app = await startApp();
    http = makeClient(app.port);
});

after(async () => {
    if (app) await app.stop();
    await owner(async (c) => {
        await purgeTenants(c, [T.alpha.id, T.beta.id]);
        await c.query('DELETE FROM public.saas_plans WHERE id = $1', [planId]);
    });
    await pg.close();
});

async function login(t, password = t.password) {
    return http.request('POST', host(t), '/admin/login', { form: { username: 'admin', password } });
}

test('composite UNIQUE: username admin, nomor invoice, serial ONU, kode ODP sama di dua tenant', async () => {
    const rows = await owner((c) => c.query('SELECT tenant_id, count(*)::int n FROM admins WHERE username = $1 AND tenant_id = ANY($2::uuid[]) GROUP BY tenant_id', ['admin', [T.alpha.id, T.beta.id]]));
    assert.strictEqual(rows.rowCount, 2);
    const odps = await owner((c) => c.query('SELECT count(*)::int n FROM odps WHERE code = $1', [SHARED.odp]));
    assert.strictEqual(odps.rows[0].n, 2);
    // Duplikat di tenant yang sama tetap ditolak
    await assert.rejects(owner((c) => c.query('INSERT INTO odps (tenant_id, name, code, latitude, longitude) VALUES ($1, $2, $3, 0, 0)', [T.alpha.id, `${SHARED.odp}-x`, SHARED.odp])), /duplicate key/);
});

test('login: admin isp-alpha masuk ke workspace sendiri; password alpha tidak berlaku di isp-beta', async () => {
    const wrong = await login(T.beta, T.alpha.password);
    assert.ok(!(wrong.json && wrong.json.success), `password alpha diterima di beta: ${wrong.status} ${wrong.text.slice(0, 200)}`);
    const ok = await login(T.alpha);
    assert.strictEqual(ok.status, 200, ok.text.slice(0, 300));
    assert.strictEqual(ok.json.success, true, ok.text.slice(0, 300));
    const me = await http.request('GET', host(T.alpha), '/admin/billing/api/customers');
    assert.strictEqual(me.status, 200, me.text.slice(0, 300));
    // Cookie sesi alpha tidak dikirim ke host beta (host-only) dan sesi beta belum login
    const beta = await http.request('GET', host(T.beta), '/admin/billing/api/customers');
    assert.ok([302, 401, 403].includes(beta.status), `host beta tanpa login harus ditolak, dapat ${beta.status}`);
});

test('daftar dari sesi isp-alpha tidak memuat data isp-beta (pelanggan, invoice, GIS)', async () => {
    const customers = await http.request('GET', host(T.alpha), '/admin/billing/api/customers?limit=500');
    assert.strictEqual(customers.status, 200);
    assert.ok(customers.text.includes(T.alpha.customerName), 'pelanggan alpha tampil');
    assert.ok(!customers.text.includes(T.beta.customerName), 'pelanggan beta bocor');
    const invoices = await http.request('GET', host(T.alpha), '/admin/billing/api/invoices?limit=500');
    assert.strictEqual(invoices.status, 200, invoices.text.slice(0, 300));
    assert.ok(!invoices.text.includes(`"id":${T.beta.invoiceId},`), 'invoice beta bocor');
    const gis = await http.request('GET', host(T.alpha), '/api/gis/features?limit=500');
    assert.strictEqual(gis.status, 200, gis.text.slice(0, 300));
    assert.ok(gis.text.includes(T.alpha.gisUuid), 'fitur GIS alpha tampil');
    assert.ok(!gis.text.includes(T.beta.gisUuid), 'fitur GIS beta bocor');
    const page = await http.request('GET', host(T.alpha), '/admin/billing/customers', { accept: 'text/html' });
    assert.strictEqual(page.status, 200);
    assert.ok(!page.text.includes(T.beta.customerName), 'halaman pelanggan memuat data beta');
});

test('akses / ubah / hapus ID milik isp-beta dari sesi isp-alpha → 403/404, baris beta utuh', async () => {
    const before = await snapshot(T.beta);
    const b = T.beta;
    const attempts = [
        ['GET', `/admin/billing/api/customers/${b.customerId}`],
        ['GET', `/admin/billing/api/invoices/${b.invoiceId}`],
        ['GET', `/admin/billing/invoices/print/a4/${b.invoiceId}`],
        ['GET', `/api/gis/features/${b.gisUuid}`],
        ['PUT', `/admin/network/olt/api/${b.oltId}`, { name: 'dibajak', ip_address: '203.0.113.9', username: 'x', password: 'x', brand: 'zte' }],
        ['DELETE', `/admin/network/olt/api/${b.oltId}`],
        ['PUT', `/admin/network/ap/api/${b.apId}`, { name: 'dibajak', ip_address: '203.0.113.9' }],
        ['DELETE', `/admin/network/ap/api/${b.apId}`],
        ['PUT', `/admin/cable-network/odp/${b.odpId}`, { name: 'dibajak', code: 'dibajak', latitude: 0, longitude: 0, capacity: 8 }],
        ['DELETE', `/admin/cable-network/odp/${b.odpId}`],
        ['DELETE', `/admin/billing/api/invoices/manual/${b.invoiceId}`],
        ['DELETE', `/admin/billing/invoices/${b.invoiceId}`],
        ['DELETE', `/admin/finance/api/invoices/${b.invoiceId}`],
    ];
    const bad = [];
    for (const [method, url, json] of attempts) {
        const r = await http.request(method, host(T.alpha), url, json ? { json } : {});
        if (![403, 404].includes(r.status)) bad.push(`${method} ${url} → ${r.status} ${r.text.slice(0, 160).replace(/\s+/g, ' ')}`);
    }
    // Router: form lama (redirect) — yang dibuktikan barisnya tidak tersentuh
    await http.request('POST', host(T.alpha), `/admin/routers/delete/${b.routerId}`, { form: {}, accept: 'text/html' });
    await http.request('POST', host(T.alpha), `/admin/routers/edit/${b.routerId}`, { form: { name: 'dibajak', ip_address: '203.0.113.9', username: 'x', password: 'x' }, accept: 'text/html' });
    assert.deepStrictEqual(await snapshot(T.beta), before, 'baris isp-beta berubah');
    assert.deepStrictEqual(bad, [], `bukan 403/404:\n${bad.join('\n')}`);
});

test('lapisan DB: konteks isp-alpha melihat 0 baris isp-beta di semua tabel uji', async () => {
    const b = T.beta;
    const checks = [
        ['SELECT id FROM admins WHERE id = ?', b.adminId],
        ['SELECT id FROM customers WHERE id = ?', b.customerId],
        ['SELECT id FROM invoices WHERE id = ?', b.invoiceId],
        ['SELECT id FROM routers WHERE id = ?', b.routerId],
        ['SELECT id FROM olts WHERE id = ?', b.oltId],
        ['SELECT id FROM onu_devices WHERE id = ?', b.onuId],
        ['SELECT id FROM access_points WHERE id = ?', b.apId],
        ['SELECT id FROM odps WHERE id = ?', b.odpId],
        ['SELECT id FROM gis.gis_features WHERE uuid = ?', b.gisUuid],
    ];
    await runWithTenant({ id: T.alpha.id, slug: T.alpha.slug }, async () => {
        for (const [sql, id] of checks) assert.deepStrictEqual(await pg.dbAll(sql, [id]), [], sql);
        const r = await pg.dbRun('UPDATE customers SET name = ? WHERE id = ?', ['dibajak', b.customerId]);
        assert.strictEqual(r.changes, 0);
    });
});

test('kuota paket: penambahan pelanggan / router / OLT / AP melebihi batas ditolak', async () => {
    const count = (table) => owner(async (c) => (await c.query(`SELECT count(*)::int n FROM ${table} WHERE tenant_id = $1`, [T.alpha.id])).rows[0].n);
    const before = { customers: await count('customers'), routers: await count('routers'), olts: await count('olts'), aps: await count('access_points') };

    const olt = await http.request('POST', host(T.alpha), '/admin/network/olt/api', { json: { name: 'OLT kedua', ip_address: '192.0.2.200', username: 'a', password: 'b', brand: 'zte' } });
    assert.strictEqual(olt.status, 402, olt.text.slice(0, 200));
    const ap = await http.request('POST', host(T.alpha), '/admin/network/ap/api', { json: { name: 'AP kedua', ip_address: '192.0.2.201' } });
    assert.strictEqual(ap.status, 402, ap.text.slice(0, 200));
    const router = await http.request('POST', host(T.alpha), '/admin/routers/add', { form: { name: 'Router kedua', ip_address: '192.0.2.202', username: 'a', password: 'b' }, accept: 'text/html' });
    assert.ok([302, 303].includes(router.status) && /error=/.test(router.headers.location || ''), `router: ${router.status} ${router.headers.location}`);
    const cust = await http.request('POST', host(T.alpha), '/admin/billing/customers', {
        form: { name: 'Pelanggan Kedua', username: `kedua-${sfx}`, phone: '081199900002', package_id: '' },
    });
    assert.ok(cust.status >= 400 || (cust.json && cust.json.success === false), `pelanggan: ${cust.status} ${cust.text.slice(0, 200)}`);
    assert.match(cust.text, /batas|kuota|limit|paket/i);

    const afterCounts = { customers: await count('customers'), routers: await count('routers'), olts: await count('olts'), aps: await count('access_points') };
    assert.deepStrictEqual(afterCounts, before, 'jumlah data bertambah melewati kuota');
});

test('app selama test: 0 error PostgreSQL dan 0 koneksi keluar', () => {
    assert.deepStrictEqual(app.pgErrors(), []);
    assert.deepStrictEqual(app.blocked(), {});
});
