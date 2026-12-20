'use strict';

/**
 * Tenant resolver (mode SaaS, DB_ENGINE=postgres). Mode lama (SQLite): semua middleware di sini no-op.
 *
 * Urutan penentuan tenant untuk satu request:
 *  1. Subdomain `{slug}.{SAAS_BASE_DOMAIN}` (slug sistem seperti www/api/admin = host platform).
 *  2. Custom domain terverifikasi di `tenant_domains`.
 *  3. Development saja (NODE_ENV != production atau SAAS_DEV_TENANT_SELECTOR=true), di host platform/tak dikenal:
 *     `/w/:slug/...` (disimpan ke cookie `mt_workspace` lalu redirect), header `X-Tenant-Slug`, cookie `mt_workspace`.
 *  4. Host tak dikenal + PG_FALLBACK_TENANT_SLUG (mode transisi, mis. akses via IP) → tenant tersebut.
 *
 * Hasil: `req.tenant` ({ id, slug, name, status, effectiveStatus, ... }) atau `req.isPlatformHost = true`.
 * Sisa rantai middleware berjalan di dalam runWithTenant(req.tenant) sehingga query DB terkena RLS tenant itu.
 */
const { runWithTenant, runAsPlatform } = require('../services/tenantContext');
const logger = require('../config/logger');

const RESERVED_SLUGS = new Set(['www', 'api', 'admin', 'superadmin', 'app', 'mail', 'billing', 'static', 'cdn']);
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])?$/;
const HOST_RE = /^[a-z0-9.-]{1,253}$/;
const WORKSPACE_COOKIE = 'mt_workspace';
const ACTIVE_STATUSES = new Set(['trial', 'active']);

const cache = new Map(); // `slug:<x>` | `domain:<x>` → { at, row }
const CACHE_MAX = 2000;

function isPostgres() {
    return require('../config/tenantMode').isPostgres();
}

function ttlMs() {
    return Number(process.env.TENANT_RESOLVE_TTL_MS || 30000);
}

function baseDomain() {
    return String(process.env.SAAS_BASE_DOMAIN || '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
}

function devSelectorsEnabled() {
    const v = String(process.env.SAAS_DEV_TENANT_SELECTOR || '').trim().toLowerCase();
    if (v) return v === 'true' || v === '1';
    return process.env.NODE_ENV !== 'production';
}

function requestHost(req) {
    const h = String(req.hostname || '').toLowerCase().replace(/\.$/, '');
    return HOST_RE.test(h) ? h : '';
}

/** Status efektif: trial yang lewat trial_ends_at / active yang lewat current_period_end + masa tenggang = expired. */
function effectiveStatus(t, now = Date.now()) {
    if (!t) return null;
    if (t.status === 'trial' && t.trial_ends_at && new Date(t.trial_ends_at).getTime() < now) return 'expired';
    if (t.status === 'active' && t.current_period_end) {
        const graceMs = require('../services/saas/platformPolicy').graceDays() * 86400000;
        if (new Date(t.current_period_end).getTime() + graceMs < now) return 'expired';
    }
    return t.status;
}

const TENANT_COLUMNS = 't.id, t.slug, t.name, t.status, t.plan_id, t.trial_ends_at, t.current_period_end, t.is_default';

async function cached(key, loader) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < (hit.row ? ttlMs() : Math.min(ttlMs(), 5000))) return hit.row;
    const row = await loader();
    if (cache.size >= CACHE_MAX) cache.clear();
    cache.set(key, { at: Date.now(), row });
    return row;
}

function freezeTenant(row) {
    if (!row) return null;
    return Object.freeze({ ...row, effectiveStatus: effectiveStatus(row) });
}

async function tenantBySlug(slug) {
    const s = String(slug || '').toLowerCase();
    if (!SLUG_RE.test(s) || RESERVED_SLUGS.has(s)) return null;
    const row = await cached(`slug:${s}`, async () => {
        const pg = require('../services/pgPool');
        const r = await runAsPlatform(() => pg.query(`SELECT ${TENANT_COLUMNS} FROM public.tenants t WHERE t.slug = $1`, [s]));
        return r.rows[0] || null;
    });
    return freezeTenant(row);
}

async function tenantByDomain(domain) {
    if (!domain) return null;
    const row = await cached(`domain:${domain}`, async () => {
        const pg = require('../services/pgPool');
        const r = await runAsPlatform(() =>
            pg.query(
                `SELECT ${TENANT_COLUMNS} FROM public.tenant_domains d JOIN public.tenants t ON t.id = d.tenant_id
                  WHERE d.domain = $1 AND d.verified_at IS NOT NULL`,
                [domain]
            )
        );
        return r.rows[0] || null;
    });
    return freezeTenant(row);
}

/** platform | tenant (slug dari subdomain) | domain (host lain: custom domain / IP / host tak dikenal) */
function classifyHost(host) {
    const base = baseDomain();
    if (base) {
        if (host === base || host === `www.${base}`) return { kind: 'platform' };
        if (host.endsWith(`.${base}`)) {
            const label = host.slice(0, -(base.length + 1));
            if (label.includes('.')) return { kind: 'domain' };
            if (RESERVED_SLUGS.has(label)) return { kind: 'platform' };
            return { kind: 'tenant', slug: label };
        }
    }
    return { kind: 'domain' };
}

function readCookie(req, name) {
    const raw = String(req.headers.cookie || '');
    for (const part of raw.split(';')) {
        const i = part.indexOf('=');
        if (i > 0 && part.slice(0, i).trim() === name) {
            try {
                return decodeURIComponent(part.slice(i + 1).trim());
            } catch (_) {
                return null;
            }
        }
    }
    return null;
}

function wantsJson(req) {
    return Boolean(
        req.xhr ||
            String(req.headers.accept || '').includes('application/json') ||
            String(req.path || '').startsWith('/api/') ||
            String(req.path || '').includes('/api/')
    );
}

function renderNotice(req, res, status, { code, title, description, homeUrl = '/', homeLabel = 'Ke Halaman Utama' }) {
    if (wantsJson(req)) return res.status(status).json({ success: false, code, message: description });
    return res.status(status).render('http-error', {
        statusCode: status,
        statusLabel: code,
        title,
        description,
        requestPath: String(req.path || '/').slice(0, 140),
        companyName: (req.tenant && req.tenant.name) || 'MediaTech Billing',
        homeUrl,
        homeLabel,
        requestId: req.requestId || '',
    });
}

function workspaceNotFound(req, res) {
    return renderNotice(req, res, 404, {
        code: 'WORKSPACE_NOT_FOUND',
        title: 'Workspace Tidak Ditemukan',
        description: 'Alamat workspace ISP ini tidak terdaftar atau belum aktif. Periksa kembali alamat yang Anda buka.',
    });
}

async function resolve(req, res) {
    const host = requestHost(req);
    const cls = classifyHost(host);
    if (cls.kind === 'tenant') {
        const t = await tenantBySlug(cls.slug);
        if (!t) return { notFound: true };
        return { tenant: t, via: 'subdomain' };
    }
    if (cls.kind === 'domain' && host) {
        const t = await tenantByDomain(host);
        if (t) return { tenant: t, via: 'custom_domain' };
    }
    if (devSelectorsEnabled()) {
        const m = /^\/w\/([a-z0-9-]{1,32})(\/.*)?$/.exec(req.path || '');
        if (m) {
            const t = await tenantBySlug(m[1]);
            if (!t) return { notFound: true };
            const q = req.originalUrl.indexOf('?');
            const rest = (m[2] || '/') + (q >= 0 ? req.originalUrl.slice(q) : '');
            res.cookie(WORKSPACE_COOKIE, t.slug, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/' });
            return { redirect: rest.startsWith('//') ? '/' : rest };
        }
        const selected = req.headers['x-tenant-slug'] || readCookie(req, WORKSPACE_COOKIE);
        if (selected) {
            const t = await tenantBySlug(String(selected));
            if (t) return { tenant: t, via: 'dev_selector' };
        }
    }
    if (cls.kind === 'domain' && process.env.PG_FALLBACK_TENANT_SLUG) {
        const t = await tenantBySlug(process.env.PG_FALLBACK_TENANT_SLUG);
        if (t) return { tenant: t, via: 'fallback' };
    }
    if (cls.kind === 'platform') return { platform: true };
    return { notFound: true };
}

/**
 * Settings tenant wajib termuat sebelum kode tenant jalan (lihat tenantSettingsStore). Snapshot di cache dipakai
 * langsung (penyegaran basi berjalan di latar); hanya pemuatan pertama per proses yang ditunggu.
 */
function ensureTenantSettingsLoaded(tenantId) {
    const store = require('../services/saas/tenantSettingsStore');
    if (store.getCached(tenantId)) return Promise.resolve();
    return store.ensureLoaded(tenantId).then(
        () => undefined,
        (err) => logger.error(`[TENANT-RESOLVER] Settings tenant ${tenantId} gagal dimuat: ${err.message}`)
    );
}

/** Middleware utama: dipasang sedini mungkin (sebelum body parser & sesi). */
function tenantResolver(req, res, next) {
    if (!isPostgres()) return next();
    resolve(req, res).then(
        (r) => {
            if (r.redirect) return res.redirect(302, r.redirect);
            if (r.notFound) return workspaceNotFound(req, res);
            req.tenant = r.tenant || null;
            req.isPlatformHost = !r.tenant;
            req.tenantResolvedVia = r.via || (r.platform ? 'platform' : null);
            res.locals.tenant = r.tenant
                ? {
                      id: r.tenant.id,
                      slug: r.tenant.slug,
                      name: r.tenant.name,
                      status: r.tenant.effectiveStatus,
                      isDefault: Boolean(r.tenant.is_default),
                      trialEndsAt: r.tenant.trial_ends_at || null,
                      periodEnd: r.tenant.current_period_end || null,
                  }
                : null;
            res.locals.isPlatformHost = req.isPlatformHost;
            if (!r.tenant) return next();
            return ensureTenantSettingsLoaded(r.tenant.id).then(() => runWithTenant({ id: r.tenant.id, slug: r.tenant.slug }, next));
        },
        (err) => {
            logger.error(`[TENANT-RESOLVER] Gagal menentukan tenant: ${err.message}`);
            next(err);
        }
    );
}

// ===== Gate host platform: di host platform hanya rute platform yang boleh jalan =====
const PLATFORM_PREFIXES = ['/payment/webhook/', '/voucher/payment-webhook/', '/health', '/api/health', '/public/pki/'];
const platformRoutes = []; // diisi Phase 6 (landing, pricing, register, login terpadu, superadmin)
const STATIC_EXT_RE = /\.(css|js|mjs|map|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|json|txt|webmanifest)$/i;

/** Daftarkan prefix/regex rute milik platform (dipanggil router SaaS di Phase 6). */
function registerPlatformRoute(matcher) {
    platformRoutes.push(matcher);
}

function isPlatformPath(path) {
    if (STATIC_EXT_RE.test(path)) return true;
    if (PLATFORM_PREFIXES.some((p) => path === p.replace(/\/$/, '') || path.startsWith(p))) return true;
    return platformRoutes.some((m) => (m instanceof RegExp ? m.test(path) : path === m || path.startsWith(`${m.replace(/\/$/, '')}/`)));
}

function platformHostGate(req, res, next) {
    if (!isPostgres() || req.tenant || !req.isPlatformHost) return next();
    if (isPlatformPath(req.path)) return next();
    return workspaceNotFound(req, res);
}

// ===== Gate status langganan: tenant suspended / expired / cancelled =====
const ALWAYS_ALLOWED_PREFIXES = ['/payment/webhook/', '/voucher/payment-webhook/', '/admin/login', '/admin/logout', '/admin/sso', '/admin/verify-2fa', '/admin/subscription', '/public/pki/'];
const ADMIN_PREFIXES = ['/admin', '/noc'];

function startsWithSegment(path, prefix) {
    return path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);
}

function tenantStatusGate(req, res, next) {
    if (!isPostgres() || !req.tenant) return next();
    const status = req.tenant.effectiveStatus;
    if (ACTIVE_STATUSES.has(status)) return next();
    const path = req.path || '/';
    if (STATIC_EXT_RE.test(path) || ALWAYS_ALLOWED_PREFIXES.some((p) => startsWithSegment(path, p.replace(/\/$/, '')))) return next();
    if (ADMIN_PREFIXES.some((p) => startsWithSegment(path, p))) {
        if (wantsJson(req)) {
            return res.status(402).json({
                success: false,
                code: 'TENANT_SUSPENDED',
                message: 'Langganan workspace ini tidak aktif. Perpanjang di menu Langganan.',
                redirect: '/admin/subscription',
            });
        }
        return res.redirect(302, '/admin/subscription');
    }
    const label = status === 'expired' ? 'masa aktifnya telah berakhir' : 'sedang dinonaktifkan sementara';
    return renderNotice(req, res, 403, {
        code: 'LAYANAN DIHENTIKAN SEMENTARA',
        title: 'Layanan Sedang Tidak Tersedia',
        description: `Mohon maaf, portal ${req.tenant.name} ${label}. Silakan hubungi kantor layanan ISP Anda untuk informasi lebih lanjut.`,
    });
}

function invalidate() {
    cache.clear();
}

module.exports = {
    tenantResolver,
    platformHostGate,
    tenantStatusGate,
    registerPlatformRoute,
    effectiveStatus,
    classifyHost,
    tenantBySlug,
    tenantByDomain,
    invalidate,
    RESERVED_SLUGS,
    WORKSPACE_COOKIE,
};
