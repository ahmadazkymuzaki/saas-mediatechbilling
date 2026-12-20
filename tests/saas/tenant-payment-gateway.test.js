'use strict';

// Payment gateway per tenant (Phase 4): kredensial di tenant_settings (terenkripsi), bukan .env global.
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
const sm = require('../../config/settingsManager');
const pgw = require('../../config/payment-gateways');

const ROOT = path.join(__dirname, '..', '..');
const alpha = { id: crypto.randomUUID(), slug: `zz-test-pay-a-${Date.now().toString(36)}` };
const beta = { id: crypto.randomUUID(), slug: `zz-test-pay-b-${Date.now().toString(36)}` };
const hash = (p) => (fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : 'none');
const guarded = ['.env', 'settings.json', 'data/.managed-secrets.json'].map((f) => path.join(ROOT, f));
let before0;

async function owner(fn) {
    const c = new Client({ connectionString: process.env.DATABASE_URL, options: '-c search_path=public,gis,logs' });
    await c.connect();
    try {
        return await fn(c);
    } finally {
        await c.end();
    }
}
const inTenant = (t, fn) => runWithTenant(t, async () => {
    await sm.ensureTenantSettings(t.id);
    return fn();
});

before(async () => {
    before0 = guarded.map(hash);
    await owner(async (c) => {
        for (const t of [alpha, beta]) await c.query('INSERT INTO public.tenants (id, slug, name, status) VALUES ($1, $2, $3, $4)', [t.id, t.slug, t.slug, 'trial']);
    });
    await store.importAll(alpha.id, { company_header: 'Alpha', payment_gateway: { active: null } });
    await store.importAll(beta.id, { company_header: 'Beta', payment_gateway: { active: null } });
});

after(async () => {
    await store.flush();
    await owner(async (c) => {
        await purgeTenants(c, [alpha.id, beta.id]);
    });
    await pg.close();
});

test('saveProviderConfig + setProviderEnabled menyimpan ke tenant aktif saja', async () => {
    await inTenant(alpha, async () => {
        const r = await pgw.saveProviderConfig('tripay', { mode: 'sandbox', merchant_code: 'T-ALPHA', api_key: 'DEV-alpha-api', private_key: 'alpha-priv' });
        assert.strictEqual(r.configured, true);
        pgw.setProviderEnabled('tripay', true);
        const cfg = pgw.getProviderConfig('tripay');
        assert.strictEqual(cfg.enabled, true);
        assert.strictEqual(cfg.merchant_code, 'T-ALPHA');
        assert.strictEqual(cfg.api_key, 'DEV-alpha-api');
        assert.strictEqual(cfg.private_key, 'alpha-priv');
        assert.strictEqual(pgw.getActiveGatewayId(), 'tripay');
    });
    await inTenant(beta, async () => {
        const cfg = pgw.getProviderConfig('tripay');
        assert.strictEqual(cfg.enabled, false);
        assert.strictEqual(cfg.api_key, '');
        assert.strictEqual(cfg.merchant_code, '');
        assert.ok(!pgw.getActiveGatewayId());
    });
});

test('secret gateway tersimpan terenkripsi di DB', async () => {
    await store.flush(alpha.id);
    const rows = await owner((c) => c.query('SELECT key, value_json::text AS v, is_encrypted FROM public.tenant_settings WHERE tenant_id = $1', [alpha.id]));
    const dump = rows.rows.map((r) => r.v).join('\n');
    assert.ok(!dump.includes('DEV-alpha-api') && !dump.includes('alpha-priv'));
    const sec = rows.rows.filter((r) => r.key.startsWith('secret:payment_gateway.tripay.'));
    assert.deepStrictEqual(sec.map((r) => r.key).sort(), ['secret:payment_gateway.tripay.api_key', 'secret:payment_gateway.tripay.private_key']);
    assert.ok(sec.every((r) => r.is_encrypted));
});

test('nilai termask/kosong mempertahankan secret; clearProviderSecrets menghapus & menonaktifkan', async () => {
    await inTenant(alpha, async () => {
        await pgw.saveProviderConfig('tripay', { merchant_code: 'T-ALPHA-2', api_key: '••••••••', private_key: '' });
        let cfg = pgw.getProviderConfig('tripay');
        assert.strictEqual(cfg.merchant_code, 'T-ALPHA-2');
        assert.strictEqual(cfg.api_key, 'DEV-alpha-api');
        assert.strictEqual(cfg.private_key, 'alpha-priv');
        assert.strictEqual(cfg.enabled, true);
        await pgw.clearProviderSecrets('tripay');
        cfg = pgw.getProviderConfig('tripay');
        assert.strictEqual(cfg.api_key, '');
        assert.strictEqual(cfg.enabled, false);
        assert.strictEqual(cfg.merchant_code, 'T-ALPHA-2');
    });
});

test('PaymentGatewayManager singleton memakai kredensial per tenant & reinit saat settings berubah', async () => {
    const PaymentGatewayManager = require('../../config/paymentGateway');
    const mgr = new PaymentGatewayManager();
    await inTenant(alpha, async () => {
        await pgw.saveProviderConfig('tripay', { mode: 'sandbox', merchant_code: 'T-ALPHA', api_key: 'DEV-alpha-api', private_key: 'alpha-priv' });
        pgw.setProviderEnabled('tripay', true);
        assert.strictEqual(mgr.getActiveGateway(), 'tripay');
        assert.ok(mgr.gateways.tripay);
        assert.strictEqual(mgr.configs.tripay.api_key, 'DEV-alpha-api');
    });
    await inTenant(beta, async () => {
        assert.strictEqual(mgr.getActiveGateway(), null);
        assert.deepStrictEqual(Object.keys(mgr.gateways), []);
    });
});

test('webhook /payment/webhook/<tenant>/<gateway>: tenant dari URL, kredensial gateway milik tenant itu', async () => {
    const express = require('express');
    const request = require('supertest');
    const app = express();
    app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
    app.use('/payment', require('../../routes/payment'));
    const body = { merchant_ref: 'INV-ZZ-TEST-1', reference: 'T0001', status: 'PAID', total_amount: 1000 };

    const unknownTenant = await request(app).post('/payment/webhook/zz-tidak-ada/tripay').send(body);
    assert.strictEqual(unknownTenant.status, 404);
    const unknownGateway = await request(app).post(`/payment/webhook/${alpha.slug}/paypal`).send(body);
    assert.strictEqual(unknownGateway.status, 404);

    // Alpha: tripay aktif (private key milik alpha) → signature palsu ditolak 401
    const a = await request(app).post(`/payment/webhook/${alpha.slug}/tripay`).set('X-Callback-Signature', 'palsu').send(body);
    assert.strictEqual(a.status, 401, JSON.stringify(a.body));
    // Beta: tidak punya tripay → gateway tidak tersedia (400), bukan memakai kredensial alpha
    const b = await request(app).post(`/payment/webhook/${beta.id}/tripay`).set('X-Callback-Signature', 'palsu').send(body);
    assert.strictEqual(b.status, 400, JSON.stringify(b.body));
});

test('URL callback/webhook memuat tenant di mode SaaS, tetap lama tanpa tenant', async () => {
    const tw = require('../../services/saas/tenantWebhook');
    assert.strictEqual(tw.paymentWebhookPath('tripay'), '/payment/webhook/tripay');
    assert.strictEqual(tw.voucherWebhookPath(), '/voucher/payment-webhook');
    await runWithTenant(alpha, async () => {
        assert.strictEqual(tw.paymentWebhookPath('tripay'), `/payment/webhook/${alpha.slug}/tripay`);
        assert.strictEqual(tw.voucherWebhookPath(), `/voucher/payment-webhook/${alpha.slug}`);
        await sm.ensureTenantSettings(alpha.id);
        const st = pgw.getAllProvidersPublicStatus().providers.midtrans;
        assert.ok(st.webhookUrl.endsWith(`/payment/webhook/${alpha.slug}/midtrans`), st.webhookUrl);
    });
});

test('.env, settings.json, managed-secrets tidak tersentuh', async () => {
    await store.flush();
    assert.deepStrictEqual(guarded.map(hash), before0);
});
