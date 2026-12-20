'use strict';

// WhatsApp & Telegram per tenant (Phase 4): salinan modul per tenant, socket perute, global per tenant, mode lama utuh.
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';
const os = require('os');
const fs = require('fs');
const path = require('path');
const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-wa-tenant-'));
process.env.TENANT_STORAGE_ROOT = storageRoot;

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const EventEmitter = require('events');
const { spawnSync } = require('child_process');
const { Client } = require('pg');
const { purgeTenants } = require('./_testTenants');

const pg = require('../../services/pgPool');
const { runWithTenant, getCurrentTenantId } = require('../../services/tenantContext');
const scope = require('../../services/saas/tenantModuleScope');

const ROOT = path.resolve(__dirname, '..', '..');
const sfx = Date.now().toString(36);
const A = Object.freeze({ id: crypto.randomUUID(), slug: `zz-test-wa-a-${sfx}` });
const B = Object.freeze({ id: crypto.randomUUID(), slug: `zz-test-wa-b-${sfx}` });
let wa;

function fakeSock(number) {
    const sent = [];
    return {
        sent,
        user: { id: `${number}:1@s.whatsapp.net` },
        ws: { readyState: 1, isOpen: true },
        ev: new EventEmitter(),
        sendMessage: async (jid, content) => {
            sent.push({ jid, content, tenant: getCurrentTenantId() });
            return { key: { id: crypto.randomBytes(4).toString('hex') }, message: {} };
        },
    };
}

async function owner(fn) {
    const c = new Client({ connectionString: process.env.DATABASE_URL, options: '-c search_path=public,gis,logs' });
    await c.connect();
    try {
        return await fn(c);
    } finally {
        await c.end();
    }
}

before(async () => {
    await owner(async (c) => {
        for (const t of [A, B]) await c.query('INSERT INTO public.tenants (id, slug, name, status) VALUES ($1, $2, $3, $4)', [t.id, t.slug, t.slug, 'trial']);
    });
    wa = require('../../config/whatsapp');
});

after(async () => {
    for (const t of [A, B]) {
        await runWithTenant(t, async () => {
            try {
                require('../../services/whatsappOutboundQueue').stop();
            } catch (_) {}
        });
    }
    await owner((c) => purgeTenants(c, [A.id, B.id]));
    await pg.close();
    fs.rmSync(storageRoot, { recursive: true, force: true });
});

test('mode lama (SQLite): export modul WhatsApp & Telegram tetap objek asli (bukan facade)', () => {
    const code = `
        process.env.DB_ENGINE='sqlite';
        const wa=require('./config/whatsapp');const q=require('./services/whatsappOutboundQueue');const lb=require('./services/waLogBuffer');
        const tg=require('./config/telegramBot');
        console.log(JSON.stringify({wa:!!wa.__tenantFacade,q:!!q.__tenantFacade,lb:!!lb.__tenantFacade,tgStartAll:typeof tg.startAll,tgCtor:tg.constructor.name,
          globalDesc: typeof Object.getOwnPropertyDescriptor(globalThis,'whatsappStatus')?.get}));
        process.exit(0);`;
    const r = spawnSync(process.execPath, ['-e', code], { cwd: ROOT, encoding: 'utf8', timeout: 120000, env: { ...process.env, DB_ENGINE: 'sqlite' } });
    const line = r.stdout.trim().split('\n').reverse().find((l) => l.startsWith('{'));
    assert.ok(line, r.stderr.slice(-500));
    assert.deepStrictEqual(JSON.parse(line), { wa: false, q: false, lb: false, tgStartAll: 'undefined', tgCtor: 'TelegramBot', globalDesc: 'undefined' });
});

test('mode SaaS: require() mendapat facade; tiap tenant punya salinan modul sendiri', () => {
    assert.strictEqual(wa.__tenantFacade, true);
    const a = scope.instanceExports(A, scope.WA_FILE);
    const b = scope.instanceExports(B, scope.WA_FILE);
    assert.notStrictEqual(a, b);
    assert.strictEqual(scope.instanceExports(A, scope.WA_FILE), a, 'salinan di-cache per tenant');
    const qA = scope.instanceExports(A, path.join(ROOT, 'services', 'whatsappOutboundQueue.js'));
    const qB = scope.instanceExports(B, path.join(ROOT, 'services', 'whatsappOutboundQueue.js'));
    assert.notStrictEqual(qA._state, qB._state, 'state antrean terpisah');
});

test('socket & status per tenant: setSock tenant A tidak terlihat dari tenant B', async () => {
    const sockA = fakeSock('62811110001');
    await runWithTenant(A, async () => {
        wa.setSock(sockA);
        assert.strictEqual(wa.getSock(), sockA);
        assert.strictEqual(global.whatsappStatus.connected, true);
        assert.strictEqual(global.whatsappStatus.phoneNumber, '62811110001');
        assert.strictEqual(global.whatsappSocket, sockA);
    });
    await runWithTenant(B, async () => {
        assert.strictEqual(wa.getSock(), null);
        assert.strictEqual(global.whatsappStatus.connected, false);
        assert.strictEqual(global.whatsappSocket, null);
        assert.strictEqual(wa.getWhatsAppStatus().connected, false);
    });
});

test('socket perute (modul lama via setSock): kirim memakai socket tenant aktif; tenant tanpa sesi ditolak', async () => {
    const sockA = scope.instanceExports(A, scope.WA_FILE).getSock();
    await runWithTenant(A, () => scope.routingSocket.sendMessage('62899@s.whatsapp.net', { text: 'tagihan A' }));
    assert.strictEqual(sockA.sent.at(-1).content.text, 'tagihan A');
    assert.strictEqual(sockA.sent.at(-1).tenant, A.id);
    await assert.rejects(
        () => runWithTenant(B, () => scope.routingSocket.sendMessage('62899@s.whatsapp.net', { text: 'tagihan B' })),
        (e) => e.code === 'WA_NOT_CONNECTED'
    );
    assert.ok(!sockA.sent.some((s) => s.content.text === 'tagihan B'), 'pesan tenant B tidak lewat nomor tenant A');
    // Modul lama (sendMessage, whatsapp-notifications) meneruskan socket perute ke antrean: antrean tenant A harus
    // tetap memegang socket asli A (bukan perute) agar status koneksi antrean akurat per tenant.
    await runWithTenant(A, async () => {
        require('../../config/sendMessage').setSock(scope.routingSocket);
        assert.strictEqual(require('../../services/whatsappOutboundQueue')._state.sock, sockA);
        assert.strictEqual(require('../../services/whatsappOutboundQueue').isConnected(), true);
    });
    await runWithTenant(B, async () => assert.strictEqual(require('../../services/whatsappOutboundQueue').isConnected(), false));
});

test('tanpa konteks tenant: global & facade mengarah ke tenant default', async () => {
    scope._setDefaultTenant(A);
    try {
        assert.strictEqual(global.whatsappStatus.phoneNumber, '62811110001');
        assert.ok(wa.getSock());
    } finally {
        scope._setDefaultTenant(null);
    }
});

test('event Baileys diproses dalam konteks tenant pemilik socket', async () => {
    const sock = fakeSock('62822220002');
    scope.bindSocketEvents(sock, B);
    const seen = await new Promise((resolve) => {
        sock.ev.on('messages.upsert', () => resolve(getCurrentTenantId()));
        runWithTenant(A, () => sock.ev.emit('messages.upsert', { messages: [], type: 'notify' }));
    });
    assert.strictEqual(seen, B.id);
});

test('buffer log WhatsApp & folder sesi terpisah per tenant', async () => {
    const lb = require('../../services/waLogBuffer');
    await runWithTenant(A, () => lb.push('warn', 'log rahasia tenant A 6281234567890'));
    const linesB = await runWithTenant(B, () => lb.recent(200));
    assert.ok(!linesB.some((l) => l.text.includes('tenant A')));
    const linesA = await runWithTenant(A, () => lb.recent(200));
    assert.ok(linesA.some((l) => l.text.includes('tenant A')));
    const dirA = scope.sessionDirFor(A);
    const dirB = scope.sessionDirFor(B);
    assert.strictEqual(dirA, path.join(storageRoot, A.id, 'whatsapp-session'));
    assert.notStrictEqual(dirA, dirB);
    assert.strictEqual(scope.hasSession(A), false);
});

test('guard: salinan tenant A menolak pengiriman dari konteks tenant B', async () => {
    const guard = require('../../services/saas/waTenantGuard');
    await runWithTenant(A, () => guard.assertMaySend(A));
    await assert.rejects(() => runWithTenant(B, () => guard.assertMaySend(A)), (e) => e.code === 'WA_TENANT_MISMATCH');
});

test('Telegram: bot per tenant (objek & state terpisah)', async () => {
    const tg = require('../../config/telegramBot');
    assert.strictEqual(typeof tg.startAll, 'function');
    const ta = await runWithTenant(A, () => tg.tenant);
    const tb = await runWithTenant(B, () => tg.tenant);
    assert.strictEqual(ta.id, A.id);
    assert.strictEqual(tb.id, B.id);
    assert.strictEqual(await runWithTenant(B, () => tg.isActive()), false);
    assert.strictEqual(tg._tenantBots.size >= 2, true);
});
