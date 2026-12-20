'use strict';

/**
 * Autentikasi tingkat platform (mode SaaS):
 *  - token sekali pakai lintas host (SSO platform → workspace, reset password, impersonation superadmin);
 *  - login terpadu: cari akun admin di semua workspace berdasarkan email/username (+ subdomain opsional);
 *  - lupa/reset password admin workspace;
 *  - akun superadmin platform.
 * Semua akses lintas tenant memakai runAsPlatform(); hanya hash token yang disimpan.
 */
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const logger = require('../../config/logger');
const { runAsPlatform, runWithTenant } = require('../tenantContext');

// Hash acak penyeimbang waktu: akun tidak ditemukan tetap menjalankan bcrypt (cegah enumerasi lewat waktu respons)
let dummyHash = null;
function DUMMY() {
    if (!dummyHash) dummyHash = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);
    return dummyHash;
}
const TTL = Object.freeze({ sso: 120, impersonation: 120, password_reset: 30 * 60 });

function pg() {
    return require('../pgPool');
}

function hashToken(raw) {
    return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

function isBcrypt(h) {
    return typeof h === 'string' && /^\$2[aby]\$/.test(h);
}

/** Terbitkan token sekali pakai. Mengembalikan token mentah (hanya dikirim ke pengguna, tidak disimpan). */
async function issueToken({ purpose, tenantId, adminId = null, superadminId = null, ttlSec, ip = null }) {
    if (!TTL[purpose]) throw new Error(`Tujuan token tidak dikenal: ${purpose}`);
    const raw = crypto.randomBytes(32).toString('base64url');
    await runAsPlatform(() =>
        pg().query(
            `INSERT INTO public.saas_auth_tokens (purpose, token_hash, tenant_id, admin_id, superadmin_id, expires_at, created_ip)
             VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6::int), $7)`,
            [purpose, hashToken(raw), tenantId, adminId, superadminId, ttlSec || TTL[purpose], ip]
        )
    );
    return raw;
}

/** Pakai token (atomik, sekali). tenantId opsional: token wajib milik tenant tersebut. */
async function consumeToken(raw, purpose, tenantId = null) {
    if (!raw || typeof raw !== 'string' || raw.length > 200) return null;
    const r = await runAsPlatform(() =>
        pg().query(
            `UPDATE public.saas_auth_tokens SET used_at = now()
              WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
                AND ($3::uuid IS NULL OR tenant_id = $3::uuid)
              RETURNING id, purpose, tenant_id, admin_id, superadmin_id`,
            [hashToken(raw), purpose, tenantId]
        )
    );
    return r.rows[0] || null;
}

/** Akun admin (bukan NOC) yang cocok dengan email/username di semua workspace (atau satu workspace). */
async function findLoginCandidates(identifier, slug = null) {
    const id = String(identifier || '').trim().toLowerCase();
    if (!id || id.length > 254) return [];
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT a.id, a.username, a.password, a.is_active, a.is_two_factor_enabled, a.role,
                    t.id AS tenant_id, t.slug, t.name AS tenant_name, t.status
               FROM admins a JOIN public.tenants t ON t.id = a.tenant_id
              WHERE (lower(a.username) = $1 OR lower(a.email) = $1)
                AND lower(COALESCE(a.role, 'admin')) <> 'noc'
                AND t.status <> 'cancelled'
                AND ($2::text IS NULL OR t.slug = $2)
              ORDER BY t.name
              LIMIT 20`,
            [id, slug ? String(slug).toLowerCase() : null]
        )
    );
    return r.rows;
}

/**
 * Login terpadu. Mengembalikan workspace tempat kredensial cocok:
 * [{ tenantId, slug, name, status, adminId, username }]. Akun nonaktif / password non-bcrypt dilewati
 * (akun lama ber-password plaintext login lewat /admin/login workspace yang melakukan upgrade hash).
 */
async function authenticateAcrossWorkspaces(identifier, password, slug = null) {
    const candidates = await findLoginCandidates(identifier, slug);
    const pw = String(password || '');
    if (!candidates.length || !pw) {
        await bcrypt.compare(pw || 'x', DUMMY()).catch(() => false);
        return [];
    }
    const matches = [];
    for (const c of candidates) {
        if (!isBcrypt(c.password)) continue;
        if (c.is_active !== null && c.is_active !== undefined && Number(c.is_active) === 0) continue;
        if (await bcrypt.compare(pw, c.password).catch(() => false)) {
            matches.push({ tenantId: c.tenant_id, slug: c.slug, name: c.tenant_name, status: c.status, adminId: Number(c.id), username: c.username });
        }
    }
    return matches;
}

/**
 * Lupa password: kirim tautan reset ke setiap akun admin dengan email tersebut (respons ke pengguna selalu sama).
 * @param {(raw: string) => string} linkFor pembuat URL reset dari token mentah
 */
async function requestPasswordReset(email, { linkFor, ip = null } = {}) {
    const e = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return { requested: 0 };
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT a.id, a.tenant_id, t.name, t.slug FROM admins a JOIN public.tenants t ON t.id = a.tenant_id
              WHERE lower(a.email) = $1 AND COALESCE(a.is_active, 1) <> 0 AND t.status <> 'cancelled' LIMIT 10`,
            [e]
        )
    );
    if (!r.rows.length) return { requested: 0 };
    const links = [];
    for (const row of r.rows) {
        const raw = await issueToken({ purpose: 'password_reset', tenantId: row.tenant_id, adminId: Number(row.id), ip });
        links.push(`• ${row.name} (${row.slug}): ${linkFor(raw)}`);
    }
    const mailer = require('./platformMailer');
    await mailer.send({
        to: e,
        subject: 'Atur ulang password MediaTech Billing',
        text: `Kami menerima permintaan atur ulang password untuk akun Anda.\n\n${links.join('\n')}\n\nTautan berlaku 30 menit dan hanya bisa dipakai sekali. Abaikan email ini bila Anda tidak memintanya.`,
    });
    await auditPlatform({ actorType: 'public', action: 'auth.password_reset_requested', target: e, detail: { accounts: r.rows.length }, ip });
    return { requested: r.rows.length };
}

/** Tampilkan info token reset tanpa memakainya (untuk halaman form). */
async function peekResetToken(raw) {
    if (!raw || typeof raw !== 'string' || raw.length > 200) return null;
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT k.tenant_id, k.admin_id, t.name, t.slug FROM public.saas_auth_tokens k JOIN public.tenants t ON t.id = k.tenant_id
              WHERE k.token_hash = $1 AND k.purpose = 'password_reset' AND k.used_at IS NULL AND k.expires_at > now()`,
            [hashToken(raw)]
        )
    );
    return r.rows[0] || null;
}

function passwordProblem(pw) {
    const p = String(pw || '');
    if (p.length < 8 || !/[A-Za-z]/.test(p) || !/\d/.test(p)) return 'Password minimal 8 karakter dan memuat huruf serta angka';
    if (p.length > 128) return 'Password maksimal 128 karakter';
    return null;
}

/** Atur password baru dengan token reset. */
async function resetPassword(raw, newPassword, { ip = null } = {}) {
    const problem = passwordProblem(newPassword);
    if (problem) return { ok: false, message: problem };
    const tok = await consumeToken(raw, 'password_reset');
    if (!tok) return { ok: false, message: 'Tautan tidak valid atau sudah kedaluwarsa. Minta tautan baru.' };
    const hash = await bcrypt.hash(String(newPassword), 10);
    const pool = pg();
    const r = await runWithTenant({ id: tok.tenant_id }, () =>
        pool.query("UPDATE admins SET password = $1, updated_at = now() WHERE id = $2 RETURNING username", [hash, tok.admin_id])
    );
    await auditPlatform({ actorType: 'public', tenantId: tok.tenant_id, action: 'auth.password_reset', target: `admin:${tok.admin_id}`, ip });
    return r.rows.length ? { ok: true, tenantId: tok.tenant_id } : { ok: false, message: 'Akun tidak ditemukan' };
}

// ===== Superadmin =====
async function authenticateSuperadmin(email, password) {
    const e = String(email || '').trim().toLowerCase();
    const r = await runAsPlatform(() =>
        pg().query('SELECT id, email, name, password_hash, is_active, role, totp_enabled FROM public.saas_superadmins WHERE email = $1', [e])
    );
    const row = r.rows[0];
    const ok = await bcrypt.compare(String(password || ''), row && isBcrypt(row.password_hash) ? row.password_hash : DUMMY()).catch(() => false);
    if (!row || !ok || !row.is_active) return null;
    return { id: Number(row.id), email: row.email, name: row.name, role: row.role || 'super_owner', totpEnabled: row.totp_enabled === true };
}

/** Dipanggil setelah semua faktor login lolos (password + 2FA bila aktif). */
async function markSuperadminLogin(id) {
    await runAsPlatform(() => pg().query('UPDATE public.saas_superadmins SET last_login_at = now(), last_seen_at = now() WHERE id = $1', [Number(id)]));
}

async function createSuperadmin({ email, name, password }) {
    const e = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('Email tidak valid');
    const problem = passwordProblem(password);
    if (problem) throw new Error(problem);
    const hash = await bcrypt.hash(String(password), 12);
    const r = await runAsPlatform(() =>
        pg().query(
            `INSERT INTO public.saas_superadmins (email, name, password_hash) VALUES ($1, $2, $3)
             ON CONFLICT (email) DO NOTHING RETURNING id`,
            [e, String(name || e).slice(0, 120), hash]
        )
    );
    return r.rows[0] ? Number(r.rows[0].id) : null;
}

async function auditPlatform({ actorType = 'system', actorId = null, tenantId = null, action, target = null, detail = {}, ip = null, userAgent = null }) {
    try {
        await runAsPlatform(() =>
            pg().query(
                `INSERT INTO public.saas_audit_logs (actor_type, actor_id, tenant_id, action, target, detail, ip_address, user_agent)
                 VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
                [actorType, actorId ? String(actorId) : null, tenantId, action, target, JSON.stringify(detail || {}), ip, userAgent ? String(userAgent).slice(0, 300) : null]
            )
        );
    } catch (err) {
        logger.error(`[SAAS-AUDIT] Gagal mencatat ${action}: ${err.message}`);
    }
}

module.exports = {
    issueToken,
    consumeToken,
    findLoginCandidates,
    authenticateAcrossWorkspaces,
    requestPasswordReset,
    peekResetToken,
    resetPassword,
    passwordProblem,
    authenticateSuperadmin,
    markSuperadminLogin,
    createSuperadmin,
    auditPlatform,
    hashToken,
};
