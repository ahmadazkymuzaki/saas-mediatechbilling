#!/usr/bin/env node
'use strict';

/**
 * Proses anak wizard "Migrasi dari SQLite (billing.db)" — dijalankan lewat child_process.fork oleh
 * services/saasSqliteImporterService.js. Driver `sqlite3` SENGAJA hanya dimuat di proses ini (dan CLI
 * scripts/pg/migrate-sqlite-to-pg.js): proses utama SaaS tidak pernah memuatnya (tests/saas/no-sqlite-in-saas.test.js),
 * dan membaca file ratusan MB tidak membekukan server untuk workspace lain.
 *
 * Pesan masuk (IPC, sekali): { action: 'analyze' | 'execute', tenantId, dbFile, mode, preserveTables }
 * Pesan keluar: { type: 'progress', ... } berkali-kali, lalu tepat satu { type: 'result', data } atau { type: 'error', message }.
 *
 * Prinsip:
 *  - File SQLite dibuka OPEN_READONLY. Header WAL salinan sementara diubah ke mode rollback agar bisa dibuka tanpa -shm.
 *  - Koneksi PostgreSQL memakai APP_DATABASE_URL (role aplikasi, RLS aktif) dengan app.current_tenant_id = tenant tujuan.
 *    Role SUPERUSER/BYPASSRLS ditolak: RLS harus menjadi pagar terakhir bila ada bug pemetaan.
 *  - id SQLite TIDAK PERNAH disalin. Setiap tabel ber-id serial mendapat id baru dari sequence-nya (nextval) SEBELUM
 *    INSERT, sehingga kamus idMap[tabel] lengkap dan referensi (FK maupun kolom *_id implisit di relationRegistry)
 *    selalu menunjuk id baru milik tenant ini. Referensi yang tidak ditemukan → NULL (bila boleh) atau baris dilewati.
 *  - execute: SATU transaksi (BEGIN … COMMIT). Gagal di mana pun → ROLLBACK; workspace utuh seperti semula.
 */

const fs = require('fs');
const sqlite3 = require('sqlite3');
const { Client } = require('pg');
const { normalize, kindOf, zonedToWib, TZ_TO_WIB_COLUMNS } = require('../pg/migrate-sqlite-to-pg');
const registry = require('../../services/saas/sqliteImport/relationRegistry');
const manifest = require('../../migrations/postgres/schema-manifest.json');

const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'latin1');
const READ_CHUNK = 2000;
const MAX_PARAMS = 60000;
const SAMPLE_LIMIT = 5;

const q = (id) => `"${String(id).replace(/"/g, '""')}"`;

// ---------------------------------------------------------------------------
// IPC
function send(msg) {
    if (process.send) process.send(msg);
}
let lastProgressAt = 0;
function progress(p, force = false) {
    const now = Date.now();
    if (!force && now - lastProgressAt < 250) return;
    lastProgressAt = now;
    send({ type: 'progress', ...p });
}

// ---------------------------------------------------------------------------
// SQLite (read-only)
function prepareFile(file) {
    const fd = fs.openSync(file, 'r+');
    try {
        const head = Buffer.alloc(100);
        fs.readSync(fd, head, 0, 100, 0);
        if (!head.subarray(0, 16).equals(SQLITE_MAGIC)) throw new Error('File bukan database SQLite (header tidak cocok).');
        // Byte 18/19 = 2 → mode WAL; file unggahan tunggal tidak punya -wal/-shm. Salinan sementara ini milik job,
        // jadi aman diubah ke mode rollback (1) agar bisa dibuka read-only.
        if (head[18] === 2 || head[19] === 2) fs.writeSync(fd, Buffer.from([1, 1]), 0, 2, 18);
    } finally {
        fs.closeSync(fd);
    }
}
function openSqlite(file) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(file, sqlite3.OPEN_READONLY, (err) => (err ? reject(err) : resolve(db)));
    });
}
const sAll = (db, sql, params = []) => new Promise((res, rej) => db.all(sql, params, (e, r) => (e ? rej(e) : res(r))));
const sClose = (db) => new Promise((res) => db.close(() => res()));

async function listSourceTables(db) {
    const rows = await sAll(db, "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
    const virtual = rows.filter((r) => /CREATE\s+VIRTUAL\s+TABLE/i.test(r.sql || '')).map((r) => r.name);
    const out = new Map();
    for (const r of rows) {
        if (virtual.some((v) => r.name.startsWith(`${v}_`))) continue;
        const info = await sAll(db, `PRAGMA table_info(${q(r.name)})`);
        const count = await sAll(db, `SELECT count(*) AS n FROM ${q(r.name)}`);
        out.set(r.name, {
            name: r.name,
            cols: info.map((c) => c.name),
            virtual: virtual.includes(r.name),
            withoutRowid: /WITHOUT\s+ROWID/i.test(r.sql || ''),
            rows: Number(count[0].n) || 0,
        });
    }
    return out;
}

/** Baca tabel per potongan (rowid naik); WITHOUT ROWID dibaca sekaligus. */
async function* readRows(db, src, cols) {
    const sel = cols.map(q).join(', ');
    if (src.withoutRowid || src.virtual) {
        const rows = await sAll(db, `SELECT ${sel} FROM ${q(src.name)}`);
        if (rows.length) yield rows;
        return;
    }
    let last = null;
    for (;;) {
        const rows = await sAll(
            db,
            `SELECT rowid AS "__rid", ${sel} FROM ${q(src.name)} ${last === null ? '' : 'WHERE rowid > ?'} ORDER BY rowid LIMIT ${READ_CHUNK}`,
            last === null ? [] : [last]
        );
        if (!rows.length) return;
        last = rows[rows.length - 1].__rid;
        yield rows;
        if (rows.length < READ_CHUNK) return;
    }
}

// ---------------------------------------------------------------------------
// Katalog PostgreSQL (schema public)
async function loadCatalog(pg) {
    const cols = await pg.query(
        `SELECT c.relname AS table, a.attname AS column, a.attnotnull AS notnull, t.typname AS udt,
                a.attgenerated <> '' AS generated, a.attidentity AS identity, pg_get_expr(d.adbin, d.adrelid) AS default_expr
           FROM pg_attribute a
           JOIN pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p')
           JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
           JOIN pg_type t ON t.oid = a.atttypid
           LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
          WHERE a.attnum > 0 AND NOT a.attisdropped
          ORDER BY c.relname, a.attnum`
    );
    const tables = new Map();
    for (const r of cols.rows) {
        if (!tables.has(r.table)) tables.set(r.table, { name: r.table, cols: new Map(), serial: false, fks: new Map(), uniques: [] });
        tables.get(r.table).cols.set(r.column, r);
        if (r.column === 'id' && /^nextval\(/.test(r.default_expr || '')) tables.get(r.table).serial = true;
    }
    const fks = await pg.query(
        `SELECT src.relname AS src, a.attname AS col, dst.relname AS dst, da.attname AS dcol
           FROM pg_constraint k
           JOIN pg_class src ON src.oid = k.conrelid
           JOIN pg_namespace n ON n.oid = src.relnamespace AND n.nspname = 'public'
           JOIN pg_class dst ON dst.oid = k.confrelid
           JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
           JOIN pg_attribute da ON da.attrelid = k.confrelid AND da.attnum = k.confkey[1]
          WHERE k.contype = 'f' AND array_length(k.conkey, 1) = 1 AND dst.relname <> 'tenants'`
    );
    for (const r of fks.rows) if (tables.has(r.src) && r.dcol === 'id') tables.get(r.src).fks.set(r.col, r.dst);
    // Tabel singleton per tenant (CHECK id = 1, migrasi 012): id dipertahankan apa adanya, tidak dialokasikan ulang.
    const singles = await pg.query(
        `SELECT c.relname AS table FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
          WHERE k.contype = 'c' AND pg_get_constraintdef(k.oid) ~ '\\(id = 1\\)'`
    );
    for (const r of singles.rows) if (tables.has(r.table)) tables.get(r.table).singleton = true;
    const uq = await pg.query(
        `SELECT c.relname AS table, array_agg(a.attname::text ORDER BY k.ord) AS cols
           FROM pg_index i
           JOIN pg_class c ON c.oid = i.indrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
           CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
           JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
          WHERE i.indisunique AND NOT i.indisprimary AND i.indpred IS NULL AND i.indexprs IS NULL
          GROUP BY i.indexrelid, c.relname`
    );
    for (const r of uq.rows) {
        if (!tables.has(r.table)) continue;
        const key = r.cols.filter((c) => c !== 'tenant_id');
        if (key.length && !key.includes('id')) tables.get(r.table).uniques.push(key);
    }
    return tables;
}

// ---------------------------------------------------------------------------
// Rencana impor
const BUSINESS_TABLES = new Set(
    manifest.tables.filter((t) => t.tenant && t.table.startsWith('public.')).map((t) => t.table.slice('public.'.length))
);
const GLOBAL_TABLES = new Set(
    manifest.tables.filter((t) => !t.tenant && t.table.startsWith('public.')).map((t) => t.table.slice('public.'.length))
);

function buildPlan(sources, catalog) {
    const plan = { tables: [], unknown: [], skipped: [], blocking: [] };
    for (const src of sources.values()) {
        if (GLOBAL_TABLES.has(src.name)) {
            plan.skipped.push({ name: src.name, rows: src.rows, reason: 'tabel global platform, bukan data workspace' });
            continue;
        }
        if (!BUSINESS_TABLES.has(src.name) || !catalog.has(src.name)) {
            plan.unknown.push({ name: src.name, rows: src.rows });
            continue;
        }
        if (registry.SKIP_TABLES[src.name]) {
            plan.skipped.push({ name: src.name, rows: src.rows, reason: registry.SKIP_TABLES[src.name] });
            continue;
        }
        const target = catalog.get(src.name);
        const shared = src.cols.filter((c) => target.cols.has(c) && c !== 'tenant_id' && !target.cols.get(c).generated);
        const dropped = src.cols.filter((c) => !target.cols.has(c));
        const hasId = target.serial && !target.singleton && shared.includes('id');
        const cols = shared
            .filter((c) => !(hasId && c === 'id'))
            .map((name) => {
                const col = target.cols.get(name);
                const kind = kindOf(col);
                let ref = null;
                const fkDst = target.fks.get(name);
                if (fkDst) ref = { table: fkDst, declared: true };
                else {
                    const pol = registry.policyFor(src.name, name);
                    if (typeof pol === 'string' && pol !== registry.KEEP && pol !== registry.CLEAR) ref = { table: pol };
                    else if (pol === registry.CLEAR) ref = { clear: true };
                    else if (pol && typeof pol === 'object') ref = { poly: pol };
                    else if (pol === undefined && /_id$/.test(name) && (kind === 'int' || kind === 'text')) ref = { unclassified: true };
                }
                return {
                    name,
                    col,
                    kind,
                    ref,
                    notnull: col.notnull,
                    hasDefault: col.default_expr !== null && col.default_expr !== undefined,
                    toWib: TZ_TO_WIB_COLUMNS.has(`public.${src.name}.${name}`),
                };
            });
        plan.tables.push({
            name: src.name,
            src,
            target,
            hasId,
            cols,
            readCols: (hasId ? ['id'] : []).concat(cols.map((c) => c.name)),
            dropped,
            tier: registry.tierOf(src.name),
            uniques: target.uniques.filter((k) => k.every((c) => cols.some((x) => x.name === c))),
        });
    }
    // Urutan topologis berdasarkan FK terdeklarasi (yang wajib dipenuhi saat INSERT). Referensi implisit tidak
    // memengaruhi urutan karena seluruh id baru sudah dialokasikan sebelum INSERT pertama.
    const byName = new Map(plan.tables.map((t) => [t.name, t]));
    const deps = new Map(plan.tables.map((t) => [t.name, new Set()]));
    for (const t of plan.tables) {
        for (const c of t.cols) if (c.ref && c.ref.declared && c.ref.table !== t.name && byName.has(c.ref.table)) deps.get(t.name).add(c.ref.table);
    }
    const ordered = [];
    const ready = plan.tables.filter((t) => deps.get(t.name).size === 0).sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
    const done = new Set();
    while (ready.length) {
        const t = ready.shift();
        ordered.push(t);
        done.add(t.name);
        for (const other of plan.tables) {
            if (done.has(other.name) || ready.includes(other)) continue;
            if ([...deps.get(other.name)].every((d) => done.has(d))) ready.push(other);
        }
        ready.sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
    }
    if (ordered.length !== plan.tables.length) {
        const rest = plan.tables.filter((t) => !done.has(t.name)).map((t) => t.name);
        plan.blocking.push({ code: 'fk_cycle', message: `Siklus foreign key tidak bisa diurutkan: ${rest.join(', ')}` });
        plan.tables = ordered.concat(plan.tables.filter((t) => !done.has(t.name)));
    } else plan.tables = ordered;
    return plan;
}

// ---------------------------------------------------------------------------
// Pemetaan nilai satu baris
function makeIssues() {
    return {
        orphanNull: new Map(), // "tabel.kolom" → jumlah referensi yatim dikosongkan
        orphanSkip: new Map(), // "tabel.kolom" → jumlah baris dilewati karena referensi wajib yatim
        invalidNull: new Map(), // "tabel.kolom|alasan" → jumlah nilai tidak valid dikosongkan
        requiredSkip: new Map(), // "tabel.kolom|alasan" → baris dilewati (kolom wajib kosong/tidak valid)
        cleared: new Map(), // "tabel.kolom" → nilai referensi tak pasti dikosongkan (log/audit)
        unknownPoly: new Map(), // "tabel.kolom|tipe" → referensi polimorfik bertipe tak dikenal dikosongkan
        unclassified: new Map(), // "tabel.kolom" → kolom *_id belum terklasifikasi yang berisi data (BLOKIR)
        typeFixes: new Map(), // "tabel.kolom|catatan" → normalisasi tipe ('' → NULL, teks → angka, ...)
        duplicates: new Map(), // tabel → baris digabung ke baris lain dengan kunci unik sama
        samples: new Map(), // kunci masalah → id sumber contoh (maks 5)
    };
}
const bump = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);
function sample(issues, key, rowId) {
    if (rowId === undefined || rowId === null) return;
    const list = issues.samples.get(key) || [];
    if (list.length < SAMPLE_LIMIT) list.push(rowId);
    issues.samples.set(key, list);
}

function parseRefId(v) {
    if (typeof v === 'number') return Number.isInteger(v) ? v : null;
    const s = String(v).trim();
    return /^-?\d+$/.test(s) ? Number(s) : null;
}

/**
 * Hasil: { values: [...] } (nilai siap kirim; undefined = DEFAULT) atau { skip: alasan }.
 * idMap: Map<tabel, Map<idLama, idBaru>>.
 */
function mapRow(t, row, idMap, issues) {
    const values = new Array(t.cols.length);
    const rowId = t.hasId ? row.id : row.__rid;
    for (let i = 0; i < t.cols.length; i += 1) {
        const c = t.cols[i];
        let raw = row[c.name];
        if (c.toWib) raw = zonedToWib(raw).v;
        let v;
        if (c.ref && raw !== null && raw !== undefined && !(typeof raw === 'string' && raw.trim() === '')) {
            const key = `${t.name}.${c.name}`;
            let refTable = null;
            if (c.ref.clear) {
                bump(issues.cleared, key);
                v = null;
            } else if (c.ref.unclassified) {
                bump(issues.unclassified, key);
                sample(issues, `unclassified:${key}`, rowId);
                v = null;
            } else {
                if (c.ref.poly) {
                    refTable = registry.resolvePoly(c.ref.poly, row[c.ref.poly.poly], row);
                    if (!refTable) {
                        // Tipe tidak dikenal (mis. POINT/OTHER): nilai angka bukan id baris yang bisa dipetakan → NULL.
                        bump(issues.unknownPoly, `${key}|${String(row[c.ref.poly.poly] || '').slice(0, 30)}`);
                        v = null;
                    }
                } else refTable = c.ref.table;
                if (refTable) {
                    const oldId = parseRefId(raw);
                    if (oldId === null) v = c.kind === 'text' ? String(raw) : null; // teks non-angka (mis. username) → apa adanya
                    else if (oldId <= 0) v = c.kind === 'text' ? String(oldId) : oldId; // 0/-1 = "tidak ada" konvensi lama, tak bentrok
                    else {
                        const m = idMap.get(refTable);
                        const nid = m ? m.get(oldId) : undefined;
                        if (nid !== undefined) v = c.kind === 'text' ? String(nid) : nid;
                        else if (c.notnull) {
                            bump(issues.orphanSkip, key);
                            sample(issues, `orphanSkip:${key}`, rowId);
                            return { skip: 'orphan' };
                        } else {
                            bump(issues.orphanNull, key);
                            sample(issues, `orphanNull:${key}`, rowId);
                            v = null;
                        }
                    }
                }
            }
        } else {
            const r = normalize(raw, c.col, c.kind);
            if (r.err) {
                const key = `${t.name}.${c.name}|${r.err}`;
                if (c.notnull && !c.hasDefault) {
                    bump(issues.requiredSkip, key);
                    sample(issues, `requiredSkip:${key}`, rowId);
                    return { skip: 'invalid' };
                }
                bump(issues.invalidNull, key);
                sample(issues, `invalidNull:${key}`, rowId);
                v = null;
            } else {
                if (r.note) bump(issues.typeFixes, `${t.name}.${c.name}|${r.note}`);
                v = r.v;
            }
        }
        if ((v === null || v === undefined) && c.notnull) {
            if (c.hasDefault) v = undefined; // → DEFAULT
            else if (c.kind === 'int' || c.kind === 'num') {
                // Kolom angka WAJIB tanpa default (mis. packages.price, odps.latitude): SQLite lama menerima ''/NULL.
                // Mengisi 0 lebih aman daripada membuang baris induk beserta seluruh relasinya; dilaporkan di pratinjau.
                bump(issues.typeFixes, `${t.name}.${c.name}|kosong → 0 (kolom wajib)`);
                v = 0;
            } else {
                const key = `${t.name}.${c.name}|kolom wajib kosong`;
                bump(issues.requiredSkip, key);
                sample(issues, `requiredSkip:${key}`, rowId);
                return { skip: 'required' };
            }
        }
        values[i] = v;
    }
    return { values };
}

const keyOf = (t, values, key) => {
    const parts = [];
    for (const k of key) {
        const idx = t.cols.findIndex((c) => c.name === k);
        const v = values[idx];
        if (v === null || v === undefined) return null; // NULL tidak pernah bentrok di indeks unik
        parts.push(Buffer.isBuffer(v) ? v.toString('hex') : String(v));
    }
    return JSON.stringify(parts);
};

// ---------------------------------------------------------------------------
async function connectPg(tenantId) {
    const url = process.env.APP_DATABASE_URL;
    if (!url) throw new Error('APP_DATABASE_URL belum diatur: impor workspace wajib memakai role aplikasi (RLS aktif).');
    const pg = new Client({ connectionString: url, application_name: 'mediatech-sqlite-import' });
    await pg.connect();
    const role = await pg.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    if (role.rows[0] && (role.rows[0].rolsuper || role.rows[0].rolbypassrls)) {
        await pg.end();
        throw new Error('Role APP_DATABASE_URL memiliki SUPERUSER/BYPASSRLS — impor dibatalkan agar RLS tetap menjadi pagar isolasi.');
    }
    await pg.query("SELECT set_config('app.current_tenant_id', $1, false), set_config('app.bypass_rls', 'off', false)", [tenantId]);
    await pg.query("SET TIME ZONE 'UTC'");
    await pg.query('SET statement_timeout = 0');
    return pg;
}

const QUOTA_SQL = {
    customers: "SELECT count(*)::int AS n FROM customers WHERE COALESCE(status, '') NOT IN ('terminated', 'deleted', 'cancelled')",
    routers: 'SELECT count(*)::int AS n FROM routers',
    olts: 'SELECT ((SELECT count(*) FROM olts) + (SELECT count(*) FROM olt_devices))::int AS n',
    aps: 'SELECT count(*)::int AS n FROM access_points',
    admins: 'SELECT count(*)::int AS n FROM admins',
};

async function sourceQuotaCounts(db, sources) {
    const has = (t) => sources.has(t);
    const n = async (sql) => Number((await sAll(db, sql))[0].n) || 0;
    const custStatus = has('customers') && sources.get('customers').cols.includes('status');
    return {
        customers: has('customers')
            ? await n(`SELECT count(*) AS n FROM customers${custStatus ? " WHERE COALESCE(status, '') NOT IN ('terminated', 'deleted', 'cancelled')" : ''}`)
            : 0,
        routers: has('routers') ? sources.get('routers').rows : 0,
        olts: (has('olts') ? sources.get('olts').rows : 0) + (has('olt_devices') ? sources.get('olt_devices').rows : 0),
        aps: has('access_points') ? sources.get('access_points').rows : 0,
        admins: has('admins') ? sources.get('admins').rows : 0,
    };
}

/**
 * Inti: analyze (tanpa menulis) dan execute (satu transaksi). Keduanya menjalankan pemetaan yang sama sehingga
 * angka pratinjau = angka eksekusi (kecuali data workspace berubah di antaranya).
 */
async function run(params) {
    const { action, tenantId, dbFile } = params;
    const mode = params.mode === 'clean_replace' ? 'clean_replace' : 'merge';
    const write = action === 'execute';
    const startedAt = Date.now();

    prepareFile(dbFile);
    const db = await openSqlite(dbFile);
    let pg = null;
    try {
        progress({ phase: 'integrity', message: 'Memeriksa integritas file SQLite' }, true);
        const check = await sAll(db, 'PRAGMA quick_check');
        const integrityOk = check.length === 1 && check[0].quick_check === 'ok';
        if (!integrityOk) throw new Error(`File SQLite rusak (PRAGMA quick_check: ${check.slice(0, 2).map((r) => r.quick_check).join('; ')}).`);

        const sources = await listSourceTables(db);
        pg = await connectPg(tenantId);
        const catalog = await loadCatalog(pg);
        const plan = buildPlan(sources, catalog);

        const existing = {};
        for (const [k, sql] of Object.entries(QUOTA_SQL)) existing[k] = Number((await pg.query(sql)).rows[0].n) || 0;
        existing.invoices = Number((await pg.query('SELECT count(*)::int AS n FROM invoices')).rows[0].n) || 0;

        if (write) {
            await pg.query('BEGIN');
            // Satu impor per tenant pada satu waktu (kunci dilepas otomatis di akhir transaksi).
            await pg.query("SELECT pg_advisory_xact_lock(hashtext('sqlite-import:' || $1))", [tenantId]);
            if (mode === 'clean_replace') await cleanTenant(pg, catalog);
        }

        const idMap = new Map();
        const issues = makeIssues();
        const totalRows = plan.tables.reduce((s, t) => s + t.src.rows, 0);

        // ---- Pass A: id baru untuk setiap baris ber-id serial (analyze: id sementara negatif, tidak menyentuh sequence)
        progress({ phase: 'allocate', message: 'Menyiapkan pemetaan id', totalRows }, true);
        let fakeId = -1;
        for (const t of plan.tables) {
            if (!t.hasId) continue;
            const m = new Map();
            idMap.set(t.name, m);
            const ids = [];
            for await (const chunk of readRows(db, t.src, ['id'])) {
                for (const r of chunk) {
                    const id = parseRefId(r.id);
                    if (id !== null) ids.push(id);
                }
            }
            if (!write) {
                for (const id of ids) m.set(id, fakeId--);
                continue;
            }
            const seq = `public.${t.name}_id_seq`;
            const seqName = (await pg.query("SELECT pg_get_serial_sequence($1, 'id') AS s", [`public.${t.name}`])).rows[0].s || seq;
            for (let i = 0; i < ids.length; i += 10000) {
                const part = ids.slice(i, i + 10000);
                const r = await pg.query('SELECT nextval($1::regclass) AS id FROM generate_series(1, $2)', [seqName, part.length]);
                part.forEach((oldId, j) => m.set(oldId, Number(r.rows[j].id)));
            }
        }

        // ---- Pass B: pemetaan + INSERT per tabel (urutan topologis)
        const tableResults = [];
        let doneRows = 0;
        const odpUsedPorts = new Map(); // id baru ODP → used_ports sumber (dipulihkan setelah trigger cable_routes)
        for (const t of plan.tables) {
            const res = { name: t.name, tier: t.tier, source: t.src.rows, inserted: 0, merged: 0, skipped: 0, conflicts: 0, dropped: t.dropped };
            tableResults.push(res);
            progress({ phase: 'import', table: t.name, tier: t.tier, doneRows, totalRows }, true);

            // Indeks kunci unik: baris workspace yang sudah ada (merge) + baris sebelumnya di file yang sama.
            const keyIndex = t.uniques.map(() => new Map());
            if (t.uniques.length && (mode === 'merge' || t.name === 'admins' || !write)) {
                const names = [...new Set(t.uniques.flat())];
                const ex = await pg.query(`SELECT ${t.hasId ? 'id, ' : ''}${names.map(q).join(', ')} FROM ${q(t.name)}`);
                for (const r of ex.rows) {
                    const vals = t.cols.map((c) => (names.includes(c.name) ? r[c.name] : null));
                    t.uniques.forEach((key, ki) => {
                        const k = keyOf(t, vals.map((v) => (v instanceof Date ? v.toISOString() : v)), key);
                        if (k !== null) keyIndex[ki].set(k, t.hasId ? Number(r.id) : true);
                    });
                }
            }
            // Pada analyze + clean_replace, baris lama selain admins akan dihapus → tidak dihitung sebagai bentrok.
            const matchExisting = mode === 'merge' || t.name === 'admins';
            if (!matchExisting && !write) keyIndex.forEach((m) => m.clear());

            const insertCols = t.cols.map((c) => c.name);
            const colSql = (t.hasId ? ['id'] : []).concat(insertCols).concat(['tenant_id']).map(q).join(', ');
            const perRow = insertCols.length + (t.hasId ? 2 : 1);
            const batchRows = Math.max(1, Math.min(1000, Math.floor(MAX_PARAMS / perRow)));
            let batch = [];
            const idM = idMap.get(t.name);
            const usedPortsIdx = t.name === 'odps' ? t.cols.findIndex((c) => c.name === 'used_ports') : -1;

            const flush = async () => {
                if (!batch.length) return;
                const params2 = [];
                const tuples = batch.map((b) => {
                    const parts = [];
                    if (t.hasId) {
                        params2.push(b.newId);
                        parts.push(`$${params2.length}`);
                    }
                    for (const v of b.values) {
                        if (v === undefined) parts.push('DEFAULT');
                        else {
                            params2.push(v);
                            parts.push(`$${params2.length}`);
                        }
                    }
                    params2.push(tenantId);
                    parts.push(`$${params2.length}`);
                    return `(${parts.join(', ')})`;
                });
                const sql = `INSERT INTO public.${q(t.name)} (${colSql}) VALUES ${tuples.join(', ')} ON CONFLICT DO NOTHING${t.hasId ? ' RETURNING id' : ''}`;
                const r = await pg.query(sql, params2);
                if (t.hasId) {
                    const got = new Set(r.rows.map((x) => Number(x.id)));
                    for (const b of batch) {
                        if (got.has(b.newId)) res.inserted += 1;
                        else {
                            // Bentrok indeks unik parsial/ekspresi: baris tidak masuk → referensi anak menjadi yatim.
                            res.conflicts += 1;
                            idM.delete(b.oldId);
                        }
                    }
                } else {
                    res.inserted += r.rowCount;
                    res.conflicts += batch.length - r.rowCount;
                }
                batch = [];
            };

            for await (const chunk of readRows(db, t.src, t.readCols)) {
                for (const row of chunk) {
                    const oldId = t.hasId ? parseRefId(row.id) : null;
                    const mapped = mapRow(t, row, idMap, issues);
                    if (mapped.skip) {
                        res.skipped += 1;
                        if (idM && oldId !== null) idM.delete(oldId);
                        continue;
                    }
                    // Gabung dengan baris yang kunci uniknya sama (data workspace / duplikat di file).
                    let matchedId = null;
                    for (let ki = 0; ki < t.uniques.length && matchedId === null; ki += 1) {
                        const k = keyOf(t, mapped.values, t.uniques[ki]);
                        if (k !== null && keyIndex[ki].has(k)) matchedId = keyIndex[ki].get(k);
                    }
                    if (matchedId !== null) {
                        res.merged += 1;
                        if (idM && oldId !== null) {
                            if (typeof matchedId === 'number') idM.set(oldId, matchedId);
                            else idM.delete(oldId);
                        }
                        continue;
                    }
                    const newId = t.hasId ? idM.get(oldId) : null;
                    t.uniques.forEach((key, ki) => {
                        const k = keyOf(t, mapped.values, key);
                        if (k !== null) keyIndex[ki].set(k, t.hasId ? newId : true);
                    });
                    if (usedPortsIdx >= 0 && write) odpUsedPorts.set(newId, mapped.values[usedPortsIdx]);
                    if (!write) {
                        res.inserted += 1;
                        continue;
                    }
                    batch.push({ oldId, newId, values: mapped.values });
                    if (batch.length >= batchRows) await flush();
                }
                doneRows += chunk.length;
                progress({ phase: 'import', table: t.name, tier: t.tier, doneRows, totalRows });
            }
            await flush();
            if (res.merged) bump(issues.duplicates, t.name, res.merged);
        }

        // Trigger cable_routes menaikkan odps.used_ports untuk setiap jalur yang diimpor; nilai sumber sudah memuatnya.
        if (write && odpUsedPorts.size && plan.tables.some((t) => t.name === 'cable_routes')) {
            progress({ phase: 'verify', message: 'Memulihkan jumlah port ODP' }, true);
            const entries = [...odpUsedPorts.entries()].filter(([, v]) => v !== undefined);
            for (let i = 0; i < entries.length; i += 5000) {
                const part = entries.slice(i, i + 5000);
                await pg.query(
                    `UPDATE odps o SET used_ports = v.used FROM unnest($1::bigint[], $2::int[]) AS v(id, used)
                      WHERE o.id = v.id AND o.used_ports IS DISTINCT FROM v.used`,
                    [part.map((e) => e[0]), part.map((e) => (e[1] === null ? null : Number(e[1])))]
                );
            }
        }

        const blocking = [...plan.blocking];
        for (const [key, n] of issues.unclassified) {
            blocking.push({
                code: 'unclassified_ref',
                message: `Kolom ${key} berisi ${n} nilai id yang tujuannya belum terdaftar — impor dikunci agar relasi tidak salah tunjuk.`,
            });
        }

        let verify = null;
        if (write) {
            if (blocking.length) throw new Error(blocking.map((b) => b.message).join(' '));
            progress({ phase: 'verify', message: 'Verifikasi akhir' }, true);
            // Kuota dihitung ulang dari data SETELAH impor (di dalam transaksi): melebihi batas → ROLLBACK.
            const limits = params.limits || {};
            const over = [];
            const after = {};
            for (const [k, sql] of Object.entries(QUOTA_SQL)) {
                after[k] = Number((await pg.query(sql)).rows[0].n) || 0;
                const lim = limits[k];
                if (lim !== null && lim !== undefined && after[k] > lim) over.push(`${k} ${after[k]}/${lim}`);
            }
            if (over.length) throw new Error(`Melebihi kuota paket workspace (${over.join(', ')}). Upgrade paket atau minta bantuan superadmin.`);
            existing.after = after;
            verify = {};
            for (const t of plan.tables) {
                verify[t.name] = Number((await pg.query(`SELECT count(*)::bigint AS n FROM ${q(t.name)}`)).rows[0].n);
            }
            // Pagar terakhir: tidak ada baris tenant lain yang tersentuh (RLS) dan seluruh baris baru milik tenant ini.
            await pg.query('COMMIT');
        }

        const quotaSource = await sourceQuotaCounts(db, sources);
        const out = {
            action,
            mode,
            durationMs: Date.now() - startedAt,
            source: {
                sizeBytes: fs.statSync(dbFile).size,
                integrity: 'ok',
                tables: sources.size,
                rows: [...sources.values()].reduce((s, t) => s + t.rows, 0),
            },
            existing,
            quotaSource,
            counts: Object.fromEntries(plan.tables.map((t) => [t.name, t.src.rows])),
            tables: tableResults,
            skippedTables: plan.skipped,
            unknownTables: plan.unknown,
            droppedColumns: plan.tables.filter((t) => t.dropped.length).map((t) => ({ table: t.name, columns: t.dropped })),
            issues: serializeIssues(issues),
            blocking,
            verify,
        };
        return out;
    } catch (err) {
        if (pg && write) await pg.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        await sClose(db);
        if (pg) await pg.end().catch(() => {});
    }
}

/** clean_replace: hapus baris tenant di tabel bisnis yang diimpor (anak dulu). admins & tabel SKIP dipertahankan. */
async function cleanTenant(pg, catalog) {
    const del = [...BUSINESS_TABLES].filter((t) => catalog.has(t) && !registry.SKIP_TABLES[t] && t !== 'admins');
    const set = new Set(del);
    const children = new Map(del.map((t) => [t, new Set()]));
    for (const t of del) for (const dst of catalog.get(t).fks.values()) if (set.has(dst) && dst !== t) children.get(dst).add(t);
    const order = [];
    const done = new Set();
    const visit = (t, stack = new Set()) => {
        if (done.has(t) || stack.has(t)) return;
        stack.add(t);
        for (const c of children.get(t)) visit(c, stack);
        stack.delete(t);
        done.add(t);
        order.push(t);
    };
    for (const t of del.sort()) visit(t);
    let n = 0;
    for (const t of order) {
        progress({ phase: 'clean', table: t, message: `Membersihkan data awal (${++n}/${order.length})` });
        await pg.query(`DELETE FROM public.${q(t)}`); // RLS membatasi ke tenant aktif
    }
}

function serializeIssues(issues) {
    const list = (m, kind) =>
        [...m.entries()].map(([key, count]) => {
            const [col, note] = key.split('|');
            return { column: col, note: note || null, count, samples: issues.samples.get(`${kind}:${key}`) || [] };
        });
    return {
        orphanNull: list(issues.orphanNull, 'orphanNull'),
        orphanSkip: list(issues.orphanSkip, 'orphanSkip'),
        invalidNull: list(issues.invalidNull, 'invalidNull'),
        requiredSkip: list(issues.requiredSkip, 'requiredSkip'),
        cleared: list(issues.cleared, 'cleared'),
        unknownPoly: list(issues.unknownPoly, 'unknownPoly'),
        unclassified: list(issues.unclassified, 'unclassified'),
        typeFixes: list(issues.typeFixes, 'typeFixes'),
        duplicates: [...issues.duplicates.entries()].map(([table, count]) => ({ table, count })),
    };
}

// ---------------------------------------------------------------------------
if (require.main === module) {
    process.once('message', (params) => {
        run(params)
            .then((data) => send({ type: 'result', data }))
            .catch((err) => send({ type: 'error', message: String((err && err.message) || err).slice(0, 2000) }))
            .finally(() => setTimeout(() => process.exit(0), 50));
    });
}

module.exports = { run, buildPlan, BUSINESS_TABLES };
