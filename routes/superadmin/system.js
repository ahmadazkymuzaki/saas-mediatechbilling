'use strict';

/** Sistem & keamanan: kesehatan server, backup & update, maintenance mode, tim & 2FA, audit log. */
const express = require('express');
const health = require('../../services/saas/systemHealthService');
const backups = require('../../services/saas/dbBackupService');
const updates = require('../../services/saas/appUpdateService');
const settings = require('../../services/saas/platformSettingsService');
const team = require('../../services/saas/superadminTeamService');
const rbac = require('../../services/saas/superadminRbac');
const { runAsPlatform } = require('../../services/tenantContext');
const { flash, view, intParam, handle, audit, str, sendCsv } = require('./_shared');

const router = express.Router();

// ===== Kesehatan server & worker =====
router.get('/system-health', handle(async (req, res) => {
    view(req, res, 'system-health', { snap: await health.snapshot(), retention: await health.retentionCandidates(90) });
}));

router.get('/system-health/data.json', handle(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, host: health.host(), workers: health.workers(), at: new Date() }); // 'success' agar tidak dibungkus responseFormatter
}));

router.post('/system-health/retention', handle(async (req, res) => {
    const days = Number.parseInt(req.body.days, 10);
    if (str(req.body.confirm) !== 'HAPUS') throw Object.assign(new Error('Ketik HAPUS untuk konfirmasi pembersihan log'), { status: 422 });
    const deleted = await health.runRetention(days);
    await audit(req, 'platform.log_retention_run', { detail: { days, deleted } });
    const total = Object.values(deleted).reduce((a, b) => a + b, 0);
    flash(req, 'success', `Pembersihan selesai: ${total.toLocaleString('id-ID')} baris log lama dihapus.`);
    res.redirect(303, '/superadmin/system-health');
}, '/superadmin/system-health'));

router.post('/system-health/cache-flush', handle(async (req, res) => {
    const out = health.flushAppCache();
    await audit(req, 'platform.cache_flushed', { detail: out });
    flash(req, out.ok ? 'success' : 'danger', out.ok ? 'Cache aplikasi dibersihkan.' : `Gagal: ${out.error}`);
    res.redirect(303, '/superadmin/system-health');
}, '/superadmin/system-health'));

// ===== Backup & update & maintenance =====
router.get('/maintenance', handle(async (req, res) => {
    const s = await settings.getAll();
    const [list, runs, info] = await Promise.all([backups.list(), updates.list(), updates.info()]);
    let remote = null;
    if (req.session.saRemoteCheck && Date.now() - req.session.saRemoteCheck.at < 10 * 60 * 1000) remote = req.session.saRemoteCheck.data;
    view(req, res, 'maintenance', {
        backups: list, runs, info, remote, policy: s.backup_policy || {}, maintenance: s.maintenance || {},
        backupRunning: backups.isRunning(), updateRunning: updates.isRunning(), backupDir: backups.BACKUP_DIR,
        restoreCmd: backups.restoreCommand(list.find((b) => b.exists)),
    });
}));

router.post('/maintenance/backup', handle(async (req, res) => {
    const id = await backups.runBackup({ actorId: req.session.superadminId, trigger: 'manual' });
    await audit(req, 'platform.backup_started', { target: `backup:${id}` });
    flash(req, 'success', 'Backup dimulai di latar. Muat ulang halaman beberapa saat lagi.');
    res.redirect(303, '/superadmin/maintenance#backup');
}, '/superadmin/maintenance#backup'));

router.get('/maintenance/backups/:id/download', handle(async (req, res, next) => {
    const id = intParam(req);
    const row = id && (await backups.get(id));
    const p = backups.filePath(row);
    if (!p) return next();
    await audit(req, 'platform.backup_downloaded', { target: row.file_name });
    res.download(p, row.file_name);
}));

router.post('/maintenance/backups/:id/delete', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    const name = await backups.remove(id);
    await audit(req, 'platform.backup_deleted', { target: name });
    flash(req, 'success', `Backup ${name} dihapus.`);
    res.redirect(303, '/superadmin/maintenance#backup');
}, '/superadmin/maintenance#backup'));

router.post('/maintenance/backup-policy', handle(async (req, res) => {
    const hour = Number.parseInt(req.body.hour, 10);
    const retention = Number.parseInt(req.body.retention, 10);
    const policy = { enabled: req.body.enabled === '1', hour: hour >= 0 && hour <= 23 ? hour : 2, retention: retention >= 1 && retention <= 90 ? retention : 7 };
    const before = (await settings.getAll()).backup_policy;
    await settings.set('backup_policy', policy, { updatedBy: req.session.superadminId });
    await audit(req, 'platform.backup_policy_updated', { detail: { before, after: policy } });
    flash(req, 'success', 'Jadwal backup disimpan.');
    res.redirect(303, '/superadmin/maintenance#backup');
}, '/superadmin/maintenance#backup'));

router.post('/maintenance/mode', handle(async (req, res) => {
    const enabled = req.body.enabled === '1';
    if (enabled && str(req.body.confirm) !== 'MAINTENANCE') throw Object.assign(new Error('Ketik MAINTENANCE untuk mengaktifkan mode pemeliharaan'), { status: 422 });
    const value = { enabled, message: str(req.body.message, 300) };
    await settings.set('maintenance', value, { updatedBy: req.session.superadminId });
    await settings.invalidateSync();
    await audit(req, enabled ? 'platform.maintenance_on' : 'platform.maintenance_off', { detail: value });
    flash(req, 'success', enabled ? 'Mode pemeliharaan AKTIF: semua workspace melihat halaman pemeliharaan.' : 'Mode pemeliharaan dimatikan.');
    res.redirect(303, '/superadmin/maintenance#mode');
}, '/superadmin/maintenance#mode'));

router.post('/maintenance/update/check', handle(async (req, res) => {
    const data = await updates.checkRemote();
    req.session.saRemoteCheck = { at: Date.now(), data };
    await audit(req, 'platform.update_checked', { detail: { branch: data.branch, behind: data.behind } });
    flash(req, 'success', data.behind ? `${data.behind} commit baru tersedia di origin/${data.branch}.` : 'Aplikasi sudah versi terbaru.');
    res.redirect(303, '/superadmin/maintenance#update');
}, '/superadmin/maintenance#update'));

router.post('/maintenance/update/run', handle(async (req, res) => {
    if (req.body.ack_backup !== '1' || req.body.ack_restart !== '1') {
        throw Object.assign(new Error('Centang kedua pernyataan (backup terbaru & siap restart) sebelum update'), { status: 422 });
    }
    const id = await updates.runUpdate({ actorId: req.session.superadminId, confirmText: req.body.confirm });
    await audit(req, 'platform.update_started', { target: `update:${id}` });
    flash(req, 'success', `Update #${id} berjalan. Pantau log di bawah.`);
    res.redirect(303, `/superadmin/maintenance/update/${id}`);
}, '/superadmin/maintenance#update'));

router.get('/maintenance/update/:id', handle(async (req, res, next) => {
    const id = intParam(req);
    const run = id && (await updates.get(id));
    if (!run) return next();
    view(req, res, 'update-run', { run, active: 'maintenance' });
}));

// ===== Tim superadmin =====
router.get('/team', handle(async (req, res) => {
    view(req, res, 'team', { members: await team.list(), roles: rbac.ROLES });
}));

router.post('/team', handle(async (req, res) => {
    const b = req.body || {};
    const id = await team.create({ email: b.email, name: b.name, password: b.password, role: b.role });
    await audit(req, 'superadmin.member_created', { target: `superadmin:${id}`, detail: { email: str(b.email).toLowerCase(), role: b.role } });
    flash(req, 'success', 'Anggota tim ditambahkan. Minta mereka mengaktifkan 2FA di menu Akun.');
    res.redirect(303, '/superadmin/team');
}, '/superadmin/team'));

router.post('/team/:id', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    if (id === Number(req.session.superadminId) && (req.body.isActive === '0' || (req.body.role && req.body.role !== 'super_owner'))) {
        throw Object.assign(new Error('Tidak dapat menurunkan peran atau menonaktifkan akun sendiri'), { status: 409 });
    }
    const out = await team.update(id, { role: req.body.role, isActive: req.body.isActive === undefined ? undefined : req.body.isActive === '1' });
    await audit(req, 'superadmin.member_updated', { target: `superadmin:${id}`, detail: out });
    flash(req, 'success', 'Anggota tim diperbarui.');
    res.redirect(303, '/superadmin/team');
}, '/superadmin/team'));

router.post('/team/:id/reset-2fa', handle(async (req, res, next) => {
    const id = intParam(req);
    if (!id) return next();
    await team.disableTotp(id);
    await audit(req, 'superadmin.member_2fa_reset', { target: `superadmin:${id}` });
    flash(req, 'success', '2FA anggota direset; mereka perlu mendaftarkan ulang autentikator.');
    res.redirect(303, '/superadmin/team');
}, '/superadmin/team'));

// ===== Akun sendiri: 2FA =====
router.get('/account', handle(async (req, res) => {
    const me = await team.getAccount(req.session.superadminId);
    let setup = null;
    if (!me.totp_enabled) {
        if (!req.session.saTotpSetup) req.session.saTotpSetup = team.newTotpSecret(me.email);
        const QR = require('qrcode');
        setup = { secret: req.session.saTotpSetup.secret, qr: await QR.toDataURL(req.session.saTotpSetup.uri, { margin: 1, width: 200 }) };
    }
    view(req, res, 'account', { me, setup, active: 'account' });
}));

router.post('/account/2fa/enable', handle(async (req, res) => {
    const setup = req.session.saTotpSetup;
    if (!setup) throw Object.assign(new Error('Sesi pendaftaran 2FA berakhir, muat ulang halaman'), { status: 409 });
    await team.enableTotp(req.session.superadminId, setup.secret, req.body.code);
    delete req.session.saTotpSetup;
    await audit(req, 'superadmin.2fa_enabled', { target: `superadmin:${req.session.superadminId}` });
    flash(req, 'success', '2FA aktif. Login berikutnya meminta kode autentikator.');
    res.redirect(303, '/superadmin/account');
}, '/superadmin/account'));

router.post('/account/2fa/disable', handle(async (req, res) => {
    if (!(await team.verifyLoginCode(req.session.superadminId, req.body.code))) throw Object.assign(new Error('Kode autentikator salah'), { status: 422 });
    await team.disableTotp(req.session.superadminId);
    await audit(req, 'superadmin.2fa_disabled', { target: `superadmin:${req.session.superadminId}` });
    flash(req, 'success', '2FA dimatikan.');
    res.redirect(303, '/superadmin/account');
}, '/superadmin/account'));

// ===== Audit log =====
function auditFilter(q) {
    const d = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
    return {
        from: d(q.from), to: d(q.to), actorType: ['superadmin', 'tenant_admin', 'system', 'public'].includes(q.actor_type) ? q.actor_type : '',
        action: str(q.action, 60), tenant: str(q.tenant, 60), ip: str(q.ip, 45),
    };
}

async function auditRows(f, limit) {
    const r = await runAsPlatform(() =>
        require('../../services/pgPool').query(
            `SELECT a.id, a.actor_type, a.actor_id, a.action, a.target, a.detail, a.ip_address, a.user_agent, a.created_at,
                    t.name AS tenant_name, t.slug AS tenant_slug, s.name AS superadmin_name
               FROM public.saas_audit_logs a
               LEFT JOIN public.tenants t ON t.id = a.tenant_id
               LEFT JOIN public.saas_superadmins s ON a.actor_type = 'superadmin' AND s.id::text = a.actor_id
              WHERE ($1::date IS NULL OR a.created_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Jakarta'))
                AND ($2::date IS NULL OR a.created_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta'))
                AND ($3 = '' OR a.actor_type = $3)
                AND ($4 = '' OR a.action ILIKE '%' || $4 || '%')
                AND ($5 = '' OR t.slug ILIKE '%' || $5 || '%' OR t.name ILIKE '%' || $5 || '%')
                AND ($6 = '' OR a.ip_address::text LIKE $6 || '%')
              ORDER BY a.created_at DESC LIMIT $7`,
            [f.from, f.to, f.actorType, f.action.replace(/[%_\\]/g, (c) => `\\${c}`), f.tenant.replace(/[%_\\]/g, (c) => `\\${c}`), f.ip.replace(/[^0-9a-fA-F:.]/g, ''), limit]
        )
    );
    return r.rows;
}

router.get('/audit-logs', handle(async (req, res) => {
    const f = auditFilter(req.query);
    view(req, res, 'audit-logs', { logs: await auditRows(f, 300), filter: f });
}));

router.get('/audit-logs/export.csv', handle(async (req, res) => {
    const f = auditFilter(req.query);
    const rows = await auditRows(f, 20000);
    await audit(req, 'audit.exported', { detail: { filter: f, rows: rows.length } });
    sendCsv(res, `audit-log-${new Date().toISOString().slice(0, 10)}.csv`,
        ['Waktu', 'Aktor', 'ID aktor', 'Aksi', 'Workspace', 'Target', 'IP', 'Detail'],
        rows.map((a) => [a.created_at, a.actor_type, a.superadmin_name || a.actor_id || '', a.action, a.tenant_slug || '', a.target || '', a.ip_address || '', JSON.stringify(a.detail || {})]));
}));

module.exports = router;
