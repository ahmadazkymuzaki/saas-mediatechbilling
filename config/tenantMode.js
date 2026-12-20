'use strict';

/**
 * Penentu sumber konfigurasi: "tenant" (DB_ENGINE=postgres + ada konteks tenant aktif) atau "file"
 * (settings.json/.env — perilaku lama). Modul kecil tanpa dependensi berat agar aman di-require dari
 * settingsManager/secretManager (keduanya dimuat sangat awal).
 */
function isPostgres() {
    return String(process.env.DB_ENGINE || 'sqlite').toLowerCase() === 'postgres';
}

/** tenantId aktif bila settings harus dibaca dari tenant_settings; selain itu null (mode file). */
function activeTenantId() {
    if (!isPostgres()) return null;
    const { getCurrentTenantId } = require('../services/tenantContext');
    return getCurrentTenantId();
}

module.exports = { isPostgres, activeTenantId };
