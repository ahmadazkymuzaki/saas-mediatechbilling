'use strict';

/**
 * Mode SaaS (DB_ENGINE=postgres): operasi yang menyentuh server bersama adalah operasi PLATFORM, bukan hak admin ISP.
 * Mode SQLite (instalasi tunggal) tidak memasang middleware ini — perilaku lama tidak berubah.
 *
 * 1. Pembaruan kode & restart: `/admin/update/*` (perform, upload ZIP, migrate, restart) dan `/admin/billing/system/*`
 *    (git fetch/reset, npm ci, pm2 restart) — memakai `repo_path` / `pm2_app_name` dari settings tenant.
 * 2. File server bersama (audit Phase 8 §13.6):
 *    - backup/restore/unduh database SQLite lama (`data/billing.db`, `data/logs.db`) — di mode SaaS file itu berisi data
 *      tenant default, bukan data workspace pemanggil;
 *    - viewer & penghapus file log server (`logs/*.log`) — berisi aktivitas semua ISP;
 *    - upload kredensial Firebase (`fcm/service-account.json`) — satu proyek Firebase untuk seluruh platform;
 *    - CMS editor tema (`views/public/themes/*.ejs`) — tema dipakai semua ISP dan EJS mengeksekusi kode di server.
 * Backup database SaaS dikelola operator dengan pg_dump (docs/saas/SAAS_DEPLOYMENT_GUIDE.md §10).
 */
const UPDATE_PATHS = ['/admin/update', '/admin/billing/system'];
const SHARED_SERVER_PATHS = [
    '/admin/settings/database/backup',
    '/admin/settings/database/backup-logs',
    '/admin/settings/database/restore',
    '/admin/settings/database/info',
    '/admin/settings/backup',
    '/admin/settings/backups',
    '/admin/settings/restore',
    '/admin/settings/activity-logs',
    '/admin/settings/clear-logs',
    '/admin/settings/upload-fcm-json',
    '/admin/cms/editor',
    // Cache in-memory dipakai bersama semua workspace (key tidak berprefiks tenant): flush/daftar key = operasi platform
    '/admin/cache',
];

function isUpdatePath(url) {
    return UPDATE_PATHS.some((p) => url === p || url.startsWith(`${p}/`) || url.startsWith(`${p}?`));
}

function saasPlatformOperationGuard(req, res) {
    const url = String(req.originalUrl || '');
    const update = isUpdatePath(url);
    const message = update
        ? 'Pembaruan sistem dikelola operator platform MediaTech Billing dan tidak tersedia dari workspace ISP.'
        : 'Fitur ini mengakses data atau file server bersama dan dikelola operator platform MediaTech Billing, sehingga tidak tersedia dari workspace ISP.';
    const wantsJson = req.xhr || req.method !== 'GET' || /json/i.test(String(req.headers.accept || ''));
    if (wantsJson) return res.status(403).json({ success: false, message, code: 'PLATFORM_OPERATION' });
    return res.status(403).render('http-error', {
        statusCode: 403,
        statusLabel: 'DIKELOLA PLATFORM',
        title: update ? 'Pembaruan sistem tidak tersedia' : 'Fitur dikelola platform',
        description: message,
        requestPath: req.originalUrl,
        companyName: res.locals.tenant ? res.locals.tenant.name : 'MediaTech Billing',
        homeUrl: '/admin/dashboard',
        homeLabel: 'Kembali ke dashboard',
        requestId: null,
    });
}

saasPlatformOperationGuard.UPDATE_PATHS = UPDATE_PATHS;
saasPlatformOperationGuard.SHARED_SERVER_PATHS = SHARED_SERVER_PATHS;
saasPlatformOperationGuard.PATHS = [...UPDATE_PATHS, ...SHARED_SERVER_PATHS];

module.exports = saasPlatformOperationGuard;
