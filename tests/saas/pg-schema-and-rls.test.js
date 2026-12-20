'use strict';

/**
 * Integrasi nyata ke PostgreSQL (DATABASE_URL owner + APP_DATABASE_URL role aplikasi).
 * Memverifikasi: seluruh tabel terbentuk, RLS aktif di semua tabel tenant, isolasi data antar-tenant,
 * shim kompatibel SQLite (lastID/changes/INSERT OR REPLACE/error SQLite), transaksi + SAVEPOINT,
 * format timestamp, dan query bbox GIS (GiST).
 * Data uji memakai tenant 'zz-test-*' dan dihapus di akhir.
 */
require('dotenv').config({ quiet: true });
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const path = require('path');
const { Client } = require('pg');

const manifest = require(path.join(__dirname, '../../migrations/postgres/schema-manifest.json'));
const pg = require('../../services/pgPool');
const tc = require('../../services/tenantContext');
const { getLegacyDb } = require('../../services/pg/legacySqliteShim');

const SAAS_TABLES = ['saas_plans', 'tenants', 'tenant_domains', 'tenant_settings', 'saas_superadmins', 'saas_invoices', 'saas_payment_logs', 'saas_audit_logs', 'user_sessions', 'schema_migrations'];
const suffix = crypto.randomBytes(3).toString('hex');
const alpha = { id: crypto.randomUUID(), slug: `zz-test-alpha-${suffix}` };
const beta = { id: crypto.randomUUID(), slug: `zz-test-beta-${suffix}` };
let owner;

test.before(async () => {
    assert.ok(process.env.DATABASE_URL, 'DATABASE_URL wajib');
    assert.ok(process.env.APP_DATABASE_URL, 'APP_DATABASE_URL wajib (npm run db:create-app-role)');
    owner = new Client({ connectionString: process.env.DATABASE_URL, options: '-c search_path=public,gis,logs' });
    await owner.connect();
    for (const t of [alpha, beta]) {
        await owner.query('INSERT INTO public.tenants (id, slug, name, status) VALUES ($1, $2, $3, $4)', [t.id, t.slug, t.slug, 'trial']);
    }
});

test.after(async () => {
    try {
        await owner.query('BEGIN');
        await owner.query("SET LOCAL session_replication_role = 'replica'"); // lewati FK antar tabel saat bersih-bersih
        const tables = await owner.query(`SELECT table_schema, table_name FROM information_schema.columns
            WHERE column_name = 'tenant_id' AND table_schema IN ('public','gis','logs') AND table_name <> 'tenants'`);
        for (const r of tables.rows) {
            await owner.query(`DELETE FROM "${r.table_schema}"."${r.table_name}" WHERE tenant_id = ANY($1::uuid[])`, [[alpha.id, beta.id]]);
        }
        await owner.query('DELETE FROM public.tenants WHERE id = ANY($1::uuid[])', [[alpha.id, beta.id]]);
        await owner.query('COMMIT');
    } finally {
        await owner.end();
        await pg.close();
    }
});

test('seluruh tabel hasil migrasi ada di public/gis/logs', async () => {
    const r = await owner.query(`SELECT table_schema || '.' || table_name AS t FROM information_schema.tables
        WHERE table_schema IN ('public','gis','logs') AND table_type = 'BASE TABLE'`);
    const have = new Set(r.rows.map((x) => x.t));
    const missing = manifest.tables.map((t) => t.table).filter((t) => !have.has(t));
    assert.deepStrictEqual(missing, [], `tabel hilang: ${missing.join(', ')}`);
    for (const t of SAAS_TABLES) assert.ok(have.has(`public.${t}`), `tabel SaaS hilang: ${t}`);
    assert.strictEqual(manifest.tables.length, 244);
    assert.ok(have.size >= 244 + SAAS_TABLES.length, `jumlah tabel ${have.size}`);
});

test('setiap tabel ber-tenant_id: RLS ENABLE + FORCE + policy', async () => {
    const r = await owner.query(`
        SELECT n.nspname || '.' || c.relname AS t, c.relrowsecurity AS rls, c.relforcerowsecurity AS force,
               (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'r' AND n.nspname IN ('public','gis','logs')
          AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)`);
    const bad = r.rows.filter((x) => !x.rls || !x.force || Number(x.policies) < 1).map((x) => x.t);
    assert.deepStrictEqual(bad, []);
    const tenantTables = manifest.tables.filter((t) => t.tenant).length;
    assert.ok(r.rows.length >= tenantTables, `${r.rows.length} tabel tenant ber-RLS, manifest ${tenantTables}`);
});

test('role runtime bukan superuser & tidak BYPASSRLS', async () => {
    const r = await tc.runAsPlatform(() => pg.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user'));
    assert.strictEqual(r.rows[0].rolsuper, false);
    assert.strictEqual(r.rows[0].rolbypassrls, false);
});

test('composite UNIQUE: username sama boleh di tenant berbeda, lastID terisi', async () => {
    const a = await tc.runWithTenant(alpha, () => pg.dbRun("INSERT INTO customers (username, name, phone) VALUES (?, ?, ?)", ['pelanggan1', 'Alpha 1', '0811']));
    const b = await tc.runWithTenant(beta, () => pg.dbRun("INSERT INTO customers (username, name, phone) VALUES (?, ?, ?)", ['pelanggan1', 'Beta 1', '0811']));
    assert.ok(Number.isInteger(a.lastID) && a.lastID > 0);
    assert.ok(Number.isInteger(b.lastID) && b.lastID !== a.lastID);
    assert.strictEqual(a.changes, 1);
});

test('duplikat di tenant yang sama → error bergaya SQLite', async () => {
    await assert.rejects(
        tc.runWithTenant(alpha, () => pg.dbRun('INSERT INTO customers (username, name, phone) VALUES (?, ?, ?)', ['pelanggan1', 'dup', '0899'])),
        (err) => err.code === 'SQLITE_CONSTRAINT' && /UNIQUE constraint failed/.test(err.message) && err.pgCode === '23505'
    );
});

test('isolasi: tenant alpha tidak melihat/mengubah/menghapus data beta', async () => {
    const betaRow = await tc.runWithTenant(beta, () => pg.dbGet('SELECT id FROM customers WHERE username = ?', ['pelanggan1']));
    await tc.runWithTenant(alpha, async () => {
        const rows = await pg.dbAll('SELECT id, name, tenant_id FROM customers');
        assert.ok(rows.length >= 1);
        assert.ok(rows.every((r) => r.tenant_id === alpha.id), 'ada baris tenant lain');
        assert.strictEqual(await pg.dbGet('SELECT id FROM customers WHERE id = ?', [betaRow.id]), undefined);
        assert.strictEqual((await pg.dbRun('UPDATE customers SET name = ? WHERE id = ?', ['hack', betaRow.id])).changes, 0);
        assert.strictEqual((await pg.dbRun('DELETE FROM customers WHERE id = ?', [betaRow.id])).changes, 0);
        // Menyisipkan baris atas nama tenant lain ditolak policy WITH CHECK
        await assert.rejects(pg.dbRun('INSERT INTO customers (username, name, phone, tenant_id) VALUES (?, ?, ?, ?)', ['x', 'x', '0', beta.id]), /row-level security/);
    });
    const still = await tc.runWithTenant(beta, () => pg.dbGet('SELECT name FROM customers WHERE id = ?', [betaRow.id]));
    assert.strictEqual(still.name, 'Beta 1');
});

test('tanpa konteks tenant: fail-closed (0 baris, INSERT gagal)', async () => {
    const saved = process.env.PG_FALLBACK_TENANT_SLUG;
    delete process.env.PG_FALLBACK_TENANT_SLUG;
    try {
        assert.deepStrictEqual(await pg.dbAll('SELECT id FROM customers'), []);
        await assert.rejects(pg.dbRun('INSERT INTO customers (username, name, phone) VALUES (?, ?, ?)', ['nobody', 'n', '0']), /NOT NULL|row-level security/);
    } finally {
        if (saved !== undefined) process.env.PG_FALLBACK_TENANT_SLUG = saved;
    }
});

test('runAsPlatform melihat data semua tenant', async () => {
    const rows = await tc.runAsPlatform(() => pg.dbAll('SELECT DISTINCT tenant_id FROM customers WHERE tenant_id IN (?, ?)', [alpha.id, beta.id]));
    assert.strictEqual(rows.length, 2);
});

test('INSERT OR REPLACE pada PK natural (tenant_id, key) bekerja per tenant', async () => {
    for (const [t, v] of [[alpha, 'a1'], [beta, 'b1'], [alpha, 'a2']]) {
        await tc.runWithTenant(t, () => pg.dbRun('INSERT OR REPLACE INTO pppoe_downtime_meta (key, value) VALUES (?, ?)', ['last_run', v]));
    }
    assert.strictEqual((await tc.runWithTenant(alpha, () => pg.dbGet('SELECT value FROM pppoe_downtime_meta WHERE key = ?', ['last_run']))).value, 'a2');
    assert.strictEqual((await tc.runWithTenant(beta, () => pg.dbGet('SELECT value FROM pppoe_downtime_meta WHERE key = ?', ['last_run']))).value, 'b1');
});

test('transaksi: rollback penuh & SAVEPOINT nested', async () => {
    await tc.runWithTenant(alpha, async () => {
        await assert.rejects(pg.transaction(async ({ run }) => {
            await run('INSERT INTO customers (username, name, phone) VALUES (?, ?, ?)', ['tx-rollback', 'x', '0700']);
            throw new Error('batal');
        }), /batal/);
        assert.strictEqual(await pg.dbGet('SELECT id FROM customers WHERE username = ?', ['tx-rollback']), undefined);

        await pg.transaction(async ({ run }) => {
            await run('INSERT INTO customers (username, name, phone) VALUES (?, ?, ?)', ['tx-outer', 'x', '0701']);
            await assert.rejects(pg.transaction(async () => {
                await pg.dbRun('INSERT INTO customers (username, name, phone) VALUES (?, ?, ?)', ['tx-inner', 'x', '0702']);
                throw new Error('inner gagal');
            }), /inner gagal/);
        });
        assert.ok(await pg.dbGet('SELECT id FROM customers WHERE username = ?', ['tx-outer']));
        assert.strictEqual(await pg.dbGet('SELECT id FROM customers WHERE username = ?', ['tx-inner']), undefined);
    });
});

test('format timestamp kompatibel SQLite (YYYY-MM-DD HH:MM:SS) & angka sebagai Number', async () => {
    const row = await tc.runWithTenant(alpha, async () => {
        await pg.dbRun('INSERT INTO admins (username, password) VALUES (?, ?)', ['admin', 'x']);
        return pg.dbGet("SELECT created_at, datetime('now') AS now_txt, COUNT(*) OVER () AS n, date('now') AS today FROM admins LIMIT 1");
    });
    assert.match(row.created_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.match(row.now_txt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.match(row.today, /^\d{4}-\d{2}-\d{2}$/);
    assert.strictEqual(typeof row.n, 'number');
});

test('shim callback sqlite3: db.run this.lastID, db.get, db.all, serialize', async () => {
    const db = getLegacyDb();
    await tc.runWithTenant(beta, () => new Promise((resolve, reject) => {
        db.serialize(() => {
            db.run('INSERT INTO customers (username, name, phone) VALUES (?, ?, ?)', ['shim1', 'Shim', '0712'], function (err) {
                if (err) return reject(err);
                try {
                    assert.ok(this.lastID > 0);
                    assert.strictEqual(this.changes, 1);
                } catch (e) { return reject(e); }
            });
            db.get('SELECT name FROM customers WHERE username = ?', ['shim1'], (err, row) => {
                if (err) return reject(err);
                try { assert.strictEqual(row.name, 'Shim'); } catch (e) { return reject(e); }
            });
            db.all('SELECT username FROM customers ORDER BY id', [], (err, rows) => {
                if (err) return reject(err);
                try { assert.ok(rows.some((r) => r.username === 'shim1')); resolve(); } catch (e) { reject(e); }
            });
        });
    }));
});

test('DDL runtime kode lama dilewati (skema dikelola migrasi)', async () => {
    const r = await tc.runWithTenant(alpha, () => pg.dbRun('CREATE TABLE IF NOT EXISTS customers (id INTEGER PRIMARY KEY AUTOINCREMENT)'));
    assert.strictEqual(r.changes, 0);
    assert.ok(pg.getSkippedDdl().some((d) => d.object === 'CREATE TABLE customers'));
});

test('GIS: query bbox memakai tabel biasa + GiST, terisolasi per tenant', async () => {
    await tc.runWithTenant(alpha, () => pg.dbRun('INSERT INTO gis_feature_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?,?,?,?,?)', [900000001, 110.0, 110.1, -7.1, -7.0]));
    await tc.runWithTenant(beta, () => pg.dbRun('INSERT INTO gis_feature_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?,?,?,?,?)', [900000002, 110.0, 110.1, -7.1, -7.0]));
    const sql = 'SELECT id FROM gis_feature_rtree r WHERE box(point(r.min_lng, r.min_lat), point(r.max_lng, r.max_lat)) && box(point(?, ?), point(?, ?))';
    const rows = await tc.runWithTenant(alpha, () => pg.dbAll(sql, [109.9, -7.2, 110.05, -6.9]));
    assert.deepStrictEqual(rows.map((r) => r.id), [900000001]);
    const plan = await tc.runAsPlatform(() => pg.query("SELECT indexname FROM pg_indexes WHERE schemaname = 'gis' AND indexname = 'idx_gis_rtree_bbox'"));
    assert.strictEqual(plan.rowCount, 1);
});

test('trigger port: updated_at otomatis & odps.used_ports', async () => {
    await tc.runWithTenant(alpha, async () => {
        const odp = await pg.dbRun('INSERT INTO odps (name, code, latitude, longitude, capacity, used_ports) VALUES (?, ?, ?, ?, ?, ?)', ['ODP-T', `ODP-${suffix}`, -7, 110, 8, 0]);
        const cust = await pg.dbGet('SELECT id FROM customers WHERE username = ?', ['pelanggan1']);
        await pg.dbRun('INSERT INTO cable_routes (customer_id, odp_id) VALUES (?, ?)', [cust.id, odp.lastID]);
        const after = await pg.dbGet('SELECT used_ports FROM odps WHERE id = ?', [odp.lastID]);
        assert.strictEqual(after.used_ports, 1);
        await pg.dbRun("UPDATE customers SET updated_at = '2000-01-01 00:00:00', name = 'Alpha 1b' WHERE id = ?", [cust.id]);
        const c = await pg.dbGet('SELECT updated_at FROM customers WHERE id = ?', [cust.id]);
        assert.notStrictEqual(c.updated_at, '2000-01-01 00:00:00');
    });
});
