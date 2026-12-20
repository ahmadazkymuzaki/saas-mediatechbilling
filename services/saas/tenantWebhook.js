'use strict';

/**
 * Webhook & callback payment gateway per tenant.
 *
 * Mode lama (SQLite) / tanpa tenant: URL tetap /payment/webhook/<gateway> dan /voucher/payment-webhook.
 * Mode SaaS: URL membawa tenant → /payment/webhook/<slug>/<gateway> dan /voucher/payment-webhook/<slug>.
 * Webhook masuk tidak membawa sesi/Host tenant, jadi tenant diambil dari URL; verifikasi signature lalu
 * memakai kredensial gateway TENANT tersebut (PaymentGatewayManager & settings per tenant).
 */
const { runWithTenant, runAsPlatform, getCurrentTenant } = require('../tenantContext');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function tenantRef() {
    if (!require('../../config/tenantMode').activeTenantId()) return null;
    const t = getCurrentTenant();
    return (t && (t.slug || t.id)) || null;
}

/** Path webhook gateway (tanpa domain). */
function paymentWebhookPath(gateway) {
    const ref = tenantRef();
    return ref ? `/payment/webhook/${encodeURIComponent(ref)}/${gateway}` : `/payment/webhook/${gateway}`;
}

function voucherWebhookPath() {
    const ref = tenantRef();
    return ref ? `/voucher/payment-webhook/${encodeURIComponent(ref)}` : '/voucher/payment-webhook';
}

async function findTenant(ref) {
    const value = String(ref || '').toLowerCase();
    if (!UUID_RE.test(value) && !SLUG_RE.test(value)) return null;
    const pg = require('../pgPool');
    const col = UUID_RE.test(value) ? 'id' : 'slug';
    const r = await runAsPlatform(() => pg.query(`SELECT id, slug, status FROM public.tenants WHERE ${col} = $1`, [value]));
    return r.rows[0] || null;
}

/**
 * Middleware: resolve tenant dari req.params[param], lalu lanjutkan handler di dalam konteks tenant itu.
 * Konfirmasi pembayaran tetap diterima untuk tenant suspended (uang pelanggan sudah masuk); signature tetap wajib.
 */
function resolveTenantFromParam(param = 'tenantRef') {
    return async function tenantWebhookResolver(req, res, next) {
        if (!require('../../config/tenantMode').isPostgres()) return res.status(404).json({ success: false, message: 'Not found' });
        let row;
        try {
            row = await findTenant(req.params[param]);
        } catch (err) {
            return next(err);
        }
        if (!row) return res.status(404).json({ success: false, message: 'Tenant tidak ditemukan' });
        const tenant = Object.freeze({ id: row.id, slug: row.slug });
        req.tenant = tenant;
        runWithTenant(tenant, async () => {
            try {
                await require('../../config/settingsManager').ensureTenantSettings(tenant.id);
            } catch (err) {
                return next(err);
            }
            return next();
        });
    };
}

module.exports = { paymentWebhookPath, voucherWebhookPath, resolveTenantFromParam, findTenant };
