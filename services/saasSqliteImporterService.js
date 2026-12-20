'use strict';

/**
 * Wizard "Migrasi dari SQLite (billing.db)" — ISP yang pindah dari instalasi standalone memindahkan datanya ke
 * workspace PostgreSQL sendiri. Dipakai dari /admin/settings/migrate-sqlite (pemilik workspace) dan
 * /superadmin/tenants/:id/import-sqlite (tim platform, boleh override kuota).
 *
 * Alur: upload → analyze (dry-run, tidak menulis) → execute (satu transaksi, RLS tenant) → laporan.
 * Pembacaan SQLite & penulisan berjalan di proses anak scripts/saas/sqlite-workspace-import-worker.js:
 * proses utama TIDAK memuat driver sqlite3 dan tidak terblokir oleh file besar.
 *
 * File sementara: storage/tmp-migrations/<job_uuid>/billing.db — dihapus begitu job selesai/gagal/dibatalkan,
 * atau saat kedaluwarsa (> 2 jam) oleh job orkestrator `sqlite_import_cleanup` dan sapuan oportunistik.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fork } = require('child_process');
const logger = require('../config/logger');
const pg = require('./pgPool');
const { runWithTenant, runAsPlatform, getCurrentTenantId } = require('./tenantContext');
const registry = require('./saas/sqliteImport/relationRegistry');

const ROOT = path.join(__dirname, '..');
const WORKER = path.join(ROOT, 'scripts', 'saas', 'sqlite-workspace-import-worker.js');
const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;
const EXPIRY_MS = 2 * 60 * 60 * 1000;
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'latin1');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DB_EXT_RE = /\.(db|sqlite|sqlite3)$/i;
const CONFIRM_INVOICE_THRESHOLD = 10;

const QUOTA_KEYS = [
    { key: 'customers', limitKey: 'max_customers', label: 'Pelanggan' },
    { key: 'routers', limitKey: 'max_routers', label: 'Router MikroTik' },
    { key: 'olts', limitKey: 'max_olts', label: 'OLT' },
    { key: 'aps', limitKey: 'max_aps', label: 'Access Point' },
    { key: 'admins', limitKey: 'max_admins', label: 'Akun admin' },
];

const live = new Map(); // job_uuid → { progress, child }

function tmpRoot() {
    return path.resolve(process.env.SAAS_MIGRATION_TMP_DIR || path.join(ROOT, 'storage', 'tmp-migrations'));
}
function jobDir(jobUuid) {
    if (!UUID_RE.test(String(jobUuid))) throw new Error('job tidak valid');
    return path.join(tmpRoot(), String(jobUuid).toLowerCase());
}

class ImportError extends Error {
    constructor(message, status = 400, extra = {}) {
        super(message);
        this.status = status;
        Object.assign(this, extra);
    }
}

// ---------------------------------------------------------------------------
// Upload (multer)
/**
 * Middleware upload billing.db ke folder job baru. req.sqliteImportJob = job_uuid.
 * Callback multer berjalan di luar AsyncLocalStorage — di sini hanya operasi file, tanpa query DB.
 */
function uploadMiddleware() {
    const multer = require('multer');
    const storage = multer.diskStorage({
        destination(req, _file, cb) {
            try {
                if (!req.sqliteImportJob) req.sqliteImportJob = crypto.randomUUID();
                const dir = jobDir(req.sqliteImportJob);
                fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
                cb(null, dir);
            } catch (err) {
                cb(err);
            }
        },
        filename(_req, _file, cb) {
            cb(null, 'billing.db');
        },
    });
    const upload = multer({
        storage,
        limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10 },
        fileFilter(_req, file, cb) {
            if (file.fieldname !== 'billing_db') return cb(new ImportError('Field upload tidak dikenal.'));
            if (!DB_EXT_RE.test(file.originalname || '')) return cb(new ImportError('File database harus berekstensi .db, .sqlite, atau .sqlite3.'));
            cb(null, true);
        },
    }).single('billing_db');
    return (req, res, next) =>
        upload(req, res, (err) => {
            if (!err) return next();
            if (req.sqliteImportJob) purgeDir(req.sqliteImportJob);
            const msg = err.code === 'LIMIT_FILE_SIZE' ? `Ukuran file melebihi ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` : err.message || 'Upload gagal.';
            req.sqliteImportError = msg;
            next();
        });
}

function purgeDir(jobUuid) {
    try {
        const dir = jobDir(jobUuid);
        if (dir.startsWith(tmpRoot() + path.sep)) fs.rmSync(dir, { recursive: true, force: true });
    } catch (err) {
        logger.warn(`[SQLITE-IMPORT] Gagal menghapus folder job: ${err.message}`);
    }
}

/** 16 byte pertama harus "SQLite format 3\0" sebelum file diserahkan ke proses anak. */
function assertSqliteFile(file) {
    const fd = fs.openSync(file, 'r');
    try {
        const head = Buffer.alloc(16);
        const n = fs.readSync(fd, head, 0, 16, 0);
        if (n < 16 || !head.equals(SQLITE_MAGIC)) throw new ImportError('File yang diunggah bukan database SQLite (header tidak cocok).');
    } finally {
        fs.closeSync(fd);
    }
}

// ---------------------------------------------------------------------------
// Proses anak
function runWorker(jobUuid, params) {
    return new Promise((resolve, reject) => {
        const child = fork(WORKER, [], {
            cwd: ROOT,
            env: { ...process.env, DB_ENGINE: 'postgres' },
            stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
            serialization: 'advanced',
        });
        const state = live.get(jobUuid) || {};
        state.child = child;
        live.set(jobUuid, state);
        let settled = false;
        let stderr = '';
        child.stderr.on('data', (d) => {
            stderr = (stderr + d.toString()).slice(-4000);
        });
        child.on('message', (msg) => {
            if (!msg || typeof msg !== 'object') return;
            if (msg.type === 'progress') state.progress = { ...msg, at: Date.now() };
            else if (msg.type === 'result' && !settled) {
                settled = true;
                resolve(msg.data);
            } else if (msg.type === 'error' && !settled) {
                settled = true;
                reject(new ImportError(msg.message, 422));
            }
        });
        child.on('exit', (code) => {
            state.child = null;
            if (!settled) {
                settled = true;
                if (stderr) logger.error(`[SQLITE-IMPORT] Worker keluar (${code}): ${stderr.slice(-800)}`);
                reject(new ImportError('Proses impor berhenti tanpa hasil.', 500));
            }
        });
        child.send(params);
    });
}

// ---------------------------------------------------------------------------
// Penyimpanan job (selalu di dalam konteks tenant → RLS)
function inTenant(tenant, fn) {
    if (getCurrentTenantId() === tenant.id) return fn();
    return runWithTenant({ id: tenant.id, slug: tenant.slug }, fn);
}

async function loadTenant(tenantId) {
    const r = await runAsPlatform(() =>
        pg.query('SELECT id, slug, name, is_default, custom_quota FROM public.tenants WHERE id = $1', [tenantId])
    );
    if (!r.rows[0]) throw new ImportError('Workspace tidak ditemukan.', 404);
    return r.rows[0];
}

const JOB_COLS = `id, job_uuid, initiated_by_role, initiated_by_id, status, mode, quota_override, summary_json, result_json,
                  error_message, created_at, started_at, completed_at, files_purged_at,
                  (created_at < now() - interval '2 hours') AS is_expired`;

async function getJob(tenantId, jobUuid) {
    if (!UUID_RE.test(String(jobUuid || ''))) throw new ImportError('Job tidak ditemukan.', 404);
    const tenant = await loadTenant(tenantId);
    const r = await inTenant(tenant, () =>
        pg.query(`SELECT ${JOB_COLS} FROM tenant_migration_jobs WHERE job_uuid = $1 AND tenant_id = $2`, [jobUuid, tenantId])
    );
    const job = r.rows[0];
    if (!job) throw new ImportError('Job tidak ditemukan.', 404);
    const st = live.get(String(job.job_uuid));
    return { ...job, progress: st && st.progress ? st.progress : null };
}

async function listJobs(tenantId, limit = 10) {
    const tenant = await loadTenant(tenantId);
    const r = await inTenant(tenant, () =>
        pg.query(`SELECT ${JOB_COLS} FROM tenant_migration_jobs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2`, [tenantId, limit])
    );
    return r.rows;
}

async function updateJob(tenant, jobUuid, patch) {
    const keys = Object.keys(patch);
    const sets = keys.map((k, i) => `${k} = $${i + 3}`);
    await inTenant(tenant, () =>
        pg.query(`UPDATE tenant_migration_jobs SET ${sets.join(', ')} WHERE tenant_id = $1 AND job_uuid = $2`, [
            tenant.id,
            jobUuid,
            ...keys.map((k) => (patch[k] !== null && typeof patch[k] === 'object' && !(patch[k] instanceof Date) ? JSON.stringify(patch[k]) : patch[k])),
        ])
    );
}

// ---------------------------------------------------------------------------
// Ringkasan & kuota
const COUNT_GROUPS = [
    { key: 'customers', label: 'Pelanggan', tables: ['customers'] },
    { key: 'packages', label: 'Paket internet', tables: ['packages'] },
    { key: 'invoices', label: 'Invoice', tables: ['invoices'] },
    { key: 'payments', label: 'Transaksi pembayaran', tables: ['payments'] },
    { key: 'routers', label: 'Router MikroTik', tables: ['routers'] },
    { key: 'olts', label: 'OLT', tables: ['olts', 'olt_devices'] },
    { key: 'onus', label: 'ONU', tables: ['olt_onus', 'onu_devices'] },
    { key: 'aps', label: 'Access Point', tables: ['access_points'] },
    { key: 'odps', label: 'ODP & jalur kabel', tables: ['odps', 'cable_routes'] },
    { key: 'staff', label: 'Kolektor / teknisi / kasir / agen', tables: ['collectors', 'technicians', 'cashiers', 'agents'] },
    { key: 'fiber', label: 'Kabel & sambungan FO', tables: ['fo_cables', 'fo_cores', 'fo_splices', 'fo_splitters'] },
];

function buildSummary(analysis) {
    const byTable = new Map(analysis.tables.map((t) => [t.name, t]));
    const counts = COUNT_GROUPS.map((g) => ({
        key: g.key,
        label: g.label,
        value: g.tables.reduce((s, t) => s + ((byTable.get(t) && byTable.get(t).source) || 0), 0),
    }));
    const inserted = (t) => (byTable.get(t) ? byTable.get(t).inserted : 0);
    const merged = (t) => (byTable.get(t) ? byTable.get(t).merged : 0);
    const src = analysis.quotaSource;
    const ex = analysis.existing;
    const projected = {
        // clean_replace: data lama dihapus kecuali akun admin
        clean_replace: {
            customers: src.customers,
            routers: src.routers,
            olts: src.olts,
            aps: src.aps,
            admins: ex.admins + inserted('admins'),
        },
        merge: {
            customers: ex.customers + Math.max(0, src.customers - merged('customers')),
            routers: ex.routers + inserted('routers'),
            olts: ex.olts + inserted('olts') + inserted('olt_devices'),
            aps: ex.aps + inserted('access_points'),
            admins: ex.admins + inserted('admins'),
        },
    };
    const issues = analysis.issues;
    const sum = (list) => list.reduce((s, x) => s + x.count, 0);
    return {
        analyzedAt: new Date().toISOString(),
        durationMs: analysis.durationMs,
        source: analysis.source,
        counts,
        existing: ex,
        quotaSource: src,
        projected,
        tables: analysis.tables.map((t) => ({ ...t, tierLabel: (registry.TIERS.find((x) => x.n === t.tier) || {}).label })),
        skippedTables: analysis.skippedTables.filter((t) => t.rows > 0),
        unknownTables: analysis.unknownTables.filter((t) => t.rows > 0),
        droppedColumns: analysis.droppedColumns,
        issues,
        warningsTotal: {
            typeFixes: sum(issues.typeFixes),
            orphanNull: sum(issues.orphanNull),
            rowsSkipped: sum(issues.orphanSkip) + sum(issues.requiredSkip),
            invalidNull: sum(issues.invalidNull),
            cleared: sum(issues.cleared) + sum(issues.unknownPoly),
            merged: issues.duplicates.reduce((s, d) => s + d.count, 0),
        },
        blocking: analysis.blocking,
        needsSlugConfirm: ex.invoices > CONFIRM_INVOICE_THRESHOLD,
    };
}

async function quotaCheck(tenantId, summary) {
    const quota = require('./quotaGuardService');
    quota.invalidate(tenantId);
    const ent = await quota.getEntitlements(tenantId);
    const out = { plan: ent && ent.plan ? ent.plan.name : null, unlimited: Boolean(ent && ent.unlimited), resources: [], exceeded: {} };
    for (const mode of ['clean_replace', 'merge']) out.exceeded[mode] = [];
    for (const q of QUOTA_KEYS) {
        const limit = ent && !ent.unlimited ? ent.limits[q.limitKey] : null;
        const row = { key: q.key, label: q.label, source: summary.quotaSource[q.key], existing: summary.existing[q.key], limit, projected: {} };
        for (const mode of ['clean_replace', 'merge']) {
            row.projected[mode] = summary.projected[mode][q.key];
            if (limit !== null && limit !== undefined && row.projected[mode] > limit) out.exceeded[mode].push(q.key);
        }
        out.resources.push(row);
    }
    return out;
}

async function limitsFor(tenantId) {
    const quota = require('./quotaGuardService');
    quota.invalidate(tenantId);
    const ent = await quota.getEntitlements(tenantId);
    const limits = {};
    for (const q of QUOTA_KEYS) limits[q.key] = ent && !ent.unlimited ? ent.limits[q.limitKey] : null;
    return limits;
}

// ---------------------------------------------------------------------------
// API utama
/**
 * Analisis dry-run file yang sudah diunggah uploadMiddleware.
 * @param {{ tenantId, jobUuid, file, actor: { role: 'admin'|'superadmin', id } }} p
 */
async function analyzeUpload({ tenantId, jobUuid, file, actor }) {
    await sweepOrphanDirs().catch(() => {});
    const tenant = await loadTenant(tenantId);
    if (!jobUuid || !file || !fs.existsSync(file)) throw new ImportError('File billing.db wajib diunggah.');
    try {
        assertSqliteFile(file);
    } catch (err) {
        purgeDir(jobUuid);
        throw err;
    }
    const running = await inTenant(tenant, () =>
        pg.query("SELECT 1 FROM tenant_migration_jobs WHERE tenant_id = $1 AND status IN ('running', 'analyzing') AND created_at > now() - interval '2 hours' LIMIT 1", [tenant.id])
    );
    if (running.rows[0]) {
        purgeDir(jobUuid);
        throw new ImportError('Masih ada proses migrasi lain yang berjalan di workspace ini.', 409);
    }
    await inTenant(tenant, () =>
        pg.query(
            `INSERT INTO tenant_migration_jobs (tenant_id, job_uuid, initiated_by_role, initiated_by_id, status, work_dir)
             VALUES ($1, $2, $3, $4, 'analyzing', $5)`,
            [tenant.id, jobUuid, actor.role, actor.id === undefined || actor.id === null ? null : String(actor.id), jobDir(jobUuid)]
        )
    );
    live.set(jobUuid, { progress: { phase: 'integrity', at: Date.now() } });
    try {
        const analysis = await runWorker(jobUuid, { action: 'analyze', tenantId: tenant.id, dbFile: file, mode: 'merge' });
        const summary = buildSummary(analysis);
        summary.quota = await quotaCheck(tenant.id, summary);
        await updateJob(tenant, jobUuid, { status: 'ready', summary_json: summary });
        return getJob(tenant.id, jobUuid);
    } catch (err) {
        purgeDir(jobUuid);
        await updateJob(tenant, jobUuid, { status: 'failed', error_message: String(err.message).slice(0, 1000), files_purged_at: new Date() }).catch(() => {});
        throw err;
    } finally {
        live.delete(jobUuid);
    }
}

/**
 * Validasi & mulai eksekusi (tidak menunggu selesai; pantau lewat getJob).
 * @param {{ tenantId, jobUuid, mode, confirmSlug, quotaOverride, actor }} p
 *   quotaOverride hanya berlaku bila actor.role === 'superadmin'.
 */
async function startExecute({ tenantId, jobUuid, mode, confirmSlug, quotaOverride, actor, wait = false }) {
    const tenant = await loadTenant(tenantId);
    const job = await getJob(tenant.id, jobUuid);
    if (job.status !== 'ready') throw new ImportError(`Job tidak siap dieksekusi (status: ${job.status}).`, 409);
    if (job.is_expired) {
        await expireJob(tenant, job);
        throw new ImportError('Hasil analisis sudah kedaluwarsa (lebih dari 2 jam). Unggah ulang file.', 410);
    }
    const file = path.join(jobDir(jobUuid), 'billing.db');
    if (!fs.existsSync(file)) throw new ImportError('File sementara sudah tidak ada. Unggah ulang file.', 410);
    const m = mode === 'clean_replace' ? 'clean_replace' : mode === 'merge' ? 'merge' : null;
    if (!m) throw new ImportError('Pilih mode impor.');
    const summary = job.summary_json || {};
    if ((summary.blocking || []).length) throw new ImportError('Analisis menemukan masalah yang harus diperbaiki dulu.', 422);
    if (m === 'clean_replace' && summary.needsSlugConfirm && String(confirmSlug || '').trim().toLowerCase() !== tenant.slug) {
        throw new ImportError(`Ketik ulang slug workspace "${tenant.slug}" untuk mengonfirmasi penghapusan data lama.`, 422);
    }
    const override = actor.role === 'superadmin' && Boolean(quotaOverride);
    const limits = override ? {} : await limitsFor(tenant.id);
    if (!override) {
        const q = await quotaCheck(tenant.id, summary);
        if (q.exceeded[m].length) {
            const names = q.resources.filter((r) => q.exceeded[m].includes(r.key)).map((r) => `${r.label} ${r.projected[m]}/${r.limit}`);
            throw new ImportError(`Data melebihi kuota paket workspace: ${names.join(', ')}. Upgrade paket terlebih dahulu.`, 402, { quota: q });
        }
    }
    await updateJob(tenant, jobUuid, { status: 'running', mode: m, quota_override: override, started_at: new Date() });
    live.set(jobUuid, { progress: { phase: 'start', at: Date.now() } });

    const done = runWorker(jobUuid, { action: 'execute', tenantId: tenant.id, dbFile: file, mode: m, limits })
        .then(async (result) => {
            if (override) await applyQuotaOverride(tenant, result.existing.after || {}, actor);
            await updateJob(tenant, jobUuid, { status: 'completed', result_json: compactResult(result), completed_at: new Date() });
            logger.info(`[SQLITE-IMPORT] ${tenant.slug}: impor selesai (${m}) dalam ${result.durationMs} ms`);
        })
        .catch(async (err) => {
            logger.warn(`[SQLITE-IMPORT] ${tenant.slug}: impor gagal — ${err.message}`);
            await updateJob(tenant, jobUuid, { status: 'failed', error_message: String(err.message).slice(0, 1000), completed_at: new Date() }).catch(() => {});
        })
        .finally(async () => {
            purgeDir(jobUuid);
            await updateJob(tenant, jobUuid, { files_purged_at: new Date() }).catch(() => {});
            live.delete(jobUuid);
        });
    if (wait) await done;
    return getJob(tenant.id, jobUuid);
}

function compactResult(result) {
    return {
        mode: result.mode,
        durationMs: result.durationMs,
        tables: result.tables.map((t) => ({ ...t, after: result.verify ? result.verify[t.name] : null })),
        existingBefore: { ...result.existing, after: undefined },
        usageAfter: result.existing.after || null,
        issues: result.issues,
    };
}

/** Superadmin: naikkan custom_quota workspace secukupnya agar sesuai data impor. */
async function applyQuotaOverride(tenant, after, actor) {
    const quota = require('./quotaGuardService');
    const limits = await limitsFor(tenant.id);
    const patch = {};
    for (const q of QUOTA_KEYS) {
        const lim = limits[q.key];
        if (lim !== null && lim !== undefined && Number(after[q.key]) > lim) patch[q.limitKey] = Number(after[q.key]);
    }
    if (!Object.keys(patch).length) return;
    await runAsPlatform(() =>
        pg.query("UPDATE public.tenants SET custom_quota = COALESCE(custom_quota, '{}'::jsonb) || $2::jsonb, updated_at = now() WHERE id = $1", [
            tenant.id,
            JSON.stringify(patch),
        ])
    );
    quota.invalidate(tenant.id);
    try {
        await require('./saas/platformAuthService').auditPlatform({
            actorType: 'superadmin',
            actorId: actor.id,
            tenantId: tenant.id,
            action: 'tenant.quota_override_import',
            detail: patch,
            ip: actor.ip,
            userAgent: actor.userAgent,
        });
    } catch (err) {
        logger.warn(`[SQLITE-IMPORT] Audit override kuota gagal: ${err.message}`);
    }
}

async function cancelJob(tenantId, jobUuid) {
    const tenant = await loadTenant(tenantId);
    const job = await getJob(tenant.id, jobUuid);
    if (job.status === 'running') throw new ImportError('Impor sedang berjalan dan tidak bisa dibatalkan.', 409);
    purgeDir(jobUuid);
    if (['ready', 'analyzing'].includes(job.status)) {
        await updateJob(tenant, jobUuid, { status: 'cancelled', files_purged_at: new Date() });
    }
}

async function expireJob(tenant, job) {
    purgeDir(job.job_uuid);
    await updateJob(tenant, job.job_uuid, {
        status: ['ready', 'analyzing'].includes(job.status) ? 'expired' : job.status,
        files_purged_at: new Date(),
    });
}

/**
 * Job orkestrator per tenant (`sqlite_import_cleanup`, tiap 15 menit; dipanggil di dalam konteks tenant):
 * hapus file job yang kedaluwarsa (> 2 jam) dan tandai job "running" yatim (server restart → transaksi sudah ROLLBACK).
 */
async function sweepExpired() {
    const tenantId = getCurrentTenantId();
    if (!tenantId) return 0;
    const r = await pg.query(
        `SELECT job_uuid, status, started_at FROM tenant_migration_jobs
          WHERE files_purged_at IS NULL AND created_at < now() - interval '2 hours'`
    );
    let n = 0;
    for (const job of r.rows) {
        const uuid = String(job.job_uuid);
        if (live.has(uuid)) continue;
        purgeDir(uuid);
        const status = job.status === 'running' ? 'failed' : ['ready', 'analyzing'].includes(job.status) ? 'expired' : job.status;
        await pg.query(
            `UPDATE tenant_migration_jobs SET files_purged_at = now(), status = $2,
                    error_message = CASE WHEN $2 = 'failed' AND error_message IS NULL THEN 'Proses terhenti (server dimulai ulang); tidak ada data yang tersimpan.' ELSE error_message END
              WHERE job_uuid = $1`,
            [uuid, status]
        );
        n += 1;
    }
    await sweepOrphanDirs().catch(() => {});
    return n;
}

/** Folder di storage/tmp-migrations yang lebih tua dari 2 jam dan tidak sedang dipakai → hapus. */
async function sweepOrphanDirs() {
    const root = tmpRoot();
    if (!fs.existsSync(root)) return 0;
    let n = 0;
    for (const name of fs.readdirSync(root)) {
        if (!UUID_RE.test(name) || live.has(name)) continue;
        const st = fs.statSync(path.join(root, name));
        if (Date.now() - st.mtimeMs > EXPIRY_MS) {
            purgeDir(name);
            n += 1;
        }
    }
    return n;
}

module.exports = {
    uploadMiddleware,
    analyzeUpload,
    startExecute,
    getJob,
    listJobs,
    cancelJob,
    sweepExpired,
    sweepOrphanDirs,
    assertSqliteFile,
    tmpRoot,
    jobDir,
    ImportError,
    MAX_UPLOAD_BYTES,
    EXPIRY_MS,
    TIERS: registry.TIERS,
};
