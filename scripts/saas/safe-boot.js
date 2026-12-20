#!/usr/bin/env node
'use strict';

/**
 * Boot PENUH app.js untuk smoke test / test HTTP, aman terhadap perangkat & layanan produksi (Phase 8).
 *
 * Lapisan 1 — SAAS_SAFE_BOOT=1 (services/saas/safeBoot.js): worker latar, WhatsApp, Telegram, FCM, email,
 *             cron backup & health check tidak dijalankan.
 * Lapisan 2 — penjaga jaringan di proses ini: setiap koneksi TCP/TLS/UDP keluar ke alamat NON-loopback ditolak
 *             (kecuali host PostgreSQL dari DATABASE_URL/APP_DATABASE_URL). Jadi walau ada modul yang mencoba
 *             MikroTik / OLT (SNMP, Telnet) / GenieACS / payment gateway / FCM, tidak ada paket yang keluar.
 *             Setiap percobaan dicatat (host:port, tanpa isi) ke SAFE_BOOT_REPORT (JSON).
 *
 * Variabel:
 *   SAAS_SAFE_BOOT_PORT  port HTTP (wajib)
 *   SAFE_BOOT_REPORT     file JSON laporan koneksi yang diblokir (opsional)
 *   TENANT_STORAGE_ROOT  bila kosong → folder sementara (sesi WA / upload tenant asli tidak tersentuh)
 *
 * Pemakaian: SAAS_SAFE_BOOT_PORT=4999 node scripts/saas/safe-boot.js
 */
const fs = require('fs');
const net = require('net');
const dgram = require('dgram');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
process.chdir(ROOT);
require('dotenv').config({ quiet: true });

process.env.SAAS_SAFE_BOOT = '1';
if (!process.env.SAAS_SAFE_BOOT_PORT) {
    console.error('SAAS_SAFE_BOOT_PORT wajib diisi');
    process.exit(2);
}
if (!process.env.TENANT_STORAGE_ROOT) process.env.TENANT_STORAGE_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-safeboot-'));

// ---- Lapisan 2: penjaga jaringan ----
const allowedHosts = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', '::']);
for (const key of ['DATABASE_URL', 'APP_DATABASE_URL']) {
    try {
        if (process.env[key]) allowedHosts.add(new URL(process.env[key]).hostname.replace(/^\[|\]$/g, ''));
    } catch (_) {}
}
const isAllowed = (host) => {
    const h = String(host || 'localhost').replace(/^\[|\]$/g, '').toLowerCase();
    return allowedHosts.has(h) || /^127\./.test(h) || h === '::ffff:127.0.0.1' || h.endsWith('.localhost');
};

const blocked = new Map(); // "proto host:port" → jumlah
function record(proto, host, port) {
    const k = `${proto} ${host}:${port}`;
    // Sekali per tujuan: tanpa ini error di aplikasi tampak kosong (mis. RosException node-routeros "")
    if (!blocked.has(k)) console.warn(`[SAFE-BOOT] koneksi keluar ${k} DIBLOKIR (mode test lokal — perangkat asli tidak dihubungi)`);
    blocked.set(k, (blocked.get(k) || 0) + 1);
}
function writeReport() {
    if (!process.env.SAFE_BOOT_REPORT) return;
    try {
        fs.writeFileSync(process.env.SAFE_BOOT_REPORT, JSON.stringify({ blocked: Object.fromEntries(blocked) }, null, 2));
    } catch (_) {}
}
setInterval(writeReport, 2000).unref();
process.on('exit', writeReport);

function connectTarget(args) {
    let a = args[0];
    if (Array.isArray(a)) a = a[0]; // argumen ter-normalisasi internal net.connect
    if (a && typeof a === 'object') return a.path ? { path: a.path } : { host: a.host || 'localhost', port: a.port };
    if (typeof a === 'number' || /^\d+$/.test(String(a))) return { host: typeof args[1] === 'string' ? args[1] : 'localhost', port: Number(a) };
    return { path: a };
}

const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(...args) {
    const t = connectTarget(args);
    if (t.path || isAllowed(t.host)) return origConnect.apply(this, args);
    record('tcp', t.host, t.port);
    const err = Object.assign(new Error(`SAFE-BOOT: koneksi keluar ke ${t.host}:${t.port} diblokir`), { code: 'ECONNREFUSED', errno: 'ECONNREFUSED', address: t.host, port: t.port });
    process.nextTick(() => this.destroy(err));
    return this;
};

const origSend = dgram.Socket.prototype.send;
dgram.Socket.prototype.send = function guardedSend(...args) {
    const cb = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
    const strArgs = args.filter((x) => typeof x === 'string');
    const address = strArgs.length ? strArgs[strArgs.length - 1] : (this._remoteAddress || null);
    const nums = args.filter((x) => typeof x === 'number');
    const port = nums.length ? nums[nums.length - 1] : '?';
    if (!address || isAllowed(address)) return origSend.apply(this, args);
    record('udp', address, port);
    if (cb) process.nextTick(() => cb(Object.assign(new Error(`SAFE-BOOT: UDP ke ${address}:${port} diblokir`), { code: 'ECONNREFUSED' })));
    return undefined;
};
const origUdpConnect = dgram.Socket.prototype.connect;
if (origUdpConnect) {
    dgram.Socket.prototype.connect = function guardedUdpConnect(port, address, cb) {
        const host = typeof address === 'string' ? address : 'localhost';
        if (isAllowed(host)) return origUdpConnect.apply(this, arguments);
        record('udp', host, port);
        const done = typeof address === 'function' ? address : cb;
        if (done) process.nextTick(() => done(Object.assign(new Error(`SAFE-BOOT: UDP ke ${host}:${port} diblokir`), { code: 'ECONNREFUSED' })));
        return undefined;
    };
}

console.log(`[SAFE-BOOT] Penjaga jaringan aktif; host diizinkan: ${[...allowedHosts].join(', ')}`);
console.log(`[SAFE-BOOT] TENANT_STORAGE_ROOT=${process.env.TENANT_STORAGE_ROOT}`);
require(path.join(ROOT, 'app.js'));
