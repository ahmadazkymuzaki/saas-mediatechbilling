'use strict';

/**
 * Billing langganan SaaS (platform → ISP): invoice paket, transfer manual + bukti, checkout Midtrans platform,
 * persetujuan superadmin, dan aktivasi periode langganan.
 *
 * Aturan penting:
 *  - Status invoice "paid" dan perpanjangan tenant HANYA diubah di sini, dalam runAsPlatform + transaksi
 *    dengan kunci baris (FOR UPDATE) sehingga webhook ganda / klik ganda tidak memperpanjang dua kali.
 *  - Tidak ada prorata: upgrade/downgrade berlaku sejak pembayaran; perpanjangan paket yang sama ditambahkan
 *    di ujung periode berjalan; pembayaran saat uji coba dimulai setelah uji coba berakhir.
 */
const crypto = require('crypto');
const logger = require('../../config/logger');
const { runAsPlatform } = require('../tenantContext');
const platformSettings = require('./platformSettingsService');
const platformAuth = require('./platformAuthService');

const OPEN_STATUSES = ['pending', 'waiting_approval'];

class BillingError extends Error {
    constructor(message, status = 400, code = 'SAAS_BILLING_ERROR') {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function pg() {
    return require('../pgPool');
}

function invalidateCaches(tenantId) {
    try { require('../../middleware/tenantResolver').invalidate(); } catch (_) { /* opsional */ }
    try { require('../quotaGuardService').invalidate(tenantId); } catch (_) { /* opsional */ }
    try { require('./saasWorkerOrchestrator')._resetTenantCache(); } catch (_) { /* opsional */ }
}

function newInvoiceNumber() {
    const d = new Date();
    const ym = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    return `SAAS-${ym}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function priceFor(plan, cycle) {
    return Number(cycle === 'yearly' ? plan.price_yearly : plan.price_monthly);
}

function kindFor(tenant, currentPlan, targetPlan) {
    if (tenant.status === 'trial' || !currentPlan) return 'new';
    if (Number(currentPlan.id) === Number(targetPlan.id)) return 'renewal';
    return Number(targetPlan.price_monthly) > Number(currentPlan.price_monthly) ? 'upgrade' : 'downgrade';
}

async function loadTenant(q, tenantId, lock = false) {
    const r = await q(
        `SELECT id, slug, name, owner_name, owner_email, owner_phone, plan_id, billing_cycle, status, trial_ends_at, current_period_end, is_default
           FROM public.tenants WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`,
        [tenantId]
    );
    return r.rows[0] || null;
}

async function listPlans({ includePrivate = false } = {}) {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT * FROM public.saas_plans WHERE is_active ${includePrivate ? '' : 'AND is_public'} ORDER BY sort_order, price_monthly`
        )
    );
    return r.rows;
}

/**
 * Buat (atau pakai ulang) invoice terbuka untuk paket + siklus tertentu.
 * @returns {Promise<object>} baris saas_invoices
 */
async function createCheckoutInvoice(tenantId, { planCode, billingCycle, couponCode = '', allowPrivatePlan = false, notes = null }, { actor = 'tenant_admin', actorId = null, ip = null } = {}) {
    const cycle = billingCycle === 'yearly' ? 'yearly' : 'monthly';
    const db = pg();
    const coupons = require('./couponService');
    const code = coupons.normalizeCode(couponCode);
    const settings = await platformSettings.getAll();
    const dueDays = Math.min(60, Math.max(1, Number(settings.invoice_due_days) || 7));
    const inv = await runAsPlatform(() =>
        db.transaction(async (tx) => {
            const tenant = await loadTenant(tx.query, tenantId, true);
            if (!tenant) throw new BillingError('Workspace tidak ditemukan', 404);
            if (tenant.status === 'cancelled') throw new BillingError('Workspace sudah dibatalkan. Hubungi tim MediaTech Billing.', 409);
            const planRes = await tx.query(`SELECT * FROM public.saas_plans WHERE code = $1 AND is_active ${allowPrivatePlan ? '' : 'AND is_public'}`, [String(planCode || '')]);
            const plan = planRes.rows[0];
            if (!plan) throw new BillingError('Paket tidak tersedia', 422);
            const amount = priceFor(plan, cycle);
            if (!(amount > 0)) throw new BillingError('Paket ini tidak memerlukan pembayaran. Hubungi tim kami untuk aktivasi.', 422);

            const open = await tx.query(
                `SELECT * FROM public.saas_invoices WHERE tenant_id = $1 AND plan_id = $2 AND billing_cycle = $3
                    AND status = ANY($4::text[]) AND COALESCE(subtotal, amount) = $5 AND coupon_code IS NOT DISTINCT FROM $6
                  ORDER BY created_at DESC LIMIT 1`,
                [tenantId, plan.id, cycle, OPEN_STATUSES, amount, code || null]
            );
            if (open.rows[0]) return open.rows[0];

            // Invoice "pending" lain untuk workspace ini tidak relevan lagi (ganti pilihan paket); kupon di dalamnya dilepas.
            await tx.query(
                "UPDATE public.saas_invoices SET status = 'cancelled', notes = COALESCE(notes || ' · ', '') || 'Diganti pilihan paket lain', updated_at = now() WHERE tenant_id = $1 AND status = 'pending'",
                [tenantId]
            );
            await coupons.releaseForClosedInvoices(tx, tenantId);
            let coupon = null;
            let discount = 0;
            if (code) ({ coupon, discount } = await coupons.reserve(tx, { code, planId: plan.id, cycle, tenantId, amount }));
            const taxPercent = require('./platformPolicy').ppnPercent();
            const net = Math.max(0, amount - discount);
            const tax = Math.round((net * taxPercent) / 100);
            const total = net + tax;
            const currentPlan = tenant.plan_id
                ? (await tx.query('SELECT id, price_monthly FROM public.saas_plans WHERE id = $1', [tenant.plan_id])).rows[0]
                : null;
            const kind = kindFor(tenant, currentPlan, plan);
            const ins = await tx.query(
                `INSERT INTO public.saas_invoices (tenant_id, invoice_number, kind, plan_id, billing_cycle, subtotal, discount_amount, tax_percent, tax_amount, amount,
                                                  coupon_id, coupon_code, status, due_at, notes, created_by_superadmin)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'pending', now() + make_interval(days => $13::int), $14, $15) RETURNING *`,
                [tenantId, newInvoiceNumber(), kind, plan.id, cycle, amount, discount, taxPercent, tax, total, coupon ? coupon.id : null, coupon ? coupon.code : null,
                    dueDays, notes ? String(notes).slice(0, 300) : null, actor === 'superadmin' ? actorId : null]
            );
            if (coupon) {
                await coupons.attachInvoice(tx, { couponId: coupon.id, tenantId, invoiceId: ins.rows[0].id, discount });
                await tx.query('UPDATE public.tenants SET pending_coupon_code = NULL WHERE id = $1 AND pending_coupon_code = $2', [tenantId, coupon.code]);
            }
            await platformAuth.auditPlatform({
                actorType: actor, actorId, tenantId, action: 'invoice.created', target: ins.rows[0].invoice_number,
                detail: { plan: plan.code, cycle, subtotal: amount, discount, tax, amount: total, coupon: coupon ? coupon.code : null, kind }, ip,
            });
            return ins.rows[0];
        })
    );
    // Diskon 100%: tidak ada yang perlu dibayar → langsung lunas (tercatat sebagai pembayaran kupon).
    if (inv.status === 'pending' && Number(inv.amount) === 0 && inv.coupon_id) {
        const paid = await markPaid(inv.id, { method: 'coupon', reference: inv.coupon_code, approvedBy: actor === 'superadmin' ? actorId : null, actorType: actor, ip });
        return paid.invoice;
    }
    return inv;
}

async function listInvoices(tenantId, { limit = 50 } = {}) {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT i.*, p.name AS plan_name, p.code AS plan_code FROM public.saas_invoices i
               LEFT JOIN public.saas_plans p ON p.id = i.plan_id
              WHERE i.tenant_id = $1 ORDER BY i.created_at DESC LIMIT $2`,
            [tenantId, Math.min(200, limit)]
        )
    );
    return r.rows;
}

async function getInvoice(invoiceId, tenantId = null) {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT i.*, p.name AS plan_name, p.code AS plan_code, t.name AS tenant_name, t.slug AS tenant_slug,
                    t.owner_name, t.owner_email, t.owner_phone
               FROM public.saas_invoices i
               JOIN public.tenants t ON t.id = i.tenant_id
               LEFT JOIN public.saas_plans p ON p.id = i.plan_id
              WHERE i.id = $1 AND ($2::uuid IS NULL OR i.tenant_id = $2::uuid)`,
            [invoiceId, tenantId]
        )
    );
    return r.rows[0] || null;
}

/** Bukti transfer manual diunggah → menunggu persetujuan superadmin. */
async function submitManualProof(tenantId, invoiceId, proofRelPath, { actorId = null, ip = null, note = '' } = {}) {
    const r = await runAsPlatform(() =>
        pg().query(
            `UPDATE public.saas_invoices
                SET status = 'waiting_approval', payment_method = 'manual_transfer', proof_path = $3,
                    notes = NULLIF($4, ''), updated_at = now()
              WHERE id = $1 AND tenant_id = $2 AND status = ANY($5::text[]) RETURNING invoice_number`,
            [invoiceId, tenantId, proofRelPath, String(note || '').slice(0, 300), OPEN_STATUSES]
        )
    );
    if (!r.rows[0]) throw new BillingError('Invoice tidak ditemukan atau sudah diproses', 404);
    await platformAuth.auditPlatform({ actorType: 'tenant_admin', actorId, tenantId, action: 'invoice.proof_submitted', target: r.rows[0].invoice_number, ip });
    return true;
}

/**
 * Tandai lunas + aktifkan periode langganan (idempoten).
 * @returns {Promise<{alreadyPaid: boolean, invoice: object, periodEnd?: Date}>}
 */
async function markPaid(invoiceId, { method = 'manual_transfer', reference = null, approvedBy = null, actorType = 'superadmin', ip = null } = {}) {
    const db = pg();
    const out = await runAsPlatform(() =>
        db.transaction(async (tx) => {
            const invRes = await tx.query('SELECT * FROM public.saas_invoices WHERE id = $1 FOR UPDATE', [invoiceId]);
            const inv = invRes.rows[0];
            if (!inv) throw new BillingError('Invoice tidak ditemukan', 404);
            if (inv.status === 'paid') return { alreadyPaid: true, invoice: inv };
            if (inv.status === 'cancelled') throw new BillingError('Invoice sudah dibatalkan', 409);
            const tenant = await loadTenant(tx.query, inv.tenant_id, true);
            if (!tenant) throw new BillingError('Workspace tidak ditemukan', 404);

            const now = new Date();
            let base = now;
            const samePlan = tenant.plan_id && Number(tenant.plan_id) === Number(inv.plan_id);
            if (tenant.status === 'trial' && tenant.trial_ends_at && new Date(tenant.trial_ends_at) > now) base = new Date(tenant.trial_ends_at);
            else if (samePlan && tenant.current_period_end && new Date(tenant.current_period_end) > now) base = new Date(tenant.current_period_end);
            const per = await tx.query(
                `SELECT $1::timestamptz AS start, $1::timestamptz + CASE WHEN $2 = 'yearly' THEN interval '1 year' ELSE interval '1 month' END AS "end"`,
                [base.toISOString(), inv.billing_cycle]
            );
            const { start, end } = per.rows[0];

            const upd = await tx.query(
                `UPDATE public.saas_invoices SET status = 'paid', paid_at = now(), payment_method = COALESCE($2, payment_method),
                        gateway_reference = COALESCE($3, gateway_reference), approved_by = $4, period_start = $5, period_end = $6, updated_at = now()
                  WHERE id = $1 RETURNING *`,
                [invoiceId, method, reference, approvedBy, start, end]
            );
            await tx.query(
                `UPDATE public.tenants SET plan_id = $2, billing_cycle = $3, status = 'active', current_period_end = $4,
                        suspended_at = NULL, suspend_reason = NULL, updated_at = now()
                  WHERE id = $1`,
                [tenant.id, inv.plan_id, inv.billing_cycle, end]
            );
            await tx.query(
                "UPDATE public.saas_invoices SET status = 'cancelled', notes = COALESCE(notes || ' · ', '') || 'Digantikan pembayaran ' || $2, updated_at = now() WHERE tenant_id = $1 AND status = 'pending' AND id <> $3",
                [tenant.id, inv.invoice_number, invoiceId]
            );
            const coupons = require('./couponService');
            await coupons.markApplied(tx, invoiceId);
            await coupons.releaseForClosedInvoices(tx, tenant.id);
            await tx.query(
                `INSERT INTO public.saas_audit_logs (actor_type, actor_id, tenant_id, action, target, detail, ip_address)
                 VALUES ($1, $2, $3, 'invoice.paid', $4, $5::jsonb, $6)`,
                [actorType, approvedBy ? String(approvedBy) : null, tenant.id, inv.invoice_number,
                    JSON.stringify({ method, amount: Number(inv.amount), period_end: end }), ip]
            );
            return { alreadyPaid: false, invoice: upd.rows[0], periodEnd: end };
        })
    );
    if (!out.alreadyPaid) invalidateCaches(out.invoice.tenant_id);
    return out;
}

/** Tolak bukti transfer → invoice kembali "pending" agar tenant dapat mengunggah ulang. */
async function rejectProof(invoiceId, reason, { approvedBy = null, ip = null } = {}) {
    const r = await runAsPlatform(() =>
        pg().query(
            `UPDATE public.saas_invoices SET status = 'pending', notes = $2, updated_at = now()
              WHERE id = $1 AND status = 'waiting_approval' RETURNING tenant_id, invoice_number`,
            [invoiceId, `Bukti ditolak: ${String(reason || 'tidak sesuai').slice(0, 250)}`]
        )
    );
    if (!r.rows[0]) throw new BillingError('Invoice tidak sedang menunggu persetujuan', 409);
    await platformAuth.auditPlatform({ actorType: 'superadmin', actorId: approvedBy, tenantId: r.rows[0].tenant_id, action: 'invoice.proof_rejected', target: r.rows[0].invoice_number, detail: { reason }, ip });
    return true;
}

async function cancelInvoice(invoiceId, { tenantId = null, actorType = 'superadmin', actorId = null } = {}) {
    const r = await runAsPlatform(() =>
        pg().transaction(async (tx) => {
            const out = await tx.query(
                `UPDATE public.saas_invoices SET status = 'cancelled', updated_at = now()
                  WHERE id = $1 AND status = 'pending' AND ($2::uuid IS NULL OR tenant_id = $2::uuid) RETURNING tenant_id, invoice_number`,
                [invoiceId, tenantId]
            );
            if (out.rows[0]) await require('./couponService').releaseForClosedInvoices(tx, out.rows[0].tenant_id);
            return out;
        })
    );
    if (!r.rows[0]) throw new BillingError('Invoice tidak dapat dibatalkan', 409);
    await platformAuth.auditPlatform({ actorType, actorId, tenantId: r.rows[0].tenant_id, action: 'invoice.cancelled', target: r.rows[0].invoice_number });
    return true;
}

// ===== Midtrans (kredensial platform) =====
async function midtransGateway() {
    const cfg = await platformSettings.midtransConfig();
    if (!cfg) return null;
    const { MidtransGateway } = require('../../config/paymentGateway');
    return new MidtransGateway(cfg);
}

async function midtransAvailable() {
    return Boolean(await platformSettings.midtransConfig());
}

/** Buat transaksi Snap untuk invoice; finishUrl = halaman langganan workspace. */
async function startMidtransCheckout(tenantId, invoiceId, { finishUrl }) {
    const inv = await getInvoice(invoiceId, tenantId);
    if (!inv || !OPEN_STATUSES.includes(inv.status)) throw new BillingError('Invoice tidak dapat dibayar', 409);
    if (inv.gateway === 'midtrans' && inv.payment_url && inv.status === 'pending') return inv.payment_url;
    const gw = await midtransGateway();
    if (!gw) throw new BillingError('Pembayaran online belum diaktifkan. Gunakan transfer manual.', 409);
    const orderId = `${inv.invoice_number}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const amount = Math.round(Number(inv.amount));
    const email = inv.owner_email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inv.owner_email) ? inv.owner_email : undefined;
    const trx = await gw.snap.createTransaction({
        transaction_details: { order_id: orderId, gross_amount: amount },
        customer_details: { first_name: String(inv.owner_name || inv.tenant_name).slice(0, 50), phone: inv.owner_phone || '', ...(email ? { email } : {}) },
        item_details: [{ id: inv.plan_code || 'PLAN', price: amount, quantity: 1, name: `Langganan ${inv.plan_name || ''} (${inv.billing_cycle === 'yearly' ? 'tahunan' : 'bulanan'})`.slice(0, 50) }],
        callbacks: { finish: finishUrl },
    });
    await runAsPlatform(() =>
        pg().query(
            `UPDATE public.saas_invoices SET gateway = 'midtrans', gateway_reference = $2, payment_url = $3, payment_method = 'midtrans', updated_at = now()
              WHERE id = $1`,
            [invoiceId, orderId, trx.redirect_url]
        )
    );
    return trx.redirect_url;
}

/** Webhook Midtrans platform. Tanda tangan diverifikasi oleh MidtransGateway.handleWebhook. */
async function handleMidtransWebhook(payload, { ip = null } = {}) {
    const gw = await midtransGateway();
    if (!gw) throw new BillingError('Midtrans platform belum dikonfigurasi', 503);
    const result = await gw.handleWebhook(payload); // melempar bila tanda tangan tidak valid
    const r = await runAsPlatform(() =>
        pg().query("SELECT id, amount, status FROM public.saas_invoices WHERE gateway = 'midtrans' AND gateway_reference = $1", [String(payload.order_id)])
    );
    const inv = r.rows[0];
    if (!inv) return { handled: false, reason: 'invoice tidak dikenal' };
    if (result.status !== 'success') return { handled: true, status: result.status };
    if (Math.round(Number(payload.gross_amount)) !== Math.round(Number(inv.amount))) {
        logger.error(`[SAAS-BILLING] Nominal webhook tidak cocok untuk invoice #${inv.id}`);
        return { handled: false, reason: 'nominal tidak cocok' };
    }
    const paid = await markPaid(inv.id, { method: 'midtrans', reference: String(payload.order_id), actorType: 'system', ip });
    return { handled: true, status: 'success', alreadyPaid: paid.alreadyPaid };
}

// ===== PDF invoice =====
function renderInvoicePdf(inv, { bankAccounts = [] } = {}, stream) {
    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Invoice ${inv.invoice_number}` } });
    doc.pipe(stream);
    const rp = (n) => `Rp ${new Intl.NumberFormat('id-ID').format(Math.round(Number(n) || 0))}`;
    const dt = (d) => (d ? new Date(d).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }) : '-');
    const statusLabel = { pending: 'BELUM DIBAYAR', waiting_approval: 'MENUNGGU VERIFIKASI', paid: 'LUNAS', cancelled: 'DIBATALKAN', expired: 'KEDALUWARSA' }[inv.status] || inv.status;

    doc.fontSize(20).fillColor('#312e81').text('MediaTech Billing', { continued: false });
    doc.fontSize(9).fillColor('#64748b').text('Langganan platform billing & NOC ISP');
    doc.moveDown(1.5);
    doc.fontSize(16).fillColor('#0f172a').text('INVOICE');
    doc.fontSize(10).fillColor('#334155')
        .text(`Nomor: ${inv.invoice_number}`)
        .text(`Tanggal: ${dt(inv.created_at)}`)
        .text(`Jatuh tempo: ${dt(inv.due_at)}`)
        .text(`Status: ${statusLabel}`);
    doc.moveDown();
    doc.fontSize(11).fillColor('#0f172a').text('Ditagihkan kepada');
    doc.fontSize(10).fillColor('#334155').text(inv.tenant_name).text(`Workspace: ${inv.tenant_slug}`);
    if (inv.owner_name) doc.text(inv.owner_name);
    if (inv.owner_email) doc.text(inv.owner_email);
    doc.moveDown(1.5);

    const top = doc.y;
    doc.rect(50, top, 495, 22).fill('#eef2ff');
    doc.fillColor('#312e81').fontSize(10).text('Deskripsi', 60, top + 6).text('Jumlah', 400, top + 6, { width: 135, align: 'right' });
    const cycle = inv.billing_cycle === 'yearly' ? 'Tahunan' : 'Bulanan';
    const kind = { new: 'Langganan baru', renewal: 'Perpanjangan', upgrade: 'Upgrade paket', downgrade: 'Downgrade paket' }[inv.kind] || inv.kind;
    doc.fillColor('#0f172a').text(`${kind} — Paket ${inv.plan_name || '-'} (${cycle})`, 60, top + 32, { width: 330 })
        .text(rp(inv.subtotal !== null && inv.subtotal !== undefined ? inv.subtotal : inv.amount), 400, top + 32, { width: 135, align: 'right' });
    if (inv.period_start && inv.period_end) {
        doc.fillColor('#64748b').fontSize(9).text(`Periode ${dt(inv.period_start)} – ${dt(inv.period_end)}`, 60, top + 48);
    }
    let y = top + 70;
    const extra = [];
    if (Number(inv.discount_amount) > 0) extra.push([`Diskon kupon ${inv.coupon_code || ''}`.trim(), `− ${rp(inv.discount_amount)}`]);
    if (Number(inv.tax_amount) > 0) extra.push([`PPN ${Number(inv.tax_percent)}%`, rp(inv.tax_amount)]);
    extra.forEach(([label, val]) => {
        doc.fontSize(10).fillColor('#334155').text(label, 60, y + 6).text(val, 400, y + 6, { width: 135, align: 'right' });
        y += 20;
    });
    doc.moveTo(50, y).lineTo(545, y).strokeColor('#e2e8f0').stroke();
    doc.fontSize(12).fillColor('#0f172a').text('Total', 60, y + 10).text(rp(inv.amount), 400, y + 10, { width: 135, align: 'right' });
    doc.moveDown(3);
    doc.x = 50;
    if (inv.status === 'paid') {
        doc.fontSize(10).fillColor('#059669').text(`Dibayar pada ${dt(inv.paid_at)} via ${inv.payment_method === 'midtrans' ? 'pembayaran online' : 'transfer bank'}.`);
    } else if (bankAccounts.length) {
        doc.fontSize(10).fillColor('#0f172a').text('Pembayaran transfer ke:');
        bankAccounts.forEach((b) => doc.fillColor('#334155').text(`${b.bank} · ${b.number} · a.n. ${b.holder}`));
        doc.fillColor('#64748b').fontSize(9).text('Unggah bukti transfer di menu Langganan & Kuota pada workspace Anda.');
    }
    doc.end();
}

module.exports = {
    listPlans,
    createCheckoutInvoice,
    listInvoices,
    getInvoice,
    submitManualProof,
    markPaid,
    rejectProof,
    cancelInvoice,
    midtransAvailable,
    startMidtransCheckout,
    handleMidtransWebhook,
    renderInvoicePdf,
    BillingError,
    OPEN_STATUSES,
};
