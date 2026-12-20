'use strict';

/**
 * Email milik platform SaaS (reset password, notifikasi pendaftaran). Terpisah dari email tenant (services/email/*)
 * yang konfigurasinya per tenant. Konfigurasi lewat environment:
 *   SAAS_SMTP_HOST, SAAS_SMTP_PORT (587), SAAS_SMTP_SECURE (false), SAAS_SMTP_USER, SAAS_SMTP_PASS, SAAS_SMTP_FROM
 * Tanpa SMTP: email tidak terkirim (peringatan di log). Isi email (bisa memuat tautan reset) hanya ditulis ke log
 * bila SAAS_MAIL_DEV_LOG=true dan NODE_ENV bukan production — opt-in eksplisit agar token tidak bocor ke log server.
 */
const logger = require('../../config/logger');

let transporter = null;
let transportFactory = (opts) => (require('./safeBoot').isSafeBoot() ? require('./safeBoot').nullMailTransport('platform') : require('nodemailer').createTransport(opts));

let dbSmtp = null; // { host, port, secure, user, from, pass } dari Pengaturan Platform (prioritas di atas .env)

/** Muat SMTP dari pengaturan platform; dipanggil saat boot & setelah disimpan. */
async function reloadConfig() {
    try {
        const ps = require('./platformSettingsService');
        const all = await ps.getAll();
        const s = all.smtp || {};
        dbSmtp = s.host && s.from ? { ...s, pass: all.secrets_set && all.secrets_set.smtp_pass ? await ps.getSecret('smtp_pass') : '' } : null;
    } catch (_) {
        dbSmtp = null;
    }
    transporter = null;
    return Boolean(dbSmtp);
}

function current() {
    if (dbSmtp) return dbSmtp;
    return {
        host: process.env.SAAS_SMTP_HOST, port: Number(process.env.SAAS_SMTP_PORT || 587),
        secure: String(process.env.SAAS_SMTP_SECURE || 'false') === 'true', user: process.env.SAAS_SMTP_USER,
        pass: process.env.SAAS_SMTP_PASS || '', from: process.env.SAAS_SMTP_FROM,
    };
}

function configured() {
    const c = current();
    return Boolean(c.host && c.from);
}

function getTransport() {
    if (!transporter) {
        const c = current();
        transporter = transportFactory({
            host: c.host,
            port: Number(c.port || 587),
            secure: c.secure === true,
            auth: c.user ? { user: c.user, pass: c.pass || '' } : undefined,
        });
    }
    return transporter;
}

/** @returns {Promise<{ sent: boolean, reason?: string }>} */
async function send({ to, subject, text, html }) {
    if (!configured()) {
        if (process.env.SAAS_MAIL_DEV_LOG === 'true' && process.env.NODE_ENV !== 'production') {
            logger.info(`[PLATFORM-MAIL] (development, SMTP belum diatur) Untuk: ${to} | ${subject}\n${text}`);
            return { sent: false, reason: 'dev_log' };
        }
        logger.warn(`[PLATFORM-MAIL] SMTP platform belum diatur (SAAS_SMTP_HOST); email "${subject}" tidak terkirim`);
        return { sent: false, reason: 'not_configured' };
    }
    try {
        await getTransport().sendMail({ from: current().from, to, subject, text, html });
        return { sent: true };
    } catch (err) {
        logger.error(`[PLATFORM-MAIL] Gagal mengirim "${subject}": ${err.message}`);
        return { sent: false, reason: 'error', error: err.message };
    }
}

function _setTransportFactory(fn) {
    transportFactory = fn;
    transporter = null;
}

module.exports = { send, configured, reloadConfig, _setTransportFactory };
