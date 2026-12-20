'use strict';

// Control plane superadmin & batas tenant, lewat app.js ASLI (boot aman: tanpa worker, koneksi keluar diblokir).
// DB TERISOLASI: berjalan di <DB>_smoke (dibuat `npm run saas:smoke-db`), BUKAN di database dev/produksi — test ini membuat
// pengumuman, kupon, akun superadmin, dan menghapus workspace uji, yang tidak boleh terlihat oleh server `npm start`.
//  - Admin ISP tidak bisa membuka /admin/update, /admin/cache, maupun /superadmin/* dari host workspace.
//  - File manager terkunci di storage workspace (path traversal → 403).
//  - Kupon: mengurangi invoice, used_count naik, tidak bisa dipakai ulang oleh workspace yang sama, dilepas saat invoice dibatalkan.
//  - Impersonasi: alasan wajib, mulai & akhir tercatat di saas_audit_logs.
//  - Tiket bantuan: dibuat dari /admin, dibalas superadmin, balasan terlihat di /admin; pengumuman tampil sebagai banner /admin.
//  - RBAC peran superadmin, hapus workspace trial dengan konfirmasi slug, dan semua halaman /superadmin/* render 200.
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
// Harus sebelum services/pgPool dimuat; startApp() meneruskan process.env ke proses anak.
process.env.DATABASE_URL = withDb(process.env.DATABASE_URL, SMOKE_DB);
if (process.env.APP_DATABASE_URL) process.env.APP_DATABASE_URL = withDb(process.env.APP_DATABASE_URL, SMOKE_DB);

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');
const { startApp, makeClient } = require('./_appServer');

const pg = require('../../services/pgPool');
const platformAuth = require('../../services/saas/platformAuthService');

const sfx = Date.now().toString(36);
const PLAN_CODE = `zz-sab-${sfx}`;
const COUPON = `ZZ${sfx}`.toUpperCase().slice(0, 20);
const ANN_TITLE = `Pengumuman uji ${sfx}`;
const SA = { email: `sa-sab-${sfx}@example.test`, password: `Super-${sfx}-Rahasia99` };
const OPS = { email: `ops-sab-${sfx}@example.test`, password: `Ops-${sfx}-Rahasia1` };
const T = {
    alpha: { id: crypto.randomUUID(), slug: `zz-sab-a-${sfx}`, status: 'active', password: `Alpha-${sfx}-pw` },
    gamma: { id: crypto.randomUUID(), slug: `zz-sab-g-${sfx}`, status: 'trial', password: `Gamma-${sfx}-pw` },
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
const PLATFORM = 'localhost';
const loc = (r) => {
    const l = r.headers.location || '';
    return l.startsWith('http') ? new URL(l).pathname + new URL(l).search : l;
};

async function seedTenant(c, t) {
    await c.query(
        `INSERT INTO public.tenants (id, slug, name, status, plan_id, owner_name, owner_email, owner_phone, trial_ends_at, current_period_end)
         VALUES ($1, $2, $3, $4, $5, 'Pemilik Uji', $6, '081200000001', now() + interval '10 days', now() + interval '20 days')`,
        [t.id, t.slug, `ISP SAB ${t.slug}`, t.status, planId, `${t.slug}@example.test`]
    );
    const hash = await bcrypt.hash(t.password, 10);
    await c.query("INSERT INTO admins (tenant_id, username, name, password, role, is_active) VALUES ($1, 'admin', 'Admin Uji', $2, 'admin', 1)", [t.id, hash]);
}

async function adminLogin(t) {
    const r = await http.request('POST', host(t), '/admin/login', { form: { username: 'admin', password: t.password } });
    assert.strictEqual(r.status, 200, r.text.slice(0, 300));
    assert.strictEqual(r.json && r.json.success, true, r.text.slice(0, 300));
}

async function saLogin(cred) {
    http.jars.delete(PLATFORM);
    const r = await http.request('POST', PLATFORM, '/superadmin/login', { form: { email: cred.email, password: cred.password }, accept: 'text/html' });
    assert.strictEqual(r.status, 303, `login superadmin: ${r.status} ${r.text.slice(0, 200)}`);
}
const sa = (method, path, opts = {}) => http.request(method, PLATFORM, path, { accept: 'text/html', ...opts });

before(async () => {
    const exists = await owner((c) => c.query("SELECT to_regclass('public.saas_coupons') AS t"));
    assert.ok(exists.rows[0].t, `DB ${SMOKE_DB} belum dimigrasi (jalankan npm run saas:smoke-db)`);
    await owner(async (c) => {
        planId = (await c.query(
            `INSERT INTO public.saas_plans (code, name, price_monthly, price_yearly, max_customers, max_routers, max_olts, max_aps, max_admins, features, trial_days, is_public, is_active, sort_order)
             VALUES ($1, $2, 200000, 2000000, 50, 2, 2, 2, 3, '{"gis_fnms": true}'::jsonb, 14, false, true, 999) RETURNING id`,
            [PLAN_CODE, `Paket SAB ${sfx}`]
        )).rows[0].id;
        await seedTenant(c, T.alpha);
        await seedTenant(c, T.gamma);
    });
    await platformAuth.createSuperadmin({ email: SA.email, name: 'SA Uji SAB', password: SA.password });
    await platformAuth.createSuperadmin({ email: OPS.email, name: 'Ops Uji SAB', password: OPS.password });
    await owner((c) => c.query("UPDATE public.saas_superadmins SET role = 'support_ops' WHERE email = $1", [OPS.email]));
    app = await startApp({ readyTimeoutMs: 180000 });
    http = makeClient(app.port);
});

after(async () => {
    if (app) await app.stop();
    await owner(async (c) => {
        await purgeTenants(c, [T.alpha.id, T.gamma.id]);
        await c.query('DELETE FROM public.saas_coupons WHERE code = $1', [COUPON]);
        await c.query('DELETE FROM public.saas_announcements WHERE title = $1', [ANN_TITLE]);
        await c.query('DELETE FROM public.saas_plans WHERE id = $1', [planId]);
        await c.query(
            `DELETE FROM public.saas_audit_logs WHERE tenant_id = ANY($1::uuid[])
                OR (actor_type = 'superadmin' AND actor_id IN (SELECT id::text FROM public.saas_superadmins WHERE email = ANY($2::text[])))`,
            [[T.alpha.id, T.gamma.id], [SA.email, OPS.email]]
        );
        await c.query('DELETE FROM public.saas_superadmins WHERE email = ANY($1::text[])', [[SA.email, OPS.email]]);
    });
    await pg.close();
});

test('batas tenant: /admin/update, /admin/cache, dan /superadmin/* tertutup bagi admin ISP', async () => {
    await adminLogin(T.alpha);
    for (const p of ['/admin/update', '/admin/update/perform', '/admin/cache', '/admin/cache/clear']) {
        const r = await http.request('GET', host(T.alpha), p);
        assert.strictEqual(r.status, 403, `${p} → ${r.status}`);
    }
    const post = await http.request('POST', host(T.alpha), '/admin/update/restart', { json: {} });
    assert.strictEqual(post.status, 403);
    for (const p of ['/superadmin', '/superadmin/system-health', '/superadmin/maintenance', '/superadmin/settings']) {
        const r = await http.request('GET', host(T.alpha), p, { accept: 'text/html' });
        assert.ok([403, 404].includes(r.status), `${p} dari host workspace → ${r.status}`);
    }
    const dash = await http.request('GET', host(T.alpha), '/admin/dashboard', { accept: 'text/html' });
    assert.strictEqual(dash.status, 200, dash.text.slice(0, 300));
    assert.ok(!dash.text.includes('href="/admin/update"'), 'menu update sistem tersembunyi');
    assert.ok(!dash.text.includes('href="/admin/cache"'), 'menu cache tersembunyi');
    assert.ok(dash.text.includes('/admin/platform-support'), 'menu Bantuan Platform tampil');
});

test('file manager terkunci di storage workspace (path traversal ditolak)', async () => {
    const ok = await http.request('GET', host(T.alpha), '/admin/file-manager', { accept: 'text/html' });
    assert.strictEqual(ok.status, 200, ok.text.slice(0, 300));
    for (const p of ['../../', '..%2F..%2Fdata', '../../../.env']) {
        const r = await http.request('GET', host(T.alpha), `/admin/file-manager?path=${p}`, { accept: 'text/html' });
        assert.strictEqual(r.status, 403, `path ${p} → ${r.status}`);
    }
});

test('superadmin: login, semua halaman control plane render 200', async () => {
    await saLogin(SA);
    const pages = ['/superadmin', '/superadmin/tenants', `/superadmin/tenants/${T.alpha.id}`, '/superadmin/tenants/new', '/superadmin/domains',
        '/superadmin/plans', '/superadmin/plans/new', '/superadmin/coupons', '/superadmin/invoices', '/superadmin/invoices?tab=all',
        '/superadmin/announcements', '/superadmin/tickets', '/superadmin/system-health', '/superadmin/maintenance', '/superadmin/team',
        '/superadmin/audit-logs', '/superadmin/account', '/superadmin/settings?tab=branding', '/superadmin/settings?tab=payments',
        '/superadmin/settings?tab=notifications', '/superadmin/settings?tab=policy'];
    for (const p of pages) {
        const r = await sa('GET', p);
        assert.strictEqual(r.status, 200, `${p} → ${r.status} ${r.text.slice(0, 300)}`);
    }
    const health = await http.request('GET', PLATFORM, '/superadmin/system-health/data.json');
    assert.strictEqual(health.status, 200);
    assert.ok(health.json.host && typeof health.json.host.memory.percent === 'number');
    const overview = await sa('GET', '/superadmin');
    for (const label of ['Ringkasan &amp; Tenant', 'Bisnis &amp; Monetisasi', 'Dukungan &amp; Komunikasi', 'Sistem &amp; Keamanan', 'Action Center']) {
        assert.ok(overview.text.includes(label), `sidebar/overview memuat ${label}`);
    }
    const csv = await http.request('GET', PLATFORM, '/superadmin/invoices/export.csv?tab=all', { accept: 'text/csv' });
    assert.strictEqual(csv.status, 200);
    assert.match(csv.headers['content-type'], /text\/csv/);
});

test('kupon mengurangi invoice, used_count naik, sekali per workspace, dilepas saat invoice dibatalkan', async () => {
    await saLogin(SA);
    const created = await sa('POST', '/superadmin/coupons', { form: { code: COUPON.toLowerCase(), discount_type: 'percent', discount_value: '25', max_uses: '5', is_active: '1' } });
    assert.strictEqual(created.status, 303, created.text.slice(0, 300));
    const coupon = await owner(async (c) => (await c.query('SELECT * FROM public.saas_coupons WHERE code = $1', [COUPON])).rows[0]);
    assert.ok(coupon, 'kode dinormalisasi ke huruf besar');
    assert.strictEqual(coupon.used_count, 0);

    const inv = await sa('POST', `/superadmin/tenants/${T.alpha.id}/invoice`, { form: { planId: String(planId), billingCycle: 'monthly', couponCode: COUPON } });
    assert.strictEqual(inv.status, 303);
    const row = await owner(async (c) => (await c.query("SELECT * FROM public.saas_invoices WHERE tenant_id = $1 AND status = 'pending' ORDER BY id DESC LIMIT 1", [T.alpha.id])).rows[0]);
    assert.ok(row, 'invoice manual dibuat');
    assert.strictEqual(row.coupon_code, COUPON);
    assert.strictEqual(Number(row.subtotal), 200000);
    assert.strictEqual(Number(row.discount_amount), 50000);
    assert.strictEqual(Number(row.amount), 200000 - 50000 + Number(row.tax_amount || 0));
    const used = await owner(async (c) => (await c.query('SELECT used_count FROM public.saas_coupons WHERE id = $1', [coupon.id])).rows[0].used_count);
    assert.strictEqual(used, 1);

    const usedCount = async () => owner(async (c) => (await c.query('SELECT used_count FROM public.saas_coupons WHERE id = $1', [coupon.id])).rows[0].used_count);

    // Batalkan → reservasi dilepas, used_count kembali 0
    assert.strictEqual((await sa('POST', `/superadmin/invoices/${row.id}/cancel`)).status, 303);
    assert.strictEqual(await usedCount(), 0, 'reservasi kupon dilepas saat invoice dibatalkan');
    const released = await owner(async (c) => (await c.query('SELECT status FROM public.saas_coupon_redemptions WHERE coupon_id = $1 AND tenant_id = $2', [coupon.id, T.alpha.id])).rows);
    assert.ok(released.length && released.every((r) => r.status === 'released'));

    // Pakai lagi lalu lunas (approve) → redemption 'applied'
    assert.strictEqual((await sa('POST', `/superadmin/tenants/${T.alpha.id}/invoice`, { form: { planId: String(planId), billingCycle: 'monthly', couponCode: COUPON } })).status, 303);
    const paidInv = await owner(async (c) => (await c.query("SELECT id FROM public.saas_invoices WHERE tenant_id = $1 AND status = 'pending' AND coupon_code = $2", [T.alpha.id, COUPON])).rows[0]);
    assert.ok(paidInv);
    assert.strictEqual(await usedCount(), 1);
    assert.strictEqual((await sa('POST', `/superadmin/invoices/${paidInv.id}/approve`)).status, 303);
    const applied = await owner(async (c) => (await c.query("SELECT status FROM public.saas_coupon_redemptions WHERE coupon_id = $1 AND tenant_id = $2 AND status <> 'released'", [coupon.id, T.alpha.id])).rows);
    assert.deepStrictEqual(applied.map((r) => r.status), ['applied']);

    // Workspace yang sama tidak dapat memakai kupon yang sama lagi setelah terpakai
    assert.strictEqual((await sa('POST', `/superadmin/tenants/${T.alpha.id}/invoice`, { form: { planId: String(planId), billingCycle: 'yearly', couponCode: COUPON } })).status, 303);
    const yearly = await owner(async (c) => (await c.query("SELECT coupon_code FROM public.saas_invoices WHERE tenant_id = $1 AND billing_cycle = 'yearly'", [T.alpha.id])).rows);
    assert.ok(yearly.every((r) => r.coupon_code !== COUPON), 'kupon tidak dipakai dua kali oleh workspace yang sama');
    assert.strictEqual(await usedCount(), 1, 'used_count tidak bertambah saat ditolak');
});

test('impersonasi: alasan wajib, mulai & akhir tercatat di audit log', async () => {
    await saLogin(SA);
    const noReason = await sa('POST', `/superadmin/tenants/${T.alpha.id}/impersonate`, { form: { reason: 'x' } });
    assert.strictEqual(noReason.status, 303);
    assert.ok(!loc(noReason).includes('/admin/sso'), 'tanpa alasan tidak menerbitkan token');

    const imp = await sa('POST', `/superadmin/tenants/${T.alpha.id}/impersonate`, { form: { reason: 'Bantu cek konfigurasi router' } });
    assert.strictEqual(imp.status, 303);
    assert.match(loc(imp), /^\/admin\/sso\?token=/);
    http.jars.delete(host(T.alpha));
    const land = await http.request('GET', host(T.alpha), loc(imp), { accept: 'text/html' });
    assert.strictEqual(land.status, 302, land.text.slice(0, 200));
    const dash = await http.request('GET', host(T.alpha), '/admin/dashboard', { accept: 'text/html' });
    assert.strictEqual(dash.status, 200);
    assert.ok(dash.text.includes('/admin/sso/end-impersonation'), 'bar impersonasi tampil dengan tombol akhiri');

    const end = await http.request('POST', host(T.alpha), '/admin/sso/end-impersonation', { form: {}, accept: 'text/html' });
    assert.strictEqual(end.status, 303, end.text.slice(0, 200));
    assert.match(end.headers.location, new RegExp(`/superadmin/tenants/${T.alpha.id}$`));
    const gone = await http.request('GET', host(T.alpha), '/admin/dashboard', { accept: 'text/html' });
    assert.notStrictEqual(gone.status, 200, 'sesi impersonasi diakhiri');

    const actions = await owner(async (c) => (await c.query('SELECT action, detail FROM public.saas_audit_logs WHERE tenant_id = $1', [T.alpha.id])).rows);
    const started = actions.find((a) => a.action === 'tenant.impersonation_started');
    assert.ok(started, 'audit mulai');
    assert.strictEqual(started.detail.reason, 'Bantu cek konfigurasi router');
    assert.ok(actions.some((a) => a.action === 'tenant.impersonation_ended'), 'audit akhir');
});

test('tiket bantuan: dibuat dari /admin, dibalas superadmin; pengumuman tampil sebagai banner /admin', async () => {
    await adminLogin(T.alpha);
    const create = await http.request('POST', host(T.alpha), '/admin/platform-support', {
        form: { subject: `Router tidak sinkron ${sfx}`, category: 'teknis', priority: 'high', body: 'Mohon bantu, router tidak sinkron sejak pagi.' }, accept: 'text/html',
    });
    assert.strictEqual(create.status, 303, create.text.slice(0, 300));
    const ticket = await owner(async (c) => (await c.query('SELECT * FROM public.saas_support_tickets WHERE tenant_id = $1', [T.alpha.id])).rows[0]);
    assert.ok(ticket && ticket.status === 'open' && ticket.priority === 'high');

    await saLogin(SA);
    const list = await sa('GET', '/superadmin/tickets');
    assert.ok(list.text.includes(`Router tidak sinkron ${sfx}`));
    const reply = await sa('POST', `/superadmin/tickets/${ticket.id}/reply`, { form: { body: `Balasan platform ${sfx}`, status: 'in_progress' } });
    assert.strictEqual(reply.status, 303);

    const view = await http.request('GET', host(T.alpha), `/admin/platform-support/${ticket.id}`, { accept: 'text/html' });
    assert.strictEqual(view.status, 200, view.text.slice(0, 300));
    assert.ok(view.text.includes(`Balasan platform ${sfx}`), 'balasan platform terlihat oleh ISP');
    const foreign = await owner(async (c) => (await c.query('SELECT count(*)::int n FROM public.saas_ticket_messages WHERE ticket_id = $1 AND tenant_id <> $2', [ticket.id, T.alpha.id])).rows[0].n);
    assert.strictEqual(foreign, 0, 'pesan tiket tetap milik workspace pembuat');

    const ann = await sa('POST', '/superadmin/announcements', { form: { title: ANN_TITLE, body: 'Pemeliharaan terjadwal.', type: 'maintenance', is_active: '1' } });
    assert.strictEqual(ann.status, 303);
    try {
        const dash = await http.request('GET', host(T.alpha), '/admin/dashboard', { accept: 'text/html' });
        assert.strictEqual(dash.status, 200);
        assert.ok(dash.text.includes(ANN_TITLE), 'banner pengumuman tampil di /admin');
    } finally {
        const id = await owner(async (c) => (await c.query('SELECT id FROM public.saas_announcements WHERE title = $1', [ANN_TITLE])).rows[0].id);
        await sa('POST', `/superadmin/announcements/${id}/toggle`, { form: { active: '0' } });
    }
});

test('RBAC: support_ops boleh tiket & workspace, ditolak pengaturan/backup/tim/hapus', async () => {
    await saLogin(OPS);
    assert.strictEqual((await sa('GET', '/superadmin/tickets')).status, 200);
    assert.strictEqual((await sa('GET', '/superadmin/tenants')).status, 200);
    for (const p of ['/superadmin/settings', '/superadmin/maintenance', '/superadmin/team', '/superadmin/audit-logs', '/superadmin/coupons', '/superadmin/invoices']) {
        const r = await sa('GET', p);
        assert.strictEqual(r.status, 403, `${p} → ${r.status}`);
    }
    const post = await http.request('POST', PLATFORM, '/superadmin/maintenance/backup', { form: {}, accept: 'application/json' });
    assert.strictEqual(post.status, 403);
    const del = await http.request('POST', PLATFORM, `/superadmin/tenants/${T.gamma.id}/delete`, { form: { confirmSlug: T.gamma.slug }, accept: 'application/json' });
    assert.strictEqual(del.status, 403, 'support_ops tidak boleh menghapus workspace');
    const nav = await sa('GET', '/superadmin');
    assert.ok(!nav.text.includes('href="/superadmin/settings"'), 'menu Pengaturan disembunyikan untuk support_ops');
    assert.strictEqual((await owner((c) => c.query('SELECT 1 FROM public.tenants WHERE id = $1', [T.gamma.id]))).rowCount, 1);
});

test('hapus workspace trial: wajib ketik slug, workspace aktif ditolak, tercatat di audit', async () => {
    await saLogin(SA);
    const wrong = await sa('POST', `/superadmin/tenants/${T.gamma.id}/delete`, { form: { confirmSlug: 'salah' } });
    assert.strictEqual(wrong.status, 303);
    assert.strictEqual((await owner((c) => c.query('SELECT 1 FROM public.tenants WHERE id = $1', [T.gamma.id]))).rowCount, 1, 'slug salah → tidak dihapus');
    const active = await sa('POST', `/superadmin/tenants/${T.alpha.id}/delete`, { form: { confirmSlug: T.alpha.slug } });
    assert.strictEqual(active.status, 303);
    assert.strictEqual((await owner((c) => c.query('SELECT 1 FROM public.tenants WHERE id = $1', [T.alpha.id]))).rowCount, 1, 'workspace aktif tidak boleh dihapus');
    const ok = await sa('POST', `/superadmin/tenants/${T.gamma.id}/delete`, { form: { confirmSlug: T.gamma.slug } });
    assert.strictEqual(ok.status, 303);
    assert.strictEqual((await owner((c) => c.query('SELECT 1 FROM public.tenants WHERE id = $1', [T.gamma.id]))).rowCount, 0, 'workspace trial terhapus');
    assert.strictEqual((await owner((c) => c.query('SELECT 1 FROM admins WHERE tenant_id = $1', [T.gamma.id]))).rowCount, 0, 'data workspace ikut terhapus');
    const audit = await owner((c) => c.query("SELECT 1 FROM public.saas_audit_logs WHERE action = 'tenant.deleted' AND (target LIKE $1 OR detail::text LIKE $1)", [`%${T.gamma.slug}%`]));
    assert.ok(audit.rowCount >= 1, 'penghapusan tercatat di audit');
    assert.deepStrictEqual(app.pgErrors(), [], 'tidak ada error query PostgreSQL');
});
