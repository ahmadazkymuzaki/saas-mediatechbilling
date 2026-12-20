'use strict';

/**
 * Mode SaaS — pendaratan SSO di host workspace: GET /admin/sso?token=...
 *
 * Token sekali pakai (TTL 2 menit) diterbitkan host platform setelah registrasi, login terpadu,
 * atau "Login sebagai Admin" oleh superadmin. Token hanya berlaku untuk workspace pemiliknya
 * (dicek terhadap req.tenant), sehingga tidak bisa dipakai di workspace lain.
 *
 * Kunci sesi meniru POST /admin/login di routes/adminAuth.js — jaga agar tetap sinkron.
 */
const express = require('express');
const logger = require('../config/logger');
const { isPostgres } = require('../config/tenantMode');
const { regenerateSession } = require('../middleware/security');
const { signPortalJwt } = require('../utils/securityConfig');
const { getBooleanSetting } = require('../config/settingsManager');
const auditService = require('../services/auditService');
const platformAuth = require('../services/saas/platformAuthService');

const router = express.Router();

function setAdminCookie(req, res, token) {
    res.clearCookie('noc_token');
    res.cookie('admin_token', token, {
        maxAge: 14 * 24 * 60 * 60 * 1000,
        httpOnly: true,
        secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
        sameSite: 'lax',
        path: '/',
    });
}

function landingPath(req, fallback = '/admin/dashboard') {
    const status = req.tenant && req.tenant.effectiveStatus;
    return status === 'trial' || status === 'active' ? fallback : '/admin/subscription';
}

function invalidLink(res) {
    return res.status(400).render('http-error', {
        statusCode: 400,
        statusLabel: 'TAUTAN TIDAK VALID',
        title: 'Tautan masuk sudah tidak berlaku',
        description: 'Tautan masuk otomatis hanya bisa dipakai sekali dan berlaku 2 menit. Silakan masuk lagi.',
        requestPath: '/admin/sso',
        companyName: res.locals.tenant ? res.locals.tenant.name : 'MediaTech Billing',
        homeUrl: '/admin/login',
        homeLabel: 'Ke halaman login',
        requestId: null,
    });
}

router.get('/', async (req, res, next) => {
    if (!isPostgres() || !req.tenant) return next();
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    try {
        const raw = String(req.query.token || '');
        const tok = (await platformAuth.consumeToken(raw, 'sso', req.tenant.id))
            || (await platformAuth.consumeToken(raw, 'impersonation', req.tenant.id));
        if (!tok) return invalidLink(res);

        const db = require('../services/pgPool');
        const r = await db.query(
            "SELECT id, username, role, is_active, is_two_factor_enabled FROM admins WHERE id = $1 AND lower(COALESCE(role, 'admin')) <> 'noc'",
            [tok.admin_id]
        );
        const user = r.rows[0];
        if (!user || Number(user.is_active) === 0) return invalidLink(res);
        const role = user.role || 'admin';

        if (tok.purpose === 'impersonation') {
            await regenerateSession(req);
            req.session.isAdmin = true;
            req.session.isNoc = false;
            req.session.isApiToken = false;
            req.session.adminUser = user.username;
            req.session.adminId = Number(user.id);
            req.session.adminRole = role;
            req.session.userRole = role;
            req.session.impersonatedBy = tok.superadmin_id ? Number(tok.superadmin_id) : null;
            // Sengaja TANPA cookie admin_token: sesi impersonasi berakhir bersama sesi browser ini.
            res.clearCookie('admin_token');
            await auditService.logActivity({
                actorRole: 'superadmin',
                actorId: tok.superadmin_id,
                actorUsername: `superadmin#${tok.superadmin_id}`,
                actionType: 'IMPERSONATION_START',
                module: 'AUTHENTICATION',
                targetEntity: `ADMIN:${user.username}`,
                description: `Superadmin platform masuk sebagai ${user.username} (dukungan teknis)`,
                status: 'success',
                req,
            }).catch(() => {});
            await platformAuth.auditPlatform({
                actorType: 'superadmin', actorId: tok.superadmin_id, tenantId: req.tenant.id,
                action: 'tenant.impersonation_landed', target: `admin:${user.id}`, ip: req.ip, userAgent: req.get('user-agent'),
            });
            return res.redirect(landingPath(req));
        }

        // SSO biasa: hormati 2FA akun (sama seperti /admin/login)
        if (getBooleanSetting('security_2fa_master_enabled', true) && user.is_two_factor_enabled) {
            await regenerateSession(req);
            req.session.tempAuthRole = 'admin';
            req.session.tempAdminId = Number(user.id);
            req.session.tempNocId = null;
            req.session.tempAdminUser = user.username;
            req.session.twoFaAttempts = 0;
            return res.redirect('/admin/verify-2fa');
        }

        await regenerateSession(req);
        req.session.isAdmin = true;
        req.session.isNoc = false;
        req.session.isApiToken = false;
        req.session.adminUser = user.username;
        req.session.adminId = Number(user.id);
        req.session.adminRole = role;
        req.session.userRole = role;
        setAdminCookie(req, res, signPortalJwt({ adminId: Number(user.id), adminUser: user.username, adminRole: role }, 'admin', { expiresIn: '14d' }));
        await auditService.logActivity({
            actorRole: 'admin',
            actorId: user.id,
            actorUsername: user.username,
            actionType: 'LOGIN_SUCCESS',
            module: 'AUTHENTICATION',
            targetEntity: `ADMIN:${user.username}`,
            description: 'Login melalui portal platform (SSO)',
            status: 'success',
            req,
        }).catch(() => {});
        const welcome = req.query.welcome === '1' ? '/admin/dashboard?welcome=1' : '/admin/dashboard';
        return res.redirect(landingPath(req, welcome));
    } catch (err) {
        logger.error(`[SAAS-SSO] ${err.message}`);
        return next(err);
    }
});

/**
 * Akhiri sesi impersonasi ("Kembali ke Superadmin"): sesi workspace dihapus, tercatat IMPERSONATION_END
 * (log aktivitas tenant + saas_audit_logs), lalu kembali ke detail workspace di panel superadmin.
 */
router.post('/end-impersonation', async (req, res) => {
    if (!isPostgres() || !req.tenant) return res.redirect(303, '/admin/login');
    const by = req.session && req.session.impersonatedBy;
    if (!by) return res.redirect(303, '/admin/dashboard');
    const tenantId = req.tenant.id;
    const adminUser = req.session.adminUser;
    const adminId = req.session.adminId;
    await auditService.logActivity({
        actorRole: 'superadmin', actorId: by, actorUsername: `superadmin#${by}`, actionType: 'IMPERSONATION_END', module: 'AUTHENTICATION',
        targetEntity: `ADMIN:${adminUser}`, description: 'Superadmin platform keluar dari sesi dukungan teknis', status: 'success', req,
    }).catch(() => {});
    await platformAuth.auditPlatform({
        actorType: 'superadmin', actorId: by, tenantId, action: 'tenant.impersonation_ended', target: `admin:${adminId}`, ip: req.ip, userAgent: req.get('user-agent'),
    });
    const target = require('./superadmin/_shared').platformUrl(`/superadmin/tenants/${tenantId}`, req);
    res.clearCookie('admin_token');
    return req.session.destroy(() => res.redirect(303, target));
});

module.exports = router;
