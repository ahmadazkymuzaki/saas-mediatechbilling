'use strict';

// Regresi (uji lokal 2026-12-20): tiket gangguan disimpan di satu file global logs/trouble_reports.json,
// sehingga workspace ISP baru melihat tiket tenant lain di dashboard. Mode SaaS kini memakai file per tenant.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-trouble-'));
process.env.DB_ENGINE = 'postgres';
process.env.TENANT_STORAGE_ROOT = tmp;

const { runWithTenant } = require('../../services/tenantContext');
const troubleReport = require('../../config/troubleReport');

const A = { id: '11111111-1111-4111-8111-111111111111', slug: 'zz-tr-alpha' };
const B = { id: '22222222-2222-4222-8222-222222222222', slug: 'zz-tr-beta' };
const fileOf = (t) => path.join(tmp, t.id, 'logs', 'trouble_reports.json');
const LEGACY = path.resolve(__dirname, '../../logs/trouble_reports.json');

test.before(() => {
    fs.mkdirSync(path.dirname(fileOf(A)), { recursive: true });
    fs.writeFileSync(fileOf(A), JSON.stringify([{ id: 'TR-ALPHA-1', status: 'open', phone: '0811', createdAt: new Date().toISOString() }]));
});
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('tenant A melihat tiketnya sendiri, tenant B tidak melihat apa pun', async () => {
    const a = await runWithTenant(A, async () => troubleReport.getAllTroubleReports());
    const b = await runWithTenant(B, async () => troubleReport.getAllTroubleReports());
    assert.deepStrictEqual(a.map((r) => r.id), ['TR-ALPHA-1']);
    assert.deepStrictEqual(b, []);
    assert.strictEqual(await runWithTenant(B, async () => troubleReport.getTroubleReportById('TR-ALPHA-1')), undefined);
});

test('tenant B tidak bisa menghapus tiket tenant A', async () => {
    assert.strictEqual(await runWithTenant(B, async () => troubleReport.deleteTroubleReport('TR-ALPHA-1')), false);
    assert.strictEqual((await runWithTenant(B, async () => troubleReport.deleteAllTroubleReports())).count, 0);
    assert.strictEqual(JSON.parse(fs.readFileSync(fileOf(A), 'utf8')).length, 1);
});

test('tanpa konteks tenant (mode SaaS): tidak membaca file global maupun menulis', () => {
    const legacyBefore = fs.existsSync(LEGACY) ? fs.statSync(LEGACY).mtimeMs : null;
    assert.deepStrictEqual(troubleReport.getAllTroubleReports(), []);
    assert.strictEqual(troubleReport.createTroubleReport({ phone: '0899', description: 'x' }), null);
    assert.strictEqual(fs.existsSync(LEGACY) ? fs.statSync(LEGACY).mtimeMs : null, legacyBefore);
});
