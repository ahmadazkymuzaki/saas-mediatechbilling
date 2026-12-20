'use strict';

/**
 * Pool PostgreSQL terpusat.
 *
 *  - Koneksi runtime memakai APP_DATABASE_URL (role aplikasi tanpa SUPERUSER/BYPASSRLS).
 *    DATABASE_URL (owner) hanya untuk migrasi & import.
 *  - Setiap query mengisi `app.current_tenant_id` / `app.bypass_rls` dari tenantContext,
 *    sehingga policy Row-Level Security berlaku di lapisan database.
 *  - Transaksi memakai client khusus yang dibawa AsyncLocalStorage; nested → SAVEPOINT.
 *    Tidak ada mutex global (PostgreSQL mendukung transaksi konkuren).
 *  - Konversi tipe agar kompatibel dengan perilaku SQLite lama:
 *      int8/numeric → Number, date → 'YYYY-MM-DD',
 *      timestamptz → string sesuai format kolom (default 'YYYY-MM-DD HH:MM:SS' UTC).
 */
const { AsyncLocalStorage } = require('async_hooks');
const { Pool, types } = require('pg');
const tenantContext = require('./tenantContext');
const { SchemaMetadata } = require('./pg/schemaMetadata');
const { translate, splitStatements } = require('./pg/sqlTranslator');

// ---- Type parsers ---------------------------------------------------------
const OID = { INT8: 20, NUMERIC: 1700, DATE: 1082, TIMESTAMP: 1114, TIMESTAMPTZ: 1184 };
types.setTypeParser(OID.INT8, (v) => (v === null ? null : Number(v)));
types.setTypeParser(OID.NUMERIC, (v) => (v === null ? null : Number(v)));
types.setTypeParser(OID.DATE, (v) => v);
types.setTypeParser(OID.TIMESTAMP, (v) => v);
types.setTypeParser(OID.TIMESTAMPTZ, (v) => v);

/** '2026-12-19 14:00:00.123+00' → format keluaran yang diminta. */
function formatTimestamp(raw, fmt) {
    if (raw === null || raw === undefined) return raw;
    const s = String(raw);
    if (s === 'infinity' || s === '-infinity') return s;
    const date = s.slice(0, 10);
    const time = s.slice(11, 19);
    switch (fmt) {
        case 'iso': {
            const frac = (s.slice(19).match(/^\.(\d+)/) || [, '0'])[1];
            return `${date}T${time}.${(frac + '000').slice(0, 3)}Z`;
        }
        case 'date':
            return date;
        case 'minute':
            return `${date}T${time.slice(0, 5)}`;
        default:
            return `${date} ${time}`;
    }
}

// ---- Pool -------------------------------------------------------------------
let pool = null;
let ownerPool = null;
const metadata = new SchemaMetadata();
let metadataPromise = null;
let roleChecked = false;
let fallbackTenant = undefined; // undefined = belum di-resolve, null = tidak ada

const SESSION_OPTIONS = '-c TimeZone=UTC -c search_path=public,gis,logs';

function buildPool(connectionString, extra = {}) {
    if (!connectionString) throw new Error('Connection string PostgreSQL belum di-set (APP_DATABASE_URL / DATABASE_URL)');
    const p = new Pool({
        connectionString,
        options: SESSION_OPTIONS,
        max: Number(process.env.PG_POOL_MAX || 20),
        idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30000),
        connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 10000),
        application_name: 'mediatech-billing',
        ...extra,
    });
    p.on('error', (err) => console.error('[PG-POOL] idle client error:', err.message));
    return p;
}

function getPool() {
    if (!pool) pool = buildPool(process.env.APP_DATABASE_URL || process.env.DATABASE_URL);
    return pool;
}

/**
 * Ambil client dari pool. Bila event loop sempat terblokir (mis. require modul berat saat boot), timer
 * connectionTimeout pg bisa kedaluwarsa sebelum callback socket yang sebenarnya sudah tersambung diproses →
 * "connection timeout" palsu. Error itu terjadi SEBELUM query apa pun dikirim, jadi aman diulang sekali.
 */
async function acquireClient() {
    try {
        return await getPool().connect();
    } catch (err) {
        if (!/timeout exceeded when trying to connect|Connection terminated due to connection timeout/i.test(String(err && err.message))) throw err;
        return getPool().connect();
    }
}

/** Pool owner (DATABASE_URL) — hanya untuk migrasi, import, dan operasi DDL platform. */
function getOwnerPool() {
    if (!ownerPool) ownerPool = buildPool(process.env.DATABASE_URL, { max: 4, application_name: 'mediatech-billing-owner' });
    return ownerPool;
}

async function checkRoleOnce(client) {
    if (roleChecked) return;
    roleChecked = true;
    const r = await client.query('SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    const role = r.rows[0];
    if (role && (role.rolsuper || role.rolbypassrls)) {
        console.warn(`[PG-POOL] ⚠️ Role runtime '${role.rolname}' adalah SUPERUSER/BYPASSRLS — Row-Level Security TIDAK berlaku. Set APP_DATABASE_URL ke role aplikasi.`);
    }
}

async function getMetadata() {
    if (metadata.loadedAt) return metadata;
    if (!metadataPromise) {
        metadataPromise = (async () => {
            const client = await acquireClient();
            try {
                await checkRoleOnce(client);
                await metadata.load(client);
                return metadata;
            } finally {
                client.release();
            }
        })().catch((e) => {
            metadataPromise = null;
            throw e;
        });
    }
    return metadataPromise;
}

async function reloadMetadata() {
    metadata.loadedAt = null;
    metadataPromise = null;
    return getMetadata();
}

// ---- Konteks tenant -----------------------------------------------------------
async function resolveFallbackTenant(client) {
    if (fallbackTenant !== undefined) return fallbackTenant;
    const slug = process.env.PG_FALLBACK_TENANT_SLUG;
    if (!slug) {
        fallbackTenant = null;
        return null;
    }
    await client.query("SELECT set_config('app.bypass_rls', 'on', false)");
    const r = await client.query('SELECT id, slug FROM public.tenants WHERE slug = $1', [slug]);
    fallbackTenant = r.rows[0] || null;
    if (fallbackTenant) {
        console.warn(`[PG-POOL] Mode transisi: query tanpa konteks tenant memakai tenant fallback '${slug}'. Matikan PG_FALLBACK_TENANT_SLUG setelah tenantResolver aktif.`);
    } else {
        console.error(`[PG-POOL] PG_FALLBACK_TENANT_SLUG='${slug}' tidak ditemukan di tabel tenants.`);
    }
    return fallbackTenant;
}

async function applyContext(client, local) {
    let tenantId = tenantContext.getCurrentTenantId();
    const platform = tenantContext.isPlatformContext();
    if (!tenantId && !platform) {
        const fb = await resolveFallbackTenant(client);
        if (fb) tenantId = fb.id;
    }
    await client.query("SELECT set_config('app.current_tenant_id', $1, $3), set_config('app.bypass_rls', $2, $3)", [
        tenantId || '',
        platform ? 'on' : 'off',
        !!local,
    ]);
}

// ---- Eksekusi -------------------------------------------------------------------
const txStorage = new AsyncLocalStorage();

function postProcess(result) {
    if (!result || !result.fields || !result.rows || !result.rows.length) return result;
    const tsFields = result.fields.filter((f) => f.dataTypeID === OID.TIMESTAMPTZ || f.dataTypeID === OID.TIMESTAMP);
    if (!tsFields.length) return result;
    const plan = tsFields.map((f) => [f.name, f.tableID ? metadata.columnFormat(f.tableID, f.columnID) : null]);
    for (const row of result.rows) {
        for (const [name, fmt] of plan) row[name] = formatTimestamp(row[name], fmt);
    }
    return result;
}

function wrapError(err, sql) {
    if (!err || err.__wrapped) return err;
    const map = {
        23505: ['SQLITE_CONSTRAINT', 'UNIQUE constraint failed'],
        23503: ['SQLITE_CONSTRAINT', 'FOREIGN KEY constraint failed'],
        23502: ['SQLITE_CONSTRAINT', 'NOT NULL constraint failed'],
        23514: ['SQLITE_CONSTRAINT', 'CHECK constraint failed'],
        '42P01': ['SQLITE_ERROR', 'no such table'],
        42703: ['SQLITE_ERROR', 'no such column'],
        42701: ['SQLITE_ERROR', 'duplicate column name'],
        '40P01': ['SQLITE_BUSY', 'database is locked (deadlock)'],
    };
    const m = map[err.code];
    if (m) {
        const detail = [err.table, err.column].filter(Boolean).join('.');
        err.pgCode = err.code;
        err.code = m[0];
        err.message = `${m[0]}: ${m[1]}${detail ? ': ' + detail : ''} | ${err.message}`;
    } else if (err.code) {
        err.pgCode = err.code;
    }
    err.sql = sql;
    err.__wrapped = true;
    // Diagnostik smoke test (scripts/saas/smoke-modules.js): satu baris per error query dengan SQLSTATE.
    // Hanya teks SQL (placeholder), tanpa nilai parameter. Default mati.
    if (process.env.PG_LOG_QUERY_ERRORS === 'true') {
        const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
        console.error(`[PG-QUERY-ERROR] ${err.pgCode || '-'} ${oneLine(err.message).slice(0, 240)} | SQL: ${oneLine(sql).slice(0, 300)}`);
    }
    return err;
}

/** Jalankan query pada client yang sudah memegang konteks (tanpa translasi). */
async function runOnClient(client, sql, params) {
    try {
        return postProcess(await client.query(sql, params));
    } catch (err) {
        throw wrapError(err, sql);
    }
}

/**
 * Query native PostgreSQL ($1..$n). Ikut transaksi aktif bila ada.
 * @returns {Promise<import('pg').QueryResult>}
 */
async function query(sql, params = []) {
    const tx = txStorage.getStore();
    if (tx && tx.client) return runOnClient(tx.client, sql, params);
    if (!metadata.loadedAt) await getMetadata().catch(() => {});
    const client = await acquireClient();
    try {
        await applyContext(client, false);
        return await runOnClient(client, sql, params);
    } finally {
        client.release();
    }
}

/**
 * Transaksi. fn menerima helper { query, get, all, run } yang terikat ke client transaksi;
 * pemanggilan dbGet/dbAll/dbRun/query lain di dalam alur async yang sama otomatis ikut transaksi.
 */
async function transaction(fn) {
    const current = txStorage.getStore();
    if (current && current.client) {
        const sp = `sp_${current.depth + 1}_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6)}`;
        await current.client.query(`SAVEPOINT ${sp}`);
        try {
            const res = await txStorage.run({ client: current.client, depth: current.depth + 1 }, () => fn(helpers()));
            await current.client.query(`RELEASE SAVEPOINT ${sp}`);
            return res;
        } catch (err) {
            await current.client.query(`ROLLBACK TO SAVEPOINT ${sp}`).catch(() => {});
            throw err;
        }
    }
    if (!metadata.loadedAt) await getMetadata().catch(() => {});
    const client = await acquireClient();
    try {
        await client.query('BEGIN');
        await applyContext(client, true);
        const res = await txStorage.run({ client, depth: 1 }, () => fn(helpers()));
        await client.query('COMMIT');
        return res;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

// ---- API kompatibel SQLite (legacy) -------------------------------------------
let pinned = null; // { client, timer } — emulasi BEGIN/COMMIT manual pada koneksi tunggal SQLite
const PIN_TIMEOUT_MS = Number(process.env.PG_MANUAL_TX_TIMEOUT_MS || 120000);

async function releasePinned(reason) {
    const p = pinned;
    pinned = null;
    if (!p) return;
    clearTimeout(p.timer);
    if (reason) {
        console.error(`[PG-POOL] Transaksi manual di-rollback otomatis: ${reason}`);
        await p.client.query('ROLLBACK').catch(() => {});
    }
    p.client.release();
}

const skippedDdl = new Map(); // ringkasan objek → jumlah
function noteSkippedDdl(sql) {
    const m = sql.match(/^\s*(CREATE|ALTER|DROP)\s+(?:UNIQUE\s+)?(TABLE|INDEX|VIEW|TRIGGER)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?("?[\w.]+"?)/i);
    const add = sql.match(/^\s*ALTER\s+TABLE\s+"?(?:\w+\.)?(\w+)"?\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?/i);
    const key = add ? `ALTER TABLE ${add[1]} ADD COLUMN ${add[2].toLowerCase()}` : m ? `${m[1].toUpperCase()} ${m[2].toUpperCase()} ${m[3].replace(/"/g, '')}` : sql.slice(0, 60);
    const prev = skippedDdl.get(key);
    if (prev) {
        prev.count++;
        return;
    }
    const entry = { object: key, count: 1, missing: false };
    // Objek yang belum ada di skema PostgreSQL → fitur kode lama akan gagal; harus dibuat lewat migrasi.
    if (add) {
        const t = metadata.getTable(add[1]);
        entry.missing = !t || !t.columns.includes(add[2].toLowerCase());
    } else if (m && m[1].toUpperCase() === 'CREATE' && m[2].toUpperCase() === 'TABLE') {
        entry.missing = !metadata.getTable(m[3].replace(/"/g, ''));
    }
    skippedDdl.set(key, entry);
    if (entry.missing) console.error(`[PG-POOL] ⚠️ DDL runtime dilewati tetapi objek BELUM ADA di skema PostgreSQL: ${key} — buat migrasi baru.`);
    else if (process.env.PG_LOG_SKIPPED_DDL === 'true') console.warn(`[PG-POOL] DDL runtime dilewati (dikelola migrasi): ${key}`);
}
function getSkippedDdl() {
    return Array.from(skippedDdl.values()).map((e) => ({ ...e }));
}

/**
 * SQLite membatalkan hanya statement yang gagal di dalam transaksi; PostgreSQL membatalkan seluruh
 * transaksi (25P02) sampai ROLLBACK. Kode lama sering menangkap error lalu melanjutkan transaksi
 * (mis. "duplicate column", UNIQUE yang diabaikan), jadi tiap statement legacy di dalam transaksi
 * dibungkus SAVEPOINT agar perilakunya identik. Matikan dengan PG_LEGACY_STATEMENT_SAVEPOINT=false.
 */
const STATEMENT_SAVEPOINT = process.env.PG_LEGACY_STATEMENT_SAVEPOINT !== 'false';
async function runStatementInTx(client, sql, params) {
    if (!STATEMENT_SAVEPOINT) return runOnClient(client, sql, params);
    await client.query('SAVEPOINT legacy_stmt');
    try {
        const res = await runOnClient(client, sql, params);
        await client.query('RELEASE SAVEPOINT legacy_stmt');
        return res;
    } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT legacy_stmt').catch(() => {});
        await client.query('RELEASE SAVEPOINT legacy_stmt').catch(() => {});
        throw err;
    }
}

/**
 * Eksekusi query gaya SQLite. mode: 'get' | 'all' | 'run'.
 * @returns row | rows | { lastID, changes }
 */
async function legacyExec(mode, sql, params = []) {
    const meta = await getMetadata();
    const t = translate(sql, params, { metadata: meta, returningId: mode === 'run' });
    if (t.sql === null) {
        if (mode === 'get') return undefined;
        if (mode === 'all') return [];
        return { lastID: undefined, changes: 0 };
    }
    const verb = t.sql.trim().split(/\s+/)[0].toUpperCase();
    const tx = txStorage.getStore();

    // DDL runtime dari kode lama (CREATE TABLE IF NOT EXISTS / ALTER TABLE ADD COLUMN / DROP …):
    // di PostgreSQL skema dikelola migrations/postgres, role aplikasi tidak punya hak DDL.
    if ((verb === 'CREATE' || verb === 'ALTER' || verb === 'DROP') && process.env.PG_ALLOW_RUNTIME_DDL !== 'true') {
        noteSkippedDdl(t.sql);
        if (mode === 'get') return undefined;
        if (mode === 'all') return [];
        return { lastID: undefined, changes: 0 };
    }

    // BEGIN/COMMIT/ROLLBACK manual di luar dbTransaction → pin satu client (perilaku koneksi tunggal SQLite)
    if (!tx && verb === 'BEGIN') {
        if (pinned) throw wrapError(Object.assign(new Error('cannot start a transaction within a transaction'), { code: '25001' }), sql);
        const client = await acquireClient();
        pinned = { client, timer: setTimeout(() => releasePinned(`melebihi ${PIN_TIMEOUT_MS} ms tanpa COMMIT/ROLLBACK`), PIN_TIMEOUT_MS) };
        try {
            await client.query('BEGIN');
            await applyContext(client, true);
        } catch (err) {
            await releasePinned('BEGIN gagal');
            throw wrapError(err, sql);
        }
        return mode === 'run' ? { lastID: undefined, changes: 0 } : mode === 'all' ? [] : undefined;
    }
    if (!tx && pinned && (verb === 'COMMIT' || verb === 'ROLLBACK' || verb === 'END')) {
        const p = pinned;
        try {
            await runOnClient(p.client, verb === 'END' ? 'COMMIT' : verb, []);
        } finally {
            pinned = null;
            clearTimeout(p.timer);
            p.client.release();
        }
        return mode === 'run' ? { lastID: undefined, changes: 0 } : mode === 'all' ? [] : undefined;
    }
    if (!tx && !pinned && (verb === 'COMMIT' || verb === 'ROLLBACK' || verb === 'END')) {
        // COMMIT tanpa transaksi: SQLite akan error; PostgreSQL hanya warning. Abaikan dengan aman.
        return mode === 'run' ? { lastID: undefined, changes: 0 } : mode === 'all' ? [] : undefined;
    }

    let result;
    if (tx && tx.client) {
        result = await runStatementInTx(tx.client, t.sql, t.params);
    } else if (pinned) {
        await applyContext(pinned.client, true);
        result = await runStatementInTx(pinned.client, t.sql, t.params);
    } else {
        const client = await acquireClient();
        try {
            await applyContext(client, false);
            result = await runOnClient(client, t.sql, t.params);
        } finally {
            client.release();
        }
    }

    // DDL runtime (hanya bila PG_ALLOW_RUNTIME_DDL=true) dapat mengubah skema → muat ulang metadata
    if (verb === 'CREATE' || verb === 'ALTER' || verb === 'DROP') reloadMetadata().catch(() => {});

    if (mode === 'get') return result.rows[0];
    if (mode === 'all') return result.rows;
    const lastID = t.returningId && result.rows[0] ? result.rows[0].id : undefined;
    return { lastID, changes: result.rowCount || 0 };
}

const dbGet = (sql, params = []) => legacyExec('get', sql, params);
const dbAll = (sql, params = []) => legacyExec('all', sql, params);
const dbRun = (sql, params = []) => legacyExec('run', sql, params);

async function dbExec(sql) {
    for (const stmt of splitStatements(sql)) await legacyExec('run', stmt, []);
}

/**
 * Jalankan fn di luar transaksi aktif (ALS transaksi dikosongkan) — untuk pekerjaan independen yang
 * dijadwalkan dari dalam transaksi (mis. persist settings asinkron) agar tidak memakai client yang sudah dilepas.
 */
function detached(fn) {
    return txStorage.exit(fn);
}

function helpers() {
    return { get: dbGet, all: dbAll, run: dbRun, query };
}

async function close() {
    await releasePinned();
    const ps = [pool, ownerPool].filter(Boolean);
    pool = null;
    ownerPool = null;
    await Promise.all(ps.map((p) => p.end().catch(() => {})));
}

function stats() {
    const p = pool;
    return p ? { total: p.totalCount, idle: p.idleCount, waiting: p.waitingCount, manualTxPinned: !!pinned } : null;
}

module.exports = {
    detached,
    getPool,
    getOwnerPool,
    getMetadata,
    reloadMetadata,
    query,
    transaction,
    dbGet,
    dbAll,
    dbRun,
    dbExec,
    close,
    stats,
    formatTimestamp,
    getSkippedDdl,
    _internal: { applyContext, txStorage },
};
