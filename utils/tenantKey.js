'use strict';

/**
 * Kunci untuk Map/objek in-memory berisi data per tenant (sesi chat bot, OTP, cooldown) di modul yang dipakai bersama
 * semua tenant dalam satu proses. Tanpa ini, nomor/chat id yang sama di dua ISP saling menimpa sesi/OTP.
 *
 *  - Mode SQLite: kunci dikembalikan apa adanya (perilaku lama tidak berubah).
 *  - Mode SaaS:   `<tenantId>|<kunci>`; tanpa konteks tenant: `_|<kunci>`.
 */
function tenantKey(key) {
    const tenantMode = require('../config/tenantMode');
    if (!tenantMode.isPostgres()) return key;
    return `${tenantMode.activeTenantId() || '_'}|${key}`;
}

module.exports = { tenantKey };
