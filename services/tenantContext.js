'use strict';

/**
 * Konteks tenant per alur async (request HTTP, job worker, perintah bot).
 *
 * Semua akses database PostgreSQL membaca konteks ini untuk mengisi
 * `app.current_tenant_id` (dipakai policy Row-Level Security).
 * Tanpa konteks, query berjalan "fail-closed": RLS mengembalikan 0 baris dan
 * INSERT ke tabel tenant gagal karena tenant_id NULL.
 */
const { AsyncLocalStorage } = require('async_hooks');

const storage = new AsyncLocalStorage();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeTenant(tenant) {
    if (!tenant || typeof tenant !== 'object') {
        throw new TypeError('runWithTenant membutuhkan objek tenant { id, slug }');
    }
    if (!UUID_RE.test(String(tenant.id || ''))) {
        throw new TypeError(`tenant.id tidak valid: ${tenant.id}`);
    }
    return Object.freeze({ ...tenant, id: String(tenant.id).toLowerCase() });
}

/** Jalankan fn di dalam konteks satu tenant. */
function runWithTenant(tenant, fn) {
    const t = normalizeTenant(tenant);
    return storage.run({ tenant: t, platform: false }, fn);
}

/**
 * Jalankan fn sebagai platform (Superadmin, migrasi, orchestrator).
 * Query di dalamnya memakai `app.bypass_rls = on` sehingga melihat semua tenant.
 */
function runAsPlatform(fn) {
    return storage.run({ tenant: null, platform: true }, fn);
}

/** Jalankan fn tanpa konteks tenant/platform (mis. membaca settings.json server dari dalam request tenant). */
function runOutsideTenant(fn) {
    return storage.exit(fn);
}

function getStore() {
    return storage.getStore() || null;
}

function getCurrentTenant() {
    const s = getStore();
    return s ? s.tenant : null;
}

function getCurrentTenantId() {
    const t = getCurrentTenant();
    return t ? t.id : null;
}

function isPlatformContext() {
    const s = getStore();
    return !!(s && s.platform);
}

/** Seperti getCurrentTenantId, tetapi melempar error bila tidak ada konteks tenant. */
function requireTenantId() {
    const id = getCurrentTenantId();
    if (!id) throw new Error('Tidak ada konteks tenant aktif (runWithTenant belum dipanggil)');
    return id;
}

module.exports = {
    runWithTenant,
    runAsPlatform,
    runOutsideTenant,
    getCurrentTenant,
    getCurrentTenantId,
    isPlatformContext,
    requireTenantId,
    UUID_RE,
};
