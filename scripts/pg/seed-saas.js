#!/usr/bin/env node
'use strict';

/**
 * Seed paket SaaS default (Starter / Pro / Enterprise) ke public.saas_plans.
 * Idempoten: paket yang sudah ada (berdasarkan code) TIDAK ditimpa, agar harga/kuota yang sudah diubah
 * Superadmin tetap aman. Pakai --update untuk menyamakan ulang paket default dengan nilai di file ini.
 *
 *   npm run db:seed-saas [-- --update] [-- --dry-run]
 */
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';

const args = process.argv.slice(2);
const update = args.includes('--update');
const dryRun = args.includes('--dry-run');

const yearly = (monthly) => Math.round(monthly * 12 * 0.8); // tahunan hemat 20%

const PLANS = [
    {
        code: 'starter',
        name: 'Starter',
        tagline: 'Untuk RT-RW Net yang baru tumbuh',
        price_monthly: 199000,
        max_customers: 300,
        max_routers: 1,
        max_olts: 1,
        max_aps: 3,
        max_admins: 2,
        features: { whatsapp_bot: false, gis_fnms: false, noc_olt: false, digital_signature: false, custom_domain: false },
        is_popular: false,
        sort_order: 10,
    },
    {
        code: 'pro',
        name: 'Pro / Growth',
        tagline: 'Paling populer untuk ISP lokal',
        price_monthly: 499000,
        max_customers: 1500,
        max_routers: 5,
        max_olts: 5,
        max_aps: 25,
        max_admins: 5,
        features: { whatsapp_bot: true, gis_fnms: true, noc_olt: true, digital_signature: false, custom_domain: false },
        is_popular: true,
        sort_order: 20,
    },
    {
        code: 'enterprise',
        name: 'Enterprise',
        tagline: 'Tanpa batas, TTE, custom domain & prioritas',
        price_monthly: 1299000,
        max_customers: null,
        max_routers: null,
        max_olts: null,
        max_aps: null,
        max_admins: null,
        features: { whatsapp_bot: true, gis_fnms: true, noc_olt: true, digital_signature: true, custom_domain: true, priority_support: true },
        is_popular: false,
        sort_order: 30,
    },
];

async function main() {
    const { getOwnerPool } = require('../../services/pgPool');
    const pool = getOwnerPool();
    const client = await pool.connect();
    let inserted = 0;
    let updated = 0;
    let kept = 0;
    try {
        await client.query('BEGIN');
        await client.query("SET LOCAL app.bypass_rls = 'on'"); // saas_plans: tulis hanya konteks platform (RLS 011)
        for (const p of PLANS) {
            const values = [
                p.code, p.name, p.tagline, p.price_monthly, yearly(p.price_monthly), p.max_customers, p.max_routers,
                p.max_olts, p.max_aps, p.max_admins, JSON.stringify(p.features), p.is_popular, p.sort_order,
            ];
            const r = await client.query(
                `INSERT INTO public.saas_plans (code, name, tagline, price_monthly, price_yearly, max_customers, max_routers,
                        max_olts, max_aps, max_admins, features, is_popular, sort_order)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13)
                 ON CONFLICT (code) DO ${update
                     ? `UPDATE SET name = EXCLUDED.name, tagline = EXCLUDED.tagline, price_monthly = EXCLUDED.price_monthly,
                        price_yearly = EXCLUDED.price_yearly, max_customers = EXCLUDED.max_customers, max_routers = EXCLUDED.max_routers,
                        max_olts = EXCLUDED.max_olts, max_aps = EXCLUDED.max_aps, max_admins = EXCLUDED.max_admins,
                        features = EXCLUDED.features, is_popular = EXCLUDED.is_popular, sort_order = EXCLUDED.sort_order, updated_at = now()`
                     : 'NOTHING'}
                 RETURNING (xmax = 0) AS inserted`,
                values
            );
            if (!r.rows.length) kept++;
            else if (r.rows[0].inserted) inserted++;
            else updated++;
        }
        await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
        await pool.end();
    }
    console.log(`${dryRun ? '[DRY-RUN] ' : ''}Paket SaaS: ${inserted} baru, ${updated} diperbarui, ${kept} dibiarkan (sudah ada).`);
}

main().catch((err) => {
    console.error(`Seed paket SaaS gagal: ${err.message}`);
    process.exit(1);
});
