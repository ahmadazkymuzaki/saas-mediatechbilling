'use strict';

/**
 * Settings awal untuk tenant BARU (provisioning SaaS). Diturunkan dari settings.example.json — bukan dari
 * settings.json produksi — agar host perangkat, nomor admin, dan kredensial ISP lain tidak pernah
 * terbawa ke tenant baru. Semua secret & nilai placeholder ("your_…", "XXXX…") dikosongkan.
 */
const path = require('path');
const fs = require('fs');

const PLACEHOLDER_RE = /^(your[_-]|x{4,}|BANK NAME|ACCOUNT HOLDER|Jl\. Contoh|info@yourdomain|https:\/\/your-|628123456789$|08123456789$)/i;

function blankPlaceholders(node, isSecretPath, prefix = '') {
    if (Array.isArray(node)) return node.map((v, i) => blankPlaceholders(v, isSecretPath, `${prefix}.${i}`)).filter((v) => v !== '');
    if (node && typeof node === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(node)) out[k] = blankPlaceholders(v, isSecretPath, prefix ? `${prefix}.${k}` : k);
        return out;
    }
    if (typeof node === 'string' && (isSecretPath(prefix) || PLACEHOLDER_RE.test(node.trim()))) return '';
    return node;
}

/**
 * @param {{ companyName?: string, contactEmail?: string, contactPhone?: string, baseUrl?: string }} profile
 */
function buildDefaultTenantSettings(profile = {}) {
    const { isSecretPath, PLATFORM_KEYS } = require('../services/saas/tenantSettingsStore');
    const { normalizeSettingsStructure } = require('./settingsManager');
    const examplePath = path.join(__dirname, '..', 'settings.example.json');
    const example = fs.existsSync(examplePath) ? JSON.parse(fs.readFileSync(examplePath, 'utf8')) : {};
    delete example.admin_username;
    delete example.admin_password;
    for (const k of PLATFORM_KEYS) delete example[k];
    const s = normalizeSettingsStructure(blankPlaceholders(example, isSecretPath));
    // Integrasi perangkat & pengiriman otomatis mati sampai tenant mengonfigurasinya sendiri
    s.pppoe_monitor_enable = false;
    s.auto_suspension_enabled = false;
    s.auto_restoration_enabled = false;
    s.billing_auto_generate_enabled = false;
    s.billing_reminders_enabled = false;
    s.broadcast_auto_enabled = false;
    if (s.telegram_bot && typeof s.telegram_bot === 'object') s.telegram_bot.enabled = false;
    if (profile.companyName) {
        s.company_header = profile.companyName;
        s.app_name = profile.companyName;
    }
    if (profile.contactEmail) s.contact_email = profile.contactEmail;
    if (profile.contactPhone) s.contact_phone = profile.contactPhone;
    if (profile.baseUrl) s.app_base_url = profile.baseUrl;
    return s;
}

module.exports = { buildDefaultTenantSettings };
