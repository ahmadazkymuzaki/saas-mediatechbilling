'use strict';

// Phase 5: tenant resolver, gate host/status, pengikatan sesi & JWT ke tenant, quota guard paket.
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';
process.env.SAAS_BASE_DOMAIN = 'localhost';
delete process.env.PG_FALLBACK_TENANT_SLUG;

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const http = require('http');
const path = require('path');
const express = require('express');
const session = require('express-session');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');

const pg = require('../../services/pgPool');
const { runWithTenant, runAsPlatform, getCurrentTenantId } = require('../../services/tenantContext');
const resolverMw = require('../../middleware/tenantResolver');
const sessionGuard = require('../../middleware/tenantSessionGuard');
const quota = require('../../services/quotaGuardService');
const { signPortalJwt, verifyPortalJwt } = require('../../utils/securityConfig');

const sfx = Date.now().toString(36);
const A = { id: crypto.randomUUID(), slug: `zz-res-a-${sfx}` };
const B = { id: crypto.randomUUID(), slug: `zz-res-b-${sfx}` };
const S = { id: crypto.randomUUID(), slug: `zz-res-s-${sfx}` }; // suspended
const X = { id: crypto.randomUUID(), slug: `zz-res-x-${sfx}` }; // trial kedaluwarsa
const N = { id: crypto.randomUUID(), slug: `zz-res-n-${sfx}` }; // tanpa paket, bukan default
const PLAN_CODE = `zz-plan-${sfx}`;
let planId;
let server;
let port;

async function owner(fn) {
    const c = new Client({ connectionString: process.env.DATABASE_URL, options: '-c search_path=public,gis,logs' });
    await c.connect();
    try {
        return await fn(c);
    } finally {
        await c.end();
    }
}

function request(method, host, urlPath, { cookie, headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : null;
        const req = http.request(
            {
                host: '127.0.0.1',
                port,
                method,
                path: urlPath,
                headers: {
                    Host: `${host}:${port}`,
                    Accept: 'application/json',
                    ...(cookie ? { Cookie: cookie } : {}),
                    ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
                    ...headers,
                },
            },
            (res) => {
                let buf = '';
                res.on('data', (c) => (buf += c));
                res.on('end', () => {
                    let json = null;
                    try {
                        json = JSON.parse(buf);
                    } catch (_) {}
                    const setCookie = res.headers['set-cookie'] || [];
                    resolve({ status: res.statusCode, json, text: buf, headers: res.headers, setCookie });
                });
            }
        );
        req.on('error', reject);
        if (data) req.write(data);
        req.end();
    });
}

const cookieOf = (r, name = 'admin_session') => {
    const c = r.setCookie.find((x) => x.startsWith(`${name}=`));
    return c ? c.split(';')[0] : null;
};

function buildApp() {
    const app = express();
    app.set('views', path.join(__dirname, '..', '..', 'views'));
    app.set('view engine', 'ejs');
    app.use(resolverMw.tenantResolver);
    app.use(express.json());
    const store = new session.MemoryStore();
    app.use(session({ store, secret: 'test-secret', resave: false, saveUninitialized: false, name: 'admin_session' }));
    sessionGuard.bindStore(store);
    app.use(sessionGuard.tenantSessionGuard);
    app.use(resolverMw.platformHostGate);
    app.use(resolverMw.tenantStatusGate);
    app.use(quota.featureGate);
    app.post('/api/login', (req, res) => {
        req.session.regenerate(() => {
            req.session.isAdmin = true;
            req.session.adminUser = 'owner';
            res.json({ ok: true, tenant: getCurrentTenantId() });
        });
    });
    app.post('/api/echo', (req, res) => res.json({ tenant: getCurrentTenantId(), body: req.body, sessionTenant: req.session.tenantId }));
    app.get('/api/me', (req, res) => res.json({ tenant: getCurrentTenantId(), isAdmin: Boolean(req.session.isAdmin), sessionTenant: req.session.tenantId }));
    app.get(['/admin/dashboard', '/admin/subscription', '/customer/login', '/admin/cable-network/map', '/admin/digital-signature', '/payment/webhook/:t/:g'], (req, res) =>
        res.json({ reached: req.path, tenant: getCurrentTenantId() })
    );
    return app;
}

before(async () => {
    const past = new Date(Date.now() - 2 * 86400000).toISOString();
    await owner(async (c) => {
        const p = await c.query(
            `INSERT INTO public.saas_plans (code, name, max_customers, max_routers, max_olts, max_aps, max_admins, features)
             VALUES ($1, 'Plan Uji', 1, 0, NULL, 2, 3, '{"gis_fnms": true}'::jsonb) RETURNING id`,
            [PLAN_CODE]
        );
        planId = p.rows[0].id;
        await c.query('INSERT INTO public.tenants (id, slug, name, status, plan_id) VALUES ($1,$2,$3,$4,$5)', [A.id, A.slug, 'ISP A', 'active', planId]);
        await c.query('INSERT INTO public.tenants (id, slug, name, status, plan_id) VALUES ($1,$2,$3,$4,$5)', [B.id, B.slug, 'ISP B', 'trial', planId]);
        await c.query('INSERT INTO public.tenants (id, slug, name, status, plan_id) VALUES ($1,$2,$3,$4,$5)', [S.id, S.slug, 'ISP S', 'suspended', planId]);
        await c.query('INSERT INTO public.tenants (id, slug, name, status, plan_id, trial_ends_at) VALUES ($1,$2,$3,$4,$5,$6)', [X.id, X.slug, 'ISP X', 'trial', planId, past]);
        await c.query('INSERT INTO public.tenants (id, slug, name, status) VALUES ($1,$2,$3,$4)', [N.id, N.slug, 'ISP N', 'active']);
        await c.query("INSERT INTO public.tenant_domains (tenant_id, domain, kind, verified_at) VALUES ($1, $2, 'custom', now())", [A.id, `isp-a-${sfx}.test`]);
        await c.query("INSERT INTO public.tenant_domains (tenant_id, domain, kind) VALUES ($1, $2, 'custom')", [B.id, `isp-b-${sfx}.test`]);
    });
    server = http.createServer(buildApp());
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
});

after(async () => {
    await new Promise((r) => server.close(r));
    await owner(async (c) => {
        await purgeTenants(c, [A.id, B.id, S.id, X.id, N.id]);
        await c.query('DELETE FROM public.saas_plans WHERE id = $1', [planId]);
    });
    await pg.close();
});

test('klasifikasi host & status efektif', () => {
    assert.deepStrictEqual(resolverMw.classifyHost('localhost'), { kind: 'platform' });
    assert.deepStrictEqual(resolverMw.classifyHost('www.localhost'), { kind: 'platform' });
    assert.deepStrictEqual(resolverMw.classifyHost('admin.localhost'), { kind: 'platform' }, 'slug sistem bukan tenant');
    assert.deepStrictEqual(resolverMw.classifyHost('isp1.localhost'), { kind: 'tenant', slug: 'isp1' });
    assert.deepStrictEqual(resolverMw.classifyHost('a.b.localhost'), { kind: 'domain' });
    assert.deepStrictEqual(resolverMw.classifyHost('billing.ispku.id'), { kind: 'domain' });
    const past = new Date(Date.now() - 86400000).toISOString();
    assert.strictEqual(resolverMw.effectiveStatus({ status: 'trial', trial_ends_at: past }), 'expired');
    assert.strictEqual(resolverMw.effectiveStatus({ status: 'active', current_period_end: past }), 'active', 'masih masa tenggang');
    assert.strictEqual(resolverMw.effectiveStatus({ status: 'active', current_period_end: new Date(Date.now() - 10 * 86400000).toISOString() }), 'expired');
});

test('subdomain → konteks tenant bertahan melewati body parser JSON', async () => {
    const r = await request('POST', `${A.slug}.localhost`, '/api/echo', { body: { x: 1 } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.tenant, A.id);
    assert.deepStrictEqual(r.json.body, { x: 1 });
});

test('subdomain tak terdaftar → 404 WORKSPACE_NOT_FOUND; custom domain hanya jika terverifikasi', async () => {
    const r = await request('GET', `tidak-ada-${sfx}.localhost`, '/api/me');
    assert.strictEqual(r.status, 404);
    assert.strictEqual(r.json.code, 'WORKSPACE_NOT_FOUND');
    const ok = await request('GET', `isp-a-${sfx}.test`, '/api/me');
    assert.strictEqual(ok.json.tenant, A.id);
    const unverified = await request('GET', `isp-b-${sfx}.test`, '/api/me');
    assert.strictEqual(unverified.status, 404);
});

test('host platform hanya melayani rute platform', async () => {
    const admin = await request('GET', 'localhost', '/admin/dashboard');
    assert.strictEqual(admin.status, 404);
    const hook = await request('GET', 'localhost', '/payment/webhook/x/midtrans');
    assert.strictEqual(hook.status, 200);
    assert.strictEqual(hook.json.tenant, null);
});

test('login tenant A tidak berlaku di tenant B (sesi diganti)', async () => {
    const login = await request('POST', `${A.slug}.localhost`, '/api/login');
    const cookie = cookieOf(login);
    assert.ok(cookie);
    const meA = await request('GET', `${A.slug}.localhost`, '/api/me', { cookie });
    assert.strictEqual(meA.json.isAdmin, true);
    assert.strictEqual(meA.json.sessionTenant, A.id);
    const meB = await request('GET', `${B.slug}.localhost`, '/api/me', { cookie });
    assert.strictEqual(meB.json.tenant, B.id);
    assert.strictEqual(meB.json.isAdmin, false);
    assert.strictEqual(meB.json.sessionTenant, B.id);
    // sesi lama dibuang: cookie tenant A tidak lagi login bahkan di tenant A
    const again = await request('GET', `${A.slug}.localhost`, '/api/me', { cookie });
    assert.strictEqual(again.json.isAdmin, false);
});

test('selector dev: /w/:slug → cookie workspace; dimatikan bila SAAS_DEV_TENANT_SELECTOR=false', async () => {
    const r = await request('GET', 'localhost', `/w/${B.slug}/api/me?x=1`);
    assert.strictEqual(r.status, 302);
    assert.strictEqual(r.headers.location, '/api/me?x=1');
    const ws = cookieOf(r, resolverMw.WORKSPACE_COOKIE);
    assert.ok(ws);
    const me = await request('GET', 'localhost', '/api/me', { cookie: ws });
    assert.strictEqual(me.json.tenant, B.id);
    const hdr = await request('GET', 'localhost', '/api/me', { headers: { 'X-Tenant-Slug': A.slug } });
    assert.strictEqual(hdr.json.tenant, A.id);
    process.env.SAAS_DEV_TENANT_SELECTOR = 'false';
    try {
        const off = await request('GET', 'localhost', '/api/me', { headers: { 'X-Tenant-Slug': A.slug } });
        assert.strictEqual(off.status, 404, 'tanpa selector, host platform tidak melayani rute tenant');
    } finally {
        delete process.env.SAAS_DEV_TENANT_SELECTOR;
    }
});

test('tenant suspended / trial kedaluwarsa: portal ditutup, admin diarahkan ke /admin/subscription', async () => {
    for (const t of [S, X]) {
        const host = `${t.slug}.localhost`;
        const cust = await request('GET', host, '/customer/login', { headers: { Accept: 'text/html' } });
        assert.strictEqual(cust.status, 403, t.slug);
        assert.match(cust.text, /Layanan Sedang Tidak Tersedia/);
        const adm = await request('GET', host, '/admin/dashboard', { headers: { Accept: 'text/html' } });
        assert.strictEqual(adm.status, 302);
        assert.strictEqual(adm.headers.location, '/admin/subscription');
        const api = await request('GET', host, '/admin/dashboard');
        assert.strictEqual(api.status, 402);
        assert.strictEqual(api.json.code, 'TENANT_SUSPENDED');
        const sub = await request('GET', host, '/admin/subscription');
        assert.strictEqual(sub.status, 200);
        const hook = await request('GET', host, '/payment/webhook/x/midtrans');
        assert.strictEqual(hook.status, 200, 'webhook pembayaran tetap diterima');
    }
    const ok = await request('GET', `${B.slug}.localhost`, '/customer/login');
    assert.strictEqual(ok.status, 200, 'tenant trial aktif tidak terblokir');
});

test('JWT portal hanya berlaku di workspace penerbitnya', async () => {
    const token = await runWithTenant(A, async () => signPortalJwt({ adminId: 1, adminUser: 'a' }, 'admin'));
    assert.strictEqual((await runWithTenant(A, async () => verifyPortalJwt(token, 'admin'))).tid, A.id);
    await assert.rejects(runWithTenant(B, async () => verifyPortalJwt(token, 'admin')), /workspace lain/);
    assert.throws(() => verifyPortalJwt(token, 'admin'), /workspace lain/, 'tanpa konteks tenant juga ditolak');
    const forged = await runWithTenant(A, async () => signPortalJwt({ adminId: 1, tid: B.id }, 'admin'));
    await assert.rejects(runWithTenant(B, async () => verifyPortalJwt(forged, 'admin')), /workspace lain/, 'payload tidak bisa menimpa tid');
    process.env.DB_ENGINE = 'sqlite';
    try {
        const legacy = signPortalJwt({ adminId: 1 }, 'admin');
        assert.strictEqual(verifyPortalJwt(legacy, 'admin').tid, undefined, 'mode lama: tanpa klaim tid');
    } finally {
        process.env.DB_ENGINE = 'postgres';
    }
});

test('quota: batas pelanggan & router dari paket, custom_quota menimpa paket', async () => {
    quota.invalidate();
    await runWithTenant(A, async () => {
        await quota.assertCanAdd('customers');
        await pg.query("INSERT INTO customers (username, name, phone) VALUES ('q1', 'Pelanggan Uji', '628111')");
        await assert.rejects(quota.assertCanAdd('customers'), (e) => e.code === 'QUOTA_EXCEEDED' && e.limit === 1 && e.used === 1 && /Plan Uji/.test(e.message));
        await assert.rejects(quota.assertCanAdd('routers'), (e) => e.code === 'QUOTA_EXCEEDED' && e.limit === 0);
        await quota.assertCanAdd('olts', 100); // NULL = tanpa batas
    });
    // pelanggan tenant A tidak dihitung untuk tenant B (RLS)
    await runWithTenant(B, () => quota.assertCanAdd('customers'));
    await owner((c) => c.query(`UPDATE public.tenants SET custom_quota = '{"max_routers": 2}'::jsonb WHERE id = $1`, [A.id]));
    quota.invalidate(A.id);
    await runWithTenant(A, () => quota.assertCanAdd('routers'));
    const sum = await runWithTenant(A, () => quota.summary());
    assert.strictEqual(sum.resources.find((r) => r.key === 'customers').used, 1);
    assert.strictEqual(sum.resources.find((r) => r.key === 'routers').limit, 2);
});

test('quota: tenant tanpa paket (bukan default) fail-closed; mode lama & tanpa konteks tidak dibatasi', async () => {
    quota.invalidate();
    await assert.rejects(runWithTenant(N, () => quota.assertCanAdd('customers')), (e) => e.code === 'QUOTA_EXCEEDED' && e.limit === 0);
    assert.strictEqual(await runWithTenant(N, () => quota.hasFeature('whatsapp_bot')), false);
    assert.strictEqual(await runWithTenant(N, () => quota.hasFeature('fitur_dasar_apa_saja')), true);
    await quota.assertCanAdd('customers'); // tanpa konteks tenant
    process.env.DB_ENGINE = 'sqlite';
    try {
        await runWithTenant(N, () => quota.assertCanAdd('customers'));
    } finally {
        process.env.DB_ENGINE = 'postgres';
    }
});

test('quota: tenant default tanpa paket = tanpa batas & semua fitur', async (t) => {
    const existing = await owner((c) => c.query('SELECT id, slug FROM public.tenants WHERE is_default AND plan_id IS NULL'));
    if (existing.rows.length) {
        // DB berisi tenant default hasil impor: cukup diperiksa (hanya baca), tidak diubah.
        const D = existing.rows[0];
        quota.invalidate();
        await runWithTenant(D, () => quota.assertCanAdd('customers', 1e6));
        assert.strictEqual(await runWithTenant(D, () => quota.hasFeature('digital_signature')), true);
        return;
    }
    await owner((c) => c.query('UPDATE public.tenants SET is_default = true WHERE id = $1', [N.id]));
    try {
        quota.invalidate();
        await runWithTenant(N, () => quota.assertCanAdd('customers', 1e6));
        assert.strictEqual(await runWithTenant(N, () => quota.hasFeature('digital_signature')), true);
    } finally {
        await owner((c) => c.query('UPDATE public.tenants SET is_default = false WHERE id = $1', [N.id]));
        quota.invalidate();
    }
});

test('gate fitur premium per paket (prefix path)', async () => {
    quota.invalidate();
    const gis = await request('GET', `${A.slug}.localhost`, '/admin/cable-network/map');
    assert.strictEqual(gis.status, 200, 'gis_fnms termasuk paket');
    const tte = await request('GET', `${A.slug}.localhost`, '/admin/digital-signature');
    assert.strictEqual(tte.status, 402);
    assert.strictEqual(tte.json.code, 'FEATURE_NOT_IN_PLAN');
    assert.strictEqual(await runWithTenant(A, () => quota.hasFeature('whatsapp_bot')), false);
});

test('WhatsApp tenant tanpa fitur whatsapp_bot tidak bisa disambungkan', async () => {
    const scope = require('../../services/saas/tenantModuleScope');
    await assert.rejects(
        runWithTenant(A, () => scope.instanceExports(A, scope.WA_FILE).connectToWhatsApp()),
        (e) => e.code === 'FEATURE_NOT_IN_PLAN'
    );
});

test('halaman /admin/subscription tampil dengan data paket & kuota tenant', async () => {
    const app = express();
    app.set('views', path.join(__dirname, '..', '..', 'views'));
    app.set('view engine', 'ejs');
    app.use(resolverMw.tenantResolver);
    app.use((req, res, next) => {
        res.locals.__ = (k) => k;
        next();
    });
    app.use('/admin/subscription', require('../../routes/adminSubscription'));
    const srv = http.createServer(app);
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const savedPort = port;
    port = srv.address().port;
    try {
        const r = await request('GET', `${S.slug}.localhost`, '/admin/subscription', { headers: { Accept: 'text/html' } });
        assert.strictEqual(r.status, 200, r.text.slice(0, 300));
        assert.match(r.text, /Langganan &amp; Kuota|Langganan & Kuota/);
        assert.match(r.text, /Plan Uji/);
        assert.match(r.text, /Ditangguhkan/);
    } finally {
        port = savedPort;
        await new Promise((r) => srv.close(r));
    }
});

test('runAsPlatform tetap tersedia untuk lookup tenant (sanity)', async () => {
    const r = await runAsPlatform(() => pg.query('SELECT count(*)::int AS n FROM public.tenants WHERE slug = $1', [A.slug]));
    assert.strictEqual(r.rows[0].n, 1);
});

test('orchestrator worker hanya menjalankan tenant dengan status efektif aktif', async () => {
    const list = await require('../../services/saas/saasWorkerOrchestrator').listRunnableTenants({ force: true });
    const ids = new Set(list.map((t) => t.id));
    assert.ok(ids.has(A.id) && ids.has(B.id));
    assert.ok(!ids.has(S.id), 'suspended tidak jalan');
    assert.ok(!ids.has(X.id), 'trial kedaluwarsa tidak jalan');
});
