#!/usr/bin/env node
'use strict';

/**
 * Verifikasi bahwa konfigurasi ISP mode file (settings.json + data/.managed-secrets.json + secret di .env) sudah
 * lengkap & identik di tenant_settings satu tenant. Nilai dibandingkan via hash — tidak ada nilai yang dicetak.
 *
 *   node scripts/pg/verify-tenant-settings.js --tenant mediatech [--snapshot <file.json>] [--from-snapshot <file.json>]
 *
 * --snapshot: simpan hash nilai sumber (untuk verifikasi ulang setelah settings.json/.env dirampingkan).
 * --from-snapshot: pakai hash dari snapshot, bukan membaca file sumber.
 * Exit 1 bila ada key yang hilang/berbeda.
 */
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';
const fs = require('fs');
const crypto = require('crypto');

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const slug = opt('--tenant') || process.env.DEFAULT_TENANT_SLUG;
const h = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

function leaves(obj, prefix = '', out = {}) {
    for (const [k, v] of Object.entries(obj || {})) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) leaves(v, key, out);
        else out[key] = v;
    }
    return out;
}

async function main() {
    const pg = require('../../services/pgPool');
    const { runWithTenant, runAsPlatform } = require('../../services/tenantContext');
    const store = require('../../services/saas/tenantSettingsStore');
    const secretManager = require('../../config/secretManager');
    let source;
    if (opt('--from-snapshot')) {
        source = JSON.parse(fs.readFileSync(opt('--from-snapshot'), 'utf8'));
    } else {
        // Sumber mode file: settings.json dengan overlay secret (managed-secrets/.env), dibaca TANPA konteks tenant
        const sm0 = require('../../config/settingsManager');
        sm0.clearSettingsCache();
        const src = leaves(sm0.readLegacyFileSettings());
        for (const [k, envKey] of Object.entries(secretManager.SECRET_KEY_ENV_MAP || {})) {
            if (process.env[envKey] && !secretManager.isMaskedSecretValue(process.env[envKey])) src[k] = process.env[envKey];
        }
        source = Object.fromEntries(Object.entries(src)
            .filter(([k, v]) => v !== '' && v !== null && v !== undefined && !store.PLATFORM_KEYS.has(k.split('.')[0]))
            .filter(([k]) => !['admin_username', 'admin_password'].includes(k))
            .map(([k, v]) => [k, h(v)]));
    }
    if (opt('--snapshot')) fs.writeFileSync(opt('--snapshot'), JSON.stringify(source, null, 1));

    const { rows } = await runAsPlatform(() => pg.query('SELECT id, slug FROM public.tenants WHERE slug = $1', [slug]));
    if (!rows[0]) throw new Error(`Tenant ${slug} tidak ditemukan`);
    const tenant = rows[0];
    await store.ensureLoaded(tenant.id);
    const sm = require('../../config/settingsManager');
    const missing = [], diff = [];
    await runWithTenant(tenant, async () => {
        for (const [k, hv] of Object.entries(source)) {
            let v = sm.getSetting(k, undefined);
            if (v === undefined) { const sv = secretManager.resolveSecret(k, ''); if (sv) v = sv; }
            if (v === undefined) {
                // bentuk bersarang (mis. objek whatsapp_daily_count berisi tanggal)
                v = k.split('.').reduce((o, p) => (o && typeof o === 'object' ? o[p] : undefined), store.getCached(tenant.id));
            }
            if (v === undefined || v === '') missing.push(k);
            else if (h(v) !== hv && h(String(v)) !== hv) diff.push(k);
        }
    });
    console.log(`Tenant ${slug}: ${Object.keys(source).length} nilai sumber diperiksa · hilang ${missing.length} · berbeda ${diff.length}`);
    if (missing.length) console.log('  Hilang :', missing.join(', '));
    if (diff.length) console.log('  Berbeda:', diff.join(', '));
    await pg.close();
    process.exitCode = missing.length || diff.length ? 1 : 0;
}
main().catch((e) => { console.error('Gagal:', e.message); process.exit(1); });
