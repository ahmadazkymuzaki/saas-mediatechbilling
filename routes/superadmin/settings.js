'use strict';

/** Pengaturan platform bertab: Branding & Landing, Pembayaran, Notifikasi, Kebijakan Trial & Billing. */
const express = require('express');
const axios = require('axios');
const settings = require('../../services/saas/platformSettingsService');
const notifier = require('../../services/saas/platformNotifier');
const { flash, view, handle, audit, str, platformUrl } = require('./_shared');

const router = express.Router();
const TABS = ['branding', 'payments', 'notifications', 'policy'];
const back = (tab) => `/superadmin/settings?tab=${tab}`;

router.get('/settings', handle(async (req, res) => {
    const tab = TABS.includes(req.query.tab) ? req.query.tab : 'branding';
    const s = await settings.getAll();
    view(req, res, 'settings', {
        s, tab, providers: notifier.PROVIDERS,
        webhooks: { midtrans: platformUrl('/saas/payment/webhook/midtrans', req) },
        mailEnvFallback: Boolean(process.env.SAAS_SMTP_HOST),
    });
}));

function color(v, fallback) {
    return /^#[0-9a-fA-F]{6}$/.test(String(v || '')) ? String(v) : fallback;
}

function httpsUrl(v) {
    const s = str(v, 300);
    if (!s) return '';
    try {
        const u = new URL(s);
        return ['https:', 'http:'].includes(u.protocol) ? u.toString() : '';
    } catch (_) {
        return s.startsWith('/') && !s.startsWith('//') ? s : '';
    }
}

router.post('/settings/branding', handle(async (req, res) => {
    const b = req.body || {};
    const before = (await settings.getAll()).branding;
    const value = {
        platform_name: str(b.platform_name, 60) || 'MediaTech Billing', tagline: str(b.tagline, 160), logo_url: httpsUrl(b.logo_url),
        primary_color: color(b.primary_color, '#4f46e5'), hero_title: str(b.hero_title, 140), hero_subtitle: str(b.hero_subtitle, 300), footer_text: str(b.footer_text, 200),
    };
    await settings.set('branding', value, { updatedBy: req.session.superadminId });
    await settings.set('support_contact', str(b.support_contact, 160), { updatedBy: req.session.superadminId });
    await audit(req, 'platform.settings_updated', { target: 'branding', detail: { before, after: value } });
    flash(req, 'success', 'Branding disimpan.');
    res.redirect(303, back('branding'));
}, back('branding')));

router.post('/settings/payments', handle(async (req, res) => {
    const b = req.body || {};
    const by = { updatedBy: req.session.superadminId };
    const arr = (k) => [].concat(b[k] === undefined ? [] : b[k]);
    const banks = arr('bank_name').map((bank, i) => ({ bank: str(bank, 40), number: str(arr('bank_number')[i], 40).replace(/[^\d\- ]/g, ''), holder: str(arr('bank_holder')[i], 80) }))
        .filter((x) => x.bank && x.number && x.holder).slice(0, 10);
    const before = await settings.getAll();
    await settings.set('bank_accounts', banks, by);
    const midtrans = { enabled: b.midtrans_enabled === '1', production: b.midtrans_production === '1', client_key: str(b.midtrans_client_key, 120) };
    const tripay = { enabled: b.tripay_enabled === '1', production: b.tripay_production === '1', merchant_code: str(b.tripay_merchant_code, 40) };
    const xendit = { enabled: b.xendit_enabled === '1' };
    await settings.set('midtrans', midtrans, by);
    await settings.set('tripay', tripay, by);
    await settings.set('xendit', xendit, by);
    const changed = {};
    for (const k of ['midtrans_server_key', 'tripay_api_key', 'tripay_private_key', 'xendit_secret_key', 'xendit_callback_token']) {
        changed[k] = await settings.setSecret(k, b[k], by);
    }
    await audit(req, 'platform.settings_updated', {
        target: 'payments',
        detail: { banks: { before: (before.bank_accounts || []).length, after: banks.length }, midtrans, tripay, xendit, secretsChanged: Object.keys(changed).filter((k) => changed[k]) },
    });
    flash(req, 'success', 'Pengaturan pembayaran disimpan.');
    res.redirect(303, back('payments'));
}, back('payments')));

/** Uji koneksi gateway memakai kredensial tersimpan (tidak pernah menampilkan kunci). */
router.post('/settings/payments/test', handle(async (req, res) => {
    const gw = String(req.body.gateway || '');
    const s = await settings.getAll();
    let ok = false;
    let message = '';
    try {
        if (gw === 'midtrans') {
            const key = await settings.getSecret('midtrans_server_key');
            if (!key) throw new Error('Server key belum diisi');
            const host = s.midtrans && s.midtrans.production ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
            const r = await axios.get(`${host}/v2/mtb-connection-test-${Date.now()}/status`, { auth: { username: key, password: '' }, timeout: 15000, validateStatus: () => true });
            const code = String((r.data && r.data.status_code) || r.status);
            ok = code === '404';
            message = ok ? 'Server key valid (transaksi uji tidak ditemukan, sesuai harapan).' : code === '401' ? 'Server key ditolak (401).' : `Respons tak terduga: ${code}`;
        } else if (gw === 'tripay') {
            const key = await settings.getSecret('tripay_api_key');
            if (!key) throw new Error('API key belum diisi');
            const host = s.tripay && s.tripay.production ? 'https://tripay.co.id/api' : 'https://tripay.co.id/api-sandbox';
            const r = await axios.get(`${host}/merchant/payment-channel`, { headers: { Authorization: `Bearer ${key}` }, timeout: 15000, validateStatus: () => true });
            ok = r.status === 200 && r.data && r.data.success === true;
            message = ok ? `Terhubung: ${(r.data.data || []).length} channel pembayaran aktif.` : `Ditolak (HTTP ${r.status}${r.data && r.data.message ? `: ${String(r.data.message).slice(0, 120)}` : ''}).`;
        } else if (gw === 'xendit') {
            const key = await settings.getSecret('xendit_secret_key');
            if (!key) throw new Error('Secret key belum diisi');
            const r = await axios.get('https://api.xendit.co/balance', { auth: { username: key, password: '' }, timeout: 15000, validateStatus: () => true });
            ok = r.status === 200;
            message = ok ? 'Secret key valid (saldo dapat dibaca).' : `Ditolak (HTTP ${r.status}${r.data && r.data.error_code ? `: ${r.data.error_code}` : ''}).`;
        } else {
            throw new Error('Gateway tidak dikenal');
        }
    } catch (err) {
        ok = false;
        message = err.response ? `HTTP ${err.response.status}` : err.message;
    }
    await audit(req, 'platform.gateway_tested', { target: gw, detail: { ok } });
    flash(req, ok ? 'success' : 'danger', `Uji ${gw}: ${message}`);
    res.redirect(303, back('payments'));
}, back('payments')));

router.post('/settings/notifications', handle(async (req, res) => {
    const b = req.body || {};
    const by = { updatedBy: req.session.superadminId };
    const port = Number.parseInt(b.smtp_port, 10);
    const smtp = { host: str(b.smtp_host, 120), port: port > 0 && port < 65536 ? port : 587, secure: b.smtp_secure === '1', user: str(b.smtp_user, 120), from: str(b.smtp_from, 160) };
    const provider = notifier.PROVIDERS[b.wa_provider] ? b.wa_provider : 'fonnte';
    const wa = {
        enabled: b.wa_enabled === '1', provider, base_url: httpsUrl(b.wa_base_url).replace(/\/+$/, ''), sender: str(b.wa_sender, 60),
        events: { welcome: b.ev_welcome === '1', trial_reminder: b.ev_trial_reminder === '1', invoice_issued: b.ev_invoice_issued === '1', invoice_paid: b.ev_invoice_paid === '1' },
    };
    await settings.set('smtp', smtp, by);
    await settings.set('wa_notifier', wa, by);
    const smtpPass = await settings.setSecret('smtp_pass', b.smtp_pass, by);
    const waToken = await settings.setSecret('wa_notifier_token', b.wa_token, by);
    await require('../../services/saas/platformMailer').reloadConfig();
    await audit(req, 'platform.settings_updated', { target: 'notifications', detail: { smtp: { ...smtp }, wa, secretsChanged: { smtp_pass: smtpPass, wa_token: waToken } } });
    flash(req, 'success', 'Pengaturan notifikasi disimpan.');
    res.redirect(303, back('notifications'));
}, back('notifications')));

router.post('/settings/notifications/test', handle(async (req, res) => {
    const kind = req.body.kind === 'wa' ? 'wa' : 'email';
    const target = str(req.body.target, 160);
    if (!target) throw Object.assign(new Error(kind === 'wa' ? 'Isi nomor WA tujuan' : 'Isi email tujuan'), { status: 422 });
    const text = 'Pesan uji dari panel superadmin MediaTech Billing. Jika Anda menerima ini, konfigurasi notifikasi platform sudah benar.';
    const out = kind === 'wa' ? await notifier.sendWhatsApp(target, text) : await notifier.sendEmail(target, 'Uji email platform MediaTech Billing', text);
    await audit(req, 'platform.notification_tested', { target: kind, detail: { sent: out.sent, reason: out.reason || null } });
    flash(req, out.sent ? 'success' : 'danger', out.sent ? `Pesan uji ${kind === 'wa' ? 'WA' : 'email'} terkirim ke ${target}.` : `Gagal: ${out.error || out.reason}`);
    res.redirect(303, back('notifications'));
}, back('notifications')));

router.post('/settings/policy', handle(async (req, res) => {
    const b = req.body || {};
    const n = (v, min, max, def) => { const x = Number(v); return Number.isFinite(x) && x >= min && x <= max ? x : def; };
    const policy = {
        trial_days: Math.round(n(b.trial_days, 0, 90, 14)), grace_days: Math.round(n(b.grace_days, 0, 60, 3)),
        ppn_enabled: b.ppn_enabled === '1', ppn_percent: n(b.ppn_percent, 0, 30, 11),
    };
    const before = await settings.getAll();
    await settings.set('billing_policy', policy, { updatedBy: req.session.superadminId });
    await settings.set('invoice_due_days', Math.round(n(b.invoice_due_days, 1, 60, 7)), { updatedBy: req.session.superadminId });
    await settings.invalidateSync();
    await audit(req, 'platform.settings_updated', { target: 'billing_policy', detail: { before: { ...before.billing_policy, invoice_due_days: before.invoice_due_days }, after: { ...policy, invoice_due_days: b.invoice_due_days } } });
    flash(req, 'success', 'Kebijakan trial & billing disimpan. Masa tenggang baru berlaku dalam ±30 detik.');
    res.redirect(303, back('policy'));
}, back('policy')));

module.exports = router;
