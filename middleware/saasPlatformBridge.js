'use strict';

/**
 * Jembatan platform → workspace (mode SaaS, hanya request bertenant):
 *  1. Mode pemeliharaan platform: semua workspace mendapat halaman 503 (panel superadmin di host platform tidak terpengaruh;
 *     sesi impersonasi superadmin tetap boleh masuk untuk verifikasi).
 *  2. Aktivitas terakhir workspace (tenants.last_active_at) — diperbarui maks. sekali per 5 menit per workspace.
 *  3. res.locals.platformAnnouncements (banner global) & res.locals.impersonation untuk halaman /admin.
 * Mode lama (SQLite) / host platform: no-op.
 */
const logger = require('../config/logger');

const ASSET_RE = /\.(?:css|js|mjs|map|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|json|webmanifest)$/i;
const TOUCH_MS = 5 * 60 * 1000;
const lastTouch = new Map(); // tenantId → epoch ms

function isPostgres() {
    return require('../config/tenantMode').isPostgres();
}

function touchActivity(tenantId) {
    const now = Date.now();
    if (now - (lastTouch.get(tenantId) || 0) < TOUCH_MS) return;
    lastTouch.set(tenantId, now);
    const { runAsPlatform } = require('../services/tenantContext');
    runAsPlatform(() => require('../services/pgPool').query('UPDATE public.tenants SET last_active_at = now() WHERE id = $1', [tenantId]))
        .catch((err) => logger.warn(`[SAAS-ACTIVITY] ${err.message}`));
}

function renderMaintenance(res, message) {
    res.status(503).setHeader('Retry-After', '600');
    res.setHeader('Cache-Control', 'no-store');
    return res.render('platform/maintenance', { message: message || '' }, (err, html) => {
        if (err) return res.type('text/plain').send('Sistem sedang dalam pemeliharaan. Silakan coba beberapa saat lagi.');
        return res.send(html);
    });
}

async function saasPlatformBridge(req, res, next) {
    if (!isPostgres() || !req.tenant) return next();
    try {
        const s = require('../services/saas/platformSettingsService').getSync();
        const m = s.maintenance || {};
        const impersonating = Boolean(req.session && req.session.impersonatedBy);
        if (m.enabled && !impersonating && !ASSET_RE.test(req.path) && !req.path.startsWith('/admin/sso')) {
            if (req.path.startsWith('/api/') || req.xhr || (req.get('accept') || '').includes('application/json')) {
                return res.status(503).json({ success: false, code: 'PLATFORM_MAINTENANCE', message: m.message || 'Sistem sedang dalam pemeliharaan' });
            }
            return renderMaintenance(res, m.message);
        }
        if (req.session && (req.session.isAdmin || req.session.isNoc) && !impersonating) touchActivity(req.tenant.id);
        if (req.method === 'GET' && req.path.startsWith('/admin') && !ASSET_RE.test(req.path)) {
            res.locals.impersonation = impersonating ? { by: req.session.impersonatedBy } : null;
            res.locals.platformAnnouncements = await require('../services/saas/supportService').activeAnnouncements().catch(() => []);
        }
    } catch (err) {
        logger.warn(`[SAAS-BRIDGE] ${err.message}`);
    }
    return next();
}

module.exports = { saasPlatformBridge, _lastTouch: lastTouch };
