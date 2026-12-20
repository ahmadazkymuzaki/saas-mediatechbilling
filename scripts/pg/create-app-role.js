#!/usr/bin/env node
'use strict';

/**
 * Membuat role runtime aplikasi PostgreSQL (NOSUPERUSER NOBYPASSRLS) agar RLS berlaku,
 * lalu menerapkan grant dari migrations/postgres/009_app_role_grants.sql.
 *
 *  - Memakai DATABASE_URL (owner/superuser) hanya untuk membuat role.
 *  - Password acak 48 karakter hex; ditambahkan ke .env sebagai APP_DATABASE_URL
 *    (baris lain di .env tidak diubah). Password tidak pernah dicetak ke console.
 *  - Idempotent: bila role & APP_DATABASE_URL sudah ada, hanya grant yang diterapkan ulang.
 *
 * Pemakaian: node scripts/pg/create-app-role.js [--role mediatech_app] [--rotate]
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

const ROOT = path.join(__dirname, '..', '..');
const ENV_PATH = path.join(ROOT, '.env');

async function main() {
    const argv = process.argv.slice(2);
    const roleIdx = argv.indexOf('--role');
    const role = roleIdx > -1 ? argv[roleIdx + 1] : 'mediatech_app';
    const rotate = argv.includes('--rotate');
    if (!/^[a-z_][a-z0-9_]{2,62}$/.test(role)) throw new Error('Nama role tidak valid');
    if (role !== 'mediatech_app') console.warn('Catatan: migrasi 009 meng-grant ke mediatech_app; role lain perlu migrasi grant sendiri.');
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL belum di-set');

    const owner = new Client({ connectionString: process.env.DATABASE_URL });
    await owner.connect();
    try {
        const exists = (await owner.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])).rowCount > 0;
        const envHasApp = /^APP_DATABASE_URL=/m.test(fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '');
        let password = null;
        if (!exists) {
            password = crypto.randomBytes(24).toString('hex');
            await owner.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${password}'`);
            console.log(`Role ${role} dibuat (NOSUPERUSER NOBYPASSRLS).`);
        } else if (rotate || !envHasApp) {
            password = crypto.randomBytes(24).toString('hex');
            await owner.query(`ALTER ROLE ${role} WITH LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
            console.log(`Role ${role} sudah ada — password di-rotate.`);
        } else {
            await owner.query(`ALTER ROLE ${role} WITH NOSUPERUSER NOBYPASSRLS`);
            console.log(`Role ${role} sudah ada — password tidak diubah.`);
        }

        // Grant (isi migrasi 009, idempotent)
        await owner.query(fs.readFileSync(path.join(ROOT, 'migrations', 'postgres', '009_app_role_grants.sql'), 'utf8'));
        console.log('Grant diterapkan.');

        if (password) {
            const u = new URL(process.env.DATABASE_URL);
            u.username = role;
            u.password = password;
            const line = `APP_DATABASE_URL=${u.toString()}`;
            let env = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
            if (/^APP_DATABASE_URL=.*$/m.test(env)) env = env.replace(/^APP_DATABASE_URL=.*$/m, line);
            else env = env.replace(/\s*$/, '\n') + `\n# Role runtime PostgreSQL (tanpa SUPERUSER/BYPASSRLS) — dibuat scripts/pg/create-app-role.js\n${line}\n`;
            fs.writeFileSync(ENV_PATH, env);
            console.log('APP_DATABASE_URL ditulis ke .env (password tidak ditampilkan).');
        }

        // Verifikasi koneksi role aplikasi
        const appUrl = password ? (() => { const u = new URL(process.env.DATABASE_URL); u.username = role; u.password = password; return u.toString(); })() : process.env.APP_DATABASE_URL;
        const app = new Client({ connectionString: appUrl });
        await app.connect();
        const r = await app.query('SELECT current_user, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS super, (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypass');
        await app.end();
        console.log(`Verifikasi login: user=${r.rows[0].current_user} superuser=${r.rows[0].super} bypassrls=${r.rows[0].bypass}`);
    } finally {
        await owner.end();
    }
}

main().catch((e) => {
    console.error('Gagal:', e.message);
    process.exit(1);
});
