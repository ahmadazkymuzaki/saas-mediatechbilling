'use strict';

/**
 * Quota guard paket SaaS (mode SaaS, DB_ENGINE=postgres). Mode lama (SQLite): semua pemeriksaan lolos.
 *
 * Sumber batas: paket `saas_plans` tenant (max_customers, max_routers, max_olts, max_aps, max_admins, features),
 * ditimpa `tenants.custom_quota` ({ "max_customers": 500, "features": { "gis_fnms": true } }).
 *  - NULL = tanpa batas.
 *  - Tenant default (is_default, ISP existing hasil migrasi) tanpa paket = tanpa batas & semua fitur.
 *  - Tenant lain tanpa paket = fail-closed (kuota 0, fitur premium tertutup).
 *
 * Catatan: pemeriksaan "hitung lalu insert" tidak atomik; dua penambahan bersamaan di batas kuota bisa sama-sama
 * lolos (selisih paling banyak beberapa baris). Kuota adalah batas komersial, bukan batas keamanan.
 */
const logger = require('../config/logger');
const { getCurrentTenantId, runAsPlatform } = require('./tenantContext');

const RESOURCES = Object.freeze({
    customers: {
        limitKey: 'max_customers',
        label: 'pelanggan',
        sql: "SELECT count(*)::int AS n FROM customers WHERE COALESCE(status, '') NOT IN ('terminated', 'deleted', 'cancelled')",
    },
    routers: { limitKey: 'max_routers', label: 'router MikroTik', sql: 'SELECT count(*)::int AS n FROM routers' },
    olts: {
        limitKey: 'max_olts',
        label: 'OLT',
        sql: 'SELECT ((SELECT count(*) FROM olts) + (SELECT count(*) FROM olt_devices))::int AS n',
    },
    aps: { limitKey: 'max_aps', label: 'access point', sql: 'SELECT count(*)::int AS n FROM access_points' },
    admins: { limitKey: 'max_admins', label: 'akun admin', sql: 'SELECT count(*)::int AS n FROM admins' },
});

const PREMIUM_FEATURES = Object.freeze({
    whatsapp_bot: 'WhatsApp Bot & Notifikasi',
    noc_olt: 'NOC OLT',
    gis_fnms: 'Peta GIS & FNMS Fiber',
    digital_signature: 'Tanda Tangan Elektronik (TTE)',
    custom_domain: 'Custom Domain',
    // Build APK memakan CPU/RAM VPS bersama: default MATI, diaktifkan per paket (Enterprise) atau override superadmin.
    apk_builder: 'APK Builder (aplikasi pelanggan)',
    mikrotik_snmp: 'Monitoring SNMP Access Point (MikroTik)',
    auto_wireguard: 'Auto Tunnel WireGuard (router remote)',
    whatsapp_ai: 'WhatsApp AI Customer Service',
});

// Prefix path → fitur premium (gate di app.js). Hanya rute tenant; rute platform tidak pernah lewat sini.
const FEATURE_ROUTES = Object.freeze([
    ['/admin/cable-network', 'gis_fnms'],
    ['/technician/fnms', 'gis_fnms'],
    ['/gis', 'gis_fnms'],
    ['/api/gis', 'gis_fnms'],
    // Manajemen OLT dasar (/admin/network/olt) ikut kuota max_olts; yang premium adalah monitoring NOC
    ['/noc', 'noc_olt'],
    ['/admin/network/olt/dashboard', 'noc_olt'],
    ['/admin/network/olt/api/noc', 'noc_olt'],
    ['/admin/digital-signature', 'digital_signature'],
    ['/admin/whatsapp/billing-broadcast', 'whatsapp_bot'],
    ['/admin/apk-builder', 'apk_builder'],
    ['/admin/network/ap', 'mikrotik_snmp'],
    ['/admin/routers/wireguard', 'auto_wireguard'],
]);

const cache = new Map(); // tenantId → { at, ent }

function isPostgres() {
    return require('../config/tenantMode').isPostgres();
}

class QuotaExceededError extends Error {
    constructor(message, details = {}) {
        super(message);
        this.name = 'QuotaExceededError';
        this.code = details.code || 'QUOTA_EXCEEDED';
        this.status = 402;
        this.statusCode = 402;
        Object.assign(this, details);
    }
}

function normLimit(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/** Hak paket tenant (di-cache singkat). */
async function getEntitlements(tenantId = getCurrentTenantId()) {
    if (!tenantId) return null;
    const hit = cache.get(tenantId);
    const ttl = Number(process.env.SAAS_QUOTA_CACHE_MS || 30000);
    if (hit && Date.now() - hit.at < ttl) return hit.ent;
    const pg = require('./pgPool');
    const r = await runAsPlatform(() =>
        pg.query(
            `SELECT t.is_default, t.custom_quota, p.id AS plan_id, p.code, p.name, p.max_customers, p.max_routers,
                    p.max_olts, p.max_aps, p.max_admins, p.features
               FROM public.tenants t LEFT JOIN public.saas_plans p ON p.id = t.plan_id
              WHERE t.id = $1`,
            [tenantId]
        )
    );
    const row = r.rows[0];
    if (!row) return null;
    const custom = row.custom_quota && typeof row.custom_quota === 'object' ? row.custom_quota : {};
    const hasPlan = row.plan_id !== null && row.plan_id !== undefined;
    const unlimited = !hasPlan && Boolean(row.is_default);
    const limits = {};
    for (const { limitKey } of Object.values(RESOURCES)) {
        if (Object.prototype.hasOwnProperty.call(custom, limitKey)) limits[limitKey] = normLimit(custom[limitKey]);
        else if (hasPlan) limits[limitKey] = normLimit(row[limitKey]);
        else limits[limitKey] = unlimited ? null : 0;
    }
    const features = { ...(hasPlan && row.features && typeof row.features === 'object' ? row.features : {}) };
    if (custom.features && typeof custom.features === 'object') Object.assign(features, custom.features);
    const ent = Object.freeze({
        tenantId,
        unlimited,
        plan: hasPlan ? { id: row.plan_id, code: row.code, name: row.name } : null,
        limits: Object.freeze(limits),
        features: Object.freeze(features),
    });
    cache.set(tenantId, { at: Date.now(), ent });
    return ent;
}

function featureEnabled(ent, feature) {
    if (!ent) return true;
    if (ent.unlimited) return true;
    if (!Object.prototype.hasOwnProperty.call(PREMIUM_FEATURES, feature)) return true; // fitur dasar selalu aktif
    return ent.features[feature] === true;
}

/** Jumlah pemakaian resource tenant aktif (query terkena RLS tenant). */
async function usage(resource) {
    const def = RESOURCES[resource];
    if (!def) throw new Error(`Resource kuota tidak dikenal: ${resource}`);
    const r = await require('./pgPool').query(def.sql);
    return Number((r.rows[0] && r.rows[0].n) || 0);
}

/** Lempar QuotaExceededError bila menambah `count` item melampaui batas paket. */
async function assertCanAdd(resource, count = 1) {
    if (!isPostgres()) return;
    const tenantId = getCurrentTenantId();
    if (!tenantId) return; // jalur lama tanpa konteks tenant (insert tanpa tenant memang ditolak DB)
    const def = RESOURCES[resource];
    if (!def) throw new Error(`Resource kuota tidak dikenal: ${resource}`);
    const ent = await getEntitlements(tenantId);
    if (!ent) return;
    const limit = ent.limits[def.limitKey];
    if (limit === null) return;
    const used = await usage(resource);
    if (used + count <= limit) return;
    const planName = ent.plan ? ent.plan.name : 'tanpa paket';
    logger.warn(`[QUOTA] Tenant ${tenantId}: ${resource} ${used}/${limit} — penambahan ditolak`);
    throw new QuotaExceededError(
        `Kuota paket ${planName} tercapai: maksimal ${limit} ${def.label} (terpakai ${used}). Upgrade paket di menu Langganan.`,
        { resource, limit, used }
    );
}

async function hasFeature(feature) {
    if (!isPostgres()) return true;
    const tenantId = getCurrentTenantId();
    if (!tenantId) return true;
    return featureEnabled(await getEntitlements(tenantId), feature);
}

async function assertFeature(feature) {
    if (await hasFeature(feature)) return;
    throw new QuotaExceededError(
        `Fitur ${PREMIUM_FEATURES[feature] || feature} tidak termasuk dalam paket Anda. Upgrade paket di menu Langganan.`,
        { code: 'FEATURE_NOT_IN_PLAN', feature }
    );
}

function wantsJson(req) {
    return Boolean(req.xhr || String(req.headers.accept || '').includes('application/json') || String(req.originalUrl || '').includes('/api/'));
}

function denyFeature(req, res, feature) {
    const message = `Fitur ${PREMIUM_FEATURES[feature] || feature} tidak termasuk dalam paket langganan workspace ini.`;
    if (wantsJson(req)) return res.status(402).json({ success: false, code: 'FEATURE_NOT_IN_PLAN', feature, message });
    return res.status(402).render('http-error', {
        statusCode: 402,
        statusLabel: 'Fitur Premium',
        title: 'Fitur Belum Tersedia di Paket Anda',
        description: `${message} Upgrade paket melalui menu Langganan untuk mengaktifkannya.`,
        requestPath: String(req.path || '/').slice(0, 140),
        companyName: (req.tenant && req.tenant.name) || 'MediaTech Billing',
        homeUrl: req.originalUrl.startsWith('/admin') ? '/admin/subscription' : '/',
        homeLabel: req.originalUrl.startsWith('/admin') ? 'Lihat Paket Langganan' : 'Ke Halaman Utama',
        requestId: req.requestId || '',
    });
}

/** Middleware untuk satu fitur premium. */
function requireFeature(feature) {
    return function quotaFeatureGuard(req, res, next) {
        if (!isPostgres() || !req.tenant) return next();
        hasFeature(feature).then((ok) => (ok ? next() : denyFeature(req, res, feature)), next);
    };
}

/** Middleware global: gate fitur premium berdasarkan prefix path (FEATURE_ROUTES). */
function featureGate(req, res, next) {
    if (!isPostgres() || !req.tenant) return next();
    const path = req.path || '/';
    const hit = FEATURE_ROUTES.find(([p]) => path === p || path.startsWith(`${p}/`));
    if (!hit) return next();
    return requireFeature(hit[1])(req, res, next);
}

/** Ringkasan untuk halaman Langganan: paket, batas, pemakaian, fitur. */
async function summary() {
    const tenantId = getCurrentTenantId();
    const ent = tenantId ? await getEntitlements(tenantId) : null;
    const resources = [];
    for (const [key, def] of Object.entries(RESOURCES)) {
        let used = null;
        try {
            used = await usage(key);
        } catch (err) {
            logger.warn(`[QUOTA] Gagal menghitung ${key}: ${err.message}`);
        }
        resources.push({ key, label: def.label, used, limit: ent ? ent.limits[def.limitKey] : null });
    }
    const features = Object.entries(PREMIUM_FEATURES).map(([key, label]) => ({ key, label, enabled: featureEnabled(ent, key) }));
    return { entitlements: ent, resources, features };
}

function invalidate(tenantId) {
    if (tenantId) cache.delete(tenantId);
    else cache.clear();
}

module.exports = {
    assertCanAdd,
    assertFeature,
    hasFeature,
    requireFeature,
    featureGate,
    getEntitlements,
    usage,
    summary,
    invalidate,
    QuotaExceededError,
    RESOURCES,
    PREMIUM_FEATURES,
    FEATURE_ROUTES,
};
