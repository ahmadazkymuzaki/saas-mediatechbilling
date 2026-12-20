/**
 * MediaTech Billing — Automated Asia/Jakarta Backup Scheduler & Watchdog
 *
 * Default Schedules (Asia/Jakarta):
 *  - Daily Database Backup       : 02:00 WIB (0 2 * * *)
 *  - Daily Customer Files Backup : 02:30 WIB (30 2 * * *)
 *  - Weekly Full Snapshot        : Sunday 03:00 WIB (0 3 * * 0)
 *  - Monthly Full Snapshot       : 1st day of month 03:30 WIB (30 3 1 * *)
 *  - Missed-Schedule Watchdog    : Every 6 hours
 *
 * All jobs enqueue into `backupDrEngine`'s single serial background worker queue so
 * heavy tasks NEVER run simultaneously or contend for CPU/disk/network!
 */
const { CronJob } = require('cron');
const backupDrEngine = require('./backupDrEngine');
const googleDriveService = require('./googleDriveService');
const logger = require('../config/logger');

function isSaasMode() {
    return require('../config/tenantMode').isPostgres();
}

// key job → [setting cron tenant, default]; dailyDatabase sengaja tidak ada (mode SaaS: backup DB oleh platform)
const SAAS_CRON_SETTINGS = {
    dailyFiles: ['backup_dr.files_cron', '30 2 * * *'],
    weeklySnapshot: ['backup_dr.weekly_cron', '0 3 * * 0'],
    monthlySnapshot: ['backup_dr.monthly_cron', '30 3 1 * *'],
    watchdog: [null, '15 */6 * * *'],
};

/** Ringkasan jadwal tenant aktif (mode SaaS): tanggal berikutnya dihitung dari cron tenant tanpa menjalankan job. */
function saasScheduleSummary(cfg) {
    const next = (expr) => {
        try {
            return formatNextDateJakarta(new CronJob(expr, () => {}, null, false, 'Asia/Jakarta'));
        } catch (_) {
            return null;
        }
    };
    const schedules = {
        dailyDatabase: { cron: null, nextRun: null, managedByPlatform: true },
        dailyFiles: { cron: cfg.filesCron, nextRun: cfg.autoEnabled ? next(cfg.filesCron) : null },
        weeklySnapshot: { cron: cfg.weeklyCron, nextRun: cfg.autoEnabled ? next(cfg.weeklyCron) : null },
        monthlySnapshot: { cron: cfg.monthlyCron, nextRun: cfg.autoEnabled ? next(cfg.monthlyCron) : null },
    };
    const nextDates = Object.values(schedules).map((x) => x.nextRun).filter(Boolean).sort();
    return { enabled: cfg.autoEnabled, timezone: 'Asia/Jakarta (WIB)', nextScheduledRun: nextDates[0] || null, schedules };
}

function formatNextDateJakarta(cronJob) {
    if (!cronJob) return null;
    try {
        const nextDt = cronJob.nextDate();
        const jsDate = nextDt && typeof nextDt.toJSDate === 'function' ? nextDt.toJSDate() : new Date(nextDt);
        return new Date(jsDate.getTime() + 7 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' WIB';
    } catch (_) {
        return null;
    }
}

class BackupSchedulerService {
    constructor() {
        this.jobs = {};
    }

    stopAll() {
        for (const j of Object.values(this.jobs)) {
            try { j.stop(); } catch (_) {}
        }
        this.jobs = {};
    }

    reloadSchedules() {
        if (isSaasMode()) return this._registerSaasJobs();
        this.stopAll();
        const cfg = backupDrEngine.getConfiguration();
        if (!cfg.autoEnabled) {
            logger.info('[BACKUP-SCHEDULER] Automatic backup scheduler is disabled via configuration.');
            return this.getScheduleSummary();
        }

        const safeRegister = (key, expr, handler) => {
            try {
                const job = new CronJob(expr, handler, null, true, 'Asia/Jakarta');
                job.start();
                this.jobs[key] = job;
            } catch (err) {
                logger.error(`[BACKUP-SCHEDULER] Invalid cron "${expr}" for ${key}: ${err.message}`);
            }
        };

        this._defineJobs(safeRegister);

        logger.info(`[BACKUP-SCHEDULER] Active (Asia/Jakarta): DB="${cfg.dbCron}", Files="${cfg.filesCron}", Weekly="${cfg.weeklyCron}", Monthly="${cfg.monthlyCron}"`);
        return this.getScheduleSummary();
    }

    /** Definisi job (dipakai cron lama & orkestrator SaaS). `safeRegister(key, cronExpr, handler)`. */
    _defineJobs(safeRegister) {
        const cfg = backupDrEngine.getConfiguration();
        // 1. Daily Database Backup (02:00 WIB)
        safeRegister('dailyDatabase', cfg.dbCron, async () => {
            const driveSt = await googleDriveService.getPublicStatus();
            if (!driveSt.configured) return;
            await backupDrEngine.enqueueBackupJob({
                backupType: 'database',
                backupMode: 'full',
                tier: 'daily',
                triggeredBy: 'Scheduler (Daily DB 02:00 WIB)',
                actorId: 'scheduler'
            });
        });

        // 2. Daily Incremental Customer Files Backup (02:30 WIB)
        safeRegister('dailyFiles', cfg.filesCron, async () => {
            const driveSt = await googleDriveService.getPublicStatus();
            if (!driveSt.configured) return;
            await backupDrEngine.enqueueBackupJob({
                backupType: 'customer_files',
                backupMode: cfg.defaultMode || 'incremental',
                tier: 'daily',
                triggeredBy: 'Scheduler (Daily Files 02:30 WIB)',
                actorId: 'scheduler'
            });
        });

        // 3. Weekly Full Snapshot
        safeRegister('weeklySnapshot', cfg.weeklyCron, async () => {
            const driveSt = await googleDriveService.getPublicStatus();
            if (!driveSt.configured) return;
            await backupDrEngine.enqueueBackupJob({
                backupType: 'weekly_snapshot',
                backupMode: 'full',
                tier: 'weekly',
                triggeredBy: 'Scheduler (Weekly Snapshot)',
                actorId: 'scheduler'
            });
        });

        // 4. Monthly Full Snapshot
        safeRegister('monthlySnapshot', cfg.monthlyCron, async () => {
            const driveSt = await googleDriveService.getPublicStatus();
            if (!driveSt.configured) return;
            await backupDrEngine.enqueueBackupJob({
                backupType: 'monthly_snapshot',
                backupMode: 'full',
                tier: 'monthly',
                triggeredBy: 'Scheduler (Monthly Snapshot)',
                actorId: 'scheduler'
            });
        });

        // 5. Missed-Schedule & Connectivity Watchdog (every 6 hours)
        safeRegister('watchdog', '15 */6 * * *', async () => {
            try {
                const driveSt = await googleDriveService.getPublicStatus();
                if (!driveSt.configured) return;

                await googleDriveService.verifyConnection().catch(async (connErr) => {
                    await backupDrEngine.notifyAdmins({
                        type: 'backup_drive_unreachable',
                        title: '⚠️ Google Drive Backup Tidak Dapat Diakses',
                        message: `Pemeriksaan berkala mendeteksi masalah akses Google Drive: ${connErr.message}`
                    });
                });

                const ov = await backupDrEngine.getDashboardOverview();
                const lastOk = ov.metrics?.lastSuccessfulBackup;
                if (lastOk && lastOk.completed_at) {
                    const lastMs = new Date(lastOk.completed_at.replace(' ', 'T') + '+07:00').getTime();
                    const hoursSince = (Date.now() - lastMs) / 3600000;
                    if (hoursSince > 30) {
                        await backupDrEngine.notifyAdmins({
                            type: 'backup_missed_schedule',
                            title: '⚠️ Backup Harian Melewati Jadwal (>30 Jam)',
                            message: `Backup sukses terakhir tercatat pada ${lastOk.completed_at} WIB (${Math.round(hoursSince)} jam lalu). Periksa halaman Backup & Restore.`
                        });
                    }
                }
            } catch (_) {}
        });

    }

    /**
     * Mode SaaS: satu set CronJob untuk seluruh proses berarti tenant yang terakhir menyimpan konfigurasi mengambil alih
     * jadwal semua tenant (stopAll). Di mode SaaS job didaftarkan ke orkestrator: jadwal dibaca dari settings tiap
     * tenant dan dijalankan di konteks tenant itu. Backup database dikelola platform (pg_dump), jadi job DB harian
     * tidak didaftarkan; snapshot mingguan/bulanan hanya berisi file pelanggan tenant.
     */
    _registerSaasJobs() {
        const orchestrator = require('./saas/saasWorkerOrchestrator');
        const enabled = (s) => {
            const v = s.get('backup_dr.auto_enabled', true);
            return v !== false && String(v) !== 'false';
        };
        this._defineJobs((key, _expr, handler) => {
            if (!SAAS_CRON_SETTINGS[key]) return;
            const [settingKey, fallback] = SAAS_CRON_SETTINGS[key];
            orchestrator.registerJob({
                name: `backup_dr_${key}`,
                cron: (s) => (settingKey ? s.get(settingKey, fallback) : fallback),
                enabled,
                run: handler,
            });
        });
        orchestrator.start();
        return this.getScheduleSummary();
    }

    getScheduleSummary() {
        const cfg = backupDrEngine.getConfiguration();
        if (isSaasMode()) return saasScheduleSummary(cfg);
        const nextDates = [
            formatNextDateJakarta(this.jobs.dailyDatabase),
            formatNextDateJakarta(this.jobs.dailyFiles),
            formatNextDateJakarta(this.jobs.weeklySnapshot),
            formatNextDateJakarta(this.jobs.monthlySnapshot)
        ].filter(Boolean).sort();

        return {
            enabled: cfg.autoEnabled,
            timezone: 'Asia/Jakarta (WIB)',
            nextScheduledRun: nextDates[0] || null,
            schedules: {
                dailyDatabase: { cron: cfg.dbCron, nextRun: formatNextDateJakarta(this.jobs.dailyDatabase) },
                dailyFiles: { cron: cfg.filesCron, nextRun: formatNextDateJakarta(this.jobs.dailyFiles) },
                weeklySnapshot: { cron: cfg.weeklyCron, nextRun: formatNextDateJakarta(this.jobs.weeklySnapshot) },
                monthlySnapshot: { cron: cfg.monthlyCron, nextRun: formatNextDateJakarta(this.jobs.monthlySnapshot) }
            }
        };
    }
}

module.exports = new BackupSchedulerService();
