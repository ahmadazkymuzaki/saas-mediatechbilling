'use strict';

/**
 * Cadangan nilai dari .env untuk setting milik ISP (token Telegram, kunci Gemini, …).
 *  - Mode SQLite (instalasi tunggal): process.env[name] — perilaku lama.
 *  - Mode SaaS: selalu '' — .env khusus platform; tanpa ini tenant yang belum mengisi setting akan memakai
 *    kredensial ISP lain (mis. notifikasi backup terkirim ke chat Telegram MediaTech).
 */
function legacyEnv(name) {
    if (require('../config/tenantMode').isPostgres()) return '';
    return process.env[name] || '';
}

module.exports = { legacyEnv };
