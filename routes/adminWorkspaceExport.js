'use strict';

/**
 * Mode SaaS — GET /admin/workspace-export/download?format=json|csv
 * Ekspor data workspace sendiri (ZIP). Hanya pemilik workspace (super_admin), satu ekspor per menit per workspace.
 * Backup/restore database utuh bukan hak admin ISP (lihat middleware/saasPlatformOperationGuard).
 */
const express = require('express');
const logger = require('../config/logger');
const { tenantKey } = require('../utils/tenantKey');

const router = express.Router();
const lastRun = new Map(); // tenantKey('export') → ms
const COOLDOWN_MS = 60 * 1000;

router.use((req, res, next) => {
    if (!require('../config/tenantMode').isPostgres() || !req.tenant) return next('router');
    return next();
});

router.get('/download', async (req, res) => {
    if (!(req.session && req.session.isAdmin && req.session.adminRole === 'super_admin')) {
        return res.status(403).json({ success: false, message: 'Hanya pemilik workspace (Super Admin) yang dapat mengekspor data.' });
    }
    const key = tenantKey('workspace-export');
    const prev = lastRun.get(key) || 0;
    if (Date.now() - prev < COOLDOWN_MS) {
        return res.status(429).json({ success: false, message: 'Ekspor baru saja dijalankan. Coba lagi dalam satu menit.' });
    }
    lastRun.set(key, Date.now());
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="export-${req.tenant.slug}-${stamp}-${format}.zip"`);
    res.setHeader('Cache-Control', 'no-store');
    try {
        const out = await require('../services/saas/workspaceExportService').writeExport(res, { format, tenant: req.tenant });
        require('../services/saas/platformAuthService')
            .auditPlatform({ actorType: 'tenant_admin', actorId: req.session.adminId, tenantId: req.tenant.id, action: 'tenant.data_exported', detail: { format, ...out }, ip: req.ip })
            .catch(() => {});
    } catch (err) {
        logger.error(`[WORKSPACE-EXPORT] ${req.tenant.slug}: ${err.message}`);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Ekspor gagal. Coba lagi beberapa saat.' });
        else res.destroy(err);
    }
});

module.exports = router;
