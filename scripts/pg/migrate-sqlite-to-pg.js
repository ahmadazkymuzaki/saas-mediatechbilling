#!/usr/bin/env node
'use strict';

/**
 * Impor data instalasi lama (3 file SQLite) ke PostgreSQL sebagai SATU tenant (tenant default ISP existing).
 *
 *   npm run db:import-sqlite -- [--tenant mediatech] [--name "MediaTech Digital"] [--domain billing.contoh.id]
 *                               [--data-dir data] [--dry-run] [--replace] [--make-default]
 *                               [--report docs/saas/pg-import-verification.md] [--keep-snapshot] [--regular-tenant]
 *
 *   --regular-tenant: tenant tujuan BUKAN tenant default (dipakai test). Id lama tetap dipakai apa adanya,
 *   jadi hanya aman bila rentang id sumber tidak dipakai tenant lain (dicek sebelum menulis).
 *
 * Alur (seluruhnya SATU transaksi; gagal di mana pun = ROLLBACK, tidak ada data setengah jadi):
 *   1. Snapshot konsisten tiap file SQLite (`VACUUM INTO` ke folder sementara) + `PRAGMA quick_check`.
 *      File sumber hanya dibaca, tidak pernah diubah.
 *   2. Tenant: dibuat bila belum ada (status active, tanpa paket = tanpa batas, is_default = true).
 *   3. Tiap tabel: kolom dipetakan ke katalog PostgreSQL, nilai dinormalisasi per tipe target
 *      ('' → NULL di kolom angka/tanggal, 'true/false' → 1/0, karakter NUL dibuang, dst.). Nilai yang tidak bisa
 *      dikonversi dengan aman TIDAK ditebak: impor dibatalkan dan dilaporkan (kolom + id baris, tanpa isi data).
 *   4. INSERT batch dengan `session_replication_role = replica` (trigger updated_at / used_ports tidak menimpa
 *      data historis; FK dicek ulang di langkah 6). Butuh koneksi superuser (DATABASE_URL), bukan role aplikasi.
 *   5. Sequence `id` dinaikkan ke max(id) (tidak pernah diturunkan).
 *   6. Verifikasi per tabel: jumlah baris, jumlah nilai non-NULL per kolom, dan SUM tiap kolom angka
 *      dibandingkan antara sumber (setelah normalisasi) dan PostgreSQL. FK yang punya baris yatim
 *      diubah menjadi NOT VALID (data tidak dihapus; constraint tetap berlaku untuk data baru) — audit §1.2.
 *   7. --dry-run: semua langkah di atas dijalankan lalu ROLLBACK (termasuk verifikasi), sequence tidak disentuh.
 *
 *   --verify-only (setelah impor; tidak menulis apa pun): membaca sampel baris lewat JALUR APLIKASI
 *   (services/pgPool: role aplikasi, RLS, translator, format timestamp) dan membandingkannya per kolom dengan
 *   SQLite. Laporan default: docs/saas/pg-import-fidelity.md.
 *
 * Keamanan data:
 *   - Tanpa --replace, impor ditolak bila tenant sudah punya data di salah satu tabel tujuan.
 *   - --replace hanya menghapus baris MILIK tenant itu di 244 tabel hasil impor (tabel platform tidak disentuh).
 *   - Laporan hanya berisi nama tabel/kolom, angka, dan id baris; tidak ada isi data pelanggan atau secret.
 *
 * Ini satu-satunya file yang boleh memakai `sqlite3` setelah cutover (brief Phase 7).
 */

require('dotenv').config({ quiet: true });

const fs = require('fs');
const os = require('os');
const path = require('path');
const sqlite3 = require('sqlite3');
const { Client } = require('pg');

const ROOT = path.join(__dirname, '..', '..');

// ---------------------------------------------------------------------------
// Argumen
const args = process.argv.slice(2);
const opt = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(name);

const OPTS = {
    slug: String(opt('--tenant', process.env.DEFAULT_TENANT_SLUG || 'mediatech')).toLowerCase(),
    name: opt('--name', null),
    domain: opt('--domain', null),
    dataDir: path.resolve(ROOT, opt('--data-dir', 'data')),
    dryRun: flag('--dry-run'),
    replace: flag('--replace'),
    makeDefault: flag('--make-default'),
    regularTenant: flag('--regular-tenant'),
    keepSnapshot: flag('--keep-snapshot'),
    verifyOnly: flag('--verify-only'),
    sample: Math.max(10, Number(opt('--sample', 200)) || 200),
    report: path.resolve(ROOT, opt('--report', 'docs/saas/pg-import-verification.md')),
    batchRows: Math.max(50, Math.min(2000, Number(opt('--batch', 1000)) || 1000)),
};

const SOURCES = [
    { schema: 'public', file: 'billing.db' },
    { schema: 'logs', file: 'logs.db' },
    { schema: 'gis', file: 'mediatech_gis.sqlite' },
];

/** Tabel sumber yang sengaja tidak diimpor (audit §1.3: versi live ada di public). Wajib kosong. */
const SKIP_TABLES = new Map([['logs.downtime_logs', 'duplikat kosong; tabel live = public.downtime_logs (audit §1.3)']]);

/** Kolom berformat campuran WIB-naif & UTC-ISO (audit §7.2): diimpor apa adanya, dilaporkan. */
const MIXED_FORMAT_COLUMNS = new Set([
    'public.invoices.payment_date',
    'public.customer_usage.last_updated',
    'public.customers.join_date',
    'public.technician_sessions.expires_at',
]);

/**
 * Kolom yang konvensinya WIB-naif (penulis & pembanding di kode memakai datetime('now','+7 hours')), tetapi
 * sebagian nilai lamanya ditulis kode lama sebagai ISO-UTC (`toISOString()`). Keputusan user 2026-12-20 (audit §12.4):
 * nilai BERZONA (Z / ±hh:mm) dikonversi ke WIB-naif (+7 jam) agar satu kolom satu konvensi.
 * Nilai tanpa zona tidak disentuh. customer_usage.last_updated SENGAJA tidak ada di sini: kolom itu konsisten UTC
 * (CURRENT_TIMESTAMP lama + toISOString baru, dibaca normalizeUtcIso di routes/adminTraffic.js).
 */
const TZ_TO_WIB_COLUMNS = new Set(['public.invoices.payment_date', 'public.technician_sessions.expires_at']);
const WIB_OFFSET_MS = 7 * 3600 * 1000;

/** '2026-04-12T07:02:44.205Z' → '2026-04-12 14:02:44'. Nilai tanpa zona / tak terbaca dikembalikan apa adanya. */
function zonedToWib(raw) {
    if (typeof raw !== 'string') return { v: raw, converted: false };
    const s = raw.trim();
    if (!RE_TS.test(s) || !/[zZ]$|[+-]\d{2}(:?\d{2})?$/.test(s.slice(10))) return { v: raw, converted: false };
    const d = new Date(s.replace(' ', 'T'));
    if (Number.isNaN(d.getTime())) return { v: raw, converted: false };
    return { v: new Date(d.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' '), converted: true };
}

const RE_TS = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?(Z|[+-]\d{2}(:?\d{2})?)?$/;
const RE_DATE_PREFIX = /^(\d{4}-\d{2}-\d{2})([ T].*)?$/;
const RE_INT = /^[+-]?\d+$/;
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])?$/;

const q = (id) => `"${String(id).replace(/"/g, '""')}"`;
const fmtN = (n) => Number(n).toLocaleString('id-ID');

// ---------------------------------------------------------------------------
// SQLite helper (read-only)
function openSqlite(file, mode = sqlite3.OPEN_READONLY) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(file, mode, (err) => (err ? reject(err) : resolve(db)));
    });
}
const sAll = (db, sql, params = []) => new Promise((res, rej) => db.all(sql, params, (e, r) => (e ? rej(e) : res(r))));
const sRun = (db, sql) => new Promise((res, rej) => db.run(sql, (e) => (e ? rej(e) : res())));
const sClose = (db) => new Promise((res) => db.close(() => res()));

async function snapshotSources(tmpDir) {
    const out = [];
    for (const src of SOURCES) {
        const file = path.join(OPTS.dataDir, src.file);
        if (!fs.existsSync(file)) throw new Error(`File sumber tidak ada: ${path.relative(ROOT, file)}`);
        const snap = path.join(tmpDir, src.file);
        const live = await openSqlite(file);
        try {
            // VACUUM INTO: salinan konsisten (termasuk isi -wal) tanpa menulis ke file sumber.
            await sRun(live, `VACUUM INTO '${snap.replace(/'/g, "''")}'`);
        } finally {
            await sClose(live);
        }
        const db = await openSqlite(snap);
        const check = await sAll(db, 'PRAGMA quick_check');
        const ok = check.length === 1 && check[0].quick_check === 'ok';
        if (!ok) {
            await sClose(db);
            throw new Error(`${src.file}: PRAGMA quick_check gagal (${check.slice(0, 3).map((r) => r.quick_check).join('; ')}). Ambil salinan baru saat service berhenti.`);
        }
        out.push({ ...src, path: file, snapshot: snap, db, sizeBytes: fs.statSync(file).size });
    }
    return out;
}

async function listSourceTables(src) {
    const rows = await sAll(src.db, "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
    const virtual = rows.filter((r) => /CREATE\s+VIRTUAL\s+TABLE/i.test(r.sql || '')).map((r) => r.name);
    const tables = [];
    for (const r of rows) {
        // Shadow table internal R-Tree (gis_feature_rtree_node/_parent/_rowid) bukan data.
        if (virtual.some((v) => r.name.startsWith(`${v}_`) && /_(node|parent|rowid)$/.test(r.name))) continue;
        const cols = (await sAll(src.db, `PRAGMA table_info(${q(r.name)})`)).map((c) => c.name);
        tables.push({
            schema: src.schema,
            name: r.name,
            full: `${src.schema}.${r.name}`,
            virtual: virtual.includes(r.name),
            withoutRowid: /WITHOUT\s+ROWID/i.test(r.sql || ''),
            cols,
            src,
        });
    }
    return tables;
}

// ---------------------------------------------------------------------------
// Katalog PostgreSQL
async function loadCatalog(pg) {
    const cols = await pg.query(
        `SELECT n.nspname AS schema, c.relname AS table, a.attname AS column, a.attnotnull AS notnull,
                format_type(a.atttypid, a.atttypmod) AS type_full, t.typname AS udt, a.attgenerated <> '' AS generated,
                a.attidentity AS identity, pg_get_expr(d.adbin, d.adrelid) AS default_expr
           FROM pg_attribute a
           JOIN pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p')
           JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname IN ('public', 'logs', 'gis')
           JOIN pg_type t ON t.oid = a.atttypid
           LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
          WHERE a.attnum > 0 AND NOT a.attisdropped
          ORDER BY n.nspname, c.relname, a.attnum`,
    );
    const map = new Map();
    for (const r of cols.rows) {
        const key = `${r.schema}.${r.table}`;
        if (!map.has(key)) map.set(key, { full: key, schema: r.schema, name: r.table, cols: new Map() });
        map.get(key).cols.set(r.column, r);
    }
    return map;
}

// ---------------------------------------------------------------------------
// Normalisasi nilai per tipe target
function kindOf(col) {
    const u = col.udt;
    if (['int2', 'int4', 'int8'].includes(u)) return 'int';
    if (['numeric', 'float4', 'float8'].includes(u)) return 'num';
    if (u === 'bool') return 'bool';
    if (u === 'timestamptz' || u === 'timestamp') return 'ts';
    if (u === 'date') return 'date';
    if (u === 'json' || u === 'jsonb') return 'json';
    if (u === 'bytea') return 'bytea';
    if (u === 'uuid') return 'uuid';
    return 'text';
}

const INT_RANGE = { int2: [-32768, 32767], int4: [-2147483648, 2147483647] };

/**
 * @returns {{ v: any }} nilai siap kirim, atau { err: string } bila tidak bisa dikonversi aman.
 * `note` (opsional) = jenis normalisasi untuk statistik laporan.
 */
function normalize(raw, col, kind) {
    if (raw === null || raw === undefined) return { v: null };
    const isBuf = Buffer.isBuffer(raw);
    switch (kind) {
        case 'int': {
            let n;
            if (typeof raw === 'number') n = raw;
            else if (isBuf) return { err: 'BLOB di kolom angka' };
            else {
                const s = String(raw).trim();
                if (s === '') return { v: null, note: "'' → NULL" };
                if (/^(true|false)$/i.test(s)) return { v: /^true$/i.test(s) ? 1 : 0, note: 'true/false → 1/0' };
                if (RE_INT.test(s)) {
                    if (!Number.isSafeInteger(Number(s))) return { v: s.replace(/^\+/, ''), note: 'teks angka besar' };
                    return { v: Number(s), note: 'teks → angka' };
                }
                if (/^[+-]?\d+\.0+$/.test(s)) return { v: Number(s), note: 'teks → angka' };
                return { err: 'teks bukan bilangan bulat' };
            }
            if (!Number.isFinite(n)) return { err: 'angka tidak hingga' };
            if (!Number.isInteger(n)) return { err: 'pecahan di kolom bilangan bulat' };
            if (!Number.isSafeInteger(n)) return { err: 'bilangan bulat melebihi presisi JavaScript (2^53)' };
            const range = INT_RANGE[col.udt];
            if (range && (n < range[0] || n > range[1])) return { err: `di luar rentang ${col.udt}` };
            return { v: n };
        }
        case 'num': {
            if (typeof raw === 'number') return Number.isFinite(raw) ? { v: raw } : { err: 'angka tidak hingga' };
            if (isBuf) return { err: 'BLOB di kolom angka' };
            const s = String(raw).trim();
            if (s === '') return { v: null, note: "'' → NULL" };
            const n = Number(s);
            if (!Number.isFinite(n)) return { err: 'teks bukan angka' };
            return { v: s, note: 'teks → angka', num: n };
        }
        case 'bool': {
            if (typeof raw === 'number') return raw === 0 || raw === 1 ? { v: raw === 1 } : { err: 'bukan 0/1' };
            const s = String(raw).trim().toLowerCase();
            if (s === '') return { v: null, note: "'' → NULL" };
            if (['1', 'true', 't', 'yes'].includes(s)) return { v: true };
            if (['0', 'false', 'f', 'no'].includes(s)) return { v: false };
            return { err: 'bukan boolean' };
        }
        case 'ts': {
            if (typeof raw === 'number') return { err: 'angka di kolom waktu' };
            if (isBuf) return { err: 'BLOB di kolom waktu' };
            const s = String(raw).trim();
            if (s === '') return { v: null, note: "'' → NULL" };
            if (!RE_TS.test(s)) return { err: 'format waktu tidak dikenal' };
            const d = new Date(/[zZ]|[+-]\d{2}(:?\d{2})?$/.test(s.slice(10)) ? s : `${s.replace(' ', 'T')}${s.length === 10 ? 'T00:00:00' : ''}Z`);
            if (Number.isNaN(d.getTime())) return { err: 'tanggal tidak valid' };
            // Dikirim sebagai string: sesi impor TimeZone=UTC → nilai tanpa zona disimpan apa adanya sebagai UTC (§7.2).
            return { v: s };
        }
        case 'date': {
            if (typeof raw === 'number' || isBuf) return { err: 'bukan tanggal' };
            const s = String(raw).trim();
            if (s === '') return { v: null, note: "'' → NULL" };
            const m = RE_DATE_PREFIX.exec(s);
            if (!m || Number.isNaN(new Date(`${m[1]}T00:00:00Z`).getTime())) return { err: 'bukan tanggal' };
            return m[2] ? { v: m[1], note: 'waktu dibuang (kolom DATE)' } : { v: m[1] };
        }
        case 'json': {
            const s = isBuf ? raw.toString('utf8') : typeof raw === 'string' ? raw : JSON.stringify(raw);
            if (s.trim() === '') return { v: null, note: "'' → NULL" };
            try {
                JSON.parse(s);
            } catch (_) {
                return { err: 'JSON tidak valid' };
            }
            return { v: s.replace(/\\u0000/g, '') };
        }
        case 'bytea':
            return { v: isBuf ? raw : Buffer.from(String(raw), 'utf8') };
        case 'uuid': {
            const s = String(raw).trim();
            if (s === '') return { v: null, note: "'' → NULL" };
            return RE_UUID.test(s) ? { v: s.toLowerCase() } : { err: 'bukan UUID' };
        }
        default: {
            let s;
            let note;
            if (isBuf) {
                s = raw.toString('utf8');
                note = 'BLOB → teks UTF-8';
            } else s = typeof raw === 'string' ? raw : String(raw);
            if (s.includes('\u0000')) {
                s = s.replace(/\u0000/g, '');
                note = 'karakter NUL dibuang';
            }
            return note ? { v: s, note } : { v: s };
        }
    }
}

// ---------------------------------------------------------------------------
// Statistik verifikasi per tabel
function newStats(cols) {
    const st = { rows: 0, nonNull: {}, sums: {} };
    for (const c of cols) {
        st.nonNull[c.name] = 0;
        if (c.kind === 'int' || c.kind === 'num') st.sums[c.name] = 0;
    }
    return st;
}

function sumsMatch(a, b) {
    const x = Number(a || 0);
    const y = Number(b || 0);
    if (x === y) return true;
    return Math.abs(x - y) <= Math.max(1e-6, Math.abs(x) * 1e-9);
}

// ---------------------------------------------------------------------------
async function ensureTenant(pg, report) {
    if (!SLUG_RE.test(OPTS.slug)) throw new Error(`Slug tenant tidak valid: ${OPTS.slug}`);
    const existing = (await pg.query('SELECT id, slug, name, status, is_default FROM public.tenants WHERE slug = $1', [OPTS.slug])).rows[0];
    if (OPTS.regularTenant) {
        if (existing && existing.is_default) throw new Error(`Tenant '${OPTS.slug}' adalah tenant default; jangan pakai --regular-tenant`);
        const row = existing || (await pg.query(
            `INSERT INTO public.tenants (slug, name, status, is_default, onboarding) VALUES ($1, $2, 'active', false, $3::jsonb)
             RETURNING id, slug, name, status, is_default`,
            [OPTS.slug, String(OPTS.name || OPTS.slug).slice(0, 120), JSON.stringify({ source: 'sqlite-import', dismissed: true })],
        )).rows[0];
        report.tenantAction = existing ? 'tenant biasa sudah ada (dipakai ulang)' : 'tenant biasa dibuat (bukan default)';
        report.tenant = row;
        return row;
    }
    const otherDefault = (await pg.query('SELECT slug FROM public.tenants WHERE is_default AND slug <> $1', [OPTS.slug])).rows[0];
    if (otherDefault) throw new Error(`Tenant default lain sudah ada: '${otherDefault.slug}'. Hanya satu tenant default yang diizinkan.`);

    if (existing) {
        if (!existing.is_default) {
            if (!OPTS.makeDefault) throw new Error(`Tenant '${OPTS.slug}' sudah ada tetapi bukan tenant default. Tambahkan --make-default bila memang ISP existing.`);
            await pg.query('UPDATE public.tenants SET is_default = true, plan_id = NULL, updated_at = now() WHERE id = $1', [existing.id]);
            report.tenantAction = 'tenant sudah ada → dijadikan default (tanpa paket = tanpa batas)';
        } else {
            report.tenantAction = 'tenant default sudah ada (dipakai ulang)';
        }
        report.tenant = existing;
        return existing;
    }

    let name = OPTS.name;
    if (!name) {
        try {
            const settings = JSON.parse(fs.readFileSync(path.join(ROOT, 'settings.json'), 'utf8'));
            name = settings.company_header || settings.company_name || null;
        } catch (_) {
            name = null;
        }
    }
    name = String(name || 'MediaTech Digital').trim().slice(0, 120);
    const created = (
        await pg.query(
            `INSERT INTO public.tenants (slug, name, status, is_default, billing_cycle, onboarding)
             VALUES ($1, $2, 'active', true, 'monthly', $3::jsonb)
             RETURNING id, slug, name, status, is_default`,
            [OPTS.slug, name, JSON.stringify({ source: 'sqlite-import', dismissed: true })],
        )
    ).rows[0];
    report.tenantAction = 'tenant default dibuat (status active, tanpa paket = tanpa batas)';
    report.tenant = created;
    return created;
}

async function ensureDomain(pg, tenant, report) {
    if (!OPTS.domain) return;
    const domain = String(OPTS.domain).trim().toLowerCase().replace(/\.$/, '');
    if (!/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) throw new Error(`Domain tidak valid: ${domain}`);
    const owner = (await pg.query('SELECT tenant_id FROM public.tenant_domains WHERE domain = $1', [domain])).rows[0];
    if (owner && owner.tenant_id !== tenant.id) throw new Error(`Domain ${domain} sudah terdaftar untuk tenant lain`);
    if (!owner) {
        await pg.query(
            `INSERT INTO public.tenant_domains (tenant_id, domain, kind, is_primary, verified_at)
             VALUES ($1, $2, 'custom', NOT EXISTS (SELECT 1 FROM public.tenant_domains WHERE tenant_id = $1 AND is_primary), now())`,
            [tenant.id, domain],
        );
        report.domainAction = `domain ${domain} didaftarkan (terverifikasi, karena domain lama milik ISP ini)`;
    } else report.domainAction = `domain ${domain} sudah terdaftar`;
}

// ---------------------------------------------------------------------------
async function importTable(pg, t, target, tenantId, report) {
    const tenantScoped = target.cols.has('tenant_id');
    const cols = t.cols.map((name) => {
        const c = target.cols.get(name);
        return { name, col: c, kind: kindOf(c), skip: c.generated, toWib: TZ_TO_WIB_COLUMNS.has(`${target.full}.${name}`) };
    });
    const generatedSkipped = cols.filter((c) => c.skip).map((c) => c.name);
    const insertCols = cols.filter((c) => !c.skip);
    const identityAlways = insertCols.some((c) => c.col.identity === 'a');
    const stats = newStats(insertCols);
    const notes = {};
    const problems = [];

    const colList = insertCols.map((c) => q(c.name)).concat(tenantScoped ? ['tenant_id'] : []);
    const width = colList.length;
    const perBatch = Math.max(1, Math.min(OPTS.batchRows, Math.floor(60000 / width)));
    const overriding = identityAlways ? ' OVERRIDING SYSTEM VALUE' : '';

    // Tabel platform-global (tanpa tenant_id): katalog/penghitung. Jangan menggandakan baris saat dijalankan ulang.
    let onConflict = '';
    let globalNote = null;
    if (!tenantScoped) {
        const hasUnique = (await pg.query(
            `SELECT 1 FROM pg_index i WHERE i.indrelid = $1::regclass AND (i.indisunique OR i.indisprimary) LIMIT 1`,
            [`${target.schema}.${q(target.name)}`],
        )).rowCount > 0;
        const existingRows = Number((await pg.query(`SELECT count(*) AS n FROM ${target.schema}.${q(target.name)}`)).rows[0].n);
        if (hasUnique) {
            onConflict = ' ON CONFLICT DO NOTHING';
            if (existingRows) globalNote = `tabel global sudah berisi ${fmtN(existingRows)} baris; baris dengan kunci sama dipertahankan`;
        } else if (existingRows) {
            globalNote = `tabel global sudah berisi ${fmtN(existingRows)} baris dan tanpa kunci unik → tidak diimpor ulang`;
        }
        if (!hasUnique && existingRows) {
            const n = (await sAll(t.src.db, `SELECT count(*) AS n FROM ${q(t.name)}`))[0].n;
            report.tables.push({ source: t.full, target: target.full, tenantScoped, sourceRows: n, inserted: 0, notes: {}, problems: [], generatedSkipped,
                stats: newStats(insertCols), insertCols, mixedFormat: [], globalNote, globalSkipped: true });
            return true;
        }
    }

    // Keyset per rowid (OFFSET membuat tabel log ratusan ribu baris jadi kuadratik).
    const readChunk = 5000;
    let lastRowid = null;
    let offset = 0;
    let inserted = 0;
    const idCol = insertCols.find((c) => c.name === 'id');

    for (;;) {
        let rows;
        if (t.withoutRowid) {
            rows = await sAll(t.src.db, `SELECT * FROM ${q(t.name)} LIMIT ${readChunk} OFFSET ${offset}`);
            offset += rows.length;
        } else {
            rows = await sAll(
                t.src.db,
                `SELECT rowid AS "__import_rowid__", * FROM ${q(t.name)}${lastRowid === null ? '' : ' WHERE rowid > ?'} ORDER BY rowid LIMIT ${readChunk}`,
                lastRowid === null ? [] : [lastRowid],
            );
            if (rows.length) lastRowid = rows[rows.length - 1].__import_rowid__;
        }
        if (!rows.length) break;

        const prepared = [];
        for (const row of rows) {
            const values = [];
            let bad = false;
            for (const c of insertCols) {
                let raw = row[c.name];
                if (c.toWib) {
                    const z = zonedToWib(raw);
                    if (z.converted) {
                        raw = z.v;
                        const k = `${c.name}: ISO-UTC → WIB-naif (+7 jam)`;
                        notes[k] = (notes[k] || 0) + 1;
                    }
                }
                const r = normalize(raw, c.col, c.kind);
                if (r.err) {
                    bad = true;
                    if (problems.length < 20) problems.push({ column: c.name, error: r.err, id: idCol ? row.id : null, type: typeof row[c.name] });
                    else problems.overflow = (problems.overflow || 0) + 1;
                    values.push(null);
                    continue;
                }
                if (r.note) {
                    const k = `${c.name}: ${r.note}`;
                    notes[k] = (notes[k] || 0) + 1;
                }
                if (r.v !== null && r.v !== undefined) {
                    stats.nonNull[c.name]++;
                    if (c.name in stats.sums) stats.sums[c.name] += typeof r.num === 'number' ? r.num : Number(r.v);
                }
                values.push(r.v);
            }
            stats.rows++;
            if (!bad) prepared.push(values);
        }
        if (problems.length) continue; // tetap baca sisa tabel agar laporan lengkap; tidak ada INSERT lagi

        for (let i = 0; i < prepared.length; i += perBatch) {
            const slice = prepared.slice(i, i + perBatch);
            const params = [];
            const tuples = slice.map((vals) => {
                const ph = vals.map((v) => {
                    params.push(v);
                    return `$${params.length}`;
                });
                if (tenantScoped) {
                    params.push(tenantId);
                    ph.push(`$${params.length}`);
                }
                return `(${ph.join(', ')})`;
            });
            const sql = `INSERT INTO ${t.schema === 'public' ? 'public' : t.schema}.${q(target.name)} (${colList.join(', ')})${overriding} VALUES ${tuples.join(', ')}${onConflict}`;
            try {
                const res = await pg.query(sql, params);
                inserted += res.rowCount;
            } catch (e) {
                const err = new Error(`${t.full}: ${e.message}${e.detail ? ` — ${e.detail}` : ''}`);
                err.table = t.full;
                throw err;
            }
        }
    }

    report.tables.push({
        source: t.full,
        target: target.full,
        tenantScoped,
        sourceRows: stats.rows,
        inserted,
        notes,
        problems,
        generatedSkipped,
        stats,
        insertCols,
        mixedFormat: insertCols.filter((c) => MIXED_FORMAT_COLUMNS.has(`${target.full}.${c.name}`)).map((c) => c.name),
        globalNote,
    });
    return problems.length === 0;
}

async function verifyTable(pg, entry, tenantId) {
    const where = entry.tenantScoped ? ' WHERE tenant_id = $1' : '';
    const params = entry.tenantScoped ? [tenantId] : [];
    const parts = ['count(*)::bigint AS __rows'];
    entry.insertCols.forEach((c, i) => {
        parts.push(`count(${q(c.name)})::bigint AS n${i}`);
        if (c.name in entry.stats.sums) parts.push(`sum(${q(c.name)})::numeric AS s${i}`);
    });
    const [schema, table] = entry.target.split('.');
    const row = (await pg.query(`SELECT ${parts.join(', ')} FROM ${schema}.${q(table)}${where}`, params)).rows[0];
    const mismatches = [];
    const targetRows = Number(row.__rows);
    if (entry.tenantScoped) {
        if (targetRows !== entry.sourceRows) mismatches.push(`baris ${fmtN(entry.sourceRows)} ≠ ${fmtN(targetRows)}`);
        entry.insertCols.forEach((c, i) => {
            if (Number(row[`n${i}`]) !== entry.stats.nonNull[c.name]) mismatches.push(`${c.name}: non-NULL ${entry.stats.nonNull[c.name]} ≠ ${row[`n${i}`]}`);
            if (c.name in entry.stats.sums && !sumsMatch(entry.stats.sums[c.name], row[`s${i}`])) mismatches.push(`${c.name}: SUM berbeda`);
        });
    } else if (!entry.globalSkipped && targetRows < entry.sourceRows) {
        mismatches.push(`tabel global: target ${fmtN(targetRows)} < sumber ${fmtN(entry.sourceRows)}`);
    }
    entry.targetRows = targetRows;
    entry.mismatches = mismatches;
    entry.status = mismatches.length ? 'GAGAL' : 'OK';
}

async function handleOrphans(pg, importedTargets, tenantId, report) {
    const fks = (
        await pg.query(
            `SELECT con.oid, con.conname, con.convalidated, cn.nspname AS child_schema, cc.relname AS child_table,
                    pn.nspname AS parent_schema, pc.relname AS parent_table,
                    pg_get_constraintdef(con.oid) AS def,
                    ARRAY(SELECT a.attname::text FROM unnest(con.conkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.n ORDER BY k.o) AS child_cols,
                    ARRAY(SELECT a.attname::text FROM unnest(con.confkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.n ORDER BY k.o) AS parent_cols
               FROM pg_constraint con
               JOIN pg_class cc ON cc.oid = con.conrelid JOIN pg_namespace cn ON cn.oid = cc.relnamespace
               JOIN pg_class pc ON pc.oid = con.confrelid JOIN pg_namespace pn ON pn.oid = pc.relnamespace
              WHERE con.contype = 'f' AND cn.nspname IN ('public', 'logs', 'gis')`,
        )
    ).rows.filter((f) => importedTargets.has(`${f.child_schema}.${f.child_table}`));

    for (const f of fks) {
        const childHasTenant = (
            await pg.query(
                `SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = 'tenant_id'`,
                [f.child_schema, f.child_table],
            )
        ).rowCount > 0;
        const notNull = f.child_cols.map((c) => `c.${q(c)} IS NOT NULL`).join(' AND ');
        const join = f.child_cols.map((c, i) => `p.${q(f.parent_cols[i])} = c.${q(c)}`).join(' AND ');
        const sql = `SELECT count(*)::int AS n FROM ${f.child_schema}.${q(f.child_table)} c
                      WHERE ${childHasTenant ? 'c.tenant_id = $1 AND ' : ''}${notNull}
                        AND NOT EXISTS (SELECT 1 FROM ${f.parent_schema}.${q(f.parent_table)} p WHERE ${join})`;
        const n = (await pg.query(sql, childHasTenant ? [tenantId] : [])).rows[0].n;
        if (!n) continue;
        const item = { constraint: f.conname, child: `${f.child_schema}.${f.child_table}(${f.child_cols.join(', ')})`, parent: `${f.parent_schema}.${f.parent_table}`, orphans: n, action: '' };
        if (f.convalidated) {
            // Constraint VALID dengan data yang melanggarnya akan membuat pg_dump/pg_restore gagal → jadikan NOT VALID.
            const def = f.def.replace(/\s+NOT VALID\s*$/i, '');
            await pg.query(`ALTER TABLE ${f.child_schema}.${q(f.child_table)} DROP CONSTRAINT ${q(f.conname)}`);
            await pg.query(`ALTER TABLE ${f.child_schema}.${q(f.child_table)} ADD CONSTRAINT ${q(f.conname)} ${def} NOT VALID`);
            item.action = 'constraint → NOT VALID (baris dipertahankan, data baru tetap dicek)';
        } else item.action = 'constraint sudah NOT VALID';
        report.orphans.push(item);
    }
}

async function bumpSequences(pg, importedTargets, report) {
    const seqs = (
        await pg.query(
            `SELECT n.nspname AS schema, c.relname AS table, a.attname AS column, pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) AS seq
               FROM pg_attribute a
               JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r'
               JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname IN ('public', 'logs', 'gis')
              WHERE a.attnum > 0 AND NOT a.attisdropped AND pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) IS NOT NULL`,
        )
    ).rows.filter((s) => importedTargets.has(`${s.schema}.${s.table}`));
    for (const s of seqs) {
        const max = (await pg.query(`SELECT max(${q(s.column)})::bigint AS m FROM ${s.schema}.${q(s.table)}`)).rows[0].m;
        if (max === null) continue;
        const cur = (await pg.query(`SELECT last_value, is_called FROM ${s.seq}`)).rows[0];
        const curMax = cur.is_called ? Number(cur.last_value) : Number(cur.last_value) - 1;
        if (Number(max) <= curMax) continue;
        if (!OPTS.dryRun) await pg.query('SELECT setval($1, $2, true)', [s.seq, max]);
        report.sequences.push({ seq: s.seq, from: curMax, to: Number(max) });
    }
}

// ---------------------------------------------------------------------------
function writeReport(report) {
    const L = [];
    const ok = report.tables.filter((t) => t.status === 'OK').length;
    L.push('# Verifikasi Impor SQLite → PostgreSQL');
    L.push('');
    L.push(`Dibuat oleh \`scripts/pg/migrate-sqlite-to-pg.js\` pada ${report.finishedAt}. ${OPTS.dryRun ? '**DRY RUN — transaksi di-ROLLBACK, tidak ada data yang tersimpan.**' : '**Data tersimpan (COMMIT).**'}`);
    L.push('');
    L.push('| Item | Hasil |');
    L.push('|---|---|');
    L.push(`| Tenant | \`${report.tenant ? report.tenant.slug : OPTS.slug}\` — ${report.tenantAction || '-'} |`);
    if (report.domainAction) L.push(`| Domain | ${report.domainAction} |`);
    L.push(`| Sumber | ${report.sources.map((s) => `\`${s.file}\` (${(s.sizeBytes / 1048576).toFixed(1)} MB, quick_check ok)`).join(' · ')} |`);
    L.push(`| Tabel sumber | **${report.sourceTables}** (diimpor ${report.tables.length}, dilewati ${report.skipped.length}) |`);
    const keptGlobal = report.tables.filter((t) => !t.tenantScoped).reduce((n, t) => n + (t.sourceRows - t.inserted), 0);
    L.push(`| Total baris | sumber ${fmtN(report.totalSource)} · masuk PostgreSQL ${fmtN(report.totalInserted)}${keptGlobal ? ` · ${fmtN(keptGlobal)} baris tabel global sudah ada (kunci sama, dipertahankan)` : ''} |`);
    L.push(`| Verifikasi tabel | **${ok}/${report.tables.length} OK** (jumlah baris, non-NULL per kolom, SUM kolom angka) |`);
    L.push(`| FK baris yatim | ${report.orphans.length ? report.orphans.map((o) => `${o.child} → ${o.parent}: ${o.orphans}`).join('; ') : 'tidak ada'} |`);
    L.push(`| Sequence dinaikkan | ${report.sequences.length}${OPTS.dryRun ? ' (dry-run: hanya dihitung)' : ''} |`);
    L.push(`| Durasi | ${report.durationSec} detik |`);
    L.push('');

    if (report.orphans.length) {
        L.push('## Baris yatim (FK)');
        L.push('');
        L.push('| Constraint | Anak → induk | Baris | Tindakan |');
        L.push('|---|---|---:|---|');
        for (const o of report.orphans) L.push(`| \`${o.constraint}\` | ${o.child} → ${o.parent} | ${o.orphans} | ${o.action} |`);
        L.push('');
    }

    const normalized = report.tables.filter((t) => Object.keys(t.notes).length);
    if (normalized.length) {
        L.push('## Normalisasi nilai');
        L.push('');
        L.push('| Tabel | Kolom: perlakuan × jumlah |');
        L.push('|---|---|');
        for (const t of normalized) L.push(`| \`${t.target}\` | ${Object.entries(t.notes).map(([k, n]) => `${k} ×${fmtN(n)}`).join('; ')} |`);
        L.push('');
    }
    const mixed = report.tables.filter((t) => t.mixedFormat.length);
    if (mixed.length) {
        L.push('## Kolom waktu berformat campuran');
        L.push('');
        L.push('Nilai tanpa zona disimpan apa adanya (§7.2 audit). Nilai ISO-UTC di kolom berkonvensi WIB (`invoices.payment_date`, `technician_sessions.expires_at`) dikonversi ke WIB-naif (+7 jam), keputusan §12.4; jumlahnya ada di tabel normalisasi. `customer_usage.last_updated` konsisten UTC dan tidak dikonversi.');
        L.push('');
        for (const t of mixed) L.push(`- \`${t.target}\`: ${t.mixedFormat.join(', ')}`);
        L.push('');
    }

    L.push('## Verifikasi per tabel');
    L.push('');
    L.push('| # | Tabel sumber | Tabel PostgreSQL | Lingkup | Baris sumber | Baris PostgreSQL | Status |');
    L.push('|---:|---|---|---|---:|---:|---|');
    const rows = [
        ...report.tables.map((t) => ({
            source: t.source,
            target: t.target,
            scope: t.tenantScoped ? 'tenant' : 'global',
            src: fmtN(t.sourceRows),
            dst: t.targetRows === undefined ? '-' : fmtN(t.targetRows),
            status: t.status === 'OK' ? `OK${t.globalNote ? ` (${t.globalNote})` : ''}` : `**${t.status || 'BELUM'}** ${(t.mismatches || []).concat(t.problems.map((p) => `${p.column}: ${p.error}`)).slice(0, 3).join('; ')}`,
        })),
        ...report.skipped.map((s) => ({ source: s.source, target: '—', scope: '-', src: fmtN(s.rows), dst: '-', status: `dilewati: ${s.reason}` })),
    ].sort((a, b) => a.source.localeCompare(b.source));
    rows.forEach((r, i) => L.push(`| ${i + 1} | \`${r.source}\` | ${r.target === '—' ? '—' : `\`${r.target}\``} | ${r.scope} | ${r.src} | ${r.dst} | ${r.status} |`));
    L.push('');
    if (report.targetOnly.length) {
        L.push(`Tabel PostgreSQL tanpa sumber SQLite (tabel platform SaaS, tidak diimpor): ${report.targetOnly.map((t) => `\`${t}\``).join(', ')}.`);
        L.push('');
    }
    fs.mkdirSync(path.dirname(OPTS.report), { recursive: true });
    fs.writeFileSync(OPTS.report, `${L.join('\n')}\n`);
}

// ---------------------------------------------------------------------------
async function main() {
    const started = Date.now();
    const conn = process.env.DATABASE_URL;
    if (!conn) throw new Error('DATABASE_URL belum di-set (koneksi owner/superuser untuk impor)');

    const report = { tables: [], skipped: [], orphans: [], sequences: [], targetOnly: [], sources: [] };
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-sqlite-import-'));
    let sources = [];
    const pg = new Client({ connectionString: conn, application_name: 'mediatech-sqlite-import' });
    let inTx = false;

    try {
        console.log(`Snapshot sumber dari ${path.relative(ROOT, OPTS.dataDir) || '.'} …`);
        sources = await snapshotSources(tmpDir);
        report.sources = sources.map((s) => ({ file: s.file, sizeBytes: s.sizeBytes }));

        const tables = [];
        for (const s of sources) tables.push(...(await listSourceTables(s)));
        report.sourceTables = tables.length;

        await pg.connect();
        const role = (await pg.query('SELECT rolsuper FROM pg_roles WHERE rolname = current_user')).rows[0];
        if (!role || !role.rolsuper) {
            throw new Error('Impor butuh koneksi superuser (DATABASE_URL) untuk session_replication_role. Jangan memakai APP_DATABASE_URL.');
        }
        const catalog = await loadCatalog(pg);

        // Pemetaan & validasi struktur sebelum menulis apa pun.
        const plan = [];
        const structural = [];
        for (const t of tables) {
            if (SKIP_TABLES.has(t.full)) {
                const n = (await sAll(t.src.db, `SELECT count(*) AS n FROM ${q(t.name)}`))[0].n;
                if (n > 0) structural.push(`${t.full} berisi ${n} baris padahal dilewati (${SKIP_TABLES.get(t.full)})`);
                report.skipped.push({ source: t.full, rows: n, reason: SKIP_TABLES.get(t.full) });
                continue;
            }
            const target = catalog.get(t.full);
            if (!target) {
                structural.push(`${t.full}: tidak ada tabel tujuan di PostgreSQL (jalankan npm run db:migrate)`);
                continue;
            }
            const missing = t.cols.filter((c) => !target.cols.has(c));
            if (missing.length) structural.push(`${t.full}: kolom tidak ada di PostgreSQL: ${missing.join(', ')}`);
            const required = [...target.cols.values()].filter((c) => c.notnull && !c.default_expr && !c.generated && !c.identity && c.column !== 'tenant_id' && !t.cols.includes(c.column));
            if (required.length) structural.push(`${t.full}: kolom wajib tanpa default tidak ada di sumber: ${required.map((c) => c.column).join(', ')}`);
            plan.push({ t, target });
        }
        const imported = new Set(plan.map((p) => p.target.full));
        report.targetOnly = [...catalog.keys()].filter((k) => !imported.has(k)).sort();
        if (structural.length) throw Object.assign(new Error(`Struktur tidak cocok:\n  - ${structural.join('\n  - ')}`), { structural: true });

        await pg.query('BEGIN');
        inTx = true;
        await pg.query("SET LOCAL TIME ZONE 'UTC'");
        await pg.query('SET LOCAL statement_timeout = 0');
        await pg.query("SET LOCAL app.bypass_rls = 'on'");

        const tenant = await ensureTenant(pg, report);
        await pg.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', tenant.id]);
        await ensureDomain(pg, tenant, report);

        // Tenant harus kosong di semua tabel tujuan (atau --replace).
        const nonEmpty = [];
        for (const { target } of plan) {
            if (!target.cols.has('tenant_id')) continue;
            const r = await pg.query(`SELECT count(*)::int AS n FROM ${target.schema}.${q(target.name)} WHERE tenant_id = $1`, [tenant.id]);
            if (r.rows[0].n) nonEmpty.push({ table: target.full, rows: r.rows[0].n });
        }
        // Trigger & FK tidak dijalankan selama impor (data historis disalin persis); FK dicek ulang di handleOrphans.
        await pg.query('SET LOCAL session_replication_role = replica');
        if (nonEmpty.length) {
            if (!OPTS.replace) {
                throw new Error(`Tenant '${OPTS.slug}' sudah berisi data di ${nonEmpty.length} tabel (mis. ${nonEmpty.slice(0, 5).map((x) => `${x.table}: ${x.rows}`).join(', ')}). Gunakan --replace untuk mengganti data tenant ini saja.`);
            }
            for (const x of nonEmpty) {
                const [schema, table] = x.table.split('.');
                await pg.query(`DELETE FROM ${schema}.${q(table)} WHERE tenant_id = $1`, [tenant.id]);
            }
            report.replaced = nonEmpty;
            console.log(`--replace: ${nonEmpty.length} tabel milik tenant ${OPTS.slug} dikosongkan (${fmtN(nonEmpty.reduce((n, x) => n + x.rows, 0))} baris).`);
        }

        // Sequence id dipakai bersama semua tenant: id lama ISP tidak boleh sudah dipakai tenant lain.
        const collisions = [];
        for (const { t, target } of plan) {
            if (!target.cols.has('tenant_id') || !t.cols.includes('id') || kindOf(target.cols.get('id')) !== 'int') continue;
            const others = await pg.query(`SELECT 1 FROM ${target.schema}.${q(target.name)} WHERE tenant_id <> $1 LIMIT 1`, [tenant.id]);
            if (!others.rowCount) continue;
            const r = (await sAll(t.src.db, `SELECT min(id) AS lo, max(id) AS hi FROM ${q(t.name)} WHERE typeof(id) = 'integer'`))[0];
            if (r.lo === null) continue;
            const hit = await pg.query(`SELECT count(*)::int AS n FROM ${target.schema}.${q(target.name)} WHERE tenant_id <> $1 AND id BETWEEN $2 AND $3`, [tenant.id, r.lo, r.hi]);
            if (hit.rows[0].n) collisions.push(`${target.full}: ${hit.rows[0].n} id milik tenant lain di rentang ${r.lo}–${r.hi}`);
        }
        if (collisions.length) {
            throw new Error(`ID bentrok dengan tenant lain (impor ISP lama harus dijalankan di database baru, sebelum tenant lain mendaftar):\n  - ${collisions.slice(0, 20).join('\n  - ')}`);
        }

        let failed = 0;
        for (let i = 0; i < plan.length; i++) {
            const { t, target } = plan[i];
            const okTable = await importTable(pg, t, target, tenant.id, report);
            const e = report.tables[report.tables.length - 1];
            if (!okTable) failed++;
            if (!okTable || e.sourceRows >= 1000 || process.env.IMPORT_VERBOSE) {
                console.log(`[${String(i + 1).padStart(3)}/${plan.length}] ${t.full.padEnd(48)} ${fmtN(e.sourceRows).padStart(9)} baris${okTable ? '' : '  ✖ nilai tidak valid'}`);
            }
        }
        if (failed) {
            const lines = report.tables.filter((x) => x.problems.length).flatMap((x) => x.problems.map((p) => `${x.source}.${p.column} (id ${p.id ?? '?'}): ${p.error}`));
            throw Object.assign(new Error(`${failed} tabel berisi nilai yang tidak bisa dikonversi dengan aman:\n  - ${lines.slice(0, 30).join('\n  - ')}`), { valueProblems: true });
        }

        await handleOrphans(pg, imported, tenant.id, report);
        await pg.query('SET LOCAL session_replication_role = origin');
        for (const e of report.tables) await verifyTable(pg, e, tenant.id);
        await bumpSequences(pg, imported, report);

        const bad = report.tables.filter((e) => e.status !== 'OK');
        if (bad.length) throw new Error(`Verifikasi gagal di ${bad.length} tabel: ${bad.slice(0, 5).map((e) => `${e.source} (${e.mismatches.join('; ')})`).join(', ')}`);

        if (OPTS.dryRun) {
            await pg.query('ROLLBACK');
            inTx = false;
        } else {
            await pg.query('COMMIT');
            inTx = false;
            for (const { target } of plan) await pg.query(`ANALYZE ${target.schema}.${q(target.name)}`);
        }

        report.totalSource = report.tables.reduce((n, e) => n + e.sourceRows, 0);
        report.totalInserted = report.tables.reduce((n, e) => n + e.inserted, 0);
        report.finishedAt = new Date().toISOString();
        report.durationSec = Math.round((Date.now() - started) / 1000);
        writeReport(report);

        console.log('');
        console.log(`${OPTS.dryRun ? 'DRY RUN selesai (ROLLBACK)' : '✅ Impor selesai (COMMIT)'} — tenant ${report.tenant.slug} (${report.tenantAction})`);
        console.log(`Tabel: ${report.tables.length} diimpor + ${report.skipped.length} dilewati = ${report.sourceTables} tabel sumber; verifikasi ${report.tables.length}/${report.tables.length} OK`);
        console.log(`Baris: ${fmtN(report.totalSource)} sumber → ${fmtN(report.totalInserted)} masuk; FK yatim: ${report.orphans.reduce((n, o) => n + o.orphans, 0)}; sequence: ${report.sequences.length}`);
        console.log(`Laporan: ${path.relative(ROOT, OPTS.report)}`);
        if (!OPTS.dryRun) {
            console.log('');
            console.log('Langkah berikutnya:');
            console.log(`  npm run db:import-settings -- --tenant ${report.tenant.slug}`);
            console.log(`  npm run db:copy-uploads -- --tenant ${report.tenant.slug} --with-whatsapp-session`);
            console.log(`  set DEFAULT_TENANT_SLUG=${report.tenant.slug} di .env`);
        }
        return report;
    } catch (e) {
        if (inTx) {
            try {
                await pg.query('ROLLBACK');
            } catch (_) {}
        }
        throw e;
    } finally {
        try {
            await pg.end();
        } catch (_) {}
        for (const s of sources) await sClose(s.db);
        if (!OPTS.keepSnapshot) fs.rmSync(tmpDir, { recursive: true, force: true });
        else console.log(`Snapshot disimpan di ${tmpDir}`);
    }
}

// ---------------------------------------------------------------------------
// --verify-only: fidelitas baca aplikasi (SQLite vs pgPool)
const canonical = (v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
    : Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : JSON.stringify(v));

function toInstantSec(s) {
    const v = String(s).trim();
    if (!RE_TS.test(v)) return null;
    const hasZone = /[zZ]$|[+-]\d{2}(:?\d{2})?$/.test(v.slice(10));
    const d = new Date(hasZone ? v.replace(' ', 'T') : `${v.replace(' ', 'T')}${v.length === 10 ? 'T00:00:00' : ''}Z`);
    return Number.isNaN(d.getTime()) ? null : Math.floor(d.getTime() / 1000);
}

/** @returns 'ok' | 'normalized' | 'notation' | 'diff' */
function compareValue(src, app, kind) {
    if (src === null || src === undefined) return app === null || app === undefined ? 'ok' : 'diff';
    if (typeof src === 'string' && src.trim() === '' && kind !== 'text') return app === null ? 'normalized' : 'diff';
    if (app === null || app === undefined) return 'diff';
    switch (kind) {
        case 'int':
        case 'num':
            return Number(src) === Number(app) ? 'ok' : 'diff';
        case 'bool':
            return Boolean(Number(src) || /^(true|t|yes)$/i.test(String(src))) === Boolean(app) ? 'ok' : 'diff';
        case 'ts':
        case 'date': {
            if (String(src) === String(app)) return 'ok';
            const a = toInstantSec(src);
            const b = toInstantSec(app);
            if (a !== null && a === b) return 'notation';
            // Kolom DATE / fmt:date: aplikasi hanya menerima bagian tanggal.
            if (String(src).slice(0, 10) === String(app) && String(app).length === 10) return 'notation';
            return 'diff';
        }
        case 'json':
            try {
                return canonical(JSON.parse(String(src))) === canonical(typeof app === 'string' ? JSON.parse(app) : app) ? 'ok' : 'diff';
            } catch (_) {
                return 'diff';
            }
        case 'bytea':
            return Buffer.compare(Buffer.isBuffer(src) ? src : Buffer.from(String(src)), Buffer.isBuffer(app) ? app : Buffer.from(String(app))) === 0 ? 'ok' : 'diff';
        default: {
            const s = Buffer.isBuffer(src) ? src.toString('utf8') : String(src);
            return s.replace(/\u0000/g, '') === String(app) ? 'ok' : 'diff';
        }
    }
}

async function verifyFidelity() {
    process.env.DB_ENGINE = 'postgres';
    const report = OPTS.report.endsWith('pg-import-verification.md') ? path.resolve(ROOT, 'docs/saas/pg-import-fidelity.md') : OPTS.report;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-sqlite-verify-'));
    const appPool = require('../../services/pgPool');
    const { runWithTenant, runAsPlatform } = require('../../services/tenantContext');
    let sources = [];
    const owner = new Client({ connectionString: process.env.DATABASE_URL });
    try {
        sources = await snapshotSources(tmpDir);
        const tables = [];
        for (const s of sources) tables.push(...(await listSourceTables(s)));
        await owner.connect();
        const catalog = await loadCatalog(owner);
        const tenant = (await runAsPlatform(() => appPool.query('SELECT id, slug FROM public.tenants WHERE slug = $1', [OPTS.slug]))).rows[0];
        if (!tenant) throw new Error(`Tenant '${OPTS.slug}' belum ada — jalankan impor dulu`);

        const results = [];
        let totalRows = 0;
        let totalValues = 0;
        for (const t of tables) {
            const target = catalog.get(t.full);
            if (SKIP_TABLES.has(t.full) || !target) continue;
            const kinds = Object.fromEntries(t.cols.map((c) => [c, kindOf(target.cols.get(c))]));
            const pkCols = (await sAll(t.src.db, `PRAGMA table_info(${q(t.name)})`)).filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
            const keyCols = t.cols.includes('id') ? ['id'] : pkCols;
            const entry = { table: t.full, compared: 0, notation: {}, normalized: {}, converted: {}, diff: {}, missing: 0, note: null };
            if (!keyCols.length) {
                entry.note = 'tanpa PK: hanya jumlah baris (lihat laporan impor)';
                results.push(entry);
                continue;
            }
            const order = t.withoutRowid ? keyCols.map(q).join(', ') : 'rowid';
            let srcRows = await sAll(t.src.db, `SELECT * FROM ${q(t.name)} ORDER BY ${order} LIMIT ${OPTS.sample}`);
            const tail = await sAll(t.src.db, `SELECT * FROM ${q(t.name)} ORDER BY ${order.split(', ').map((c) => `${c} DESC`).join(', ')} LIMIT ${OPTS.sample}`);
            const keyOf = (r) => keyCols.map((c) => String(r[c])).join('\u0001');
            const seen = new Set(srcRows.map(keyOf));
            srcRows = srcRows.concat(tail.filter((r) => !seen.has(keyOf(r))));
            if (!srcRows.length) {
                results.push(entry);
                continue;
            }
            // Jalur aplikasi: dbAll (translator SQLite→PG) di dalam konteks tenant, dengan role aplikasi + RLS.
            const tableRef = t.schema === 'public' ? q(t.name) : `${t.schema}.${q(t.name)}`;
            const appRows = [];
            for (let i = 0; i < srcRows.length; i += 200) {
                const part = srcRows.slice(i, i + 200);
                const cond = part.map(() => `(${keyCols.map((c) => `${q(c)} = ?`).join(' AND ')})`).join(' OR ');
                const params = part.flatMap((r) => keyCols.map((c) => r[c]));
                const global = !target.cols.has('tenant_id');
                const run = () => appPool.dbAll(`SELECT * FROM ${tableRef} WHERE ${cond}`, params);
                appRows.push(...(await (global ? runAsPlatform(run) : runWithTenant(tenant, run))));
            }
            const byKey = new Map(appRows.map((r) => [keyOf(r), r]));
            for (const s of srcRows) {
                const a = byKey.get(keyOf(s));
                if (!a) {
                    entry.missing++;
                    continue;
                }
                entry.compared++;
                for (const c of t.cols) {
                    let res;
                    const z = TZ_TO_WIB_COLUMNS.has(`${t.full}.${c}`) ? zonedToWib(s[c]) : { v: s[c], converted: false };
                    if (z.converted) {
                        const r2 = compareValue(z.v, a[c], kinds[c]);
                        res = r2 === 'ok' || r2 === 'notation' ? 'converted' : 'diff';
                    } else res = compareValue(s[c], a[c], kinds[c]);
                    totalValues++;
                    if (res === 'ok') continue;
                    const bucket = entry[res];
                    if (!bucket[c]) bucket[c] = { n: 0, ids: [] };
                    bucket[c].n++;
                    if (bucket[c].ids.length < 3) bucket[c].ids.push(keyOf(s).replace(/\u0001/g, '/'));
                }
            }
            totalRows += entry.compared;
            results.push(entry);
        }

        const diffTables = results.filter((r) => Object.keys(r.diff).length || r.missing);
        const L = [];
        L.push('# Fidelitas Baca Aplikasi: SQLite vs PostgreSQL');
        L.push('');
        L.push(`Dibuat oleh \`scripts/pg/migrate-sqlite-to-pg.js --verify-only\` pada ${new Date().toISOString()} untuk tenant \`${tenant.slug}\`.`);
        L.push(`Sampel: ${OPTS.sample} baris pertama + ${OPTS.sample} baris terakhir per tabel, dibaca lewat \`services/pgPool.dbAll\` (role aplikasi, RLS, translator, format timestamp), dibandingkan per kolom dengan SQLite.`);
        L.push('');
        L.push('| Item | Hasil |');
        L.push('|---|---|');
        L.push(`| Tabel diperiksa | ${results.length} |`);
        L.push(`| Baris / nilai dibandingkan | ${fmtN(totalRows)} / ${fmtN(totalValues)} |`);
        L.push(`| Baris tidak terbaca aplikasi | ${results.reduce((n, r) => n + r.missing, 0)} |`);
        L.push(`| Tabel dengan nilai BERBEDA | **${diffTables.length}** |`);
        L.push('');
        L.push('Kategori: **normalized** = \'\' menjadi NULL di kolom angka/tanggal (disengaja). **notation** = waktu yang sama, notasi berbeda (pecahan detik dibuang, ISO↔spasi, kolom DATE). **converted** = ISO-UTC yang sengaja dikonversi ke WIB-naif dan cocok dengan nilai harapan. **diff** = nilai berbeda (harus 0).');
        L.push('');
        const section = (title, key) => {
            const rows = results.filter((r) => Object.keys(r[key]).length);
            if (!rows.length) return;
            L.push(`## ${title}`);
            L.push('');
            L.push('| Tabel | Kolom × jumlah (contoh kunci) |');
            L.push('|---|---|');
            for (const r of rows) L.push(`| \`${r.table}\` | ${Object.entries(r[key]).map(([c, v]) => `${c} ×${v.n} (${v.ids.join(', ')})`).join('; ')} |`);
            L.push('');
        };
        section('Nilai berbeda (diff)', 'diff');
        section('ISO-UTC dikonversi ke WIB-naif sesuai keputusan §12.4 (converted)', 'converted');
        section('Notasi waktu berbeda, waktu sama (notation)', 'notation');
        section("'' → NULL (normalized)", 'normalized');
        const missing = results.filter((r) => r.missing);
        if (missing.length) {
            L.push('## Baris tidak terbaca aplikasi');
            L.push('');
            for (const r of missing) L.push(`- \`${r.table}\`: ${r.missing}`);
            L.push('');
        }
        const notes = results.filter((r) => r.note);
        if (notes.length) L.push(`Catatan: ${notes.map((r) => `\`${r.table}\` (${r.note})`).join(', ')}.\n`);
        fs.mkdirSync(path.dirname(report), { recursive: true });
        fs.writeFileSync(report, `${L.join('\n')}\n`);

        console.log(`Fidelitas: ${results.length} tabel, ${fmtN(totalRows)} baris, ${fmtN(totalValues)} nilai; tabel dengan nilai berbeda: ${diffTables.length}`);
        for (const r of diffTables.slice(0, 15)) console.log(`  ✖ ${r.table}: ${Object.entries(r.diff).map(([c, v]) => `${c}×${v.n}`).join(', ')}${r.missing ? ` hilang ${r.missing}` : ''}`);
        console.log(`Laporan: ${path.relative(ROOT, report)}`);
        return { results, diffTables };
    } finally {
        try {
            await owner.end();
        } catch (_) {}
        await appPool.close().catch(() => {});
        for (const s of sources) await sClose(s.db);
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

if (require.main === module) {
    if (OPTS.verifyOnly) {
        verifyFidelity()
            .then((r) => process.exit(r.diffTables.length ? 2 : 0))
            .catch((e) => {
                console.error(`❌ Verifikasi gagal: ${e.message}`);
                process.exit(1);
            });
    } else {
        main().catch((e) => {
            console.error(`❌ Impor dibatalkan, tidak ada data yang tersimpan.\n${e.message}`);
            process.exit(1);
        });
    }
}

module.exports = { normalize, kindOf, compareValue, zonedToWib, TZ_TO_WIB_COLUMNS, OPTS, main, verifyFidelity };
