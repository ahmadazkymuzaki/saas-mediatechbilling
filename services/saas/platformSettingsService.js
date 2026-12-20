'use strict';

/**
 * Pengaturan milik platform (bukan tenant): rekening bank tujuan transfer langganan, konfigurasi
 * Midtrans platform, jatuh tempo invoice SaaS. Disimpan di public.saas_platform_settings (RLS platform_only).
 * Nilai rahasia (server key) dienkripsi AES-256-GCM (saasCrypto, purpose 'platform-settings').
 */
const { runAsPlatform } = require('../tenantContext');
const { encryptSecret, decryptSecret } = require('./saasCrypto');

const CRYPTO = (name) => ({ tenantId: 'platform', name, purpose: 'platform-settings' });
const DEFAULTS = Object.freeze({
    bank_accounts: [],
    midtrans: { enabled: false, production: false, client_key: '' },
    invoice_due_days: 7,
    support_contact: '',
    // Tab Branding & Landing (dipakai halaman publik platform)
    branding: { platform_name: 'MediaTech Billing', tagline: '', logo_url: '', primary_color: '#4f46e5', hero_title: '', hero_subtitle: '', footer_text: '' },
    // SMTP platform; kosong = pakai SAAS_SMTP_* di .env. Password di secret smtp_pass.
    smtp: { host: '', port: 587, secure: false, user: '', from: '' },
    // Notifikasi WA platform ke owner ISP via HTTP API gateway (bukan sesi Baileys tenant). Token di secret wa_notifier_token.
    wa_notifier: { enabled: false, provider: 'fonnte', base_url: '', sender: '', events: { welcome: true, trial_reminder: true, invoice_issued: true, invoice_paid: true } },
    tripay: { enabled: false, production: false, merchant_code: '' },
    xendit: { enabled: false },
    billing_policy: { trial_days: 14, grace_days: 3, ppn_enabled: false, ppn_percent: 11 },
    maintenance: { enabled: false, message: '' },
    reserved_slugs: [],
    backup_policy: { enabled: false, hour: 2, retention: 7 },
});
const SECRET_KEYS = new Set(['midtrans_server_key', 'smtp_pass', 'wa_notifier_token', 'tripay_api_key', 'tripay_private_key', 'xendit_secret_key', 'xendit_callback_token']);

function pg() {
    return require('../pgPool');
}

async function getAll() {
    const r = await runAsPlatform(() => pg().query('SELECT key, value_json, is_encrypted FROM public.saas_platform_settings'));
    const out = JSON.parse(JSON.stringify(DEFAULTS));
    for (const row of r.rows) {
        if (row.is_encrypted) continue; // rahasia hanya lewat getSecret()
        out[row.key] = row.value_json;
    }
    out.has_midtrans_server_key = r.rows.some((x) => x.key === 'midtrans_server_key' && x.is_encrypted);
    out.secrets_set = Object.fromEntries([...SECRET_KEYS].map((k) => [k, r.rows.some((x) => x.key === k && x.is_encrypted)]));
    // Objek bertingkat: lengkapi kunci default yang belum pernah disimpan
    for (const [k, def] of Object.entries(DEFAULTS)) {
        if (def && typeof def === 'object' && !Array.isArray(def) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) out[k] = { ...def, ...out[k] };
    }
    rememberSync(out);
    return out;
}

async function getSecret(key) {
    if (!SECRET_KEYS.has(key)) throw new Error(`Bukan kunci rahasia platform: ${key}`);
    const r = await runAsPlatform(() => pg().query('SELECT value_json FROM public.saas_platform_settings WHERE key = $1 AND is_encrypted', [key]));
    if (!r.rows[0]) return '';
    return decryptSecret(r.rows[0].value_json, CRYPTO(key));
}

async function set(key, value, { updatedBy = null } = {}) {
    syncCache.at = 0;
    if (!Object.prototype.hasOwnProperty.call(DEFAULTS, key)) throw new Error(`Pengaturan platform tidak dikenal: ${key}`);
    await runAsPlatform(() =>
        pg().query(
            `INSERT INTO public.saas_platform_settings (key, value_json, is_encrypted, updated_by, updated_at)
             VALUES ($1, $2::jsonb, false, $3, now())
             ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, is_encrypted = false, updated_by = EXCLUDED.updated_by, updated_at = now()`,
            [key, JSON.stringify(value), updatedBy]
        )
    );
}

/** Simpan rahasia; string kosong = biarkan nilai lama (form tidak pernah menampilkan rahasia). */
async function setSecret(key, plaintext, { updatedBy = null } = {}) {
    if (!SECRET_KEYS.has(key)) throw new Error(`Bukan kunci rahasia platform: ${key}`);
    const v = String(plaintext || '').trim();
    if (!v) return false;
    await runAsPlatform(() =>
        pg().query(
            `INSERT INTO public.saas_platform_settings (key, value_json, is_encrypted, updated_by, updated_at)
             VALUES ($1, to_jsonb($2::text), true, $3, now())
             ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, is_encrypted = true, updated_by = EXCLUDED.updated_by, updated_at = now()`,
            [key, encryptSecret(v, CRYPTO(key)), updatedBy]
        )
    );
    return true;
}

/** Konfigurasi Midtrans platform lengkap (termasuk server key) atau null bila belum aktif/lengkap. */
async function midtransConfig() {
    const all = await getAll();
    const m = all.midtrans || {};
    if (!m.enabled || !m.client_key) return null;
    const serverKey = await getSecret('midtrans_server_key');
    if (!serverKey) return null;
    return { production: Boolean(m.production), client_key: String(m.client_key), server_key: serverKey };
}

/** Hapus rahasia (mis. mematikan integrasi). */
async function clearSecret(key) {
    if (!SECRET_KEYS.has(key)) throw new Error(`Bukan kunci rahasia platform: ${key}`);
    await runAsPlatform(() => pg().query('DELETE FROM public.saas_platform_settings WHERE key = $1 AND is_encrypted', [key]));
}

// ===== Cache sinkron untuk jalur panas (resolver tenant, maintenance mode) =====
let syncCache = { at: 0, value: null };
let refreshing = null;
function rememberSync(value) {
    syncCache = { at: Date.now(), value };
}
function refreshSync() {
    if (!refreshing) refreshing = getAll().catch(() => null).finally(() => { refreshing = null; });
    return refreshing;
}
/** Nilai terakhir yang diketahui (≤ 30 detik; refresh di latar). Tidak pernah melempar. */
function getSync() {
    if (!syncCache.value || Date.now() - syncCache.at > 30000) refreshSync();
    return syncCache.value || JSON.parse(JSON.stringify(DEFAULTS));
}
function invalidateSync() {
    syncCache.at = 0;
    return refreshSync();
}

module.exports = { getAll, getSecret, set, setSecret, clearSecret, midtransConfig, getSync, invalidateSync, refreshSync, DEFAULTS, SECRET_KEYS };
