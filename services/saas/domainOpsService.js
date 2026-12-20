'use strict';

/**
 * Operasional custom domain untuk superadmin: cek DNS nyata (CNAME → <slug>.<base> atau A → IP platform),
 * cek sertifikat SSL (koneksi TLS ke :443), dan persetujuan setelah Nginx/SSL siap.
 * Verifikasi kepemilikan (TXT) tetap di customDomainService; routing domain memakai verified_at seperti sebelumnya —
 * persetujuan di sini menandai domain sudah dipasang di Nginx + SSL (tidak mengubah routing yang berjalan).
 */
const dns = require('dns').promises;
const tls = require('tls');
const { runAsPlatform } = require('../tenantContext');

function pg() {
    return require('../pgPool');
}

function baseDomain() {
    return String(process.env.SAAS_BASE_DOMAIN || '').trim().toLowerCase();
}

async function list({ status = '' } = {}) {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT d.*, t.name AS tenant_name, t.slug AS tenant_slug, s.name AS approved_by_name
               FROM public.tenant_domains d JOIN public.tenants t ON t.id = d.tenant_id
               LEFT JOIN public.saas_superadmins s ON s.id = d.approved_by
              WHERE d.kind = 'custom'
                AND ($1 = '' OR ($1 = 'pending' AND (d.verified_at IS NULL OR d.approved_at IS NULL)) OR ($1 = 'active' AND d.verified_at IS NOT NULL AND d.approved_at IS NOT NULL))
              ORDER BY (d.approved_at IS NULL) DESC, d.created_at DESC LIMIT 300`,
            [['pending', 'active'].includes(status) ? status : '']
        )
    );
    return r.rows;
}

async function getDomain(id) {
    const r = await runAsPlatform(() =>
        pg().query("SELECT d.*, t.slug AS tenant_slug FROM public.tenant_domains d JOIN public.tenants t ON t.id = d.tenant_id WHERE d.id = $1 AND d.kind = 'custom'", [id])
    );
    return r.rows[0] || null;
}

async function safe(fn) {
    try {
        return { ok: true, value: await fn() };
    } catch (err) {
        return { ok: false, error: err.code || err.message };
    }
}

function sslCheck(host) {
    return new Promise((resolve) => {
        const socket = tls.connect({ host, port: 443, servername: host, timeout: 8000, rejectUnauthorized: false }, () => {
            const cert = socket.getPeerCertificate();
            const authorized = socket.authorized;
            socket.end();
            resolve({
                reachable: true, valid: authorized, error: authorized ? null : String(socket.authorizationError || ''),
                issuer: cert && cert.issuer ? cert.issuer.O || cert.issuer.CN : null,
                validTo: cert && cert.valid_to ? new Date(cert.valid_to) : null,
            });
        });
        socket.on('timeout', () => { socket.destroy(); resolve({ reachable: false, valid: false, error: 'timeout' }); });
        socket.on('error', (e) => resolve({ reachable: false, valid: false, error: e.code || e.message }));
    });
}

/** Cek DNS & SSL domain, simpan hasil di tenant_domains (dns_status, dns_detail, ssl_status). */
async function check(id) {
    const d = await getDomain(id);
    if (!d) throw Object.assign(new Error('Domain tidak ditemukan'), { status: 404 });
    const base = baseDomain();
    const expectedCname = base ? `${d.tenant_slug}.${base}` : null;
    const [cname, a, baseA, txt] = await Promise.all([
        safe(() => dns.resolveCname(d.domain)),
        safe(() => dns.resolve4(d.domain)),
        base ? safe(() => dns.resolve4(base)) : Promise.resolve({ ok: false, error: 'SAAS_BASE_DOMAIN kosong' }),
        safe(() => dns.resolveTxt(`_mediatech-verify.${d.domain}`)),
    ]);
    const cnameOk = Boolean(cname.ok && expectedCname && cname.value.map((x) => x.toLowerCase().replace(/\.$/, '')).includes(expectedCname));
    const aOk = Boolean(a.ok && baseA.ok && a.value.some((ip) => baseA.value.includes(ip)));
    const txtOk = Boolean(txt.ok && txt.value.map((p) => p.join('')).includes(d.verification_token));
    const dnsStatus = cnameOk || aOk ? 'ok' : cname.ok || a.ok ? 'mismatch' : 'missing';
    const ssl = dnsStatus === 'ok' ? await sslCheck(d.domain) : { reachable: false, valid: false, error: 'DNS belum mengarah ke platform' };
    const sslStatus = ssl.valid ? 'valid' : ssl.reachable ? 'invalid' : 'unreachable';
    const detail = {
        expectedCname, cname: cname.ok ? cname.value : null, a: a.ok ? a.value : null, platformA: baseA.ok ? baseA.value : null,
        txtOk, errors: { cname: cname.ok ? null : cname.error, a: a.ok ? null : a.error }, ssl,
    };
    await runAsPlatform(() =>
        pg().query('UPDATE public.tenant_domains SET dns_status = $2, dns_detail = $3::jsonb, dns_checked_at = now(), ssl_status = $4 WHERE id = $1', [id, dnsStatus, JSON.stringify(detail), sslStatus])
    );
    return { domain: d.domain, tenantId: d.tenant_id, dnsStatus, sslStatus, detail };
}

/** Setujui domain (Nginx + SSL sudah dipasang). Wajib sudah terverifikasi TXT. */
async function approve(id, { actorId }) {
    const d = await getDomain(id);
    if (!d) throw Object.assign(new Error('Domain tidak ditemukan'), { status: 404 });
    if (!d.verified_at) throw Object.assign(new Error('Domain belum terverifikasi kepemilikannya (record TXT)'), { status: 409 });
    await runAsPlatform(() => pg().query('UPDATE public.tenant_domains SET approved_at = now(), approved_by = $2 WHERE id = $1', [id, actorId || null]));
    return d;
}

async function revoke(id) {
    const d = await getDomain(id);
    if (!d) throw Object.assign(new Error('Domain tidak ditemukan'), { status: 404 });
    await runAsPlatform(() => pg().query('UPDATE public.tenant_domains SET approved_at = NULL, approved_by = NULL WHERE id = $1', [id]));
    return d;
}

/** Contoh blok Nginx untuk domain (ditampilkan untuk disalin admin server). */
function nginxSnippet(domain) {
    const port = process.env.PORT || require('../../config/settingsManager').getSetting('server_port', 4555);
    return [
        'server {',
        `    server_name ${domain};`,
        '    listen 80;',
        `    location / { proxy_pass http://127.0.0.1:${port}; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; proxy_set_header X-Forwarded-Proto $scheme; }`,
        '}',
        `# SSL: sudo certbot --nginx -d ${domain}`,
    ].join('\n');
}

module.exports = { list, getDomain, check, approve, revoke, nginxSnippet };
