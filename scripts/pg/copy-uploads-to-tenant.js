#!/usr/bin/env node
'use strict';

/**
 * SALIN (bukan pindah) file upload instalasi lama ke folder tenant:
 *   private_uploads/, public/uploads/, data/attendance_photos/  →  <TENANT_STORAGE_ROOT>/<tenantId>/<sama>
 *   logs/trouble_reports.json (tiket gangguan; di mode SaaS dibaca per tenant) →  <root tenant>/logs/trouble_reports.json
 *   Jalankan SEBELUM aplikasi mode SaaS pertama kali dinyalakan: file yang sudah ada di tujuan tidak ditimpa.
 * File sumber tidak diubah/dihapus; file yang sudah ada di tujuan tidak ditimpa.
 *
 *   node scripts/pg/copy-uploads-to-tenant.js --tenant mediatech [--dry-run] [--with-whatsapp-session]
 *
 * --with-whatsapp-session: ikut menyalin sesi WhatsApp (folder dari setting whatsapp_session_path, default
 *   ./whatsapp-session) agar tenant default tidak perlu scan QR ulang. HANYA saat cutover dengan aplikasi lama
 *   sudah dihentikan: dua socket dengan kredensial sama akan saling memutus (conflict) dan bisa merusak sesi.
 */
require('dotenv').config({ quiet: true });
process.env.DB_ENGINE = 'postgres';

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const i = args.indexOf('--tenant');
const slug = (i >= 0 && args[i + 1]) || process.env.DEFAULT_TENANT_SLUG;
const dryRun = args.includes('--dry-run');
const withWaSession = args.includes('--with-whatsapp-session');
const SOURCES = ['private_uploads', 'public/uploads', 'data/attendance_photos'];
const SOURCE_FILES = ['logs/trouble_reports.json'];

function* walkFiles(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, e.name);
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) yield* walkFiles(abs);
        else if (e.isFile()) yield abs;
    }
}

async function main() {
    if (!slug) throw new Error('Gunakan --tenant <slug> (atau set DEFAULT_TENANT_SLUG)');
    const pg = require('../../services/pgPool');
    const { runAsPlatform } = require('../../services/tenantContext');
    const ts = require('../../services/saas/tenantStorage');
    const r = await runAsPlatform(() => pg.query('SELECT id FROM public.tenants WHERE slug = $1', [slug]));
    await pg.close();
    if (!r.rows.length) throw new Error(`Tenant '${slug}' tidak ditemukan`);
    const tenantRoot = ts.storageRoot({ tenant: { id: r.rows[0].id } });

    // Pasangan [folder sumber absolut, folder tujuan relatif di root tenant]
    const pairs = [...SOURCES, ...SOURCE_FILES].map((rel) => [path.join(ts.PROJECT_ROOT, rel), rel]);
    if (withWaSession) {
        const configured = require('../../config/settingsManager').getSetting('whatsapp_session_path', './whatsapp-session');
        pairs.push([path.isAbsolute(configured) ? configured : path.resolve(ts.PROJECT_ROOT, configured), 'whatsapp-session']);
        console.warn('⚠️  Menyalin sesi WhatsApp: pastikan aplikasi lama SUDAH dihentikan sebelum mode SaaS dijalankan.');
    }
    let copied = 0;
    let skipped = 0;
    let bytes = 0;
    for (const [src, destRel] of pairs) {
        if (!fs.existsSync(src)) continue;
        const isDir = fs.statSync(src).isDirectory();
        for (const file of isDir ? walkFiles(src) : [src]) {
            const dest = isDir ? path.join(tenantRoot, destRel, path.relative(src, file)) : path.join(tenantRoot, destRel);
            if (fs.existsSync(dest)) {
                if (!isDir) console.warn(`⚠️  ${destRel} sudah ada di tenant — tidak ditimpa (periksa manual bila isinya kosong).`);
                skipped++;
                continue;
            }
            const size = fs.statSync(file).size;
            if (!dryRun) {
                fs.mkdirSync(path.dirname(dest), { recursive: true });
                fs.copyFileSync(file, dest, fs.constants.COPYFILE_EXCL);
            }
            copied++;
            bytes += size;
        }
    }
    console.log(`Tenant ${slug} → ${tenantRoot}`);
    console.log(`${dryRun ? '[DRY RUN] akan disalin' : 'Disalin'}: ${copied} file (${(bytes / 1048576).toFixed(1)} MB), dilewati (sudah ada): ${skipped}`);
    console.log('File sumber tidak diubah.');
}

main().catch((e) => {
    console.error(`❌ ${e.message}`);
    process.exit(1);
});
