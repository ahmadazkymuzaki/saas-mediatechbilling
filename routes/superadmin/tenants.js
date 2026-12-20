'use strict';

/** Workspace ISP (daftar, detail, aksi siklus hidup, impersonasi) & Custom Domain. */
const express = require('express');
const logger = require('../../config/logger');
const sa = require('../../services/saas/superadminService');
const insights = require('../../services/saas/superadminInsightsService');
const billing = require('../../services/saas/saasBillingService');
const platformAuth = require('../../services/saas/platformAuthService');
const provisioning = require('../../services/tenantProvisioningService');
const quota = require('../../services/quotaGuardService');
const domains = require('../../services/saas/domainOpsService');
const settings = require('../../services/saas/platformSettingsService');
const { STATUS_META, actor, flash, view, tenantParam, intParam, handle, audit, str } = require('./_shared');

const router = express.Router();

// ===== Daftar workspace =====
router.get('/tenants', handle(async (req, res) => {
    const status = STATUS_META[req.query.status] ? req.query.status : '';
    const q = str(req.query.q, 80);
    const plans = await sa.listAllPlans();
    const plan = plans.some((p) => p.code === req.query.plan) ? req.query.plan : '';
    view(req, res, 'tenants', { tenants: await insights.listWorkspaces({ status, q, plan }), plans, filter: { status, q, plan } });
}));

router.get('/tenants/new', handle(async (req, res) => {
    view(req, res, 'tenant-new', { plans: await billing.listPlans({ includePrivate: true }), values: {}, fieldErrors: {}, error: null });
}));

router.post('/tenants', async (req, res, next) => {
    const b = req.body || {};
    const values = { companyName: b.companyName, slug: b.slug, ownerName: b.ownerName, email: b.email, phone: b.phone, planCode: b.planCode, billingCycle: b.billingCycle, status: b.status, days: b.days };
    try {
        const days = Number.parseInt(b.days, 10);
        const out = await provisioning.provisionTenant(
            { companyName: b.companyName, slug: b.slug, ownerName: b.ownerName, email: b.email, phone: b.phone, password: b.password, planCode: b.planCode, billingCycle: b.billingCycle },
            { source: 'superadmin', actorId: req.session.superadminId, ip: req.ip, userAgent: req.get('user-agent'), status: b.status === 'active' ? 'active' : 'trial', trialDays: Number.isInteger(days) && days > 0 && days <= 3660 ? days : undefined, allowPrivatePlan: true }
        );
        flash(req, 'success', `Workspace ${out.tenant.name} (${out.tenant.slug}) dibuat.`);
        return res.redirect(303, `/superadmin/tenants/${out.tenant.id}`);
    } catch (err) {
        if (err instanceof provisioning.ProvisioningError) {
            return view(req, res.status(422), 'tenant-new', { plans: await billing.listPlans({ includePrivate: true }), values, fieldErrors: err.fieldErrors || {}, error: err.message });
        }
        return next(err);
    }
});

router.get('/tenants/:id', tenantParam, handle(async (req, res, next) => {
    const d = await sa.tenantDetail(req.params.id);
    if (!d) return next();
    view(req, res, 'tenant-detail', {
        ...d, plans: await sa.listAllPlans(), premium: quota.PREMIUM_FEATURES, limitKeys: sa.LIMIT_KEYS,
        wa: insights.waLink(d.tenant.owner_phone),
    });
}));

const back = (req) => `/superadmin/tenants/${req.params.id}`;

router.post('/tenants/:id/plan', tenantParam, handle(async (req, res) => {
    await sa.setPlan(actor(req), req.params.id, { planId: req.body.planId, billingCycle: req.body.billingCycle });
    flash(req, 'success', 'Paket workspace diperbarui.');
    res.redirect(303, back(req));
}, back));

router.post('/tenants/:id/quota', tenantParam, handle(async (req, res) => {
    const features = {};
    for (const k of Object.keys(quota.PREMIUM_FEATURES)) features[k] = req.body[`feature_${k}`];
    const values = { features };
    for (const k of sa.LIMIT_KEYS) values[k] = req.body[k];
    await sa.setCustomQuota(actor(req), req.params.id, values);
    flash(req, 'success', 'Kuota & fitur khusus disimpan.');
    res.redirect(303, back(req));
}, back));

router.post('/tenants/:id/extend', tenantParam, handle(async (req, res) => {
    const preset = { '7d': 7, '1m': 30, '3m': 90, '1y': 365 }[req.body.preset];
    const days = preset || Number.parseInt(req.body.days, 10);
    await sa.extend(actor(req), req.params.id, days);
    flash(req, 'success', `Masa aktif diperpanjang ${days} hari.`);
    res.redirect(303, back(req));
}, back));

router.post('/tenants/:id/suspend', tenantParam, handle(async (req, res) => {
    if (!str(req.body.reason)) throw Object.assign(new Error('Alasan penangguhan wajib diisi'), { status: 422 });
    await sa.suspend(actor(req), req.params.id, req.body.reason);
    flash(req, 'success', 'Workspace ditangguhkan.');
    res.redirect(303, back(req));
}, back));

router.post('/tenants/:id/unsuspend', tenantParam, handle(async (req, res) => {
    await sa.unsuspend(actor(req), req.params.id);
    flash(req, 'success', 'Penangguhan dicabut.');
    res.redirect(303, back(req));
}, back));

router.post('/tenants/:id/reset-owner-password', tenantParam, handle(async (req, res) => {
    const tenant = await sa.getTenant(req.params.id);
    const owner = tenant && (await sa.ownerAdmin(tenant.id));
    if (!owner) throw Object.assign(new Error('Akun pemilik tidak ditemukan'), { status: 404 });
    const raw = await platformAuth.issueToken({ purpose: 'password_reset', tenantId: tenant.id, adminId: Number(owner.id), ip: req.ip });
    const ws = provisioning.workspaceUrl('x', '/', req);
    const origin = ws.startsWith('http') ? ws.replace('://x.', '://').replace(/\/$/, '') : `${req.protocol}://${req.get('host')}`;
    const link = `${origin}/reset-password?token=${encodeURIComponent(raw)}`;
    const to = owner.email || tenant.owner_email;
    if (to) {
        await require('../../services/saas/platformMailer').send({
            to,
            subject: 'Atur ulang password workspace MediaTech Billing',
            text: `Tim MediaTech Billing membuat tautan atur ulang password untuk workspace ${tenant.name}.\n\n${link}\n\nTautan berlaku 30 menit dan hanya bisa dipakai sekali.`,
        }).catch((e) => logger.warn(`[SUPERADMIN] Email reset gagal: ${e.message}`));
    }
    await audit(req, 'tenant.owner_password_reset_issued', { tenantId: tenant.id, target: `admin:${owner.id}` });
    flash(req, 'success', `Tautan reset (berlaku 30 menit) untuk ${owner.username}${to ? ' juga dikirim ke ' + to : ''}.`, { link });
    res.redirect(303, back(req));
}, back));

router.post('/tenants/:id/impersonate', tenantParam, handle(async (req, res) => {
    const tenant = await sa.getTenant(req.params.id);
    const owner = tenant && (await sa.ownerAdmin(tenant.id));
    if (!owner) throw Object.assign(new Error('Akun admin workspace tidak ditemukan'), { status: 404 });
    const reason = str(req.body.reason, 200);
    if (reason.length < 4) throw Object.assign(new Error('Tuliskan alasan impersonasi (minimal 4 karakter) — dicatat di audit log'), { status: 422 });
    const raw = await platformAuth.issueToken({ purpose: 'impersonation', tenantId: tenant.id, adminId: Number(owner.id), superadminId: req.session.superadminId, ip: req.ip });
    await audit(req, 'tenant.impersonation_started', { tenantId: tenant.id, target: `admin:${owner.id}`, detail: { reason } });
    const url = process.env.SAAS_BASE_DOMAIN ? provisioning.workspaceUrl(tenant.slug, `/admin/sso?token=${encodeURIComponent(raw)}`, req) : `/w/${tenant.slug}/admin/sso?token=${encodeURIComponent(raw)}`;
    res.redirect(303, url);
}, back));

/** Invoice manual dari superadmin (paket privat diperbolehkan, kupon opsional). */
router.post('/tenants/:id/invoice', tenantParam, handle(async (req, res) => {
    const plan = await sa.getPlan(Number.parseInt(req.body.planId, 10) || 0);
    if (!plan) throw Object.assign(new Error('Pilih paket'), { status: 422 });
    const inv = await billing.createCheckoutInvoice(req.params.id, {
        planCode: plan.code, billingCycle: req.body.billingCycle, couponCode: req.body.couponCode, allowPrivatePlan: true, notes: str(req.body.notes, 300) || null,
    }, { actor: 'superadmin', actorId: req.session.superadminId, ip: req.ip });
    flash(req, 'success', `Invoice ${inv.invoice_number} dibuat${inv.status === 'paid' ? ' dan langsung lunas (kupon 100%)' : ''}.`);
    res.redirect(303, back(req));
}, back));

/** Ekspor data workspace (ZIP JSON/CSV) — dipakai saat ISP pindah/berhenti berlangganan. */
router.get('/tenants/:id/export', tenantParam, handle(async (req, res, next) => {
    const tenant = await sa.getTenant(req.params.id);
    if (!tenant) return next();
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    await audit(req, 'tenant.data_exported', { tenantId: tenant.id, detail: { format, by: 'superadmin' } });
    const { runWithTenant } = require('../../services/tenantContext');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="workspace-${tenant.slug}-${new Date().toISOString().slice(0, 10)}-${format}.zip"`);
    await runWithTenant({ id: tenant.id, slug: tenant.slug }, () => require('../../services/saas/workspaceExportService').writeExport(res, { format, tenant }));
}));

router.post('/tenants/:id/delete', tenantParam, handle(async (req, res) => {
    const out = await sa.deleteTrialWorkspace(actor(req), req.params.id, req.body.confirmSlug);
    flash(req, 'success', `Workspace uji coba "${out.slug}" dihapus permanen (${out.rows} baris data).`);
    res.redirect(303, '/superadmin/tenants');
}, back));

// ===== Custom domain =====
router.get('/domains', handle(async (req, res) => {
    const status = ['pending', 'active'].includes(req.query.status) ? req.query.status : '';
    const s = await settings.getAll();
    view(req, res, 'domains', {
        domains: (await domains.list({ status })).map((d) => ({ ...d, nginx: domains.nginxSnippet(d.domain) })),
        filter: { status }, reserved: Array.isArray(s.reserved_slugs) ? s.reserved_slugs : [],
    });
}));

router.post('/domains/:id/check', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    const out = await domains.check(id);
    await audit(req, 'domain.checked', { tenantId: out.tenantId, target: out.domain, detail: { dns: out.dnsStatus, ssl: out.sslStatus } });
    flash(req, out.dnsStatus === 'ok' ? 'success' : 'warning', `${out.domain}: DNS ${out.dnsStatus === 'ok' ? 'sudah mengarah ke platform' : out.dnsStatus === 'mismatch' ? 'mengarah ke tujuan lain' : 'belum ditemukan'} · SSL ${out.sslStatus}`);
    res.redirect(303, '/superadmin/domains');
}, '/superadmin/domains'));

router.post('/domains/:id/approve', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    const d = await domains.approve(id, { actorId: req.session.superadminId });
    await audit(req, 'domain.approved', { tenantId: d.tenant_id, target: d.domain });
    flash(req, 'success', `Domain ${d.domain} disetujui (Nginx/SSL siap).`);
    res.redirect(303, '/superadmin/domains');
}, '/superadmin/domains'));

router.post('/domains/:id/revoke', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    const d = await domains.revoke(id);
    await audit(req, 'domain.approval_revoked', { tenantId: d.tenant_id, target: d.domain });
    flash(req, 'success', `Persetujuan domain ${d.domain} dicabut.`);
    res.redirect(303, '/superadmin/domains');
}, '/superadmin/domains'));

router.post('/domains/reserved', handle(async (req, res) => {
    const list = [...new Set(String(req.body.reserved || '').split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z0-9-]{2,40}$/.test(s)))].slice(0, 300);
    const before = (await settings.getAll()).reserved_slugs || [];
    await settings.set('reserved_slugs', list, { updatedBy: req.session.superadminId });
    await audit(req, 'platform.reserved_slugs_updated', { detail: { before, after: list } });
    flash(req, 'success', `${list.length} slug cadangan disimpan.`);
    res.redirect(303, '/superadmin/domains');
}, '/superadmin/domains'));

// ===== Import SQLite (billing.db) ke workspace — wizard bersama dengan /admin/settings/migrate-sqlite =====
// RBAC: tenants.manage (baca & tulis), lihat services/saas/superadminRbac.js. Superadmin boleh override kuota.
router.use(
    '/tenants/:id/import-sqlite',
    tenantParam,
    require('../sqliteImportWizardRouter').createWizardRouter({
        tenantId: (req) => req.params.id,
        actor: (req) => ({ role: 'superadmin', ...actor(req) }),
        baseUrl: (req) => `/superadmin/tenants/${req.params.id}/import-sqlite`,
        render: async (req, res, data) => {
            const { runAsPlatform } = require('../../services/tenantContext');
            const r = await runAsPlatform(() =>
                require('../../services/pgPool').query('SELECT id, slug, name FROM public.tenants WHERE id = $1', [req.params.id])
            );
            if (!r.rows[0]) return res.status(404).render('platform/superadmin/not-found', { active: '', flash: null });
            return view(req, res, 'tenant-import', { tenant: r.rows[0], ...data, active: 'tenants' });
        },
    })
);

module.exports = router;
