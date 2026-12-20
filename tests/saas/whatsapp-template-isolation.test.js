'use strict';

// Regresi (2026-12-20): config/whatsapp-notifications.js satu instance untuk seluruh proses → template WhatsApp
// yang diedit ISP A ikut dipakai pesan ISP B, dan cadangannya ditulis ke data/whatsapp-templates.json global.
// Mode SaaS kini menyimpan cache template per tenant; mode SQLite tetap satu set (kunci '_').
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';
const os = require('os');
const fs = require('fs');
const path = require('path');
const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-wa-tpl-'));
process.env.TENANT_STORAGE_ROOT = storageRoot;

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');
const pg = require('../../services/pgPool');
const { runWithTenant } = require('../../services/tenantContext');

const sfx = Date.now().toString(36);
const A = Object.freeze({ id: crypto.randomUUID(), slug: `zz-tpl-a-${sfx}` });
const B = Object.freeze({ id: crypto.randomUUID(), slug: `zz-tpl-b-${sfx}` });
const C = Object.freeze({ id: crypto.randomUUID(), slug: `zz-tpl-c-${sfx}` });
const LEGACY_FILE = path.resolve(__dirname, '../../data/whatsapp-templates.json');
let wn;

async function owner(fn) {
    const c = new Client({ connectionString: process.env.DATABASE_URL, options: '-c search_path=public,gis,logs' });
    await c.connect();
    try {
        return await fn(c);
    } finally {
        await c.end();
    }
}

const dbTemplate = (t, id) =>
    owner(async (c) => (await c.query('SELECT template FROM public.whatsapp_templates WHERE tenant_id = $1 AND id = $2', [t.id, id])).rows[0]);
const mtime = () => (fs.existsSync(LEGACY_FILE) ? fs.statSync(LEGACY_FILE).mtimeMs : null);

before(async () => {
    await owner(async (c) => {
        for (const t of [A, B, C]) await c.query('INSERT INTO public.tenants (id, slug, name, status) VALUES ($1, $2, $3, $4)', [t.id, t.slug, t.slug, 'trial']);
        const ins = 'INSERT INTO public.whatsapp_templates (tenant_id, id, title, template, enabled) VALUES ($1, $2, $3, $4, 1)';
        await c.query(ins, [A.id, 'invoice_created', 'Tagihan', 'TAGIHAN ISP ALPHA {customer_name}']);
        await c.query(ins, [B.id, 'invoice_created', 'Tagihan', 'TAGIHAN ISP BETA {customer_name}']);
        await c.query(ins, [C.id, 'payment_received', 'Lunas', 'LUNAS KUSTOM ISP C']);
    });
    wn = require('../../config/whatsapp-notifications');
});

after(async () => {
    await owner((c) => purgeTenants(c, [A.id, B.id, C.id]));
    await pg.close();
    fs.rmSync(storageRoot, { recursive: true, force: true });
});

test('setiap tenant membaca template miliknya sendiri dari DB', async () => {
    const a = await runWithTenant(A, async () => (await wn.ensureTemplatesLoaded(), wn.templates.invoice_created.template));
    const b = await runWithTenant(B, async () => (await wn.ensureTemplatesLoaded(), wn.templates.invoice_created.template));
    assert.strictEqual(a, 'TAGIHAN ISP ALPHA {customer_name}');
    assert.strictEqual(b, 'TAGIHAN ISP BETA {customer_name}');
});

test('edit template oleh tenant A tidak mengubah template tenant B (memori & DB), tanpa file global', async () => {
    const before = mtime();
    const n = await runWithTenant(A, () => wn.updateTemplates({ invoice_created: { template: 'ALPHA DIUBAH', enabled: true } }));
    assert.strictEqual(n, 1);
    assert.strictEqual(await runWithTenant(A, async () => wn.getTemplates().invoice_created.template), 'ALPHA DIUBAH');
    assert.strictEqual(await runWithTenant(B, async () => wn.getTemplates().invoice_created.template), 'TAGIHAN ISP BETA {customer_name}');
    assert.strictEqual((await dbTemplate(A, 'invoice_created')).template, 'ALPHA DIUBAH');
    assert.strictEqual((await dbTemplate(B, 'invoice_created')).template, 'TAGIHAN ISP BETA {customer_name}');
    assert.strictEqual(mtime(), before, 'data/whatsapp-templates.json tidak boleh ditulis di mode SaaS');
});

test('simpan pertama tenant yang belum dimuat tidak menimpa template kustomnya dengan default', async () => {
    await runWithTenant(C, () => wn.updateTemplates({ invoice_created: { template: 'C TAGIHAN BARU', enabled: true } }));
    assert.strictEqual((await dbTemplate(C, 'payment_received')).template, 'LUNAS KUSTOM ISP C');
    assert.strictEqual((await dbTemplate(C, 'invoice_created')).template, 'C TAGIHAN BARU');
});

test('tanpa konteks tenant: tidak melihat template tenant mana pun dan tidak menulis file global', () => {
    const t = wn.templates.invoice_created.template;
    assert.ok(!/ALPHA|BETA|C TAGIHAN/.test(t));
    assert.strictEqual(wn.saveTemplates(), false);
});

test('mode SQLite: satu set template (kunci tetap) dan file cadangan tetap dipakai', () => {
    process.env.DB_ENGINE = 'sqlite';
    try {
        const outside = wn._templateKey();
        const inside = runWithTenant(A, () => wn._templateKey());
        assert.strictEqual(outside, '_');
        assert.strictEqual(inside, '_');
        assert.strictEqual(wn.usesLegacyTemplateFile(), true);
    } finally {
        process.env.DB_ENGINE = 'postgres';
    }
});
