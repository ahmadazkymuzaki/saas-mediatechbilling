'use strict';

// Audit state bersama (2026-12-20): modul singleton/Map global yang dipakai semua tenant dalam satu proses.
// Regresi yang dijaga:
//  - sesi bot / OTP / cooldown berkunci nomor/chat id → tenant lain dengan nomor sama menimpa sesi;
//  - antrean worker (Backup DR, APK builder) menjalankan job di konteks tenant yang memulai worker;
//  - progress backup aktif bocor ke tenant lain;
//  - jadwal Backup DR satu set CronJob untuk seluruh proses;
//  - file server bersama (DB SQLite lama, log server, FCM, tema CMS) bisa diakses admin ISP.
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-shared-state-'));
process.env.TENANT_STORAGE_ROOT = storageRoot;

const { test, after } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { runWithTenant, getCurrentTenantId } = require('../../services/tenantContext');
const { tenantKey } = require('../../utils/tenantKey');

const A = { id: '31111111-1111-4111-8111-111111111111', slug: 'zz-ss-alpha' };
const B = { id: '32222222-2222-4222-8222-222222222222', slug: 'zz-ss-beta' };

after(async () => {
    try { require('../../services/saas/saasWorkerOrchestrator').stop(); } catch (_) {}
    try { await require('../../services/pgPool').close(); } catch (_) {}
    fs.rmSync(storageRoot, { recursive: true, force: true });
});

test('tenantKey: SaaS → diprefiks tenant aktif; SQLite → kunci apa adanya', () => {
    assert.strictEqual(runWithTenant(A, () => tenantKey('62811')), `${A.id}|62811`);
    assert.strictEqual(runWithTenant(B, () => tenantKey('62811')), `${B.id}|62811`);
    assert.strictEqual(tenantKey('62811'), '_|62811');
    process.env.DB_ENGINE = 'sqlite';
    try {
        assert.strictEqual(runWithTenant(A, () => tenantKey('62811')), '62811');
    } finally {
        process.env.DB_ENGINE = 'postgres';
    }
});

test('wizard registrasi WhatsApp: nomor yang sama di dua ISP punya sesi sendiri', () => {
    const reg = require('../../config/whatsappRegistration');
    const jid = '6281100000001@s.whatsapp.net';
    runWithTenant(A, () => reg.startSession(jid));
    assert.strictEqual(runWithTenant(A, () => reg.isInWizard(jid)), true);
    assert.strictEqual(runWithTenant(B, () => reg.isInWizard(jid)), false, 'sesi tenant A terlihat di tenant B');
    assert.strictEqual(reg.isInWizard(jid), false, 'sesi tenant terlihat tanpa konteks tenant');
});

test('messageBatcher: pesan pengirim yang sama ke dua ISP tidak digabung', async () => {
    const { collect } = require('../../utils/messageBatcher');
    let t = 0;
    const opts = { quietMs: 10, maxMs: 1000, now: () => t, sleep: async (ms) => { t += ms; await new Promise((r) => setImmediate(r)); } };
    const [a, b] = await Promise.all([
        runWithTenant(A, () => collect('62811', 'halo A', opts)),
        runWithTenant(B, () => collect('62811', 'halo B', opts)),
    ]);
    assert.strictEqual(a, 'halo A');
    assert.strictEqual(b, 'halo B');
});

test('antrean Backup DR: setiap job berjalan di konteks tenant pengantre + progress tidak bocor', async () => {
    const engine = require('../../services/backupDrEngine');
    const original = engine._executeBackupJob;
    const seen = [];
    let peek = null;
    engine._executeBackupJob = async (backupId) => {
        engine.activeJobProgress = { backupId, tenantId: getCurrentTenantId() };
        if (backupId === 'job-a') {
            peek = {
                a: runWithTenant(A, () => engine.progressForCurrentTenant()),
                b: runWithTenant(B, () => engine.progressForCurrentTenant()),
            };
        }
        seen.push([backupId, getCurrentTenantId()]);
    };
    try {
        engine.jobQueue.push({ backupId: 'job-a', tenant: A }, { backupId: 'job-b', tenant: B });
        // worker dimulai dari konteks tenant B — job A tetap harus berjalan sebagai tenant A
        await runWithTenant(B, () => engine._drainQueue());
    } finally {
        engine._executeBackupJob = original;
    }
    assert.deepStrictEqual(seen, [['job-a', A.id], ['job-b', B.id]]);
    assert.strictEqual(peek.a.backupId, 'job-a');
    assert.strictEqual(peek.b, null, 'progress backup tenant A terlihat oleh tenant B');
});

test('Backup DR mode SaaS: backup database ditolak, file pelanggan dari storage tenant', async () => {
    const engine = require('../../services/backupDrEngine');
    await assert.rejects(() => engine._createVerifiedDatabaseSnapshot(storageRoot, {}, {}, null), /operator platform/);
    const tenantStorage = require('../../services/saas/tenantStorage');
    const roots = runWithTenant(A, () => tenantStorage.storageRoot());
    assert.ok(path.resolve(roots).startsWith(path.resolve(storageRoot)), 'root file pelanggan bukan storage tenant');
});

test('antrean APK builder: build berjalan di konteks tenant pengantre', async () => {
    const apk = require('../../services/apkBuilderService');
    const original = apk._executeSinglePortalBuild;
    const seen = [];
    apk._executeSinglePortalBuild = async (task) => seen.push([task.buildId, getCurrentTenantId()]);
    try {
        apk.buildQueue.push({ buildId: 'apk-a', tenant: A }, { buildId: 'apk-b', tenant: B });
        await runWithTenant(B, () => apk._drainBuildQueue());
    } finally {
        apk._executeSinglePortalBuild = original;
    }
    assert.deepStrictEqual(seen, [['apk-a', A.id], ['apk-b', B.id]]);
});

test('jadwal Backup DR mode SaaS: lewat orkestrator per tenant, bukan CronJob bersama', () => {
    process.env.SAAS_SAFE_BOOT = 'true'; // orkestrator tidak memasang ticker sungguhan
    const scheduler = require('../../services/backupSchedulerService');
    const orchestrator = require('../../services/saas/saasWorkerOrchestrator');
    scheduler.reloadSchedules();
    const names = orchestrator.status().jobs;
    for (const n of ['backup_dr_dailyFiles', 'backup_dr_weeklySnapshot', 'backup_dr_monthlySnapshot', 'backup_dr_watchdog']) {
        assert.ok(names.includes(n), `job ${n} tidak terdaftar`);
    }
    assert.ok(!names.includes('backup_dr_dailyDatabase'), 'backup DB harian tidak boleh dijadwalkan dari workspace');
    assert.deepStrictEqual(Object.keys(scheduler.jobs || {}), [], 'CronJob proses-bersama terdaftar di mode SaaS');
});

test('guard platform: file server bersama terkunci untuk workspace, rute biasa tetap jalan', async () => {
    const guard = require('../../middleware/saasPlatformOperationGuard');
    const app = express();
    app.set('view engine', 'ejs');
    app.set('views', path.join(__dirname, '..', '..', 'views'));
    app.use(guard.PATHS, guard);
    app.use((req, res) => res.json({ ok: true }));
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const call = (method, p) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { accept: 'application/json' } }, (res) => {
            let body = '';
            res.on('data', (d) => (body += d));
            res.on('end', () => resolve({ status: res.statusCode, body }));
        });
        req.on('error', reject);
        req.end();
    });
    try {
        const blocked = [
            ['POST', '/admin/settings/upload-fcm-json'],
            ['GET', '/admin/settings/database/backup'],
            ['GET', '/admin/settings/database/backup-logs'],
            ['POST', '/admin/settings/database/restore'],
            ['GET', '/admin/settings/database/info'],
            ['POST', '/admin/settings/backup'],
            ['GET', '/admin/settings/backups'],
            ['POST', '/admin/settings/restore'],
            ['GET', '/admin/settings/activity-logs?types=error'],
            ['POST', '/admin/settings/clear-logs'],
            ['GET', '/admin/cms/editor'],
            ['POST', '/admin/cms/editor/save'],
        ];
        for (const [m, p] of blocked) {
            const r = await call(m, p);
            assert.strictEqual(r.status, 403, `${m} ${p}`);
            assert.match(r.body, /PLATFORM_OPERATION/);
        }
        for (const [m, p] of [['GET', '/admin/settings'], ['POST', '/admin/settings/upload-logo'], ['GET', '/admin/backup-restore'], ['GET', '/admin/cms/products']]) {
            assert.strictEqual((await call(m, p)).status, 200, `${m} ${p} ikut terblokir`);
        }
    } finally {
        server.close();
    }
});

test('app.js: guard platform dipasang sebelum router settings, billing, dan CMS editor', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
    const guardAt = src.indexOf('app.use(saasPlatformOperationGuard.PATHS');
    assert.ok(guardAt > 0);
    for (const mount of ["app.use('/admin/settings'", "app.use('/admin/billing'", "app.use('/admin', blockTechnicianAccess, adminCmsEditorRouter)", "app.use('/admin/update'"]) {
        const at = src.indexOf(mount);
        assert.ok(at > guardAt, `${mount} dipasang sebelum guard platform`);
    }
});
