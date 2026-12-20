'use strict';

/**
 * Kebijakan billing platform yang dibaca di jalur panas (sinkron). Sumber: Pengaturan Platform → billing_policy
 * (cache ≤ 30 detik), fallback SAAS_GRACE_DAYS di .env. Satu titik agar resolver tenant, worker, dan panel
 * superadmin selalu memakai masa tenggang yang sama.
 */
function policy() {
    try {
        return require('./platformSettingsService').getSync().billing_policy || {};
    } catch (_) {
        return {};
    }
}

function graceDays() {
    const p = policy();
    const fromDb = Number(p.grace_days);
    if (Number.isInteger(fromDb) && fromDb >= 0 && fromDb <= 60) return fromDb;
    const n = Number(process.env.SAAS_GRACE_DAYS || 3);
    return Number.isFinite(n) && n >= 0 ? n : 3;
}

function trialDays() {
    const n = Number(policy().trial_days);
    return Number.isInteger(n) && n >= 0 && n <= 90 ? n : 14;
}

/** Persentase PPN (0 bila nonaktif). */
function ppnPercent() {
    const p = policy();
    if (!p.ppn_enabled) return 0;
    const n = Number(p.ppn_percent);
    return Number.isFinite(n) && n > 0 && n <= 30 ? n : 0;
}

module.exports = { graceDays, trialDays, ppnPercent };
