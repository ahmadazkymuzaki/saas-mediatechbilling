'use strict';

/**
 * Kesehatan server untuk panel superadmin (host bersama semua workspace): CPU/RAM/disk/heap/uptime,
 * pool PostgreSQL, ukuran DB per schema, tabel terbesar, status worker, sesi WhatsApp per workspace,
 * serta pembersihan retensi log. Hanya untuk platform — metrik host tidak pernah ditampilkan ke tenant.
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const { runAsPlatform } = require('../tenantContext');

const ROOT = path.resolve(__dirname, '..', '..');

function pg() {
    return require('../pgPool');
}

let lastCpu = null;
/** Persentase CPU dari selisih dua sampel os.cpus() (tanpa blocking). */
function cpuPercent() {
    const now = os.cpus().reduce((acc, c) => {
        const t = c.times;
        acc.idle += t.idle;
        acc.total += t.user + t.nice + t.sys + t.idle + t.irq;
        return acc;
    }, { idle: 0, total: 0 });
    const prev = lastCpu;
    lastCpu = now;
    if (!prev || now.total === prev.total) return null;
    return Math.max(0, Math.min(100, Math.round((1 - (now.idle - prev.idle) / (now.total - prev.total)) * 100)));
}
cpuPercent();

function diskUsage() {
    try {
        if (typeof fs.statfsSync !== 'function') return null;
        const s = fs.statfsSync(ROOT);
        const total = s.blocks * s.bsize;
        const free = s.bavail * s.bsize;
        return { total, free, used: total - free, percent: total ? Math.round(((total - free) / total) * 100) : null };
    } catch (_) {
        return null;
    }
}

function host() {
    const mem = process.memoryUsage();
    const total = os.totalmem();
    const free = os.freemem();
    return {
        hostname: os.hostname(),
        platform: `${os.type()} ${os.release()} (${os.arch()})`,
        node: process.version,
        cpus: os.cpus().length,
        cpuModel: (os.cpus()[0] || {}).model || '-',
        cpuPercent: cpuPercent(),
        load: os.platform() === 'win32' ? null : os.loadavg().map((x) => Math.round(x * 100) / 100),
        memory: { total, free, used: total - free, percent: Math.round(((total - free) / total) * 100) },
        process: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, external: mem.external, uptime: Math.round(process.uptime()), pid: process.pid },
        osUptime: Math.round(os.uptime()),
        disk: diskUsage(),
    };
}

async function database() {
    const db = pg();
    return runAsPlatform(async () => {
        const [size, schemas, tables, conns, version] = await Promise.all([
            db.query('SELECT pg_database_size(current_database())::bigint AS bytes, current_database() AS name'),
            db.query(
                `SELECT n.nspname AS schema, COALESCE(sum(pg_total_relation_size(c.oid)), 0)::bigint AS bytes, count(*) FILTER (WHERE c.relkind = 'r')::int AS tables
                   FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE n.nspname IN ('public', 'gis', 'logs') AND c.relkind IN ('r', 'm')
                  GROUP BY n.nspname ORDER BY bytes DESC`
            ),
            db.query(
                `SELECT n.nspname AS schema, c.relname AS table, pg_total_relation_size(c.oid)::bigint AS bytes, c.reltuples::bigint AS rows_est
                   FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE n.nspname IN ('public', 'gis', 'logs') AND c.relkind = 'r'
                  ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 10`
            ),
            db.query("SELECT state, count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() GROUP BY state"),
            db.query("SELECT current_setting('server_version') AS v"),
        ]);
        let pool = null;
        try { pool = db.stats(); } catch (_) { /* opsional */ }
        return {
            name: size.rows[0].name,
            bytes: Number(size.rows[0].bytes),
            version: version.rows[0].v,
            schemas: schemas.rows.map((r) => ({ ...r, bytes: Number(r.bytes) })),
            topTables: tables.rows.map((r) => ({ ...r, bytes: Number(r.bytes), rows_est: Math.max(0, Number(r.rows_est)) })),
            connections: conns.rows.map((r) => ({ state: r.state || 'lainnya', n: r.n })),
            pool,
        };
    });
}

function workers() {
    let orch = null;
    try { orch = require('./saasWorkerOrchestrator').status(); } catch (_) { /* opsional */ }
    let wa = [];
    try { wa = require('./tenantModuleScope').sessionSummary(); } catch (_) { /* opsional */ }
    let broadcast = null;
    try { broadcast = { delayMs: require('./broadcastService').DELAY_MS }; } catch (_) { /* opsional */ }
    return { orchestrator: orch, whatsapp: wa, broadcast };
}

async function snapshot() {
    const [db] = await Promise.all([database()]);
    return { at: new Date(), host: host(), db, workers: workers() };
}

// ===== Retensi log =====
/**
 * Daftar tertutup tabel log yang boleh dibersihkan (schema, tabel, kolom waktu, minimal hari disimpan).
 * Log audit (tenant & platform) selalu disimpan minimal 365 hari. Tabel lain tidak pernah disentuh.
 */
const RETENTION_TARGETS = [
    ['logs', 'login_history', 'created_at', 30],
    ['logs', 'admin_notifications', 'created_at', 30],
    ['logs', 'user_notifications', 'created_at', 30],
    ['logs', 'audit_logs', 'created_at', 365],
    ['public', 'saas_audit_logs', 'created_at', 365],
];

async function retentionCandidates(days) {
    const db = pg();
    return runAsPlatform(async () => {
        const out = [];
        for (const [s, t, col, minKeep] of RETENTION_TARGETS) {
            const exists = await db.query('SELECT to_regclass($1) AS r', [`"${s}"."${t}"`]);
            if (!exists.rows[0].r) continue;
            const keep = Math.max(days, minKeep);
            const n = await db.query(`SELECT count(*)::bigint AS n FROM "${s}"."${t}" WHERE "${col}" < now() - make_interval(days => $1::int)`, [keep]);
            out.push({ schema: s, table: t, column: col, keepDays: keep, rows: Number(n.rows[0].n) });
        }
        return out.sort((a, b) => b.rows - a.rows);
    });
}

/** Hapus baris log lebih tua dari N hari (≥ 30; audit log platform minimal 365 hari). */
async function runRetention(days) {
    const d = Number(days);
    if (!Number.isInteger(d) || d < 30 || d > 3650) throw Object.assign(new Error('Retensi 30–3650 hari'), { status: 422 });
    const list = await retentionCandidates(d);
    const db = pg();
    const deleted = {};
    for (const x of list) {
        if (!x.rows) continue;
        const r = await runAsPlatform(() =>
            db.query(`DELETE FROM "${x.schema}"."${x.table}" WHERE "${x.column}" < now() - make_interval(days => $1::int)`, [x.keepDays])
        );
        if (r.rowCount) deleted[`${x.schema}.${x.table}`] = r.rowCount;
    }
    return deleted;
}

/** Bersihkan cache aplikasi (cacheManager global) — dipindah dari /admin/cache yang kini khusus platform. */
function flushAppCache() {
    try {
        const cm = require('../../config/cacheManager');
        const before = typeof cm.getStats === 'function' ? cm.getStats() : null;
        cm.clear();
        return { ok: true, before };
    } catch (err) {
        return { ok: false, error: err.message };
    }
}

module.exports = { snapshot, host, database, workers, retentionCandidates, runRetention, flushAppCache };
