'use strict';

/** Helper bersama modul panel superadmin (render, flash, validasi parameter, audit). */
const logger = require('../../config/logger');
const { UUID_RE } = require('../../services/tenantContext');

const STATUS_META = {
    trial: { label: 'Uji coba', tone: 'info' },
    active: { label: 'Aktif', tone: 'success' },
    suspended: { label: 'Ditangguhkan', tone: 'danger' },
    expired: { label: 'Berakhir', tone: 'warning' },
    cancelled: { label: 'Dibatalkan', tone: 'neutral' },
};
const INVOICE_META = {
    pending: { label: 'Belum dibayar', tone: 'warning' },
    waiting_approval: { label: 'Menunggu verifikasi', tone: 'info' },
    paid: { label: 'Lunas', tone: 'success' },
    cancelled: { label: 'Dibatalkan', tone: 'neutral' },
    expired: { label: 'Kedaluwarsa', tone: 'neutral' },
};
const TICKET_META = {
    open: { label: 'Open', tone: 'warning' },
    in_progress: { label: 'In Progress', tone: 'info' },
    resolved: { label: 'Resolved', tone: 'success' },
    closed: { label: 'Ditutup', tone: 'neutral' },
};
const PRIORITY_META = {
    low: { label: 'Rendah', tone: 'neutral' },
    normal: { label: 'Normal', tone: 'info' },
    high: { label: 'Tinggi', tone: 'warning' },
    urgent: { label: 'Mendesak', tone: 'danger' },
};

function actor(req) {
    return { id: req.session.superadminId, ip: req.ip, userAgent: req.get('user-agent') };
}

function flash(req, type, message, extra = {}) {
    req.session.saFlash = { type, message, ...extra };
}

function view(req, res, name, data = {}) {
    const fl = req.session.saFlash || null;
    delete req.session.saFlash;
    res.render(`platform/superadmin/${name}`, {
        flash: fl, active: name, STATUS_META, INVOICE_META, TICKET_META, PRIORITY_META,
        baseDomain: process.env.SAAS_BASE_DOMAIN || '', ...data,
    });
}

function notFound(req, res) {
    return res.status(404).render('platform/superadmin/not-found', { active: '', flash: null });
}

function tenantParam(req, res, next) {
    if (!UUID_RE.test(String(req.params.id || ''))) return notFound(req, res);
    return next();
}

function intParam(req, name = 'id') {
    const n = Number.parseInt(req.params[name], 10);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Bungkus handler: error 4xx → flash + redirect; 5xx → log + error handler. */
function handle(fn, onErrRedirect) {
    return async (req, res, next) => {
        try {
            await fn(req, res, next);
        } catch (err) {
            if (err.status && err.status < 500) {
                flash(req, 'danger', err.message);
                const to = typeof onErrRedirect === 'function' ? onErrRedirect(req) : onErrRedirect || req.get('referer') || '/superadmin';
                return res.redirect(303, to);
            }
            logger.error(`[SUPERADMIN] ${req.method} ${req.originalUrl}: ${err.message}`);
            return next(err);
        }
    };
}

function audit(req, action, { tenantId = null, target = null, detail = {} } = {}) {
    return require('../../services/saas/platformAuthService').auditPlatform({
        actorType: 'superadmin', actorId: req.session.superadminId, tenantId, action, target, detail, ip: req.ip, userAgent: req.get('user-agent'),
    });
}

function httpError(message, status = 422) {
    return Object.assign(new Error(message), { status });
}

function str(v, max = 200) {
    return String(v === undefined || v === null ? '' : v).trim().slice(0, max);
}

/** URL host platform (untuk tautan dari workspace kembali ke /superadmin). */
function platformUrl(pathname = '/', req = null) {
    const base = String(process.env.SAAS_BASE_DOMAIN || '').trim().toLowerCase();
    if (!base) return pathname;
    const proto = (req && (req.secure || req.headers['x-forwarded-proto'] === 'https')) || process.env.SAAS_FORCE_HTTPS === 'true' ? 'https' : 'http';
    const port = process.env.SAAS_PUBLIC_PORT || (req && req.headers.host && req.headers.host.includes(':') ? req.headers.host.split(':').pop() : '');
    const portPart = port && !['80', '443'].includes(String(port)) ? `:${port}` : '';
    return `${proto}://${base}${portPart}${pathname}`;
}

function csvCell(v) {
    if (v === null || v === undefined) return '';
    const s = v instanceof Date ? v.toISOString() : String(v);
    return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function sendCsv(res, filename, header, rows) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(`\ufeff${[header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`);
}

module.exports = {
    STATUS_META, INVOICE_META, TICKET_META, PRIORITY_META,
    actor, flash, view, notFound, tenantParam, intParam, handle, audit, httpError, str, platformUrl, sendCsv,
};
