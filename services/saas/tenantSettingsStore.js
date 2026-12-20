'use strict';

/**
 * Settings per tenant (pengganti settings.json + data/.managed-secrets.json + secret di .env) — DB_ENGINE=postgres.
 *
 * Penyimpanan (public.tenant_settings, RLS per tenant):
 *  - satu baris per key top-level settings.json: value_json = nilai (objek bersarang tetap utuh),
 *    dengan semua daun secret DIKOSONGKAN;
 *  - satu baris per daun secret: key = "secret:<dotted.path>", is_encrypted = true,
 *    value_json = "v1:..." (AES-256-GCM, AAD = tenantId + key — lihat saasCrypto).
 *
 * Runtime: cache Map<tenantId, snapshot> agar getSetting() tetap SINKRON (671 pemanggil). Cache dimuat oleh
 * ensureLoaded() — dipanggil resolver tenant (request) dan orkestrator worker sebelum kode tenant jalan —
 * lalu disegarkan di latar belakang setiap TTL (stale-while-revalidate) agar perubahan dari instance lain terbaca.
 * Penulisan: cache diperbarui seketika (sinkron, sesuai kontrak updateSetting lama), persist berurutan per tenant.
 */
const pg = require('../pgPool');
const { runWithTenant } = require('../tenantContext');
const { encryptSecret, decryptSecret } = require('./saasCrypto');
const logger = require('../../config/logger');

const SECRET_PREFIX = 'secret:';
const TTL_MS = Number(process.env.TENANT_SETTINGS_TTL_MS || 30000);

// Daun yang selalu diperlakukan sebagai secret (selain pola nama di bawah).
const EXPLICIT_SECRET_PATHS = new Set([
    'payment_gateway.tripay.api_key', 'payment_gateway.tripay.private_key',
    'payment_gateway.midtrans.server_key', 'payment_gateway.midtrans.client_key',
    'payment_gateway.xendit.api_key', 'payment_gateway.xendit.callback_token',
    'payment_gateway.duitku.api_key', 'payment_gateway.duitku.merchant_key',
    'telegram_bot.bot_token', 'wablas.api_token', 'wablas.secret_key',
    'whatsapp_meta_api_key', 'whatsapp_meta_verify_token',
    'mikrotik_password', 'genieacs_password', 'billing_api_token', 'acslite_token', 'zte_provisioning_key',
    'bot_ai.gemini_key', 'bot_ai.claude_key', 'bot_ai.openai_key',
    'google_drive.client_secret', 'google_drive.refresh_token',
    'digital_signature.psre_api_key', 'digital_signature.psre_client_secret', 'digital_signature.psre_passphrase',
    'digital_signature.tsa_password', 'digital_signature.keystore_passphrase',
]);
const SECRET_LEAF_RE = /(password|passphrase|secret|_token|api_key|private_key|server_key|merchant_key)$/i;

// Key tingkat proses (satu server untuk semua tenant): tidak pernah disimpan/dibaca per tenant.
const PLATFORM_KEYS = new Set(['server_port', 'server_host', 'server_protocol', 'app_version', 'version_name', 'version_date', 'version_notes', 'build_number', 'google_vision_key_path']);
const DEPRECATED_KEYS = new Set(['admin_username', 'admin_password']);

function isSecretPath(dotted) {
    return EXPLICIT_SECRET_PATHS.has(dotted) || SECRET_LEAF_RE.test(dotted.split('.').pop());
}

/** Pisahkan daun secret dari pohon nilai. @returns {{ plain: any, secrets: Object<string,string> }} */
function splitSecrets(value, prefix) {
    const secrets = {};
    const walk = (node, p) => {
        if (Array.isArray(node)) return node.map((v, i) => walk(v, `${p}.${i}`));
        if (node && typeof node === 'object') {
            const out = {};
            for (const [k, v] of Object.entries(node)) out[k] = walk(v, `${p}.${k}`);
            return out;
        }
        if (isSecretPath(p) && typeof node === 'string' && node !== '') {
            secrets[p] = node;
            return '';
        }
        return node;
    };
    return { plain: walk(value, prefix), secrets };
}

function setPath(obj, dotted, value) {
    const parts = dotted.split('.');
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
        cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
}

function getPath(obj, dotted) {
    let cur = obj;
    for (const p of dotted.split('.')) {
        if (cur && typeof cur === 'object' && p in cur) cur = cur[p];
        else return undefined;
    }
    return cur;
}

/** Operasi DB atas nama tenant pemilik settings, di luar transaksi pemanggil (RLS tetap berlaku). */
function scoped(tenantId, fn) {
    return pg.detached(() => runWithTenant({ id: tenantId }, fn));
}

// ---------------------------------------------------------------------------
const cache = new Map(); // tenantId → { settings, loadedAt, loading: Promise|null }
const writeChains = new Map(); // tenantId → Promise (persist berurutan)

async function fetchFromDb(tenantId) {
    const { rows } = await scoped(tenantId, () => pg.query('SELECT key, value_json, is_encrypted FROM public.tenant_settings WHERE tenant_id = $1', [tenantId]));
    const settings = {};
    const secretRows = [];
    for (const r of rows) {
        if (r.key.startsWith(SECRET_PREFIX)) secretRows.push(r);
        else settings[r.key] = r.value_json;
    }
    for (const r of secretRows) {
        const path = r.key.slice(SECRET_PREFIX.length);
        try {
            setPath(settings, path, r.is_encrypted ? decryptSecret(r.value_json, { tenantId, name: r.key }) : String(r.value_json ?? ''));
        } catch (e) {
            logger.error(`[TENANT-SETTINGS] Secret ${path} tenant ${tenantId} gagal didekripsi: ${e.message}`);
            setPath(settings, path, '');
        }
    }
    return settings;
}

/** Muat (atau segarkan) settings tenant ke cache. Aman dipanggil berkali-kali (dedup). */
async function ensureLoaded(tenantId, { force = false } = {}) {
    if (!tenantId) throw new Error('ensureLoaded: tenantId kosong');
    const entry = cache.get(tenantId);
    if (entry && !force && Date.now() - entry.loadedAt < TTL_MS) return entry.settings;
    if (entry && entry.loading) return entry.loading;
    const loading = (async () => {
        await (writeChains.get(tenantId) || Promise.resolve()); // jangan menimpa tulisan yang belum ter-persist
        const settings = await fetchFromDb(tenantId);
        cache.set(tenantId, { settings, loadedAt: Date.now(), loading: null });
        return settings;
    })();
    if (entry) entry.loading = loading;
    else cache.set(tenantId, { settings: null, loadedAt: 0, loading });
    try {
        return await loading;
    } catch (e) {
        const cur = cache.get(tenantId);
        if (cur) cur.loading = null;
        if (cur && !cur.settings) cache.delete(tenantId);
        throw e;
    }
}

/**
 * Snapshot sinkron. null bila belum pernah dimuat. Bila basi, penyegaran dijadwalkan di latar belakang
 * (pemanggil tetap mendapat snapshot terakhir — tidak pernah memblokir).
 */
function getCached(tenantId) {
    const entry = cache.get(tenantId);
    if (!entry || !entry.settings) return null;
    if (!entry.loading && Date.now() - entry.loadedAt >= TTL_MS) {
        ensureLoaded(tenantId, { force: true }).catch((e) => logger.warn(`[TENANT-SETTINGS] refresh ${tenantId}: ${e.message}`));
    }
    return entry.settings;
}

function invalidate(tenantId) {
    if (tenantId) cache.delete(tenantId);
    else cache.clear();
}

/** Tulis satu key top-level (beserta secret di dalamnya) ke DB. */
async function persistTopLevel(tenantId, topKey, value) {
    const { plain, secrets } = splitSecrets(value, topKey);
    await scoped(tenantId, () => pg.transaction(async (tx) => {
        if (value === undefined) {
            await tx.query('DELETE FROM public.tenant_settings WHERE tenant_id = $1 AND key = $2', [tenantId, topKey]);
        } else {
            await tx.query(
                `INSERT INTO public.tenant_settings (tenant_id, key, value_json, is_encrypted, updated_at)
                 VALUES ($1, $2, $3::jsonb, false, now())
                 ON CONFLICT (tenant_id, key) DO UPDATE SET value_json = EXCLUDED.value_json, is_encrypted = false, updated_at = now()`,
                [tenantId, topKey, JSON.stringify(plain)]
            );
        }
        // Secret yang dikosongkan/hilang di bawah key ini → hapus barisnya
        const prefix = `${SECRET_PREFIX}${topKey}`;
        const keep = Object.keys(secrets).map((p) => `${SECRET_PREFIX}${p}`);
        await tx.query(
            `DELETE FROM public.tenant_settings WHERE tenant_id = $1 AND (key = $2 OR key LIKE $3) AND NOT (key = ANY($4::text[]))`,
            [tenantId, prefix, `${prefix.replace(/[\\%_]/g, '\\$&')}.%`, keep]
        );
        for (const [p, v] of Object.entries(secrets)) {
            const name = `${SECRET_PREFIX}${p}`;
            await tx.query(
                `INSERT INTO public.tenant_settings (tenant_id, key, value_json, is_encrypted, updated_at)
                 VALUES ($1, $2, to_jsonb($3::text), true, now())
                 ON CONFLICT (tenant_id, key) DO UPDATE SET value_json = EXCLUDED.value_json, is_encrypted = true, updated_at = now()`,
                [tenantId, name, encryptSecret(v, { tenantId, name })]
            );
        }
    }));
}

function enqueuePersist(tenantId, topKey, value) {
    const prev = writeChains.get(tenantId) || Promise.resolve();
    const next = pg.detached(() => prev
        .catch(() => {})
        .then(() => persistTopLevel(tenantId, topKey, value)))
        .catch((e) => {
            logger.error(`[TENANT-SETTINGS] Gagal menyimpan '${topKey}' tenant ${tenantId}: ${e.message}`);
            invalidate(tenantId); // paksa muat ulang dari DB agar cache tidak menyimpang dari data tersimpan
            throw e;
        });
    writeChains.set(tenantId, next);
    next.finally(() => {
        if (writeChains.get(tenantId) === next) writeChains.delete(tenantId);
    }).catch(() => {});
    return next;
}

/**
 * Ganti seluruh settings tenant di cache (sinkron) dan jadwalkan persist untuk key top-level yang berubah.
 * @returns {Promise} selesai saat semua tulisan ter-persist
 */
function applySettings(tenantId, nextSettings) {
    const entry = cache.get(tenantId);
    const prev = (entry && entry.settings) || {};
    const keys = new Set([...Object.keys(prev), ...Object.keys(nextSettings)]);
    const jobs = [];
    for (const k of keys) {
        if (PLATFORM_KEYS.has(k) || DEPRECATED_KEYS.has(k)) continue;
        if (JSON.stringify(prev[k]) !== JSON.stringify(nextSettings[k])) jobs.push(enqueuePersist(tenantId, k, nextSettings[k]));
    }
    cache.set(tenantId, { settings: nextSettings, loadedAt: Date.now(), loading: null });
    return Promise.all(jobs);
}

/** Tunggu semua tulisan tertunda (uji / shutdown). */
async function flush(tenantId) {
    const chains = tenantId ? [writeChains.get(tenantId)] : [...writeChains.values()];
    await Promise.all(chains.filter(Boolean).map((p) => p.catch(() => {})));
}

/**
 * Impor settings lengkap (mis. settings.json runtime MediaTech, atau default tenant baru) — menimpa seluruh key.
 * Key platform & kredensial admin lama tidak ikut.
 */
async function importAll(tenantId, settings) {
    const clean = {};
    for (const [k, v] of Object.entries(settings || {})) {
        if (PLATFORM_KEYS.has(k) || DEPRECATED_KEYS.has(k)) continue;
        clean[k] = v;
    }
    await scoped(tenantId, () => pg.query('DELETE FROM public.tenant_settings WHERE tenant_id = $1', [tenantId]));
    invalidate(tenantId);
    for (const [k, v] of Object.entries(clean)) await persistTopLevel(tenantId, k, v);
    return ensureLoaded(tenantId, { force: true });
}

function maskForFrontend(settings, maskValue) {
    const out = JSON.parse(JSON.stringify(settings || {}));
    const walk = (node, p) => {
        if (!node || typeof node !== 'object') return;
        for (const [k, v] of Object.entries(node)) {
            const path = p ? `${p}.${k}` : k;
            if (v && typeof v === 'object') walk(v, path);
            else if (isSecretPath(path) && typeof v === 'string') node[k] = v ? maskValue : '';
        }
    };
    walk(out, '');
    for (const k of DEPRECATED_KEYS) delete out[k];
    return out;
}

module.exports = {
    ensureLoaded,
    getCached,
    invalidate,
    applySettings,
    flush,
    importAll,
    maskForFrontend,
    isSecretPath,
    splitSecrets,
    getPath,
    PLATFORM_KEYS,
    DEPRECATED_KEYS,
    SECRET_PREFIX,
};
