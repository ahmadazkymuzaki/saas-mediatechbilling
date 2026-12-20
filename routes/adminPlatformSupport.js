'use strict';

/**
 * /admin/platform-support — "Bantuan Platform": tiket bantuan dari admin ISP ke tim platform (mode SaaS).
 *  - GET  /                 daftar tiket workspace + formulir tiket baru
 *  - POST /                 buat tiket (lampiran opsional: JPG/PNG/WEBP/PDF ≤ 5 MB)
 *  - GET  /:id              percakapan tiket
 *  - POST /:id/reply        balas tiket
 *  - GET  /:id/attachments/:mid   unduh lampiran
 * Query berjalan dalam konteks tenant (RLS tenant_isolation) → admin hanya melihat tiket workspace-nya sendiri.
 * Lampiran disimpan di storage tenant (storage/tenants/<id>/private_uploads/platform-support).
 */
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const logger = require('../config/logger');
const { runWithTenant } = require('../services/tenantContext');
const support = require('../services/saas/supportService');
const platformAuth = require('../services/saas/platformAuthService');

const router = express.Router();
const ATTACH_DIR = 'private_uploads/platform-support';
const TYPES = {
    'image/jpeg': { ext: '.jpg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    'image/png': { ext: '.png', magic: (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
    'image/webp': { ext: '.webp', magic: (b) => b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP' },
    'application/pdf': { ext: '.pdf', magic: (b) => b.slice(0, 5).toString('latin1') === '%PDF-' },
};
const MIME_BY_EXT = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => cb(null, Boolean(TYPES[file.mimetype])),
});

router.use((req, res, next) => {
    if (!require('../config/tenantMode').isPostgres() || !req.tenant) return next('router');
    return next();
});

function flash(req, type, message) {
    req.session.platformSupportFlash = { type, message };
}

function inTenant(req, fn) {
    return runWithTenant({ id: req.tenant.id, slug: req.tenant.slug }, fn);
}

function ticketId(req) {
    const n = Number.parseInt(req.params.id, 10);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Simpan lampiran (sudah divalidasi magic bytes) → path relatif storage tenant, atau null. */
function saveAttachment(req) {
    const file = req.file;
    if (!file) return null;
    const type = TYPES[file.mimetype];
    if (!type || !type.magic(file.buffer)) throw Object.assign(new Error('Lampiran harus gambar JPG/PNG/WEBP atau PDF'), { status: 422 });
    const storage = require('../services/saas/tenantStorage');
    const dir = storage.ensureDir(ATTACH_DIR, req);
    const name = `tkt-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${type.ext}`;
    fs.writeFileSync(path.join(dir, name), file.buffer, { mode: 0o640 });
    return `${ATTACH_DIR}/${name}`;
}

function withUpload(handler) {
    return (req, res, next) => upload.single('attachment')(req, res, (err) => {
        if (err) {
            flash(req, 'danger', err.code === 'LIMIT_FILE_SIZE' ? 'Ukuran lampiran maksimal 5 MB.' : 'Lampiran gagal diunggah.');
            return res.redirect(303, req.originalUrl.replace(/\/reply$/, ''));
        }
        return handler(req, res, next);
    });
}

/** Kirim lampiran milik tenant tertentu (dipakai juga oleh panel superadmin). */
function sendAttachment(res, tenantId, relPath, next) {
    const rel = String(relPath || '');
    if (!rel.startsWith(`${ATTACH_DIR}/`) || rel.includes('..')) return next();
    let abs;
    try {
        abs = require('../services/saas/tenantStorage').resolvePath(rel, { tenant: { id: tenantId } });
    } catch (_) {
        return next();
    }
    const mime = MIME_BY_EXT[path.extname(abs).toLowerCase()];
    if (!mime || !fs.existsSync(abs)) return next();
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `inline; filename="${path.basename(abs)}"`);
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return fs.createReadStream(abs).pipe(res);
}

function render(req, res, data) {
    const fl = req.session.platformSupportFlash || null;
    delete req.session.platformSupportFlash;
    res.render('admin/saas/platform-support', {
        title: 'Bantuan Platform', page: 'platform_support', flash: fl,
        TICKET_META: require('./superadmin/_shared').TICKET_META, PRIORITY_META: require('./superadmin/_shared').PRIORITY_META,
        categories: support.CATEGORIES, ...data,
    });
}

router.get('/', async (req, res, next) => {
    try {
        const tickets = await inTenant(req, () => support.tenantListTickets());
        render(req, res, { tickets, detail: null });
    } catch (err) {
        next(err);
    }
});

router.post('/', withUpload(async (req, res) => {
    try {
        const attachmentPath = saveAttachment(req);
        const b = req.body || {};
        const t = await inTenant(req, () => support.tenantCreateTicket({
            subject: b.subject, category: b.category, priority: b.priority, body: b.body,
            adminId: req.session.adminId, adminName: req.session.adminUser, attachmentPath,
        }));
        await platformAuth.auditPlatform({ actorType: 'tenant_admin', actorId: req.session.adminId, tenantId: req.tenant.id, action: 'ticket.created', target: t.ticket_number, ip: req.ip, userAgent: req.get('user-agent') });
        flash(req, 'success', `Tiket ${t.ticket_number} terkirim. Tim platform akan membalas di halaman ini.`);
        return res.redirect(303, `/admin/platform-support/${t.id}`);
    } catch (err) {
        if (!err.status) logger.error(`[PLATFORM-SUPPORT] Buat tiket gagal: ${err.message}`);
        flash(req, 'danger', err.status ? err.message : 'Tiket gagal dikirim. Coba lagi.');
        return res.redirect(303, '/admin/platform-support');
    }
}));

router.get('/:id', async (req, res, next) => {
    const id = ticketId(req);
    if (!id) return next();
    try {
        const [detail, tickets] = await inTenant(req, () => Promise.all([support.tenantGetTicket(id), support.tenantListTickets()]));
        if (!detail) return next();
        return render(req, res, { tickets, detail });
    } catch (err) {
        return next(err);
    }
});

router.post('/:id/reply', withUpload(async (req, res) => {
    const id = ticketId(req);
    if (!id) return res.redirect(303, '/admin/platform-support');
    try {
        const attachmentPath = saveAttachment(req);
        await inTenant(req, () => support.tenantReply(id, { body: req.body && req.body.body, adminId: req.session.adminId, adminName: req.session.adminUser, attachmentPath }));
        flash(req, 'success', 'Balasan terkirim.');
    } catch (err) {
        if (!err.status) logger.error(`[PLATFORM-SUPPORT] Balas tiket gagal: ${err.message}`);
        flash(req, 'danger', err.status ? err.message : 'Balasan gagal dikirim.');
    }
    return res.redirect(303, `/admin/platform-support/${id}`);
}));

router.get('/:id/attachments/:mid', async (req, res, next) => {
    const id = ticketId(req);
    const mid = Number.parseInt(req.params.mid, 10);
    if (!id || !(mid > 0)) return next();
    try {
        const d = await inTenant(req, () => support.tenantGetTicket(id));
        const m = d && d.messages.find((x) => Number(x.id) === mid);
        if (!m || !m.attachment_path) return next();
        return sendAttachment(res, req.tenant.id, m.attachment_path, next);
    } catch (err) {
        return next(err);
    }
});

module.exports = router;
module.exports.sendAttachment = sendAttachment;
