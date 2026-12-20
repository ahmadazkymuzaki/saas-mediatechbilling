'use strict';

// Phase 6: host platform (landing, harga, registrasi + provisioning, login terpadu, reset password),
// SSO ke workspace, langganan (invoice, bukti transfer, PDF, Midtrans webhook, custom domain, onboarding),
// dan panel superadmin (login, approve, impersonasi, suspend). Tanpa jaringan luar: Midtrans & DNS di-stub.
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';
process.env.SAAS_BASE_DOMAIN = 'localhost';
process.env.SAAS_SMTP_HOST = 'smtp.test.invalid';
process.env.SAAS_SMTP_FROM = 'noreply@test.invalid';
delete process.env.PG_FALLBACK_TENANT_SLUG;
delete process.env.SAAS_PUBLIC_PORT;
const tmpStorage = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'mt-p6-'));
process.env.TENANT_STORAGE_ROOT = tmpStorage; // jangan menulis ke storage/tenants proyek

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const session = require('express-session');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');

const pg = require('../../services/pgPool');
const { runWithTenant, runAsPlatform } = require('../../services/tenantContext');
const resolverMw = require('../../middleware/tenantResolver');
const sessionGuard = require('../../middleware/tenantSessionGuard');
const quota = require('../../services/quotaGuardService');
const provisioning = require('../../services/tenantProvisioningService');
const platformAuth = require('../../services/saas/platformAuthService');
const billing = require('../../services/saas/saasBillingService');
const domains = require('../../services/saas/customDomainService');
const onboarding = require('../../services/saas/onboardingService');
const mailer = require('../../services/saas/platformMailer');
const rateLimit = require('../../services/saas/platformRateLimit');
const tenantStorage = require('../../services/saas/tenantStorage');

const sfx = Date.now().toString(36);
const PLAN_CODE = `zz-p6-${sfx}`;
const PLAN_NAME = `Paket Uji ${sfx}`;
const SLUG1 = `zz-p6a-${sfx}`;
const SLUG2 = `zz-p6b-${sfx}`;
const EMAIL = `owner-${sfx}@example.test`;
const PASSWORD = 'Rahasia123';
const SA_EMAIL = `sa-${sfx}@example.test`;
const SA_PASSWORD = 'SuperRahasia99';
const tenantIds = [];
const sentMail = [];
let planId;
let savedPlatformSettings = [];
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

/** Jar cookie per host (cookie host-only seperti browser). */
const jars = new Map();
function jarFor(host) {
    if (!jars.has(host)) jars.set(host, new Map());
    return jars.get(host);
}

function request(method, host, urlPath, { form, json, raw, headers = {}, accept = 'text/html' } = {}) {
    return new Promise((resolve, reject) => {
        let data = null;
        const h = { Host: `${host}:${port}`, Accept: accept, ...headers };
        if (form) {
            data = new URLSearchParams(form).toString();
            h['Content-Type'] = 'application/x-www-form-urlencoded';
        } else if (json) {
            data = JSON.stringify(json);
            h['Content-Type'] = 'application/json';
        } else if (raw) {
            data = raw.body;
            h['Content-Type'] = raw.type;
        }
        if (data) h['Content-Length'] = Buffer.byteLength(data);
        const jar = jarFor(host);
        if (jar.size) h.Cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
        const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: h }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                for (const c of res.headers['set-cookie'] || []) {
                    const [pair] = c.split(';');
                    const i = pair.indexOf('=');
                    const v = pair.slice(i + 1);
                    if (!v || /expires=Thu, 01 Jan 1970/i.test(c)) jar.delete(pair.slice(0, i));
                    else jar.set(pair.slice(0, i), v);
                }
                const buf = Buffer.concat(chunks);
                let body = null;
                try {
                    body = JSON.parse(buf.toString('utf8'));
                } catch (_) {}
                resolve({ status: res.statusCode, headers: res.headers, text: buf.toString('utf8'), buf, json: body });
            });
        });
        req.on('error', reject);
        if (data) req.write(data);
        req.end();
    });
}

function multipart(fields, file) {
    const boundary = `----zz${crypto.randomBytes(8).toString('hex')}`;
    const parts = [];
    for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`));
    parts.push(file.data, Buffer.from(`\r\n--${boundary}--\r\n`));
    return { type: `multipart/form-data; boundary=${boundary}`, body: Buffer.concat(parts) };
}

/** Path (dengan query) dari header Location absolut/relatif. */
function locPath(res) {
    const loc = res.headers.location || '';
    return loc.startsWith('http') ? new URL(loc).pathname + new URL(loc).search : loc;
}

function buildApp() {
    const app = express();
    app.set('views', path.join(__dirname, '..', '..', 'views'));
    app.set('view engine', 'ejs');
    app.use(resolverMw.tenantResolver);
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    const store = new session.MemoryStore();
    app.use(session({ store, secret: 'test-secret', resave: false, saveUninitialized: false, name: 'admin_session' }));
    sessionGuard.bindStore(store);
    app.use(sessionGuard.tenantSessionGuard);
    app.use(resolverMw.platformHostGate);
    app.use(resolverMw.tenantStatusGate);
    app.use(quota.featureGate);
    app.use((req, res, next) => {
        res.locals.__ = (k) => k;
        next();
    });
    app.use(require('../../middleware/security').csrfOriginGuard);
    app.use(require('../../routes/saasPublic'));
    app.use('/superadmin', require('../../routes/superadminAuth').router, require('../../routes/superadmin'));
    app.use('/admin/sso', require('../../routes/saasTenantSso'));
    const adminAuth = (req, res, next) => (req.session && req.session.isAdmin ? next() : res.status(401).json({ auth: false }));
    app.use('/admin/subscription', adminAuth, require('../../routes/adminSubscription'));
    app.get('/admin/dashboard', adminAuth, (req, res) => res.json({ dashboard: true, admin: req.session.adminUser, impersonatedBy: req.session.impersonatedBy || null }));
    app.get('/', (req, res) => res.json({ ispHome: true })); // pengganti routes/public.js milik ISP
    return app;
}

before(async () => {
    rateLimit._reset();
    mailer._setTransportFactory(() => ({ sendMail: async (m) => sentMail.push(m) }));
    await owner(async (c) => {
        const p = await c.query(
            `INSERT INTO public.saas_plans (code, name, tagline, price_monthly, price_yearly, max_customers, max_routers, max_olts, max_aps, max_admins, features, trial_days, is_public, is_active, sort_order)
             VALUES ($1, $2, 'Untuk uji', 150000, 1440000, 50, 1, 1, 2, 2, '{"gis_fnms": true}'::jsonb, 14, true, true, 999) RETURNING id`,
            [PLAN_CODE, PLAN_NAME]
        );
        planId = p.rows[0].id;
        savedPlatformSettings = (await c.query('SELECT * FROM public.saas_platform_settings')).rows;
    });
    server = http.createServer(buildApp());
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
});

after(async () => {
    await new Promise((r) => server.close(r));
    await owner(async (c) => {
        if (tenantIds.length) await purgeTenants(c, tenantIds);
        await c.query('DELETE FROM public.saas_audit_logs WHERE target = ANY($1::text[]) OR actor_id IN (SELECT id::text FROM public.saas_superadmins WHERE email = $2)', [[EMAIL, SA_EMAIL], SA_EMAIL]);
        await c.query('DELETE FROM public.saas_superadmins WHERE email = $1', [SA_EMAIL]);
        await c.query('DELETE FROM public.saas_plans WHERE id = $1', [planId]);
        // Kembalikan pengaturan platform persis seperti sebelum test
        await c.query('DELETE FROM public.saas_platform_settings');
        for (const r of savedPlatformSettings) {
            await c.query('INSERT INTO public.saas_platform_settings (key, value_json, is_encrypted, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5)', [r.key, JSON.stringify(r.value_json), r.is_encrypted, r.updated_by, r.updated_at]);
        }
    });
    fs.rmSync(tmpStorage, { recursive: true, force: true });
    await pg.close();
});

const tenantHost = (slug) => `${slug}.localhost`;
async function tenantBySlug(slug) {
    return owner(async (c) => (await c.query('SELECT * FROM public.tenants WHERE slug = $1', [slug])).rows[0]);
}

test('landing & harga hanya di host platform, plan live dari saas_plans', async () => {
    const home = await request('GET', 'localhost', '/');
    assert.strictEqual(home.status, 200);
    assert.match(home.text, /Coba Gratis 14 Hari/);
    assert.match(home.text, /Masuk Workspace/);
    assert.ok(home.text.includes(PLAN_NAME), 'plan uji tampil di landing');
    const pricing = await request('GET', 'localhost', '/pricing');
    assert.strictEqual(pricing.status, 200);
    assert.match(pricing.text, /Perbandingan lengkap/);
    assert.match(pricing.text, /Hemat 20%/);
    assert.ok(pricing.text.includes('Rp150.000'), 'harga bulanan dirender');
    const reg = await request('GET', 'localhost', `/register?plan=${PLAN_CODE}&cycle=yearly`);
    assert.strictEqual(reg.status, 200);
    assert.match(reg.text, new RegExp(`value="${PLAN_CODE}" checked`));
});

test('cek subdomain: slug sistem & format salah ditolak, slug bebas tersedia', async () => {
    const reserved = await request('GET', 'localhost', '/api/saas/check-slug?slug=admin', { accept: 'application/json' });
    assert.strictEqual(reserved.json.available, false);
    const bad = await request('GET', 'localhost', '/api/saas/check-slug?slug=a--b', { accept: 'application/json' });
    assert.strictEqual(bad.json.available, false);
    const free = await request('GET', 'localhost', `/api/saas/check-slug?slug=${SLUG1}`, { accept: 'application/json' });
    assert.strictEqual(free.json.available, true);
    assert.strictEqual(free.json.url, `${SLUG1}.localhost`);
});

test('registrasi → provisioning atomik → SSO sekali pakai ke dashboard workspace', async () => {
    const res = await request('POST', 'localhost', '/register', {
        form: { companyName: 'ISP Uji Phase 6', slug: SLUG1, ownerName: 'Pemilik Uji', email: EMAIL, phone: '081234567890', password: PASSWORD, planCode: PLAN_CODE, billingCycle: 'monthly', agree: '1' },
    });
    assert.strictEqual(res.status, 303, res.text.slice(0, 400));
    const loc = new URL(res.headers.location);
    assert.strictEqual(loc.hostname, tenantHost(SLUG1));
    assert.strictEqual(loc.pathname, '/admin/sso');
    const t = await tenantBySlug(SLUG1);
    assert.ok(t, 'tenant dibuat');
    tenantIds.push(t.id);
    assert.strictEqual(t.status, 'trial');
    assert.ok(new Date(t.trial_ends_at) > new Date(Date.now() + 13 * 86400000));

    // Token tidak berlaku di workspace lain (dicek sebelum dipakai: token tetap utuh)
    const other = await provisioning.provisionTenant(
        { companyName: 'ISP Kedua', slug: SLUG2, ownerName: 'Pemilik Dua', email: EMAIL, phone: '081298765432', password: PASSWORD, planCode: PLAN_CODE, billingCycle: 'monthly' },
        { source: 'superadmin' }
    );
    tenantIds.push(other.tenant.id);
    const wrongHost = await request('GET', tenantHost(SLUG2), loc.pathname + loc.search);
    assert.strictEqual(wrongHost.status, 400, 'token workspace lain ditolak');

    const sso = await request('GET', tenantHost(SLUG1), loc.pathname + loc.search);
    assert.strictEqual(sso.status, 302);
    assert.strictEqual(sso.headers.location, '/admin/dashboard?welcome=1');
    const dash = await request('GET', tenantHost(SLUG1), '/admin/dashboard', { accept: 'application/json' });
    assert.strictEqual(dash.json.dashboard, true);
    assert.strictEqual(dash.json.admin, EMAIL);
    const reuse = await request('GET', tenantHost(SLUG1), loc.pathname + loc.search);
    assert.strictEqual(reuse.status, 400, 'token sekali pakai');

    const dupe = await request('POST', 'localhost', '/register', {
        form: { companyName: 'Duplikat', slug: SLUG1, ownerName: 'Pemilik Duplikat', email: 'x@example.test', phone: '081234567891', password: PASSWORD, planCode: PLAN_CODE, agree: '1' },
    });
    assert.strictEqual(dupe.status, 400, 'ProvisioningError validasi → 400');
    assert.match(dupe.text, /Subdomain sudah dipakai|sudah dipakai/);
});

test('login terpadu: salah password ditolak; 2 workspace → pemilih; pilihan → SSO', async () => {
    const bad = await request('POST', 'localhost', '/login', { form: { identifier: EMAIL, password: 'salah-sekali1' } });
    assert.strictEqual(bad.status, 401);
    const one = await request('POST', 'localhost', '/login', { form: { identifier: EMAIL, password: PASSWORD, workspace: SLUG2 } });
    assert.strictEqual(one.status, 303);
    assert.strictEqual(new URL(one.headers.location).hostname, tenantHost(SLUG2));
    const multi = await request('POST', 'localhost', '/login', { form: { identifier: EMAIL.toUpperCase(), password: PASSWORD } });
    assert.strictEqual(multi.status, 303);
    assert.strictEqual(multi.headers.location, '/login/choose');
    const picker = await request('GET', 'localhost', '/login/choose');
    assert.strictEqual(picker.status, 200);
    assert.ok(picker.text.includes('ISP Uji Phase 6') && picker.text.includes('ISP Kedua'));
    const idx = picker.text.indexOf('ISP Kedua') > picker.text.indexOf('ISP Uji Phase 6') ? 1 : 0;
    const chosen = await request('POST', 'localhost', '/login/choose', { form: { choice: String(idx) } });
    assert.strictEqual(chosen.status, 303);
    assert.strictEqual(new URL(chosen.headers.location).hostname, tenantHost(SLUG2));
    const again = await request('POST', 'localhost', '/login/choose', { form: { choice: '0' } });
    assert.strictEqual(again.headers.location, '/login', 'pilihan hanya sekali');
});

test('lupa & reset password: respons generik, tautan per workspace, token sekali pakai', async () => {
    sentMail.length = 0;
    const unknown = await request('POST', 'localhost', '/forgot-password', { form: { email: `tidak-ada-${sfx}@example.test` } });
    assert.strictEqual(unknown.status, 200);
    assert.strictEqual(sentMail.length, 0);
    const known = await request('POST', 'localhost', '/forgot-password', { form: { email: EMAIL } });
    assert.strictEqual(known.status, 200);
    assert.strictEqual(unknown.text.replace(/\s+/g, ' ').length > 0, true);
    assert.strictEqual(sentMail.length, 1);
    const links = sentMail[0].text.match(/http:\/\/localhost:\d+\/reset-password\?token=[\w%-]+/g) || [];
    assert.strictEqual(links.length, 2, 'satu tautan per workspace');
    const p = new URL(links.find((l) => true)).pathname + new URL(links[0]).search;
    const form = await request('GET', 'localhost', p);
    assert.strictEqual(form.status, 200);
    assert.match(form.text, /Buat password baru/);
    const token = new URL(links[0]).searchParams.get('token');
    const mismatch = await request('POST', 'localhost', '/reset-password', { form: { token, password: 'BaruSekali77', confirm: 'Beda77777' } });
    assert.strictEqual(mismatch.status, 422);
    const ok = await request('POST', 'localhost', '/reset-password', { form: { token, password: 'BaruSekali77', confirm: 'BaruSekali77' } });
    assert.strictEqual(ok.status, 303);
    assert.strictEqual(ok.headers.location, '/login?reset=1');
    const reuse = await request('POST', 'localhost', '/reset-password', { form: { token, password: 'Lainnya8888', confirm: 'Lainnya8888' } });
    assert.strictEqual(reuse.status, 400);
    const matches = await platformAuth.authenticateAcrossWorkspaces(EMAIL, 'BaruSekali77');
    assert.strictEqual(matches.length, 1, 'password baru hanya di satu workspace');
    const old = await platformAuth.authenticateAcrossWorkspaces(EMAIL, PASSWORD);
    assert.strictEqual(old.length, 1, 'workspace lain tetap memakai password lama');
});

let invoiceId;
test('langganan: checkout manual, invoice dipakai ulang, bukti transfer divalidasi, PDF, isolasi tenant', async () => {
    const page = await request('GET', tenantHost(SLUG1), '/admin/subscription');
    assert.strictEqual(page.status, 200, page.text.slice(0, 300));
    assert.ok(page.text.includes(PLAN_NAME));
    const c1 = await request('POST', tenantHost(SLUG1), '/admin/subscription/checkout', { form: { planCode: PLAN_CODE, billingCycle: 'monthly', method: 'manual' } });
    assert.strictEqual(c1.status, 303);
    const c2 = await request('POST', tenantHost(SLUG1), '/admin/subscription/checkout', { form: { planCode: PLAN_CODE, billingCycle: 'monthly', method: 'manual' } });
    assert.strictEqual(c2.status, 303);
    const t = await tenantBySlug(SLUG1);
    const invs = await owner(async (c) => (await c.query('SELECT * FROM public.saas_invoices WHERE tenant_id = $1', [t.id])).rows);
    assert.strictEqual(invs.length, 1, 'invoice terbuka dipakai ulang');
    assert.strictEqual(invs[0].kind, 'new');
    assert.strictEqual(Number(invs[0].amount), 150000);
    invoiceId = invs[0].id;

    const fake = await request('POST', tenantHost(SLUG1), `/admin/subscription/invoices/${invoiceId}/proof`, {
        raw: multipart({}, { field: 'proof', name: 'bukti.png', type: 'image/png', data: Buffer.from('<script>alert(1)</script>') }),
    });
    assert.strictEqual(fake.status, 303);
    const still = await billing.getInvoice(invoiceId, t.id);
    assert.strictEqual(still.status, 'pending', 'file palsu ditolak (cek magic bytes)');

    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(64)]);
    const up = await request('POST', tenantHost(SLUG1), `/admin/subscription/invoices/${invoiceId}/proof`, {
        raw: multipart({ note: 'transfer BCA' }, { field: 'proof', name: 'bukti.png', type: 'image/png', data: png }),
    });
    assert.strictEqual(up.status, 303);
    const inv = await billing.getInvoice(invoiceId, t.id);
    assert.strictEqual(inv.status, 'waiting_approval');
    assert.match(inv.proof_path, /^private_uploads\/saas-proofs\/inv-\d+-/);
    assert.ok(fs.existsSync(tenantStorage.resolvePath(inv.proof_path, { tenant: { id: t.id } })), 'file di storage tenant');

    const pdf = await request('GET', tenantHost(SLUG1), `/admin/subscription/invoices/${invoiceId}/pdf`, { accept: 'application/pdf' });
    assert.strictEqual(pdf.status, 200);
    assert.strictEqual(pdf.buf.slice(0, 5).toString(), '%PDF-');

    // Workspace lain tidak bisa melihat invoice ini
    const sso2 = await platformAuth.issueToken({ purpose: 'sso', tenantId: (await tenantBySlug(SLUG2)).id, adminId: (await owner(async (c) => (await c.query('SELECT id FROM admins WHERE tenant_id = $1 LIMIT 1', [(await tenantBySlug(SLUG2)).id])).rows[0].id)) });
    await request('GET', tenantHost(SLUG2), `/admin/sso?token=${sso2}`);
    const cross = await request('GET', tenantHost(SLUG2), `/admin/subscription/invoices/${invoiceId}/pdf`, { accept: 'application/json' });
    assert.notStrictEqual(cross.status, 200, 'invoice tenant lain tidak bisa diunduh');
});

test('superadmin: login terpisah, approve pembayaran mengaktifkan langganan (idempoten), suspend & impersonasi', async () => {
    await platformAuth.createSuperadmin({ email: SA_EMAIL, name: 'SA Uji', password: SA_PASSWORD });
    const anon = await request('GET', 'localhost', '/superadmin');
    assert.strictEqual(anon.status, 302);
    assert.match(anon.headers.location, /^\/superadmin\/login/);
    const onTenant = await request('GET', tenantHost(SLUG1), '/superadmin', { accept: 'application/json' });
    assert.notStrictEqual(onTenant.status, 200, 'panel tidak ada di host workspace');
    const bad = await request('POST', 'localhost', '/superadmin/login', { form: { email: SA_EMAIL, password: 'salah123456' } });
    assert.strictEqual(bad.status, 401);
    const ok = await request('POST', 'localhost', '/superadmin/login', { form: { email: SA_EMAIL, password: SA_PASSWORD, next: '/superadmin/invoices' } });
    assert.strictEqual(ok.status, 303);
    assert.strictEqual(ok.headers.location, '/superadmin/invoices');

    const overview = await request('GET', 'localhost', '/superadmin');
    assert.strictEqual(overview.status, 200, overview.text.slice(0, 300));
    assert.match(overview.text, /MRR/);
    assert.match(overview.text, /Workspace baru per bulan/);
    const list = await request('GET', 'localhost', `/superadmin/tenants?q=${SLUG1}`);
    assert.ok(list.text.includes('ISP Uji Phase 6'));
    const t = await tenantBySlug(SLUG1);
    const detail = await request('GET', 'localhost', `/superadmin/tenants/${t.id}`);
    assert.strictEqual(detail.status, 200, detail.text.slice(0, 300));
    assert.match(detail.text, /Pemakaian kuota/);
    const invPage = await request('GET', 'localhost', '/superadmin/invoices?status=waiting_approval');
    assert.ok(invPage.text.includes('Lihat bukti'));
    const proof = await request('GET', 'localhost', `/superadmin/invoices/${invoiceId}/proof`, { accept: 'image/png' });
    assert.strictEqual(proof.status, 200);
    assert.strictEqual(proof.headers['content-type'], 'image/png');

    const approve = await request('POST', 'localhost', `/superadmin/invoices/${invoiceId}/approve`);
    assert.strictEqual(approve.status, 303);
    const after1 = await tenantBySlug(SLUG1);
    assert.strictEqual(after1.status, 'active');
    assert.strictEqual(Number(after1.plan_id), Number(planId));
    const expectedEnd = new Date(t.trial_ends_at);
    expectedEnd.setMonth(expectedEnd.getMonth() + 1);
    assert.ok(Math.abs(new Date(after1.current_period_end) - expectedEnd) < 3 * 86400000, 'periode dimulai setelah uji coba berakhir');
    const again = await billing.markPaid(invoiceId, { actorType: 'system' });
    assert.strictEqual(again.alreadyPaid, true);
    const after2 = await tenantBySlug(SLUG1);
    assert.strictEqual(new Date(after2.current_period_end).getTime(), new Date(after1.current_period_end).getTime(), 'tidak diperpanjang dua kali');

    const susp = await request('POST', 'localhost', `/superadmin/tenants/${t.id}/suspend`, { form: { reason: 'Uji penangguhan' } });
    assert.strictEqual(susp.status, 303);
    resolverMw.invalidate();
    const blocked = await request('GET', tenantHost(SLUG1), '/admin/dashboard');
    assert.strictEqual(blocked.status, 302);
    assert.strictEqual(blocked.headers.location, '/admin/subscription');
    await request('POST', 'localhost', `/superadmin/tenants/${t.id}/unsuspend`);
    resolverMw.invalidate();
    assert.strictEqual((await tenantBySlug(SLUG1)).status, 'active');

    // Alasan impersonasi wajib (≥ 4 karakter): tanpa alasan ditolak dan tidak ada token yang diterbitkan
    const noReason = await request('POST', 'localhost', `/superadmin/tenants/${t.id}/impersonate`, { form: { reason: 'uji' } });
    assert.strictEqual(noReason.status, 303);
    assert.ok(!/\/admin\/sso/.test(noReason.headers.location || ''), 'alasan pendek tidak menerbitkan token SSO');
    const imp = await request('POST', 'localhost', `/superadmin/tenants/${t.id}/impersonate`, { form: { reason: 'uji dukungan teknis' } });
    assert.strictEqual(imp.status, 303);
    const impUrl = new URL(imp.headers.location);
    assert.strictEqual(impUrl.hostname, tenantHost(SLUG1));
    jars.delete(tenantHost(SLUG1));
    const land = await request('GET', tenantHost(SLUG1), impUrl.pathname + impUrl.search);
    assert.strictEqual(land.status, 302);
    assert.ok(!(jarFor(tenantHost(SLUG1)).has('admin_token')), 'impersonasi tanpa cookie admin_token persisten');
    const dash = await request('GET', tenantHost(SLUG1), '/admin/dashboard', { accept: 'application/json' });
    assert.ok(dash.json.impersonatedBy, 'sesi ditandai impersonasi');
    const audits = await owner(async (c) => (await c.query("SELECT action FROM public.saas_audit_logs WHERE tenant_id = $1 AND action LIKE 'tenant.%'", [t.id])).rows.map((r) => r.action));
    for (const a of ['tenant.suspended', 'tenant.unsuspended', 'tenant.impersonation_started', 'tenant.impersonation_landed']) assert.ok(audits.includes(a), `audit ${a}`);
});

test('superadmin: CRUD paket & pengaturan platform (server key tidak pernah ditampilkan)', async () => {
    const code = `zz-p6new-${sfx}`;
    const bad = await request('POST', 'localhost', '/superadmin/plans', { form: { code: 'X Y', name: '' } });
    assert.strictEqual(bad.status, 422);
    const created = await request('POST', 'localhost', '/superadmin/plans', {
        form: { code, name: 'Paket Baru Uji', price_monthly: '99000', price_yearly: '950400', max_customers: '100', max_routers: '', feature_gis_fnms: '1', is_active: '1', trial_days: '7' },
    });
    assert.strictEqual(created.status, 303, created.text.slice(0, 300));
    const row = await owner(async (c) => (await c.query('SELECT * FROM public.saas_plans WHERE code = $1', [code])).rows[0]);
    try {
        assert.strictEqual(row.max_customers, 100);
        assert.strictEqual(row.max_routers, null, 'kosong = tanpa batas');
        assert.strictEqual(row.features.gis_fnms, true);
        assert.strictEqual(row.is_public, false);
        const dupe = await request('POST', 'localhost', '/superadmin/plans', { form: { code, name: 'Lagi' } });
        assert.strictEqual(dupe.status, 422);
        const edited = await request('POST', 'localhost', `/superadmin/plans/${row.id}`, { form: { code, name: 'Paket Diubah', price_monthly: '120000', price_yearly: '0', is_active: '1', is_public: '1' } });
        assert.strictEqual(edited.status, 303);
        const r2 = await owner(async (c) => (await c.query('SELECT name, price_monthly, is_public, features FROM public.saas_plans WHERE id = $1', [row.id])).rows[0]);
        assert.strictEqual(r2.name, 'Paket Diubah');
        assert.strictEqual(Number(r2.price_monthly), 120000);
        assert.strictEqual(r2.features.gis_fnms, false);
        const list = await request('GET', 'localhost', '/superadmin/plans');
        assert.ok(list.text.includes('Paket Diubah'));
    } finally {
        await owner((c) => c.query('DELETE FROM public.saas_plans WHERE code = $1', [code]));
    }
    // Pengaturan bertab: rekening sebagai baris (bank_name[]/bank_number[]/bank_holder[]); baris tak lengkap diabaikan
    const saved = await request('POST', 'localhost', '/superadmin/settings/payments', {
        form: 'bank_name=BCA&bank_number=123&bank_holder=PT+Uji&bank_name=Rusak&bank_number=&bank_holder=&midtrans_client_key=SB-client&midtrans_server_key=SB-server-rahasia',
    });
    assert.strictEqual(saved.status, 303);
    const policy = await request('POST', 'localhost', '/superadmin/settings/policy', { form: { trial_days: '14', grace_days: '3', invoice_due_days: '5', ppn_percent: '11' } });
    assert.strictEqual(policy.status, 303);
    const page = await request('GET', 'localhost', '/superadmin/settings?tab=payments');
    assert.strictEqual(page.status, 200);
    assert.ok(page.text.includes('value="123"') && page.text.includes('value="PT Uji"'));
    assert.ok(!page.text.includes('SB-server-rahasia'), 'server key tidak dirender');
    const s = await require('../../services/saas/platformSettingsService').getAll();
    assert.strictEqual(s.bank_accounts.length, 1, 'baris rusak diabaikan');
    assert.strictEqual(s.invoice_due_days, 5);
});

test('webhook Midtrans platform: tanda tangan & nominal diverifikasi sebelum langganan diaktifkan', async () => {
    const platformSettings = require('../../services/saas/platformSettingsService');
    await platformSettings.set('midtrans', { enabled: true, production: false, client_key: 'SB-Mid-client-test' });
    await platformSettings.setSecret('midtrans_server_key', 'SB-Mid-server-test-key');
    const t = await tenantBySlug(SLUG2);
    const inv = await billing.createCheckoutInvoice(t.id, { planCode: PLAN_CODE, billingCycle: 'yearly' });
    const orderId = `${inv.invoice_number}-TEST`;
    await owner((c) => c.query("UPDATE public.saas_invoices SET gateway = 'midtrans', gateway_reference = $2 WHERE id = $1", [inv.id, orderId]));
    const sign = (o, s, g) => crypto.createHash('sha512').update(`${o}${s}${g}SB-Mid-server-test-key`).digest('hex');
    const base = { order_id: orderId, status_code: '200', transaction_status: 'settlement', fraud_status: 'accept' };

    const forged = await request('POST', 'localhost', '/saas/payment/webhook/midtrans', { json: { ...base, gross_amount: '1440000.00', signature_key: 'f'.repeat(128) }, accept: 'application/json' });
    assert.strictEqual(forged.status, 400);
    const wrongAmount = await request('POST', 'localhost', '/saas/payment/webhook/midtrans', { json: { ...base, gross_amount: '1000.00', signature_key: sign(orderId, '200', '1000.00') }, accept: 'application/json' });
    assert.strictEqual(wrongAmount.json.handled, false);
    assert.strictEqual((await billing.getInvoice(inv.id)).status, 'pending');
    const good = await request('POST', 'localhost', '/saas/payment/webhook/midtrans', { json: { ...base, gross_amount: '1440000.00', signature_key: sign(orderId, '200', '1440000.00') }, accept: 'application/json' });
    assert.strictEqual(good.status, 200);
    assert.strictEqual(good.json.handled, true);
    const paid = await billing.getInvoice(inv.id);
    assert.strictEqual(paid.status, 'paid');
    const tt = await tenantBySlug(SLUG2);
    assert.strictEqual(tt.status, 'active');
    assert.strictEqual(tt.billing_cycle, 'yearly');
    const stored = await owner(async (c) => (await c.query("SELECT value_json FROM public.saas_platform_settings WHERE key = 'midtrans_server_key'")).rows[0].value_json);
    assert.ok(!JSON.stringify(stored).includes('SB-Mid-server-test-key'), 'server key tersimpan terenkripsi');
});

test('custom domain: terkunci tanpa fitur, verifikasi TXT, lalu dipakai resolver', async () => {
    const t = await tenantBySlug(SLUG1);
    const locked = await request('POST', tenantHost(SLUG1), '/admin/subscription/domains', { form: { domain: `billing-${sfx}.example.test` } });
    assert.strictEqual(locked.status, 303);
    assert.strictEqual((await domains.list(t.id)).length, 0, 'tanpa fitur custom_domain tidak bisa menambah');
    await owner((c) => c.query(`UPDATE public.tenants SET custom_quota = '{"features":{"custom_domain":true}}'::jsonb WHERE id = $1`, [t.id]));
    quota.invalidate(t.id);
    await assert.rejects(() => domains.add(t.id, `x.${process.env.SAAS_BASE_DOMAIN}`), /domain milik Anda/);
    const host = `billing-${sfx}.example.test`;
    const add = await request('POST', tenantHost(SLUG1), '/admin/subscription/domains', { form: { domain: `https://${host.toUpperCase()}/` } });
    assert.strictEqual(add.status, 303);
    const [row] = await domains.list(t.id);
    assert.strictEqual(row.domain, host);
    const fail = await domains.verify(t.id, row.id, { resolveTxt: async () => [['salah']] });
    assert.strictEqual(fail.verified, false);
    const okv = await domains.verify(t.id, row.id, { resolveTxt: async (name) => (name === `_mediatech-verify.${host}` ? [[row.verification_token]] : []) });
    assert.strictEqual(okv.verified, true);
    const found = await resolverMw.tenantByDomain(host);
    assert.strictEqual(found && found.id, t.id);
    const t2 = await tenantBySlug(SLUG2);
    await assert.rejects(() => domains.add(t2.id, host), /sudah terdaftar/);
});

test('onboarding wizard: 4 langkah dari data nyata, tandai profil & sembunyikan', async () => {
    const t = await tenantBySlug(SLUG2);
    const s0 = await runWithTenant({ id: t.id, slug: t.slug }, () => onboarding.status(t.id));
    assert.strictEqual(s0.total, 4);
    assert.strictEqual(s0.completed, 0);
    assert.strictEqual(s0.next.key, 'profile');
    await onboarding.update(t.id, 'profile_done');
    const s1 = await runWithTenant({ id: t.id, slug: t.slug }, () => onboarding.status(t.id));
    assert.strictEqual(s1.completed, 1);
    await onboarding.update(t.id, 'dismiss');
    assert.strictEqual(await runWithTenant({ id: t.id, slug: t.slug }, () => onboarding.status(t.id)), null);
});

test('rute platform tidak bocor ke host workspace; halaman ISP "/" tetap milik tenant', async () => {
    const ispHome = await request('GET', tenantHost(SLUG1), '/', { accept: 'application/json' });
    assert.deepStrictEqual(ispHome.json, { ispHome: true });
    const reg = await request('GET', tenantHost(SLUG1), '/register', { accept: 'application/json' });
    assert.notStrictEqual(reg.status, 200);
    const unknownPlatform = await request('GET', 'localhost', '/admin/dashboard', { accept: 'application/json' });
    assert.strictEqual(unknownPlatform.status, 404, 'host platform hanya melayani rute platform');
    const rows = await runAsPlatform(() => pg.query("SELECT count(*)::int AS n FROM public.saas_auth_tokens WHERE token_hash ~ '^[0-9a-f]{64}$' AND tenant_id = ANY($1::uuid[])", [tenantIds]));
    assert.ok(rows.rows[0].n > 0, 'hanya hash token yang disimpan');
});
