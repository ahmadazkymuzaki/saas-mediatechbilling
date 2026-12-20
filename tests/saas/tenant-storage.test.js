'use strict';

// Storage upload per tenant (Phase 4): path, static serving, multer, traversal.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const multer = require('multer');
const request = require('supertest');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-tenant-storage-'));
process.env.TENANT_STORAGE_ROOT = tmpRoot;
const savedEngine = process.env.DB_ENGINE;

const ts = require('../../services/saas/tenantStorage');
const { runWithTenant } = require('../../services/tenantContext');
const ROOT = path.resolve(__dirname, '..', '..');
const A = { id: crypto.randomUUID(), slug: 'a' };
const B = { id: crypto.randomUUID(), slug: 'b' };

before(() => {
    process.env.DB_ENGINE = 'postgres';
});
after(() => {
    process.env.DB_ENGINE = savedEngine;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const withEngine = (engine, fn) => {
    const prev = process.env.DB_ENGINE;
    process.env.DB_ENGINE = engine;
    try {
        return fn();
    } finally {
        process.env.DB_ENGINE = prev;
    }
};

test('mode lama (SQLite) & PG tanpa tenant: path identik dengan sebelumnya', () => {
    const legacy = path.join(ROOT, 'private_uploads', 'ktp');
    withEngine('sqlite', () => {
        assert.strictEqual(ts.resolvePath('private_uploads/ktp'), legacy);
        runWithTenant(A, () => assert.strictEqual(ts.resolvePath('private_uploads/ktp'), legacy));
    });
    assert.strictEqual(ts.resolvePath('private_uploads/ktp'), legacy);
    assert.strictEqual(ts.resolvePath('public/uploads/products'), path.join(ROOT, 'public', 'uploads', 'products'));
});

test('PG + tenant: storage/tenants/<id>/…; req.tenant diutamakan (callback multer)', () => {
    runWithTenant(A, () => {
        assert.strictEqual(ts.resolvePath('private_uploads/ktp'), path.join(tmpRoot, A.id, 'private_uploads', 'ktp'));
        assert.strictEqual(ts.resolvePath('private_uploads/ktp', { tenant: B }), path.join(tmpRoot, B.id, 'private_uploads', 'ktp'));
    });
    assert.strictEqual(ts.resolvePath('public/uploads', { tenant: B }), path.join(tmpRoot, B.id, 'public', 'uploads'));
});

test('traversal & tenantId tidak valid ditolak', () => {
    runWithTenant(A, () => {
        assert.throws(() => ts.resolvePath('../' + B.id + '/private_uploads/ktp'));
        assert.throws(() => ts.resolvePath('private_uploads/../../x'));
    });
    assert.throws(() => ts.resolvePath('private_uploads', { tenant: { id: '../etc' } }));
});

function appLikeServer() {
    // Urutan mount sama dengan app.js
    const app = express();
    app.use((req, res, next) => {
        const t = { a: A, b: B }[req.get('x-tenant')];
        if (!t) return next();
        req.tenant = t;
        runWithTenant(t, () => next());
    });
    app.use('/uploads/ktp', ts.staticUploads('private_uploads/ktp'));
    app.use('/public/uploads', ts.staticUploads('public/uploads'), (req, res, next) => {
        if (ts.tenantIdFor(req)) return res.status(404).send('Tidak ditemukan');
        next();
    });
    app.use('/public', express.static(path.join(ROOT, 'public')));
    app.use('/uploads', ts.staticUploads('public/uploads'));
    const up = multer({
        storage: multer.diskStorage({
            destination: (req, file, cb) => cb(null, ts.ensureDir('private_uploads/ktp', req)),
            filename: (req, file, cb) => cb(null, file.originalname),
        }),
    });
    app.post('/upload', up.single('f'), (req, res) => res.json({ path: req.file.path }));
    return app;
}

test('file tenant A tidak terbaca dari tenant B; upload multer masuk folder tenant', async () => {
    const app = appLikeServer();
    const up = await request(app).post('/upload').set('x-tenant', 'a').attach('f', Buffer.from('KTP-ALPHA'), 'ktp-1.jpg');
    assert.strictEqual(up.status, 200);
    assert.strictEqual(up.body.path, path.join(tmpRoot, A.id, 'private_uploads', 'ktp', 'ktp-1.jpg'));
    assert.ok(!fs.existsSync(path.join(ROOT, 'private_uploads', 'ktp', 'ktp-1.jpg')), 'tidak boleh jatuh ke folder lama');

    const okA = await request(app).get('/uploads/ktp/ktp-1.jpg').set('x-tenant', 'a');
    assert.strictEqual(okA.status, 200);
    assert.strictEqual(okA.body.toString(), 'KTP-ALPHA');
    const fromB = await request(app).get('/uploads/ktp/ktp-1.jpg').set('x-tenant', 'b');
    assert.strictEqual(fromB.status, 404);
});

test('/public/uploads tenant tidak pernah jatuh ke public/uploads instalasi lama', async () => {
    const legacyDir = path.join(ROOT, 'public', 'uploads');
    const probe = fs.existsSync(legacyDir) ? fs.readdirSync(legacyDir, { withFileTypes: true }).find((d) => d.isFile()) : null;
    const app = appLikeServer();
    const name = probe ? probe.name : 'zz-probe-none.txt';
    const viaTenant = await request(app).get(`/public/uploads/${encodeURIComponent(name)}`).set('x-tenant', 'a');
    assert.strictEqual(viaTenant.status, 404);
    const viaTenantGeneric = await request(app).get(`/uploads/${encodeURIComponent(name)}`).set('x-tenant', 'a');
    assert.strictEqual(viaTenantGeneric.status, 404);
    if (probe) {
        // Tanpa tenant (instalasi lama): tetap dilayani seperti sebelumnya
        const legacy = await withEngine('sqlite', () => request(app).get(`/public/uploads/${encodeURIComponent(name)}`));
        assert.strictEqual(legacy.status, 200);
    }
});

test('registrationDraftService: draftUploadDir(req) per tenant, export lama tetap string', () => {
    const svc = require('../../services/registrationDraftService');
    assert.strictEqual(svc.draftUploadDir({ tenant: A }), path.join(tmpRoot, A.id, 'private_uploads', 'registration_drafts'));
    assert.strictEqual(typeof svc.DRAFT_UPLOAD_DIR, 'string');
    assert.strictEqual(svc.DRAFT_UPLOAD_DIR, path.join(ROOT, 'private_uploads', 'registration_drafts'));
});

test('attendancePhoto: tenant tidak membaca folder foto lama', async () => {
    const photo = require('../../utils/attendancePhoto');
    const name = await runWithTenant(A, () => photo.save(7, Buffer.from('x')));
    assert.ok(fs.existsSync(path.join(tmpRoot, A.id, 'data', 'attendance_photos', name)));
});
