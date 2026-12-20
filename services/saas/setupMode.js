'use strict';

/**
 * Keputusan boot paling awal (dipanggil app.js SEBELUM modul lain di-require; tanpa dependensi berat):
 *
 *  1. shouldEnterSetup(env) — server baru yang belum punya koneksi PostgreSQL masuk "mode setup":
 *     hanya wizard /setup yang berjalan (services/saas/setupServer.js), bukan aplikasi penuh.
 *       SAAS_SETUP=off   → tidak pernah (perilaku lama: fallback SQLite)
 *       SAAS_SETUP=force → selalu, selama DATABASE_URL/APP_DATABASE_URL belum terisi (dipakai test)
 *       kosong/auto      → hanya bila DB_ENGINE tidak di-set, DATABASE_URL/APP_DATABASE_URL kosong,
 *                          DAN tidak ada database SQLite lama (data/billing.db) — server SQLite lama
 *                          tetap jalan seperti biasa, tidak diarahkan ke wizard.
 *
 *  2. runPendingMigrations(env) — mode SaaS: menjalankan scripts/pg/migrate.js (hanya migrasi yang belum
 *     diterapkan; advisory lock mencegah dua proses bersamaan) sebelum aplikasi melayani request.
 *     PG_AUTO_MIGRATE=false mematikan. Dilewati pada SAAS_SAFE_BOOT (smoke/test tanpa efek samping).
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const isOn = (v) => /^(1|true|yes|on)$/i.test(String(v || '').trim());
const isOff = (v) => /^(0|false|no|off)$/i.test(String(v || '').trim());

// Nilai contoh dari .env.example (CHANGE_ME) dianggap belum diisi → wizard tetap muncul.
const filled = (v) => {
    const s = String(v || '').trim();
    return Boolean(s) && !/CHANGE_ME/.test(s);
};

function hasPgConnection(env) {
    return filled(env.DATABASE_URL) && filled(env.APP_DATABASE_URL);
}

function legacySqlitePresent() {
    return fs.existsSync(path.join(ROOT, 'data', 'billing.db'));
}

function shouldEnterSetup(env = process.env) {
    const mode = String(env.SAAS_SETUP || '').trim().toLowerCase();
    if (isOff(mode)) return false;
    if (hasPgConnection(env)) return false;
    if (mode === 'force') return true;
    if (String(env.DB_ENGINE || '').trim()) return false;
    return !legacySqlitePresent();
}

/**
 * @returns {{ ran: boolean, ok: boolean, reason?: string }}
 */
function runPendingMigrations(env = process.env) {
    if (String(env.DB_ENGINE || '').trim().toLowerCase() !== 'postgres') return { ran: false, ok: true, reason: 'bukan mode SaaS' };
    if (isOff(env.PG_AUTO_MIGRATE)) return { ran: false, ok: true, reason: 'PG_AUTO_MIGRATE=false' };
    if (isOn(env.SAAS_SAFE_BOOT)) return { ran: false, ok: true, reason: 'SAAS_SAFE_BOOT' };
    if (!String(env.DATABASE_URL || '').trim()) return { ran: false, ok: true, reason: 'DATABASE_URL kosong' };
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'pg', 'migrate.js')], {
        cwd: ROOT,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
        timeout: 15 * 60 * 1000,
        windowsHide: true,
    });
    const out = `${r.stdout || ''}${r.stderr || ''}`
        .split(/\r?\n/)
        .filter((l) => l.trim() && !l.startsWith('[dotenv'))
        .join('\n');
    if (out) console.log(out.replace(/^/gm, '[DB-MIGRATE] '));
    if (r.error) return { ran: true, ok: false, reason: r.error.message };
    return { ran: true, ok: r.status === 0, reason: r.status === 0 ? undefined : `exit ${r.status}` };
}

module.exports = { shouldEnterSetup, runPendingMigrations, hasPgConnection, legacySqlitePresent };
