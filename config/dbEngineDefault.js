'use strict';

/**
 * Menentukan mode database runtime sebelum modul lain dimuat (banyak modul membaca DB_ENGINE saat di-require).
 *
 *   - DB_ENGINE di .env/lingkungan selalu menang (DB_ENGINE=sqlite = mode lama / rollback).
 *   - Kosong → postgres (SaaS) bila DATABASE_URL dan APP_DATABASE_URL terisi.
 *   - Kosong tanpa koneksi PostgreSQL → sqlite (server yang belum dipindah tetap jalan, bukan gagal boot).
 *
 * @param {NodeJS.ProcessEnv} env  diubah di tempat (DB_ENGINE diisi)
 * @returns {{ engine: 'postgres'|'sqlite', source: 'env'|'auto'|'fallback' }}
 */
function applyDefaultDbEngine(env = process.env) {
    const explicit = String(env.DB_ENGINE || '').trim().toLowerCase();
    if (explicit) {
        env.DB_ENGINE = explicit;
        return { engine: explicit === 'postgres' ? 'postgres' : 'sqlite', source: 'env' };
    }
    if (String(env.DATABASE_URL || '').trim() && String(env.APP_DATABASE_URL || '').trim()) {
        env.DB_ENGINE = 'postgres';
        return { engine: 'postgres', source: 'auto' };
    }
    env.DB_ENGINE = 'sqlite';
    return { engine: 'sqlite', source: 'fallback' };
}

module.exports = { applyDefaultDbEngine };
