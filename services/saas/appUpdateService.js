'use strict';

/**
 * Info versi & update aplikasi dari panel superadmin.
 *
 * Alur update penuh (runUpdate), berurutan dan tercatat di public.saas_update_runs:
 *   1. Prasyarat: repo git, working tree BERSIH (perubahan lokal tidak pernah ditimpa), tidak ada update lain berjalan.
 *   2. git pull --ff-only origin <branch>   (menolak merge/force; histori tidak diubah)
 *   3. npm install --omit=dev               (hanya bila package.json / package-lock.json berubah)
 *   4. node scripts/pg/migrate.js           (migrasi PostgreSQL idempotent)
 *   5. Restart graceful bila dijalankan di bawah PM2/systemd (process.exit → di-respawn); selain itu
 *      panel meminta restart manual.
 * Langkah gagal → proses berhenti, status 'failed', log lengkap tersimpan. Tidak berjalan di safe-boot.
 */
const path = require('path');
const { execFile, spawn } = require('child_process');
const logger = require('../../config/logger');
const { runAsPlatform } = require('../tenantContext');

const ROOT = path.resolve(__dirname, '..', '..');
let runningId = null;

function pg() {
    return require('../pgPool');
}

function httpError(message, status = 422) {
    return Object.assign(new Error(message), { status });
}

function git(args, { timeout = 60000 } = {}) {
    return new Promise((resolve, reject) => {
        execFile('git', args, { cwd: ROOT, timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) => {
            if (err) return reject(Object.assign(new Error((stderr || err.message).trim().slice(0, 1000)), { stdout }));
            return resolve(String(stdout).trim());
        });
    });
}

function processManager() {
    if (process.env.pm_id !== undefined || process.env.PM2_HOME) return 'pm2';
    if (process.env.INVOCATION_ID) return 'systemd';
    return null;
}

async function info() {
    const pkg = require(path.join(ROOT, 'package.json'));
    const out = { version: pkg.version, name: pkg.name, node: process.version, manager: processManager(), git: false };
    try {
        out.branch = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
        out.commit = await git(['rev-parse', '--short', 'HEAD']);
        const last = await git(['log', '-1', '--format=%h%x09%cI%x09%s']);
        const [, date, subject] = last.split('\t');
        out.lastCommit = { date, subject };
        const dirty = await git(['status', '--porcelain', '--untracked-files=no']);
        out.dirtyFiles = dirty ? dirty.split('\n').length : 0;
        out.git = true;
    } catch (err) {
        out.gitError = err.message;
    }
    return out;
}

/** git fetch lalu daftar commit baru di origin/<branch>. */
async function checkRemote() {
    const i = await info();
    if (!i.git) throw httpError(`Bukan repositori git: ${i.gitError || ''}`, 409);
    await git(['fetch', '--quiet', 'origin', i.branch], { timeout: 120000 });
    const behind = Number(await git(['rev-list', '--count', `HEAD..origin/${i.branch}`])) || 0;
    const ahead = Number(await git(['rev-list', '--count', `origin/${i.branch}..HEAD`])) || 0;
    const log = behind ? await git(['log', '--format=%h%x09%cI%x09%an%x09%s', '-n', '30', `HEAD..origin/${i.branch}`]) : '';
    const files = behind ? await git(['diff', '--name-only', `HEAD..origin/${i.branch}`]) : '';
    const changed = files ? files.split('\n') : [];
    return {
        ...i, behind, ahead,
        commits: log ? log.split('\n').map((l) => { const [hash, date, author, subject] = l.split('\t'); return { hash, date, author, subject }; }) : [],
        changedFiles: changed.length,
        needsInstall: changed.some((f) => f === 'package.json' || f === 'package-lock.json'),
        newMigrations: changed.filter((f) => f.startsWith('migrations/postgres/') && f.endsWith('.sql')),
    };
}

async function list() {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT u.id, u.status, u.from_commit, u.to_commit, u.steps, u.started_at, u.finished_at, s.name AS started_by_name
               FROM public.saas_update_runs u LEFT JOIN public.saas_superadmins s ON s.id = u.started_by
              ORDER BY u.started_at DESC LIMIT 20`
        )
    );
    return r.rows;
}

async function get(id) {
    const r = await runAsPlatform(() => pg().query('SELECT * FROM public.saas_update_runs WHERE id = $1', [id]));
    return r.rows[0] || null;
}

async function appendLog(id, text, step) {
    const line = `[${new Date().toISOString()}] ${text}\n`;
    await runAsPlatform(() =>
        pg().query(
            `UPDATE public.saas_update_runs SET log = right(log || $2, 200000),
                    steps = CASE WHEN $3::jsonb IS NULL THEN steps ELSE steps || $3::jsonb END WHERE id = $1`,
            [id, line, step ? JSON.stringify([step]) : null]
        )
    ).catch(() => {});
}

function runCmd(id, label, cmd, args, { shell = false, timeout = 15 * 60 * 1000 } = {}) {
    return new Promise((resolve, reject) => {
        appendLog(id, `$ ${label}`);
        const child = spawn(cmd, args, { cwd: ROOT, shell, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', npm_config_fund: 'false', npm_config_audit: 'false' } });
        let buf = '';
        const flush = () => { if (buf) { appendLog(id, buf.trimEnd().slice(-8000)); buf = ''; } };
        const onData = (d) => { buf += d.toString(); if (buf.length > 4000) flush(); };
        child.stdout.on('data', onData);
        child.stderr.on('data', onData);
        const kill = setTimeout(() => child.kill('SIGTERM'), timeout);
        child.on('error', (e) => { clearTimeout(kill); flush(); reject(e); });
        child.on('close', (code) => {
            clearTimeout(kill);
            flush();
            if (code === 0) resolve();
            else reject(new Error(`${label} gagal (kode ${code})`));
        });
    });
}

/**
 * Jalankan update penuh. confirmText harus "UPDATE <branch>" (konfirmasi berlapis di UI + server).
 * @returns {Promise<number>} id saas_update_runs (proses berlanjut di latar)
 */
async function runUpdate({ actorId, confirmText }) {
    if (require('./safeBoot').isSafeBoot()) throw httpError('Update dinonaktifkan di mode safe-boot/test', 409);
    if (runningId) throw httpError('Update lain sedang berjalan', 409);
    const i = await info();
    if (!i.git) throw httpError('Folder aplikasi bukan repositori git; update dari web tidak tersedia', 409);
    if (String(confirmText || '').trim() !== `UPDATE ${i.branch}`) throw httpError(`Ketik persis "UPDATE ${i.branch}" untuk konfirmasi`, 422);
    if (i.dirtyFiles > 0) throw httpError(`Ada ${i.dirtyFiles} file lokal yang berubah/belum di-commit di server. Update dibatalkan agar perubahan tersebut tidak tertimpa.`, 409);
    const row = await runAsPlatform(() =>
        pg().query("INSERT INTO public.saas_update_runs (from_commit, started_by) VALUES ($1, $2) RETURNING id", [i.commit, actorId || null])
    );
    const id = Number(row.rows[0].id);
    runningId = id;
    (async () => {
        let restart = false;
        try {
            const before = await git(['rev-parse', 'HEAD']);
            await runCmd(id, `git pull --ff-only origin ${i.branch}`, 'git', ['pull', '--ff-only', 'origin', i.branch]);
            await appendLog(id, 'git pull selesai', { step: 'git_pull', ok: true });
            const after = await git(['rev-parse', 'HEAD']);
            const changed = before === after ? [] : (await git(['diff', '--name-only', `${before}..${after}`])).split('\n').filter(Boolean);
            if (changed.some((f) => f === 'package.json' || f === 'package-lock.json')) {
                const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
                await runCmd(id, 'npm install --omit=dev', npm, ['install', '--omit=dev', '--no-fund', '--no-audit'], { shell: process.platform === 'win32' });
                await appendLog(id, 'npm install selesai', { step: 'npm_install', ok: true });
            } else {
                await appendLog(id, 'package.json tidak berubah — npm install dilewati', { step: 'npm_install', skipped: true });
            }
            await runCmd(id, 'node scripts/pg/migrate.js', process.execPath, [path.join(ROOT, 'scripts', 'pg', 'migrate.js')]);
            await appendLog(id, 'Migrasi PostgreSQL selesai', { step: 'migrate', ok: true });
            const to = await git(['rev-parse', '--short', 'HEAD']);
            restart = before !== after && Boolean(processManager());
            await runAsPlatform(() =>
                pg().query("UPDATE public.saas_update_runs SET status = 'success', to_commit = $2, finished_at = now() WHERE id = $1", [id, to])
            );
            await appendLog(id, before === after ? 'Sudah versi terbaru; tidak perlu restart.'
                : restart ? `Restart graceful via ${processManager()} dalam 5 detik…` : 'Selesai. Restart aplikasi secara manual agar versi baru aktif.', { step: 'restart', auto: restart });
            await require('./platformAuthService').auditPlatform({ actorType: 'superadmin', actorId, action: 'platform.update_finished', target: `${i.commit}→${to}`, detail: { runId: id, changedFiles: changed.length, restart } });
        } catch (err) {
            logger.error(`[PLATFORM-UPDATE] Gagal: ${err.message}`);
            await appendLog(id, `GAGAL: ${err.message}`, { step: 'error', message: err.message });
            await runAsPlatform(() => pg().query("UPDATE public.saas_update_runs SET status = 'failed', finished_at = now() WHERE id = $1", [id])).catch(() => {});
            await require('./platformAuthService').auditPlatform({ actorType: 'superadmin', actorId, action: 'platform.update_failed', detail: { runId: id, error: err.message } });
        } finally {
            runningId = null;
            if (restart) {
                setTimeout(() => {
                    logger.warn('[PLATFORM-UPDATE] Restart aplikasi untuk memuat versi baru');
                    process.exit(0);
                }, 5000);
            }
        }
    })();
    return id;
}

module.exports = { info, checkRemote, list, get, runUpdate, processManager, isRunning: () => Boolean(runningId) };
