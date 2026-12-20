'use strict';

// Harness bersama (dipakai tests/saas & scripts/saas/smoke-modules.js): menyalakan app.js ASLI lewat scripts/saas/safe-boot.js di proses anak
// (SAAS_SAFE_BOOT: tanpa worker/WA/Telegram/FCM/email; penjaga jaringan memblokir koneksi keluar non-loopback),
// plus klien HTTP dengan cookie jar per host (cookie host-only seperti browser).

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');

function freePort() {
    return new Promise((resolve, reject) => {
        const s = net.createServer();
        s.listen(0, '127.0.0.1', () => {
            const { port } = s.address();
            s.close(() => resolve(port));
        });
        s.on('error', reject);
    });
}

/**
 * @param {{ env?: object, readyTimeoutMs?: number, readyPattern?: RegExp }} opts
 * @returns {Promise<{ port: number, logs: () => string, blocked: () => object, pgErrors: () => string[], stop: () => Promise<void> }>}
 */
async function startApp({ env = {}, readyTimeoutMs = 120000, readyPattern = /Server berhasil berjalan pada port/ } = {}) {
    const port = await freePort();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-app-'));
    const report = path.join(tmp, 'blocked.json');
    let out = '';
    const child = spawn(process.execPath, ['scripts/saas/safe-boot.js'], {
        cwd: ROOT,
        env: {
            ...process.env,
            DB_ENGINE: 'postgres',
            SAAS_BASE_DOMAIN: 'localhost',
            PG_FALLBACK_TENANT_SLUG: '',
            SAAS_SAFE_BOOT_PORT: String(port),
            SAFE_BOOT_REPORT: report,
            TENANT_STORAGE_ROOT: path.join(tmp, 'storage'),
            PG_LOG_QUERY_ERRORS: 'true',
            NODE_ENV: 'development',
            ...env,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
    });
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const exited = new Promise((r) => child.on('exit', r));

    const deadline = Date.now() + readyTimeoutMs;
    for (;;) {
        if (child.exitCode !== null) throw new Error(`app keluar sebelum siap (exit ${child.exitCode}):\n${out.slice(-3000)}`);
        if (readyPattern.test(out)) break;
        if (Date.now() > deadline) {
            child.kill();
            throw new Error(`app tidak siap dalam ${readyTimeoutMs} ms:\n${out.slice(-3000)}`);
        }
        await new Promise((r) => setTimeout(r, 300));
    }

    return {
        port,
        logs: () => out,
        blocked: () => {
            try {
                return JSON.parse(fs.readFileSync(report, 'utf8')).blocked;
            } catch (_) {
                return {};
            }
        },
        pgErrors: () => out.split(/\r?\n/).filter((l) => l.includes('[PG-QUERY-ERROR]')),
        stop: async () => {
            if (child.exitCode === null) {
                child.kill();
                await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
            }
            fs.rmSync(tmp, { recursive: true, force: true });
        },
    };
}

/** Klien HTTP: jar cookie per host; Origin otomatis untuk metode non-GET (csrfOriginGuard). */
function makeClient(port) {
    const jars = new Map();
    const jarFor = (host) => {
        if (!jars.has(host)) jars.set(host, new Map());
        return jars.get(host);
    };
    function request(method, host, urlPath, { form, json, multipart, headers = {}, accept = 'application/json' } = {}) {
        return new Promise((resolve, reject) => {
            let data = null;
            const h = { Host: `${host}:${port}`, Accept: accept, ...headers };
            if (method !== 'GET' && method !== 'HEAD') h.Origin = `http://${host}:${port}`;
            if (form) {
                data = new URLSearchParams(form).toString();
                h['Content-Type'] = 'application/x-www-form-urlencoded';
            } else if (json) {
                data = JSON.stringify(json);
                h['Content-Type'] = 'application/json';
            } else if (multipart) {
                // multipart: { fields: { k: v }, files: { field: { filename, content: Buffer } } }
                const boundary = `----mt${Date.now().toString(16)}`;
                const parts = [];
                for (const [k, v] of Object.entries(multipart.fields || {})) {
                    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
                }
                for (const [k, f] of Object.entries(multipart.files || {})) {
                    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"; filename="${f.filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
                    parts.push(f.content, Buffer.from('\r\n'));
                }
                parts.push(Buffer.from(`--${boundary}--\r\n`));
                data = Buffer.concat(parts);
                h['Content-Type'] = `multipart/form-data; boundary=${boundary}`;
            }
            if (accept.includes('json')) h['X-Requested-With'] = 'XMLHttpRequest';
            if (data) h['Content-Length'] = Buffer.byteLength(data);
            const jar = jarFor(host);
            if (jar.size) h.Cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
            const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: h }, (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => {
                    for (const c of res.headers['set-cookie'] || []) {
                        const [pair] = c.split(';');
                        const i = pair.indexOf('=');
                        const v = pair.slice(i + 1);
                        if (!v || /expires=Thu, 01 Jan 1970/i.test(c)) jar.delete(pair.slice(0, i));
                        else jar.set(pair.slice(0, i), v);
                    }
                    const text = Buffer.concat(chunks).toString('utf8');
                    let body = null;
                    try {
                        body = JSON.parse(text);
                    } catch (_) {}
                    resolve({ status: res.statusCode, headers: res.headers, text, json: body });
                });
            });
            req.setTimeout(60000, () => req.destroy(new Error(`timeout ${method} ${host}${urlPath}`)));
            req.on('error', reject);
            if (data) req.write(data);
            req.end();
        });
    }
    return { request, jars };
}

module.exports = { startApp, makeClient, freePort };
