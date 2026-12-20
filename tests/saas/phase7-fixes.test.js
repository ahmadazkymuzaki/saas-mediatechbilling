'use strict';

// Phase 7: perbaikan yang muncul setelah data asli diimpor ke PostgreSQL.
//  - tabel konfigurasi singleton (CHECK id = 1) = satu baris PER TENANT (migrasi 012)
//  - updateWebSettings menyimpan baris milik tenant aktif (bukan id = 1 global)
//  - config/billing.js tidak lagi mencoba seed web_settings di luar konteks tenant (ditolak RLS)
//  - update kode / restart server diblokir untuk admin workspace di mode SaaS

require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');

const pg = require('../../services/pgPool');
const { runWithTenant } = require('../../services/tenantContext');

const sfx = crypto.randomBytes(3).toString('hex');
let A;
let B;

async function owner(fn) {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
        return await fn(c);
    } finally {
        await c.end();
    }
}

before(async () => {
    [A, B] = await owner(async (c) => {
        const out = [];
        for (const k of ['a', 'b']) {
            const r = await c.query(
                "INSERT INTO public.tenants (slug, name, status) VALUES ($1, $2, 'active') RETURNING id, slug",
                [`zz-p7${k}-${sfx}`, `Uji P7 ${k.toUpperCase()}`],
            );
            out.push(r.rows[0]);
        }
        return out;
    });
});

after(async () => {
    await owner((c) => purgeTenants(c, [A.id, B.id]));
    await pg.close();
});

test('migrasi 012: tabel singleton punya PK (tenant_id, id)', async () => {
    const rows = await owner(async (c) => (await c.query(
        `SELECT c.conrelid::regclass::text AS t, pg_get_constraintdef(c.oid) AS d FROM pg_constraint c
          WHERE c.contype = 'p' AND c.conrelid = ANY (ARRAY['public.email_settings', 'public.backup_drive_configs',
                'public.megadata_migration_config', 'public.noc_worker_state']::regclass[]) ORDER BY 1`,
    )).rows);
    assert.strictEqual(rows.length, 4);
    for (const r of rows) assert.strictEqual(r.d, 'PRIMARY KEY (tenant_id, id)', r.t);
});

test('email_settings: setiap tenant menyimpan baris id = 1 miliknya sendiri lewat jalur aplikasi', async () => {
    const save = (t, data) => runWithTenant(t, () => pg.dbRun('INSERT OR REPLACE INTO email_settings (id, data) VALUES (1, ?)', [JSON.stringify(data)]));
    const read = (t) => runWithTenant(t, () => pg.dbGet('SELECT data FROM email_settings WHERE id = 1'));
    await save(A, { from: 'a@example.test' });
    await save(B, { from: 'b@example.test' });
    await save(A, { from: 'a2@example.test' }); // upsert kedua (ON CONFLICT (tenant_id, id))
    assert.deepStrictEqual(JSON.parse((await read(A)).data), { from: 'a2@example.test' });
    assert.deepStrictEqual(JSON.parse((await read(B)).data), { from: 'b@example.test' });
});

test('config/billing: dimuat tanpa error RLS web_settings; updateWebSettings menyimpan baris tenant aktif', async () => {
    const logged = [];
    const orig = { error: console.error, warn: console.warn };
    console.error = (...a) => logged.push(a.join(' '));
    console.warn = (...a) => logged.push(a.join(' '));
    let billing;
    try {
        billing = require('../../config/billing');
        await new Promise((r) => setTimeout(r, 1500)); // init asinkron modul
    } finally {
        console.error = orig.error;
        console.warn = orig.warn;
    }
    assert.ok(!logged.some((l) => /web_settings/.test(l) && /row-level security/i.test(l)), logged.filter((l) => /web_settings/.test(l)).join('\n'));

    // Baris web_settings per tenant (seperti hasil provisioning): id dari sequence bersama, jadi bukan 1.
    await owner(async (c) => {
        for (const t of [A, B]) {
            await c.query("INSERT INTO public.web_settings (tenant_id, hero_title) VALUES ($1, 'awal')", [t.id]);
        }
    });
    const payload = (title) => ({ active_theme: 'modern-dark', hero_title: title, hero_subtitle: 's', about_us: 'a', contact_phone: '', contact_email: '', contact_address: '', contact_wa: '', logo_url: '', hero_banner_url: '', is_bot_active: 1, ai_sop_prompt: 'p' });
    await runWithTenant(B, () => billing.updateWebSettings(payload('Judul B')));
    const titles = await owner(async (c) => (await c.query(
        'SELECT tenant_id, hero_title FROM public.web_settings WHERE tenant_id = ANY($1::uuid[])', [[A.id, B.id]],
    )).rows);
    assert.strictEqual(titles.find((r) => r.tenant_id === B.id).hero_title, 'Judul B');
    assert.strictEqual(titles.find((r) => r.tenant_id === A.id).hero_title, 'awal', 'tenant lain tidak berubah');
    assert.strictEqual((await runWithTenant(B, () => billing.getWebSettings())).hero_title, 'Judul B');
});

test('updateInvoiceStatus menulis payment_date WIB-naif (keputusan §12.4), dibaca aplikasi tanpa zona', async () => {
    const billing = require('../../config/billing');
    const { nowWibSql } = require('../../utils/billingPeriod');
    const invId = await owner(async (c) => {
        const p = await c.query("INSERT INTO public.packages (tenant_id, name, speed, price) VALUES ($1, 'Uji P7', '10 Mbps', 100000) RETURNING id", [A.id]);
        const cu = await c.query("INSERT INTO public.customers (tenant_id, username, name, phone, package_id) VALUES ($1, $2, 'Uji P7', '0800', $3) RETURNING id", [A.id, `zzp7_${sfx}`, p.rows[0].id]);
        const i = await c.query(
            "INSERT INTO public.invoices (tenant_id, customer_id, package_id, invoice_number, amount, due_date, status) VALUES ($1, $2, $3, $4, 100000, '2026-12-31', 'unpaid') RETURNING id",
            [A.id, cu.rows[0].id, p.rows[0].id, `INV-ZZP7-${sfx}`],
        );
        return i.rows[0].id;
    });
    const before = nowWibSql();
    const res = await runWithTenant(A, () => billing.updateInvoiceStatus(invId, 'paid', 'cash'));
    const after = nowWibSql();
    assert.match(res.payment_date, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, 'bukan ISO-UTC');
    const row = await runWithTenant(A, () => pg.dbGet('SELECT payment_date FROM invoices WHERE id = ?', [invId]));
    assert.ok(row.payment_date >= before && row.payment_date <= after, `${row.payment_date} di luar [${before}, ${after}]`);
});

test('mode SaaS: update kode & restart server diblokir untuk workspace', async () => {
    const guard = require('../../middleware/saasPlatformOperationGuard');
    const app = express();
    app.set('view engine', 'ejs');
    app.set('views', require('path').join(__dirname, '..', '..', 'views'));
    const reached = [];
    app.use(guard.PATHS, guard);
    app.use((req, res) => {
        reached.push(req.path);
        res.json({ ok: true });
    });
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const call = (method, p, accept = 'application/json') => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { accept } }, (res) => {
            let body = '';
            res.on('data', (d) => (body += d));
            res.on('end', () => resolve({ status: res.statusCode, body }));
        });
        req.on('error', reject);
        req.end();
    });
    try {
        for (const [m, p] of [['POST', '/admin/update/perform'], ['POST', '/admin/update/upload'], ['POST', '/admin/update/restart'], ['POST', '/admin/billing/system/update'], ['GET', '/admin/billing/system/check-update']]) {
            const r = await call(m, p);
            assert.strictEqual(r.status, 403, `${m} ${p}`);
            assert.match(r.body, /operator platform/);
        }
        const page = await call('GET', '/admin/update', 'text/html');
        assert.strictEqual(page.status, 403);
        assert.match(page.body, /Pembaruan sistem tidak tersedia/);
        const other = await call('GET', '/admin/billing/invoices');
        assert.strictEqual(other.status, 200);
        assert.deepStrictEqual(reached, ['/admin/billing/invoices']);
    } finally {
        server.close();
    }
});
