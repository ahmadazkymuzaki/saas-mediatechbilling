'use strict';

/**
 * Store sesi Express.
 *  - DB_ENGINE=postgres: connect-pg-simple di tabel public.user_sessions (migrasi 002) memakai pool aplikasi.
 *    Sesi bertahan saat restart dan bisa dibagi antar-instance (syarat multi-instance SaaS).
 *  - DB_ENGINE=sqlite (default): undefined → MemoryStore bawaan express-session (perilaku lama, tidak berubah).
 */
const logger = require('../config/logger');

function createSessionStore(session) {
    if (String(process.env.DB_ENGINE || 'sqlite').toLowerCase() !== 'postgres') return undefined;
    const PgSession = require('connect-pg-simple')(session);
    const { getPool } = require('./pgPool');
    const store = new PgSession({
        pool: getPool(),
        schemaName: 'public',
        tableName: 'user_sessions',
        createTableIfMissing: false, // tabel dikelola migrations/postgres; role aplikasi tanpa hak DDL
        pruneSessionInterval: Number(process.env.SESSION_PRUNE_INTERVAL_SEC || 15 * 60),
        errorLog: (...args) => logger.error('[SESSION-PG]', ...args),
    });
    logger.info('[SESSION] Store sesi: PostgreSQL (public.user_sessions)');
    return store;
}

module.exports = { createSessionStore };
