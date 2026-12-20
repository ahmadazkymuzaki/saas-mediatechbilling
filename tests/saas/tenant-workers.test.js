'use strict';

// Orkestrator job per tenant (Phase 4): jadwal dari settings tiap tenant, konteks tenant benar, tenant non-aktif dilewati.
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');

const pg = require('../../services/pgPool');
const store = require('../../services/saas/tenantSettingsStore');
const orch = require('../../services/saas/saasWorkerOrchestrator');
const { getCurrentTenantId } = require('../../services/tenantContext');
const { getSetting } = require('../../config/settingsManager');

const sfx = Date.now().toString(36);
const A = { id: crypto.randomUUID(), slug: `zz-test-wrk-a-${sfx}`, status: 'active' };
const B = { id: crypto.randomUUID(), slug: `zz-test-wrk-b-${sfx}`, status: 'trial' };
const S = { id: crypto.randomUUID(), slug: `zz-test-wrk-s-${sfx}`, status: 'suspended' };
const mine = new Set([A.id, B.id, S.id]);
// 2026-12-01 10:00 WIB = 03:00 UTC
const at = (hhmm, day = 1) => {
    const [h, m] = hhmm.split(':').map(Number);
    return new Date(Date.UTC(2026, 11, day, h - 7, m));
};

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
    await owner(async (c) => {
        for (const t of [A, B, S]) await c.query('INSERT INTO public.tenants (id, slug, name, status) VALUES ($1, $2, $3, $4)', [t.id, t.slug, t.slug, t.status]);
    });
    await store.importAll(A.id, { company_header: 'Alpha', auto_suspension_enabled: true, auto_suspension_time: '10:00', billing_generation_day: 1 });
    await store.importAll(B.id, { company_header: 'Beta', auto_suspension_enabled: true, auto_suspension_time: '10:30', billing_generation_day: 5 });
    await store.importAll(S.id, { company_header: 'Suspended', auto_suspension_enabled: true, auto_suspension_time: '10:00' });
    orch._resetTenantCache();
});

after(async () => {
    orch.stop();
    await store.flush();
    await owner(async (c) => {
        await purgeTenants(c, [...mine]);
    });
    await pg.close();
});

test('cronMatches: 5/6 field, langkah, daftar, zona Asia/Jakarta', () => {
    assert.ok(orch.cronMatches('0 8 1 * *', at('08:00', 1)));
    assert.ok(!orch.cronMatches('0 8 1 * *', at('08:00', 2)));
    assert.ok(orch.cronMatches('0 30 10 * * *', at('10:30')));
    assert.ok(!orch.cronMatches('0 30 10 * * *', at('10:31')));
    assert.ok(orch.cronMatches('0 */6 * * *', at('18:00')));
    assert.ok(!orch.cronMatches('0 */6 * * *', at('19:00')));
    assert.ok(orch.cronMatches('0 0,6,12,18 * * *', at('12:00')));
    assert.ok(orch.cronMatches('59 23 5 * *', at('23:59', 5)));
});

test('tick: job jalan per tenant sesuai jam di settings tenant, dalam konteks tenant yang benar', async () => {
    const calls = [];
    // Hanya job uji yang boleh jalan saat tick (DB dev bisa berisi tenant ISP hasil impor).
    const otherJobs = new Map(orch._jobs);
    orch._jobs.clear();
    orch.registerJob({
        name: 'zz_test_suspension',
        cron: (s) => {
            const [h, m] = String(s.get('auto_suspension_time', '')).split(':');
            return `0 ${parseInt(m, 10)} ${parseInt(h, 10)} * * *`;
        },
        enabled: (s) => s.bool('auto_suspension_enabled', false),
        run: async () => calls.push({ tenant: getCurrentTenantId(), company: getSetting('company_header') }),
    });
    try {
        await orch.tick(at('10:00'));
        await new Promise((r) => setTimeout(r, 300));
        const at1000 = calls.filter((c) => mine.has(c.tenant));
        assert.deepStrictEqual(at1000, [{ tenant: A.id, company: 'Alpha' }], 'hanya tenant A (10:00); tenant suspended dilewati');

        calls.length = 0;
        await orch.tick(at('10:30'));
        await new Promise((r) => setTimeout(r, 300));
        assert.deepStrictEqual(calls.filter((c) => mine.has(c.tenant)), [{ tenant: B.id, company: 'Beta' }]);
    } finally {
        orch._jobs.delete('zz_test_suspension');
        for (const [k, v] of otherJobs) orch._jobs.set(k, v);
    }
});

test('error satu tenant tidak menghentikan tenant lain; forEachTenant mengikuti status', async () => {
    const seen = [];
    const res = await orch.forEachTenant('zz_test_each', async (t) => {
        seen.push(t.id);
        if (t.id === A.id) throw new Error('gagal sengaja');
        return getCurrentTenantId();
    });
    const minePart = res.filter((r) => [A.slug, B.slug, S.slug].includes(r.tenant));
    assert.ok(seen.includes(A.id) && seen.includes(B.id) && !seen.includes(S.id));
    assert.ok(minePart.find((r) => r.tenant === A.slug).error);
    assert.strictEqual(minePart.find((r) => r.tenant === B.slug).result, B.id);
});

test('InvoiceScheduler mode SaaS: 9 job per tenant terdaftar, tanpa cron global', async () => {
    const before = new Set(orch._jobs.keys());
    const scheduler = require('../../config/scheduler');
    orch.stop();
    const names = [...orch._jobs.keys()].filter((n) => !before.has(n));
    assert.deepStrictEqual(names.sort(), [
        'broadcast_granular', 'monthly_invoice_generation', 'monthly_reset', 'monthly_summary',
        'payment_reminders', 'service_restoration', 'service_suspension', 'sqlite_import_cleanup', 'voucher_cleanup',
    ]);
    assert.deepStrictEqual(Object.keys(scheduler.jobs), []);
    assert.deepStrictEqual(Object.keys(scheduler.staticJobs), []);
    // Evaluasi jadwal tenant B (tanggal tagihan 5) vs A (tanggal 1) untuk job generate invoice
    const gen = orch._jobs.get('monthly_invoice_generation');
    const sA = { get: (k, d) => (k === 'billing_generation_day' ? 1 : d), bool: () => true };
    const sB = { get: (k, d) => (k === 'billing_generation_day' ? 5 : d), bool: () => true };
    assert.ok(orch.cronMatches(gen.cron(sA), at('08:00', 1)) && !orch.cronMatches(gen.cron(sB), at('08:00', 1)));
    assert.ok(orch.cronMatches(gen.cron(sB), at('08:00', 5)));
});

test('mikrotikBackupService: jadwal dari settings tenant & folder ekspor per tenant (tidak berbagi file antar tenant)', async () => {
    const { runWithTenant } = require('../../services/tenantContext');
    const svc = require('../../services/mikrotikBackupService');
    svc.initScheduler();
    orch.stop();
    const job = orch._jobs.get('mikrotik_backup');
    assert.ok(job, 'job mikrotik_backup terdaftar');
    assert.strictEqual(job.cron({ get: () => 'daily' }), '0 1 * * *');
    assert.strictEqual(job.cron({ get: () => 'weekly' }), '0 1 * * 0');
    assert.strictEqual(job.cron({ get: () => 'off' }), null);
    assert.deepStrictEqual(svc.jobs, {}, 'tanpa cron global di mode SaaS');

    // Ekspor memakai nama file berbasis tanggal → folder harus berbeda per tenant
    const dirs = {};
    for (const t of [A, B]) dirs[t.id] = await runWithTenant(t, async () => require('../../services/saas/tenantStorage').resolvePath('tmp/backups'));
    assert.notStrictEqual(dirs[A.id], dirs[B.id]);
    assert.ok(dirs[A.id].includes(A.id) && dirs[B.id].includes(B.id));
});

test('WA guard: socket tunggal hanya boleh dipakai tenant default; tenant lain diblokir', async () => {
    const guard = require('../../services/saas/waTenantGuard');
    const { runWithTenant } = require('../../services/tenantContext');
    const prev = process.env.DEFAULT_TENANT_SLUG;
    process.env.DEFAULT_TENANT_SLUG = A.slug;
    guard._reset();
    try {
        await guard.assertMaySend(); // tanpa konteks tenant (jalur lama) → boleh
        await runWithTenant(A, () => guard.assertMaySend());
        await assert.rejects(() => runWithTenant(B, () => guard.assertMaySend()), (e) => e.code === 'WA_TENANT_MISMATCH');
    } finally {
        process.env.DEFAULT_TENANT_SLUG = prev;
        guard._reset();
    }
});
