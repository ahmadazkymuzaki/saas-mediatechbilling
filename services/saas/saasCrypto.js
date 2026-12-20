'use strict';

/**
 * Enkripsi secret per tenant (AES-256-GCM).
 *
 * Kunci diturunkan dari SAAS_MASTER_KEY (.env, ≥32 byte acak) dengan HKDF-SHA256 per "purpose", sehingga
 * kunci untuk tenant_settings berbeda dari kunci untuk keperluan lain walau master key sama.
 * AAD mengikat ciphertext ke (tenantId, key): ciphertext milik tenant A tidak bisa disalin ke tenant B
 * atau ke key lain — dekripsi akan gagal (integritas GCM).
 *
 * Format: "v1:<iv b64url>:<tag b64url>:<ciphertext b64url>"
 */
const crypto = require('crypto');

const VERSION = 'v1';
const keyCache = new Map();

function masterKey() {
    const raw = process.env.SAAS_MASTER_KEY || '';
    if (!raw) throw new Error('SAAS_MASTER_KEY belum di-set (.env). Secret tenant tidak dapat dienkripsi/didekripsi.');
    const buf = /^[0-9a-f]{64,}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'utf8');
    if (buf.length < 32) throw new Error('SAAS_MASTER_KEY terlalu pendek (minimal 32 byte).');
    return buf;
}

function derivedKey(purpose) {
    if (!keyCache.has(purpose)) {
        keyCache.set(purpose, Buffer.from(crypto.hkdfSync('sha256', masterKey(), Buffer.from('mediatech-saas'), Buffer.from(purpose), 32)));
    }
    return keyCache.get(purpose);
}

function aadFor(tenantId, name) {
    return Buffer.from(`${tenantId}:${name}`, 'utf8');
}

/** @returns {string} */
function encryptSecret(plaintext, { tenantId, name, purpose = 'tenant-settings' }) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey(purpose), iv);
    cipher.setAAD(aadFor(tenantId, name));
    const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
    return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join(':');
}

/** @returns {string} */
function decryptSecret(payload, { tenantId, name, purpose = 'tenant-settings' }) {
    const parts = String(payload || '').split(':');
    if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('Format secret terenkripsi tidak dikenal');
    const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey(purpose), Buffer.from(parts[1], 'base64url'));
    decipher.setAAD(aadFor(tenantId, name));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8');
}

function isEncryptedPayload(v) {
    return typeof v === 'string' && v.startsWith(`${VERSION}:`) && v.split(':').length === 4;
}

/** Untuk uji: kosongkan cache kunci setelah SAAS_MASTER_KEY diganti. */
function resetKeyCache() {
    keyCache.clear();
}

module.exports = { encryptSecret, decryptSecret, isEncryptedPayload, resetKeyCache };
