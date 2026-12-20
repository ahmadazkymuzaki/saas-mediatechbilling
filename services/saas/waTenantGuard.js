'use strict';

/**
 * Pengaman pengiriman WhatsApp di mode SaaS: socket hanya boleh mengirim untuk tenant pemiliknya.
 *
 * - Salinan modul WA per tenant (tenantModuleScope): pemilik = tenant salinan tersebut.
 * - Modul WA utama (tanpa salinan): pemilik = tenant default (DEFAULT_TENANT_SLUG = ISP existing).
 * Kode dalam konteks tenant LAIN tidak boleh mengirim lewat nomor tersebut (data pelanggan tenant B terkirim dari
 * nomor WA tenant A). Mode lama (SQLite) & jalur tanpa konteks tenant tidak terpengaruh.
 */
const logger = require('../../config/logger');
const { getCurrentTenantId } = require('../tenantContext');

let defaultTenantId; // undefined = belum dicari, null = tidak ada
let resolving = null;

async function resolveDefaultTenantId() {
    if (defaultTenantId !== undefined) return defaultTenantId;
    if (!resolving) {
        resolving = (async () => {
            const slug = process.env.DEFAULT_TENANT_SLUG;
            const row = slug ? await require('./tenantWebhook').findTenant(slug) : null;
            defaultTenantId = row ? row.id : null;
            return defaultTenantId;
        })().finally(() => {
            resolving = null;
        });
    }
    return resolving;
}

/** Lempar error bila konteks tenant aktif bukan pemilik socket WA. */
async function assertMaySend(ownerTenant = null) {
    if (!require('../../config/tenantMode').isPostgres()) return;
    const tid = getCurrentTenantId();
    if (!tid) return; // jalur lama tanpa konteks tenant
    const owner = ownerTenant ? ownerTenant.id : await resolveDefaultTenantId();
    if (owner && tid === owner) return;
    const err = new Error('Pengiriman WhatsApp lewat nomor milik tenant lain diblokir');
    err.code = 'WA_TENANT_MISMATCH';
    logger.warn(`[WA-GUARD] Pengiriman WhatsApp dari tenant ${tid} diblokir (socket milik tenant ${owner || 'lain'})`);
    throw err;
}

module.exports = { assertMaySend, resolveDefaultTenantId, _reset: () => { defaultTenantId = undefined; } };
