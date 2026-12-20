'use strict';

/**
 * Instance modul per tenant untuk integrasi WhatsApp (mode SaaS, DB_ENGINE=postgres).
 *
 * config/whatsapp.js, services/whatsappOutboundQueue.js, dan services/waLogBuffer.js menyimpan state koneksi di
 * variabel modul (socket Baileys, timer reconnect, antrean, buffer log). Daripada menulis ulang ±7.000 baris,
 * setiap tenant mendapat SALINAN modul tersendiri (dikompilasi ulang dari file yang sama):
 *
 *  - state modul (sock, timer, cache, antrean) terisolasi per tenant;
 *  - require() di dalam salinan ke modul ber-scope lain mengembalikan salinan milik tenant yang sama;
 *  - `global.whatsappStatus / whatsappSocket / getWhatsAppSocket` di dalam salinan ditulis ke slot tenant;
 *  - require() biasa dari modul lain mendapat FACADE yang meneruskan panggilan ke salinan tenant aktif
 *    (konteks AsyncLocalStorage), atau ke tenant default bila tidak ada konteks (worker lama).
 *
 * Mode lama (SQLite): exportFor() mengembalikan export asli apa adanya — perilaku tidak berubah.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { getCurrentTenant, runWithTenant, UUID_RE } = require('../tenantContext');

const ROOT = path.resolve(__dirname, '..', '..');
const SCOPED = new Set([
    path.join(ROOT, 'config', 'whatsapp.js'),
    path.join(ROOT, 'services', 'whatsappOutboundQueue.js'),
    path.join(ROOT, 'services', 'waLogBuffer.js'),
]);
const WA_FILE = path.join(ROOT, 'config', 'whatsapp.js');
const GLOBAL_KEYS = new Set(['whatsappStatus', 'whatsappSocket', 'getWhatsAppSocket']);

const tenants = new Map(); // tenantId → { tenant, modules: Map<filename, Module>, globals: {} }
const legacyGlobals = {};
let defaultTenant = null; // { id, slug } setelah resolveDefaultTenant()
let globalsInstalled = false;

function isPostgres() {
    return require('../../config/tenantMode').isPostgres();
}

function disconnectedStatus() {
    return {
        connected: false, qrCode: null, qrDataUrl: null, phoneNumber: null, connectedSince: null,
        status: 'disconnected', state: 'DISCONNECTED', provider: 'baileys', lastError: null,
        lastStatusCode: null, reconnectAttempt: 0, nextRetryInMs: null, updatedAt: new Date().toISOString(),
    };
}

function tenantEntry(tenant) {
    if (!tenant || !UUID_RE.test(String(tenant.id))) throw new Error('Tenant tidak valid untuk instance WhatsApp');
    let entry = tenants.get(tenant.id);
    if (!entry) {
        entry = {
            tenant: Object.freeze({ id: tenant.id, slug: tenant.slug || null }),
            modules: new Map(),
            globals: { whatsappStatus: disconnectedStatus(), whatsappSocket: null, getWhatsAppSocket: () => null },
        };
        tenants.set(tenant.id, entry);
    }
    return entry;
}

function globalProxyFor(entry) {
    return new Proxy(globalThis, {
        get(target, prop) {
            if (GLOBAL_KEYS.has(prop)) return entry.globals[prop];
            return Reflect.get(target, prop);
        },
        set(target, prop, value) {
            if (GLOBAL_KEYS.has(prop)) entry.globals[prop] = value;
            else target[prop] = value;
            return true;
        },
    });
}

/** Export salinan modul `filename` milik tenant (dibuat saat pertama dibutuhkan). */
function instanceExports(tenant, filename) {
    const entry = tenantEntry(tenant);
    const existing = entry.modules.get(filename);
    if (existing) return existing.exports;
    const m = new Module(filename, module);
    m.filename = filename;
    m.paths = Module._nodeModulePaths(path.dirname(filename));
    m.tenantScope = entry.tenant;
    m.waGlobal = globalProxyFor(entry);
    m.require = function scopedRequire(id) {
        const resolved = Module._resolveFilename(id, m);
        if (SCOPED.has(resolved)) return instanceExports(entry.tenant, resolved);
        return Module.prototype.require.call(m, id);
    };
    entry.modules.set(filename, m); // sebelum kompilasi: aman untuk require melingkar
    const source = fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, '');
    try {
        // `global` lokal membayangi global asli hanya di dalam salinan ini (tanpa baris baru: nomor baris tetap)
        m._compile(`const global = module.waGlobal;${source}`, filename);
    } catch (err) {
        entry.modules.delete(filename);
        throw err;
    }
    m.loaded = true;
    return m.exports;
}

function contextTenant() {
    const t = getCurrentTenant();
    if (t && t.id) return t;
    return defaultTenant;
}

/** Tenant default (ISP existing) untuk kode tanpa konteks tenant. */
async function resolveDefaultTenant() {
    const slug = process.env.DEFAULT_TENANT_SLUG;
    if (!slug) return (defaultTenant = null);
    const row = await require('./tenantWebhook').findTenant(slug);
    defaultTenant = row ? Object.freeze({ id: row.id, slug: row.slug }) : null;
    return defaultTenant;
}

/**
 * Dipanggil di akhir setiap modul ber-scope: `module.exports = exportFor(module, {...})`.
 * Mode lama / salinan tenant → export asli. Modul utama di mode SaaS → facade per tenant.
 */
function exportFor(mod, exportsObj) {
    if (!isPostgres() || mod.tenantScope) return exportsObj;
    installGlobalAccessors();
    const filename = mod.filename;
    const target = () => {
        const t = contextTenant();
        return t ? instanceExports(t, filename) : exportsObj;
    };
    const facade = {};
    for (const key of Object.keys(exportsObj)) {
        if (typeof exportsObj[key] === 'function') {
            facade[key] = (...args) => target()[key](...args);
        } else {
            Object.defineProperty(facade, key, { enumerable: true, get: () => target()[key] });
        }
    }
    Object.defineProperty(facade, '__tenantFacade', { value: true });
    return facade;
}

/** global.whatsapp* di luar salinan modul → slot tenant aktif (atau tenant default). */
function installGlobalAccessors() {
    if (globalsInstalled) return;
    globalsInstalled = true;
    for (const key of GLOBAL_KEYS) {
        if (Object.prototype.hasOwnProperty.call(globalThis, key)) legacyGlobals[key] = globalThis[key];
        Object.defineProperty(globalThis, key, {
            configurable: true,
            get() {
                const t = contextTenant();
                if (t) return tenantEntry(t).globals[key];
                return legacyGlobals[key];
            },
            set(value) {
                legacyGlobals[key] = value; // penulisan dari kode lama (app.js) tanpa salinan tenant
            },
        });
    }
}

/**
 * Socket "perute" untuk modul lama yang menyimpan sock lewat setSock() (sendMessage, pppoe-monitor, dst.).
 * Setiap akses diteruskan ke socket tenant aktif; bila tenant belum terhubung, pemanggilan method gagal jelas.
 */
const routingSocket = new Proxy(
    {},
    {
        get(_target, prop) {
            if (prop === '__tenantRouting') return true;
            if (prop === 'then') return undefined; // bukan thenable
            const t = contextTenant();
            const sock = t && tenants.has(t.id) ? instanceExports(t, WA_FILE).getSock() : null;
            if (sock) {
                const v = sock[prop];
                return typeof v === 'function' ? v.bind(sock) : v;
            }
            if (prop === 'ev' || prop === 'user' || prop === 'ws') return undefined;
            return () => Promise.reject(Object.assign(new Error('WhatsApp tenant ini belum terhubung'), { code: 'WA_NOT_CONNECTED' }));
        },
    }
);

/** Event Baileys dari socket tenant selalu diproses dalam konteks tenant tersebut. */
function bindSocketEvents(sock, tenant) {
    if (!sock || !sock.ev || typeof sock.ev.on !== 'function' || sock.ev.__tenantBound) return sock;
    const originalOn = sock.ev.on.bind(sock.ev);
    sock.ev.on = (event, listener) => originalOn(event, (...args) => runWithTenant(tenant, () => listener(...args)));
    sock.ev.__tenantBound = true;
    return sock;
}

function sessionDirFor(tenant) {
    return require('./tenantStorage').ensureDir('whatsapp-session', { tenant });
}

function hasSession(tenant) {
    try {
        return fs.existsSync(path.join(require('./tenantStorage').resolvePath('whatsapp-session', { tenant }), 'creds.json'));
    } catch (_) {
        return false;
    }
}

/**
 * Startup mode SaaS: sambungkan WhatsApp setiap tenant aktif yang SUDAH punya sesi (creds.json).
 * Tenant tanpa sesi tidak dibuka socketnya (QR dibuat saat admin tenant menekan "Hubungkan").
 */
async function startAll() {
    await resolveDefaultTenant().catch(() => null);
    const orchestrator = require('./saasWorkerOrchestrator');
    const list = await orchestrator.listRunnableTenants({ force: true });
    const started = [];
    for (const t of list) {
        if (!hasSession(t)) continue;
        await runWithTenant(t, async () => {
            if (!(await require('../quotaGuardService').hasFeature('whatsapp_bot'))) return false; // fitur paket
            await require('../../config/settingsManager').ensureTenantSettings(t.id);
            await instanceExports(t, WA_FILE).connectToWhatsApp();
            return true;
        }).then((ok) => ok && started.push(t.slug)).catch((err) => {
            require('../../config/logger').error(`[WA-TENANT] Gagal menyambung WhatsApp tenant ${t.slug}: ${err.message}`);
        });
    }
    require('../../config/logger').info(`[WA-TENANT] Sesi WhatsApp disambungkan untuk ${started.length} tenant`);
    return started;
}

/** Jalankan fn untuk setiap tenant yang sudah punya salinan WhatsApp (dalam konteks tenant itu). */
async function forEachStartedTenant(fn) {
    const out = [];
    for (const entry of tenants.values()) {
        if (!entry.modules.has(WA_FILE)) continue;
        out.push(await runWithTenant(entry.tenant, () => fn(entry.tenant, entry.modules.get(WA_FILE).exports)));
    }
    return out;
}

/** Ringkasan sesi WA per tenant untuk panel kesehatan platform (nomor disamarkan). */
function sessionSummary() {
    const mask = (p) => (p ? String(p).replace(/^(\d{4})\d+(\d{3})$/, '$1•••$2') : null);
    const out = [];
    for (const entry of tenants.values()) {
        const s = entry.globals.whatsappStatus || {};
        out.push({ tenantId: entry.tenant.id, slug: entry.tenant.slug, connected: Boolean(s.connected), status: s.status || 'disconnected', phone: mask(s.phoneNumber), updatedAt: s.updatedAt || null });
    }
    if (defaultTenant && !tenants.has(defaultTenant.id)) {
        const s = legacyGlobals.whatsappStatus || global.whatsappStatus || {};
        out.push({ tenantId: defaultTenant.id, slug: defaultTenant.slug, connected: Boolean(s.connected), status: s.status || 'disconnected', phone: mask(s.phoneNumber), updatedAt: s.updatedAt || null, main: true });
    }
    return out;
}

module.exports = {
    sessionSummary,
    exportFor,
    instanceExports,
    routingSocket,
    bindSocketEvents,
    sessionDirFor,
    hasSession,
    startAll,
    forEachStartedTenant,
    resolveDefaultTenant,
    contextTenant,
    WA_FILE,
    _tenants: tenants,
    _setDefaultTenant: (t) => {
        defaultTenant = t ? Object.freeze({ id: t.id, slug: t.slug || null }) : null;
    },
};
