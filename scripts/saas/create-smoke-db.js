#!/usr/bin/env node
'use strict';

/**
 * Buat database smoke test terisolasi dari DB SaaS (Phase 8, keputusan user 2026-12-20).
 *
 *   1. Salinan data:
 *      - mode template (default bila DB sumber idle): CREATE DATABASE <sumber>_smoke TEMPLATE <sumber>;
 *      - mode cutover (--fresh, atau otomatis bila DB sumber sedang dipakai, mis. pgAdmin terbuka): DB kosong →
 *        db:migrate → db:seed-saas → impor SQLite (data/*.db, read-only) → persis urutan cutover produksi §12.5.
 *        Laporan impor ditulis ke folder sementara (docs/ tidak ditimpa).
 *   2. (opsional, default) impor settings.json & secret ke tenant default DI DB SMOKE (db:import-settings)
 *   3. Sanitasi DI DB SMOKE: setiap alamat perangkat (router, OLT, AP, ONU, NOC, monitor, ACS/TR-069, WireGuard,
 *      IP statis) dan host/URL di settings tenant diganti alamat dokumentasi yang tidak dapat dirutekan
 *      (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, lalu 198.18.0.0/15). Pemetaan 1:1 per nilai sehingga
 *      constraint UNIQUE tetap terpenuhi. Nilai asli tidak pernah dicetak.
 *
 * Nama target WAJIB berakhiran "_smoke"; hanya DB itu yang boleh di-DROP (--recreate).
 *
 * Pemakaian:
 *   node scripts/saas/create-smoke-db.js [--target billing_saas_smoke] [--recreate] [--fresh] [--no-settings]
 * Keluaran: URL koneksi smoke di stdout baris terakhir sebagai JSON {ownerUrl, appUrl} TANPA password
 *           (password diambil ulang dari .env oleh pemanggil).
 */
const path = require('path');
const { spawnSync } = require('child_process');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '..', '..');
require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });

const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i > -1 ? process.argv[i + 1] : null;
};
const flag = (name) => process.argv.includes(name);

function runStep(label, args, env) {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env, DB_ENGINE: 'postgres' }, timeout: 1800000, maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`${label} gagal (exit ${r.status}): ${String(r.stderr || r.stdout).slice(-800)}`);
    console.log(`  ✓ ${label} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    return r.stdout;
}

function withDb(url, db) {
    const u = new URL(url);
    u.pathname = `/${db}`;
    return u.toString();
}
const qi = (id) => `"${String(id).replace(/"/g, '""')}"`;

// ---- Pemetaan alamat → alamat tak terutekan ----
const POOLS = ['192.0.2.', '198.51.100.', '203.0.113.'];
const mapping = new Map();
function fakeIp() {
    const n = mapping.size;
    if (n < 254 * POOLS.length) return `${POOLS[Math.floor(n / 254)]}${(n % 254) + 1}`;
    const m = n - 254 * POOLS.length; // 198.18.0.0/15
    return `198.${18 + Math.floor(m / 65024)}.${Math.floor((m % 65024) / 254)}.${(m % 254) + 1}`;
}
function mapHost(host) {
    const h = String(host).toLowerCase();
    if (h === 'localhost' || /^127\./.test(h) || h === '::1' || h.endsWith('.invalid') || h.endsWith('.test') || h.endsWith('.example')) return host;
    if (/^(192\.0\.2|198\.51\.100|203\.0\.113|198\.1[89])\./.test(h)) return host; // sudah tersanitasi
    if (!mapping.has(h)) mapping.set(h, fakeIp());
    return mapping.get(h);
}

const RE_IPV4 = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g;
const RE_URL = /\b([a-z][a-z0-9+.-]*:\/\/)(?:[^@/\s"']*@)?([^:/\s"'?#]+)/gi;
const RE_HOSTNAME = /^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,63}$/i;

/** Ganti semua host/IP di dalam teks (URL, IP, atau hostname polos). */
function sanitizeText(value) {
    if (typeof value !== 'string' || !value) return value;
    let out = value.replace(RE_URL, (m, scheme, host) => `${scheme}${mapHost(host)}`);
    out = out.replace(RE_IPV4, (ip) => mapHost(ip));
    const t = out.trim();
    if (RE_HOSTNAME.test(t) && !t.includes('@')) out = mapHost(t);
    return out;
}

/** Kolom alamat perangkat yang dipakai untuk menyambung (hasil survei skema Phase 8). */
const DEVICE_COLUMNS = [
    ['public', 'routers', 'ip_address'],
    ['public', 'olts', 'ip_address'],
    ['public', 'olt_devices', 'host'],
    ['public', 'access_points', 'ip_address'],
    ['public', 'onu_devices', 'ip_address'],
    ['public', 'noc_devices', 'host'],
    ['public', 'noc_network_targets', 'gateway_ip'],
    ['public', 'noc_network_targets', 'target_ips_json'],
    ['public', 'monitors', 'target'],
    ['public', 'acsl_device', 'ip'],
    ['public', 'acsl_device', 'wan_ip'],
    ['public', 'acsl_url', 'url'],
    ['public', 'customers', 'static_ip'],
    ['public', 'wireguard_peers', 'tunnel_ip'],
];

const HOST_LEAF_RE = /(host|hostname|_ip|^ip|ip_address|url|uri|server|endpoint|gateway|target|address)$/i;

function sanitizeJson(node, leaf = '') {
    if (typeof node === 'string') return HOST_LEAF_RE.test(leaf) ? sanitizeText(node) : node;
    if (Array.isArray(node)) return node.map((x) => sanitizeJson(x, leaf));
    if (node && typeof node === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(node)) out[k] = sanitizeJson(v, k);
        return out;
    }
    return node;
}

async function main() {
    let fresh = false;
    let importReport = null;
    const ownerUrl = process.env.DATABASE_URL;
    const appUrl = process.env.APP_DATABASE_URL;
    if (!ownerUrl) throw new Error('DATABASE_URL belum di-set');
    const source = new URL(ownerUrl).pathname.replace(/^\//, '');
    const target = arg('--target') || `${source}_smoke`;
    if (!/_smoke$/.test(target) || target === source) throw new Error(`Nama DB target harus berakhiran _smoke dan berbeda dari sumber (${target})`);

    const admin = new Client({ connectionString: withDb(ownerUrl, 'postgres') });
    await admin.connect();
    try {
        const exists = (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [target])).rowCount > 0;
        if (exists && !flag('--recreate')) throw new Error(`Database ${target} sudah ada. Pakai --recreate untuk membuat ulang (hanya DB _smoke).`);
        const others = await admin.query('SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [source]);
        fresh = flag('--fresh') || others.rows[0].n > 0;
        if (fresh && !flag('--fresh')) console.log(`DB ${source} sedang dipakai ${others.rows[0].n} koneksi lain (tidak diputus) → mode cutover dari SQLite.`);
        if (exists) {
            await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [target]);
            await admin.query(`DROP DATABASE ${qi(target)}`);
        }
        const t0 = Date.now();
        if (fresh) {
            await admin.query(`CREATE DATABASE ${qi(target)}`);
            console.log(`Database kosong ${target} dibuat`);
        } else {
            await admin.query(`CREATE DATABASE ${qi(target)} TEMPLATE ${qi(source)}`);
            console.log(`Database ${target} dibuat dari ${source} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
        }
        if (appUrl) {
            const appRole = decodeURIComponent(new URL(appUrl).username);
            await admin.query(`GRANT CONNECT ON DATABASE ${qi(target)} TO ${qi(appRole)}`);
        }
    } finally {
        await admin.end();
    }

    const smokeOwner = withDb(ownerUrl, target);
    const smokeApp = appUrl ? withDb(appUrl, target) : null;
    const smokeEnv = { DATABASE_URL: smokeOwner, APP_DATABASE_URL: smokeApp || smokeOwner };

    if (fresh) {
        const os = require('os');
        const fs = require('fs');
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-smoke-import-'));
        runStep('db:migrate', ['scripts/pg/migrate.js'], smokeEnv);
        runStep('db:seed-saas', ['scripts/pg/seed-saas.js'], smokeEnv);
        const out = runStep('db:import-sqlite', ['scripts/pg/migrate-sqlite-to-pg.js', '--report', path.join(tmp, 'verification.md')], smokeEnv);
        const summary = out.split('\n').filter((l) => /^(Tabel|Baris):/.test(l));
        for (const l of summary) console.log(`    ${l}`);
        importReport = path.join(tmp, 'verification.md');
    }

    if (!flag('--no-settings')) {
        const slug = process.env.DEFAULT_TENANT_SLUG || 'mediatech';
        const r = spawnSync(process.execPath, ['scripts/pg/import-settings-to-tenant.js', '--tenant', slug], {
            cwd: ROOT,
            encoding: 'utf8',
            env: { ...process.env, ...smokeEnv, DB_ENGINE: 'postgres' },
            timeout: 120000,
        });
        if (r.status !== 0) throw new Error(`import settings ke DB smoke gagal: ${(r.stderr || r.stdout).slice(-600)}`);
        console.log(`Settings tenant ${slug} diimpor ke DB smoke.`);
    }

    const c = new Client({ connectionString: smokeOwner });
    await c.connect();
    const counts = [];
    try {
        await c.query('BEGIN');
        await c.query("SET LOCAL session_replication_role = 'replica'"); // trigger updated_at dll. tidak ikut berjalan
        for (const [s, t, col] of DEVICE_COLUMNS) {
            const ok = await c.query('SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = $3', [s, t, col]);
            if (!ok.rowCount) continue;
            const keyCol = (await c.query("SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = 'id'", [s, t])).rowCount ? 'id' : 'ctid';
            const rows = (await c.query(`SELECT ${keyCol}::text AS k, ${qi(col)}::text AS v FROM ${qi(s)}.${qi(t)} WHERE ${qi(col)} IS NOT NULL AND ${qi(col)}::text <> ''`)).rows;
            let n = 0;
            for (const r of rows) {
                const v2 = sanitizeText(r.v);
                if (v2 === r.v) continue;
                await c.query(`UPDATE ${qi(s)}.${qi(t)} SET ${qi(col)} = $1 WHERE ${keyCol}${keyCol === 'id' ? '::text' : ''} = $2${keyCol === 'ctid' ? '::tid' : ''}`, [v2, r.k]);
                n++;
            }
            if (n) counts.push(`${t}.${col}: ${n}`);
        }
        const settings = (await c.query('SELECT tenant_id, key, value_json FROM public.tenant_settings WHERE NOT is_encrypted')).rows;
        let ns = 0;
        for (const r of settings) {
            const v2 = sanitizeJson(r.value_json, r.key);
            if (JSON.stringify(v2) === JSON.stringify(r.value_json)) continue;
            await c.query('UPDATE public.tenant_settings SET value_json = $1::jsonb WHERE tenant_id = $2 AND key = $3', [JSON.stringify(v2), r.tenant_id, r.key]);
            ns++;
        }
        if (ns) counts.push(`tenant_settings (host/URL): ${ns} key`);
        await c.query('COMMIT');
    } catch (err) {
        await c.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        await c.end();
    }
    console.log(`Sanitasi: ${mapping.size} alamat unik dipetakan ke alamat tak terutekan.`);
    for (const line of counts) console.log(`  - ${line}`);
    console.log(JSON.stringify({ database: target, mode: fresh ? 'cutover' : 'template', importReport }));
}

if (require.main === module) {
    main().catch((err) => {
        console.error(`❌ ${err.message}`);
        process.exit(1);
    });
}

module.exports = { sanitizeText, sanitizeJson, mapHost };
