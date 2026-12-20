'use strict';

/**
 * Rate limiter in-memory untuk endpoint host platform (daftar, login terpadu, lupa password, superadmin).
 * authSecurityService tidak dipakai di sini karena tabelnya ber-tenant (RLS) sedangkan host platform tidak punya tenant.
 * Catatan: per proses. Pada deployment multi-instance, batas efektif = batas × jumlah instance.
 */
const buckets = new Map(); // key → number[] (timestamp hit)
let lastSweep = Date.now();

function sweep(now) {
    if (now - lastSweep < 60000) return;
    lastSweep = now;
    for (const [k, hits] of buckets) {
        if (!hits.length || now - hits[hits.length - 1] > 3600000) buckets.delete(k);
    }
}

/** Catat satu hit; kembalikan { allowed, retryAfterSec }. */
function hit(key, max, windowMs) {
    const now = Date.now();
    sweep(now);
    const hits = (buckets.get(key) || []).filter((t) => now - t < windowMs);
    if (hits.length >= max) {
        buckets.set(key, hits);
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000)) };
    }
    hits.push(now);
    buckets.set(key, hits);
    return { allowed: true, retryAfterSec: 0 };
}

function clientIp(req) {
    return String(req.clientIp || req.ip || (req.socket && req.socket.remoteAddress) || 'unknown');
}

/**
 * Middleware. keyFn(req) opsional menambah kunci per identitas (mis. email) selain per IP.
 * onLimit(req, res, retryAfterSec) opsional untuk respons HTML.
 */
function rateLimit({ name, max = 10, windowMs = 10 * 60 * 1000, perIdentityMax, keyFn, onLimit } = {}) {
    return function platformRateLimit(req, res, next) {
        const ip = clientIp(req);
        let r = hit(`${name}:ip:${ip}`, max, windowMs);
        if (r.allowed && keyFn) {
            const id = String(keyFn(req) || '').trim().toLowerCase();
            if (id) r = hit(`${name}:id:${id}`, perIdentityMax || max, windowMs);
        }
        if (r.allowed) return next();
        res.setHeader('Retry-After', String(r.retryAfterSec));
        if (onLimit) return onLimit(req, res, r.retryAfterSec);
        return res.status(429).json({ success: false, code: 'RATE_LIMITED', message: `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(r.retryAfterSec / 60)} menit.` });
    };
}

function _reset() {
    buckets.clear();
}

module.exports = { rateLimit, hit, _reset };
