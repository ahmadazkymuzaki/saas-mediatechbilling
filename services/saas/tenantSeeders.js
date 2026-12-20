'use strict';

/**
 * Seeder data bawaan per tenant (Phase 8).
 *
 * Beberapa modul lama mengisi baris default saat startup (penyedia tanda tangan digital, konfigurasi portal APK,
 * baris singleton backup Drive, template WhatsApp). Di mode SaaS baris itu milik tenant: tanpa konteks tenant,
 * INSERT ditolak RLS (fail-closed). Aturannya:
 *   - di jalur startup global, seeder melewati diri sendiri bila tidak ada tenant (`skipWithoutTenant`);
 *   - seeder dijalankan eksplisit per tenant: saat boot untuk setiap tenant aktif, dan setelah provisioning.
 * Mode SQLite: tidak berubah (selalu dijalankan seperti sebelumnya).
 */
const logger = require('../../config/logger');
const tenantMode = require('../../config/tenantMode');
const { runWithTenant, getCurrentTenantId } = require('../tenantContext');

/** true bila mode SaaS dan tidak ada konteks tenant → seeder data tenant harus dilewati. */
function skipWithoutTenant() {
    return tenantMode.isPostgres() && !getCurrentTenantId();
}

const SEEDERS = [
    ['penyedia tanda tangan digital', () => require('../../migrations/digital_signature_schema').seedDefaultProviders()],
    ['konfigurasi portal APK', () => require('../../migrations/apk_builder_schema').seedPortalConfigsIfMissing()],
    // Bukan seed DB: memuat cache template WhatsApp tenant ini sejak boot agar notifikasi pertama sudah memakai
    // template milik tenant (bukan default) — lihat config/whatsapp-notifications.js (getter templates).
    ['cache template WhatsApp', () => require('../../config/whatsapp-notifications').ensureTemplatesLoaded()],
];

const TENANT_GONE = Symbol('tenant-gone');

/**
 * Jalankan satu seeder dalam transaksi yang memegang KEY SHARE lock pada baris tenant: penghapusan tenant
 * (superadmin/test) menunggu seeder selesai, jadi insert seeder tidak bisa melanggar FK tenant_id.
 * Mengembalikan TENANT_GONE bila tenant sudah terhapus sebelum seeder mulai.
 */
async function runSeederLocked(tenantId, fn) {
    const pg = require('../pgPool');
    return pg.transaction(async () => {
        const { rows } = await pg.query('SELECT 1 FROM public.tenants WHERE id = $1 FOR KEY SHARE', [tenantId]);
        if (!rows.length) return TENANT_GONE;
        await fn();
        return null;
    });
}

/** Jalankan semua seeder di konteks tenant. Idempoten (insert yang mengabaikan duplikat / cek keberadaan). */
async function seedTenant(tenant) {
    const done = [];
    await runWithTenant({ id: tenant.id, slug: tenant.slug }, async () => {
        for (const [name, fn] of SEEDERS) {
            try {
                if ((await runSeederLocked(tenant.id, fn)) === TENANT_GONE) {
                    logger.info(`[TENANT-SEED] ${tenant.slug}: tenant sudah dihapus — seeding dihentikan`);
                    break;
                }
                done.push(name);
            } catch (err) {
                logger.warn(`[TENANT-SEED] ${tenant.slug}: ${name} gagal: ${err.message}`);
            }
        }
    });
    return done;
}

/** Saat boot (mode SaaS): seed semua tenant yang boleh berjalan. */
async function seedAllTenants() {
    if (!tenantMode.isPostgres()) return 0;
    const { listRunnableTenants } = require('./saasWorkerOrchestrator');
    const tenants = await listRunnableTenants({ force: true });
    for (const t of tenants) await seedTenant(t);
    return tenants.length;
}

module.exports = { skipWithoutTenant, seedTenant, seedAllTenants };
