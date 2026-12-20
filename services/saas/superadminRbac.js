'use strict';

/**
 * RBAC panel superadmin. Tiga peran (kolom saas_superadmins.role):
 *   super_owner     — akses penuh.
 *   billing_finance — ringkasan, workspace (baca), paket, kupon, invoice.
 *   support_ops     — workspace (kelola, tanpa hapus), custom domain, tiket, pengumuman, kesehatan sistem.
 * Izin diperiksa per path di server (middleware) dan dipakai view untuk menyembunyikan menu (res.locals.can).
 */
const ROLES = Object.freeze({
    super_owner: { label: 'Super Owner', perms: ['*'] },
    billing_finance: { label: 'Billing & Finance', perms: ['overview', 'tenants.read', 'plans', 'coupons', 'invoices'] },
    support_ops: {
        label: 'Support & Ops',
        perms: ['overview', 'tenants.read', 'tenants.manage', 'tenants.impersonate', 'domains', 'tickets', 'announcements', 'health'],
    },
});

/**
 * Path (relatif /superadmin) → izin. Urutan penting: pola pertama yang cocok dipakai.
 * GET/HEAD memakai kolom read bila ada; metode lain memakai write.
 */
const RULES = [
    [/^\/tenants\/[^/]+\/delete$/, { write: 'tenants.delete' }],
    [/^\/tenants\/[^/]+\/impersonate$/, { write: 'tenants.impersonate' }],
    [/^\/tenants\/[^/]+\/export$/, { read: 'tenants.manage', write: 'tenants.manage' }],
    [/^\/tenants\/[^/]+\/import-sqlite(\/|$)/, { read: 'tenants.manage', write: 'tenants.manage' }],
    [/^\/tenants\/[^/]+\/plan$/, { write: 'plans' }],
    [/^\/tenants\/[^/]+\/invoice$/, { write: 'invoices' }],
    [/^\/tenants(\/|$)/, { read: 'tenants.read', write: 'tenants.manage' }],
    [/^\/domains(\/|$)/, { read: 'domains', write: 'domains' }],
    [/^\/plans(\/|$)/, { read: 'plans', write: 'plans' }],
    [/^\/coupons(\/|$)/, { read: 'coupons', write: 'coupons' }],
    [/^\/invoices(\/|$)/, { read: 'invoices', write: 'invoices' }],
    [/^\/announcements(\/|$)/, { read: 'announcements', write: 'announcements' }],
    [/^\/tickets(\/|$)/, { read: 'tickets', write: 'tickets' }],
    [/^\/system-health(\/|$)/, { read: 'health', write: 'maintenance' }],
    [/^\/maintenance(\/|$)/, { read: 'maintenance', write: 'maintenance' }],
    [/^\/team(\/|$)/, { read: 'team', write: 'team' }],
    [/^\/audit-logs(\/|$)/, { read: 'audit', write: 'audit' }],
    [/^\/settings(\/|$)/, { read: 'settings', write: 'settings' }],
    [/^\/?$/, { read: 'overview', write: 'overview' }],
];

// Halaman akun sendiri (2FA pribadi) boleh untuk semua peran
const SELF_SERVICE = [/^\/account(\/|$)/];

function normalizeRole(role) {
    return Object.prototype.hasOwnProperty.call(ROLES, role) ? role : 'super_owner';
}

function can(role, perm) {
    const r = ROLES[normalizeRole(role)];
    return r.perms.includes('*') || r.perms.includes(perm);
}

/** Izin yang dibutuhkan path+metode; null = tidak dipetakan (ditolak kecuali super_owner). */
function requiredPermission(pathname, method = 'GET') {
    const p = String(pathname || '/');
    if (SELF_SERVICE.some((re) => re.test(p))) return 'self';
    const hit = RULES.find(([re]) => re.test(p));
    if (!hit) return null;
    const read = method === 'GET' || method === 'HEAD';
    return (read ? hit[1].read : hit[1].write) || hit[1].write || hit[1].read;
}

function isAllowed(role, pathname, method) {
    const perm = requiredPermission(pathname, method);
    if (perm === 'self') return true;
    if (!perm) return normalizeRole(role) === 'super_owner';
    return can(role, perm);
}

module.exports = { ROLES, RULES, can, requiredPermission, isAllowed, normalizeRole };
