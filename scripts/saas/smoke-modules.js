#!/usr/bin/env node
'use strict';

/**
 * Smoke test produksi Phase 8 butir 5: boot PENUH app.js (SAAS_SAFE_BOOT + penjaga jaringan) terhadap database
 * smoke terisolasi (buat dulu: node scripts/saas/create-smoke-db.js), lalu buka setiap halaman modul utama di
 * tenant default hasil impor data produksi.
 *
 *   1. Akun uji sementara (admin, teknisi, kolektor, kasir, agen) dengan password acak (tidak dicetak) dibuat
 *      DI DB SMOKE, lalu login lewat form asli tiap portal.
 *   2. Halaman wajib dari brief + seluruh tautan menu (sidebar) tiap portal di-GET. Tautan beraksi (logout,
 *      hapus, ekspor, sync, restart, kirim, …) dilewati.
 *   3. Lulus bila: semua halaman 2xx/3xx (403 hanya untuk rute yang memang dikunci platform), 0 error PostgreSQL
 *      berat (SQLSTATE kelas 42/22/25/21/2B/0A/40/XX) di log, dan settings.json / data/*.db tidak berubah.
 *   4. Laporan: docs/saas/saas-smoke-report.md. Exit 1 bila gagal.
 *
 * Pemakaian: node scripts/saas/smoke-modules.js [--db billing_saas_smoke] [--report docs/saas/saas-smoke-report.md]
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '..', '..');
require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });
const { startApp, makeClient } = require('./lib/appHarness');

const arg = (name, def) => {
    const i = process.argv.indexOf(name);
    return i > -1 ? process.argv[i + 1] : def;
};
const withDb = (url, db) => {
    const u = new URL(url);
    u.pathname = `/${db}`;
    return u.toString();
};

const SOURCE_DB = new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '');
const DB = arg('--db', `${SOURCE_DB}_smoke`);
const REPORT = path.resolve(ROOT, arg('--report', 'docs/saas/saas-smoke-report.md'));
const SLUG = process.env.DEFAULT_TENANT_SLUG || 'mediatech';
const HOST = `${SLUG}.localhost`;
if (!/_smoke$/.test(DB)) {
    console.error(`DB smoke harus berakhiran _smoke (${DB}) — skrip ini membuat akun uji.`);
    process.exit(2);
}
const OWNER_URL = withDb(process.env.DATABASE_URL, DB);
const APP_URL = withDb(process.env.APP_DATABASE_URL || process.env.DATABASE_URL, DB);

/** Halaman wajib dari brief Phase 8 butir 5 (selain itu ditambah tautan menu tiap portal). */
const REQUIRED = {
    admin: [
        ['Dashboard Admin', '/admin/dashboard'],
        ['Pelanggan', '/admin/billing/customers'],
        ['Invoice', '/admin/billing/invoices'],
        ['Kasir (admin)', '/admin/cashiers'],
        ['Kolektor (admin)', '/admin/collectors'],
        ['Teknisi (admin)', '/admin/technicians'],
        ['Agen (admin)', '/admin/agents'],
        ['Dashboard Server MikroTik', '/admin/mikrotik'],
        ['Router MikroTik', '/admin/routers'],
        ['Dashboard OLT', '/admin/network/olt'],
        ['All ONUs', '/admin/network/olt/all-onus'],
        ['Access Point SNMP', '/admin/network/ap'],
        ['GIS', '/admin/gis'],
        ['FNMS / Jaringan Kabel', '/admin/cable-network'],
        ['Pengaturan', '/admin/settings'],
        ['TTE / Tanda Tangan Digital', '/admin/digital-signature'],
        ['Langganan SaaS', '/admin/subscription'],
    ],
    noc: [['Dashboard OLT NOC', '/noc/dashboard']],
    technician: [['Dashboard Teknisi', '/technician/dashboard']],
    collector: [['Dashboard Kolektor', '/collector/dashboard']],
    cashier: [['Dashboard Kasir', '/cashier/dashboard']],
    agent: [['Dashboard Agen', '/agent/dashboard']],
    public: [['Halaman publik ISP', '/'], ['Login pelanggan (OTP)', '/customer/login']],
};

/** Tautan yang memicu aksi / unduhan, bukan halaman: tidak dibuka. */
const SKIP_RE = /(logout|keluar|delete|hapus|remove|export|download|print|cetak|sync|restart|reboot|shutdown|reset|clear|purge|test-connection|disconnect|kick|isolir\/run|send|kirim|broadcast\/send|backup\/(run|create|now)|restore|\.pdf|\.xlsx|\.csv|\.zip|^javascript:|^mailto:|^tel:|#)/i;
/** Rute yang sengaja dikunci operator platform di mode SaaS (middleware/saasPlatformOperationGuard). */
const PLATFORM_LOCKED = require('../../middleware/saasPlatformOperationGuard').PATHS;
const FATAL_SQLSTATE = /^(42|22|25|21|2B|0A|40|XX)/;

const pwd = () => crypto.randomBytes(18).toString('base64url');

async function ownerClient() {
    const c = new Client({ connectionString: OWNER_URL, options: '-c search_path=public,gis,logs' });
    await c.connect();
    return c;
}

async function createAccounts(c, tenantId, sfx) {
    const bcrypt = require('bcrypt');
    const acc = {};
    const mk = async (key, sql, params, login) => {
        const password = pwd();
        const hash = await bcrypt.hash(password, 10);
        const r = await c.query(sql, [tenantId, hash, ...params]);
        acc[key] = { id: r.rows[0].id, password, ...login };
    };
    await mk('admin', "INSERT INTO admins (tenant_id, password, username, name, role, is_active) VALUES ($1, $2, $3, 'Smoke Admin', 'super_admin', 1) RETURNING id", [`smoke-admin-${sfx}`], { username: `smoke-admin-${sfx}` });
    await mk('technician', "INSERT INTO technicians (tenant_id, password, username, name, phone, role, is_active) VALUES ($1, $2, $3, 'Smoke Teknisi', $4, 'technician', 1) RETURNING id", [`smoke-tech-${sfx}`, `0899${sfx.slice(-7).replace(/\D/g, '0').padStart(7, '1')}1`], { identifier: `smoke-tech-${sfx}` });
    const colPhone = `0898${String(Date.now()).slice(-7)}`;
    await mk('collector', "INSERT INTO collectors (tenant_id, password, name, phone, status) VALUES ($1, $2, 'Smoke Kolektor', $3, 'active') RETURNING id", [colPhone], { phone: colPhone });
    await mk('cashier', "INSERT INTO cashiers (tenant_id, password, username, name, phone, status) VALUES ($1, $2, $3, 'Smoke Kasir', $4, 'active') RETURNING id", [`smoke-kasir-${sfx}`, `0897${String(Date.now()).slice(-7)}`], { username: `smoke-kasir-${sfx}` });
    await mk('agent', "INSERT INTO agents (tenant_id, password, username, name, phone, status) VALUES ($1, $2, $3, 'Smoke Agen', $4, 'active') RETURNING id", [`smoke-agen-${sfx}`, `0896${String(Date.now()).slice(-7)}`], { username: `smoke-agen-${sfx}` });
    return acc;
}

async function deleteAccounts(c, acc) {
    const del = [['admins', 'admin'], ['technicians', 'technician'], ['collectors', 'collector'], ['cashiers', 'cashier'], ['agents', 'agent']];
    await c.query("SET session_replication_role = 'replica'"); // riwayat login/aktivitas akun uji tidak menahan penghapusan
    for (const [table, key] of del) if (acc[key]) await c.query(`DELETE FROM ${table} WHERE id = $1`, [acc[key].id]);
    await c.query("SET session_replication_role = 'origin'");
}

function fileFingerprint(files) {
    const out = {};
    for (const f of files) {
        const abs = path.join(ROOT, f);
        out[f] = fs.existsSync(abs) ? crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex') : null;
    }
    return out;
}

function extractLinks(html, prefix) {
    const links = new Set();
    for (const m of html.matchAll(/href\s*=\s*"([^"]+)"/gi)) {
        let href = m[1].replace(/&amp;/g, '&').trim();
        if (!href.startsWith('/')) continue;
        href = href.split('#')[0];
        if (!href || !href.startsWith(prefix) || SKIP_RE.test(href)) continue;
        links.add(href);
    }
    return [...links];
}

async function main() {
    const t0 = Date.now();
    const sfx = Date.now().toString(36);
    const watched = ['settings.json', 'data/billing.db', 'data/logs.db', 'data/mediatech_gis.sqlite', '.env'];
    const fpBefore = fileFingerprint(watched);

    const c = await ownerClient();
    const tenant = (await c.query('SELECT id, slug, status FROM public.tenants WHERE slug = $1', [SLUG])).rows[0];
    if (!tenant) throw new Error(`Tenant ${SLUG} tidak ada di ${DB}. Jalankan create-smoke-db.js dulu.`);
    const counts = (await c.query("SELECT (SELECT count(*) FROM customers WHERE tenant_id = $1)::int customers, (SELECT count(*) FROM invoices WHERE tenant_id = $1)::int invoices, (SELECT count(*) FROM olts WHERE tenant_id = $1)::int olts", [tenant.id])).rows[0];
    const acc = await createAccounts(c, tenant.id, sfx);

    let app;
    const results = [];
    try {
        console.log(`Boot app.js (safe-boot) terhadap ${DB} …`);
        app = await startApp({ env: { DATABASE_URL: OWNER_URL, APP_DATABASE_URL: APP_URL, DEFAULT_TENANT_SLUG: SLUG }, readyTimeoutMs: 180000 });
        console.log(`Siap di port ${app.port} (${((Date.now() - t0) / 1000).toFixed(1)} s). Login portal …`);
        const http = makeClient(app.port);

        // Klien terpisah per portal (cookie sesi berbeda), host sama.
        const clients = { admin: makeClient(app.port), technician: makeClient(app.port), collector: makeClient(app.port), cashier: makeClient(app.port), agent: makeClient(app.port), public: http };
        const logins = {
            admin: await clients.admin.request('POST', HOST, '/admin/login', { form: { username: acc.admin.username, password: acc.admin.password } }),
            technician: await clients.technician.request('POST', HOST, '/technician/login-password', { form: { identifier: acc.technician.identifier, password: acc.technician.password }, accept: 'text/html' }),
            collector: await clients.collector.request('POST', HOST, '/collector/login', { form: { phone: acc.collector.phone, password: acc.collector.password } }),
            cashier: await clients.cashier.request('POST', HOST, '/cashier/login', { form: { username: acc.cashier.username, password: acc.cashier.password } }),
            agent: await clients.agent.request('POST', HOST, '/agent/login', { form: { username: acc.agent.username, password: acc.agent.password }, accept: 'text/html' }),
        };
        const loginOk = {};
        for (const [k, r] of Object.entries(logins)) {
            loginOk[k] = (r.json && r.json.success === true) || ([302, 303].includes(r.status) && !/login/i.test(r.headers.location || ''));
            results.push({ portal: k, name: `Login ${k}`, url: 'POST login', status: r.status, ok: loginOk[k], note: loginOk[k] ? '' : (r.json && r.json.message) || r.headers.location || r.text.slice(0, 120).replace(/\s+/g, ' ') });
        }
        clients.noc = clients.admin; // admin boleh membuka /noc

        const visit = async (portal, name, url, required) => {
            const cl = clients[portal];
            let r;
            try {
                r = await cl.request('GET', HOST, url, { accept: 'text/html' });
            } catch (err) {
                results.push({ portal, name, url, status: 'ERR', ok: false, note: err.message, required });
                return null;
            }
            const loc = r.headers.location || '';
            let ok = r.status >= 200 && r.status < 300;
            let note = '';
            if ([301, 302, 303, 307, 308].includes(r.status)) {
                ok = !/\/login(\?|$)/.test(loc);
                note = `→ ${loc}`;
            }
            if (r.status === 403 && PLATFORM_LOCKED.some((p) => url.startsWith(p))) {
                ok = true;
                note = 'dikunci platform (diharapkan)';
            }
            if (!ok && !note) note = r.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
            results.push({ portal, name, url, status: r.status, ok, note, required });
            return r;
        };

        const prefixes = { admin: '/admin', noc: '/noc', technician: '/technician', collector: '/collector', cashier: '/cashier', agent: '/agent', public: '/' };
        for (const [portal, pages] of Object.entries(REQUIRED)) {
            if (portal !== 'public' && portal !== 'noc' && !loginOk[portal]) continue;
            const seen = new Set();
            for (const [name, url] of pages) {
                seen.add(url);
                const r = await visit(portal, name, url, true);
                if (portal === 'public' || !r || r.status !== 200) continue;
                if (url === pages[0][1]) {
                    // Tautan menu dari halaman utama portal
                    for (const link of extractLinks(r.text, prefixes[portal])) {
                        if (seen.has(link)) continue;
                        seen.add(link);
                        await visit(portal, 'menu', link, false);
                    }
                }
            }
        }
        await new Promise((r) => setTimeout(r, 1500)); // beri waktu log asinkron
    } finally {
        if (app) {
            var pgErrors = app.pgErrors();
            var blocked = app.blocked();
            var logTail = app.logs();
            await app.stop();
        }
        await deleteAccounts(c, acc).catch((e) => console.error(`hapus akun uji: ${e.message}`));
        await c.end();
    }

    const fpAfter = fileFingerprint(watched);
    const changedFiles = watched.filter((f) => fpBefore[f] !== fpAfter[f]);
    const fatal = (pgErrors || []).filter((l) => FATAL_SQLSTATE.test((l.match(/\[PG-QUERY-ERROR\] (\S+)/) || [])[1] || ''));
    const nonFatal = (pgErrors || []).filter((l) => !fatal.includes(l));
    const failed = results.filter((r) => !r.ok);
    const passed = !failed.length && !fatal.length && !changedFiles.length;

    const L = [];
    L.push('# Smoke Test Modul — Mode SaaS (PostgreSQL)', '');
    L.push(`Dibuat oleh \`node scripts/saas/smoke-modules.js\` · ${new Date().toISOString()} · DB \`${DB}\` · tenant \`${SLUG}\` (${counts.customers} pelanggan, ${counts.invoices} invoice, ${counts.olts} OLT)`, '');
    L.push(`Boot penuh \`app.js\` dengan \`SAAS_SAFE_BOOT=1\` (tanpa worker/WA/Telegram/FCM/email) dan penjaga jaringan (koneksi keluar non-loopback diblokir). Akun uji sementara dibuat di DB smoke lalu dihapus.`, '');
    L.push(`**Hasil: ${passed ? 'LULUS' : 'GAGAL'}** — ${results.length - failed.length}/${results.length} pemeriksaan OK · error PostgreSQL berat: ${fatal.length} · lainnya: ${nonFatal.length} · file sensitif berubah: ${changedFiles.length}`, '');
    L.push('## Halaman', '', '| Portal | Halaman | URL | Status | Catatan |', '|---|---|---|---|---|');
    for (const r of results) L.push(`| ${r.portal} | ${r.required === false ? 'menu' : r.name} | \`${r.url}\` | ${r.ok ? '✅' : '❌'} ${r.status} | ${String(r.note || '').replace(/\|/g, '/').slice(0, 140)} |`);
    L.push('', '## Error PostgreSQL di log', '');
    if (!(pgErrors || []).length) L.push('Tidak ada.');
    for (const l of pgErrors || []) L.push(`- ${fatal.includes(l) ? '❌' : '⚠️'} \`${l.replace(/`/g, "'").slice(0, 400)}\``);
    L.push('', '## Koneksi keluar yang diblokir penjaga jaringan', '');
    const bl = Object.entries(blocked || {});
    L.push(bl.length ? 'Percobaan modul menghubungi perangkat/layanan (alamat sudah tersanitasi, tidak ada paket keluar):' : 'Tidak ada.');
    for (const [k, n] of bl) L.push(`- \`${k}\` ×${n}`);
    L.push('', '## File yang tidak boleh berubah', '');
    for (const f of watched) L.push(`- \`${f}\`: ${fpBefore[f] === fpAfter[f] ? 'tidak berubah' : '❌ BERUBAH'}`);
    fs.writeFileSync(REPORT, `${L.join('\n')}\n`);
    fs.writeFileSync(path.join(require('os').tmpdir(), 'mt-smoke-last.log'), logTail || '');

    console.log(`Halaman: ${results.length - failed.length}/${results.length} OK · PG berat: ${fatal.length} · PG lain: ${nonFatal.length} · diblokir: ${bl.length} · file berubah: ${changedFiles.length}`);
    for (const r of failed) console.log(`  ❌ [${r.portal}] ${r.url} → ${r.status} ${String(r.note || '').slice(0, 160)}`);
    for (const l of fatal.slice(0, 15)) console.log(`  ❌ ${l.slice(0, 260)}`);
    console.log(`Laporan: ${path.relative(ROOT, REPORT)}`);
    process.exit(passed ? 0 : 1);
}

main().catch((err) => {
    console.error(`❌ ${err.stack || err.message}`);
    process.exit(1);
});
