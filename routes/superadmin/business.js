'use strict';

/** Bisnis & monetisasi: paket, kupon promo, invoice & pendapatan. */
const express = require('express');
const path = require('path');
const fs = require('fs');
const sa = require('../../services/saas/superadminService');
const billing = require('../../services/saas/saasBillingService');
const coupons = require('../../services/saas/couponService');
const settings = require('../../services/saas/platformSettingsService');
const notifier = require('../../services/saas/platformNotifier');
const quota = require('../../services/quotaGuardService');
const { runAsPlatform } = require('../../services/tenantContext');
const { INVOICE_META, actor, flash, view, intParam, handle, audit, str, sendCsv } = require('./_shared');

const router = express.Router();

// ===== Paket =====
router.get('/plans', handle(async (req, res) => {
    view(req, res, 'plans', { plans: await sa.listAllPlans(), premium: quota.PREMIUM_FEATURES });
}));

router.get('/plans/new', (req, res) => view(req, res, 'plan-form', {
    plan: { is_active: true, is_public: true, trial_days: require('../../services/saas/platformPolicy').trialDays(), features: {} },
    premium: quota.PREMIUM_FEATURES, error: null,
}));

router.get('/plans/:id/edit', handle(async (req, res, next) => {
    const id = intParam(req);
    const plan = id && (await sa.getPlan(id));
    if (!plan) return next();
    view(req, res, 'plan-form', { plan, premium: quota.PREMIUM_FEATURES, error: null });
}));

async function savePlan(req, res, next, id) {
    try {
        await sa.savePlan(actor(req), id, req.body || {});
        flash(req, 'success', 'Paket disimpan.');
        return res.redirect(303, '/superadmin/plans');
    } catch (err) {
        if (err.status && err.status < 500) {
            const b = req.body || {};
            const features = {};
            for (const k of Object.keys(quota.PREMIUM_FEATURES)) features[k] = b[`feature_${k}`] === '1';
            return view(req, res.status(err.status), 'plan-form', {
                plan: { ...b, id, features, is_active: b.is_active === '1', is_public: b.is_public === '1', is_popular: b.is_popular === '1' },
                premium: quota.PREMIUM_FEATURES,
                error: err.message,
            });
        }
        return next(err);
    }
}
router.post('/plans', (req, res, next) => savePlan(req, res, next, null));
router.post('/plans/:id', (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    return savePlan(req, res, next, id);
});

// ===== Kupon =====
router.get('/coupons', handle(async (req, res) => {
    const plans = await sa.listAllPlans();
    let edit = null;
    if (req.query.edit) edit = await coupons.get(Number.parseInt(req.query.edit, 10) || 0);
    view(req, res, 'coupons', { coupons: await coupons.list(), plans, edit, error: null, values: null });
}));

async function saveCoupon(req, res, id) {
    try {
        const out = await coupons.save(id, req.body || {}, { actorId: req.session.superadminId });
        await audit(req, id ? 'coupon.updated' : 'coupon.created', { target: out.values.code, detail: out.values });
        flash(req, 'success', `Kupon ${out.values.code} disimpan.`);
        return res.redirect(303, '/superadmin/coupons');
    } catch (err) {
        if (!err.status || err.status >= 500) throw err;
        return view(req, res.status(err.status), 'coupons', {
            coupons: await coupons.list(), plans: await sa.listAllPlans(), edit: id ? { id } : null, error: err.message, values: req.body || {},
        });
    }
}
router.post('/coupons', handle((req, res) => saveCoupon(req, res, null), '/superadmin/coupons'));
router.post('/coupons/:id', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    return saveCoupon(req, res, id);
}, '/superadmin/coupons'));
router.post('/coupons/:id/toggle', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    const active = req.body.active === '1';
    const code = await coupons.setActive(id, active);
    await audit(req, active ? 'coupon.activated' : 'coupon.deactivated', { target: code });
    flash(req, 'success', `Kupon ${code} ${active ? 'diaktifkan' : 'dinonaktifkan'}.`);
    res.redirect(303, '/superadmin/coupons');
}, '/superadmin/coupons'));

// ===== Invoice & pendapatan =====
const TABS = {
    waiting: { label: 'Menunggu verifikasi', status: 'waiting_approval' },
    unpaid: { label: 'Belum dibayar', status: 'pending' },
    paid: { label: 'Lunas', status: 'paid' },
    closed: { label: 'Kedaluwarsa / batal', status: ['expired', 'cancelled'] },
    all: { label: 'Semua', status: '' },
};

async function invoiceRows({ status, q, from, to, limit = 300 }) {
    const statuses = Array.isArray(status) ? status : status ? [status] : [];
    const r = await runAsPlatform(() =>
        require('../../services/pgPool').query(
            `SELECT i.*, t.name AS tenant_name, t.slug AS tenant_slug, t.owner_phone, t.owner_email, p.name AS plan_name
               FROM public.saas_invoices i JOIN public.tenants t ON t.id = i.tenant_id LEFT JOIN public.saas_plans p ON p.id = i.plan_id
              WHERE (cardinality($1::text[]) = 0 OR i.status = ANY($1::text[]))
                AND ($2 = '' OR i.invoice_number ILIKE '%' || $2 || '%' OR t.name ILIKE '%' || $2 || '%' OR t.slug ILIKE '%' || $2 || '%')
                AND ($3::date IS NULL OR i.created_at >= $3::date) AND ($4::date IS NULL OR i.created_at < $4::date + 1)
              ORDER BY (i.status = 'waiting_approval') DESC, i.created_at DESC LIMIT $5`,
            [statuses, q.replace(/[%_\\]/g, (c) => `\\${c}`), from, to, limit]
        )
    );
    return r.rows;
}

function dateParam(v) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null;
}

router.get('/invoices', handle(async (req, res) => {
    const tab = TABS[req.query.tab] ? req.query.tab : 'waiting';
    const q = str(req.query.q, 60);
    const from = dateParam(req.query.from);
    const to = dateParam(req.query.to);
    const [rows, counts, totals, tenants, plans] = await Promise.all([
        invoiceRows({ status: TABS[tab].status, q, from, to }),
        runAsPlatform(() => require('../../services/pgPool').query('SELECT status, count(*)::int AS n FROM public.saas_invoices GROUP BY status')),
        runAsPlatform(() => require('../../services/pgPool').query(
            `SELECT COALESCE(sum(amount) FILTER (WHERE status = 'paid' AND paid_at >= date_trunc('month', now())), 0)::numeric AS month_paid,
                    COALESCE(sum(amount) FILTER (WHERE status IN ('pending', 'waiting_approval')), 0)::numeric AS outstanding,
                    COALESCE(sum(discount_amount) FILTER (WHERE status = 'paid'), 0)::numeric AS discounts
               FROM public.saas_invoices`
        )),
        sa.listTenants({ limit: 500 }),
        sa.listAllPlans(),
    ]);
    const c = Object.fromEntries(counts.rows.map((x) => [x.status, x.n]));
    view(req, res, 'invoices', {
        invoices: rows, tab, tabs: TABS, filter: { q, from, to },
        counts: { waiting: c.waiting_approval || 0, unpaid: c.pending || 0, paid: c.paid || 0, closed: (c.expired || 0) + (c.cancelled || 0) },
        totals: totals.rows[0], tenants, plans,
    });
}));

router.get('/invoices/export.csv', handle(async (req, res) => {
    const tab = TABS[req.query.tab] ? req.query.tab : 'paid';
    const rows = await invoiceRows({ status: TABS[tab].status, q: str(req.query.q, 60), from: dateParam(req.query.from), to: dateParam(req.query.to), limit: 20000 });
    await audit(req, 'invoice.exported', { detail: { tab, rows: rows.length } });
    sendCsv(res, `pendapatan-saas-${tab}-${new Date().toISOString().slice(0, 10)}.csv`,
        ['Nomor', 'Workspace', 'Slug', 'Paket', 'Siklus', 'Jenis', 'Subtotal', 'Diskon', 'Kupon', 'PPN', 'Total', 'Status', 'Metode', 'Dibuat', 'Jatuh tempo', 'Dibayar'],
        rows.map((i) => [i.invoice_number, i.tenant_name, i.tenant_slug, i.plan_name, i.billing_cycle, i.kind,
            Number(i.subtotal ?? i.amount), Number(i.discount_amount || 0), i.coupon_code || '', Number(i.tax_amount || 0), Number(i.amount),
            (INVOICE_META[i.status] || {}).label || i.status, i.payment_method || '', i.created_at, i.due_at, i.paid_at]));
}));

router.post('/invoices/manual', handle(async (req, res) => {
    const tenantId = String(req.body.tenantId || '');
    const plan = await sa.getPlan(Number.parseInt(req.body.planId, 10) || 0);
    if (!plan) throw Object.assign(new Error('Pilih paket'), { status: 422 });
    const inv = await billing.createCheckoutInvoice(tenantId, {
        planCode: plan.code, billingCycle: req.body.billingCycle, couponCode: req.body.couponCode, allowPrivatePlan: true, notes: str(req.body.notes, 300) || null,
    }, { actor: 'superadmin', actorId: req.session.superadminId, ip: req.ip });
    flash(req, 'success', `Invoice ${inv.invoice_number} dibuat.`);
    res.redirect(303, '/superadmin/invoices?tab=unpaid');
}, '/superadmin/invoices?tab=unpaid'));

router.post('/invoices/:id/approve', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    const out = await billing.markPaid(id, { method: 'manual_transfer', approvedBy: req.session.superadminId, actorType: 'superadmin', ip: req.ip });
    if (!out.alreadyPaid) {
        const inv = await billing.getInvoice(id);
        notifier.notifyOwner('invoice_paid', inv, {
            subject: `Pembayaran ${inv.invoice_number} diterima`,
            text: `Terima kasih, pembayaran invoice ${inv.invoice_number} untuk workspace ${inv.tenant_name} telah kami terima. Langganan aktif hingga ${new Date(out.periodEnd).toLocaleDateString('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' })}.`,
        }).catch(() => {});
    }
    flash(req, 'success', out.alreadyPaid ? 'Invoice sudah lunas sebelumnya.' : 'Pembayaran disetujui, langganan workspace diaktifkan.');
    res.redirect(303, '/superadmin/invoices?tab=waiting');
}, '/superadmin/invoices'));

router.post('/invoices/:id/reject', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    if (str(req.body.reason).length < 3) throw Object.assign(new Error('Alasan penolakan wajib diisi'), { status: 422 });
    await billing.rejectProof(id, req.body.reason, { approvedBy: req.session.superadminId, ip: req.ip });
    flash(req, 'success', 'Bukti transfer ditolak; workspace dapat mengunggah ulang.');
    res.redirect(303, '/superadmin/invoices?tab=waiting');
}, '/superadmin/invoices'));

router.post('/invoices/:id/cancel', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    await billing.cancelInvoice(id, { actorType: 'superadmin', actorId: req.session.superadminId });
    flash(req, 'success', 'Invoice dibatalkan (kupon di dalamnya dikembalikan).');
    res.redirect(303, '/superadmin/invoices?tab=unpaid');
}, '/superadmin/invoices'));

router.post('/invoices/:id/remind', handle(async (req, res, next) => {
    const id = intParam(req);
    const inv = id && (await billing.getInvoice(id));
    if (!inv) return next();
    if (!['pending', 'waiting_approval'].includes(inv.status)) throw Object.assign(new Error('Invoice tidak dalam status belum dibayar'), { status: 409 });
    const rp = (n) => `Rp${new Intl.NumberFormat('id-ID').format(Math.round(Number(n) || 0))}`;
    const out = await notifier.notifyOwner('invoice_issued', inv, {
        subject: `Pengingat invoice ${inv.invoice_number}`,
        text: `Halo ${inv.owner_name || ''}, invoice ${inv.invoice_number} (paket ${inv.plan_name || '-'}) untuk workspace ${inv.tenant_name} sebesar ${rp(inv.amount)} jatuh tempo ${new Date(inv.due_at).toLocaleDateString('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' })}. Silakan bayar melalui menu Langganan & Kuota di workspace Anda.`,
    });
    await runAsPlatform(() => require('../../services/pgPool').query('UPDATE public.saas_invoices SET reminder_sent_at = now() WHERE id = $1', [id]));
    await audit(req, 'invoice.reminder_sent', { tenantId: inv.tenant_id, target: inv.invoice_number, detail: { email: out.email && out.email.sent, wa: out.wa && out.wa.sent } });
    const parts = [`email ${out.email && out.email.sent ? 'terkirim' : 'gagal/tidak diatur'}`, `WA ${out.wa ? (out.wa.sent ? 'terkirim' : 'gagal/tidak diatur') : 'dimatikan'}`];
    flash(req, out.email.sent || (out.wa && out.wa.sent) ? 'success' : 'warning', `Pengingat ${inv.invoice_number}: ${parts.join(', ')}.`);
    res.redirect(303, '/superadmin/invoices?tab=unpaid');
}, '/superadmin/invoices'));

router.get('/invoices/:id/proof', handle(async (req, res, next) => {
    const id = intParam(req);
    const inv = id && (await billing.getInvoice(id));
    if (!inv || !inv.proof_path) return next();
    const { PROOF_DIR } = require('../adminSubscription');
    const rel = String(inv.proof_path);
    if (!rel.startsWith(`${PROOF_DIR}/`)) return next();
    const abs = require('../../services/saas/tenantStorage').resolvePath(rel, { tenant: { id: inv.tenant_id } });
    if (!fs.existsSync(abs)) return next();
    const types = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };
    const type = types[path.extname(abs).toLowerCase()];
    if (!type) return next();
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Disposition', `inline; filename="bukti-${inv.invoice_number}${path.extname(abs)}"`);
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(abs).pipe(res);
}));

router.get('/invoices/:id/pdf', handle(async (req, res, next) => {
    const id = intParam(req);
    const inv = id && (await billing.getInvoice(id));
    if (!inv) return next();
    const s = await settings.getAll();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${inv.invoice_number}.pdf"`);
    billing.renderInvoicePdf(inv, { bankAccounts: Array.isArray(s.bank_accounts) ? s.bank_accounts : [] }, res);
}));

module.exports = router;
