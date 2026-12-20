'use strict';

/**
 * Akun tim superadmin: peran (RBAC), aktif/nonaktif, dan 2FA TOTP. Secret TOTP disimpan terenkripsi
 * (AES-256-GCM, kunci turunan SAAS_MASTER_KEY, AAD = id akun) — tidak pernah tersimpan polos.
 */
const { runAsPlatform } = require('../tenantContext');
const { encryptSecret, decryptSecret } = require('./saasCrypto');
const rbac = require('./superadminRbac');

const CRYPTO = (id) => ({ tenantId: 'platform', name: `superadmin-totp:${id}`, purpose: 'superadmin-totp' });
const accountCache = new Map(); // id → { at, row }
const CACHE_MS = 15000;

function pg() {
    return require('../pgPool');
}

function httpError(message, status = 422) {
    return Object.assign(new Error(message), { status });
}

function invalidate(id) {
    if (id) accountCache.delete(Number(id));
    else accountCache.clear();
}

/** Akun aktif untuk middleware (cache singkat agar perubahan peran/nonaktif berlaku ≤ 15 detik). */
async function getAccount(id) {
    const key = Number(id);
    const hit = accountCache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.row;
    const r = await runAsPlatform(() =>
        pg().query('SELECT id, email, name, role, is_active, totp_enabled FROM public.saas_superadmins WHERE id = $1', [key])
    );
    const row = r.rows[0] ? { ...r.rows[0], id: Number(r.rows[0].id), role: rbac.normalizeRole(r.rows[0].role) } : null;
    accountCache.set(key, { at: Date.now(), row });
    return row;
}

async function touch(id) {
    await runAsPlatform(() => pg().query('UPDATE public.saas_superadmins SET last_seen_at = now() WHERE id = $1', [Number(id)])).catch(() => {});
}

async function list() {
    const r = await runAsPlatform(() =>
        pg().query('SELECT id, email, name, role, is_active, totp_enabled, last_login_at, last_seen_at, created_at FROM public.saas_superadmins ORDER BY created_at')
    );
    return r.rows.map((x) => ({ ...x, id: Number(x.id), role: rbac.normalizeRole(x.role) }));
}

async function countActiveOwners(excludeId = null) {
    const r = await runAsPlatform(() =>
        pg().query("SELECT count(*)::int AS n FROM public.saas_superadmins WHERE is_active AND role = 'super_owner' AND ($1::bigint IS NULL OR id <> $1)", [excludeId])
    );
    return r.rows[0].n;
}

async function create({ email, name, password, role }) {
    const platformAuth = require('./platformAuthService');
    if (!rbac.ROLES[role]) throw httpError('Peran tidak dikenal');
    let id;
    try {
        id = await platformAuth.createSuperadmin({ email, name, password });
    } catch (err) {
        throw httpError(err.message);
    }
    if (!id) throw httpError('Email sudah terdaftar sebagai anggota tim');
    await runAsPlatform(() => pg().query('UPDATE public.saas_superadmins SET role = $2 WHERE id = $1', [id, role]));
    return id;
}

/** Ubah peran/status; selalu menyisakan minimal satu super_owner aktif. */
async function update(id, { role, isActive }) {
    const target = await getAccount(id);
    if (!target) throw httpError('Akun tidak ditemukan', 404);
    const nextRole = role === undefined ? target.role : role;
    const nextActive = isActive === undefined ? target.is_active : Boolean(isActive);
    if (!rbac.ROLES[nextRole]) throw httpError('Peran tidak dikenal');
    const losesOwner = target.role === 'super_owner' && target.is_active && (nextRole !== 'super_owner' || !nextActive);
    if (losesOwner && (await countActiveOwners(target.id)) === 0) throw httpError('Harus ada minimal satu Super Owner aktif', 409);
    await runAsPlatform(() =>
        pg().query('UPDATE public.saas_superadmins SET role = $2, is_active = $3, updated_at = now() WHERE id = $1', [target.id, nextRole, nextActive])
    );
    invalidate(target.id);
    return { before: { role: target.role, is_active: target.is_active }, after: { role: nextRole, is_active: nextActive } };
}

// ===== 2FA TOTP =====
function otplib() {
    return require('otplib');
}

/** Buat secret baru (belum aktif sampai dikonfirmasi kode). @returns {{ secret, uri }} */
function newTotpSecret(email) {
    const { generateSecret, generateURI } = otplib();
    const secret = generateSecret();
    return { secret, uri: generateURI({ issuer: 'MediaTech Billing Platform', label: email, secret }) };
}

function verifyCode(secret, code) {
    const token = String(code || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(token) || !secret) return false;
    try {
        return otplib().verifySync({ token, secret }).valid === true;
    } catch (_) {
        return false;
    }
}

async function enableTotp(id, secret, code) {
    if (!verifyCode(secret, code)) throw httpError('Kode autentikator salah atau kedaluwarsa');
    await runAsPlatform(() =>
        pg().query('UPDATE public.saas_superadmins SET totp_secret = $2, totp_enabled = true, updated_at = now() WHERE id = $1', [Number(id), encryptSecret(secret, CRYPTO(id))])
    );
    invalidate(id);
}

async function disableTotp(id) {
    await runAsPlatform(() => pg().query('UPDATE public.saas_superadmins SET totp_secret = NULL, totp_enabled = false, updated_at = now() WHERE id = $1', [Number(id)]));
    invalidate(id);
}

async function verifyLoginCode(id, code) {
    const r = await runAsPlatform(() => pg().query('SELECT totp_secret, totp_enabled FROM public.saas_superadmins WHERE id = $1 AND is_active', [Number(id)]));
    const row = r.rows[0];
    if (!row || !row.totp_enabled || !row.totp_secret) return false;
    let secret;
    try {
        secret = decryptSecret(row.totp_secret, CRYPTO(id));
    } catch (_) {
        return false;
    }
    return verifyCode(secret, code);
}

module.exports = { getAccount, touch, list, create, update, invalidate, newTotpSecret, verifyCode, enableTotp, disableTotp, verifyLoginCode };
