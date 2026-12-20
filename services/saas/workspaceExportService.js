'use strict';

/**
 * Mode SaaS — ekspor data milik SATU workspace (pengganti unduh/restore file database utuh di sisi ISP).
 *
 * Isi: setiap tabel schema public yang punya kolom tenant_id, dibaca di konteks tenant (RLS memastikan hanya baris
 * workspace ini). Kolom rahasia (password/secret/token/hash/OTP/API key) tidak ikut diekspor. Format JSON atau CSV
 * per tabel di dalam satu ZIP. Backup/restore database PostgreSQL utuh hanya di /superadmin/maintenance.
 */
const archiver = require('../../utils/archiverCompat');

const SKIP_TABLES = new Set(['tenant_settings', 'user_sessions', 'saas_auth_tokens']);
const SECRET_COL_RE = /(pass(word)?|secret|token|hash|otp|pin_code|api_?key|private_?key|credential|session)/i;
const MAX_ROWS_PER_TABLE = 250000;

function pg() {
    return require('../pgPool');
}

/** Tabel tenant di schema public + kolom yang boleh diekspor (kolom rahasia dibuang). */
async function exportableTables() {
    const r = await pg().query(
        `SELECT c.table_name, array_agg(c.column_name::text ORDER BY c.ordinal_position) AS cols
           FROM information_schema.columns c
           JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
          WHERE c.table_schema = 'public'
            AND c.table_name IN (SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenant_id')
          GROUP BY c.table_name ORDER BY c.table_name`
    );
    return r.rows
        .filter((row) => !SKIP_TABLES.has(row.table_name) && !row.table_name.startsWith('saas_'))
        .map((row) => ({ table: row.table_name, cols: row.cols.filter((c) => c !== 'tenant_id' && !SECRET_COL_RE.test(c)) }))
        .filter((t) => t.cols.length > 0);
}

function csvCell(v) {
    if (v === null || v === undefined) return '';
    const s = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(cols, rows) {
    const lines = [cols.map(csvCell).join(',')];
    for (const row of rows) lines.push(cols.map((c) => csvCell(row[c])).join(','));
    return `\ufeff${lines.join('\r\n')}\r\n`;
}

const qi = (name) => `"${String(name).replace(/"/g, '""')}"`;

/**
 * Tulis ZIP ekspor ke stream. Wajib dipanggil di dalam runWithTenant (RLS); menolak bila tidak ada konteks tenant.
 * @returns {Promise<{ tables: number, rows: number }>}
 */
async function writeExport(stream, { format = 'json', tenant } = {}) {
    const { getCurrentTenantId } = require('../tenantContext');
    const tenantId = getCurrentTenantId();
    if (!tenantId || !tenant || tenant.id !== tenantId) throw new Error('Ekspor hanya dapat dijalankan di konteks workspace');
    const fmt = format === 'csv' ? 'csv' : 'json';
    const archive = archiver('zip', { zlib: { level: 6 } });
    const done = new Promise((resolve, reject) => {
        archive.on('error', reject);
        stream.on('close', resolve);
        stream.on('finish', resolve);
    });
    archive.pipe(stream);
    const summary = [];
    let total = 0;
    for (const { table, cols } of await exportableTables()) {
        const r = await pg().query(`SELECT ${cols.map(qi).join(', ')} FROM public.${qi(table)} WHERE tenant_id = $1 LIMIT ${MAX_ROWS_PER_TABLE}`, [tenantId]);
        if (!r.rows.length) continue;
        total += r.rows.length;
        summary.push({ table, rows: r.rows.length, truncated: r.rows.length >= MAX_ROWS_PER_TABLE });
        archive.append(fmt === 'csv' ? toCsv(cols, r.rows) : JSON.stringify(r.rows, null, 1), { name: `${table}.${fmt}` });
    }
    archive.append(
        JSON.stringify({ workspace: { slug: tenant.slug, name: tenant.name }, exportedAt: new Date().toISOString(), format: fmt, tables: summary, note: 'Kolom rahasia (password, token, secret, API key) tidak disertakan.' }, null, 2),
        { name: 'manifest.json' }
    );
    await archive.finalize();
    await done;
    return { tables: summary.length, rows: total };
}

module.exports = { writeExport, exportableTables, toCsv, SECRET_COL_RE };
