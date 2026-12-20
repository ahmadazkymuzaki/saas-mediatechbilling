const dbConnection = require('../dbConnection');
/**
 * Koneksi + migrasi database GIS terpisah (mediatech_gis.sqlite).
 * Satu koneksi per path, transaksi diserialkan lewat antrean agar tidak saling tumpang tindih.
 */
const path = require('path');
const fs = require('fs');
const { SCHEMA_VERSION, STATEMENTS, DEFAULT_LAYERS } = require('./schema');

const DEFAULT_PATH = path.join(__dirname, '../../data/mediatech_gis.sqlite');
const instances = new Map();

function resolvePath(p) {
    if (p === ':memory:') return p;
    return path.resolve(p || process.env.GIS_DATABASE_PATH || DEFAULT_PATH);
}

class GisDb {
    constructor(dbPath) {
        this.path = dbPath;
        this.db = null;
        this._queue = Promise.resolve();
    }

    open() {
        return new Promise((resolve, reject) => {
            if (this.path !== ':memory:') fs.mkdirSync(path.dirname(this.path), { recursive: true });
            this.db = dbConnection.openDatabase(this.path, (err) => (err ? reject(err) : resolve()));
        });
    }

    run(sql, params = []) {
        return new Promise((resolve, reject) => {
            this.db.run(sql, params, function (err) { return err ? reject(err) : resolve({ lastID: this.lastID, changes: this.changes }); });
        });
    }
    get(sql, params = []) {
        return new Promise((resolve, reject) => this.db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null))));
    }
    all(sql, params = []) {
        return new Promise((resolve, reject) => this.db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));
    }

    /** Jalankan fn dalam satu transaksi (BEGIN IMMEDIATE). Panggilan lain menunggu giliran. */
    tx(fn) {
        const exec = async () => {
            await this.run('BEGIN IMMEDIATE');
            try {
                const out = await fn(this);
                await this.run('COMMIT');
                return out;
            } catch (e) {
                await this.run('ROLLBACK').catch(() => {});
                throw e;
            }
        };
        const next = this._queue.then(exec, exec);
        this._queue = next.catch(() => {});
        return next;
    }

    async migrate() {
        await this.run('PRAGMA journal_mode = WAL').catch(() => {});
        await this.run('PRAGMA busy_timeout = 5000');
        for (const sql of STATEMENTS) await this.run(sql);
        await this.run(`INSERT INTO gis_meta(key, value) VALUES('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [String(SCHEMA_VERSION)]);
        for (const [code, name, description, icon, color, order] of DEFAULT_LAYERS) {
            await this.run(`INSERT OR IGNORE INTO gis_layers(layer_code, layer_name, description, icon, color, sort_order) VALUES (?,?,?,?,?,?)`,
                [code, name, description, icon, color, order]);
        }
    }

    close() {
        return new Promise((resolve) => (this.db ? this.db.close(() => resolve()) : resolve()));
    }
}

/**
 * Implementasi PostgreSQL (DB_ENGINE=postgres): tabel ada di schema `gis` (search_path),
 * skema dibuat oleh migrations/postgres, transaksi lewat pgPool (ALS + SAVEPOINT).
 */
class PgGisDb {
    constructor() {
        this.path = 'postgresql:gis';
        this.pg = require('../pgPool');
    }
    run(sql, params = []) { return this.pg.dbRun(sql, params); }
    async get(sql, params = []) { return (await this.pg.dbGet(sql, params)) || null; }
    all(sql, params = []) { return this.pg.dbAll(sql, params); }
    tx(fn) { return this.pg.transaction(() => fn(this)); }
    /** Skema dikelola migrasi; di sini hanya memastikan layer default untuk tenant aktif. */
    async migrate() {
        const tenantContext = require('../tenantContext');
        if (!tenantContext.getCurrentTenantId()) return;
        for (const [code, name, description, icon, color, order] of DEFAULT_LAYERS) {
            await this.run(`INSERT INTO gis_layers(layer_code, layer_name, description, icon, color, sort_order) VALUES (?,?,?,?,?,?)
                ON CONFLICT (tenant_id, layer_code) DO NOTHING`, [code, name, description, icon, color, order]);
        }
    }
    close() { return Promise.resolve(); }
}

function isPg() {
    return String(process.env.DB_ENGINE || 'sqlite').toLowerCase() === 'postgres';
}

async function openGisDb(dbPath) {
    if (isPg() && dbPath !== ':memory:') {
        const g = new PgGisDb();
        await g.migrate();
        return g;
    }
    const g = new GisDb(resolvePath(dbPath));
    await g.open();
    await g.migrate();
    return g;
}

/** Singleton per path untuk dipakai route/worker. */
async function getGisDb(dbPath) {
    const p = resolvePath(dbPath);
    if (!instances.has(p)) instances.set(p, openGisDb(p));
    return instances.get(p);
}

module.exports = { openGisDb, getGisDb, resolvePath, DEFAULT_PATH };
