'use strict';

/**
 * Data ringkasan panel superadmin: KPI bisnis, Action Center, dan daftar workspace yang diperkaya
 * (kuota terpakai, aktivitas terakhir, kontak WA owner). Semua query lintas tenant via runAsPlatform().
 */
const { runAsPlatform } = require('../tenantContext');
const sa = require('./superadminService');

function pg() {
    return require('../pgPool');
}

function graceDays() {
    return require('./platformPolicy').graceDays();
}

/** 08xx / +62xx / 62xx → 62xx (untuk tautan wa.me). */
function waNumber(phone) {
    let p = String(phone || '').replace(/[^\d+]/g, '');
    if (p.startsWith('+')) p = p.slice(1);
    if (p.startsWith('0')) p = `62${p.slice(1)}`;
    return /^\d{8,15}$/.test(p) ? p : null;
}

function waLink(phone, text = '') {
    const n = waNumber(phone);
    return n ? `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}` : null;
}

async function kpis() {
    const db = pg();
    return runAsPlatform(async () => {
        const g = graceDays();
        const [devices, churn, ticketsOpen, trialConv] = await Promise.all([
            db.query(
                `SELECT (SELECT count(*) FROM routers)::int AS routers,
                        ((SELECT count(*) FROM olts) + (SELECT count(*) FROM olt_devices))::int AS olts,
                        (SELECT count(*) FROM access_points)::int AS aps`
            ),
            db.query(
                `SELECT count(*)::int AS n FROM public.tenants t
                  WHERE NOT t.is_default AND (${sa.EFFECTIVE_SQL}) IN ('trial', 'active')
                    AND (
                         (COALESCE(CASE WHEN t.status = 'trial' THEN t.trial_ends_at ELSE t.current_period_end END, now() + interval '1 year') < now() + interval '7 days'
                          AND NOT EXISTS (SELECT 1 FROM public.saas_invoices i WHERE i.tenant_id = t.id AND i.status IN ('pending', 'waiting_approval')))
                      OR COALESCE(t.last_active_at, t.created_at) < now() - interval '14 days'
                    )`,
                [g]
            ),
            db.query("SELECT count(*)::int AS n FROM public.saas_support_tickets WHERE status IN ('open', 'in_progress')"),
            db.query(
                `SELECT count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.saas_invoices i WHERE i.tenant_id = t.id AND i.status = 'paid'))::int AS converted,
                        count(*)::int AS total
                   FROM public.tenants t WHERE NOT t.is_default AND t.created_at > now() - interval '180 days'`
            ),
        ]);
        return {
            devices: devices.rows[0],
            churnRisk: churn.rows[0].n,
            openTickets: ticketsOpen.rows[0].n,
            conversion: trialConv.rows[0],
        };
    });
}

async function actionCenter() {
    const db = pg();
    return runAsPlatform(async () => {
        const [approvals, expiring, domains, tickets] = await Promise.all([
            db.query(
                `SELECT i.id, i.invoice_number, i.amount, i.updated_at, t.name AS tenant_name, t.slug
                   FROM public.saas_invoices i JOIN public.tenants t ON t.id = i.tenant_id
                  WHERE i.status = 'waiting_approval' ORDER BY i.updated_at LIMIT 8`
            ),
            db.query(
                `SELECT t.id, t.name, t.slug, t.status, t.owner_name, t.owner_phone,
                        CASE WHEN t.status = 'trial' THEN t.trial_ends_at ELSE t.current_period_end END AS ends_at
                   FROM public.tenants t
                  WHERE NOT t.is_default AND t.status IN ('trial', 'active')
                    AND CASE WHEN t.status = 'trial' THEN t.trial_ends_at ELSE t.current_period_end END BETWEEN now() AND now() + interval '3 days'
                  ORDER BY ends_at LIMIT 10`
            ),
            db.query(
                `SELECT d.id, d.domain, d.verified_at, d.approved_at, d.dns_status, t.name AS tenant_name, t.id AS tenant_id
                   FROM public.tenant_domains d JOIN public.tenants t ON t.id = d.tenant_id
                  WHERE d.kind = 'custom' AND (d.verified_at IS NULL OR d.approved_at IS NULL)
                  ORDER BY d.created_at LIMIT 8`
            ),
            db.query(
                `SELECT k.id, k.ticket_number, k.subject, k.priority, k.status, k.updated_at, t.name AS tenant_name
                   FROM public.saas_support_tickets k JOIN public.tenants t ON t.id = k.tenant_id
                  WHERE k.status IN ('open', 'in_progress')
                  ORDER BY CASE k.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, k.updated_at LIMIT 8`
            ),
        ]);
        return {
            approvals: approvals.rows,
            expiring: expiring.rows.map((t) => ({
                ...t,
                wa: waLink(
                    t.owner_phone,
                    `Halo ${t.owner_name || ''}, masa ${t.status === 'trial' ? 'uji coba' : 'langganan'} workspace ${t.name} di MediaTech Billing akan berakhir pada ${new Date(t.ends_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' })}. Silakan perpanjang di menu Langganan & Kuota agar layanan tidak terhenti. Terima kasih.`
                ),
            })),
            domains: domains.rows,
            tickets: tickets.rows,
        };
    });
}

/** Daftar workspace untuk tabel utama: kuota terpakai vs batas efektif (paket + override). */
async function listWorkspaces({ status = '', q = '', plan = '', limit = 200 } = {}) {
    const db = pg();
    const r = await runAsPlatform(() =>
        db.query(
            `SELECT * FROM (
                SELECT t.id, t.slug, t.name, t.owner_name, t.owner_email, t.owner_phone, t.status, t.is_default, t.created_at,
                       t.trial_ends_at, t.current_period_end, t.billing_cycle, t.last_active_at, t.custom_quota,
                       p.name AS plan_name, p.code AS plan_code, p.max_customers, p.max_routers, p.max_olts,
                       ${sa.EFFECTIVE_SQL} AS effective_status,
                       (SELECT count(*) FROM customers c WHERE c.tenant_id = t.id AND COALESCE(c.status, '') NOT IN ('terminated', 'deleted', 'cancelled'))::int AS used_customers,
                       (SELECT count(*) FROM routers r WHERE r.tenant_id = t.id)::int AS used_routers,
                       ((SELECT count(*) FROM olts o WHERE o.tenant_id = t.id) + (SELECT count(*) FROM olt_devices od WHERE od.tenant_id = t.id))::int AS used_olts,
                       (SELECT d.domain FROM public.tenant_domains d WHERE d.tenant_id = t.id AND d.kind = 'custom' AND d.verified_at IS NOT NULL
                         ORDER BY d.is_primary DESC, d.created_at LIMIT 1) AS custom_domain
                  FROM public.tenants t LEFT JOIN public.saas_plans p ON p.id = t.plan_id
             ) x
             WHERE ($2 = '' OR x.effective_status = $2)
               AND ($3 = '' OR x.plan_code = $3)
               AND ($4 = '' OR x.name ILIKE '%' || $4 || '%' OR x.slug ILIKE '%' || $4 || '%' OR x.owner_email ILIKE '%' || $4 || '%' OR x.owner_phone ILIKE '%' || $4 || '%')
             ORDER BY x.is_default DESC, x.created_at DESC LIMIT $5`,
            [graceDays(), String(status || ''), String(plan || ''), String(q || '').slice(0, 80).replace(/[%_\\]/g, (c) => `\\${c}`), Math.min(500, limit)]
        )
    );
    return r.rows.map((t) => {
        const custom = (t.custom_quota && typeof t.custom_quota === 'object') ? t.custom_quota : {};
        const unlimited = t.is_default && !t.plan_code;
        const lim = (k) => (unlimited ? null : Object.prototype.hasOwnProperty.call(custom, k) ? custom[k] : t[k]);
        return {
            ...t,
            internal: Boolean(t.is_default),
            unlimited,
            quota: [
                { key: 'customers', label: 'Pelanggan', used: t.used_customers, limit: lim('max_customers') },
                { key: 'routers', label: 'Router', used: t.used_routers, limit: lim('max_routers') },
                { key: 'olts', label: 'OLT', used: t.used_olts, limit: lim('max_olts') },
            ],
            ends_at: t.status === 'trial' ? t.trial_ends_at : t.current_period_end,
            wa: waLink(t.owner_phone),
        };
    });
}

module.exports = { kpis, actionCenter, listWorkspaces, waLink, waNumber };
