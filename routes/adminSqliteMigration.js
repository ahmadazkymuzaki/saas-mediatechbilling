'use strict';

/**
 * Mode SaaS — /admin/settings/migrate-sqlite
 * Pemilik workspace (Super Admin ISP) memindahkan data instalasi standalone lama (billing.db) ke workspace ini.
 * Kuota paket berlaku penuh (tanpa override). Logika: services/saasSqliteImporterService.js.
 */
const express = require('express');
const { createWizardRouter } = require('./sqliteImportWizardRouter');

const router = express.Router();
const BASE = '/admin/settings/migrate-sqlite';

router.use((req, res, next) => {
    if (!require('../config/tenantMode').isPostgres() || !req.tenant) return next('router');
    if (!(req.session && req.session.isAdmin && req.session.adminRole === 'super_admin')) {
        return res.status(403).render('error', {
            message: 'Hanya pemilik workspace (Super Admin) yang dapat menjalankan migrasi data.',
            error: {},
        });
    }
    return next();
});

router.use(
    createWizardRouter({
        tenantId: (req) => req.tenant.id,
        actor: (req) => ({ role: 'admin', id: req.session.adminId, ip: req.clientIp || req.ip, userAgent: req.get('user-agent') }),
        baseUrl: () => BASE,
        render: (req, res, data) =>
            res.render('admin/saas/sqlite-migration', {
                title: 'Migrasi dari SQLite',
                page: 'saas_sqlite_migration',
                workspace: { name: req.tenant.name, slug: req.tenant.slug },
                links: {
                    customers: '/admin/billing/customers',
                    routers: '/admin/routers',
                    subscription: '/admin/subscription',
                },
                ...data,
            }),
    })
);

module.exports = router;
