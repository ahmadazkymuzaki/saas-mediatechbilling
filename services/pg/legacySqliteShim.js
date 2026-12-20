'use strict';

/**
 * Objek tiruan `sqlite3.Database` di atas pgPool, agar kode lama yang memakai
 * db.get/all/run/each/exec/serialize/parallelize/prepare (callback) tetap berjalan
 * selama refactor bertahap ke dbService/async.
 *
 * Catatan perilaku:
 *  - db.serialize(fn): pemanggilan yang dibuat SECARA SINKRON di dalam fn dieksekusi berurutan
 *    (sama seperti node-sqlite3). Di luar itu, query berjalan konkuren lewat pool.
 *  - callback db.run dipanggil dengan `this = { lastID, changes }`.
 *  - Error dibentuk menyerupai error SQLite (code SQLITE_CONSTRAINT, dll) oleh pgPool.
 */
const { EventEmitter } = require('events');
const pg = require('../pgPool');

function splitArgs(args) {
    const list = Array.from(args);
    let cb = null;
    if (list.length && typeof list[list.length - 1] === 'function') cb = list.pop();
    let params;
    if (list.length === 0) params = [];
    else if (list.length === 1 && (Array.isArray(list[0]) || (list[0] && typeof list[0] === 'object'))) params = list[0];
    else params = list;
    return { params, cb };
}

class LegacyDatabase extends EventEmitter {
    constructor() {
        super();
        this._serialDepth = 0;
        this._chain = Promise.resolve();
        this.dbPath = 'postgresql';
        this.logsDbPath = 'postgresql:logs';
        this.engine = 'postgres';
    }

    _schedule(task) {
        if (this._serialDepth > 0) {
            const p = this._chain.then(task, task);
            this._chain = p.catch(() => {});
            return p;
        }
        return task();
    }

    _emitError(err) {
        if (this.listenerCount('error') > 0) this.emit('error', err);
        else console.error('[PG-LEGACY] Query error tanpa callback:', err.message);
    }

    run(sql, ...rest) {
        const { params, cb } = splitArgs(rest);
        this._schedule(() => pg.dbRun(sql, params)).then(
            (res) => cb && cb.call({ lastID: res.lastID, changes: res.changes }, null),
            (err) => (cb ? cb.call({ lastID: undefined, changes: 0 }, err) : this._emitError(err))
        );
        return this;
    }

    get(sql, ...rest) {
        const { params, cb } = splitArgs(rest);
        this._schedule(() => pg.dbGet(sql, params)).then(
            (row) => cb && cb(null, row),
            (err) => (cb ? cb(err) : this._emitError(err))
        );
        return this;
    }

    all(sql, ...rest) {
        const { params, cb } = splitArgs(rest);
        this._schedule(() => pg.dbAll(sql, params)).then(
            (rows) => cb && cb(null, rows || []),
            (err) => (cb ? cb(err) : this._emitError(err))
        );
        return this;
    }

    /** db.each(sql, params, rowCb, completeCb) */
    each(sql, ...rest) {
        const list = Array.from(rest);
        let complete = null;
        let rowCb = null;
        if (list.length >= 2 && typeof list[list.length - 1] === 'function' && typeof list[list.length - 2] === 'function') {
            complete = list.pop();
            rowCb = list.pop();
        } else if (typeof list[list.length - 1] === 'function') {
            rowCb = list.pop();
        }
        const params = list.length === 1 && typeof list[0] === 'object' ? list[0] : list;
        this._schedule(() => pg.dbAll(sql, params)).then(
            (rows) => {
                for (const r of rows) rowCb && rowCb(null, r);
                complete && complete(null, rows.length);
            },
            (err) => (complete ? complete(err) : rowCb ? rowCb(err) : this._emitError(err))
        );
        return this;
    }

    exec(sql, cb) {
        this._schedule(() => pg.dbExec(sql)).then(
            () => cb && cb(null),
            (err) => (cb ? cb(err) : this._emitError(err))
        );
        return this;
    }

    serialize(fn) {
        this._serialDepth++;
        try {
            if (typeof fn === 'function') fn();
        } finally {
            this._serialDepth--;
        }
        return this;
    }

    parallelize(fn) {
        const prev = this._serialDepth;
        this._serialDepth = 0;
        try {
            if (typeof fn === 'function') fn();
        } finally {
            this._serialDepth = prev;
        }
        return this;
    }

    prepare(sql, ...rest) {
        const db = this;
        const { params: bound, cb } = splitArgs(rest);
        const merge = (args) => {
            const { params, cb: c } = splitArgs(args);
            const p = Array.isArray(params) && params.length === 0 ? bound : params;
            return { params: p, cb: c };
        };
        const stmt = {
            run(...args) { const a = merge(args); db.run(sql, a.params, a.cb || undefined); return stmt; },
            get(...args) { const a = merge(args); db.get(sql, a.params, a.cb || (() => {})); return stmt; },
            all(...args) { const a = merge(args); db.all(sql, a.params, a.cb || (() => {})); return stmt; },
            each(...args) { db.each(sql, ...args); return stmt; },
            bind(...args) { const { params } = splitArgs(args); bound.splice(0, bound.length, ...(Array.isArray(params) ? params : [params])); return stmt; },
            reset(c) { if (c) c(null); return stmt; },
            finalize(c) { if (c) setImmediate(() => c(null)); return db; },
        };
        if (cb) setImmediate(() => cb.call(stmt, null));
        return stmt;
    }

    configure() { return this; }

    loadExtension(_p, cb) { if (cb) cb(new Error('loadExtension tidak didukung di PostgreSQL')); }

    interrupt() {}

    close(cb) {
        // Pool dipakai bersama seluruh aplikasi; menutup "koneksi" legacy tidak menutup pool.
        if (cb) setImmediate(() => cb(null));
    }
}

let singleton = null;
function getLegacyDb() {
    if (!singleton) singleton = new LegacyDatabase();
    return singleton;
}

module.exports = { LegacyDatabase, getLegacyDb };
