'use strict';

/**
 * Onboarding wizard workspace baru (mode SaaS): 4 langkah yang dihitung dari data nyata tenant.
 *   1. Profil ISP          — ditandai selesai oleh pemilik (tombol) setelah meninjau Pengaturan
 *   2. MikroTik / WireGuard — ada router
 *   3. Paket internet       — ada paket
 *   4. OLT / pelanggan      — ada OLT atau pelanggan
 * Status flag disimpan di tenants.onboarding (JSON). Workspace utama (is_default) tidak menampilkan wizard.
 */
const logger = require('../../config/logger');
const { runAsPlatform } = require('../tenantContext');

const STEPS = Object.freeze([
    { key: 'profile', label: 'Profil ISP', hint: 'Nama, logo, kontak & rekening di Pengaturan', href: '/admin/settings' },
    { key: 'mikrotik', label: 'MikroTik / Auto WireGuard', hint: 'Hubungkan router pertama Anda', href: '/admin/routers' },
    { key: 'package', label: 'Paket internet', hint: 'Buat paket & harga layanan', href: '/admin/layanan/packages' },
    { key: 'olt_customer', label: 'OLT & pelanggan', hint: 'Tambah OLT atau impor pelanggan', href: '/admin/billing/customers' },
]);

function pg() {
    return require('../pgPool');
}

async function count(sql) {
    try {
        const r = await pg().query(sql);
        return Number(r.rows[0] && r.rows[0].n) || 0;
    } catch (err) {
        logger.warn(`[ONBOARDING] ${err.message}`);
        return 0;
    }
}

/** Dipanggil dalam konteks tenant (ALS). null = wizard tidak ditampilkan. */
async function status(tenantId) {
    const r = await runAsPlatform(() => pg().query('SELECT onboarding, is_default FROM public.tenants WHERE id = $1', [tenantId]));
    const row = r.rows[0];
    if (!row || row.is_default) return null;
    const ob = row.onboarding || {};
    if (ob.dismissed || ob.completed_at) return null;
    const flags = ob.steps || {};
    const [routers, packages, oltsCustomers] = await Promise.all([
        count('SELECT count(*)::int AS n FROM routers'),
        count('SELECT count(*)::int AS n FROM packages'),
        count('SELECT ((SELECT count(*) FROM olts) + (SELECT count(*) FROM olt_devices) + (SELECT count(*) FROM customers))::int AS n'),
    ]);
    const done = { profile: flags.profile === true, mikrotik: routers > 0, package: packages > 0, olt_customer: oltsCustomers > 0 };
    const steps = STEPS.map((s) => ({ ...s, done: done[s.key] }));
    const completed = steps.filter((s) => s.done).length;
    if (completed === steps.length) {
        await runAsPlatform(() =>
            pg().query(
                "UPDATE public.tenants SET onboarding = jsonb_set(COALESCE(onboarding, '{}'::jsonb), '{completed_at}', to_jsonb(now()::text)) WHERE id = $1",
                [tenantId]
            )
        );
        return null;
    }
    return { steps, completed, total: steps.length, next: steps.find((s) => !s.done) };
}

/** action: profile_done | dismiss */
async function update(tenantId, action) {
    const sql = action === 'profile_done'
        ? "UPDATE public.tenants SET onboarding = jsonb_set(jsonb_set(COALESCE(onboarding, '{}'::jsonb), '{steps}', COALESCE(onboarding->'steps', '{}'::jsonb)), '{steps,profile}', 'true'::jsonb) WHERE id = $1"
        : action === 'dismiss'
            ? "UPDATE public.tenants SET onboarding = jsonb_set(COALESCE(onboarding, '{}'::jsonb), '{dismissed}', 'true'::jsonb) WHERE id = $1"
            : null;
    if (!sql) return false;
    await runAsPlatform(() => pg().query(sql, [tenantId]));
    return true;
}

/** Middleware GET /admin/dashboard: isi res.locals.saasOnboarding (tidak pernah menggagalkan dashboard). */
function dashboardMiddleware(req, res, next) {
    if (!req.tenant || !req.session || !req.session.isAdmin) return next();
    status(req.tenant.id)
        .then((s) => {
            res.locals.saasOnboarding = s;
            res.locals.saasWelcome = req.query.welcome === '1';
        })
        .catch((err) => logger.warn(`[ONBOARDING] ${err.message}`))
        .finally(() => next());
}

module.exports = { status, update, dashboardMiddleware, STEPS };
