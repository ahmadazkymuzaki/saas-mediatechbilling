'use strict';

/**
 * Mode SaaS — autentikasi superadmin platform (/superadmin/login, /superadmin/logout).
 * Terpisah total dari admin ISP: akun di public.saas_superadmins, sesi hanya di host platform,
 * kunci sesi superadmin* tidak pernah dibaca portal workspace.
 */
const express = require('express');
const logger = require('../config/logger');
const { isPostgres } = require('../config/tenantMode');
const { registerPlatformRoute } = require('../middleware/tenantResolver');
const { regenerateSession } = require('../middleware/security');
const platformAuth = require('../services/saas/platformAuthService');
const { rateLimit } = require('../services/saas/platformRateLimit');
const team = require('../services/saas/superadminTeamService');
const rbac = require('../services/saas/superadminRbac');

const router = express.Router();
const IDLE_MS = Number(process.env.SAAS_SUPERADMIN_IDLE_MS || 2 * 60 * 60 * 1000);

registerPlatformRoute('/superadmin');

router.use((req, res, next) => {
    if (!isPostgres() || req.tenant || !req.isPlatformHost) return next('router');
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    return next();
});

async function requireSuperadmin(req, res, next) {
    const s = req.session;
    if (!s || !s.superadminId) {
        if (req.method === 'GET') return res.redirect(`/superadmin/login?next=${encodeURIComponent(req.originalUrl.slice(0, 200))}`);
        return res.status(401).json({ success: false, message: 'Sesi superadmin berakhir' });
    }
    if (Date.now() - (s.superadminSeenAt || 0) > IDLE_MS) {
        return req.session.destroy(() => res.redirect('/superadmin/login?expired=1'));
    }
    let account;
    try {
        account = await team.getAccount(s.superadminId);
    } catch (err) {
        return next(err);
    }
    // Akun dinonaktifkan/dihapus → sesi langsung berakhir (cache akun ≤ 15 detik)
    if (!account || !account.is_active) return req.session.destroy(() => res.redirect('/superadmin/login?expired=1'));
    if (Date.now() - (s.superadminSeenAt || 0) > 60000) team.touch(account.id);
    s.superadminSeenAt = Date.now();
    const role = rbac.normalizeRole(account.role);
    res.locals.superadmin = { id: account.id, email: account.email, name: account.name, role, roleLabel: rbac.ROLES[role].label, totpEnabled: account.totp_enabled };
    res.locals.can = (perm) => rbac.can(role, perm);
    req.superadminRole = role;
    if (!rbac.isAllowed(role, req.path, req.method)) {
        if (req.method === 'GET') return res.status(403).render('platform/superadmin/not-found', { active: '', flash: null, forbidden: true });
        return res.status(403).json({ success: false, message: 'Peran Anda tidak memiliki akses ke fitur ini' });
    }
    return next();
}

async function finishLogin(req, sa) {
    await regenerateSession(req);
    req.session.superadminId = sa.id;
    req.session.superadminEmail = sa.email;
    req.session.superadminName = sa.name;
    req.session.superadminSeenAt = Date.now();
    await platformAuth.markSuperadminLogin(sa.id);
    await platformAuth.auditPlatform({ actorType: 'superadmin', actorId: sa.id, action: 'superadmin.login', detail: { twoFactor: Boolean(sa.totpEnabled) }, ip: req.ip, userAgent: req.get('user-agent') });
}

function safeNext(raw) {
    const n = String(raw || '');
    return /^\/superadmin(\/[^\s]*)?$/.test(n) && !n.startsWith('//') ? n : '/superadmin';
}

router.get('/login', (req, res) => {
    if (req.session && req.session.superadminId) return res.redirect('/superadmin');
    res.render('platform/superadmin/login', {
        error: null,
        notice: req.query.expired === '1' ? 'Sesi berakhir karena tidak aktif. Silakan masuk lagi.' : null,
        email: '',
        next: safeNext(req.query.next),
    });
});

router.post(
    '/login',
    rateLimit({
        name: 'saas-superadmin-login',
        max: 10,
        windowMs: 15 * 60 * 1000,
        perIdentityMax: 5,
        keyFn: (req) => req.body && req.body.email,
        onLimit: (req, res, retry) =>
            res.status(429).render('platform/superadmin/login', { error: `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(retry / 60)} menit.`, notice: null, email: '', next: '/superadmin' }),
    }),
    async (req, res, next) => {
        const email = String((req.body && req.body.email) || '').trim().slice(0, 254);
        try {
            const sa = await platformAuth.authenticateSuperadmin(email, req.body && req.body.password);
            if (!sa) {
                await platformAuth.auditPlatform({ actorType: 'public', action: 'superadmin.login_failed', target: email.toLowerCase(), ip: req.ip, userAgent: req.get('user-agent') });
                return res.status(401).render('platform/superadmin/login', { error: 'Email atau password salah.', notice: null, email, next: safeNext(req.body && req.body.next) });
            }
            if (sa.totpEnabled) {
                // Faktor kedua: sesi baru tanpa hak superadmin sampai kode TOTP benar (maks 5 percobaan, 5 menit)
                await regenerateSession(req);
                req.session.superadminPending = { id: sa.id, email: sa.email, name: sa.name, at: Date.now(), tries: 0, next: safeNext(req.body && req.body.next) };
                return res.redirect(303, '/superadmin/login/2fa');
            }
            await finishLogin(req, sa);
            return res.redirect(303, safeNext(req.body && req.body.next));
        } catch (err) {
            logger.error(`[SUPERADMIN] Login gagal: ${err.message}`);
            return next(err);
        }
    }
);

function pending2fa(req) {
    const p = req.session && req.session.superadminPending;
    if (!p || Date.now() - p.at > 5 * 60 * 1000 || p.tries >= 5) return null;
    return p;
}

router.get('/login/2fa', (req, res) => {
    if (!pending2fa(req)) return res.redirect('/superadmin/login?expired=1');
    res.render('platform/superadmin/login-2fa', { error: null });
});

router.post(
    '/login/2fa',
    rateLimit({ name: 'saas-superadmin-2fa', max: 15, windowMs: 15 * 60 * 1000, onLimit: (req, res) => res.status(429).render('platform/superadmin/login-2fa', { error: 'Terlalu banyak percobaan. Coba lagi nanti.' }) }),
    async (req, res, next) => {
        const p = pending2fa(req);
        if (!p) return res.redirect(303, '/superadmin/login?expired=1');
        try {
            if (!(await team.verifyLoginCode(p.id, req.body && req.body.code))) {
                p.tries += 1;
                await platformAuth.auditPlatform({ actorType: 'public', action: 'superadmin.2fa_failed', target: p.email, ip: req.ip, userAgent: req.get('user-agent') });
                return res.status(401).render('platform/superadmin/login-2fa', { error: p.tries >= 5 ? 'Terlalu banyak kode salah. Masuk ulang.' : 'Kode autentikator salah.' });
            }
            const dest = p.next;
            await finishLogin(req, { id: p.id, email: p.email, name: p.name, totpEnabled: true });
            return res.redirect(303, dest);
        } catch (err) {
            return next(err);
        }
    }
);

router.post('/logout', (req, res) => {
    const id = req.session && req.session.superadminId;
    if (id) platformAuth.auditPlatform({ actorType: 'superadmin', actorId: id, action: 'superadmin.logout', ip: req.ip }).catch(() => {});
    if (!req.session) return res.redirect(303, '/superadmin/login');
    return req.session.destroy(() => res.redirect(303, '/superadmin/login'));
});

module.exports = { router, requireSuperadmin };
