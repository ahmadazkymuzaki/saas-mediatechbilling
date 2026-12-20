'use strict';

/**
 * Wizard instalasi pertama (/setup) — end-to-end lewat app.js asli (safe-boot):
 * mode setup → token → koneksi PG → instal (gagal lalu ulang) → .env → aplikasi penuh jalan di proses yang sama.
 *
 * Database uji: billing_setup_smoke (dibuat oleh wizard, DIHAPUS lagi di akhir test). Nama wajib berakhiran
 * _smoke; database lain tidak disentuh. Kredensial superuser diambil dari DATABASE_URL (.env) dan password role
 * mediatech_app dari APP_DATABASE_URL — keduanya tidak pernah dicetak. File .env yang ditulis wizard diarahkan
 * ke folder sementara (SAAS_SETUP_ENV_FILE), .env proyek tidak diubah.
 */
require('dotenv').config({ quiet: true });
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Client } = require('pg');
const { startApp, makeClient } = require('./_appServer');

const DB_NAME = process.env.SAAS_SETUP_TEST_DB || 'billing_setup_smoke';
if (!/_smoke$/.test(DB_NAME)) throw new Error(`Database uji wizard harus berakhiran _smoke (dapat: ${DB_NAME})`);

const owner = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const appUrl = process.env.APP_DATABASE_URL ? new URL(process.env.APP_DATABASE_URL) : null;
const SKIP = !owner || !appUrl ? 'DATABASE_URL/APP_DATABASE_URL tidak di-set' : false;

const sfx = Date.now().toString(36);
const SA = { email: `setup-${sfx}@example.test`, name: 'Ops Uji Setup', password: `Setup-${sfx}-99` };
const WS = { slug: `setup${sfx}`.slice(0, 20), company: 'ISP Uji Setup', email: `isp-${sfx}@example.test`, password: `Isp-${sfx}-77` };
const HOST = 'localhost';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-setup-'));
const ENV_FILE = path.join(tmp, '.env.setup-test');
let app;
let http;
let token;
const secrets = () => [decodeURIComponent(owner.password), decodeURIComponent(appUrl.password), SA.password, WS.password].filter(Boolean);

function adminClient(database = 'postgres') {
    const u = new URL(owner.toString());
    u.pathname = `/${database}`;
    return new Client({ connectionString: u.toString() });
}

async function dropTestDb() {
    const c = adminClient();
    await c.connect();
    try {
        await c.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [DB_NAME]);
        await c.query(`DROP DATABASE IF EXISTS "${DB_NAME}"`);
    } finally {
        await c.end();
    }
}

const csrfOf = (html) => (html.match(/name="_csrf" value="([0-9a-f]+)"/) || [])[1];
const dbForm = (extra = {}) => ({
    db_host: owner.hostname,
    db_port: owner.port || '5432',
    db_user: decodeURIComponent(owner.username),
    db_password: decodeURIComponent(owner.password),
    db_name: DB_NAME,
    db_ssl: 'disable',
    ...extra,
});

test.before(async () => {
    if (SKIP) return;
    const c = adminClient();
    await c.connect();
    const r = await c.query('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
    await c.end();
    if (!r.rows[0].rolsuper) throw new Error('Test wizard butuh DATABASE_URL superuser');
    await dropTestDb(); // sisa run sebelumnya (hanya *_smoke)

    app = await startApp({
        readyTimeoutMs: 120000,
        readyPattern: /\[SETUP\] Token\s+: [0-9a-f]{32}/,
        env: {
            DB_ENGINE: '',
            DATABASE_URL: '',
            APP_DATABASE_URL: '',
            SAAS_MASTER_KEY: '',
            DEFAULT_TENANT_SLUG: '',
            SAAS_SETUP: 'force',
            SAAS_SETUP_ENV_FILE: ENV_FILE,
        },
    });
    token = app.logs().match(/\[SETUP\] Token\s+: ([0-9a-f]{32})/)[1];
    http = makeClient(app.port);
});

test.after(async () => {
    if (app) await app.stop();
    if (!SKIP) await dropTestDb().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
});

test('mode setup: semua URL diarahkan ke /setup, token wajib', { skip: SKIP }, async () => {
    const root = await http.request('GET', HOST, '/admin/login', { accept: 'text/html' });
    assert.strictEqual(root.status, 302);
    assert.strictEqual(root.headers.location, '/setup');
    const api = await http.request('POST', HOST, '/api/anything', { json: {} });
    assert.strictEqual(api.status, 503);
    const page = await http.request('GET', HOST, '/setup', { accept: 'text/html' });
    assert.strictEqual(page.status, 200);
    assert.match(page.text, /Token setup/);
    assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);

    const noSession = await http.request('POST', HOST, '/setup/database', { form: dbForm(), accept: 'text/html' });
    assert.strictEqual(noSession.status, 303, 'tanpa sesi token tidak bisa lanjut');
    const bad = await http.request('POST', HOST, '/setup/token', { form: { token: 'salah' }, accept: 'text/html' });
    assert.strictEqual(bad.status, 401);
    const ok = await http.request('POST', HOST, '/setup/token', { form: { token }, accept: 'text/html' });
    assert.strictEqual(ok.status, 303);
    assert.match(String(ok.headers['set-cookie']), /HttpOnly; SameSite=Strict/);
});

test('langkah database: CSRF, password salah, lalu koneksi benar', { skip: SKIP }, async () => {
    const page = await http.request('GET', HOST, '/setup', { accept: 'text/html' });
    assert.match(page.text, /Koneksi PostgreSQL/);
    const csrf = csrfOf(page.text);
    assert.ok(csrf);

    const noCsrf = await http.request('POST', HOST, '/setup/database', { form: dbForm(), accept: 'text/html' });
    assert.strictEqual(noCsrf.status, 403);
    const wrong = await http.request('POST', HOST, '/setup/database', { form: dbForm({ _csrf: csrf, db_password: 'bukan-password-ini' }), accept: 'text/html' });
    assert.strictEqual(wrong.status, 422);
    assert.match(wrong.text, /ditolak/);
    assert.ok(!wrong.text.includes('bukan-password-ini'), 'password tidak dirender ulang');
    const badName = await http.request('POST', HOST, '/setup/database', { form: dbForm({ _csrf: csrf, db_name: 'Bad Name;' }), accept: 'text/html' });
    assert.strictEqual(badName.status, 422);

    const ok = await http.request('POST', HOST, '/setup/database', { form: dbForm({ _csrf: csrf }), accept: 'text/html' });
    assert.strictEqual(ok.status, 303, ok.text.slice(0, 400));
    const platform = await http.request('GET', HOST, '/setup', { accept: 'text/html' });
    assert.match(platform.text, /Data platform/);
    assert.match(platform.text, /akan dibuat/);
    assert.match(platform.text, /Role aplikasi mediatech_app sudah ada/, 'role cluster-wide terdeteksi, tidak di-rotate diam-diam');
});

async function waitJob(timeoutMs = 300000) {
    const end = Date.now() + timeoutMs;
    for (;;) {
        const s = await http.request('GET', HOST, '/setup/status.json');
        if (s.json && s.json.status !== 'running') return s.json;
        if (Date.now() > end) throw new Error('instalasi tidak selesai tepat waktu');
        await new Promise((r) => setTimeout(r, 1000));
    }
}

const platformForm = (csrf, extra = {}) => ({
    _csrf: csrf,
    base_domain: 'localhost',
    sa_name: SA.name,
    sa_email: SA.email,
    sa_password: SA.password,
    sa_password2: SA.password,
    ws_create: '1',
    ws_company: WS.company,
    ws_slug: WS.slug,
    ws_owner: 'Pemilik Uji',
    ws_email: WS.email,
    ws_phone: '081200000001',
    ws_password: WS.password,
    ws_plan: 'enterprise',
    ...extra,
});

test('instal: validasi, gagal di role (password salah) lalu ulang sampai selesai', { skip: SKIP }, async () => {
    let page = await http.request('GET', HOST, '/setup', { accept: 'text/html' });
    let csrf = csrfOf(page.text);

    const invalid = await http.request('POST', HOST, '/setup/install', { form: platformForm(csrf, { sa_password2: 'beda', app_role_password: 'x' }), accept: 'text/html' });
    assert.strictEqual(invalid.status, 422);
    assert.match(invalid.text, /Ulangi password tidak sama/);
    const noRolePw = await http.request('POST', HOST, '/setup/install', { form: platformForm(csrf), accept: 'text/html' });
    assert.strictEqual(noRolePw.status, 422);
    assert.match(noRolePw.text, /isi password-nya/);

    // Gagal: password role salah → database sudah dibuat, berhenti di langkah role, tidak ada yang rusak
    const fail = await http.request('POST', HOST, '/setup/install', { form: platformForm(csrf, { app_role_password: 'password-role-salah' }), accept: 'text/html' });
    assert.strictEqual(fail.status, 303);
    const failed = await waitJob();
    assert.strictEqual(failed.status, 'error');
    assert.match(failed.error, /Password role mediatech_app salah/);
    assert.strictEqual(failed.steps.find((s) => s.key === 'database').status, 'done');
    assert.ok(!fs.existsSync(ENV_FILE), '.env belum ditulis saat instalasi gagal');

    // Ulang dari langkah database (DB sekarang sudah ada → dipakai ulang)
    page = await http.request('GET', HOST, '/setup', { accept: 'text/html' });
    csrf = csrfOf(page.text);
    await http.request('POST', HOST, '/setup/back', { form: { _csrf: csrf }, accept: 'text/html' });
    page = await http.request('GET', HOST, '/setup', { accept: 'text/html' });
    csrf = csrfOf(page.text);
    await http.request('POST', HOST, '/setup/database', { form: dbForm({ _csrf: csrf }), accept: 'text/html' });
    page = await http.request('GET', HOST, '/setup', { accept: 'text/html' });
    assert.match(page.text, /sudah ada/);
    csrf = csrfOf(page.text);

    const go = await http.request('POST', HOST, '/setup/install', { form: platformForm(csrf, { app_role_password: decodeURIComponent(appUrl.password) }), accept: 'text/html' });
    assert.strictEqual(go.status, 303);
    const done = await waitJob();
    assert.strictEqual(done.status, 'done', JSON.stringify(done.steps));
    const by = Object.fromEntries(done.steps.map((s) => [s.key, s.status]));
    assert.deepStrictEqual(by, { database: 'done', role: 'done', migrate: 'done', seed: 'done', superadmin: 'done', workspace: 'done', env: 'done' });

    const env = fs.readFileSync(ENV_FILE, 'utf8');
    assert.match(env, new RegExp(`^DATABASE_URL=postgresql://[^\\n]+/${DB_NAME}$`, 'm'));
    assert.match(env, new RegExp(`^APP_DATABASE_URL=postgresql://mediatech_app:[^\\n]+/${DB_NAME}$`, 'm'));
    assert.match(env, /^SAAS_MASTER_KEY=[0-9a-f]{64}$/m);
    assert.match(env, new RegExp(`^DEFAULT_TENANT_SLUG=${WS.slug}$`, 'm'));
    assert.match(env, /^SAAS_BASE_DOMAIN=localhost$/m);
});

test('selesai: aplikasi penuh jalan di proses yang sama, superadmin & admin ISP bisa login', { skip: SKIP }, async () => {
    const page = await http.request('GET', HOST, '/setup', { accept: 'text/html' });
    assert.match(page.text, /Instalasi selesai/);
    const fin = await http.request('POST', HOST, '/setup/finish', { form: { _csrf: csrfOf(page.text) }, accept: 'text/html' });
    assert.strictEqual(fin.status, 200);
    assert.match(fin.text, /Menjalankan aplikasi/);

    const end = Date.now() + 180000;
    while (!/Server berhasil berjalan pada port/.test(app.logs())) {
        if (Date.now() > end) throw new Error(`aplikasi penuh tidak jalan:\n${app.logs().slice(-2000)}`);
        await new Promise((r) => setTimeout(r, 500));
    }
    const again = await http.request('GET', HOST, '/setup', { accept: 'text/html' });
    assert.notStrictEqual(again.status, 200, 'wizard tidak bisa diakses lagi');

    const sa = await http.request('POST', HOST, '/superadmin/login', { form: { email: SA.email, password: SA.password }, accept: 'text/html' });
    assert.strictEqual(sa.status, 303, sa.text.slice(0, 300));
    const panel = await http.request('GET', HOST, '/superadmin/tenants', { accept: 'text/html' });
    assert.strictEqual(panel.status, 200);
    assert.ok(panel.text.includes(WS.company));

    const isp = await http.request('POST', HOST, '/login', { form: { identifier: WS.email, password: WS.password }, accept: 'text/html' });
    assert.strictEqual(isp.status, 303, isp.text.slice(0, 300));
    assert.strictEqual(new URL(isp.headers.location).hostname, `${WS.slug}.localhost`);
});

test('isi database & log: migrasi lengkap, audit, tanpa secret di log', { skip: SKIP }, async () => {
    const c = adminClient(DB_NAME);
    await c.connect();
    try {
        const files = fs.readdirSync(path.join(__dirname, '..', '..', 'migrations', 'postgres')).filter((f) => /^\d{3}_.+\.sql$/.test(f));
        assert.strictEqual((await c.query('SELECT count(*)::int AS n FROM public.schema_migrations')).rows[0].n, files.length);
        assert.ok((await c.query('SELECT count(*)::int AS n FROM public.saas_plans')).rows[0].n >= 3);
        const t = await c.query('SELECT slug, status FROM public.tenants');
        assert.deepStrictEqual(t.rows, [{ slug: WS.slug, status: 'active' }]);
        const a = await c.query("SELECT detail FROM public.saas_audit_logs WHERE action = 'platform.setup_completed'");
        assert.strictEqual(a.rowCount, 1);
        assert.strictEqual(a.rows[0].detail.workspace, WS.slug);
    } finally {
        await c.end();
    }
    const logs = app.logs();
    for (const s of secrets()) assert.ok(!logs.includes(s), 'secret tidak boleh muncul di log');
    assert.ok(!logs.includes(fs.readFileSync(ENV_FILE, 'utf8').match(/^SAAS_MASTER_KEY=(.+)$/m)[1]), 'master key tidak di log');
    assert.deepStrictEqual(app.pgErrors(), []);
});
