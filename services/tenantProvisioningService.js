'use strict';

/**
 * Provisioning tenant (ISP) baru secara atomik dalam SATU transaksi PostgreSQL:
 *   tenants → tenant_settings → web_settings → whatsapp_templates → gis_layers → noc_role_permissions → admin owner
 *   → saas_audit_logs. Gagal di langkah mana pun = tidak ada yang tersimpan.
 * Folder storage tenant dibuat setelah commit (filesystem tidak transaksional; folder juga dibuat otomatis saat dipakai).
 */
const fs = require('fs');
const bcrypt = require('bcrypt');
const logger = require('../config/logger');
const { runAsPlatform } = require('./tenantContext');

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])?$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const EXTRA_RESERVED = [
    'superadmin', 'login', 'register', 'pricing', 'w', 'support', 'help', 'status', 'docs', 'blog', 'ns1', 'ns2',
    'smtp', 'ftp', 'dev', 'staging', 'test', 'localhost', 'root', 'system', 'platform', 'portal', 'dashboard',
];

class ProvisioningError extends Error {
    constructor(message, { code = 'PROVISIONING_FAILED', fieldErrors = {}, status = 400 } = {}) {
        super(message);
        this.name = 'ProvisioningError';
        this.code = code;
        this.fieldErrors = fieldErrors;
        this.status = status;
        this.statusCode = status;
    }
}

function reservedSlugs() {
    // Tambahan dari Pengaturan Platform (Custom Domain → slug cadangan); cache sinkron ≤ 30 detik
    let extra = [];
    try {
        const v = require('./saas/platformSettingsService').getSync().reserved_slugs;
        extra = Array.isArray(v) ? v.map((s) => String(s).toLowerCase()) : [];
    } catch (_) { extra = []; }
    return new Set([...require('../middleware/tenantResolver').RESERVED_SLUGS, ...EXTRA_RESERVED, ...extra]);
}

/** Validasi format slug (tanpa cek database). */
function validateSlug(raw) {
    const slug = String(raw || '').trim().toLowerCase();
    if (!slug) return { ok: false, slug, reason: 'Subdomain wajib diisi' };
    if (slug.length < 3 || slug.length > 32) return { ok: false, slug, reason: 'Subdomain 3–32 karakter' };
    if (!SLUG_RE.test(slug)) return { ok: false, slug, reason: 'Hanya huruf kecil, angka, dan tanda hubung (tidak di awal/akhir)' };
    if (slug.includes('--')) return { ok: false, slug, reason: 'Tidak boleh ada dua tanda hubung berurutan' };
    if (reservedSlugs().has(slug)) return { ok: false, slug, reason: 'Subdomain ini dipakai sistem' };
    return { ok: true, slug };
}

async function isSlugAvailable(slug) {
    const v = validateSlug(slug);
    if (!v.ok) return { available: false, slug: v.slug, reason: v.reason };
    const pg = require('./pgPool');
    const r = await runAsPlatform(() => pg.query('SELECT 1 FROM public.tenants WHERE slug = $1', [v.slug]));
    return r.rows.length ? { available: false, slug: v.slug, reason: 'Subdomain sudah dipakai ISP lain' } : { available: true, slug: v.slug };
}

function normalizePhoneE164(raw) {
    try {
        const { normalizePhone } = require('../utils/phone');
        const n = String(normalizePhone(raw) || '').replace(/\D/g, '');
        return n.length >= 9 && n.length <= 15 ? n : null;
    } catch (_) {
        return null;
    }
}

/** Validasi & normalisasi input pendaftaran. Melempar ProvisioningError berisi fieldErrors. */
function validateRegistration(input = {}) {
    const fieldErrors = {};
    const name = String(input.companyName || input.name || '').trim();
    const ownerName = String(input.ownerName || '').trim();
    const email = String(input.email || '').trim().toLowerCase();
    const password = String(input.password || '');
    const planCode = String(input.planCode || input.plan || '').trim().toLowerCase();
    const billingCycle = input.billingCycle === 'yearly' ? 'yearly' : 'monthly';
    const slugCheck = validateSlug(input.slug);
    const phone = normalizePhoneE164(input.phone);

    if (name.length < 2 || name.length > 120) fieldErrors.companyName = 'Nama ISP 2–120 karakter';
    if (!slugCheck.ok) fieldErrors.slug = slugCheck.reason;
    if (ownerName.length < 2 || ownerName.length > 120) fieldErrors.ownerName = 'Nama lengkap 2–120 karakter';
    if (!EMAIL_RE.test(email) || email.length > 254) fieldErrors.email = 'Format email tidak valid';
    if (!phone) fieldErrors.phone = 'Nomor WhatsApp tidak valid';
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        fieldErrors.password = 'Password minimal 8 karakter dan memuat huruf serta angka';
    } else if (password.length > 128) fieldErrors.password = 'Password maksimal 128 karakter';
    if (!planCode) fieldErrors.planCode = 'Pilih paket';
    if (Object.keys(fieldErrors).length) {
        throw new ProvisioningError('Periksa kembali data pendaftaran', { code: 'VALIDATION_ERROR', fieldErrors });
    }
    return { name, slug: slugCheck.slug, ownerName, email, phone, password, planCode, billingCycle };
}

function baseDomain() {
    return String(process.env.SAAS_BASE_DOMAIN || '').trim().toLowerCase();
}

/** URL publik workspace tenant (dipakai redirect setelah daftar/login). */
function workspaceUrl(slug, pathname = '/', req = null) {
    const base = baseDomain();
    const proto = (req && (req.secure || req.headers['x-forwarded-proto'] === 'https')) || process.env.SAAS_FORCE_HTTPS === 'true' ? 'https' : 'http';
    const port = process.env.SAAS_PUBLIC_PORT || (req && req.headers.host && req.headers.host.includes(':') ? req.headers.host.split(':').pop() : '');
    const portPart = port && !['80', '443'].includes(String(port)) ? `:${port}` : '';
    if (!base) return pathname;
    return `${proto}://${slug}.${base}${portPart}${pathname}`;
}

async function insertDefaultSettings(tx, tenantId, profile) {
    const { buildDefaultTenantSettings } = require('../config/tenantSettingsDefaults');
    const { splitSecrets, SECRET_PREFIX } = require('./saas/tenantSettingsStore');
    const { encryptSecret } = require('./saas/saasCrypto');
    const settings = buildDefaultTenantSettings(profile);
    for (const [key, value] of Object.entries(settings)) {
        if (value === undefined) continue;
        const { plain, secrets } = splitSecrets(value, key);
        await tx.query(
            `INSERT INTO public.tenant_settings (tenant_id, key, value_json, is_encrypted) VALUES ($1, $2, $3::jsonb, false)`,
            [tenantId, key, JSON.stringify(plain)]
        );
        for (const [p, v] of Object.entries(secrets)) {
            if (v === undefined || v === null || v === '') continue;
            const name = `${SECRET_PREFIX}${p}`;
            await tx.query(
                `INSERT INTO public.tenant_settings (tenant_id, key, value_json, is_encrypted) VALUES ($1, $2, to_jsonb($3::text), true)`,
                [tenantId, name, encryptSecret(v, { tenantId, name })]
            );
        }
    }
    return Object.keys(settings).length;
}

async function insertDefaultContent(tx, tenantId, data, noc) {
    await tx.query(
        `INSERT INTO web_settings (tenant_id, hero_title, hero_subtitle, about_us, contact_phone, contact_email, contact_wa, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $5, now())`,
        [
            tenantId,
            `${data.name} — Internet Cepat & Stabil`,
            'Koneksi internet fiber optic yang stabil untuk keluarga, bisnis, streaming, dan gaming.',
            `${data.name} adalah penyedia layanan internet lokal yang mengutamakan kualitas dan layanan pelanggan.`,
            data.phone,
            data.email,
        ]
    );

    const templates = require('../config/whatsappTemplateDefaults').defaultTemplates({ companyHeader: data.name }); // modul murni
    for (const [id, t] of Object.entries(templates)) {
        await tx.query(
            `INSERT INTO whatsapp_templates (tenant_id, id, title, template, enabled) VALUES ($1, $2, $3, $4, $5)`,
            [tenantId, id, t.title || id, t.template || '', t.enabled === false ? 0 : 1]
        );
    }

    const { DEFAULT_LAYERS } = require('./gis/schema');
    for (const [code, name, description, icon, color, order] of DEFAULT_LAYERS) {
        await tx.query(
            `INSERT INTO gis.gis_layers (tenant_id, layer_code, layer_name, description, icon, color, sort_order)
             VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (tenant_id, layer_code) DO NOTHING`,
            [tenantId, code, name, description, icon, color, order]
        );
    }

    const rolePerm = async (role, code, allowed, by) =>
        tx.query(
            `INSERT INTO noc_role_permissions (tenant_id, role, permission_code, allowed, updated_by) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT DO NOTHING`,
            [tenantId, role, code, allowed, by]
        );
    for (const [code, category, description] of noc.NOC_PERMISSIONS) {
        await tx.query('INSERT INTO noc_permissions (code, category, description) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [code, category, description]);
        await rolePerm('super_admin', code, 1, 'system');
        await rolePerm('admin', code, 0, 'system_default_off');
    }
    for (const code of noc.DEFAULT_NOC_ROLE_PERMISSIONS) await rolePerm('noc', code, 1, 'system');
    for (const code of noc.DEFAULT_TECHNICIAN_NOC_PERMISSIONS || []) await rolePerm('technician', code, 1, 'system');
    return { templates: Object.keys(templates).length, layers: DEFAULT_LAYERS.length };
}

async function audit(tx, { actorType, actorId, tenantId, action, target, detail, ip, userAgent }) {
    await tx.query(
        `INSERT INTO public.saas_audit_logs (actor_type, actor_id, tenant_id, action, target, detail, ip_address, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
        [actorType, actorId ? String(actorId) : null, tenantId || null, action, target || null, JSON.stringify(detail || {}), ip || null, userAgent ? String(userAgent).slice(0, 300) : null]
    );
}

/**
 * Buat tenant baru beserta seluruh data awalnya.
 * @param {object} input  { companyName, slug, ownerName, email, phone, password, planCode, billingCycle }
 * @param {object} opts   { source: 'self'|'superadmin', actorId, ip, userAgent, status, trialDays, allowPrivatePlan }
 * @returns {Promise<{ tenant: { id, slug, name, status, trial_ends_at }, adminId: number, admin: { username } }>}
 */
async function provisionTenant(input, opts = {}) {
    if (!require('../config/tenantMode').isPostgres()) {
        throw new ProvisioningError('Provisioning tenant hanya tersedia di mode SaaS (DB_ENGINE=postgres)', { code: 'NOT_SAAS', status: 404 });
    }
    const data = validateRegistration(input);
    const source = opts.source === 'superadmin' ? 'superadmin' : 'self';
    const passwordHash = await bcrypt.hash(data.password, 10);
    const pg = require('./pgPool');
    // Dimuat SEBELUM transaksi: modul ini memuat config/billing yang menjalankan inisialisasi async; bila dimuat
    // di dalam transaksi, query inisialisasinya ikut konteks transaksi tenant baru.
    const noc = require('../migrations/noc_schema');

    let result;
    try {
        result = await runAsPlatform(() =>
            pg.transaction(async (tx) => {
                const planRes = await tx.query(
                    'SELECT id, code, name, trial_days, is_public FROM public.saas_plans WHERE code = $1 AND is_active',
                    [data.planCode]
                );
                const plan = planRes.rows[0];
                if (!plan || (!plan.is_public && !opts.allowPrivatePlan)) {
                    throw new ProvisioningError('Paket tidak tersedia', { code: 'VALIDATION_ERROR', fieldErrors: { planCode: 'Paket tidak tersedia' } });
                }
                const status = opts.status && ['trial', 'active'].includes(opts.status) ? opts.status : 'trial';
                const trialDays = Number.isInteger(opts.trialDays) ? opts.trialDays : plan.trial_days;
                const t = await tx.query(
                    `INSERT INTO public.tenants (slug, name, owner_name, owner_email, owner_phone, plan_id, billing_cycle, status,
                            trial_ends_at, current_period_end, onboarding)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                             CASE WHEN $8 = 'trial' THEN now() + make_interval(days => $9::int) END,
                             CASE WHEN $8 = 'active' THEN now() + make_interval(days => $9::int) END,
                             $10::jsonb)
                     RETURNING id, slug, name, status, trial_ends_at, current_period_end`,
                    [data.slug, data.name, data.ownerName, data.email, data.phone, plan.id, data.billingCycle, status, trialDays,
                        JSON.stringify({ steps: { profile: false, mikrotik: false, package: false, olt_customer: false }, source })]
                );
                const tenant = t.rows[0];
                // Default kolom tenant_id tabel lama membaca app.current_tenant_id
                await tx.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenant.id]);

                const settingsCount = await insertDefaultSettings(tx, tenant.id, {
                    companyName: data.name,
                    contactEmail: data.email,
                    contactPhone: data.phone,
                    baseUrl: workspaceUrl(data.slug, ''),
                });
                const content = await insertDefaultContent(tx, tenant.id, data, noc);
                const a = await tx.query(
                    `INSERT INTO admins (tenant_id, username, name, email, password, phone_number, role, is_active, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, $5, $6, 'super_admin', 1, now(), now()) RETURNING id, username`,
                    [tenant.id, data.email, data.ownerName, data.email, passwordHash, data.phone]
                );
                await audit(tx, {
                    actorType: source === 'superadmin' ? 'superadmin' : 'public',
                    actorId: opts.actorId,
                    tenantId: tenant.id,
                    action: 'tenant.provisioned',
                    target: tenant.slug,
                    detail: { plan: plan.code, billingCycle: data.billingCycle, status, settings: settingsCount, ...content },
                    ip: opts.ip,
                    userAgent: opts.userAgent,
                });
                return { tenant, adminId: Number(a.rows[0].id), admin: { username: a.rows[0].username }, plan };
            })
        );
    } catch (err) {
        // pgPool membungkus error (code → SQLITE_CONSTRAINT, kode asli di pgCode)
        if (err && (err.pgCode || err.code) === '23505' && /tenants_slug/i.test(String(err.constraint || err.message))) {
            throw new ProvisioningError('Subdomain sudah dipakai ISP lain', { code: 'VALIDATION_ERROR', fieldErrors: { slug: 'Subdomain sudah dipakai ISP lain' } });
        }
        throw err;
    }

    try {
        const dir = require('./saas/tenantStorage').storageRoot({ tenant: { id: result.tenant.id } });
        fs.mkdirSync(dir, { recursive: true });
    } catch (err) {
        logger.warn(`[PROVISIONING] Folder storage tenant ${result.tenant.slug} belum dibuat: ${err.message}`);
    }
    require('../middleware/tenantResolver').invalidate();
    try {
        require('./saas/saasWorkerOrchestrator')._resetTenantCache();
    } catch (_) {}
    // Data bawaan modul (penyedia TTE, konfigurasi portal APK) di konteks tenant baru; gagal di sini tidak membatalkan provisioning
    await require('./saas/tenantSeeders').seedTenant(result.tenant).catch((err) => logger.warn(`[PROVISIONING] Seed data bawaan ${result.tenant.slug}: ${err.message}`));
    logger.info(`[PROVISIONING] Tenant baru ${result.tenant.slug} (${result.plan.code}, ${source})`);
    return result;
}

module.exports = {
    provisionTenant,
    validateRegistration,
    validateSlug,
    isSlugAvailable,
    workspaceUrl,
    audit,
    ProvisioningError,
};
