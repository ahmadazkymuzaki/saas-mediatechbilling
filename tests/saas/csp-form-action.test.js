'use strict';

// Regresi (uji lokal 2026-12-20): login terpadu / daftar ISP di host platform redirect 303 ke <slug>.<base>.
// Browser menegakkan CSP form-action pada redirect itu → tanpa sumber workspace, form macet (net::ERR_ABORTED).
const test = require('node:test');
const assert = require('node:assert');
const { buildCspDirectives } = require('../../middleware/securityHeaders');

function formAction(env) {
    const saved = { DB_ENGINE: process.env.DB_ENGINE, SAAS_BASE_DOMAIN: process.env.SAAS_BASE_DOMAIN };
    Object.assign(process.env, env);
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
    try {
        return buildCspDirectives({})['form-action'];
    } finally {
        for (const [k, v] of Object.entries(saved)) (v === undefined ? delete process.env[k] : (process.env[k] = v));
    }
}

test('mode SaaS: form-action mengizinkan host platform & semua subdomain workspace (port apa pun)', () => {
    const fa = formAction({ DB_ENGINE: 'postgres', SAAS_BASE_DOMAIN: 'domain.com' });
    assert.ok(fa.includes("'self'"));
    assert.ok(fa.includes('domain.com:*'));
    assert.ok(fa.includes('*.domain.com:*'));
});

test('SAAS_BASE_DOMAIN berisi port / skema tetap menghasilkan host bersih', () => {
    const fa = formAction({ DB_ENGINE: 'postgres', SAAS_BASE_DOMAIN: 'http://localhost:8855' });
    assert.ok(fa.includes('*.localhost:*'));
    assert.ok(!fa.some((s) => /8855|http:\/\/localhost/.test(s)));
});

test('mode SQLite / tanpa base domain / nilai aneh: tidak ada sumber tambahan', () => {
    const baseline = formAction({ DB_ENGINE: 'sqlite', SAAS_BASE_DOMAIN: 'domain.com' });
    assert.ok(!baseline.some((s) => s.includes('domain.com')));
    assert.deepStrictEqual(formAction({ DB_ENGINE: 'postgres', SAAS_BASE_DOMAIN: undefined }), baseline);
    assert.deepStrictEqual(formAction({ DB_ENGINE: 'postgres', SAAS_BASE_DOMAIN: "x' 'unsafe-inline" }), baseline);
});
