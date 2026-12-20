'use strict';

/**
 * Pengikatan sesi ke tenant (mode SaaS). Berlaku untuk ke-7 portal sekaligus (admin, NOC, teknisi, kolektor,
 * kasir, agen, pelanggan) karena semuanya menyimpan status login di sesi Express yang sama:
 *
 *  - Setiap sesi baru / hasil regenerate() langsung diberi `session.tenantId` = tenant request saat itu
 *    (bindStore membungkus store.generate milik express-session).
 *  - Pada setiap request, `session.tenantId` wajib sama dengan `req.tenant.id` (atau null di host platform).
 *    Sesi milik workspace lain / tanpa tanda dibuang dan diganti sesi kosong → login tenant A tidak berlaku di B.
 *  - Sisa rantai middleware dijalankan ulang di dalam runWithTenant: body parser & store sesi memanggil next()
 *    dari callback stream/DB yang dapat kehilangan konteks AsyncLocalStorage.
 *
 * Mode lama (SQLite): no-op.
 */
const { runWithTenant } = require('../services/tenantContext');
const logger = require('../config/logger');

function isPostgres() {
    return require('../config/tenantMode').isPostgres();
}

/** Panggil SETELAH session({ store }) dibuat: express-session memasang store.generate di konstruktornya. */
function bindStore(store) {
    if (!store || store.__tenantBound || typeof store.generate !== 'function') return store;
    const original = store.generate;
    store.generate = function tenantAwareGenerate(req) {
        original.call(this, req);
        if (req.session) req.session.tenantId = req.tenant ? req.tenant.id : null;
    };
    store.__tenantBound = true;
    return store;
}

function hasLoginState(session) {
    return Object.keys(session).some((k) => k !== 'cookie' && k !== 'tenantId' && session[k] !== undefined && session[k] !== null);
}

function continueInTenant(req, next) {
    if (req.tenant) return runWithTenant({ id: req.tenant.id, slug: req.tenant.slug }, () => next());
    return next();
}

function tenantSessionGuard(req, res, next) {
    if (!isPostgres() || !req.session) return next();
    const expected = req.tenant ? req.tenant.id : null;
    const actual = req.session.tenantId === undefined ? undefined : req.session.tenantId;
    if (actual === expected) return continueInTenant(req, next);
    if (hasLoginState(req.session)) {
        logger.warn(
            `[TENANT-SESSION] Sesi milik workspace ${actual || '(tanpa tanda)'} dipakai di ${expected || 'host platform'} — sesi diganti`
        );
    }
    req.session.regenerate((err) => {
        if (err) return next(err);
        continueInTenant(req, next);
    });
}

module.exports = { bindStore, tenantSessionGuard };
