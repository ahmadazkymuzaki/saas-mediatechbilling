'use strict';

// Phase 8 butir 4: alur komersial end-to-end lewat app.js ASLI (boot aman):
// landing → harga → cek subdomain → registrasi (provisioning otomatis) → SSO → dashboard ISP asli → login terpadu →
// Mini-CMS publik ISP di subdomainnya → invoice upgrade di /admin/subscription → webhook Midtrans lunas →
// tenant active & kuota paket baru berlaku → login /superadmin.
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');
const { startApp, makeClient } = require('./_appServer');

const pg = require('../../services/pgPool');
const { runWithTenant } = require('../../services/tenantContext');

const sfx = Date.now().toString(36);
const SMALL = `zz-e2e-s-${sfx}`;
const BIG = `zz-e2e-b-${sfx}`;
const SLUG = `zz-e2e-${sfx}`;
const COMPANY = `ISP E2E ${sfx}`;
const EMAIL = `owner-e2e-${sfx}@example.test`;
const PASSWORD = 'RahasiaE2e123';
const SA_EMAIL = `sa-e2e-${sfx}@example.test`;
const SA_PASSWORD = 'SuperE2eRahasia99';
const SERVER_KEY = `SB-Mid-server-e2e-${sfx}`;
const PLATFORM = 'localhost';
const TENANT_HOST = `${SLUG}.localhost`;

let app;
let http;
let savedPlatformSettings = [];
const planIds = [];
let tenantId;

async function owner(fn) {
    const c = new Client({ connectionString: process.env.DATABASE_URL, options: '-c search_path=public,gis,logs' });
    await c.connect();
    try {
        return await fn(c);
    } finally {
        await c.end();
    }
}
const tenantRow = () => owner(async (c) => (await c.query('SELECT * FROM public.tenants WHERE slug = $1', [SLUG])).rows[0]);
const pathOf = (loc) => (loc && loc.startsWith('http') ? new URL(loc).pathname + new URL(loc).search : loc);

before(async () => {
    await owner(async (c) => {
        savedPlatformSettings = (await c.query('SELECT * FROM public.saas_platform_settings')).rows;
        for (const [code, name, price, maxCust] of [[SMALL, `Paket Kecil ${sfx}`, 100000, 5], [BIG, `Paket Besar ${sfx}`, 300000, 500]]) {
            const r = await c.query(
                `INSERT INTO public.saas_plans (code, name, tagline, price_monthly, price_yearly, max_customers, max_routers, max_olts, max_aps, max_admins, features, trial_days, is_public, is_active, sort_order)
                 VALUES ($1, $2, 'Uji E2E', $3::numeric, $3::numeric * 10, $4, 1, 1, 1, 2, '{"gis_fnms": true}'::jsonb, 14, true, true, 998) RETURNING id`,
                [code, name, price, maxCust]
            );
            planIds.push(r.rows[0].id);
        }
    });
    const platformSettings = require('../../services/saas/platformSettingsService');
    await platformSettings.set('midtrans', { enabled: true, production: false, client_key: 'SB-Mid-client-e2e' });
    await platformSettings.setSecret('midtrans_server_key', SERVER_KEY);
    await require('../../services/saas/platformAuthService').createSuperadmin({ email: SA_EMAIL, name: 'SA E2E', password: SA_PASSWORD });
    app = await startApp();
    http = makeClient(app.port);
});

after(async () => {
    if (app) await app.stop();
    await owner(async (c) => {
        if (tenantId) await purgeTenants(c, [tenantId]);
        await c.query('DELETE FROM public.saas_audit_logs WHERE target = ANY($1::text[]) OR actor_id IN (SELECT id::text FROM public.saas_superadmins WHERE email = $2)', [[EMAIL, SA_EMAIL, SLUG], SA_EMAIL]);
        await c.query('DELETE FROM public.saas_superadmins WHERE email = $1', [SA_EMAIL]);
        await c.query('DELETE FROM public.saas_plans WHERE id = ANY($1::bigint[])', [planIds]);
        await c.query('DELETE FROM public.saas_platform_settings');
        for (const r of savedPlatformSettings) {
            await c.query('INSERT INTO public.saas_platform_settings (key, value_json, is_encrypted, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5)', [r.key, JSON.stringify(r.value_json), r.is_encrypted, r.updated_by, r.updated_at]);
        }
    });
    await pg.close();
});

test('landing, harga, dan cek subdomain di host platform', async () => {
    const home = await http.request('GET', PLATFORM, '/', { accept: 'text/html' });
    assert.strictEqual(home.status, 200, home.text.slice(0, 300));
    assert.ok(home.text.includes(`Paket Kecil ${sfx}`));
    const pricing = await http.request('GET', PLATFORM, '/pricing', { accept: 'text/html' });
    assert.strictEqual(pricing.status, 200);
    assert.ok(pricing.text.includes(`Paket Besar ${sfx}`));
    const taken = await http.request('GET', PLATFORM, '/api/saas/check-slug?slug=admin');
    assert.strictEqual(taken.json.available, false);
    const free = await http.request('GET', PLATFORM, `/api/saas/check-slug?slug=${SLUG}`);
    assert.strictEqual(free.json.available, true);
});

test('registrasi → provisioning → SSO → dashboard admin ISP asli', async () => {
    const reg = await http.request('POST', PLATFORM, '/register', {
        form: { companyName: COMPANY, slug: SLUG, ownerName: 'Pemilik E2E', email: EMAIL, phone: '081234500099', password: PASSWORD, planCode: SMALL, billingCycle: 'monthly', agree: '1' },
        accept: 'text/html',
    });
    assert.strictEqual(reg.status, 303, reg.text.slice(0, 400));
    const loc = new URL(reg.headers.location);
    assert.strictEqual(loc.hostname, TENANT_HOST);
    const t = await tenantRow();
    tenantId = t.id;
    assert.strictEqual(t.status, 'trial');

    const sso = await http.request('GET', TENANT_HOST, loc.pathname + loc.search, { accept: 'text/html' });
    assert.strictEqual(sso.status, 302);
    const dash = await http.request('GET', TENANT_HOST, pathOf(sso.headers.location), { accept: 'text/html' });
    assert.strictEqual(dash.status, 200, dash.text.slice(0, 300));
    assert.match(dash.text, /<html/i);
});

test('login terpadu di host platform mengarahkan ke workspace', async () => {
    const bad = await http.request('POST', PLATFORM, '/login', { form: { identifier: EMAIL, password: 'salah-sekali' }, accept: 'text/html' });
    assert.strictEqual(bad.status, 401);
    const ok = await http.request('POST', PLATFORM, '/login', { form: { identifier: EMAIL, password: PASSWORD }, accept: 'text/html' });
    assert.strictEqual(ok.status, 303, ok.text.slice(0, 300));
    assert.strictEqual(new URL(ok.headers.location).hostname, TENANT_HOST);
});

test('Mini-CMS publik ISP baru tampil di subdomainnya', async () => {
    const home = await http.request('GET', TENANT_HOST, '/', { accept: 'text/html' });
    assert.strictEqual(home.status, 200, home.text.slice(0, 300));
    assert.ok(home.text.includes(COMPANY), 'nama ISP tampil di halaman publik');
    assert.ok(!/Coba Gratis 14 Hari/.test(home.text), 'bukan landing platform');
});

test('upgrade paket: invoice di /admin/subscription → webhook Midtrans lunas → active & kuota naik', async () => {
    const quota = require('../../services/quotaGuardService');
    const tctx = { id: tenantId, slug: SLUG };
    await assert.rejects(runWithTenant(tctx, () => quota.assertCanAdd('customers', 50)), 'paket kecil: 50 pelanggan melebihi kuota');

    const page = await http.request('GET', TENANT_HOST, '/admin/subscription', { accept: 'text/html' });
    assert.strictEqual(page.status, 200, page.text.slice(0, 300));
    const co = await http.request('POST', TENANT_HOST, '/admin/subscription/checkout', { form: { planCode: BIG, billingCycle: 'monthly', method: 'manual' }, accept: 'text/html' });
    assert.strictEqual(co.status, 303, co.text.slice(0, 300));
    const inv = await owner(async (c) => (await c.query("SELECT * FROM public.saas_invoices WHERE tenant_id = $1 AND status = 'pending' ORDER BY id DESC LIMIT 1", [tenantId])).rows[0]);
    assert.ok(inv, 'invoice langganan dibuat');
    assert.strictEqual(Number(inv.amount), 300000);

    const orderId = `${inv.invoice_number}-E2E`;
    await owner((c) => c.query("UPDATE public.saas_invoices SET gateway = 'midtrans', gateway_reference = $2 WHERE id = $1", [inv.id, orderId]));
    const gross = `${Number(inv.amount).toFixed(2)}`;
    const signature = crypto.createHash('sha512').update(`${orderId}200${gross}${SERVER_KEY}`).digest('hex');
    const hook = await http.request('POST', PLATFORM, '/saas/payment/webhook/midtrans', {
        json: { order_id: orderId, status_code: '200', gross_amount: gross, transaction_status: 'settlement', fraud_status: 'accept', signature_key: signature },
    });
    assert.strictEqual(hook.status, 200, hook.text.slice(0, 300));
    assert.strictEqual(hook.json.handled, true);

    const t = await tenantRow();
    assert.strictEqual(t.status, 'active');
    assert.strictEqual(String(t.plan_id), String(planIds[1]), 'paket berganti ke paket besar');
    quota.invalidate && quota.invalidate(tenantId);
    await runWithTenant(tctx, () => quota.assertCanAdd('customers', 50)); // kuota paket besar
});

test('superadmin: login di host platform, panel tampil', async () => {
    const anon = await http.request('GET', PLATFORM, '/superadmin', { accept: 'text/html' });
    assert.strictEqual(anon.status, 302);
    const ok = await http.request('POST', PLATFORM, '/superadmin/login', { form: { email: SA_EMAIL, password: SA_PASSWORD }, accept: 'text/html' });
    assert.strictEqual(ok.status, 303, ok.text.slice(0, 300));
    const panel = await http.request('GET', PLATFORM, '/superadmin', { accept: 'text/html' });
    assert.strictEqual(panel.status, 200);
    const list = await http.request('GET', PLATFORM, `/superadmin/tenants?q=${SLUG}`, { accept: 'text/html' });
    assert.ok(list.text.includes(COMPANY));
});

test('app selama alur: 0 error PostgreSQL dan 0 koneksi keluar', () => {
    assert.deepStrictEqual(app.pgErrors(), []);
    assert.deepStrictEqual(app.blocked(), {});
});
