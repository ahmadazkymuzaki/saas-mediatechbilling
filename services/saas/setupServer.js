'use strict';

/**
 * Server mode setup: hanya melayani wizard /setup (instalasi pertama SaaS). Aplikasi penuh BELUM dimuat.
 *
 * Keamanan:
 *  - Token sekali pakai (acak 128-bit) dicetak di console saat boot; tanpa token wizard tidak bisa dibuka.
 *    10x salah → dikunci 15 menit. Perbandingan timing-safe.
 *  - Sesi: cookie acak HttpOnly SameSite=Strict (path /setup) + token CSRF per sesi + cek Origin.
 *  - Satu instalasi berjalan pada satu waktu; setelah selesai server ini ditutup dan app.js dimuat ulang
 *    (aplikasi penuh langsung berjalan, wizard tidak bisa diakses lagi karena .env sudah berisi koneksi PG).
 *  - Password DB / superadmin hanya di memori proses, tidak pernah ditulis ke log atau dirender ulang.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const ejs = require('ejs');
const wizard = require('./setupWizard');

const ROOT = path.resolve(__dirname, '..', '..');
const VIEW = path.join(ROOT, 'views', 'platform', 'setup.ejs');
const COOKIE = 'mt_setup';
const MAX_FAILS = 10;
const LOCK_MS = 15 * 60 * 1000;

function setupPort() {
    if (/^(1|true|yes|on)$/i.test(String(process.env.SAAS_SAFE_BOOT || '')) && process.env.SAAS_SAFE_BOOT_PORT) {
        return Number(process.env.SAAS_SAFE_BOOT_PORT);
    }
    try {
        const s = JSON.parse(fs.readFileSync(path.join(ROOT, 'settings.json'), 'utf8'));
        if (s && Number(s.server_port)) return Number(s.server_port);
    } catch (_) { /* settings.json belum ada pada instalasi baru */ }
    return 4555;
}

function parseCookies(header) {
    const out = {};
    String(header || '').split(';').forEach((p) => {
        const i = p.indexOf('=');
        if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
    });
    return out;
}

function safeEqual(a, b) {
    const x = Buffer.from(String(a || ''));
    const y = Buffer.from(String(b || ''));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function start({ onComplete } = {}) {
    const state = {
        token: crypto.randomBytes(16).toString('hex'),
        fails: 0,
        lockedUntil: 0,
        sessions: new Map(), // sid → { csrf, db, dbInfo, values, job, finished }
        owner: null, // sid yang sedang/selesai menjalankan instalasi
    };
    const port = setupPort();
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', false);

    app.use((req, res, next) => {
        res.locals.nonce = crypto.randomBytes(16).toString('base64');
        res.set({
            'Cache-Control': 'no-store',
            'X-Frame-Options': 'DENY',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'same-origin',
            'X-Robots-Tag': 'noindex, nofollow',
            'Content-Security-Policy': [
                "default-src 'self'",
                `script-src 'self' 'nonce-${res.locals.nonce}'`,
                "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net",
                "font-src 'self' https://fonts.gstatic.com https://cdn.jsdelivr.net",
                "img-src 'self' data:",
                "connect-src 'self'",
                "form-action 'self'",
                "frame-ancestors 'none'",
                "base-uri 'none'",
            ].join('; '),
        });
        next();
    });
    app.use('/platform', express.static(path.join(ROOT, 'public', 'platform'), { maxAge: 0 }));
    app.use(express.urlencoded({ extended: false, limit: '20kb' }));

    // Sesi
    app.use((req, res, next) => {
        const sid = parseCookies(req.headers.cookie)[COOKIE];
        req.setup = sid && state.sessions.get(sid) ? state.sessions.get(sid) : null;
        req.setupSid = req.setup ? sid : null;
        next();
    });

    const render = (req, res, stage, extra = {}) => {
        const s = req.setup || {};
        const html = ejs.render(fs.readFileSync(VIEW, 'utf8'), {
            stage,
            csrf: s.csrf || '',
            nonce: res.locals.nonce,
            error: null,
            fieldErrors: {},
            values: s.values || {},
            dbInfo: s.dbInfo || null,
            db: s.db ? { host: s.db.host, port: s.db.port, user: s.db.user, database: s.db.database, ssl: s.db.ssl } : null,
            job: s.job || null,
            appRole: wizard.APP_ROLE,
            envFile: path.relative(ROOT, wizard.envFilePath()) || '.env',
            lockedMinutes: 0,
            hasMasterKey: Boolean(String(process.env.SAAS_MASTER_KEY || '').trim()),
            ...extra,
        }, { filename: VIEW });
        res.type('html').send(html);
    };

    const stageOf = (s) => {
        if (!s) return 'token';
        if (s.finished) return 'finished';
        if (s.job) return s.job.status === 'done' ? 'done' : 'progress';
        if (!s.db) return 'database';
        return 'platform';
    };

    // Hanya POST dengan sesi + CSRF + Origin yang sama
    const guard = (req, res, next) => {
        const origin = req.get('origin');
        // Origin 'null' (kebijakan referrer ketat / sandbox): terima hanya bila browser menyatakan same-origin;
        // sesi + token CSRF tetap wajib di bawah.
        const nullOk = origin === 'null' && (!req.get('sec-fetch-site') || req.get('sec-fetch-site') === 'same-origin');
        if (origin && !nullOk) {
            let host = '';
            try { host = new URL(origin).host.toLowerCase(); } catch (_) { /* origin rusak */ }
            const seen = String(req.get('host') || '').toLowerCase();
            const allowed = new Set([seen]);
            // Di belakang reverse proxy lokal (Nginx/aaPanel) Host bisa tidak diteruskan apa adanya;
            // percayai X-Forwarded-Host HANYA bila koneksi datang dari loopback.
            const peer = String((req.socket && req.socket.remoteAddress) || '');
            if (/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(peer)) {
                const fwd = String(req.get('x-forwarded-host') || '').split(',')[0].trim().toLowerCase();
                if (fwd) allowed.add(fwd);
            }
            if (!host || !allowed.has(host)) {
                return res.status(403).send(`Origin tidak diizinkan (origin: ${host || 'tidak valid'}, host diterima server: ${seen || '-'}). Pastikan reverse proxy meneruskan "Host $host" dan "X-Forwarded-Host $host".`);
            }
        }
        if (!req.setup) return res.redirect(303, '/setup');
        if (!safeEqual(req.body && req.body._csrf, req.setup.csrf)) return res.status(403).send('Token formulir kedaluwarsa — muat ulang halaman.');
        if (state.owner && state.owner !== req.setupSid) {
            return render(req, res.status(409), 'token', { error: 'Instalasi sedang dijalankan dari sesi lain.' });
        }
        next();
    };

    app.get('/setup', (req, res) => render(req, res, stageOf(req.setup)));

    app.post('/setup/token', (req, res) => {
        const now = Date.now();
        if (state.lockedUntil > now) {
            return render(req, res.status(429), 'token', { error: 'Terlalu banyak percobaan. Coba lagi nanti.', lockedMinutes: Math.ceil((state.lockedUntil - now) / 60000) });
        }
        const given = String((req.body && req.body.token) || '').trim().toLowerCase();
        if (!safeEqual(given, state.token)) {
            state.fails += 1;
            if (state.fails >= MAX_FAILS) {
                state.lockedUntil = now + LOCK_MS;
                state.fails = 0;
            }
            console.warn(`[SETUP] Token salah dari ${req.socket.remoteAddress}`);
            return render(req, res.status(401), 'token', { error: 'Token setup salah. Lihat token di console/log server (npm start / pm2 logs).' });
        }
        state.fails = 0;
        const sid = crypto.randomBytes(32).toString('hex');
        state.sessions.set(sid, { csrf: crypto.randomBytes(24).toString('hex'), values: {} });
        res.set('Set-Cookie', `${COOKIE}=${sid}; Path=/setup; HttpOnly; SameSite=Strict${req.secure ? '; Secure' : ''}`);
        console.log(`[SETUP] Sesi wizard dibuka dari ${req.socket.remoteAddress}`);
        return res.redirect(303, '/setup');
    });

    app.post('/setup/database', guard, async (req, res) => {
        const s = req.setup;
        if (s.job) return res.redirect(303, '/setup');
        const b = req.body || {};
        s.values = { ...s.values, db_host: b.db_host, db_port: b.db_port, db_user: b.db_user, db_name: b.db_name, db_ssl: b.db_ssl };
        try {
            const db = wizard.parseDbInput(b);
            const info = await wizard.inspectDatabase(db);
            if (info.foreignSchema && b.allow_foreign !== '1') {
                return render(req, res.status(422), 'database', {
                    error: `Database "${db.database}" sudah berisi ${info.tableCount} tabel yang bukan dari MediaTech Billing. Pakai nama database lain, atau centang konfirmasi bila memang ingin memakainya (tidak ada yang dihapus).`,
                    askForeign: true,
                });
            }
            s.db = db;
            s.dbInfo = info;
            return res.redirect(303, '/setup');
        } catch (err) {
            if (err instanceof wizard.SetupError) return render(req, res.status(422), 'database', { error: err.message, fieldErrors: err.fieldErrors });
            throw err;
        }
    });

    app.post('/setup/back', guard, (req, res) => {
        if (!req.setup.job || req.setup.job.status === 'error') {
            req.setup.db = null;
            req.setup.dbInfo = null;
            req.setup.job = null;
        }
        res.redirect(303, '/setup');
    });

    app.post('/setup/install', guard, (req, res) => {
        const s = req.setup;
        if (!s.db) return res.redirect(303, '/setup');
        if (s.job && s.job.status !== 'error') return res.redirect(303, '/setup');
        const b = req.body || {};
        const keep = ['base_domain', 'sa_email', 'sa_name', 'ws_create', 'ws_company', 'ws_slug', 'ws_owner', 'ws_email', 'ws_phone', 'ws_plan', 'rotate_app_role'];
        keep.forEach((k) => (s.values[k] = b[k]));
        let platform;
        try {
            platform = wizard.parsePlatformInput(b, s.dbInfo);
        } catch (err) {
            if (err instanceof wizard.SetupError) return render(req, res.status(422), 'platform', { error: err.message, fieldErrors: err.fieldErrors });
            throw err;
        }
        state.owner = req.setupSid;
        s.job = wizard.newJob();
        console.log(`[SETUP] Instalasi dimulai (database ${s.db.database}@${s.db.host}:${s.db.port})`);
        wizard.runInstall({ db: s.db, dbInfo: s.dbInfo, platform }, s.job).then((job) => {
            if (job.status === 'done') console.log('[SETUP] ✅ Instalasi selesai');
            else {
                console.error(`[SETUP] ❌ Instalasi gagal: ${job.error}`);
                state.owner = null; // boleh diperbaiki & diulang
            }
        });
        return res.redirect(303, '/setup');
    });

    app.get('/setup/status.json', (req, res) => {
        if (!req.setup || !req.setup.job) return res.status(404).json({ success: false });
        const j = req.setup.job;
        res.json({ success: true, status: j.status, error: j.error, steps: j.steps });
    });

    let finishing = false;
    app.post('/setup/finish', guard, (req, res) => {
        const s = req.setup;
        if (!s.job || s.job.status !== 'done') return res.redirect(303, '/setup');
        s.finished = true;
        render(req, res, 'finished');
        if (finishing) return;
        finishing = true;
        // Tutup server wizard setelah respons terkirim, lalu jalankan aplikasi penuh di port yang sama
        setTimeout(() => {
            console.log('[SETUP] Menjalankan aplikasi penuh…');
            server.close(() => {
                if (typeof onComplete === 'function') onComplete();
            });
            if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
        }, 400);
    });

    app.use((req, res) => {
        if (req.method === 'GET' || req.method === 'HEAD') return res.redirect(302, '/setup');
        return res.status(503).json({ success: false, message: 'Aplikasi belum diinstal — buka /setup' });
    });
    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => {
        console.error(`[SETUP] Error: ${err && err.message}`);
        res.status(500).type('text').send('Terjadi kesalahan pada wizard setup. Lihat log server.');
    });

    const server = app.listen(port, () => {
        const line = '='.repeat(64);
        console.log(`\n${line}`);
        console.log('[SETUP] Wizard instalasi aktif — aplikasi belum terhubung ke PostgreSQL.');
        console.log(`[SETUP] Buka   : http://<alamat-server>:${port}/setup  (lokal: http://localhost:${port}/setup)`);
        console.log(`[SETUP] Token  : ${state.token}`);
        console.log('[SETUP] Token berlaku sampai instalasi selesai / server direstart. Jangan bagikan.');
        console.log(`${line}\n`);
    });
    server.on('error', (err) => {
        console.error(`[SETUP] Tidak bisa membuka port ${port}: ${err.message}`);
        process.exit(1);
    });
    return server;
}

module.exports = { start, setupPort };
