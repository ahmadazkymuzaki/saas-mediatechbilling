#!/usr/bin/env node
'use strict';

/**
 * Smoke test lapisan data pada DB_ENGINE=postgres — TANPA menyalakan server, worker, WhatsApp,
 * sampler SNMP, atau koneksi MikroTik/OLT/GenieACS (settings.json bisa menunjuk perangkat produksi).
 *
 * Alur: buat tenant uji sementara → di dalam konteks tenant: muat BillingManager (initDatabase),
 * jalankan migrasi startup legacy, panggil method baca utama, sisipkan & baca data contoh →
 * laporkan error SQL, DDL runtime yang objeknya belum ada di skema PostgreSQL → hapus tenant uji.
 *
 * Pemakaian: node scripts/pg/smoke-pg-mode.js
 */
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';

const crypto = require('crypto');
const { Client } = require('pg');

const errors = [];
const origError = console.error;
console.error = (...args) => {
    const text = args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    if (/SQLITE_|syntax|does not exist|violates|invalid input|operator|column|relation|PG-POOL|must appear/i.test(text)) errors.push(text.slice(0, 400));
    origError(...args);
};
process.on('unhandledRejection', (e) => errors.push(`unhandledRejection: ${e && e.message}`));

const ownerUrl = process.env.DATABASE_URL;
const tenant = { id: crypto.randomUUID(), slug: `zz-smoke-${Date.now().toString(36)}` };

async function withOwner(fn) {
    const c = new Client({ connectionString: ownerUrl, options: '-c search_path=public,gis,logs' });
    await c.connect();
    try {
        return await fn(c);
    } finally {
        await c.end();
    }
}

async function cleanup() {
    await withOwner(async (owner) => {
        await owner.query('BEGIN');
        await owner.query("SET LOCAL session_replication_role = 'replica'");
        const tables = await owner.query(`SELECT table_schema, table_name FROM information_schema.columns
            WHERE column_name = 'tenant_id' AND table_schema IN ('public','gis','logs') AND table_name <> 'tenants'`);
        for (const r of tables.rows) {
            await owner.query(`DELETE FROM "${r.table_schema}"."${r.table_name}" WHERE tenant_id = $1`, [tenant.id]);
        }
        await owner.query('DELETE FROM public.tenants WHERE id = $1', [tenant.id]);
        await owner.query('COMMIT');
    });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function step(results, name, fn) {
    const before = errors.length;
    try {
        const out = await fn();
        const n = Array.isArray(out) ? out.length : out && typeof out === 'object' ? Object.keys(out).length : out;
        results.push({ name, ok: errors.length === before, info: n, errors: errors.slice(before) });
    } catch (e) {
        results.push({ name, ok: false, info: null, errors: [...errors.slice(before), e.message] });
    }
}

async function main() {
    await withOwner((owner) => owner.query('INSERT INTO public.tenants (id, slug, name, status) VALUES ($1, $2, $3, $4)', [tenant.id, tenant.slug, 'Smoke Test', 'trial']));
    const { runWithTenant } = require('../../services/tenantContext');
    const pg = require('../../services/pgPool');
    const results = [];

    try {
        await runWithTenant(tenant, async () => {
            await step(results, 'require config/billing (initDatabase)', async () => {
                require('../../config/billing');
                await sleep(4000); // initDatabase memakai callback berantai
                return 'loaded';
            });
            const billing = require('../../config/billing');

            const migrations = [
                ['fcm_schema', () => require('../../migrations/fcm_schema').runFcmMigration()],
                ['technician_psb_schema', () => require('../../migrations/technician_psb_schema').ensureTechnicianPsbSchema()],
                ['google_oauth_schema', () => require('../../migrations/google_oauth_schema').runGoogleOAuthMigration()],
                ['security_hardening_schema', () => require('../../migrations/security_hardening_schema').runSecurityHardeningMigration()],
                ['apk_builder_schema', () => require('../../migrations/apk_builder_schema').runApkBuilderMigration()],
                ['backup_dr_schema', () => require('../../migrations/backup_dr_schema').runBackupDrMigration()],
            ];
            for (const [name, fn] of migrations) await step(results, `migrasi legacy ${name}`, fn);

            // Data contoh lewat API legacy (lastID dari RETURNING id)
            await step(results, 'insert package+customer+invoice (dbRun lastID)', async () => {
                const db = require('../../services/dbService');
                const pkg = await db.dbRun('INSERT INTO packages (name, speed, price, is_active) VALUES (?, ?, ?, 1)', ['Smoke 10M', '10 Mbps', 150000]);
                const cust = await db.dbRun(
                    "INSERT INTO customers (username, name, phone, package_id, status, join_date) VALUES (?, ?, ?, ?, 'active', datetime('now', '+7 hours'))",
                    ['smoke01', 'Pelanggan Smoke', '081200000001', pkg.lastID]
                );
                const inv = await db.dbRun(
                    "INSERT INTO invoices (customer_id, package_id, invoice_number, amount, due_date, status) VALUES (?, ?, ?, ?, date('now', '+7 hours'), 'unpaid')",
                    [cust.lastID, pkg.lastID, `INV-SMOKE-${Date.now()}`, 150000]
                );
                if (!pkg.lastID || !cust.lastID || !inv.lastID) throw new Error('lastID kosong');
                return { pkg: pkg.lastID, cust: cust.lastID, inv: inv.lastID };
            });

            const reads = [
                'getCoverageAreas', 'getTechnicians', 'getRouters', 'getPackages', 'getPublicPackages', 'getWebSettings',
                'getAllProducts', 'getCustomerStats', 'getCustomers', 'getInvoiceSummaryStats', 'getInvoices',
                'getUnpaidInvoices', 'getPaidInvoices', 'getInvoicesCount',
            ];
            for (const m of reads) {
                if (typeof billing[m] !== 'function') continue;
                await step(results, `billing.${m}()`, () => billing[m]());
            }
            await step(results, 'billing.getCustomerByUsername(smoke01)', async () => {
                const c = await billing.getCustomerByUsername('smoke01');
                if (!c || c.username !== 'smoke01') throw new Error('pelanggan uji tidak terbaca');
                return c;
            });
        });
    } finally {
        await sleep(500);
        const missing = pg.getSkippedDdl().filter((d) => d.missing);
        await cleanup().catch((e) => results.push({ name: 'cleanup', ok: false, errors: [e.message] }));
        await pg.close().catch(() => {});

        console.error = origError;
        console.log('\n================ SMOKE PG MODE ================');
        for (const r of results) {
            console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info !== undefined && r.info !== null ? `  (${typeof r.info === 'object' ? JSON.stringify(r.info) : r.info})` : ''}`);
            for (const e of r.errors || []) console.log(`        ↳ ${e}`);
        }
        console.log(`\nDDL runtime dilewati: ${pg.getSkippedDdl().length} objek; BELUM ADA di skema: ${missing.length}`);
        for (const m of missing) console.log(`  - ${m.object}`);
        const failed = results.filter((r) => !r.ok).length;
        console.log(`\nHasil: ${results.length - failed}/${results.length} PASS`);
        process.exit(failed || missing.length ? 1 : 0);
    }
}

main().catch(async (e) => {
    origError('Smoke gagal:', e);
    await cleanup().catch(() => {});
    process.exit(2);
});
