'use strict';

/**
 * Router bersama wizard "Migrasi dari SQLite (billing.db)" untuk dua pintu masuk:
 *   - /admin/settings/migrate-sqlite            (pemilik workspace; routes/adminSqliteMigration.js)
 *   - /superadmin/tenants/:id/import-sqlite     (tim platform; routes/superadmin/tenants.js)
 * Logika ada di services/saasSqliteImporterService.js; file ini hanya HTTP + render.
 *
 *   GET  /                      halaman wizard (?job=<uuid> untuk job tertentu)
 *   POST /analyze               upload billing.db → analisis dry-run → redirect ?job=
 *   POST /jobs/:job/execute     mulai impor (mode, konfirmasi slug, override kuota khusus superadmin)
 *   GET  /jobs/:job/status      JSON progres (polling UI)
 *   POST /jobs/:job/cancel      batalkan job yang belum dieksekusi + hapus file
 */
const express = require('express');
const logger = require('../config/logger');
const importer = require('../services/saasSqliteImporterService');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * @param {object} o
 * @param {(req) => string} o.tenantId
 * @param {(req) => object} o.actor        { role: 'admin'|'superadmin', id, ip, userAgent }
 * @param {(req) => string} o.baseUrl
 * @param {(req, res, data) => any} o.render
 */
function createWizardRouter(o) {
    const router = express.Router({ mergeParams: true });

    const page = async (req, res, extra = {}) => {
        const tenantId = o.tenantId(req);
        let job = null;
        const jobUuid = extra.jobUuid || req.query.job;
        if (jobUuid && UUID_RE.test(String(jobUuid))) job = await importer.getJob(tenantId, jobUuid).catch(() => null);
        const jobs = await importer.listJobs(tenantId, 8).catch(() => []);
        return o.render(req, res, {
            job,
            jobs,
            base: o.baseUrl(req),
            role: o.actor(req).role,
            tiers: importer.TIERS,
            maxMb: Math.round(importer.MAX_UPLOAD_BYTES / 1024 / 1024),
            error: extra.error || null,
            notice: extra.notice || null,
        });
    };

    const fail = (req, res, err, jobUuid) => {
        if (!(err instanceof importer.ImportError)) {
            logger.error(`[SQLITE-IMPORT] ${err.stack || err.message}`);
            return page(req, res.status(500), { error: 'Terjadi kesalahan saat memproses migrasi. Coba lagi.', jobUuid });
        }
        return page(req, res.status(err.status || 400), { error: err.message, jobUuid });
    };

    router.get('/', (req, res, next) => page(req, res).catch(next));

    router.post('/analyze', importer.uploadMiddleware(), async (req, res, next) => {
        try {
            if (req.sqliteImportError) return page(req, res.status(400), { error: req.sqliteImportError });
            if (!req.file) return page(req, res.status(400), { error: 'Pilih file billing.db terlebih dahulu.' });
            const job = await importer.analyzeUpload({
                tenantId: o.tenantId(req),
                jobUuid: req.sqliteImportJob,
                file: req.file.path,
                actor: o.actor(req),
            });
            return res.redirect(303, `${o.baseUrl(req)}?job=${job.job_uuid}`);
        } catch (err) {
            return fail(req, res, err).catch(next);
        }
    });

    router.post('/jobs/:job/execute', async (req, res, next) => {
        const jobUuid = String(req.params.job || '');
        try {
            if (!UUID_RE.test(jobUuid)) return page(req, res.status(404), { error: 'Job tidak ditemukan.' });
            const actor = o.actor(req);
            await importer.startExecute({
                tenantId: o.tenantId(req),
                jobUuid,
                mode: req.body && req.body.mode,
                confirmSlug: req.body && req.body.confirmSlug,
                quotaOverride: actor.role === 'superadmin' && req.body && req.body.quotaOverride === '1',
                actor,
            });
            return res.redirect(303, `${o.baseUrl(req)}?job=${jobUuid}`);
        } catch (err) {
            return fail(req, res, err, jobUuid).catch(next);
        }
    });

    router.get('/jobs/:job/status', async (req, res) => {
        try {
            const job = await importer.getJob(o.tenantId(req), String(req.params.job || ''));
            res.set('Cache-Control', 'no-store');
            return res.json({
                success: true,
                status: job.status,
                progress: job.progress,
                error: job.status === 'failed' ? job.error_message : null,
            });
        } catch (err) {
            return res.status(err.status || 500).json({ success: false, message: err instanceof importer.ImportError ? err.message : 'Gagal membaca status.' });
        }
    });

    router.post('/jobs/:job/cancel', async (req, res, next) => {
        try {
            await importer.cancelJob(o.tenantId(req), String(req.params.job || ''));
            return res.redirect(303, o.baseUrl(req));
        } catch (err) {
            return fail(req, res, err).catch(next);
        }
    });

    return router;
}

module.exports = { createWizardRouter };
