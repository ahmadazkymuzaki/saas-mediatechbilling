'use strict';

/**
 * Mode SaaS — panel superadmin platform (/superadmin/*). Hanya di host platform, mode PostgreSQL, setelah login
 * superadmin. Akses per halaman diatur RBAC (services/saas/superadminRbac) di requireSuperadmin; setiap aksi
 * sensitif tercatat di saas_audit_logs. Modul: routes/superadmin/{tenants,business,support,system,settings}.js.
 */
const express = require('express');
const { requireSuperadmin } = require('./superadminAuth');
const sa = require('../services/saas/superadminService');
const insights = require('../services/saas/superadminInsightsService');
const { view, handle, notFound } = require('./superadmin/_shared');

const router = express.Router();

router.use((req, res, next) => {
    if (!require('../config/tenantMode').isPostgres() || req.tenant || !req.isPlatformHost) return next('router');
    return next();
});
router.use(requireSuperadmin);

// ===== Ringkasan =====
router.get('/', handle(async (req, res) => {
    const [data, kpis, actions] = await Promise.all([sa.overview(), insights.kpis(), insights.actionCenter()]);
    let health = null;
    try {
        const h = require('../services/saas/systemHealthService').host();
        health = { cpu: h.cpuPercent, mem: h.memory.percent, disk: h.disk ? h.disk.percent : null, heap: h.process.heapUsed, uptime: h.process.uptime };
    } catch (_) { /* opsional */ }
    view(req, res, 'overview', { data, kpis, actions, system: sa.systemStatus(), health });
}));

router.use(require('./superadmin/tenants'));
router.use(require('./superadmin/business'));
router.use(require('./superadmin/support'));
router.use(require('./superadmin/system'));
router.use(require('./superadmin/settings'));

router.use((req, res) => notFound(req, res));

module.exports = router;
