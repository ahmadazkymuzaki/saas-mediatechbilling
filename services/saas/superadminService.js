'use strict';

/**
 * Query & aksi panel superadmin platform. Semua akses lintas tenant lewat runAsPlatform();
 * pemakaian kuota per tenant dihitung dengan definisi yang sama dengan quotaGuardService (runWithTenant).
 */
const { runAsPlatform, runWithTenant } = require('../tenantContext');
const platformAuth = require('./platformAuthService');

const LIMIT_KEYS = ['max_customers', 'max_routers', 'max_olts', 'max_aps', 'max_admins'];

function pg() {
    return require('../pgPool');
}

function graceDays() {
    return require('./platformPolicy').graceDays();
}

/** Ekspresi SQL status efektif (selaras dengan tenantResolver.effectiveStatus). Parameter $1 = grace days. */
const EFFECTIVE_SQL = `CASE
    WHEN t.status = 'trial' AND t.trial_ends_at IS NOT NULL AND t.trial_ends_at < now() THEN 'expired'
    WHEN t.status = 'active' AND t.current_period_end IS NOT NULL AND t.current_period_end + make_interval(days => $1::int) < now() THEN 'expired'
    ELSE t.status END`;

function invalidate(tenantId) {
    try { require('../../middleware/tenantResolver').invalidate(); } catch (_) { /* opsional */ }
    try { require('../quotaGuardService').invalidate(tenantId); } catch (_) { /* opsional */ }
    try { require('./saasWorkerOrchestrator')._resetTenantCache(); } catch (_) { /* opsional */ }
}

async function overview() {
    const db = pg();
    return runAsPlatform(async () => {
        const g = graceDays();
        const counts = await db.query(
            `SELECT ${EFFECTIVE_SQL} AS s, count(*)::int AS n FROM public.tenants t GROUP BY 1`, [g]
        );
        const byStatus = { trial: 0, active: 0, suspended: 0, expired: 0, cancelled: 0 };
        for (const r of counts.rows) byStatus[r.s] = (byStatus[r.s] || 0) + r.n;
        const mrr = await db.query(
            `SELECT COALESCE(sum(CASE WHEN t.billing_cycle = 'yearly' THEN p.price_yearly / 12 ELSE p.price_monthly END), 0)::numeric AS mrr
               FROM public.tenants t JOIN public.saas_plans p ON p.id = t.plan_id
              WHERE NOT t.is_default AND (${EFFECTIVE_SQL}) = 'active'`, [g]
        );
        const customers = await db.query(
            "SELECT count(*)::int AS n FROM customers WHERE COALESCE(status, '') NOT IN ('terminated', 'deleted', 'cancelled')"
        );
        const growth = await db.query(
            `SELECT to_char(m, 'YYYY-MM') AS month, COALESCE(x.n, 0)::int AS n
               FROM generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') m
               LEFT JOIN (SELECT date_trunc('month', created_at) AS mm, count(*) AS n FROM public.tenants GROUP BY 1) x ON x.mm = m
              ORDER BY m`
        );
        const revenue = await db.query(
            `SELECT to_char(m, 'YYYY-MM') AS month, COALESCE(x.total, 0)::numeric AS total
               FROM generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') m
               LEFT JOIN (SELECT date_trunc('month', paid_at) AS mm, sum(amount) AS total FROM public.saas_invoices WHERE status = 'paid' GROUP BY 1) x ON x.mm = m
              ORDER BY m`
        );
        const pendingApprovals = await db.query("SELECT count(*)::int AS n FROM public.saas_invoices WHERE status = 'waiting_approval'");
        const m = Number(mrr.rows[0].mrr) || 0;
        return {
            total: Object.values(byStatus).reduce((a, b) => a + b, 0),
            byStatus,
            mrr: Math.round(m),
            arr: Math.round(m * 12),
            totalCustomers: customers.rows[0].n,
            growth: growth.rows.map((r) => ({ month: r.month, value: r.n })),
            revenue: revenue.rows.map((r) => ({ month: r.month, value: Math.round(Number(r.total)) })),
            pendingApprovals: pendingApprovals.rows[0].n,
        };
    });
}

function systemStatus() {
    const s = { pool: null, workers: null };
    try { s.pool = pg().stats(); } catch (_) { /* opsional */ }
    try { s.workers = require('./saasWorkerOrchestrator').status(); } catch (_) { /* opsional */ }
    return s;
}

async function listTenants({ status = '', q = '', limit = 100, offset = 0 } = {}) {
    const db = pg();
    const r = await runAsPlatform(() =>
        db.query(
            `SELECT * FROM (
                SELECT t.id, t.slug, t.name, t.owner_name, t.owner_email, t.status, t.is_default, t.created_at,
                       t.trial_ends_at, t.current_period_end, t.billing_cycle, p.name AS plan_name, p.code AS plan_code,
                       ${EFFECTIVE_SQL} AS effective_status,
                       (SELECT count(*) FROM customers c WHERE c.tenant_id = t.id)::int AS customers
                  FROM public.tenants t LEFT JOIN public.saas_plans p ON p.id = t.plan_id
             ) x
             WHERE ($2 = '' OR x.effective_status = $2)
               AND ($3 = '' OR x.name ILIKE '%' || $3 || '%' OR x.slug ILIKE '%' || $3 || '%' OR x.owner_email ILIKE '%' || $3 || '%')
             ORDER BY x.created_at DESC LIMIT $4 OFFSET $5`,
            [graceDays(), String(status || ''), String(q || '').slice(0, 80).replace(/[%_\\]/g, (c) => `\\${c}`), Math.min(500, limit), Math.max(0, offset)]
        )
    );
    return r.rows;
}

async function getTenant(id) {
    const db = pg();
    const r = await runAsPlatform(() =>
        db.query(
            `SELECT t.*, ${EFFECTIVE_SQL} AS effective_status, p.name AS plan_name, p.code AS plan_code
               FROM public.tenants t LEFT JOIN public.saas_plans p ON p.id = t.plan_id WHERE t.id = $2`,
            [graceDays(), id]
        )
    );
    return r.rows[0] || null;
}

async function tenantDetail(id) {
    const tenant = await getTenant(id);
    if (!tenant) return null;
    const quota = require('../quotaGuardService');
    const usage = await runWithTenant({ id: tenant.id, slug: tenant.slug }, async () => {
        const ent = await quota.getEntitlements(tenant.id);
        const out = [];
        for (const [key, def] of Object.entries(quota.RESOURCES)) {
            let used = null;
            try { used = await quota.usage(key); } catch (_) { used = null; }
            out.push({ key, label: def.label, used, limit: ent ? ent.limits[def.limitKey] : null, limitKey: def.limitKey });
        }
        return { resources: out, features: ent ? ent.features : {}, unlimited: ent ? ent.unlimited : false };
    });
    const db = pg();
    const [invoices, domains, audit, owner] = await runAsPlatform(() =>
        Promise.all([
            db.query(
                `SELECT i.*, p.name AS plan_name FROM public.saas_invoices i LEFT JOIN public.saas_plans p ON p.id = i.plan_id
                  WHERE i.tenant_id = $1 ORDER BY i.created_at DESC LIMIT 20`, [id]
            ),
            db.query('SELECT id, domain, kind, verified_at FROM public.tenant_domains WHERE tenant_id = $1 ORDER BY created_at', [id]),
            db.query('SELECT actor_type, actor_id, action, target, detail, created_at FROM public.saas_audit_logs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 30', [id]),
            ownerAdmin(id),
        ])
    );
    return { tenant, usage, invoices: invoices.rows, domains: domains.rows, audit: audit.rows, owner };
}

/** Akun pemilik: admin super_admin aktif paling awal (fallback admin pertama). */
async function ownerAdmin(tenantId) {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT id, username, email FROM admins WHERE tenant_id = $1 AND lower(COALESCE(role, 'admin')) <> 'noc'
              ORDER BY (role = 'super_admin') DESC, COALESCE(is_active, 1) DESC, id LIMIT 1`,
            [tenantId]
        )
    );
    return r.rows[0] || null;
}

async function audited(actor, tenantId, action, detail, fn) {
    const res = await fn();
    await platformAuth.auditPlatform({ actorType: 'superadmin', actorId: actor.id, tenantId, action, detail, ip: actor.ip, userAgent: actor.userAgent });
    invalidate(tenantId);
    return res;
}

async function setPlan(actor, tenantId, { planId, billingCycle }) {
    const cycle = billingCycle === 'yearly' ? 'yearly' : 'monthly';
    return audited(actor, tenantId, 'tenant.plan_changed', { planId, cycle }, async () => {
        const r = await runAsPlatform(() =>
            pg().query(
                `UPDATE public.tenants SET plan_id = (SELECT id FROM public.saas_plans WHERE id = $2), billing_cycle = $3, updated_at = now()
                  WHERE id = $1 AND EXISTS (SELECT 1 FROM public.saas_plans WHERE id = $2) RETURNING id`,
                [tenantId, Number(planId), cycle]
            )
        );
        if (!r.rows[0]) throw Object.assign(new Error('Paket tidak ditemukan'), { status: 422 });
    });
}

/** values: { max_customers: '' | 'unlimited' | angka, ..., features: { key: 'inherit'|'on'|'off' } } */
function buildCustomQuota(values = {}) {
    const out = {};
    for (const k of LIMIT_KEYS) {
        const v = String(values[k] === undefined ? '' : values[k]).trim().toLowerCase();
        if (v === '') continue;
        if (v === 'unlimited' || v === '∞') out[k] = null;
        else {
            const n = Number(v);
            if (!Number.isInteger(n) || n < 0 || n > 10000000) throw Object.assign(new Error(`Nilai ${k} tidak valid`), { status: 422 });
            out[k] = n;
        }
    }
    const feats = {};
    for (const [k, v] of Object.entries(values.features || {})) {
        if (v === 'on') feats[k] = true;
        else if (v === 'off') feats[k] = false;
    }
    if (Object.keys(feats).length) out.features = feats;
    return out;
}

async function setCustomQuota(actor, tenantId, values) {
    const custom = buildCustomQuota(values);
    const before = await getTenant(tenantId);
    return audited(actor, tenantId, 'tenant.quota_changed', { before: (before && before.custom_quota) || {}, after: custom }, () =>
        runAsPlatform(() => pg().query('UPDATE public.tenants SET custom_quota = $2::jsonb, updated_at = now() WHERE id = $1', [tenantId, JSON.stringify(custom)]))
    );
}

/** Perpanjang masa aktif N hari (trial → ujung trial; aktif → ujung periode). */
async function extend(actor, tenantId, days) {
    const d = Number(days);
    if (!Number.isInteger(d) || d < 1 || d > 3660) throw Object.assign(new Error('Jumlah hari 1–3660'), { status: 422 });
    return audited(actor, tenantId, 'tenant.extended', { days: d }, () =>
        runAsPlatform(() =>
            pg().query(
                `UPDATE public.tenants SET
                    trial_ends_at = CASE WHEN status = 'trial' THEN GREATEST(COALESCE(trial_ends_at, now()), now()) + make_interval(days => $2::int) ELSE trial_ends_at END,
                    current_period_end = CASE WHEN status <> 'trial' THEN GREATEST(COALESCE(current_period_end, now()), now()) + make_interval(days => $2::int) ELSE current_period_end END,
                    status = CASE WHEN status IN ('suspended', 'expired') THEN 'active' ELSE status END,
                    suspended_at = CASE WHEN status IN ('suspended', 'expired') THEN NULL ELSE suspended_at END,
                    suspend_reason = CASE WHEN status IN ('suspended', 'expired') THEN NULL ELSE suspend_reason END,
                    updated_at = now()
                  WHERE id = $1`,
                [tenantId, d]
            )
        )
    );
}

async function suspend(actor, tenantId, reason) {
    const t = await getTenant(tenantId);
    if (!t) throw Object.assign(new Error('Workspace tidak ditemukan'), { status: 404 });
    if (t.is_default) throw Object.assign(new Error('Workspace utama tidak dapat ditangguhkan dari panel'), { status: 409 });
    const why = String(reason || '').trim().slice(0, 200) || 'Ditangguhkan oleh admin platform';
    return audited(actor, tenantId, 'tenant.suspended', { reason: why }, () =>
        runAsPlatform(() =>
            pg().query("UPDATE public.tenants SET status = 'suspended', suspended_at = now(), suspend_reason = $2, updated_at = now() WHERE id = $1", [tenantId, why])
        )
    );
}

async function unsuspend(actor, tenantId) {
    return audited(actor, tenantId, 'tenant.unsuspended', {}, () =>
        runAsPlatform(() =>
            pg().query(
                `UPDATE public.tenants SET status = CASE WHEN plan_id IS NOT NULL AND current_period_end IS NOT NULL THEN 'active'
                        WHEN trial_ends_at IS NOT NULL THEN 'trial' ELSE 'active' END,
                        suspended_at = NULL, suspend_reason = NULL, updated_at = now()
                  WHERE id = $1 AND status = 'suspended'`,
                [tenantId]
            )
        )
    );
}

/**
 * Hapus permanen workspace UJI COBA (bukan workspace utama, belum pernah membayar). Konfirmasi wajib berupa slug.
 * Semua baris ber-tenant_id dihapus dalam satu transaksi (urutan FK diselesaikan bertahap lewat SAVEPOINT);
 * gagal di tengah → rollback penuh. File unggahan di storage/tenants/<id> tidak disentuh (dibersihkan manual).
 */
async function deleteTrialWorkspace(actor, tenantId, confirmSlug) {
    const t = await getTenant(tenantId);
    if (!t) throw Object.assign(new Error('Workspace tidak ditemukan'), { status: 404 });
    if (t.is_default) throw Object.assign(new Error('Workspace utama tidak dapat dihapus'), { status: 409 });
    if (t.status !== 'trial') throw Object.assign(new Error('Hanya workspace berstatus uji coba yang dapat dihapus. Tangguhkan workspace berbayar.'), { status: 409 });
    if (String(confirmSlug || '').trim().toLowerCase() !== t.slug) throw Object.assign(new Error(`Konfirmasi tidak cocok. Ketik "${t.slug}" untuk menghapus.`), { status: 422 });
    const db = pg();
    const counts = await runAsPlatform(() =>
        db.transaction(async (tx) => {
            const lock = await tx.query("SELECT id FROM public.tenants WHERE id = $1 AND status = 'trial' AND NOT is_default FOR UPDATE", [tenantId]);
            if (!lock.rows[0]) throw Object.assign(new Error('Status workspace berubah; muat ulang halaman'), { status: 409 });
            const paid = await tx.query("SELECT count(*)::int AS n FROM public.saas_invoices WHERE tenant_id = $1 AND status = 'paid'", [tenantId]);
            if (paid.rows[0].n > 0) throw Object.assign(new Error('Workspace ini memiliki riwayat pembayaran; tidak dapat dihapus'), { status: 409 });
            const tables = await tx.query(
                `SELECT c.table_schema AS s, c.table_name AS t FROM information_schema.columns c
                   JOIN information_schema.tables x ON x.table_schema = c.table_schema AND x.table_name = c.table_name
                  WHERE c.column_name = 'tenant_id' AND x.table_type = 'BASE TABLE'
                    AND c.table_schema IN ('public', 'gis', 'logs') AND NOT (c.table_schema = 'public' AND c.table_name IN ('tenants', 'saas_audit_logs'))`
            );
            let pending = tables.rows.map((r) => `"${r.s}"."${r.t}"`);
            const deleted = {};
            for (let pass = 0; pending.length && pass < 12; pass += 1) {
                const retry = [];
                for (const name of pending) {
                    try {
                        const n = await db.transaction(async (sp) => (await sp.query(`DELETE FROM ${name} WHERE tenant_id = $1`, [tenantId])).rowCount);
                        if (n) deleted[name] = n;
                    } catch (err) {
                        if ((err.pgCode || err.code) !== '23503') throw err; // hanya pelanggaran FK yang dicoba ulang
                        retry.push(name);
                    }
                }
                if (retry.length === pending.length) throw new Error(`Urutan hapus tidak terselesaikan: ${retry.slice(0, 5).join(', ')}`);
                pending = retry;
            }
            if (pending.length) throw new Error('Penghapusan data workspace tidak tuntas');
            await tx.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
            return deleted;
        })
    );
    await platformAuth.auditPlatform({
        actorType: 'superadmin', actorId: actor.id, tenantId: null, action: 'tenant.deleted', target: `${t.slug} (${t.id})`,
        detail: { name: t.name, owner_email: t.owner_email, rows: counts }, ip: actor.ip, userAgent: actor.userAgent,
    });
    invalidate(tenantId);
    return { slug: t.slug, rows: Object.values(counts).reduce((a, b) => a + b, 0) };
}

// ===== Paket =====
async function listAllPlans() {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT p.*, (SELECT count(*) FROM public.tenants t WHERE t.plan_id = p.id)::int AS tenants
               FROM public.saas_plans p ORDER BY p.sort_order, p.price_monthly`
        )
    );
    return r.rows;
}

function parsePlan(body = {}, premiumKeys = []) {
    const s = (k, max = 200) => String(body[k] === undefined ? '' : body[k]).trim().slice(0, max);
    const code = s('code', 40).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,38}$/.test(code)) throw Object.assign(new Error('Kode paket: huruf kecil/angka/strip, 2–39 karakter'), { status: 422 });
    const name = s('name', 80);
    if (!name) throw Object.assign(new Error('Nama paket wajib diisi'), { status: 422 });
    const money = (k) => {
        const n = Number(s(k) || 0);
        if (!Number.isFinite(n) || n < 0 || n > 1e10) throw Object.assign(new Error(`Harga ${k} tidak valid`), { status: 422 });
        return Math.round(n);
    };
    const lim = (k) => {
        const v = s(k).toLowerCase();
        if (v === '' || v === 'unlimited') return null;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0) throw Object.assign(new Error(`Batas ${k} tidak valid`), { status: 422 });
        return n;
    };
    const features = {};
    for (const k of premiumKeys) features[k] = body[`feature_${k}`] === '1';
    if (body.feature_priority_support === '1') features.priority_support = true;
    const trial = Number(s('trial_days') || 14);
    return {
        code, name, tagline: s('tagline', 160), description: s('description', 1000),
        price_monthly: money('price_monthly'), price_yearly: money('price_yearly'),
        max_customers: lim('max_customers'), max_routers: lim('max_routers'), max_olts: lim('max_olts'), max_aps: lim('max_aps'), max_admins: lim('max_admins'),
        features, trial_days: Number.isInteger(trial) && trial >= 0 && trial <= 90 ? trial : 14,
        is_active: body.is_active === '1', is_public: body.is_public === '1', is_popular: body.is_popular === '1',
        sort_order: Number.parseInt(s('sort_order') || '0', 10) || 0,
    };
}

async function savePlan(actor, id, body) {
    const premium = Object.keys(require('../quotaGuardService').PREMIUM_FEATURES);
    const p = parsePlan(body, premium);
    const cols = ['code', 'name', 'tagline', 'description', 'price_monthly', 'price_yearly', 'max_customers', 'max_routers', 'max_olts', 'max_aps', 'max_admins', 'features', 'trial_days', 'is_active', 'is_public', 'is_popular', 'sort_order'];
    const vals = cols.map((c) => (c === 'features' ? JSON.stringify(p.features) : p[c]));
    try {
        const r = await runAsPlatform(() =>
            id
                ? pg().query(
                    `UPDATE public.saas_plans SET ${cols.map((c, i) => `${c} = $${i + 2}${c === 'features' ? '::jsonb' : ''}`).join(', ')}, updated_at = now() WHERE id = $1 RETURNING id`,
                    [id, ...vals]
                )
                : pg().query(
                    `INSERT INTO public.saas_plans (${cols.join(', ')}) VALUES (${cols.map((c, i) => `$${i + 1}${c === 'features' ? '::jsonb' : ''}`).join(', ')}) RETURNING id`,
                    vals
                )
        );
        if (!r.rows[0]) throw Object.assign(new Error('Paket tidak ditemukan'), { status: 404 });
        await platformAuth.auditPlatform({ actorType: 'superadmin', actorId: actor.id, action: id ? 'plan.updated' : 'plan.created', target: p.code, detail: p, ip: actor.ip });
        try { require('../quotaGuardService').invalidate(); } catch (_) { /* opsional */ }
        return Number(r.rows[0].id);
    } catch (err) {
        if ((err.pgCode || err.code) === '23505' || /duplicate|unique/i.test(err.message)) throw Object.assign(new Error('Kode paket sudah dipakai'), { status: 422 });
        throw err;
    }
}

async function getPlan(id) {
    const r = await runAsPlatform(() => pg().query('SELECT * FROM public.saas_plans WHERE id = $1', [id]));
    return r.rows[0] || null;
}

// ===== Invoice SaaS =====
async function listInvoices({ status = '', limit = 200 } = {}) {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT i.*, t.name AS tenant_name, t.slug AS tenant_slug, p.name AS plan_name
               FROM public.saas_invoices i JOIN public.tenants t ON t.id = i.tenant_id LEFT JOIN public.saas_plans p ON p.id = i.plan_id
              WHERE ($1 = '' OR i.status = $1)
              ORDER BY (i.status = 'waiting_approval') DESC, i.created_at DESC LIMIT $2`,
            [String(status || ''), Math.min(500, limit)]
        )
    );
    return r.rows;
}

module.exports = {
    overview,
    systemStatus,
    listTenants,
    getTenant,
    tenantDetail,
    ownerAdmin,
    setPlan,
    buildCustomQuota,
    setCustomQuota,
    extend,
    suspend,
    unsuspend,
    listAllPlans,
    getPlan,
    savePlan,
    listInvoices,
    deleteTrialWorkspace,
    LIMIT_KEYS,
    EFFECTIVE_SQL,
    graceDays,
};
