'use strict';

/**
 * Lokasi file upload/arsip per tenant.
 *
 *  - Mode file (SQLite) atau tanpa konteks tenant  → layout lama di root project:
 *        <project>/private_uploads/...   <project>/public/uploads/...
 *  - Mode SaaS (DB_ENGINE=postgres + tenant aktif) → layout yang sama di bawah root tenant:
 *        <TENANT_STORAGE_ROOT>/<tenantId>/private_uploads/...   .../public/uploads/...
 *
 * URL publik (/uploads/ktp/x.jpg dst.) dan path yang tersimpan di database TIDAK berubah; yang berubah hanya
 * folder fisik tempat URL itu dilayani (lihat staticUploads()). Tenant A tidak pernah bisa membaca file tenant B
 * karena express.static untuk tiap request diikat ke root tenant request tersebut.
 *
 * PENTING: callback multer (destination/filename) berjalan di luar konteks AsyncLocalStorage (diverifikasi),
 * jadi selalu kirim `req` agar tenant diambil dari req.tenant (di-set oleh tenantResolver).
 */
const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function tenantsRoot() {
    return path.resolve(process.env.TENANT_STORAGE_ROOT || path.join(PROJECT_ROOT, 'storage', 'tenants'));
}

function isPostgres() {
    return String(process.env.DB_ENGINE || 'sqlite').toLowerCase() === 'postgres';
}

/** tenantId pemilik file untuk operasi ini, atau null (= layout lama). */
function tenantIdFor(req) {
    if (!isPostgres()) return null;
    const fromReq = req && ((req.tenant && req.tenant.id) || req.tenantId);
    if (fromReq) return String(fromReq);
    return require('../tenantContext').getCurrentTenantId();
}

/** Root penyimpanan: project (layout lama) atau storage/tenants/<tenantId>. */
function storageRoot(req) {
    const tid = tenantIdFor(req);
    if (!tid) return PROJECT_ROOT;
    if (!UUID_RE.test(tid)) throw new Error('tenantId tidak valid untuk storage');
    return path.join(tenantsRoot(), tid.toLowerCase());
}

/**
 * Path absolut sebuah folder/file relatif ("private_uploads/ktp", "public/uploads/products/a.png").
 * Menolak path yang keluar dari root (traversal).
 */
function resolvePath(relPath, req) {
    const root = storageRoot(req);
    const rel = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const abs = path.resolve(root, rel);
    if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error('Path storage di luar root tenant');
    return abs;
}

/** Seperti resolvePath, sekaligus memastikan foldernya ada. */
function ensureDir(relPath, req) {
    const abs = resolvePath(relPath, req);
    fs.mkdirSync(abs, { recursive: true });
    return abs;
}

/** Path relatif terhadap root aktif (untuk disimpan di DB / dibandingkan dengan whitelist). */
function relativeToRoot(absPath, req) {
    return path.relative(storageRoot(req), absPath).split(path.sep).join('/');
}

/**
 * Pengganti express.static(path.join(__dirname, relDir), opts) untuk folder upload.
 * Mode lama: express.static biasa (identik). Mode tenant: express.static per tenant (di-cache).
 */
function staticUploads(relDir, options) {
    const express = require('express');
    const legacy = express.static(path.join(PROJECT_ROOT, relDir), options);
    const perTenant = new Map();
    return function tenantStaticUploads(req, res, next) {
        const tid = tenantIdFor(req);
        if (!tid) return legacy(req, res, next);
        let handler = perTenant.get(tid);
        if (!handler) {
            handler = express.static(resolvePath(relDir, req), options);
            perTenant.set(tid, handler);
        }
        return handler(req, res, next);
    };
}

module.exports = {
    PROJECT_ROOT,
    tenantsRoot,
    tenantIdFor,
    storageRoot,
    resolvePath,
    ensureDir,
    relativeToRoot,
    staticUploads,
};
