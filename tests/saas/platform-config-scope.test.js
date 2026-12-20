'use strict';

// Mode SaaS: settings.json, .env, dan data/.managed-secrets.json khusus PLATFORM (2026-12-20).
// Di luar konteks tenant, setting/secret ISP tidak boleh diambil dari file/env — hanya dari tenant_settings.
// Test ini hanya MEMBACA file konfigurasi asli; tidak ada yang ditulis ke settings.json/.env.
process.env.DB_ENGINE = 'postgres';
const test = require('node:test');
const assert = require('node:assert');

const secretManager = require('../../config/secretManager');
const settingsManager = require('../../config/settingsManager');
const { PLATFORM_KEYS } = require('../../services/saas/tenantSettingsStore');
const { legacyEnv } = require('../../utils/legacyEnv');

test('tanpa tenant: settings hanya berisi key platform', () => {
    settingsManager.clearSettingsCache();
    const s = settingsManager.getSettingsWithCache();
    for (const k of Object.keys(s)) assert.ok(PLATFORM_KEYS.has(k), `key non-platform '${k}' terbaca di luar tenant`);
    assert.strictEqual(settingsManager.getSetting('mikrotik_host', 'DEF'), 'DEF');
    for (const k of Object.keys(settingsManager.readRawSettings())) assert.ok(PLATFORM_KEYS.has(k), k);
});

test('tanpa tenant: secret ISP tidak diambil dari .env / managed-secrets', () => {
    const prev = process.env.TELEGRAM_BOT_TOKEN;
    process.env.TELEGRAM_BOT_TOKEN = 'token-uji-env';
    try {
        assert.strictEqual(secretManager.saasPlatformScope(), true);
        assert.strictEqual(secretManager.resolveSecret('telegram_bot.bot_token', 'nilai-file'), '');
        assert.strictEqual(legacyEnv('TELEGRAM_BOT_TOKEN'), '');
        // alat impor tetap bisa membaca konfigurasi lama secara eksplisit
        assert.strictEqual(secretManager.withLegacyFileAccess(() => secretManager.resolveSecret('telegram_bot.bot_token')), 'token-uji-env');
    } finally {
        if (prev === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = prev;
    }
});

test('tanpa tenant: setting & secret ISP tidak bisa ditulis ke file platform', () => {
    assert.strictEqual(settingsManager.updateSetting('mikrotik_host', '10.9.9.9'), false);
    assert.strictEqual(secretManager.updateManagedSecret('mikrotik_password', 'x'), false);
});

test('payment gateway tanpa tenant: tidak memakai kredensial .env', () => {
    const prev = process.env.TRIPAY_API_KEY;
    process.env.TRIPAY_API_KEY = 'kunci-uji';
    try {
        const cfg = require('../../config/payment-gateways').getProviderConfig('tripay') || {};
        assert.ok(!cfg.api_key, 'kunci Tripay dari .env terpakai di luar tenant');
    } finally {
        if (prev === undefined) delete process.env.TRIPAY_API_KEY; else process.env.TRIPAY_API_KEY = prev;
    }
});

test('mode SQLite: perilaku lama (cadangan .env) tetap', () => {
    process.env.DB_ENGINE = 'sqlite';
    const prev = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'gemini-uji';
    try {
        assert.strictEqual(legacyEnv('GEMINI_API_KEY'), 'gemini-uji');
        assert.strictEqual(secretManager.saasPlatformScope(), false);
    } finally {
        process.env.DB_ENGINE = 'postgres';
        if (prev === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prev;
    }
});
