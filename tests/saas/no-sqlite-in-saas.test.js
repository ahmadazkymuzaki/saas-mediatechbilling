'use strict';

// Mode SaaS (DB_ENGINE=postgres) tidak boleh memuat driver sqlite3 atau membaca/menyalin file SQLite lama
// (data/billing.db, logs.db). Regresi 2026-12-20: boot SaaS menjalankan database/migrate.js (membuka billing.db),
// backup Telegram & FNMS menyalin billing.db lama — backup manual bahkan mengirim data lama ke Telegram workspace.
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SQLITE_FILE_RE = /\.(db|sqlite|sqlite3)(-wal|-shm)?$/i;

function sqliteLoaded() {
    return Object.keys(require.cache).some((k) => /[\\/]node_modules[\\/]sqlite3[\\/]/.test(k));
}

/** Jalankan fn sambil mencatat akses fs ke file SQLite. */
async function watchSqliteFiles(fn) {
    const touched = [];
    const names = ['copyFileSync', 'existsSync', 'statSync', 'openSync', 'readFileSync', 'createReadStream'];
    const orig = {};
    for (const n of names) {
        orig[n] = fs[n];
        fs[n] = function (p, ...a) {
            if (typeof p === 'string' && SQLITE_FILE_RE.test(p)) touched.push(`${n} ${path.basename(p)}`);
            return orig[n].call(this, p, ...a);
        };
    }
    try {
        return { result: await fn(), touched };
    } finally {
        for (const n of names) fs[n] = orig[n];
    }
}

test('dbConnection: file billing.db dipetakan ke PostgreSQL tanpa memuat driver sqlite3', () => {
    const dbConnection = require('../../services/dbConnection');
    const db = dbConnection.openDatabase(path.join(ROOT, 'data', 'billing.db'));
    assert.ok(db, 'shim PostgreSQL tidak dikembalikan');
    assert.throws(() => dbConnection.openDatabase(path.join(ROOT, 'data', 'logs.db')), /tidak tersedia/);
    assert.strictEqual(sqliteLoaded(), false, 'driver sqlite3 termuat di mode SaaS');
});

test('app.js: migrasi SQLite (database/migrate.js) hanya di mode SQLite', () => {
    const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    const at = src.indexOf("require('./database/migrate')");
    assert.ok(at > 0);
    const guard = src.lastIndexOf("if (!require('./config/tenantMode').isPostgres())", at);
    assert.ok(guard > 0 && at - guard < 400, 'require database/migrate tidak dijaga mode');
});

test('backup Telegram: ditolak di mode SaaS tanpa menyentuh file SQLite', async () => {
    const backupService = require('../../services/backupService');
    const { result, touched } = await watchSqliteFiles(() => backupService.performBackupForTelegram(true));
    assert.strictEqual(result.success, false);
    assert.strictEqual(result.saasUnavailable, true);
    assert.deepStrictEqual(touched, []);
});

test('FNMS: salinan billing.db sebelum membuat tabel dilewati di mode SaaS', () => {
    const src = fs.readFileSync(path.join(ROOT, 'services', 'fnmsCableService.js'), 'utf8');
    const fnAt = src.indexOf('function backupDatabaseOnce(');
    const body = src.slice(fnAt, src.indexOf('copyFileSync', fnAt));
    assert.ok(body.includes('isPostgres()) return null'), 'backupDatabaseOnce tidak dijaga mode SaaS');
});

test('tidak ada modul runtime lain yang me-require sqlite3 secara langsung', () => {
    const { spawnSync } = require('child_process');
    const r = spawnSync('git', ['grep', '-l', '--untracked', '-E', 'require\\([\'"](sqlite3|better-sqlite3)[\'"]\\)', '--', 'app.js', 'config', 'services', 'routes', 'middleware', 'utils', 'workers', 'controllers'], { cwd: ROOT, encoding: 'utf8' });
    const out = String(r.stdout || '').trim().split('\n').filter(Boolean).map((f) => f.replace(/\\/g, '/'));
    assert.ok(out.includes('services/dbConnection.js'), 'pencarian tidak berjalan');
    // dbConnection (cabang SQLite saja) & database/migrate.js (hanya mode SQLite) — selain itu tidak boleh
    assert.deepStrictEqual(out.filter((f) => !['services/dbConnection.js'].includes(f)), []);
});
