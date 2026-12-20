'use strict';

// npm start = SaaS (PostgreSQL) secara bawaan; DB_ENGINE eksplisit menang; tanpa koneksi PG tetap SQLite.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { applyDefaultDbEngine } = require('../../config/dbEngineDefault');

const PG = { DATABASE_URL: 'postgresql://o@h/db', APP_DATABASE_URL: 'postgresql://a@h/db' };

test('kosong + koneksi PostgreSQL lengkap → postgres', () => {
    const env = { ...PG };
    assert.deepStrictEqual(applyDefaultDbEngine(env), { engine: 'postgres', source: 'auto' });
    assert.strictEqual(env.DB_ENGINE, 'postgres');
});

test('DB_ENGINE=sqlite eksplisit menang walau koneksi PostgreSQL ada (rollback)', () => {
    const env = { ...PG, DB_ENGINE: ' SQLite ' };
    assert.deepStrictEqual(applyDefaultDbEngine(env), { engine: 'sqlite', source: 'env' });
    assert.strictEqual(env.DB_ENGINE, 'sqlite');
});

test('tanpa APP_DATABASE_URL (server belum dipindah) → tetap sqlite, bukan gagal boot', () => {
    for (const env of [{}, { DATABASE_URL: PG.DATABASE_URL }, { APP_DATABASE_URL: PG.APP_DATABASE_URL }, { DB_ENGINE: '  ' }]) {
        assert.deepStrictEqual(applyDefaultDbEngine(env), { engine: 'sqlite', source: 'fallback' });
        assert.strictEqual(env.DB_ENGINE, 'sqlite');
    }
});

test('app.js memutuskan mode sebelum me-require modul aplikasi lain', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
    const decide = src.indexOf("require('./config/dbEngineDefault')");
    assert.ok(decide > 0, 'app.js tidak memakai dbEngineDefault');
    // services/saas/setupMode (tanpa dependensi aplikasi) & setupServer (hanya di mode setup, sisa app.js tidak
    // dieksekusi) boleh mendahului keputusan mode.
    const firstAppRequire = src.search(/require\('\.\/(?!config\/dbEngineDefault|services\/saas\/setup(Mode|Server)')/);
    assert.ok(firstAppRequire > decide, 'ada modul aplikasi yang dimuat sebelum mode database diputuskan');
});
