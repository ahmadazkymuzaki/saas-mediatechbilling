'use strict';

/** Dukungan & komunikasi: pengumuman (banner /admin), broadcast ke owner ISP, tiket bantuan. */
const express = require('express');
const support = require('../../services/saas/supportService');
const broadcasts = require('../../services/saas/broadcastService');
const notifier = require('../../services/saas/platformNotifier');
const team = require('../../services/saas/superadminTeamService');
const { flash, view, intParam, handle, audit, str } = require('./_shared');

const router = express.Router();

// ===== Pengumuman & broadcast =====
router.get('/announcements', handle(async (req, res) => {
    const [items, sent] = await Promise.all([support.listAnnouncements(), broadcasts.list()]);
    let edit = null;
    if (req.query.edit) edit = items.find((a) => Number(a.id) === Number(req.query.edit)) || null;
    view(req, res, 'announcements', {
        items, broadcasts: sent, edit, delayMs: broadcasts.DELAY_MS,
        waReady: Boolean(await notifier.waConfig().catch(() => null)),
        mailReady: require('../../services/saas/platformMailer').configured(),
    });
}));

router.post('/announcements', handle(async (req, res) => {
    const out = await support.saveAnnouncement(null, req.body || {}, { actorId: req.session.superadminId });
    await audit(req, 'announcement.created', { target: out.title, detail: out });
    flash(req, 'success', 'Pengumuman disimpan.');
    res.redirect(303, '/superadmin/announcements');
}, '/superadmin/announcements'));

router.post('/announcements/:id', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    const out = await support.saveAnnouncement(id, req.body || {}, { actorId: req.session.superadminId });
    await audit(req, 'announcement.updated', { target: out.title, detail: out });
    flash(req, 'success', 'Pengumuman diperbarui.');
    res.redirect(303, '/superadmin/announcements');
}, '/superadmin/announcements'));

router.post('/announcements/:id/toggle', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    const active = req.body.active === '1';
    const title = await support.setAnnouncementActive(id, active);
    await audit(req, active ? 'announcement.activated' : 'announcement.deactivated', { target: title });
    flash(req, 'success', `Pengumuman ${active ? 'diaktifkan' : 'dinonaktifkan'}.`);
    res.redirect(303, '/superadmin/announcements');
}, '/superadmin/announcements'));

router.post('/broadcasts', handle(async (req, res) => {
    const b = req.body || {};
    const id = await broadcasts.create({ channel: b.channel, subject: b.subject, message: b.message, audience: b.audience }, { actorId: req.session.superadminId });
    await audit(req, 'broadcast.queued', { target: `broadcast:${id}`, detail: { channel: b.channel, audience: b.audience, length: String(b.message || '').length } });
    flash(req, 'success', `Broadcast #${id} masuk antrean dan dikirim bertahap (jeda ${Math.round(broadcasts.DELAY_MS / 1000)} detik per penerima).`);
    res.redirect(303, '/superadmin/announcements#broadcast');
}, '/superadmin/announcements#broadcast'));

router.post('/broadcasts/:id/cancel', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    await broadcasts.cancel(id);
    await audit(req, 'broadcast.cancelled', { target: `broadcast:${id}` });
    flash(req, 'success', `Broadcast #${id} dihentikan.`);
    res.redirect(303, '/superadmin/announcements#broadcast');
}, '/superadmin/announcements#broadcast'));

// ===== Tiket bantuan =====
router.get('/tickets', handle(async (req, res) => {
    const filter = { status: str(req.query.status, 20), priority: str(req.query.priority, 20), q: str(req.query.q, 80) };
    view(req, res, 'tickets', { tickets: await support.platformListTickets(filter), filter });
}));

router.get('/tickets/:id', handle(async (req, res, next) => {
    const id = intParam(req);
    const d = id && (await support.platformGetTicket(id));
    if (!d) return next();
    view(req, res, 'ticket-detail', { ...d, team: (await team.list()).filter((m) => m.is_active), active: 'tickets' });
}));

router.post('/tickets/:id/reply', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    const t = await support.platformReply(id, { body: req.body.body, superadminId: req.session.superadminId, name: res.locals.superadmin.name, status: req.body.status });
    await audit(req, 'ticket.replied', { tenantId: t.tenant_id, target: t.ticket_number, detail: { status: req.body.status } });
    flash(req, 'success', 'Balasan terkirim ke workspace.');
    res.redirect(303, `/superadmin/tickets/${id}`);
}, (req) => `/superadmin/tickets/${req.params.id}`));

router.post('/tickets/:id/update', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    const t = await support.platformUpdate(id, { status: req.body.status, priority: req.body.priority, assignedTo: req.body.assignedTo });
    await audit(req, 'ticket.updated', { tenantId: t.tenant_id, target: t.ticket_number, detail: { status: t.status, priority: t.priority, assignedTo: req.body.assignedTo || null } });
    flash(req, 'success', 'Tiket diperbarui.');
    res.redirect(303, `/superadmin/tickets/${id}`);
}, (req) => `/superadmin/tickets/${req.params.id}`));

/** Lampiran tiket (disimpan di storage tenant pengirim). */
router.get('/tickets/:id/attachments/:mid', handle(async (req, res, next) => {
    const id = intParam(req);
    const mid = intParam(req, 'mid');
    const d = id && mid && (await support.platformGetTicket(id));
    const m = d && d.messages.find((x) => Number(x.id) === mid);
    if (!m || !m.attachment_path) return next();
    return require('../adminPlatformSupport').sendAttachment(res, d.ticket.tenant_id, m.attachment_path, next);
}));

module.exports = router;
