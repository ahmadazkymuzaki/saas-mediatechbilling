'use strict';

/**
 * Notifikasi platform → owner ISP lewat WhatsApp (HTTP API gateway: Fonnte / Wablas / WAHA) dan email (platformMailer).
 * Terpisah total dari sesi Baileys milik tenant: nomor & token gateway adalah milik platform
 * (Pengaturan Platform → Notifikasi; token disimpan terenkripsi).
 */
const axios = require('axios');
const logger = require('../../config/logger');
const settings = require('./platformSettingsService');
const { waNumber } = require('./superadminInsightsService');

const PROVIDERS = {
    fonnte: { label: 'Fonnte', defaultUrl: 'https://api.fonnte.com' },
    wablas: { label: 'Wablas', defaultUrl: '' },
    waha: { label: 'WAHA (self-hosted)', defaultUrl: '' },
};

async function waConfig() {
    const all = await settings.getAll();
    const c = all.wa_notifier || {};
    if (!c.enabled || !PROVIDERS[c.provider]) return null;
    const token = all.secrets_set && all.secrets_set.wa_notifier_token ? await settings.getSecret('wa_notifier_token') : '';
    const baseUrl = String(c.base_url || PROVIDERS[c.provider].defaultUrl || '').replace(/\/+$/, '');
    if (!baseUrl || (!token && c.provider !== 'waha')) return null;
    return { ...c, token, baseUrl };
}

function safeUrl(base, path) {
    const u = new URL(path, `${base}/`);
    if (!['https:', 'http:'].includes(u.protocol)) throw new Error('URL gateway harus http(s)');
    return u.toString();
}

/** Kirim WA via gateway platform. @returns {Promise<{sent:boolean, reason?:string}>} */
async function sendWhatsApp(phone, text, { config = null } = {}) {
    const c = config || (await waConfig());
    if (!c) return { sent: false, reason: 'not_configured' };
    const to = waNumber(phone);
    if (!to) return { sent: false, reason: 'invalid_number' };
    const msg = String(text || '').slice(0, 4000);
    try {
        let res;
        if (c.provider === 'fonnte') {
            const body = new URLSearchParams({ target: to, message: msg, countryCode: '62' });
            res = await axios.post(safeUrl(c.baseUrl, 'send'), body.toString(), {
                headers: { Authorization: c.token, 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000,
            });
            if (res.data && res.data.status === false) throw new Error(String(res.data.reason || 'ditolak gateway'));
        } else if (c.provider === 'wablas') {
            res = await axios.post(safeUrl(c.baseUrl, 'api/send-message'), { phone: to, message: msg }, {
                headers: { Authorization: c.token, 'Content-Type': 'application/json' }, timeout: 15000,
            });
            if (res.data && res.data.status === false) throw new Error(String(res.data.message || 'ditolak gateway'));
        } else {
            res = await axios.post(safeUrl(c.baseUrl, 'api/sendText'), { session: c.sender || 'default', chatId: `${to}@c.us`, text: msg }, {
                headers: { ...(c.token ? { 'X-Api-Key': c.token } : {}), 'Content-Type': 'application/json' }, timeout: 15000,
            });
        }
        return { sent: true };
    } catch (err) {
        const detail = err.response ? `HTTP ${err.response.status}` : err.message;
        logger.warn(`[PLATFORM-WA] Gagal kirim via ${c.provider}: ${detail}`);
        return { sent: false, reason: 'error', error: detail };
    }
}

async function sendEmail(to, subject, text) {
    if (!to) return { sent: false, reason: 'no_email' };
    return require('./platformMailer').send({ to, subject, text });
}

/** Peristiwa otomatis ke owner ISP; menghormati sakelar per peristiwa di Pengaturan → Notifikasi. */
async function notifyOwner(event, tenant, { subject, text }) {
    const all = await settings.getAll().catch(() => ({}));
    const events = (all.wa_notifier && all.wa_notifier.events) || {};
    const out = { email: await sendEmail(tenant.owner_email, subject, text).catch((e) => ({ sent: false, error: e.message })) };
    if (events[event] !== false) out.wa = await sendWhatsApp(tenant.owner_phone, `*${subject}*\n\n${text}`).catch((e) => ({ sent: false, error: e.message }));
    return out;
}

module.exports = { PROVIDERS, waConfig, sendWhatsApp, sendEmail, notifyOwner };
