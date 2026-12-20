'use strict';

/**
 * Custom domain workspace (fitur paket "custom_domain").
 * Alur: tenant menambah domain → sistem membuat token verifikasi → tenant memasang
 *   CNAME  <domain>                    → <slug>.<SAAS_BASE_DOMAIN>
 *   TXT    _mediatech-verify.<domain>  → <token>
 * → tombol Verifikasi mengecek TXT lewat DNS. Hanya domain terverifikasi yang dipakai tenantResolver.
 */
const crypto = require('crypto');
const dns = require('dns').promises;
const { runAsPlatform } = require('../tenantContext');
const platformAuth = require('./platformAuthService');

const MAX_DOMAINS = 3;
const HOST_RE = /^(?=.{4,253}$)(?!-)([a-z0-9-]{1,63}(?<!-)\.)+[a-z]{2,63}$/;

class DomainError extends Error {
    constructor(message, status = 422) {
        super(message);
        this.status = status;
    }
}

function pg() {
    return require('../pgPool');
}

function baseDomain() {
    return String(process.env.SAAS_BASE_DOMAIN || '').trim().toLowerCase();
}

function normalizeDomain(raw) {
    return String(raw || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
}

function txtName(domain) {
    return `_mediatech-verify.${domain}`;
}

function instructions(row, slug) {
    const target = baseDomain() ? `${slug}.${baseDomain()}` : `${slug}.<SAAS_BASE_DOMAIN>`;
    return { cname: { host: row.domain, value: target }, txt: { host: txtName(row.domain), value: row.verification_token } };
}

async function list(tenantId) {
    const r = await runAsPlatform(() =>
        pg().query("SELECT id, domain, kind, is_primary, verification_token, verified_at, created_at FROM public.tenant_domains WHERE tenant_id = $1 AND kind = 'custom' ORDER BY created_at", [tenantId])
    );
    return r.rows;
}

async function add(tenantId, rawDomain, { actorId = null } = {}) {
    const domain = normalizeDomain(rawDomain);
    if (!HOST_RE.test(domain)) throw new DomainError('Format domain tidak valid (contoh: billing.ispanda.net.id)');
    const base = baseDomain();
    if (base && (domain === base || domain.endsWith(`.${base}`))) throw new DomainError('Gunakan domain milik Anda sendiri, bukan subdomain platform');
    const existing = await list(tenantId);
    if (existing.length >= MAX_DOMAINS) throw new DomainError(`Maksimal ${MAX_DOMAINS} custom domain per workspace`);
    const token = `mt-verify-${crypto.randomBytes(16).toString('hex')}`;
    try {
        const r = await runAsPlatform(() =>
            pg().query(
                "INSERT INTO public.tenant_domains (tenant_id, domain, kind, is_primary, verification_token) VALUES ($1, $2, 'custom', false, $3) RETURNING *",
                [tenantId, domain, token]
            )
        );
        await platformAuth.auditPlatform({ actorType: 'tenant_admin', actorId, tenantId, action: 'domain.added', target: domain });
        return r.rows[0];
    } catch (err) {
        if ((err.pgCode || err.code) === '23505' || /uq_tenant_domains_domain|duplicate/i.test(err.message)) {
            throw new DomainError('Domain ini sudah terdaftar di workspace lain atau di workspace ini');
        }
        throw err;
    }
}

/** Periksa TXT; resolver opsional untuk uji. */
async function verify(tenantId, domainId, { actorId = null, resolveTxt = dns.resolveTxt } = {}) {
    const r = await runAsPlatform(() =>
        pg().query("SELECT * FROM public.tenant_domains WHERE id = $1 AND tenant_id = $2 AND kind = 'custom'", [domainId, tenantId])
    );
    const row = r.rows[0];
    if (!row) throw new DomainError('Domain tidak ditemukan', 404);
    if (row.verified_at) return { verified: true, row };
    let records = [];
    try {
        records = (await resolveTxt(txtName(row.domain))).map((parts) => parts.join(''));
    } catch (err) {
        return { verified: false, row, reason: `Record TXT ${txtName(row.domain)} belum ditemukan (${err.code || 'DNS'}). Propagasi DNS bisa memakan waktu hingga beberapa jam.` };
    }
    if (!records.includes(row.verification_token)) {
        return { verified: false, row, reason: 'Record TXT ditemukan tetapi nilainya tidak cocok dengan token verifikasi.' };
    }
    await runAsPlatform(() => pg().query('UPDATE public.tenant_domains SET verified_at = now() WHERE id = $1', [row.id]));
    require('../../middleware/tenantResolver').invalidate();
    await platformAuth.auditPlatform({ actorType: 'tenant_admin', actorId, tenantId, action: 'domain.verified', target: row.domain });
    return { verified: true, row: { ...row, verified_at: new Date() } };
}

async function remove(tenantId, domainId, { actorId = null } = {}) {
    const r = await runAsPlatform(() =>
        pg().query("DELETE FROM public.tenant_domains WHERE id = $1 AND tenant_id = $2 AND kind = 'custom' RETURNING domain", [domainId, tenantId])
    );
    if (!r.rows[0]) throw new DomainError('Domain tidak ditemukan', 404);
    require('../../middleware/tenantResolver').invalidate();
    await platformAuth.auditPlatform({ actorType: 'tenant_admin', actorId, tenantId, action: 'domain.removed', target: r.rows[0].domain });
    return true;
}

module.exports = { list, add, verify, remove, instructions, normalizeDomain, txtName, DomainError, MAX_DOMAINS };
