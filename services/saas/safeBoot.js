'use strict';

/**
 * SAAS_SAFE_BOOT — boot penuh aplikasi untuk smoke test / staging tanpa efek ke dunia luar (Phase 8).
 *
 * Bila SAAS_SAFE_BOOT=1:
 *   - worker latar (orkestrator per tenant, worker lama tenant default: PPPoE monitor, SNMP sampler, isolir,
 *     antrean provisioning MikroTik, NOC poller, dst.) TIDAK dijalankan;
 *   - WhatsApp & Telegram tidak disambungkan; FCM tidak diinisialisasi; email platform & tenant tidak dikirim;
 *   - cron backup, scheduler backup MikroTik, health check periodik tidak dijadwalkan.
 * HTTP, sesi, RLS, dan seluruh rute tetap berjalan normal. Default MATI: perilaku produksi tidak berubah.
 *
 * Lapisan kedua (jaringan) ada di scripts/saas/safe-boot.js: koneksi keluar non-loopback diblokir.
 */
const logger = require('../../config/logger');

const reported = new Set();

function isSafeBoot() {
    return /^(1|true|yes|on)$/i.test(String(process.env.SAAS_SAFE_BOOT || '').trim());
}

/** true bila `what` harus dilewati; mencatat sekali per nama agar log tetap ringkas. */
function skip(what) {
    if (!isSafeBoot()) return false;
    if (!reported.has(what)) {
        reported.add(what);
        logger.info(`[SAFE-BOOT] ${what} dilewati (SAAS_SAFE_BOOT aktif)`);
    }
    return true;
}

/** Transport email pengganti: tidak membuka koneksi SMTP. */
function nullMailTransport(channel) {
    return {
        sendMail: async (msg) => {
            skip(`email ${channel}`);
            return { messageId: 'safe-boot', accepted: [], rejected: [].concat((msg && msg.to) || []), safeBoot: true };
        },
        verify: async () => true,
        close: () => {},
    };
}

function skippedList() {
    return [...reported];
}

module.exports = { isSafeBoot, skip, nullMailTransport, skippedList };
