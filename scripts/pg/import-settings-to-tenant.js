#!/usr/bin/env node
'use strict';

/**
 * Impor konfigurasi ISP existing (settings.json + data/.managed-secrets.json + kredensial payment gateway
 * di .env) ke public.tenant_settings milik SATU tenant (biasanya tenant default MediaTech).
 * Secret dienkripsi AES-256-GCM (SAAS_MASTER_KEY) dan TIDAK PERNAH dicetak.
 *
 *   node scripts/pg/import-settings-to-tenant.js --tenant mediatech [--dry-run] [--replace]
 *
 * Tanpa --replace: key yang sudah ada di tenant_settings dipertahankan (hanya key baru ditambahkan).
 * Dengan --replace: seluruh settings tenant diganti isi file (key lama yang tidak ada di file dihapus).
 * File sumber hanya dibaca — tidak ada yang ditulis ke settings.json / .env.
 */
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';

const args = process.argv.slice(2);
const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
};
const slug = opt('--tenant') || process.env.DEFAULT_TENANT_SLUG;
const dryRun = args.includes('--dry-run');
const replace = args.includes('--replace');

async function main() {
    if (!slug) throw new Error('Gunakan --tenant <slug> (atau set DEFAULT_TENANT_SLUG)');
    if (!process.env.SAAS_MASTER_KEY) throw new Error('SAAS_MASTER_KEY belum di-set — secret tidak bisa dienkripsi');

    const pg = require('../../services/pgPool');
    const store = require('../../services/saas/tenantSettingsStore');
    const { runAsPlatform } = require('../../services/tenantContext');

    // 1. Settings mode file (dibaca di luar konteks tenant → secret di-overlay dari managed-secrets/.env)
    const sm = require('../../config/settingsManager');
    sm.clearSettingsCache();
    const fileSettings = sm.readLegacyFileSettings();
    const secretManager = require('../../config/secretManager');

    // 2. Payment gateway: field (termasuk secret) yang di mode file tersimpan di .env
    const pgw = require('../../config/payment-gateways');
    fileSettings.payment_gateway = fileSettings.payment_gateway || {};
    for (const id of pgw.SUPPORTED_PROVIDERS) {
        const cfg = secretManager.withLegacyFileAccess(() => pgw.getProviderConfig(id)) || {};
        const def = pgw.GATEWAY_DEFINITIONS[id];
        const target = { ...(fileSettings.payment_gateway[id] || {}) };
        for (const field of def.fields) {
            if (field.envKey && cfg[field.name]) target[field.name] = cfg[field.name];
        }
        fileSettings.payment_gateway[id] = target;
    }

    const tenant = await runAsPlatform(() => pg.query('SELECT id, slug, status FROM public.tenants WHERE slug = $1', [slug]));
    if (!tenant.rows.length) throw new Error(`Tenant '${slug}' tidak ditemukan`);
    const tenantId = tenant.rows[0].id;

    const current = await store.ensureLoaded(tenantId, { force: true });
    const incoming = {};
    for (const [k, v] of Object.entries(fileSettings)) {
        if (store.PLATFORM_KEYS.has(k) || store.DEPRECATED_KEYS.has(k)) continue;
        incoming[k] = v;
    }
    const next = replace ? incoming : { ...incoming, ...current };
    const secretCount = Object.entries(next).reduce((n, [k, v]) => n + Object.keys(store.splitSecrets(v, k).secrets).length, 0);
    const added = Object.keys(next).filter((k) => !(k in current));
    const kept = replace ? 0 : Object.keys(current).length;

    console.log(`Tenant          : ${slug} (${tenant.rows[0].status})`);
    console.log(`Mode            : ${replace ? 'REPLACE (ganti seluruh settings)' : 'MERGE (tambah key baru saja)'}${dryRun ? ' — DRY RUN' : ''}`);
    console.log(`Key top-level   : ${Object.keys(next).length} (baru ${added.length}, sudah ada ${kept})`);
    console.log(`Secret terenkripsi: ${secretCount} nilai (isi tidak ditampilkan)`);

    if (!dryRun) {
        if (replace) await store.importAll(tenantId, next);
        else await store.applySettings(tenantId, next);
        await store.flush(tenantId);
        console.log('✅ Settings tersimpan di tenant_settings.');
    }
    await pg.close();
}

main().catch(async (e) => {
    console.error(`❌ ${e.message}`);
    try {
        await require('../../services/pgPool').close();
    } catch (_) {}
    process.exit(1);
});
