'use strict';

// Wizard "Migrasi dari SQLite (billing.db)" — services/saasSqliteImporterService.js + worker anak.
// DB TERISOLASI: <DB>_smoke (npm run saas:smoke-db). Dua workspace mengimpor dua file SQLite yang SAMA-SAMA memakai
// id 1, 2, 3; seluruh relasi harus menunjuk id baru milik workspace masing-masing, tanpa kebocoran lintas tenant.
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';

const withDb = (url, db) => {
    const u = new URL(url);
    u.pathname = `/${db}`;
    return u.toString();
};
const SOURCE_DB = new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '');
const SMOKE_DB = process.env.SAAS_TEST_SMOKE_DB || (SOURCE_DB.endsWith('_smoke') ? SOURCE_DB : `${SOURCE_DB}_smoke`);
if (!/_smoke$/.test(SMOKE_DB)) throw new Error(`Test ini hanya boleh berjalan di DB berakhiran _smoke (${SMOKE_DB})`);
process.env.DATABASE_URL = withDb(process.env.DATABASE_URL, SMOKE_DB);
if (process.env.APP_DATABASE_URL) process.env.APP_DATABASE_URL = withDb(process.env.APP_DATABASE_URL, SMOKE_DB);

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const sqlite3 = require('sqlite3');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');

const pg = require('../../services/pgPool');
const { runWithTenant } = require('../../services/tenantContext');
const importer = require('../../services/saasSqliteImporterService');

const sfx = crypto.randomBytes(3).toString('hex');
const BIG = { max_customers: 1000, max_routers: 100, max_olts: 100, max_aps: 100, max_admins: 50 };
const T = {
    one: { id: crypto.randomUUID(), slug: `isp-lama-1-${sfx}`, quota: BIG, prefix: 'A' },
    two: { id: crypto.randomUUID(), slug: `isp-lama-2-${sfx}`, quota: BIG, prefix: 'B' },
    small: { id: crypto.randomUUID(), slug: `isp-lama-3-${sfx}`, quota: { ...BIG, max_customers: 2 }, prefix: 'C' },
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-ws-import-'));
const ADMIN = { role: 'admin', id: 'test' };
const SUPER = { role: 'superadmin', id: null };

async function owner(fn) {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
        return await fn(c);
    } finally {
        await c.end();
    }
}

function makeDb(file, statements) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(file, (err) => {
            if (err) return reject(err);
            db.exec(statements.join(';\n'), (e) => db.close(() => (e ? reject(e) : resolve())));
        });
    });
}

/** billing.db versi lama: id 1..3 di setiap tabel, nilai '' di kolom angka/tanggal, kolom & tabel yang tidak dikenal. */
function fixture(p) {
    return [
        'CREATE TABLE routers (id INTEGER PRIMARY KEY, name TEXT, ip_address TEXT, username TEXT, password TEXT)',
        'CREATE TABLE packages (id INTEGER PRIMARY KEY, name TEXT, price TEXT, speed TEXT, router_id INTEGER)',
        'CREATE TABLE olts (id INTEGER PRIMARY KEY, name TEXT, ip_address TEXT, username TEXT, password TEXT)',
        'CREATE TABLE odps (id INTEGER PRIMARY KEY, name TEXT, code TEXT, latitude TEXT, longitude TEXT, capacity INTEGER, used_ports INTEGER, parent_odp_id INTEGER, coverage_area_id INTEGER)',
        'CREATE TABLE customers (id INTEGER PRIMARY KEY, username TEXT, name TEXT, phone TEXT, package_id INTEGER, odp_id INTEGER, olt_id INTEGER, router_id INTEGER, join_date TEXT, billing_day TEXT, status TEXT, kolom_lama TEXT)',
        'CREATE TABLE invoices (id INTEGER PRIMARY KEY, customer_id INTEGER, package_id INTEGER, invoice_number TEXT, amount TEXT, due_date TEXT, payment_date TEXT, status TEXT)',
        'CREATE TABLE payments (id INTEGER PRIMARY KEY, invoice_id INTEGER, amount TEXT, payment_method TEXT, payment_date TEXT)',
        'CREATE TABLE cable_routes (id INTEGER PRIMARY KEY, customer_id INTEGER, odp_id INTEGER, cable_length TEXT, status TEXT)',
        'CREATE TABLE admins (id INTEGER PRIMARY KEY, username TEXT, password TEXT, role TEXT)',
        'CREATE TABLE technician_sessions (id INTEGER PRIMARY KEY, session_id TEXT, technician_id INTEGER)',
        'CREATE TABLE tabel_kustom_lama (id INTEGER PRIMARY KEY, x TEXT)',
        `INSERT INTO routers VALUES (1, '${p}-r1', '10.0.0.1', 'api', 'x'), (2, '${p}-r2', '10.0.0.2', 'api', 'x'), (3, '${p}-r3', '10.0.0.3', 'api', 'x')`,
        `INSERT INTO packages VALUES (1, '${p}-pkg1', '100000', '10M', 1), (2, '${p}-pkg2', '150000', '20M', 2), (3, '${p}-pkg3', '', '30M', '')`,
        `INSERT INTO olts VALUES (1, '${p}-olt1', '10.1.0.1', 'u', 'p'), (2, '${p}-olt2', '10.1.0.2', 'u', 'p'), (3, '${p}-olt3', '10.1.0.3', 'u', 'p')`,
        // odp 3 → induk odp 1 (self-reference implisit), coverage_area_id 9 tidak ada (yatim → NULL)
        `INSERT INTO odps VALUES (1, '${p}-odp1', '${p}-ODP-1', '-6.2', '106.8', 8, 5, NULL, 9), (2, '${p}-odp2', '${p}-ODP-2', '-6.3', '106.9', 8, 1, '', NULL), (3, '${p}-odp3', '${p}-ODP-3', '', '', 8, 0, 1, NULL)`,
        `INSERT INTO customers VALUES
            (1, '${p}-cust1', '${p} Pelanggan 1', '0811${p === 'A' ? 1 : p === 'B' ? 2 : 3}001', 2, 3, 1, 1, '', '', 'active', 'z'),
            (2, '${p}-cust2', '${p} Pelanggan 2', '0811${p === 'A' ? 1 : p === 'B' ? 2 : 3}002', 1, 1, 2, 2, '2024-01-05 10:00:00', '5', 'active', 'z'),
            (3, '${p}-cust3', '${p} Pelanggan 3', '0811${p === 'A' ? 1 : p === 'B' ? 2 : 3}003', 3, 2, '', 3, '2024-02-01', '10', 'active', 'z')`,
        `INSERT INTO invoices VALUES (1, 1, 2, 'INV-001', '150000', '2024-03-10', '', 'unpaid'), (2, 2, 1, 'INV-002', '100000', '2024-03-10', '2024-03-08 09:00:00', 'paid'), (3, 3, 3, 'INV-003', '', '2024-03-10', '', 'unpaid')`,
        `INSERT INTO payments VALUES (1, 2, '100000', 'cash', ''), (2, 1, '50000', 'transfer', '2024-03-09'), (3, 3, '0', 'cash', '')`,
        `INSERT INTO cable_routes VALUES (1, 1, 3, '', 'connected'), (2, 2, 1, '120', 'connected'), (3, 3, 2, '45', 'connected')`,
        `INSERT INTO admins VALUES (1, 'owner', 'hash-lama', 'super_admin'), (2, '${p.toLowerCase()}-admin2', 'hash', 'admin'), (3, '${p.toLowerCase()}-admin3', 'hash', 'admin')`,
        "INSERT INTO technician_sessions VALUES (1, 'sesi-lama', 1)",
        "INSERT INTO tabel_kustom_lama VALUES (1, 'x')",
    ];
}

/** Simulasikan hasil uploadMiddleware: salin file ke storage/tmp-migrations/<uuid>/billing.db. */
function stage(srcFile) {
    const jobUuid = crypto.randomUUID();
    const dir = importer.jobDir(jobUuid);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'billing.db');
    fs.copyFileSync(srcFile, file);
    return { jobUuid, file };
}

const asTenant = (t, sql, params = []) => runWithTenant({ id: t.id, slug: t.slug }, () => pg.query(sql, params)).then((r) => r.rows);

before(async () => {
    await owner(async (c) => {
        const ok = await c.query("SELECT to_regclass('public.tenant_migration_jobs') IS NOT NULL AS t");
        assert.ok(ok.rows[0].t, `DB ${SMOKE_DB} belum dimigrasi (npm run db:migrate ke DB smoke)`);
        for (const t of Object.values(T)) {
            await c.query(
                "INSERT INTO public.tenants (id, slug, name, status, custom_quota) VALUES ($1, $2, $3, 'active', $4::jsonb)",
                [t.id, t.slug, `ISP Lama ${t.prefix}`, JSON.stringify(t.quota)]
            );
            // Akun pemilik workspace (dibuat saat registrasi SaaS) — harus dipertahankan, bentrok username 'owner' digabung.
            const r = await c.query(
                "INSERT INTO public.admins (tenant_id, username, password, role) VALUES ($1, 'owner', 'hash-saas', 'super_admin') RETURNING id",
                [t.id]
            );
            t.ownerAdminId = Number(r.rows[0].id);
        }
    });
    for (const t of Object.values(T)) {
        t.file = path.join(tmp, `isp-${t.prefix}.db`);
        await makeDb(t.file, fixture(t.prefix));
    }
});

after(async () => {
    await owner((c) => purgeTenants(c, Object.values(T).map((t) => t.id)));
    fs.rmSync(tmp, { recursive: true, force: true });
    await pg.close().catch(() => {});
});

test('analyze: dry-run tidak menulis data, melaporkan sanitasi tipe, yatim, tabel/kolom tak dikenal', async () => {
    const { jobUuid, file } = stage(T.one.file);
    const job = await importer.analyzeUpload({ tenantId: T.one.id, jobUuid, file, actor: ADMIN });
    assert.strictEqual(job.status, 'ready');
    const s = job.summary_json;
    assert.deepStrictEqual(s.blocking, []);
    assert.strictEqual(s.counts.find((c) => c.key === 'customers').value, 3);
    assert.ok(s.issues.typeFixes.some((x) => x.note === "'' → NULL"), 'sanitasi string kosong tidak tercatat');
    assert.ok(s.issues.orphanNull.some((x) => x.column === 'odps.coverage_area_id'), 'referensi yatim tidak dilaporkan');
    assert.ok(s.unknownTables.some((t) => t.name === 'tabel_kustom_lama'));
    assert.ok(s.skippedTables.some((t) => t.name === 'technician_sessions'));
    assert.ok(s.droppedColumns.some((d) => d.table === 'customers' && d.columns.includes('kolom_lama')));
    assert.strictEqual(s.quota.exceeded.merge.length, 0);
    const rows = await asTenant(T.one, 'SELECT count(*)::int AS n FROM customers');
    assert.strictEqual(rows[0].n, 0, 'analyze tidak boleh menulis');
    T.one.jobUuid = jobUuid;
});

test('execute: dua workspace dengan id SQLite yang sama — relasi menunjuk id baru milik masing-masing', async () => {
    const j1 = await importer.startExecute({ tenantId: T.one.id, jobUuid: T.one.jobUuid, mode: 'merge', actor: ADMIN, wait: true });
    assert.strictEqual(j1.status, 'completed', j1.error_message || '');

    const st = stage(T.two.file);
    await importer.analyzeUpload({ tenantId: T.two.id, jobUuid: st.jobUuid, file: st.file, actor: ADMIN });
    const j2 = await importer.startExecute({ tenantId: T.two.id, jobUuid: st.jobUuid, mode: 'merge', actor: ADMIN, wait: true });
    assert.strictEqual(j2.status, 'completed', j2.error_message || '');
    assert.ok(!fs.existsSync(importer.jobDir(st.jobUuid)), 'file sementara tidak terhapus');
    assert.ok(!fs.existsSync(importer.jobDir(T.one.jobUuid)), 'file sementara tidak terhapus');

    for (const t of [T.one, T.two]) {
        const p = t.prefix;
        const cust = await asTenant(
            t,
            `SELECT c.username, p.name AS pkg, o.name AS odp, olt.name AS olt, r.name AS router, c.join_date, c.billing_day
               FROM customers c LEFT JOIN packages p ON p.id = c.package_id LEFT JOIN odps o ON o.id = c.odp_id
               LEFT JOIN olts olt ON olt.id = c.olt_id LEFT JOIN routers r ON r.id = c.router_id ORDER BY c.username`
        );
        assert.deepStrictEqual(
            cust.map((c) => [c.username, c.pkg, c.odp, c.olt, c.router]),
            [
                [`${p}-cust1`, `${p}-pkg2`, `${p}-odp3`, `${p}-olt1`, `${p}-r1`],
                [`${p}-cust2`, `${p}-pkg1`, `${p}-odp1`, `${p}-olt2`, `${p}-r2`],
                [`${p}-cust3`, `${p}-pkg3`, `${p}-odp2`, null, `${p}-r3`],
            ]
        );
        assert.strictEqual(cust[0].join_date, null, "'' di kolom tanggal harus menjadi NULL");
        assert.strictEqual(cust[0].billing_day, null, "'' di kolom angka harus menjadi NULL");

        const inv = await asTenant(t, 'SELECT i.invoice_number, c.username, i.amount FROM invoices i JOIN customers c ON c.id = i.customer_id ORDER BY 1');
        assert.deepStrictEqual(inv.map((i) => [i.invoice_number, i.username]), [['INV-001', `${p}-cust1`], ['INV-002', `${p}-cust2`], ['INV-003', `${p}-cust3`]]);
        const pay = await asTenant(t, 'SELECT i.invoice_number, p.amount FROM payments p JOIN invoices i ON i.id = p.invoice_id ORDER BY p.amount');
        assert.deepStrictEqual(pay.map((x) => x.invoice_number).sort(), ['INV-001', 'INV-002', 'INV-003']);
        const routes = await asTenant(t, 'SELECT c.username, o.name FROM cable_routes cr JOIN customers c ON c.id = cr.customer_id JOIN odps o ON o.id = cr.odp_id ORDER BY 1');
        assert.deepStrictEqual(routes.map((x) => [x.username, x.name]), [[`${p}-cust1`, `${p}-odp3`], [`${p}-cust2`, `${p}-odp1`], [`${p}-cust3`, `${p}-odp2`]]);
        const odp = await asTenant(t, 'SELECT o.name, parent.name AS parent, o.used_ports, o.coverage_area_id FROM odps o LEFT JOIN odps parent ON parent.id = o.parent_odp_id ORDER BY 1');
        assert.deepStrictEqual(odp.map((x) => [x.name, x.parent, Number(x.used_ports)]), [[`${p}-odp1`, null, 5], [`${p}-odp2`, null, 1], [`${p}-odp3`, `${p}-odp1`, 0]]);
        assert.ok(odp.every((x) => x.coverage_area_id === null), 'referensi yatim harus NULL');
        // Hanya data workspace ini yang terlihat (RLS)
        const names = await asTenant(t, 'SELECT username FROM customers');
        assert.ok(names.every((x) => x.username.startsWith(`${p}-`)), `data workspace lain terlihat di ${t.slug}`);
        // Akun pemilik workspace dipertahankan, 'owner' dari SQLite digabung (tidak menimpa hash)
        const adm = await asTenant(t, 'SELECT id, username, password FROM admins ORDER BY username');
        assert.deepStrictEqual(adm.map((a) => a.username), [`${p.toLowerCase()}-admin2`, `${p.toLowerCase()}-admin3`, 'owner']);
        const own = adm.find((a) => a.username === 'owner');
        assert.strictEqual(Number(own.id), t.ownerAdminId);
        assert.strictEqual(own.password, 'hash-saas');
    }

    // Tanpa RLS (owner): setiap FK impor menunjuk baris dengan tenant_id yang sama
    await owner(async (c) => {
        const bad = await c.query(
            `SELECT count(*)::int AS n FROM (
                SELECT 1 FROM customers c JOIN packages p ON p.id = c.package_id WHERE c.tenant_id <> p.tenant_id
                UNION ALL SELECT 1 FROM customers c JOIN odps o ON o.id = c.odp_id WHERE c.tenant_id <> o.tenant_id
                UNION ALL SELECT 1 FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.tenant_id <> c.tenant_id
                UNION ALL SELECT 1 FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE p.tenant_id <> i.tenant_id
                UNION ALL SELECT 1 FROM cable_routes r JOIN customers c ON c.id = r.customer_id WHERE r.tenant_id <> c.tenant_id
                UNION ALL SELECT 1 FROM odps o JOIN odps p ON p.id = o.parent_odp_id WHERE o.tenant_id <> p.tenant_id
             ) x`
        );
        assert.strictEqual(bad.rows[0].n, 0, 'ada relasi lintas tenant');
        const skipped = await c.query('SELECT count(*)::int AS n FROM technician_sessions WHERE tenant_id = ANY($1::uuid[])', [[T.one.id, T.two.id]]);
        assert.strictEqual(skipped.rows[0].n, 0, 'sesi login lama tidak boleh diimpor');
    });
});

test('merge ulang tidak menggandakan data; clean_replace mengganti data lama dan mempertahankan admin', async () => {
    let st = stage(T.two.file);
    await importer.analyzeUpload({ tenantId: T.two.id, jobUuid: st.jobUuid, file: st.file, actor: ADMIN });
    let j = await importer.startExecute({ tenantId: T.two.id, jobUuid: st.jobUuid, mode: 'merge', actor: ADMIN, wait: true });
    assert.strictEqual(j.status, 'completed', j.error_message || '');
    let n = await asTenant(T.two, 'SELECT (SELECT count(*) FROM customers)::int AS c, (SELECT count(*) FROM invoices)::int AS i, (SELECT count(*) FROM odps)::int AS o');
    assert.deepStrictEqual(n[0], { c: 3, i: 3, o: 3 });

    st = stage(T.one.file);
    await importer.analyzeUpload({ tenantId: T.one.id, jobUuid: st.jobUuid, file: st.file, actor: ADMIN });
    j = await importer.startExecute({ tenantId: T.one.id, jobUuid: st.jobUuid, mode: 'clean_replace', actor: ADMIN, wait: true });
    assert.strictEqual(j.status, 'completed', j.error_message || '');
    n = await asTenant(T.one, 'SELECT (SELECT count(*) FROM customers)::int AS c, (SELECT count(*) FROM payments)::int AS p, (SELECT count(*) FROM admins)::int AS a');
    assert.deepStrictEqual(n[0], { c: 3, p: 3, a: 3 });
    const own = await asTenant(T.one, "SELECT id FROM admins WHERE username = 'owner'");
    assert.strictEqual(Number(own[0].id), T.one.ownerAdminId);
    // Workspace lain tidak tersentuh oleh clean_replace
    n = await asTenant(T.two, 'SELECT count(*)::int AS c FROM customers');
    assert.strictEqual(n[0].c, 3);
});

test('gagal di tengah (kuota dicek ulang di dalam transaksi) → ROLLBACK, workspace utuh termasuk clean_replace', async () => {
    const worker = require('../../scripts/saas/sqlite-workspace-import-worker');
    const before = await asTenant(T.two, 'SELECT id, username FROM customers ORDER BY id');
    const st = stage(T.two.file);
    await assert.rejects(
        worker.run({ action: 'execute', tenantId: T.two.id, dbFile: st.file, mode: 'clean_replace', limits: { customers: 1 } }),
        /Melebihi kuota/
    );
    fs.rmSync(importer.jobDir(st.jobUuid), { recursive: true, force: true });
    const afterRows = await asTenant(T.two, 'SELECT id, username FROM customers ORDER BY id');
    assert.deepStrictEqual(afterRows, before);
});

test('kuota: admin tenant ditolak bila pelanggan melebihi paket, superadmin boleh override', async () => {
    let st = stage(T.small.file);
    let job = await importer.analyzeUpload({ tenantId: T.small.id, jobUuid: st.jobUuid, file: st.file, actor: ADMIN });
    assert.deepStrictEqual(job.summary_json.quota.exceeded.merge, ['customers']);
    await assert.rejects(
        importer.startExecute({ tenantId: T.small.id, jobUuid: st.jobUuid, mode: 'merge', actor: ADMIN, wait: true }),
        (err) => err.status === 402 && /kuota/i.test(err.message)
    );
    // Admin tidak bisa memakai flag override
    await assert.rejects(
        importer.startExecute({ tenantId: T.small.id, jobUuid: st.jobUuid, mode: 'merge', quotaOverride: true, actor: ADMIN, wait: true }),
        (err) => err.status === 402
    );
    let n = await asTenant(T.small, 'SELECT count(*)::int AS c FROM customers');
    assert.strictEqual(n[0].c, 0);

    job = await importer.startExecute({ tenantId: T.small.id, jobUuid: st.jobUuid, mode: 'merge', quotaOverride: true, actor: SUPER, wait: true });
    assert.strictEqual(job.status, 'completed', job.error_message || '');
    n = await asTenant(T.small, 'SELECT count(*)::int AS c FROM customers');
    assert.strictEqual(n[0].c, 3);
    const q = await owner((c) => c.query('SELECT custom_quota FROM public.tenants WHERE id = $1', [T.small.id]));
    assert.strictEqual(Number(q.rows[0].custom_quota.max_customers), 3);
    assert.ok(!fs.existsSync(importer.jobDir(st.jobUuid)));
});

test('keamanan upload: header bukan SQLite ditolak dan file langsung dihapus', async () => {
    const junk = path.join(tmp, 'bukan.db');
    fs.writeFileSync(junk, 'ini bukan database sqlite sama sekali, hanya teks');
    const st = stage(junk);
    await assert.rejects(importer.analyzeUpload({ tenantId: T.one.id, jobUuid: st.jobUuid, file: st.file, actor: ADMIN }), /bukan database SQLite/);
    assert.ok(!fs.existsSync(importer.jobDir(st.jobUuid)));
    // job tenant lain tidak bisa dibaca (IDOR)
    const jobs = await importer.listJobs(T.one.id);
    assert.ok(jobs.length > 0);
    await assert.rejects(importer.getJob(T.two.id, jobs[0].job_uuid), (err) => err.status === 404);
});

test('registry relasi: setiap kolom *_id tanpa FK di tabel yang diimpor sudah terklasifikasi', async () => {
    const registry = require('../../services/saas/sqliteImport/relationRegistry');
    const { BUSINESS_TABLES } = require('../../scripts/saas/sqlite-workspace-import-worker');
    const r = await owner((c) =>
        c.query(`SELECT col.table_name AS t, col.column_name AS c FROM information_schema.columns col
                  WHERE col.table_schema = 'public' AND col.column_name ~ '_id$' AND col.column_name <> 'tenant_id'
                    AND NOT EXISTS (SELECT 1 FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY(k.conkey)
                                     WHERE k.contype = 'f' AND k.conrelid = ('public.' || quote_ident(col.table_name))::regclass AND a.attname = col.column_name)`)
    );
    const missing = r.rows
        .filter((x) => BUSINESS_TABLES.has(x.t) && !registry.SKIP_TABLES[x.t])
        .filter((x) => registry.policyFor(x.t, x.c) === undefined)
        .map((x) => `${x.t}.${x.c}`);
    assert.deepStrictEqual(missing, [], 'kolom referensi belum terklasifikasi di relationRegistry');
});
