#!/usr/bin/env node
'use strict';

/**
 * Buat akun superadmin platform (mode SaaS).
 *   npm run saas:create-superadmin -- --email ops@contoh.id --name "Tim Ops"
 * Password dibaca dari env SUPERADMIN_PASSWORD atau ditanyakan di terminal (tidak ditampilkan, tidak dicatat).
 * Akun yang sudah ada tidak diubah.
 */
require('dotenv').config();
const readline = require('readline');

function arg(name) {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : undefined;
}

function askHidden(question) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        rl.stdoutMuted = false;
        rl._writeToOutput = function (s) { if (rl.stdoutMuted) rl.output.write('*'); else rl.output.write(s); };
        rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
        rl.stdoutMuted = true;
    });
}

(async () => {
    // Aturan mode sama dengan npm start (config/dbEngineDefault.js): kosong + DATABASE_URL/APP_DATABASE_URL = SaaS
    require('../../config/dbEngineDefault').applyDefaultDbEngine(process.env);
    if (process.env.DB_ENGINE !== 'postgres') {
        console.error('Mode SaaS tidak aktif: isi DATABASE_URL + APP_DATABASE_URL di .env dan jangan set DB_ENGINE=sqlite.');
        process.exit(1);
    }
    const email = arg('email');
    const name = arg('name') || email;
    if (!email) {
        console.error('Pemakaian: npm run saas:create-superadmin -- --email <email> [--name "Nama"]');
        process.exit(1);
    }
    let password = process.env.SUPERADMIN_PASSWORD;
    if (!password) {
        if (!process.stdin.isTTY) {
            console.error('Set SUPERADMIN_PASSWORD atau jalankan di terminal interaktif.');
            process.exit(1);
        }
        password = await askHidden('Password superadmin: ');
        const again = await askHidden('Ulangi password: ');
        if (password !== again) {
            console.error('Password tidak sama.');
            process.exit(1);
        }
    }
    const auth = require('../../services/saas/platformAuthService');
    try {
        const id = await auth.createSuperadmin({ email, name, password });
        console.log(id ? `Superadmin dibuat (id ${id}) untuk ${email.toLowerCase()}.` : `Superadmin ${email.toLowerCase()} sudah ada — tidak diubah.`);
    } catch (err) {
        console.error(`Gagal: ${err.message}`);
        process.exitCode = 1;
    } finally {
        await require('../../services/pgPool').close().catch(() => {});
    }
})();
