'use strict';

/**
 * Dukungan & komunikasi platform:
 *  - Pengumuman global (banner di /admin semua workspace, dalam jendela waktu).
 *  - Tiket bantuan B2B: admin ISP ↔ tim platform. Tabel ber-tenant_id + RLS tenant_isolation, sehingga
 *    fungsi sisi tenant (dipanggil dalam konteks tenant) secara struktural hanya melihat tiketnya sendiri.
 */
const crypto = require('crypto');
const { runAsPlatform, getCurrentTenantId } = require('../tenantContext');

function pg() {
    return require('../pgPool');
}

function httpError(message, status = 422) {
    return Object.assign(new Error(message), { status });
}

const TYPES = ['info', 'warning', 'maintenance'];
const CATEGORIES = ['umum', 'tagihan', 'teknis', 'integrasi', 'akun', 'lainnya'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const STATUSES = ['open', 'in_progress', 'resolved', 'closed'];

// ===== Pengumuman =====
let activeCache = { at: 0, rows: [] };

/** Pengumuman aktif saat ini (cache 30 detik; dipakai di setiap halaman /admin). */
async function activeAnnouncements() {
    if (Date.now() - activeCache.at < 30000) return activeCache.rows;
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT id, title, body, type, starts_at, ends_at FROM public.saas_announcements
              WHERE is_active AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())
              ORDER BY CASE type WHEN 'maintenance' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, starts_at DESC LIMIT 3`
        )
    );
    activeCache = { at: Date.now(), rows: r.rows };
    return r.rows;
}

function invalidateAnnouncements() {
    activeCache.at = 0;
}

async function listAnnouncements() {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT a.*, (a.is_active AND a.starts_at <= now() AND (a.ends_at IS NULL OR a.ends_at > now())) AS live
               FROM public.saas_announcements a ORDER BY a.created_at DESC LIMIT 100`
        )
    );
    return r.rows;
}

function wibInput(v, label) {
    const s = String(v || '').trim();
    if (!s) return null;
    const d = new Date(`${s}:00+07:00`);
    if (Number.isNaN(d.getTime())) throw httpError(`${label} tidak valid`);
    return d;
}

async function saveAnnouncement(id, body, { actorId }) {
    const title = String(body.title || '').trim().slice(0, 140);
    if (!title) throw httpError('Judul pengumuman wajib diisi');
    const text = String(body.body || '').trim().slice(0, 1000);
    const type = TYPES.includes(body.type) ? body.type : 'info';
    const starts = wibInput(body.starts_at, 'Waktu mulai') || new Date();
    const ends = wibInput(body.ends_at, 'Waktu selesai');
    if (ends && ends <= starts) throw httpError('Waktu selesai harus setelah waktu mulai');
    const active = body.is_active === '1';
    const r = await runAsPlatform(() =>
        id
            ? pg().query(
                `UPDATE public.saas_announcements SET title = $2, body = $3, type = $4, starts_at = $5, ends_at = $6, is_active = $7, updated_at = now()
                  WHERE id = $1 RETURNING id`,
                [id, title, text || null, type, starts, ends, active]
            )
            : pg().query(
                `INSERT INTO public.saas_announcements (title, body, type, starts_at, ends_at, is_active, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
                [title, text || null, type, starts, ends, active, actorId || null]
            )
    );
    if (!r.rows[0]) throw httpError('Pengumuman tidak ditemukan', 404);
    invalidateAnnouncements();
    return { id: Number(r.rows[0].id), title, type, starts, ends, active };
}

async function setAnnouncementActive(id, active) {
    const r = await runAsPlatform(() => pg().query('UPDATE public.saas_announcements SET is_active = $2, updated_at = now() WHERE id = $1 RETURNING title', [id, Boolean(active)]));
    if (!r.rows[0]) throw httpError('Pengumuman tidak ditemukan', 404);
    invalidateAnnouncements();
    return r.rows[0].title;
}

// ===== Tiket bantuan =====
function ticketNumber() {
    const d = new Date();
    return `TKT-${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function cleanBody(v) {
    const s = String(v || '').replace(/\r\n/g, '\n').trim().slice(0, 5000);
    if (s.length < 3) throw httpError('Isi pesan minimal 3 karakter');
    return s;
}

/** Sisi tenant — HARUS dipanggil dalam konteks tenant (RLS membatasi ke tenant aktif). */
async function tenantCreateTicket({ subject, category, priority, body, adminId, adminName, attachmentPath = null }) {
    const tenantId = getCurrentTenantId();
    if (!tenantId) throw httpError('Konteks workspace tidak ditemukan', 400);
    const subj = String(subject || '').trim().slice(0, 160);
    if (subj.length < 4) throw httpError('Subjek tiket minimal 4 karakter');
    const msg = cleanBody(body);
    const db = pg();
    return db.transaction(async (tx) => {
        const t = await tx.query(
            `INSERT INTO public.saas_support_tickets (ticket_number, subject, category, priority, created_by_admin_id, created_by_name, last_reply_by, last_reply_at)
             VALUES ($1, $2, $3, $4, $5, $6, 'tenant', now()) RETURNING *`,
            [ticketNumber(), subj, CATEGORIES.includes(category) ? category : 'umum', ['low', 'normal', 'high'].includes(priority) ? priority : 'normal', adminId || null, String(adminName || '').slice(0, 80) || null]
        );
        await tx.query(
            `INSERT INTO public.saas_ticket_messages (ticket_id, author_type, author_id, author_name, body, attachment_path)
             VALUES ($1, 'tenant', $2, $3, $4, $5)`,
            [t.rows[0].id, adminId ? String(adminId) : null, String(adminName || '').slice(0, 80) || null, msg, attachmentPath]
        );
        return t.rows[0];
    });
}

async function tenantListTickets() {
    const r = await pg().query(
        `SELECT k.*, (SELECT count(*)::int FROM public.saas_ticket_messages m WHERE m.ticket_id = k.id) AS messages
           FROM public.saas_support_tickets k ORDER BY (k.status IN ('open', 'in_progress')) DESC, k.updated_at DESC LIMIT 100`
    );
    return r.rows;
}

async function tenantGetTicket(id) {
    const t = await pg().query('SELECT * FROM public.saas_support_tickets WHERE id = $1', [id]);
    if (!t.rows[0]) return null;
    const m = await pg().query('SELECT * FROM public.saas_ticket_messages WHERE ticket_id = $1 ORDER BY created_at, id', [id]);
    return { ticket: t.rows[0], messages: m.rows };
}

async function tenantReply(id, { body, adminId, adminName, attachmentPath = null }) {
    const msg = cleanBody(body);
    return pg().transaction(async (tx) => {
        const t = await tx.query('SELECT id, status FROM public.saas_support_tickets WHERE id = $1 FOR UPDATE', [id]);
        if (!t.rows[0]) throw httpError('Tiket tidak ditemukan', 404);
        if (t.rows[0].status === 'closed') throw httpError('Tiket sudah ditutup. Buat tiket baru bila masih ada kendala.', 409);
        await tx.query(
            `INSERT INTO public.saas_ticket_messages (ticket_id, author_type, author_id, author_name, body, attachment_path)
             VALUES ($1, 'tenant', $2, $3, $4, $5)`,
            [id, adminId ? String(adminId) : null, String(adminName || '').slice(0, 80) || null, msg, attachmentPath]
        );
        await tx.query(
            `UPDATE public.saas_support_tickets SET last_reply_by = 'tenant', last_reply_at = now(), updated_at = now(),
                    status = CASE WHEN status = 'resolved' THEN 'open' ELSE status END WHERE id = $1`,
            [id]
        );
        return true;
    });
}

// ===== Sisi platform =====
async function platformListTickets({ status = '', priority = '', q = '' } = {}) {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT k.*, t.name AS tenant_name, t.slug AS tenant_slug, s.name AS assignee_name,
                    (SELECT count(*)::int FROM public.saas_ticket_messages m WHERE m.ticket_id = k.id) AS messages
               FROM public.saas_support_tickets k
               JOIN public.tenants t ON t.id = k.tenant_id
               LEFT JOIN public.saas_superadmins s ON s.id = k.assigned_to
              WHERE ($1 = '' OR k.status = $1) AND ($2 = '' OR k.priority = $2)
                AND ($3 = '' OR k.subject ILIKE '%' || $3 || '%' OR k.ticket_number ILIKE '%' || $3 || '%' OR t.name ILIKE '%' || $3 || '%')
              ORDER BY (k.status IN ('open', 'in_progress')) DESC,
                       CASE k.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, k.updated_at DESC
              LIMIT 200`,
            [STATUSES.includes(status) ? status : '', PRIORITIES.includes(priority) ? priority : '', String(q || '').slice(0, 80).replace(/[%_\\]/g, (c) => `\\${c}`)]
        )
    );
    return r.rows;
}

async function platformGetTicket(id) {
    return runAsPlatform(async () => {
        const t = await pg().query(
            `SELECT k.*, t.name AS tenant_name, t.slug AS tenant_slug, t.owner_name, t.owner_email, t.owner_phone
               FROM public.saas_support_tickets k JOIN public.tenants t ON t.id = k.tenant_id WHERE k.id = $1`,
            [id]
        );
        if (!t.rows[0]) return null;
        const m = await pg().query('SELECT * FROM public.saas_ticket_messages WHERE ticket_id = $1 ORDER BY created_at, id', [id]);
        return { ticket: t.rows[0], messages: m.rows };
    });
}

async function platformReply(id, { body, superadminId, name, status }) {
    const msg = cleanBody(body);
    const next = STATUSES.includes(status) ? status : 'in_progress';
    return runAsPlatform(() =>
        pg().transaction(async (tx) => {
            const t = await tx.query('SELECT id, tenant_id, ticket_number FROM public.saas_support_tickets WHERE id = $1 FOR UPDATE', [id]);
            if (!t.rows[0]) throw httpError('Tiket tidak ditemukan', 404);
            await tx.query(
                `INSERT INTO public.saas_ticket_messages (ticket_id, tenant_id, author_type, author_id, author_name, body)
                 VALUES ($1, $2, 'platform', $3, $4, $5)`,
                [id, t.rows[0].tenant_id, String(superadminId), String(name || 'Tim MediaTech').slice(0, 80), msg]
            );
            await tx.query(
                `UPDATE public.saas_support_tickets SET last_reply_by = 'platform', last_reply_at = now(), status = $2,
                        assigned_to = COALESCE(assigned_to, $3), updated_at = now() WHERE id = $1`,
                [id, next, superadminId]
            );
            return t.rows[0];
        })
    );
}

async function platformUpdate(id, { status, priority, assignedTo }) {
    const r = await runAsPlatform(() =>
        pg().query(
            `UPDATE public.saas_support_tickets SET
                    status = COALESCE($2, status), priority = COALESCE($3, priority),
                    assigned_to = CASE WHEN $4::bigint = 0 THEN NULL ELSE COALESCE($4::bigint, assigned_to) END, updated_at = now()
              WHERE id = $1 RETURNING id, tenant_id, ticket_number, status, priority`,
            [id, STATUSES.includes(status) ? status : null, PRIORITIES.includes(priority) ? priority : null, assignedTo === undefined || assignedTo === '' ? null : Number(assignedTo) || 0]
        )
    );
    if (!r.rows[0]) throw httpError('Tiket tidak ditemukan', 404);
    return r.rows[0];
}

module.exports = {
    TYPES, CATEGORIES, PRIORITIES, STATUSES,
    activeAnnouncements, invalidateAnnouncements, listAnnouncements, saveAnnouncement, setAnnouncementActive,
    tenantCreateTicket, tenantListTickets, tenantGetTicket, tenantReply,
    platformListTickets, platformGetTicket, platformReply, platformUpdate,
};
