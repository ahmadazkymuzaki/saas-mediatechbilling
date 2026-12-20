'use strict';

/**
 * Pabrik koneksi database terpusat — SATU-SATUNYA tempat runtime yang memuat driver `sqlite3`.
 *
 * Menggantikan `new sqlite3.Database(file, mode, cb)` yang sebelumnya tersebar di 41 file.
 *  - DB_ENGINE=sqlite (default): perilaku identik dengan sebelumnya (koneksi SQLite baru per pemanggil).
 *  - DB_ENGINE=postgres: file database billing dipetakan ke shim kompatibel sqlite3 di atas pg.Pool
 *    (services/pg/legacySqliteShim.js). File SQLite lain (backup sementara, restore staging, GIS lama)
 *    tidak tersedia dan melempar error jelas — fitur tersebut dipindah ke backup logis PostgreSQL (Phase 4).
 *
 * Saat cutover final ke PostgreSQL selesai, cabang SQLite di file ini dihapus.
 */
const path = require('path');

// Nilai konstanta identik dengan node-sqlite3 (tanpa perlu memuat driver di mode PostgreSQL).
const OPEN_READONLY = 0x00000001;
const OPEN_READWRITE = 0x00000002;
const OPEN_CREATE = 0x00000004;
const OPEN_URI = 0x00000040;
const OPEN_SHAREDCACHE = 0x00020000;
const OPEN_PRIVATECACHE = 0x00040000;
const OPEN_FULLMUTEX = 0x00010000;

function isPostgres() {
    return String(process.env.DB_ENGINE || 'sqlite').toLowerCase() === 'postgres';
}

function billingDbPath() {
    return process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(__dirname, '../data/billing.db');
}

function isBillingDbPath(filename) {
    if (!filename || filename === ':memory:') return false;
    const resolved = path.resolve(String(filename));
    return resolved === billingDbPath() || path.basename(resolved).toLowerCase() === 'billing.db';
}

let sqlite3Driver = null;
function sqliteDriver() {
    if (!sqlite3Driver) sqlite3Driver = require('sqlite3').verbose();
    return sqlite3Driver;
}

/**
 * Pengganti `new sqlite3.Database(filename, [mode], [callback])`.
 * @returns {object} objek sqlite3.Database (mode SQLite) atau LegacyDatabase (mode PostgreSQL)
 */
function openDatabase(filename, mode, callback) {
    if (typeof mode === 'function') {
        callback = mode;
        mode = undefined;
    }
    if (!isPostgres()) {
        const sqlite3 = sqliteDriver();
        if (mode === undefined) return new sqlite3.Database(filename, callback);
        return new sqlite3.Database(filename, mode, callback);
    }
    if (!isBillingDbPath(filename)) {
        const err = new Error(`File SQLite '${path.basename(String(filename))}' tidak tersedia pada DB_ENGINE=postgres`);
        err.code = 'SQLITE_NOT_AVAILABLE';
        throw err;
    }
    const { LegacyDatabase } = require('./pg/legacySqliteShim');
    const db = new LegacyDatabase();
    if (typeof callback === 'function') setImmediate(() => callback.call(db, null));
    return db;
}

module.exports = {
    openDatabase,
    isPostgres,
    isBillingDbPath,
    billingDbPath,
    OPEN_READONLY,
    OPEN_READWRITE,
    OPEN_CREATE,
    OPEN_URI,
    OPEN_SHAREDCACHE,
    OPEN_PRIVATECACHE,
    OPEN_FULLMUTEX,
};
