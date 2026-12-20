'use strict';

/**
 * Backup database PostgreSQL platform (pg_dump format custom) — khusus superadmin.
 *  - Kredensial owner diambil dari DATABASE_URL dan diteruskan lewat environment PG* (tidak muncul di argumen proses).
 *  - File di storage/platform-backups (di luar folder publik), dicatat di public.saas_db_backups.
 *  - Retensi: simpan N backup sukses terbaru; yang lebih lama dihapus dari disk (baris ditandai 'deleted').
 *  - Jadwal harian (jam WIB) dari Pengaturan Platform → backup_policy; tidak berjalan di safe-boot/test.
 *  - RESTORE sengaja tidak tersedia dari web (menimpa seluruh data semua ISP); panel menampilkan perintah pg_restore manual.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const logger = require('../../config/logger');
const { runAsPlatform } = require('../tenantContext');

const ROOT = path.resolve(__dirname, '..', '..');
const BACKUP_DIR = path.resolve(process.env.SAAS_BACKUP_DIR || path.join(ROOT, 'storage', 'platform-backups'));
const FILE_RE = /^billing-[a-z0-9_]+-\d{8}-\d{6}\.dump$/;
let running = null;
let timer = null;

function pg() {
    return require('../pgPool');
}

function httpError(message, status = 422) {
    return Object.assign(new Error(message), { status });
}

function pgDumpBinary() {
    if (process.env.PG_DUMP_PATH) return process.env.PG_DUMP_PATH;
    if (process.platform === 'win32') {
        const base = 'C:/Program Files/PostgreSQL';
        try {
            const versions = fs.readdirSync(base).filter((v) => /^\d+$/.test(v)).sort((a, b) => Number(b) - Number(a));
            for (const v of versions) {
                const p = path.join(base, v, 'bin', 'pg_dump.exe');
                if (fs.existsSync(p)) return p;
            }
        } catch (_) { /* tidak terpasang di lokasi standar */ }
    }
    return 'pg_dump';
}

function connEnv() {
    const raw = process.env.DATABASE_URL;
    if (!raw) throw httpError('DATABASE_URL belum di-set', 500);
    const u = new URL(raw);
    return {
        PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username),
        PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.replace(/^\//, '')),
        PGSSLMODE: u.searchParams.get('sslmode') || process.env.PGSSLMODE || 'prefer',
    };
}

function stamp(d = new Date()) {
    const w = new Date(d.getTime() + 7 * 3600000); // WIB
    const p = (n) => String(n).padStart(2, '0');
    return `${w.getUTCFullYear()}${p(w.getUTCMonth() + 1)}${p(w.getUTCDate())}-${p(w.getUTCHours())}${p(w.getUTCMinutes())}${p(w.getUTCSeconds())}`;
}

async function list() {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT b.*, s.name AS created_by_name FROM public.saas_db_backups b
               LEFT JOIN public.saas_superadmins s ON s.id = b.created_by ORDER BY b.started_at DESC LIMIT 60`
        )
    );
    return r.rows.map((b) => ({ ...b, exists: b.status === 'done' && FILE_RE.test(b.file_name) && fs.existsSync(path.join(BACKUP_DIR, b.file_name)) }));
}

async function get(id) {
    const r = await runAsPlatform(() => pg().query('SELECT * FROM public.saas_db_backups WHERE id = $1', [id]));
    return r.rows[0] || null;
}

/** Path absolut file backup yang aman diunduh (nama tervalidasi, di dalam BACKUP_DIR). */
function filePath(row) {
    if (!row || row.status !== 'done' || !FILE_RE.test(row.file_name)) return null;
    const p = path.join(BACKUP_DIR, row.file_name);
    if (path.dirname(p) !== BACKUP_DIR || !fs.existsSync(p)) return null;
    return p;
}

function runPgDump(target) {
    return new Promise((resolve, reject) => {
        const env = { ...process.env, ...connEnv() };
        const child = spawn(pgDumpBinary(), ['--format=custom', '--compress=6', '--no-owner', '--no-privileges', `--file=${target}`], {
            env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
        });
        let err = '';
        child.stderr.on('data', (d) => { err = (err + d.toString()).slice(-2000); });
        const kill = setTimeout(() => child.kill('SIGTERM'), 30 * 60 * 1000);
        child.on('error', (e) => { clearTimeout(kill); reject(new Error(e.code === 'ENOENT' ? 'pg_dump tidak ditemukan (atur PG_DUMP_PATH)' : e.message)); });
        child.on('close', (code) => {
            clearTimeout(kill);
            if (code === 0) resolve();
            else reject(new Error(err.replace(/password[^\s]*/gi, '***').trim() || `pg_dump keluar dengan kode ${code}`));
        });
    });
}

/** Jalankan backup sekarang. Satu backup dalam satu waktu. */
async function runBackup({ actorId = null, trigger = 'manual' } = {}) {
    if (running) throw httpError('Backup lain sedang berjalan', 409);
    if (require('./safeBoot').isSafeBoot() && trigger === 'scheduled') throw httpError('Backup terjadwal dinonaktifkan di mode safe-boot', 409);
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const env = connEnv();
    const fileName = `billing-${env.PGDATABASE.toLowerCase().replace(/[^a-z0-9_]/g, '_')}-${stamp()}.dump`;
    const row = await runAsPlatform(() =>
        pg().query("INSERT INTO public.saas_db_backups (file_name, trigger_source, created_by) VALUES ($1, $2, $3) RETURNING id", [fileName, trigger, actorId])
    );
    const id = Number(row.rows[0].id);
    const target = path.join(BACKUP_DIR, fileName);
    running = (async () => {
        try {
            await runPgDump(target);
            const size = fs.statSync(target).size;
            await runAsPlatform(() => pg().query("UPDATE public.saas_db_backups SET status = 'done', size_bytes = $2, finished_at = now() WHERE id = $1", [id, size]));
            await applyRetention();
            logger.info(`[PLATFORM-BACKUP] Selesai: ${fileName} (${Math.round(size / 1048576)} MB)`);
        } catch (err) {
            try { fs.rmSync(target, { force: true }); } catch (_) { /* abaikan */ }
            await runAsPlatform(() =>
                pg().query("UPDATE public.saas_db_backups SET status = 'failed', error = $2, finished_at = now() WHERE id = $1", [id, String(err.message).slice(0, 500)])
            ).catch(() => {});
            logger.error(`[PLATFORM-BACKUP] Gagal: ${err.message}`);
        } finally {
            running = null;
        }
    })();
    return id;
}

async function applyRetention() {
    const policy = (await require('./platformSettingsService').getAll()).backup_policy || {};
    const keep = Math.min(90, Math.max(1, Number(policy.retention) || 7));
    const old = await runAsPlatform(() =>
        pg().query("SELECT id, file_name FROM public.saas_db_backups WHERE status = 'done' ORDER BY started_at DESC OFFSET $1", [keep])
    );
    for (const b of old.rows) {
        if (FILE_RE.test(b.file_name)) {
            try { fs.rmSync(path.join(BACKUP_DIR, b.file_name), { force: true }); } catch (_) { /* abaikan */ }
        }
        await runAsPlatform(() => pg().query("UPDATE public.saas_db_backups SET status = 'deleted' WHERE id = $1", [b.id]));
    }
    return old.rows.length;
}

async function remove(id) {
    const row = await get(id);
    if (!row || row.status === 'running') throw httpError('Backup tidak dapat dihapus', 409);
    if (FILE_RE.test(row.file_name)) fs.rmSync(path.join(BACKUP_DIR, row.file_name), { force: true });
    await runAsPlatform(() => pg().query("UPDATE public.saas_db_backups SET status = 'deleted' WHERE id = $1", [id]));
    return row.file_name;
}

/** Penjadwal: cek tiap 10 menit; jalankan sekali per hari pada jam WIB yang diatur. */
async function tick(now = new Date()) {
    const policy = (await require('./platformSettingsService').getAll()).backup_policy || {};
    if (!policy.enabled) return false;
    const hourWib = new Date(now.getTime() + 7 * 3600000).getUTCHours();
    if (hourWib !== Number(policy.hour)) return false;
    const today = await runAsPlatform(() =>
        pg().query(
            "SELECT 1 FROM public.saas_db_backups WHERE trigger_source = 'scheduled' AND started_at > date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta' LIMIT 1"
        )
    );
    if (today.rows[0] || running) return false;
    await runBackup({ trigger: 'scheduled' });
    return true;
}

function startScheduler() {
    if (timer || require('./safeBoot').isSafeBoot()) return;
    timer = setInterval(() => tick().catch((e) => logger.warn(`[PLATFORM-BACKUP] Jadwal: ${e.message}`)), 10 * 60 * 1000);
    timer.unref();
}

function restoreCommand(row) {
    const env = (() => { try { return connEnv(); } catch (_) { return { PGDATABASE: '<nama_db>' }; } })();
    return `pg_restore --clean --if-exists --no-owner -d ${env.PGDATABASE} "${path.join(BACKUP_DIR, row ? row.file_name : '<file.dump>')}"`;
}

module.exports = { BACKUP_DIR, list, get, filePath, runBackup, remove, applyRetention, tick, startScheduler, restoreCommand, isRunning: () => Boolean(running) };
