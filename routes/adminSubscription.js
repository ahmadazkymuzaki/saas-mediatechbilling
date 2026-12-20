'use strict';

/**
 * /admin/subscription — langganan & kuota workspace (mode SaaS).
 * Tetap bisa dibuka saat tenant suspended/expired (tenantStatusGate mengarahkan admin ke sini).
 *  - GET  /                          status, kuota, pilihan paket, riwayat invoice, custom domain
 *  - POST /checkout                  buat invoice paket (transfer manual / Midtrans platform)
 *  - POST /invoices/:id/proof        unggah bukti transfer → menunggu verifikasi superadmin
 *  - POST /invoices/:id/pay-online   bayar invoice lewat Midtrans platform
 *  - POST /invoices/:id/cancel       batalkan invoice yang belum dibayar
 *  - GET  /invoices/:id/pdf          unduh invoice PDF
 *  - POST /domains, /domains/:id/verify, /domains/:id/delete   custom domain (fitur paket)
 * Mutasi hanya untuk admin ber-role super_admin (pemilik workspace). Mode lama (SQLite): 404.
 */
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const router = express.Router();
const logger = require('../config/logger');
const quota = require('../services/quotaGuardService');
const { getVersionInfo, getVersionBadge } = require('../config/version-utils');

const STATUS_META = {
    trial: { label: 'Masa Uji Coba', tone: 'info' },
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
const PROOF_DIR = 'private_uploads/saas-proofs';
const PROOF_TYPES = {
    'image/jpeg': { ext: '.jpg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    'image/png': { ext: '.png', magic: (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
    'image/webp': { ext: '.webp', magic: (b) => b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP' },
    'application/pdf': { ext: '.pdf', magic: (b) => b.slice(0, 5).toString('latin1') === '%PDF-' },
};
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => cb(null, Boolean(PROOF_TYPES[file.mimetype])),
});

function billing() {
    return require('../services/saas/saasBillingService');
}
function domains() {
    return require('../services/saas/customDomainService');
}

function flash(req, type, message) {
    req.session.subscriptionFlash = { type, message };
}

function back(res, hash = '') {
    return res.redirect(303, `/admin/subscription${hash}`);
}

function isOwner(req) {
    return req.session && req.session.isAdmin && (req.session.adminRole === 'super_admin');
}

// SaaS saja + identitas workspace wajib
router.use((req, res, next) => {
    if (!require('../config/tenantMode').isPostgres() || !req.tenant) return next('router');
    return next();
});

function requireOwner(req, res, next) {
    if (isOwner(req)) return next();
    flash(req, 'danger', 'Hanya pemilik workspace (Super Admin) yang dapat mengubah langganan.');
    return back(res);
}

function invoiceId(req) {
    const id = Number.parseInt(req.params.id, 10);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

router.get('/', async (req, res, next) => {
    try {
        const pg = require('../services/pgPool');
        const { runAsPlatform } = require('../services/tenantContext');
        const r = await runAsPlatform(() =>
            pg.query(
                `SELECT name, status, plan_id, billing_cycle, trial_ends_at, current_period_end, suspended_at, suspend_reason, pending_coupon_code
                   FROM public.tenants WHERE id = $1`,
                [req.tenant.id]
            )
        );
        const t = r.rows[0] || {};
        const effective = req.tenant.effectiveStatus || t.status;
        const sum = await quota.summary();
        const svc = billing();
        const [plans, invoices, settings, midtrans] = await Promise.all([
            svc.listPlans(),
            svc.listInvoices(req.tenant.id),
            require('../services/saas/platformSettingsService').getAll(),
            svc.midtransAvailable(),
        ]);
        const canCustomDomain = await quota.hasFeature('custom_domain');
        const domainRows = canCustomDomain ? await domains().list(req.tenant.id) : [];
        const fl = (req.session && req.session.subscriptionFlash) || null;
        if (fl) delete req.session.subscriptionFlash;
        res.render('admin/saas/subscription', {
            title: 'Langganan & Kuota',
            page: 'saas_subscription',
            workspace: {
                name: t.name || req.tenant.name,
                slug: req.tenant.slug,
                status: effective,
                statusMeta: STATUS_META[effective] || { label: effective, tone: 'neutral' },
                planId: t.plan_id,
                billingCycle: t.billing_cycle,
                trialEndsAt: t.trial_ends_at,
                periodEnd: t.current_period_end,
                suspendedAt: t.suspended_at,
                suspendReason: t.suspend_reason,
                blocked: !['trial', 'active'].includes(effective),
            },
            plan: sum.entitlements ? sum.entitlements.plan : null,
            unlimited: Boolean(sum.entitlements && sum.entitlements.unlimited),
            resources: sum.resources,
            features: sum.features,
            plans,
            invoices: invoices.map((i) => ({ ...i, meta: INVOICE_META[i.status] || { label: i.status, tone: 'neutral' } })),
            bankAccounts: Array.isArray(settings.bank_accounts) ? settings.bank_accounts : [],
            supportContact: settings.support_contact || '',
            midtransEnabled: midtrans,
            canManage: isOwner(req),
            pendingCoupon: t.pending_coupon_code || '',
            canCustomDomain,
            domains: domainRows.map((d) => ({ ...d, dns: domains().instructions(d, req.tenant.slug) })),
            flash: fl,
            query: { paid: req.query.paid === '1' ? '1' : '' },
            versionInfo: getVersionInfo(),
            versionBadge: getVersionBadge(),
        });
    } catch (err) {
        logger.error(`[SUBSCRIPTION] Gagal memuat halaman langganan: ${err.message}`);
        next(err);
    }
});

function finishUrl(req) {
    return `${req.protocol}://${req.get('host')}/admin/subscription?paid=1`;
}

router.post('/checkout', requireOwner, async (req, res) => {
    const { planCode, billingCycle, method, couponCode } = req.body || {};
    try {
        const inv = await billing().createCheckoutInvoice(req.tenant.id, { planCode, billingCycle, couponCode }, {
            actor: 'tenant_admin', actorId: req.session.adminId, ip: req.ip,
        });
        if (inv.status === 'paid') {
            flash(req, 'success', `Kupon ${inv.coupon_code} menutup seluruh tagihan — langganan langsung aktif.`);
            return back(res, `#invoice-${inv.id}`);
        }
        if (method === 'midtrans') {
            const url = await billing().startMidtransCheckout(req.tenant.id, inv.id, { finishUrl: finishUrl(req) });
            return res.redirect(303, url);
        }
        flash(req, 'success', `Invoice ${inv.invoice_number} dibuat. Transfer sesuai nominal lalu unggah bukti transfer.`);
        return back(res, `#invoice-${inv.id}`);
    } catch (err) {
        if (!err.status) logger.error(`[SUBSCRIPTION] Checkout gagal: ${err.message}`);
        flash(req, 'danger', err.status ? err.message : 'Invoice gagal dibuat. Coba lagi beberapa saat.');
        return back(res);
    }
});

router.post('/invoices/:id/pay-online', requireOwner, async (req, res) => {
    const id = invoiceId(req);
    if (!id) return back(res);
    try {
        return res.redirect(303, await billing().startMidtransCheckout(req.tenant.id, id, { finishUrl: finishUrl(req) }));
    } catch (err) {
        if (!err.status) logger.error(`[SUBSCRIPTION] Midtrans gagal: ${err.message}`);
        flash(req, 'danger', err.status ? err.message : 'Pembayaran online sedang tidak tersedia. Gunakan transfer manual.');
        return back(res);
    }
});

router.post('/invoices/:id/proof', requireOwner, (req, res) => {
    upload.single('proof')(req, res, async (upErr) => {
        const id = invoiceId(req);
        if (!id) return back(res);
        if (upErr) {
            flash(req, 'danger', upErr.code === 'LIMIT_FILE_SIZE' ? 'Ukuran file maksimal 5 MB.' : 'File bukti gagal diunggah.');
            return back(res, `#invoice-${id}`);
        }
        const file = req.file;
        const type = file && PROOF_TYPES[file.mimetype];
        if (!file || !type || !type.magic(file.buffer)) {
            flash(req, 'danger', 'Unggah bukti transfer berupa gambar JPG/PNG/WEBP atau PDF.');
            return back(res, `#invoice-${id}`);
        }
        try {
            // Multer kehilangan konteks ALS: path storage diambil dari req.tenant secara eksplisit.
            const storage = require('../services/saas/tenantStorage');
            const dir = storage.ensureDir(PROOF_DIR, req);
            const name = `inv-${id}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${type.ext}`;
            fs.writeFileSync(path.join(dir, name), file.buffer, { mode: 0o640 });
            await billing().submitManualProof(req.tenant.id, id, `${PROOF_DIR}/${name}`, {
                actorId: req.session.adminId, ip: req.ip, note: req.body && req.body.note,
            });
            flash(req, 'success', 'Bukti transfer terkirim. Tim kami akan memverifikasi dalam 1×24 jam kerja.');
        } catch (err) {
            if (!err.status) logger.error(`[SUBSCRIPTION] Simpan bukti gagal: ${err.message}`);
            flash(req, 'danger', err.status ? err.message : 'Bukti transfer gagal disimpan.');
        }
        return back(res, `#invoice-${id}`);
    });
});

router.post('/invoices/:id/cancel', requireOwner, async (req, res) => {
    const id = invoiceId(req);
    if (!id) return back(res);
    try {
        await billing().cancelInvoice(id, { tenantId: req.tenant.id, actorType: 'tenant_admin', actorId: req.session.adminId });
        flash(req, 'success', 'Invoice dibatalkan.');
    } catch (err) {
        flash(req, 'danger', err.status ? err.message : 'Invoice gagal dibatalkan.');
    }
    return back(res);
});

router.get('/invoices/:id/pdf', async (req, res, next) => {
    const id = invoiceId(req);
    if (!id) return next();
    try {
        const inv = await billing().getInvoice(id, req.tenant.id);
        if (!inv) return next();
        const settings = await require('../services/saas/platformSettingsService').getAll();
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${inv.invoice_number}.pdf"`);
        billing().renderInvoicePdf(inv, { bankAccounts: Array.isArray(settings.bank_accounts) ? settings.bank_accounts : [] }, res);
    } catch (err) {
        next(err);
    }
});

// ===== Onboarding wizard (dashboard) =====
router.post('/onboarding', async (req, res) => {
    const action = String((req.body && req.body.action) || '');
    try {
        await require('../services/saas/onboardingService').update(req.tenant.id, action);
    } catch (err) {
        logger.warn(`[SUBSCRIPTION] Onboarding: ${err.message}`);
    }
    return res.redirect(303, '/admin/dashboard');
});

// ===== Custom domain =====
async function requireCustomDomain(req, res, next) {
    if (await quota.hasFeature('custom_domain')) return next();
    flash(req, 'warning', 'Custom domain tersedia di paket Enterprise.');
    return back(res);
}

router.post('/domains', requireOwner, requireCustomDomain, async (req, res) => {
    try {
        const row = await domains().add(req.tenant.id, req.body && req.body.domain, { actorId: req.session.adminId });
        flash(req, 'success', `Domain ${row.domain} ditambahkan. Pasang record DNS di bawah lalu klik Verifikasi.`);
    } catch (err) {
        if (!err.status) logger.error(`[SUBSCRIPTION] Tambah domain gagal: ${err.message}`);
        flash(req, 'danger', err.status ? err.message : 'Domain gagal ditambahkan.');
    }
    return back(res, '#custom-domain');
});

router.post('/domains/:id/verify', requireOwner, requireCustomDomain, async (req, res) => {
    const id = invoiceId(req);
    if (!id) return back(res);
    try {
        const r = await domains().verify(req.tenant.id, id, { actorId: req.session.adminId });
        flash(req, r.verified ? 'success' : 'warning', r.verified ? `Domain ${r.row.domain} terverifikasi dan aktif.` : r.reason);
    } catch (err) {
        flash(req, 'danger', err.status ? err.message : 'Verifikasi gagal.');
    }
    return back(res, '#custom-domain');
});

router.post('/domains/:id/delete', requireOwner, async (req, res) => {
    const id = invoiceId(req);
    if (!id) return back(res);
    try {
        await domains().remove(req.tenant.id, id, { actorId: req.session.adminId });
        flash(req, 'success', 'Domain dihapus dari workspace.');
    } catch (err) {
        flash(req, 'danger', err.status ? err.message : 'Domain gagal dihapus.');
    }
    return back(res, '#custom-domain');
});

module.exports = router;
module.exports.PROOF_DIR = PROOF_DIR;
