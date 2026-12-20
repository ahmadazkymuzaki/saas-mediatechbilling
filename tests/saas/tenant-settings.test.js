'use strict';

// Settings per tenant (Phase 4): isolasi antar tenant, enkripsi secret, kompatibilitas API sinkron settingsManager.
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');

const { runWithTenant } = require('../../services/tenantContext');
const pg = require('../../services/pgPool');
const store = require('../../services/saas/tenantSettingsStore');
const { encryptSecret, decryptSecret } = require('../../services/saas/saasCrypto');
const sm = require('../../config/settingsManager');
const { buildDefaultTenantSettings } = require('../../config/tenantSettingsDefaults');

const ROOT = path.join(__dirname, '..', '..');
const alpha = { id: crypto.randomUUID(), slug: `zz-test-set-a-${Date.now().toString(36)}` };
const beta = { id: crypto.randomUUID(), slug: `zz-test-set-b-${Date.now().toString(36)}` };
const fileHash = (p) => (fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : 'none');
const guardedFiles = ['settings.json', '.env', 'data/.managed-secrets.json'].map((f) => path.join(ROOT, f));
let hashesBefore;

async function owner(fn) {
    const c = new Client({ connectionString: process.env.DATABASE_URL, options: '-c search_path=public,gis,logs' });
    await c.connect();
    try {
        return await fn(c);
    } finally {
        await c.end();
    }
}

before(async () => {
    hashesBefore = guardedFiles.map(fileHash);
    await owner(async (c) => {
        for (const t of [alpha, beta]) await c.query('INSERT INTO public.tenants (id, slug, name, status) VALUES ($1, $2, $3, $4)', [t.id, t.slug, t.slug, 'trial']);
    });
    await store.importAll(alpha.id, {
        company_header: 'ISP Alpha',
        server_port: 9999, // key platform: tidak boleh tersimpan per tenant
        admin_password: 'lama', // kredensial deprecated: dibuang
        mikrotik_host: '10.0.0.1',
        mikrotik_password: 'alpha-mt-secret',
        payment_gateway: { active: 'tripay', tripay: { enabled: true, api_key: 'alpha-tripay-key', merchant_code: 'T-ALPHA' } },
        telegram_bot: { enabled: false, bot_token: 'alpha-bot-token' },
    });
    await store.importAll(beta.id, { company_header: 'ISP Beta', mikrotik_password: 'beta-mt-secret' });
});

after(async () => {
    await store.flush();
    await owner(async (c) => {
        await purgeTenants(c, [alpha.id, beta.id]);
    });
    await pg.close();
});

test('saasCrypto: round-trip & ciphertext terikat tenant+key (AAD)', () => {
    const enc = encryptSecret('rahasia', { tenantId: alpha.id, name: 'secret:x' });
    assert.notStrictEqual(enc, encryptSecret('rahasia', { tenantId: alpha.id, name: 'secret:x' }), 'IV acak');
    assert.strictEqual(decryptSecret(enc, { tenantId: alpha.id, name: 'secret:x' }), 'rahasia');
    assert.throws(() => decryptSecret(enc, { tenantId: beta.id, name: 'secret:x' }));
    assert.throws(() => decryptSecret(enc, { tenantId: alpha.id, name: 'secret:y' }));
});

test('secret tersimpan terenkripsi, tidak ada plaintext di tabel; key platform & deprecated dibuang', async () => {
    const rows = await owner((c) => c.query('SELECT key, value_json::text AS v, is_encrypted FROM public.tenant_settings WHERE tenant_id = $1 ORDER BY key', [alpha.id]));
    const all = rows.rows.map((r) => r.v).join('\n');
    for (const plain of ['alpha-mt-secret', 'alpha-tripay-key', 'alpha-bot-token']) assert.ok(!all.includes(plain), `plaintext ${plain} bocor`);
    const keys = rows.rows.map((r) => r.key);
    assert.ok(keys.includes('secret:mikrotik_password') && keys.includes('secret:payment_gateway.tripay.api_key'));
    assert.ok(rows.rows.filter((r) => r.key.startsWith('secret:')).every((r) => r.is_encrypted));
    assert.ok(!keys.includes('server_port') && !keys.includes('admin_password'));
});

test('getSetting sinkron membaca settings tenant aktif, terisolasi antar tenant', async () => {
    await runWithTenant(alpha, async () => {
        await sm.ensureTenantSettings(alpha.id);
        assert.strictEqual(sm.getSetting('company_header'), 'ISP Alpha');
        assert.strictEqual(sm.getSetting('mikrotik_password'), 'alpha-mt-secret');
        assert.strictEqual(sm.getSetting('payment_gateway.tripay.api_key'), 'alpha-tripay-key');
        assert.strictEqual(sm.getSetting('payment_gateway.tripay.merchant_code'), 'T-ALPHA');
    });
    await runWithTenant(beta, async () => {
        await sm.ensureTenantSettings(beta.id);
        assert.strictEqual(sm.getSetting('company_header'), 'ISP Beta');
        assert.strictEqual(sm.getSetting('mikrotik_password'), 'beta-mt-secret');
        assert.strictEqual(sm.getSetting('payment_gateway.tripay.api_key', 'none'), 'none');
    });
});

test('key platform (server_port) selalu dari settings.json server', async () => {
    const serverPort = sm.getSetting('server_port'); // di luar tenant = settings.json
    await runWithTenant(alpha, async () => {
        assert.strictEqual(sm.getSetting('server_port'), serverPort);
        assert.strictEqual(sm.updateSetting('server_port', 1), false);
    });
});

test('frontend menerima secret termask', async () => {
    await runWithTenant(alpha, async () => {
        const masked = sm.getMaskedSettingsForFrontend();
        assert.strictEqual(masked.mikrotik_password, '••••••••');
        assert.strictEqual(masked.payment_gateway.tripay.api_key, '••••••••');
        assert.strictEqual(masked.company_header, 'ISP Alpha');
    });
});

test('updateSetting: cache seketika, persist ke DB, tidak memengaruhi tenant lain', async () => {
    await runWithTenant(alpha, async () => {
        assert.strictEqual(sm.updateSetting('company_header', 'ISP Alpha Baru'), true);
        assert.strictEqual(sm.getSetting('company_header'), 'ISP Alpha Baru');
        assert.strictEqual(sm.updateSetting('payment_gateway.tripay.private_key', 'alpha-private'), true);
    });
    await store.flush(alpha.id);
    store.invalidate(alpha.id);
    await runWithTenant(alpha, async () => {
        await sm.ensureTenantSettings(alpha.id);
        assert.strictEqual(sm.getSetting('company_header'), 'ISP Alpha Baru');
        assert.strictEqual(sm.getSetting('payment_gateway.tripay.private_key'), 'alpha-private');
        assert.strictEqual(sm.getSetting('payment_gateway.tripay.api_key'), 'alpha-tripay-key');
    });
    await runWithTenant(beta, async () => assert.strictEqual(sm.getSetting('company_header'), 'ISP Beta'));
});

test('writeRawSettings (jalur adminSetting lama): secret kosong/termask/hilang dipertahankan; updateSetting(secret, "") menghapus', async () => {
    await runWithTenant(alpha, async () => {
        const raw = sm.readRawSettings();
        assert.ok(!('server_port' in raw));
        raw.mikrotik_password = ''; // objek "disk-safe" lama mengosongkan secret
        raw.payment_gateway.tripay.api_key = '••••••••';
        delete raw.telegram_bot.bot_token;
        raw.mikrotik_host = '10.0.0.2';
        sm.writeRawSettings(raw);
        assert.strictEqual(sm.getSetting('mikrotik_host'), '10.0.0.2');
        assert.strictEqual(sm.getSetting('mikrotik_password'), 'alpha-mt-secret');
        assert.strictEqual(sm.getSetting('payment_gateway.tripay.api_key'), 'alpha-tripay-key');
        assert.strictEqual(sm.getSetting('telegram_bot.bot_token'), 'alpha-bot-token');
        sm.updateSetting('telegram_bot.bot_token', '');
        assert.strictEqual(sm.getSetting('telegram_bot.bot_token'), '');
    });
    await store.flush(alpha.id);
    const left = await owner((c) => c.query("SELECT 1 FROM public.tenant_settings WHERE tenant_id = $1 AND key = 'secret:telegram_bot.bot_token'", [alpha.id]));
    assert.strictEqual(left.rowCount, 0);
});

test('tenant tanpa settings termuat tidak menerima settings server (fail-safe)', async () => {
    const ghost = { id: crypto.randomUUID() };
    await runWithTenant(ghost, async () => {
        assert.strictEqual(sm.getSetting('mikrotik_host', 'kosong'), 'kosong');
        assert.strictEqual(sm.updateSetting('company_header', 'x'), false);
    });
});

test('default tenant baru: tanpa secret, placeholder, atau nilai produksi settings.json', () => {
    const d = buildDefaultTenantSettings({ companyName: 'ISP Baru' });
    assert.strictEqual(d.company_header, 'ISP Baru');
    assert.strictEqual(d.auto_suspension_enabled, false);
    const flat = JSON.stringify(d);
    assert.ok(!/your[_-]|XXXX/.test(flat), 'placeholder tersisa');
    const prod = JSON.parse(fs.readFileSync(path.join(ROOT, 'settings.json'), 'utf8'));
    if (prod.mikrotik_host) assert.ok(!flat.includes(`"${prod.mikrotik_host}"`), 'host MikroTik produksi bocor');
    assert.ok(!('server_port' in d));
});

test('mode tenant tidak pernah menulis settings.json, .env, atau managed-secrets global', async () => {
    await store.flush();
    assert.deepStrictEqual(guardedFiles.map(fileHash), hashesBefore);
});
