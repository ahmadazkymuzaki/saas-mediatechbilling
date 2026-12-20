'use strict';

/**
 * Kupon promo langganan SaaS.
 *  - Satu kupon maksimal sekali per workspace (redemption non-released unik per coupon+tenant).
 *  - used_count dinaikkan saat invoice berkupon dibuat (baris kupon dikunci FOR UPDATE → max_uses tidak terlampaui),
 *    dan diturunkan lagi bila invoice tersebut dibatalkan/kedaluwarsa sebelum lunas (releaseForClosedInvoices).
 */
const { runAsPlatform } = require('../tenantContext');

const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;

function pg() {
    return require('../pgPool');
}

class CouponError extends Error {
    constructor(message, status = 422) {
        super(message);
        this.status = status;
        this.code = 'SAAS_COUPON_INVALID';
    }
}

function normalizeCode(code) {
    return String(code || '').trim().toUpperCase().slice(0, 40);
}

function discountFor(coupon, amount) {
    const base = Number(amount) || 0;
    const raw = coupon.discount_type === 'percent' ? (base * Number(coupon.discount_value)) / 100 : Number(coupon.discount_value);
    return Math.max(0, Math.min(base, Math.round(raw)));
}

/** Validasi kupon terhadap paket/siklus/workspace. `q` = query fn (transaksi bila lock). */
async function check(q, { code, planId, cycle, tenantId, lock = false }) {
    const c = normalizeCode(code);
    if (!CODE_RE.test(c)) throw new CouponError('Format kode kupon tidak valid');
    const r = await q(`SELECT * FROM public.saas_coupons WHERE code = $1 ${lock ? 'FOR UPDATE' : ''}`, [c]);
    const coupon = r.rows[0];
    if (!coupon || !coupon.is_active) throw new CouponError('Kode kupon tidak ditemukan atau tidak aktif');
    if (coupon.expires_at && new Date(coupon.expires_at) <= new Date()) throw new CouponError('Kupon sudah kedaluwarsa');
    if (coupon.max_uses !== null && Number(coupon.used_count) >= Number(coupon.max_uses)) throw new CouponError('Kuota pemakaian kupon sudah habis');
    if (planId && Array.isArray(coupon.plan_ids) && coupon.plan_ids.length && !coupon.plan_ids.map(Number).includes(Number(planId))) {
        throw new CouponError('Kupon tidak berlaku untuk paket ini');
    }
    if (cycle && coupon.billing_cycle && coupon.billing_cycle !== cycle) {
        throw new CouponError(`Kupon hanya berlaku untuk siklus ${coupon.billing_cycle === 'yearly' ? 'tahunan' : 'bulanan'}`);
    }
    if (tenantId) {
        const used = await q(
            `SELECT r.status, i.status AS invoice_status FROM public.saas_coupon_redemptions r
               LEFT JOIN public.saas_invoices i ON i.id = r.invoice_id
              WHERE r.coupon_id = $1 AND r.tenant_id = $2 AND r.status <> 'released'`,
            [coupon.id, tenantId]
        );
        if (used.rows.some((x) => x.status === 'applied')) throw new CouponError('Kupon ini sudah pernah dipakai workspace Anda');
        if (used.rows.length) throw new CouponError('Kupon ini sedang dipakai pada invoice lain yang belum dibayar', 409);
    }
    return coupon;
}

/** Validasi ringan tanpa lock (formulir registrasi / pratinjau). */
async function validate({ code, planId = null, cycle = null, tenantId = null }) {
    return runAsPlatform(() => check((sql, p) => pg().query(sql, p), { code, planId, cycle, tenantId }));
}

/** Pesan kupon dalam transaksi pembuatan invoice. @returns {{coupon, discount}} */
async function reserve(tx, { code, planId, cycle, tenantId, amount }) {
    const coupon = await check(tx.query, { code, planId, cycle, tenantId, lock: true });
    const discount = discountFor(coupon, amount);
    await tx.query('UPDATE public.saas_coupons SET used_count = used_count + 1, updated_at = now() WHERE id = $1', [coupon.id]);
    return { coupon, discount };
}

async function attachInvoice(tx, { couponId, tenantId, invoiceId, discount }) {
    await tx.query(
        `INSERT INTO public.saas_coupon_redemptions (coupon_id, tenant_id, invoice_id, discount_amount, status)
         VALUES ($1, $2, $3, $4, 'reserved')`,
        [couponId, tenantId, invoiceId, discount]
    );
}

/** Lepas reservasi kupon dari invoice tenant yang sudah dibatalkan/kedaluwarsa (kembalikan kuota). */
async function releaseForClosedInvoices(tx, tenantId) {
    await tx.query(
        `WITH rel AS (
             UPDATE public.saas_coupon_redemptions r SET status = 'released', updated_at = now()
               FROM public.saas_invoices i
              WHERE r.invoice_id = i.id AND r.status = 'reserved' AND r.tenant_id = $1 AND i.status IN ('cancelled', 'expired')
          RETURNING r.coupon_id)
         UPDATE public.saas_coupons c SET used_count = GREATEST(0, c.used_count - x.n), updated_at = now()
           FROM (SELECT coupon_id, count(*)::int AS n FROM rel GROUP BY coupon_id) x
          WHERE c.id = x.coupon_id`,
        [tenantId]
    );
}

async function markApplied(tx, invoiceId) {
    await tx.query("UPDATE public.saas_coupon_redemptions SET status = 'applied', updated_at = now() WHERE invoice_id = $1 AND status = 'reserved'", [invoiceId]);
}

// ===== CRUD (panel superadmin) =====
async function list() {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT c.*, (SELECT count(*)::int FROM public.saas_coupon_redemptions r WHERE r.coupon_id = c.id AND r.status = 'applied') AS applied_count,
                    (SELECT COALESCE(sum(r.discount_amount), 0) FROM public.saas_coupon_redemptions r WHERE r.coupon_id = c.id AND r.status = 'applied') AS total_discount
               FROM public.saas_coupons c ORDER BY c.is_active DESC, c.created_at DESC`
        )
    );
    return r.rows;
}

async function get(id) {
    const r = await runAsPlatform(() => pg().query('SELECT * FROM public.saas_coupons WHERE id = $1', [id]));
    return r.rows[0] || null;
}

function parse(body, validPlanIds) {
    const code = normalizeCode(body.code);
    if (!CODE_RE.test(code)) throw new CouponError('Kode 3–32 karakter: huruf besar, angka, - atau _ (diawali huruf/angka)');
    const type = body.discount_type === 'fixed' ? 'fixed' : 'percent';
    const value = Number(String(body.discount_value || '').replace(/[^\d.]/g, ''));
    if (!(value > 0)) throw new CouponError('Nilai diskon wajib lebih dari 0');
    if (type === 'percent' && value > 100) throw new CouponError('Diskon persen maksimal 100');
    const maxUses = String(body.max_uses || '').trim() === '' ? null : Number.parseInt(body.max_uses, 10);
    if (maxUses !== null && !(maxUses > 0)) throw new CouponError('Batas pemakaian harus angka positif atau kosong (tanpa batas)');
    let expires = null;
    if (String(body.expires_at || '').trim()) {
        // input datetime-local (WIB) → simpan sebagai timestamptz
        const d = new Date(`${String(body.expires_at).trim()}:00+07:00`);
        if (Number.isNaN(d.getTime())) throw new CouponError('Tanggal kedaluwarsa tidak valid');
        expires = d;
    }
    const plans = [].concat(body.plan_ids || []).map((x) => Number.parseInt(x, 10)).filter((x) => validPlanIds.includes(x));
    return {
        code,
        description: String(body.description || '').trim().slice(0, 200) || null,
        type,
        value,
        maxUses,
        plans,
        cycle: ['monthly', 'yearly'].includes(body.billing_cycle) ? body.billing_cycle : null,
        expires,
        active: body.is_active === '1',
    };
}

async function save(id, body, { actorId }) {
    const plans = await runAsPlatform(() => pg().query('SELECT id FROM public.saas_plans'));
    const v = parse(body, plans.rows.map((p) => Number(p.id)));
    return runAsPlatform(async () => {
        try {
            if (id) {
                const r = await pg().query(
                    `UPDATE public.saas_coupons SET code = $2, description = $3, discount_type = $4, discount_value = $5, max_uses = $6,
                            plan_ids = $7, billing_cycle = $8, expires_at = $9, is_active = $10, updated_at = now()
                      WHERE id = $1 RETURNING id`,
                    [id, v.code, v.description, v.type, v.value, v.maxUses, v.plans, v.cycle, v.expires, v.active]
                );
                if (!r.rows[0]) throw new CouponError('Kupon tidak ditemukan', 404);
                return { id, values: v };
            }
            const r = await pg().query(
                `INSERT INTO public.saas_coupons (code, description, discount_type, discount_value, max_uses, plan_ids, billing_cycle, expires_at, is_active, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
                [v.code, v.description, v.type, v.value, v.maxUses, v.plans, v.cycle, v.expires, v.active, actorId || null]
            );
            return { id: Number(r.rows[0].id), values: v };
        } catch (err) {
            if (err.pgCode === '23505' || err.code === '23505') throw new CouponError('Kode kupon sudah dipakai', 409);
            throw err;
        }
    });
}

async function setActive(id, active) {
    const r = await runAsPlatform(() => pg().query('UPDATE public.saas_coupons SET is_active = $2, updated_at = now() WHERE id = $1 RETURNING code', [id, Boolean(active)]));
    if (!r.rows[0]) throw new CouponError('Kupon tidak ditemukan', 404);
    return r.rows[0].code;
}

module.exports = { CouponError, CODE_RE, normalizeCode, discountFor, validate, reserve, attachInvoice, releaseForClosedInvoices, markApplied, list, get, save, setActive };
