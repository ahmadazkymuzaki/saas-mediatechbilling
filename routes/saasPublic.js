'use strict';

/**
 * Mode SaaS — halaman publik host platform (SAAS_BASE_DOMAIN): landing, harga, registrasi ISP,
 * cek subdomain, login terpadu + pemilih workspace, lupa/reset password.
 * Router ini hanya melayani host platform; di host workspace semua request diteruskan (next) sehingga
 * routes/public.js milik ISP tetap melayani "/" seperti sebelumnya. Mode SQLite: tidak dipasang.
 */
const express = require('express');
const logger = require('../config/logger');
const { isPostgres } = require('../config/tenantMode');
const { registerPlatformRoute } = require('../middleware/tenantResolver');
const { runAsPlatform } = require('../services/tenantContext');
const provisioning = require('../services/tenantProvisioningService');
const platformAuth = require('../services/saas/platformAuthService');
const { rateLimit } = require('../services/saas/platformRateLimit');
const { regenerateSession } = require('../middleware/security');

const router = express.Router();

const FEATURE_LABELS = Object.freeze({
    whatsapp_bot: 'WhatsApp bot & broadcast tagihan',
    noc_olt: 'NOC OLT multi-vendor (HiOSO/ZTE/HSGQ)',
    gis_fnms: 'Peta GIS & fiber trace',
    digital_signature: 'Tanda tangan elektronik dokumen',
    custom_domain: 'Domain sendiri (custom domain)',
    priority_support: 'Dukungan prioritas',
});
const CHOICE_TTL_MS = 5 * 60 * 1000;

[/^\/$/, '/pricing', '/register', '/api/saas', '/login', '/forgot-password', '/reset-password', '/saas/payment/webhook'].forEach(registerPlatformRoute);

function baseDomain() {
    return String(process.env.SAAS_BASE_DOMAIN || '').trim().toLowerCase() || 'localhost';
}

function toWorkspace(slug, path, req) {
    return process.env.SAAS_BASE_DOMAIN ? provisioning.workspaceUrl(slug, path, req) : `/w/${slug}${path}`;
}

/** Origin host platform untuk tautan email — dari konfigurasi, bukan header Host (cegah host-header injection). */
function platformOrigin(req) {
    const ws = provisioning.workspaceUrl('x', '/', req); // http(s)://x.<base>[:port]/
    return ws.startsWith('http') ? ws.replace('://x.', '://').replace(/\/$/, '') : `${req.protocol}://${req.get('host')}`;
}

function clientIp(req) {
    return String(req.clientIp || req.ip || '');
}

async function listPublicPlans() {
    const pg = require('../services/pgPool');
    const r = await runAsPlatform(() =>
        pg.query(
            `SELECT id, code, name, tagline, price_monthly, price_yearly, max_customers, max_routers, max_olts, max_aps,
                    max_admins, features, trial_days, is_popular
               FROM public.saas_plans WHERE is_active AND is_public ORDER BY sort_order, price_monthly`
        )
    );
    return r.rows;
}

function htmlLimit(view, extra = {}) {
    return (req, res, retryAfterSec) =>
        res.status(429).render(view, {
            ...renderDefaults(),
            ...extra,
            values: req.body || {},
            error: `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(retryAfterSec / 60)} menit.`,
        });
}

function renderDefaults() {
    return { baseDomain: baseDomain(), error: null, notice: null, values: {}, fieldErrors: {} };
}

/** Nama platform + kontak penjualan untuk landing/harga (Superadmin → Pengaturan). Tidak pernah melempar. */
async function publicBrand() {
    let s = null;
    try {
        s = await require('../services/saas/platformSettingsService').getAll();
    } catch (err) {
        logger.warn(`[SAAS-PUBLIC] Pengaturan platform tidak terbaca: ${err.message}`);
    }
    const contact = String((s && s.support_contact) || '').slice(0, 160);
    const email = (contact.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i) || [])[0] || '';
    const phone = ((contact.match(/(?:\+?62|0)8[0-9 .-]{7,16}/) || [])[0] || '').trim();
    let wa = phone.replace(/\D/g, '');
    if (wa.startsWith('0')) wa = `62${wa.slice(1)}`;
    const name = String((s && s.branding && s.branding.platform_name) || '').trim() || 'MediaTech Billing';
    return { name: name.slice(0, 60), contact, email, phone, wa: wa.length >= 10 && wa.length <= 15 ? wa : '' };
}

// Hanya host platform yang dilayani router ini.
router.use((req, res, next) => {
    if (!isPostgres() || req.tenant || !req.isPlatformHost) return next('router');
    res.set('Cache-Control', 'no-store');
    return next();
});

// ===== Landing & harga =====
router.get('/', async (req, res, next) => {
    try {
        const [plans, brand] = await Promise.all([listPublicPlans(), publicBrand()]);
        res.render('platform/portal/landing', { ...renderDefaults(), plans, brand, featureLabels: FEATURE_LABELS });
    } catch (err) {
        next(err);
    }
});

router.get('/pricing', async (req, res, next) => {
    try {
        const [plans, brand] = await Promise.all([listPublicPlans(), publicBrand()]);
        res.render('platform/portal/pricing', { ...renderDefaults(), plans, brand, featureLabels: FEATURE_LABELS });
    } catch (err) {
        next(err);
    }
});

// ===== Registrasi ISP =====
router.get('/api/saas/check-slug', rateLimit({ name: 'saas-slug', max: 60, windowMs: 60 * 1000 }), async (req, res) => {
    try {
        const r = await provisioning.isSlugAvailable(String(req.query.slug || ''));
        res.json({ success: true, slug: r.slug, available: r.available, reason: r.reason || null, url: r.available ? `${r.slug}.${baseDomain()}` : null });
    } catch (err) {
        logger.error(`[SAAS-PUBLIC] check-slug: ${err.message}`);
        res.status(500).json({ success: false, available: false, reason: 'Tidak dapat memeriksa saat ini' });
    }
});

async function renderRegister(res, status, extra) {
    const plans = await listPublicPlans();
    const popular = plans.find((p) => p.is_popular) || plans[0];
    res.status(status).render('platform/portal/register', {
        ...renderDefaults(),
        plans,
        defaultPlan: popular ? popular.code : null,
        ...extra,
    });
}

router.get('/register', async (req, res, next) => {
    try {
        const values = {};
        if (typeof req.query.plan === 'string') values.planCode = req.query.plan.slice(0, 40);
        if (req.query.cycle === 'yearly') values.billingCycle = 'yearly';
        // Prefill dari "cek workspace" di landing (divalidasi ulang penuh saat POST)
        if (typeof req.query.slug === 'string') values.slug = req.query.slug.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
        if (typeof req.query.companyName === 'string') values.companyName = req.query.companyName.trim().slice(0, 120);
        await renderRegister(res, 200, { values });
    } catch (err) {
        next(err);
    }
});

const registerLimit = rateLimit({
    name: 'saas-register',
    max: 5,
    windowMs: 60 * 60 * 1000,
    onLimit: (req, res, retry) =>
        renderRegister(res, 429, { values: safeValues(req.body), error: `Terlalu banyak pendaftaran dari jaringan ini. Coba lagi dalam ${Math.ceil(retry / 60)} menit.` }).catch(() => res.status(429).end()),
});

function safeValues(body = {}) {
    const pick = (k) => (typeof body[k] === 'string' ? body[k].slice(0, 200) : '');
    return {
        companyName: pick('companyName'), slug: pick('slug'), ownerName: pick('ownerName'), email: pick('email'),
        phone: pick('phone'), planCode: pick('planCode'), billingCycle: pick('billingCycle'), agree: body.agree === '1',
        couponCode: pick('couponCode').trim().toUpperCase().slice(0, 32),
    };
}

router.post('/register', registerLimit, async (req, res, next) => {
    const body = req.body || {};
    const values = safeValues(body);
    if (body.agree !== '1') {
        return renderRegister(res, 422, { values, fieldErrors: { agree: 'Centang persetujuan syarat layanan untuk melanjutkan' }, error: 'Periksa kembali data pendaftaran' }).catch(next);
    }
    // Kupon opsional: divalidasi sekarang, dipakai otomatis pada invoice pertama di menu Langganan.
    let couponCode = null;
    if (values.couponCode) {
        try {
            const c = await require('../services/saas/couponService').validate({ code: values.couponCode });
            couponCode = c.code;
        } catch (err) {
            if (!err.status) return next(err);
            return renderRegister(res, 422, { values, fieldErrors: { couponCode: err.message }, error: 'Periksa kembali data pendaftaran' }).catch(next);
        }
    }
    try {
        const out = await provisioning.provisionTenant(
            {
                companyName: body.companyName, slug: body.slug, ownerName: body.ownerName, email: body.email,
                phone: body.phone, password: body.password, planCode: body.planCode, billingCycle: body.billingCycle,
            },
            { source: 'self', ip: clientIp(req), userAgent: req.get('user-agent') }
        );
        if (couponCode) {
            await require('../services/tenantContext').runAsPlatform(() =>
                require('../services/pgPool').query('UPDATE public.tenants SET pending_coupon_code = $2 WHERE id = $1', [out.tenant.id, couponCode])
            );
        }
        const token = await platformAuth.issueToken({ purpose: 'sso', tenantId: out.tenant.id, adminId: out.adminId, ip: clientIp(req) });
        logger.info(`[SAAS-PUBLIC] Workspace baru: ${out.tenant.slug} (${out.plan.code})`);
        return res.redirect(303, toWorkspace(out.tenant.slug, `/admin/sso?token=${encodeURIComponent(token)}&welcome=1`, req));
    } catch (err) {
        if (err instanceof provisioning.ProvisioningError) {
            return renderRegister(res, err.status || 422, { values, fieldErrors: err.fieldErrors || {}, error: err.message }).catch(next);
        }
        logger.error(`[SAAS-PUBLIC] Registrasi gagal: ${err.message}`);
        return renderRegister(res, 500, { values, error: 'Workspace gagal dibuat karena gangguan sistem. Silakan coba lagi.' }).catch(next);
    }
});

// ===== Login terpadu =====
router.get('/login', (req, res) => {
    const notice = req.query.reset === '1' ? 'Password berhasil diperbarui. Silakan masuk.' : null;
    res.render('platform/portal/login', { ...renderDefaults(), notice });
});

const loginLimit = rateLimit({
    name: 'saas-login',
    max: 20,
    windowMs: 15 * 60 * 1000,
    perIdentityMax: 8,
    keyFn: (req) => req.body && req.body.identifier,
    onLimit: htmlLimit('platform/portal/login'),
});

async function ssoRedirect(req, res, match) {
    const token = await platformAuth.issueToken({ purpose: 'sso', tenantId: match.tenantId, adminId: match.adminId, ip: clientIp(req) });
    return res.redirect(303, toWorkspace(match.slug, `/admin/sso?token=${encodeURIComponent(token)}`, req));
}

router.post('/login', loginLimit, async (req, res, next) => {
    const identifier = String((req.body && req.body.identifier) || '').trim().slice(0, 254);
    const workspace = String((req.body && req.body.workspace) || '').trim().toLowerCase().slice(0, 32);
    const values = { identifier, workspace };
    try {
        const matches = await platformAuth.authenticateAcrossWorkspaces(identifier, req.body && req.body.password, workspace || null);
        if (!matches.length) {
            return res.status(401).render('platform/portal/login', {
                ...renderDefaults(),
                values,
                error: workspace
                    ? 'Email/username, password, atau subdomain tidak cocok.'
                    : 'Email/username atau password tidak cocok. Akun lama yang belum pernah login ulang bisa masuk langsung lewat alamat workspace (subdomain)/admin/login.',
            });
        }
        if (matches.length === 1) return ssoRedirect(req, res, matches[0]);
        await regenerateSession(req);
        req.session.saasLoginChoices = {
            exp: Date.now() + CHOICE_TTL_MS,
            items: matches.map((m) => ({ tenantId: m.tenantId, slug: m.slug, name: m.name, status: m.status, adminId: m.adminId })),
        };
        return res.redirect(303, '/login/choose');
    } catch (err) {
        logger.error(`[SAAS-PUBLIC] Login terpadu gagal: ${err.message}`);
        return next(err);
    }
});

function pendingChoices(req) {
    const c = req.session && req.session.saasLoginChoices;
    if (!c || !Array.isArray(c.items) || Date.now() > c.exp) return null;
    return c.items;
}

router.get('/login/choose', (req, res) => {
    const choices = pendingChoices(req);
    if (!choices) return res.redirect('/login');
    return res.render('platform/portal/choose-workspace', { ...renderDefaults(), choices });
});

router.post('/login/choose', async (req, res, next) => {
    const choices = pendingChoices(req);
    const idx = Number.parseInt(req.body && req.body.choice, 10);
    if (!choices || !Number.isInteger(idx) || !choices[idx]) return res.redirect(303, '/login');
    delete req.session.saasLoginChoices;
    try {
        return await ssoRedirect(req, res, choices[idx]);
    } catch (err) {
        return next(err);
    }
});

// ===== Lupa & reset password =====
router.get('/forgot-password', (req, res) => res.render('platform/portal/forgot-password', { ...renderDefaults(), sent: false }));

router.post(
    '/forgot-password',
    rateLimit({
        name: 'saas-forgot',
        max: 5,
        windowMs: 30 * 60 * 1000,
        perIdentityMax: 3,
        keyFn: (req) => req.body && req.body.email,
        onLimit: htmlLimit('platform/portal/forgot-password', { sent: false }),
    }),
    async (req, res) => {
        const email = String((req.body && req.body.email) || '').trim().slice(0, 254);
        try {
            const origin = platformOrigin(req);
            await platformAuth.requestPasswordReset(email, {
                ip: clientIp(req),
                linkFor: (raw) => `${origin}/reset-password?token=${encodeURIComponent(raw)}`,
            });
        } catch (err) {
            logger.error(`[SAAS-PUBLIC] Permintaan reset gagal: ${err.message}`);
        }
        // Respons selalu sama: tidak membocorkan apakah email terdaftar.
        res.render('platform/portal/forgot-password', { ...renderDefaults(), sent: true });
    }
);

router.get('/reset-password', async (req, res, next) => {
    res.set('Referrer-Policy', 'no-referrer');
    try {
        const token = String(req.query.token || '').slice(0, 200);
        const account = await platformAuth.peekResetToken(token);
        res.render('platform/portal/reset-password', { ...renderDefaults(), token, account });
    } catch (err) {
        next(err);
    }
});

router.post(
    '/reset-password',
    rateLimit({ name: 'saas-reset', max: 10, windowMs: 30 * 60 * 1000 }),
    async (req, res, next) => {
        res.set('Referrer-Policy', 'no-referrer');
        const token = String((req.body && req.body.token) || '').slice(0, 200);
        const password = String((req.body && req.body.password) || '');
        try {
            const account = await platformAuth.peekResetToken(token);
            const fail = (msg, status = 422) => res.status(status).render('platform/portal/reset-password', { ...renderDefaults(), token, account, error: msg });
            if (!account) return fail(null, 400);
            if (password !== String((req.body && req.body.confirm) || '')) return fail('Konfirmasi password tidak sama');
            const r = await platformAuth.resetPassword(token, password, { ip: clientIp(req) });
            if (!r.ok) return fail(r.message);
            return res.redirect(303, '/login?reset=1');
        } catch (err) {
            return next(err);
        }
    }
);

// ===== Webhook Midtrans platform (pembayaran langganan ISP) =====
router.post('/saas/payment/webhook/midtrans', rateLimit({ name: 'saas-webhook', max: 120, windowMs: 60 * 1000 }), async (req, res) => {
    try {
        const r = await require('../services/saas/saasBillingService').handleMidtransWebhook(req.body || {}, { ip: clientIp(req) });
        return res.json({ success: true, handled: r.handled });
    } catch (err) {
        logger.warn(`[SAAS-WEBHOOK] Ditolak: ${err.message}`);
        return res.status(err.status || 400).json({ success: false, message: 'Webhook ditolak' });
    }
});

module.exports = router;
module.exports.FEATURE_LABELS = FEATURE_LABELS;
module.exports.listPublicPlans = listPublicPlans;
