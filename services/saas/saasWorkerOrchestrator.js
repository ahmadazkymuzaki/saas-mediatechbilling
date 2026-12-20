'use strict';

/**
 * Orkestrator job latar per tenant (mode SaaS, DB_ENGINE=postgres).
 *
 * - Satu ticker per menit (zona Asia/Jakarta). Untuk setiap tenant berstatus trial/active, settings tenant dimuat
 *   lalu setiap job terdaftar dievaluasi dengan settings TENANT ITU (jam isolir, tanggal tagihan, enable flag, …).
 * - Job berjalan di dalam runWithTenant → query (RLS), settings, storage, dan koneksi perangkat otomatis milik
 *   tenant tersebut. Error satu tenant tidak menghentikan tenant lain; job yang sama tidak tumpang tindih per tenant.
 * - Mode lama (SQLite) tidak memakai modul ini: scheduler lama tetap memakai cron.schedule seperti sebelumnya.
 */
const cron = require('node-cron');
const logger = require('../../config/logger');
const { runWithTenant, runAsPlatform } = require('../tenantContext');

const RUNNABLE_STATUSES = ['trial', 'active'];
const TENANT_LIST_TTL_MS = 60000;
const TIMEZONE = 'Asia/Jakarta';

const jobs = new Map(); // name → { name, cron(settings) → string|null, enabled(settings) → bool, run() }
const running = new Set(); // `${tenantId}:${job}`
let ticker = null;
let tenantCache = { at: 0, list: [] };
let tickInFlight = false;

// ---- Pencocokan ekspresi cron (5 atau 6 field; '*', angka, daftar 'a,b', rentang 'a-b', langkah '*/n') ----
function fieldMatches(field, value) {
    return String(field)
        .split(',')
        .some((part) => {
            const [range, stepStr] = part.split('/');
            const step = stepStr ? parseInt(stepStr, 10) : 1;
            if (!(step > 0)) return false;
            let lo;
            let hi;
            if (range === '*') {
                lo = 0;
                hi = Number.MAX_SAFE_INTEGER;
            } else if (range.includes('-')) {
                [lo, hi] = range.split('-').map((n) => parseInt(n, 10));
            } else {
                lo = hi = parseInt(range, 10);
                if (stepStr) hi = Number.MAX_SAFE_INTEGER;
            }
            if (Number.isNaN(lo) || Number.isNaN(hi) || value < lo || value > hi) return false;
            return (value - lo) % step === 0;
        });
}

/** Komponen waktu di zona Asia/Jakarta. */
function zonedParts(date = new Date(), timeZone = TIMEZONE) {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
            timeZone,
            hourCycle: 'h23',
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
            weekday: 'short',
        })
            .formatToParts(date)
            .map((p) => [p.type, p.value])
    );
    const dow = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[parts.weekday];
    return { minute: +parts.minute, hour: +parts.hour, day: +parts.day, month: +parts.month, dow };
}

function cronMatches(expr, date = new Date(), timeZone = TIMEZONE) {
    const f = String(expr || '').trim().split(/\s+/);
    if (f.length === 6) f.shift(); // field detik (selalu 0 di scheduler ini)
    if (f.length !== 5) return false;
    const t = zonedParts(date, timeZone);
    return (
        fieldMatches(f[0], t.minute) &&
        fieldMatches(f[1], t.hour) &&
        fieldMatches(f[2], t.day) &&
        fieldMatches(f[3], t.month) &&
        fieldMatches(f[4], t.dow)
    );
}

// ---- Tenant ----
async function listRunnableTenants({ force = false } = {}) {
    if (!force && Date.now() - tenantCache.at < TENANT_LIST_TTL_MS) return tenantCache.list;
    const pg = require('../pgPool');
    const r = await runAsPlatform(() =>
        // Status efektif (sama dengan tenantResolver): trial lewat trial_ends_at / active lewat periode + tenggang = tidak jalan
        pg.query(
            `SELECT id, slug FROM public.tenants
              WHERE status = ANY($1::text[])
                AND NOT (status = 'trial' AND trial_ends_at IS NOT NULL AND trial_ends_at < now())
                AND NOT (status = 'active' AND current_period_end IS NOT NULL
                         AND current_period_end + make_interval(days => $2::int) < now())
              ORDER BY created_at`,
            [RUNNABLE_STATUSES, require('./platformPolicy').graceDays()]
        )
    );
    tenantCache = { at: Date.now(), list: r.rows.map((t) => Object.freeze({ id: t.id, slug: t.slug })) };
    return tenantCache.list;
}

/** Jalankan fn dalam konteks tenant (settings dimuat lebih dulu). Tidak pernah melempar. */
async function runForTenant(tenant, jobName, fn) {
    const key = `${tenant.id}:${jobName}`;
    if (running.has(key)) {
        logger.warn(`[SAAS-WORKER] ${jobName} untuk tenant ${tenant.slug} masih berjalan — dilewati`);
        return { skipped: true };
    }
    running.add(key);
    try {
        return await runWithTenant(tenant, async () => {
            await require('../../config/settingsManager').ensureTenantSettings(tenant.id);
            return { result: await fn(tenant) };
        });
    } catch (err) {
        logger.error(`[SAAS-WORKER] ${jobName} gagal untuk tenant ${tenant.slug}: ${err.message}`);
        return { error: err };
    } finally {
        running.delete(key);
    }
}

/** Jalankan fn untuk setiap tenant aktif (paralel terbatas). */
async function forEachTenant(jobName, fn, { concurrency = Number(process.env.SAAS_WORKER_CONCURRENCY || 4) } = {}) {
    const tenants = await listRunnableTenants();
    const queue = tenants.slice();
    const results = [];
    const workers = Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, async () => {
        while (queue.length) {
            const t = queue.shift();
            results.push({ tenant: t.slug, ...(await runForTenant(t, jobName, fn)) });
        }
    });
    await Promise.all(workers);
    return results;
}

// ---- Job terjadwal per settings tenant ----
/**
 * @param {{ name: string, cron: (s) => string|null, enabled?: (s) => boolean, run: () => Promise<any> }} job
 *   `s` = { get: getSetting, bool: getBooleanSetting } dari settings tenant yang sedang dievaluasi.
 */
function registerJob(job) {
    if (!job || !job.name || typeof job.cron !== 'function' || typeof job.run !== 'function') throw new Error('Job tidak valid');
    jobs.set(job.name, job);
}

function settingsAccessor() {
    const sm = require('../../config/settingsManager');
    return { get: sm.getSetting, bool: sm.getBooleanSetting };
}

/** Job yang jatuh tempo untuk tenant aktif (dipanggil di dalam konteks tenant). */
function dueJobs(now) {
    const s = settingsAccessor();
    const due = [];
    for (const job of jobs.values()) {
        try {
            if (job.enabled && !job.enabled(s)) continue;
            const expr = job.cron(s);
            if (expr && cronMatches(expr, now)) due.push(job);
        } catch (err) {
            logger.warn(`[SAAS-WORKER] Evaluasi jadwal ${job.name} gagal: ${err.message}`);
        }
    }
    return due;
}

async function tick(now = new Date()) {
    if (tickInFlight) return []; // satu putaran evaluasi sekaligus; job panjang tetap berjalan di latar
    tickInFlight = true;
    try {
        const started = [];
        const tenants = await listRunnableTenants();
        for (const tenant of tenants) {
            const due = await runWithTenant(tenant, async () => {
                await require('../../config/settingsManager').ensureTenantSettings(tenant.id);
                return dueJobs(now);
            }).catch((err) => {
                logger.error(`[SAAS-WORKER] Gagal memuat jadwal tenant ${tenant.slug}: ${err.message}`);
                return [];
            });
            for (const job of due) {
                started.push(`${tenant.slug}:${job.name}`);
                runForTenant(tenant, job.name, () => job.run()); // tidak ditunggu; error sudah ditangani
            }
        }
        return started;
    } finally {
        tickInFlight = false;
    }
}

function start() {
    if (ticker) return;
    if (require('./safeBoot').skip('orkestrator job per tenant')) return;
    ticker = cron.schedule('* * * * *', () => {
        tick().catch((err) => logger.error(`[SAAS-WORKER] Tick gagal: ${err.message}`));
    }, { scheduled: true, timezone: TIMEZONE });
    logger.info(`[SAAS-WORKER] Orkestrator job per tenant aktif (${jobs.size} job terdaftar)`);
}

function stop() {
    if (ticker) ticker.stop();
    ticker = null;
}

/**
 * setInterval per tenant: SQLite → setInterval(fn) biasa (identik); SaaS → fn dijalankan untuk setiap tenant aktif.
 * Hanya untuk fungsi yang state-nya ada di DB / dikunci per tenant (bukan state global di memori).
 */
function everyTenant(jobName, intervalMs, fn) {
    if (require('./safeBoot').skip(`interval ${jobName}`)) return setInterval(() => {}, 2 ** 31 - 1);
    const isPg = require('../../config/tenantMode').isPostgres();
    if (!isPg) return setInterval(fn, intervalMs);
    return setInterval(() => {
        forEachTenant(jobName, () => fn()).catch((err) => logger.error(`[SAAS-WORKER] ${jobName}: ${err.message}`));
    }, intervalMs);
}

/**
 * Untuk worker lama yang menyimpan state global di memori (monitor PPPoE, SNMP sampler, …): jalankan HANYA untuk
 * tenant default (DEFAULT_TENANT_SLUG) agar ISP existing tetap berfungsi tanpa mencampur state antar tenant.
 * Timer/callback yang dibuat di dalam fn mewarisi konteks tenant default (AsyncLocalStorage).
 */
async function runLegacyWorkerForDefaultTenant(workerName, fn) {
    if (require('./safeBoot').skip(`worker ${workerName}`)) return null;
    const slug = process.env.DEFAULT_TENANT_SLUG;
    if (!slug) {
        logger.warn(`[SAAS-WORKER] ${workerName} tidak dijalankan: DEFAULT_TENANT_SLUG kosong`);
        return null;
    }
    const pg = require('../pgPool');
    const r = await runAsPlatform(() => pg.query('SELECT id, slug, status FROM public.tenants WHERE slug = $1', [slug]));
    const t = r.rows[0];
    if (!t || !RUNNABLE_STATUSES.includes(t.status)) {
        logger.warn(`[SAAS-WORKER] ${workerName} tidak dijalankan: tenant default '${slug}' tidak ada / tidak aktif`);
        return null;
    }
    const tenant = Object.freeze({ id: t.id, slug: t.slug });
    return runWithTenant(tenant, async () => {
        await require('../../config/settingsManager').ensureTenantSettings(tenant.id);
        logger.info(`[SAAS-WORKER] ${workerName} berjalan untuk tenant default '${slug}'`);
        return fn(tenant);
    });
}

/** Ringkasan untuk panel superadmin (tanpa efek samping). */
function status() {
    return { started: Boolean(ticker), jobs: [...jobs.keys()], running: [...running], runnableTenants: tenantCache.list.length, cachedAt: tenantCache.at || null };
}

module.exports = {
    status,
    registerJob,
    start,
    stop,
    tick,
    forEachTenant,
    runForTenant,
    listRunnableTenants,
    everyTenant,
    runLegacyWorkerForDefaultTenant,
    cronMatches,
    zonedParts,
    _jobs: jobs,
    _resetTenantCache: () => {
        tenantCache = { at: 0, list: [] };
    },
};
