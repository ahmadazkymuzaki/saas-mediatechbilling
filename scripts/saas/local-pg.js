#!/usr/bin/env node
'use strict';

/**
 * Uji lokal mode SaaS penuh di PostgreSQL (tanpa SQLite) — aman terhadap perangkat & pelanggan produksi.
 *
 * Menjalankan app.js ASLI lewat scripts/saas/safe-boot.js terhadap DB smoke (default `<db>_smoke`, buat dulu dengan
 * `npm run saas:smoke-db`): alamat perangkat di DB itu sudah diganti alamat dokumentasi, worker/WA/Telegram/FCM/email
 * mati, dan setiap koneksi keluar non-loopback diblokir. `.env` TIDAK diubah: nilai di bawah hanya untuk proses ini.
 *
 * Pemakaian:
 *   npm run saas:local                                  → server di http://localhost:3003 (platform)
 *   node scripts/saas/local-pg.js --port 3010 --db billing_saas_smoke   (PowerShell: pakai node langsung, "--" bisa tertelan)
 *   npm run saas:local -- superadmin --email ops@contoh.id [--name "Tim Ops"]   → akun /superadmin di DB smoke
 *   npm run saas:local -- isp-password --tenant mediatech --username admin       → set password admin ISP di DB smoke
 *
 * Host lokal (Chrome/Edge/Firefox me-resolve *.localhost ke 127.0.0.1 tanpa edit file hosts):
 *   http://localhost:<port>                      landing, /pricing, /register, /login (terpadu), /superadmin
 *   http://<slug>.localhost:<port>/admin/login   workspace ISP (mis. mediatech.localhost)
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const ROOT = path.resolve(__dirname, '..', '..');
process.chdir(ROOT);
require('dotenv').config({ quiet: true });

const argv = process.argv.slice(2);
const command = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'start';
function arg(name, def) {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
}

if (!process.env.DATABASE_URL || !process.env.APP_DATABASE_URL) {
    console.error('DATABASE_URL dan APP_DATABASE_URL wajib ada di .env (lihat .env.example).');
    process.exit(2);
}
const SOURCE_DB = new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '');
const DB = arg('db', SOURCE_DB.endsWith('_smoke') ? SOURCE_DB : `${SOURCE_DB}_smoke`);
if (!/_smoke$/.test(DB)) {
    // DB non-smoke (mis. billing_saas) berisi alamat perangkat produksi asli → tidak dipakai untuk uji interaktif.
    console.error(`DB harus berakhiran _smoke (diberikan: ${DB}). Buat dengan: npm run saas:smoke-db`);
    process.exit(2);
}
const PORT = Number(arg('port', '3003'));

function withDb(url, db) {
    const u = new URL(url);
    u.pathname = `/${db}`;
    return u.toString();
}

const STORAGE = path.join(os.tmpdir(), `mt-local-${DB}`);
fs.mkdirSync(STORAGE, { recursive: true });

const ENV = {
    ...process.env,
    DB_ENGINE: 'postgres',
    DATABASE_URL: withDb(process.env.DATABASE_URL, DB),
    APP_DATABASE_URL: withDb(process.env.APP_DATABASE_URL, DB),
    SAAS_BASE_DOMAIN: 'localhost',
    SAAS_PUBLIC_PORT: String(PORT),
    SAAS_FORCE_HTTPS: 'false',
    PG_FALLBACK_TENANT_SLUG: '',
    NODE_ENV: 'development',
    SAAS_SAFE_BOOT_PORT: String(PORT),
    SAFE_BOOT_REPORT: path.join(STORAGE, 'blocked.json'),
    TENANT_STORAGE_ROOT: path.join(STORAGE, 'storage'),
    PG_LOG_QUERY_ERRORS: 'true',
};

function portFree(port) {
    return new Promise((resolve) => {
        const s = require('net').createServer();
        s.once('error', () => resolve(false));
        s.listen(port, () => s.close(() => resolve(true)));
    });
}

async function dbExists() {
    const { Client } = require('pg');
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
        const r = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB]);
        return r.rowCount > 0;
    } finally {
        await c.end();
    }
}

/**
 * Tiket gangguan disimpan per tenant di mode SaaS. Agar tenant default (data impor) tidak tampil kosong saat uji lokal,
 * salin logs/trouble_reports.json ke folder tenant di storage LOKAL sementara — sekali, hanya bila belum ada.
 * File sumber hanya dibaca. (Produksi: npm run db:copy-uploads saat cutover.)
 */
async function seedDefaultTenantFiles() {
    const slug = process.env.DEFAULT_TENANT_SLUG || 'mediatech';
    const src = path.join(ROOT, 'logs', 'trouble_reports.json');
    if (!fs.existsSync(src)) return;
    const { Client } = require('pg');
    const c = new Client({ connectionString: ENV.DATABASE_URL });
    await c.connect();
    let id;
    try {
        const r = await c.query('SELECT id FROM public.tenants WHERE slug = $1', [slug]);
        id = r.rows[0] && String(r.rows[0].id);
    } finally {
        await c.end();
    }
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
    const dest = path.join(ENV.TENANT_STORAGE_ROOT, id.toLowerCase(), 'logs', 'trouble_reports.json');
    if (fs.existsSync(dest)) return;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
    console.log(`Tiket gangguan lama disalin ke storage lokal tenant ${slug} (sekali).`);
}

function askHidden(prompt) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        rl.stdoutMuted = false;
        rl._writeToOutput = function (s) {
            if (rl.stdoutMuted && s !== '\r\n' && s !== '\n') return;
            rl.output.write(s);
        };
        rl.question(prompt, (answer) => {
            rl.close();
            process.stdout.write('\n');
            resolve(answer);
        });
        rl.stdoutMuted = true;
    });
}

function run(script, args) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [script, ...args], { cwd: ROOT, env: ENV, stdio: 'inherit' });
        child.on('exit', (code) => resolve(code || 0));
    });
}

async function setIspPassword() {
    const slug = arg('tenant', 'mediatech');
    const username = arg('username', 'admin');
    let password = process.env.LOCAL_ADMIN_PASSWORD;
    if (!password) {
        password = await askHidden(`Password baru untuk ${username}@${slug} (min 8 karakter): `);
        const again = await askHidden('Ulangi password: ');
        if (password !== again) throw new Error('Password tidak sama.');
    }
    if (String(password).length < 8) throw new Error('Password minimal 8 karakter.');
    const bcrypt = require('bcrypt');
    const hash = await bcrypt.hash(String(password), 10);
    const { Client } = require('pg');
    const c = new Client({ connectionString: ENV.DATABASE_URL });
    await c.connect();
    try {
        const t = await c.query('SELECT id, name FROM public.tenants WHERE slug = $1', [slug]);
        if (!t.rowCount) throw new Error(`Tenant "${slug}" tidak ada di ${DB}.`);
        const r = await c.query(
            'UPDATE public.admins SET password = $1, is_active = 1 WHERE tenant_id = $2 AND username = $3 RETURNING id',
            [hash, t.rows[0].id, username]
        );
        if (!r.rowCount) {
            const list = await c.query('SELECT username FROM public.admins WHERE tenant_id = $1 ORDER BY id LIMIT 10', [t.rows[0].id]);
            throw new Error(`Admin "${username}" tidak ada di tenant ${slug}. Username yang ada: ${list.rows.map((x) => x.username).join(', ') || '-'}`);
        }
        console.log(`Password admin "${username}" untuk tenant ${slug} (${t.rows[0].name}) di ${DB} sudah diganti.`);
        console.log(`Login: http://${slug}.localhost:${PORT}/admin/login`);
    } finally {
        await c.end();
    }
}

async function main() {
    if (!(await dbExists())) {
        console.error(`Database ${DB} belum ada. Buat dulu: npm run saas:smoke-db`);
        process.exit(2);
    }
    if (command === 'superadmin') {
        process.exit(await run('scripts/saas/create-superadmin.js', argv.slice(1)));
    }
    if (command === 'isp-password') {
        await setIspPassword();
        return;
    }
    if (command !== 'start') {
        console.error(`Perintah tidak dikenal: ${command} (start | superadmin | isp-password)`);
        process.exit(2);
    }

    if (!(await portFree(PORT))) {
        console.error(`Port ${PORT} sedang dipakai (kemungkinan server saas:local lain masih jalan).`);
        console.error('  Hentikan yang lama dengan Ctrl+C di jendelanya, atau cari prosesnya:');
        console.error(`    netstat -ano | findstr :${PORT}      lalu   taskkill /PID <pid> /F`);
        console.error(`  Atau pakai port lain: node scripts/saas/local-pg.js --port ${PORT + 1}`);
        process.exit(2);
    }
    await seedDefaultTenantFiles().catch((e) => console.warn(`Lewati salin tiket gangguan: ${e.message}`));
    console.log('');
    console.log(`MediaTech Billing — SaaS lokal (PostgreSQL ${DB}, safe-boot)`);
    console.log(`  Platform / landing : http://localhost:${PORT}`);
    console.log(`  Daftar ISP baru    : http://localhost:${PORT}/register`);
    console.log(`  Login terpadu      : http://localhost:${PORT}/login`);
    console.log(`  Superadmin         : http://localhost:${PORT}/superadmin`);
    console.log(`  ISP mediatech      : http://mediatech.localhost:${PORT}/admin/login`);
    console.log('  Worker, WhatsApp, Telegram, FCM, email: MATI · koneksi ke perangkat/internet: DIBLOKIR');
    console.log('  Berhenti: Ctrl+C');
    console.log('');
    const child = spawn(process.execPath, ['scripts/saas/safe-boot.js'], { cwd: ROOT, env: ENV, stdio: 'inherit' });
    const stop = () => child.kill('SIGINT');
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    child.on('exit', (code) => process.exit(code || 0));
}

main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
});
