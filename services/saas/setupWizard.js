'use strict';

/**
 * Logika wizard instalasi pertama (mode setup, lihat services/saas/setupMode.js & setupServer.js).
 *
 * Prinsip:
 *  - Tidak pernah menghapus apa pun: database/role yang sudah ada dipakai ulang, migrasi hanya yang tertunda
 *    (scripts/pg/migrate.js — runner yang sama dengan `npm run db:migrate` & docker-compose), seed paket idempoten.
 *  - Password role aplikasi `mediatech_app` yang SUDAH ADA tidak diganti diam-diam (role berlaku se-cluster dan
 *    bisa dipakai instalasi lain): wajib memasukkan password lamanya, atau mencentang rotasi secara sadar.
 *  - Database yang sudah berisi data wajib memakai SAAS_MASTER_KEY lama (secret tenant terenkripsi dengannya).
 *  - Secret tidak pernah dicetak ke log; .env lama dicadangkan (.env.bak-setup-<waktu>) sebelum ditulis ulang.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '..', '..');
const APP_ROLE = 'mediatech_app';
const MIN_PG_VERSION = 130000;

class SetupError extends Error {
    constructor(message, fieldErrors = {}) {
        super(message);
        this.fieldErrors = fieldErrors;
    }
}

function envFilePath() {
    return path.resolve(ROOT, process.env.SAAS_SETUP_ENV_FILE || '.env');
}

// ---------------------------------------------------------------------------------------------------------------
// Validasi input
// ---------------------------------------------------------------------------------------------------------------

const IDENT_RE = /^[a-z_][a-z0-9_]{0,62}$/;
const HOST_RE = /^[A-Za-z0-9.\-:[\]]{1,253}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DOMAIN_RE = /^(localhost|[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+)$/;

function passwordProblem(pw) {
    const s = String(pw || '');
    if (s.length < 8 || !/[A-Za-z]/.test(s) || !/\d/.test(s)) return 'Password minimal 8 karakter dan memuat huruf serta angka';
    if (s.length > 128) return 'Password maksimal 128 karakter';
    return null;
}

/** @returns {{ host, port, user, password, database, ssl }} */
function parseDbInput(body = {}) {
    const fe = {};
    const host = String(body.db_host || '').trim();
    const port = Number.parseInt(String(body.db_port || '5432'), 10);
    const user = String(body.db_user || '').trim();
    const password = String(body.db_password || '');
    const database = String(body.db_name || '').trim();
    const ssl = body.db_ssl === 'require' ? 'require' : 'disable';
    if (!HOST_RE.test(host)) fe.db_host = 'Host tidak valid';
    if (!Number.isInteger(port) || port < 1 || port > 65535) fe.db_port = 'Port 1–65535';
    if (!user || user.length > 63 || /[\s'"]/.test(user)) fe.db_user = 'Username PostgreSQL tidak valid';
    if (!password) fe.db_password = 'Password wajib diisi';
    if (!IDENT_RE.test(database)) fe.db_name = 'Nama database: huruf kecil, angka, garis bawah (maks 63)';
    if (Object.keys(fe).length) throw new SetupError('Periksa kembali data koneksi database', fe);
    return { host, port, user, password, database, ssl };
}

function buildUrl(db, { user = db.user, password = db.password, database = db.database } = {}) {
    const u = new URL('postgresql://localhost');
    u.hostname = db.host.replace(/^\[|\]$/g, '').includes(':') ? `[${db.host.replace(/^\[|\]$/g, '')}]` : db.host;
    u.port = String(db.port);
    u.username = user; // URL API meng-encode karakter khusus (#, @, spasi, …)
    u.password = password;
    u.pathname = `/${database}`;
    if (db.ssl === 'require') u.searchParams.set('sslmode', 'require');
    return u.toString();
}

function clientFor(db, opts) {
    return new Client({
        connectionString: buildUrl(db, opts),
        connectionTimeoutMillis: 8000,
        ssl: db.ssl === 'require' ? { rejectUnauthorized: false } : undefined,
        application_name: 'mediatech-setup',
    });
}

const TRANSIENT = new Set(['ECONNRESET', 'ETIMEDOUT', 'EPIPE', '57P03']); // 57P03: server sedang start

async function withClient(db, opts, fn) {
    let c;
    for (let attempt = 1; ; attempt++) {
        c = clientFor(db, opts);
        try {
            await c.connect();
            break;
        } catch (err) {
            await c.end().catch(() => {});
            if (attempt >= 3 || !TRANSIENT.has(err.code)) throw err;
            await new Promise((r) => setTimeout(r, 500 * attempt));
        }
    }
    try {
        return await fn(c);
    } finally {
        await c.end().catch(() => {});
    }
}

function friendlyPgError(err) {
    const code = err && err.code;
    if (code === '28P01' || code === '28000') return 'Login PostgreSQL ditolak (username/password salah).';
    if (code === 'ECONNREFUSED') return 'Tidak bisa terhubung: PostgreSQL tidak berjalan di host/port tersebut.';
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Host PostgreSQL tidak ditemukan.';
    if (code === '3D000') return 'Database tidak ditemukan.';
    if (/timeout/i.test(String(err && err.message))) return 'Koneksi ke PostgreSQL timeout.';
    if (/SSL/i.test(String(err && err.message))) return `Masalah SSL: ${err.message}`;
    return `Gagal terhubung ke PostgreSQL: ${err && err.message ? err.message : err}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Langkah 1: periksa server & database
// ---------------------------------------------------------------------------------------------------------------

/**
 * Mengecek koneksi superuser/owner, versi, hak, keberadaan database & role aplikasi. Tidak mengubah apa pun.
 */
async function inspectDatabase(db) {
    let server;
    try {
        server = await withClient(db, { database: 'postgres' }, async (c) => {
            const r = await c.query(
                `SELECT current_setting('server_version_num')::int AS num, current_setting('server_version') AS ver,
                        r.rolsuper, r.rolcreatedb, r.rolcreaterole
                   FROM pg_roles r WHERE r.rolname = current_user`
            );
            const dbExists = (await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [db.database])).rowCount > 0;
            const roleExists = (await c.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [APP_ROLE])).rowCount > 0;
            return { ...r.rows[0], dbExists, roleExists };
        });
    } catch (err) {
        throw new SetupError(friendlyPgError(err));
    }
    if (server.num < MIN_PG_VERSION) throw new SetupError(`PostgreSQL ${server.ver} terlalu lama — minimal versi 13.`);
    if (!server.rolsuper && !server.rolcreaterole) throw new SetupError(`User "${db.user}" tidak punya hak membuat role. Pakai user superuser (mis. postgres).`);
    if (!server.dbExists && !server.rolsuper && !server.rolcreatedb) throw new SetupError(`Database "${db.database}" belum ada dan user "${db.user}" tidak punya hak CREATEDB.`);

    const info = {
        version: server.ver,
        superuser: Boolean(server.rolsuper),
        dbExists: server.dbExists,
        roleExists: server.roleExists,
        appliedMigrations: 0,
        tenantCount: 0,
        superadminCount: 0,
        hasData: false,
    };
    if (server.dbExists) {
        try {
            await withClient(db, {}, async (c) => {
                const t = await c.query(
                    `SELECT to_regclass('public.schema_migrations') IS NOT NULL AS mig,
                            to_regclass('public.tenants') IS NOT NULL AS ten,
                            to_regclass('public.saas_superadmins') IS NOT NULL AS sa,
                            (SELECT count(*)::int FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')) AS tables`
                );
                const row = t.rows[0];
                if (row.mig) info.appliedMigrations = (await c.query('SELECT count(*)::int AS n FROM public.schema_migrations')).rows[0].n;
                // Koneksi owner/superuser: hitung lintas tenant (RLS tidak berlaku untuk owner tabel)
                await c.query("SET app.bypass_rls = 'on'").catch(() => {});
                if (row.ten) info.tenantCount = (await c.query('SELECT count(*)::int AS n FROM public.tenants')).rows[0].n;
                if (row.sa) info.superadminCount = (await c.query('SELECT count(*)::int AS n FROM public.saas_superadmins')).rows[0].n;
                info.tableCount = row.tables;
                info.hasData = info.tenantCount > 0 || info.superadminCount > 0 || (row.tables > 0 && !row.mig);
                info.foreignSchema = row.tables > 0 && !row.mig;
            });
        } catch (err) {
            throw new SetupError(friendlyPgError(err));
        }
    }
    return info;
}

// ---------------------------------------------------------------------------------------------------------------
// Langkah 2: data platform
// ---------------------------------------------------------------------------------------------------------------

function parsePlatformInput(body = {}, dbInfo = {}) {
    const fe = {};
    const out = {
        baseDomain: String(body.base_domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[:/].*$/, ''),
        masterKey: String(body.master_key || '').trim(),
        appRolePassword: String(body.app_role_password || ''),
        rotateAppRole: body.rotate_app_role === '1',
        sa: {
            email: String(body.sa_email || '').trim().toLowerCase(),
            name: String(body.sa_name || '').trim(),
            password: String(body.sa_password || ''),
        },
        workspace: null,
    };
    if (!DOMAIN_RE.test(out.baseDomain)) fe.base_domain = 'Domain dasar tidak valid (contoh: billing.domainanda.com atau localhost)';
    if (out.masterKey) {
        const buf = /^[0-9a-f]{64,}$/i.test(out.masterKey) ? Buffer.from(out.masterKey, 'hex') : Buffer.from(out.masterKey, 'utf8');
        if (buf.length < 32) fe.master_key = 'SAAS_MASTER_KEY minimal 32 byte (64 karakter hex)';
    } else if (dbInfo.hasData && !String(process.env.SAAS_MASTER_KEY || '').trim()) {
        fe.master_key = 'Database sudah berisi data: isi SAAS_MASTER_KEY lama, kalau tidak secret tenant tidak bisa dibaca';
    }
    if (dbInfo.roleExists && !out.rotateAppRole && !out.appRolePassword) {
        fe.app_role_password = `Role ${APP_ROLE} sudah ada: isi password-nya, atau centang ganti password`;
    }
    if (!EMAIL_RE.test(out.sa.email) || out.sa.email.length > 254) fe.sa_email = 'Email tidak valid';
    if (out.sa.name.length < 2 || out.sa.name.length > 120) fe.sa_name = 'Nama 2–120 karakter';
    const p = passwordProblem(out.sa.password);
    if (p) fe.sa_password = p;
    else if (out.sa.password !== String(body.sa_password2 || '')) fe.sa_password2 = 'Ulangi password tidak sama';

    if (body.ws_create === '1') {
        out.workspace = {
            companyName: String(body.ws_company || '').trim(),
            slug: String(body.ws_slug || '').trim().toLowerCase(),
            ownerName: String(body.ws_owner || '').trim(),
            email: String(body.ws_email || '').trim().toLowerCase(),
            phone: String(body.ws_phone || '').trim(),
            password: String(body.ws_password || ''),
            planCode: ['starter', 'pro', 'enterprise'].includes(body.ws_plan) ? body.ws_plan : 'enterprise',
        };
        if (out.workspace.companyName.length < 2) fe.ws_company = 'Nama ISP 2–120 karakter';
        if (!/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/.test(out.workspace.slug)) fe.ws_slug = 'Slug 3–40 karakter: huruf kecil, angka, tanda minus';
        if (out.workspace.ownerName.length < 2) fe.ws_owner = 'Nama pemilik 2–120 karakter';
        if (!EMAIL_RE.test(out.workspace.email)) fe.ws_email = 'Email tidak valid';
        if (!/^\+?\d[\d\s-]{7,18}$/.test(out.workspace.phone)) fe.ws_phone = 'Nomor WhatsApp tidak valid';
        const wp = passwordProblem(out.workspace.password);
        if (wp) fe.ws_password = wp;
    }
    if (Object.keys(fe).length) throw new SetupError('Periksa kembali isian', fe);
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Langkah 3: instalasi (job berurutan, bisa diulang dengan aman)
// ---------------------------------------------------------------------------------------------------------------

const STEP_DEFS = [
    ['database', 'Buat / pakai database'],
    ['role', `Role aplikasi ${APP_ROLE} (tanpa SUPERUSER/BYPASSRLS)`],
    ['migrate', 'Migrasi skema PostgreSQL'],
    ['seed', 'Paket langganan default'],
    ['superadmin', 'Akun superadmin pertama'],
    ['workspace', 'Workspace ISP pertama'],
    ['env', 'Tulis konfigurasi .env'],
];

function newJob() {
    return {
        status: 'running',
        startedAt: new Date(),
        error: null,
        steps: STEP_DEFS.map(([key, label]) => ({ key, label, status: 'pending', note: '' })),
        result: {},
    };
}

function runNode(script, env, onLine) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [path.join(ROOT, script)], {
            cwd: ROOT,
            env: { ...process.env, ...env },
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
        });
        let tail = '';
        const take = (d) => {
            const s = String(d);
            tail = (tail + s).slice(-4000);
            s.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('[dotenv')).forEach(onLine);
        };
        child.stdout.on('data', take);
        child.stderr.on('data', take);
        const timer = setTimeout(() => child.kill(), 20 * 60 * 1000);
        child.on('error', (e) => {
            clearTimeout(timer);
            reject(e);
        });
        child.on('exit', (code) => {
            clearTimeout(timer);
            if (code === 0) resolve();
            else reject(new Error(tail.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('[dotenv')).slice(-3).join(' — ') || `exit ${code}`));
        });
    });
}

/** Ganti/menambah KEY=VALUE di isi .env tanpa menyentuh baris lain. */
function upsertEnv(content, kv) {
    let out = content;
    const appended = [];
    for (const [k, v] of Object.entries(kv)) {
        const line = `${k}=${v}`;
        const re = new RegExp(`^${k}=.*$`, 'm');
        if (re.test(out)) out = out.replace(re, () => line);
        else appended.push(line);
    }
    if (appended.length) {
        out = `${out.replace(/\s*$/, '')}${out.trim() ? '\n\n' : ''}# --- Ditulis wizard /setup (${new Date().toISOString()}) ---\n${appended.join('\n')}\n`;
    }
    return out;
}

function writeEnvFile(kv) {
    const file = envFilePath();
    const existed = fs.existsSync(file);
    const before = existed ? fs.readFileSync(file, 'utf8') : '';
    let backup = null;
    if (existed) {
        backup = `${file}.bak-setup-${new Date().toISOString().replace(/[:.]/g, '-')}`;
        fs.copyFileSync(file, backup);
    }
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, upsertEnv(before, kv), { mode: 0o600 });
    fs.renameSync(tmp, file);
    return { file, backup };
}

/**
 * @param {{ db, dbInfo, platform }} input
 * @param {object} job  objek dari newJob() — diperbarui di tempat (dibaca halaman progres)
 */
async function runInstall({ db, dbInfo, platform }, job) {
    const step = (key) => job.steps.find((s) => s.key === key);
    const run = async (key, fn) => {
        const s = step(key);
        s.status = 'running';
        try {
            const note = await fn(s);
            s.status = s.status === 'skipped' ? 'skipped' : 'done';
            if (note) s.note = note;
        } catch (err) {
            s.status = 'error';
            s.note = err.message;
            throw err;
        }
    };

    try {
        // 1. Database
        await run('database', async () => {
            const exists = await withClient(db, { database: 'postgres' }, async (c) => {
                if ((await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [db.database])).rowCount) return true;
                await c.query(`CREATE DATABASE "${db.database}" ENCODING 'UTF8' TEMPLATE template0`);
                return false;
            });
            return exists ? `Database "${db.database}" sudah ada — dipakai (tidak dihapus/diubah).` : `Database "${db.database}" dibuat.`;
        });

        // 2. Role aplikasi
        let appPassword = null;
        await run('role', async () => {
            const note = await withClient(db, { database: 'postgres' }, async (c) => {
                const exists = (await c.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [APP_ROLE])).rowCount > 0;
                if (!exists) {
                    appPassword = crypto.randomBytes(24).toString('hex');
                    await c.query(`CREATE ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${appPassword}'`);
                    return `Role ${APP_ROLE} dibuat dengan password acak.`;
                }
                if (platform.rotateAppRole) {
                    appPassword = crypto.randomBytes(24).toString('hex');
                    await c.query(`ALTER ROLE ${APP_ROLE} WITH LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${appPassword}'`);
                    return `Role ${APP_ROLE} sudah ada — password diganti (instalasi lain yang memakai role ini perlu .env baru).`;
                }
                appPassword = platform.appRolePassword;
                return `Role ${APP_ROLE} sudah ada — password lama dipakai.`;
            });
            // Verifikasi login role aplikasi + pastikan tidak bisa melewati RLS
            const r = await withClient(db, { user: APP_ROLE, password: appPassword }, (c) =>
                c.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user')
            ).catch((err) => {
                throw new Error(err.code === '28P01' ? `Password role ${APP_ROLE} salah.` : friendlyPgError(err));
            });
            if (r.rows[0].rolsuper || r.rows[0].rolbypassrls) throw new Error(`Role ${APP_ROLE} adalah SUPERUSER/BYPASSRLS — RLS tidak akan berlaku. Perbaiki role tersebut dulu.`);
            return note;
        });

        const ownerUrl = buildUrl(db);
        const appUrl = buildUrl(db, { user: APP_ROLE, password: appPassword });
        const masterKey = platform.masterKey || String(process.env.SAAS_MASTER_KEY || '').trim() || crypto.randomBytes(32).toString('hex');
        const childEnv = { DATABASE_URL: ownerUrl, APP_DATABASE_URL: appUrl, DB_ENGINE: 'postgres', SAAS_MASTER_KEY: masterKey };

        // 3. Migrasi (runner yang sama dengan npm run db:migrate; 009 meng-grant role aplikasi)
        await run('migrate', async (s) => {
            let applied = 0;
            await runNode('scripts/pg/migrate.js', childEnv, (line) => {
                if (/^→ /.test(line) || /ok \(\d+ ms\)/.test(line)) applied += /ok \(/.test(line) ? 1 : 0;
                s.note = line.slice(0, 200);
            });
            return applied ? `${applied} migrasi diterapkan.` : 'Skema sudah terbaru.';
        });

        // 4. Seed paket default (idempoten: paket yang sudah ada tidak ditimpa)
        await run('seed', async (s) => {
            await runNode('scripts/pg/seed-saas.js', childEnv, (line) => (s.note = line.slice(0, 200)));
            return s.note || 'Paket default tersedia.';
        });

        // Mulai di sini modul aplikasi dimuat di proses ini → env harus sudah final.
        Object.assign(process.env, {
            DATABASE_URL: ownerUrl,
            APP_DATABASE_URL: appUrl,
            SAAS_MASTER_KEY: masterKey,
            SAAS_BASE_DOMAIN: platform.baseDomain,
        });
        if (platform.workspace) process.env.DEFAULT_TENANT_SLUG = platform.workspace.slug;
        require('../../config/dbEngineDefault').applyDefaultDbEngine(process.env);

        // 5. Superadmin
        await run('superadmin', async (s) => {
            const id = await require('./platformAuthService').createSuperadmin(platform.sa);
            if (!id) {
                s.status = 'skipped';
                return `Superadmin ${platform.sa.email} sudah ada — tidak diubah.`;
            }
            job.result.superadminId = id;
            return `Superadmin ${platform.sa.email} dibuat.`;
        });

        // 6. Workspace pertama (opsional)
        await run('workspace', async (s) => {
            if (!platform.workspace) {
                s.status = 'skipped';
                return 'Dilewati — workspace bisa dibuat nanti dari /superadmin.';
            }
            const pg = require('../pgPool');
            const { runAsPlatform } = require('../tenantContext');
            const exists = await runAsPlatform(() => pg.query('SELECT id FROM public.tenants WHERE slug = $1', [platform.workspace.slug]));
            if (exists.rows[0]) {
                s.status = 'skipped';
                return `Workspace "${platform.workspace.slug}" sudah ada — tidak diubah.`;
            }
            const out = await require('../tenantProvisioningService').provisionTenant(platform.workspace, {
                source: 'superadmin',
                actorId: job.result.superadminId || null,
                status: 'active',
                allowPrivatePlan: true,
            });
            job.result.tenantSlug = out.tenant.slug;
            return `Workspace ${out.tenant.name} (${out.tenant.slug}) dibuat & dijadikan tenant default.`;
        });

        // 7. .env — terakhir, agar restart sebelum langkah di atas selesai tetap kembali ke wizard
        await run('env', async () => {
            const kv = {
                DATABASE_URL: ownerUrl,
                APP_DATABASE_URL: appUrl,
                SAAS_MASTER_KEY: masterKey,
                SAAS_BASE_DOMAIN: platform.baseDomain,
            };
            if (platform.workspace) kv.DEFAULT_TENANT_SLUG = platform.workspace.slug;
            const w = writeEnvFile(kv);
            return w.backup ? `.env ditulis (cadangan lama: ${path.basename(w.backup)}).` : '.env dibuat.';
        });

        await require('./platformAuthService').auditPlatform({
            actorType: 'system',
            action: 'platform.setup_completed',
            target: db.database,
            detail: { superadmin: platform.sa.email, workspace: platform.workspace ? platform.workspace.slug : null, base_domain: platform.baseDomain, existing_db: dbInfo.dbExists },
        });
        job.status = 'done';
        job.finishedAt = new Date();
    } catch (err) {
        job.status = 'error';
        job.error = err.message;
        job.finishedAt = new Date();
    }
    return job;
}

module.exports = {
    SetupError,
    APP_ROLE,
    STEP_DEFS,
    envFilePath,
    parseDbInput,
    parsePlatformInput,
    inspectDatabase,
    buildUrl,
    newJob,
    runInstall,
    upsertEnv,
    passwordProblem,
};
