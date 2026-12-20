#!/usr/bin/env node
'use strict';

/**
 * Runner migrasi PostgreSQL (migrations/postgres/NNN_*.sql).
 *
 *  - Memakai DATABASE_URL (role owner), bukan role runtime aplikasi.
 *  - Setiap file dijalankan dalam satu transaksi; tercatat di public.schema_migrations beserta checksum.
 *  - File yang sudah diterapkan lalu isinya berubah → GAGAL (buat file migrasi baru),
 *    kecuali `--reapply-changed` (khusus development, file harus idempotent).
 *  - Advisory lock mencegah dua proses migrasi berjalan bersamaan.
 *
 * Pemakaian: node scripts/pg/migrate.js [--status] [--reapply-changed]
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

const DIR = path.join(__dirname, '..', '..', 'migrations', 'postgres');
const LOCK_KEY = 728_301_001;

async function main() {
    const args = new Set(process.argv.slice(2));
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL belum di-set di .env');
    const client = new Client({ connectionString: process.env.DATABASE_URL, options: '-c TimeZone=UTC -c search_path=public,gis,logs' });
    await client.connect();
    try {
        await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
        await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
            version TEXT PRIMARY KEY,
            checksum TEXT NOT NULL,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            duration_ms INTEGER
        )`);
        const applied = new Map((await client.query('SELECT version, checksum, applied_at FROM public.schema_migrations')).rows.map((r) => [r.version, r]));
        const files = fs.readdirSync(DIR).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();

        if (args.has('--status')) {
            for (const f of files) {
                const sum = checksum(f);
                const a = applied.get(f);
                console.log(`${a ? (a.checksum === sum ? '✔ applied ' : '⚠ changed ') : '· pending '} ${f}`);
            }
            return;
        }

        let ran = 0;
        for (const f of files) {
            const sql = fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\r\n/g, '\n');
            const sum = checksum(f);
            const prev = applied.get(f);
            if (prev && prev.checksum === sum) continue;
            if (prev && !args.has('--reapply-changed')) {
                throw new Error(`Migrasi ${f} sudah diterapkan tetapi isinya berubah. Buat file migrasi baru (atau --reapply-changed di development).`);
            }
            const t0 = Date.now();
            process.stdout.write(`→ ${f} ... `);
            await client.query('BEGIN');
            try {
                await client.query(sql);
                await client.query(
                    `INSERT INTO public.schema_migrations(version, checksum, duration_ms) VALUES ($1, $2, $3)
                     ON CONFLICT (version) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now(), duration_ms = EXCLUDED.duration_ms`,
                    [f, sum, Date.now() - t0]
                );
                await client.query('COMMIT');
            } catch (e) {
                await client.query('ROLLBACK').catch(() => {});
                console.log('GAGAL');
                const pos = e.position ? ` (posisi ${e.position}: …${sql.slice(Math.max(0, e.position - 120), Number(e.position) + 80).replace(/\s+/g, ' ')}…)` : '';
                throw new Error(`${f}: ${e.message}${pos}`);
            }
            console.log(`ok (${Date.now() - t0} ms)`);
            ran++;
        }
        console.log(ran ? `Selesai: ${ran} migrasi diterapkan.` : 'Tidak ada migrasi baru.');
    } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
        await client.end();
    }
}

// Checksum atas isi ber-akhir-baris LF: checkout Windows (core.autocrlf) yang menghasilkan CRLF tidak dianggap
// "isi berubah". Untuk file LF hasilnya identik dengan checksum lama yang sudah tercatat di schema_migrations.
function checksum(file) {
    const text = fs.readFileSync(path.join(DIR, file), 'utf8').replace(/\r\n/g, '\n');
    return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

main().catch((e) => {
    console.error('Migrasi gagal:', e.message);
    process.exit(1);
});
