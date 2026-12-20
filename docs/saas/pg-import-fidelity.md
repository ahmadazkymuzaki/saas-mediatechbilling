# Fidelitas Baca Aplikasi: SQLite vs PostgreSQL

Dibuat oleh `scripts/pg/migrate-sqlite-to-pg.js --verify-only` pada 2026-12-19T23:39:30.779Z untuk tenant `mediatech`.
Sampel: 200 baris pertama + 200 baris terakhir per tabel, dibaca lewat `services/pgPool.dbAll` (role aplikasi, RLS, translator, format timestamp), dibandingkan per kolom dengan SQLite.

| Item | Hasil |
|---|---|
| Tabel diperiksa | 244 |
| Baris / nilai dibandingkan | 24.288 / 301.502 |
| Baris tidak terbaca aplikasi | 0 |
| Tabel dengan nilai BERBEDA | **0** |

Kategori: **normalized** = '' menjadi NULL di kolom angka/tanggal (disengaja). **notation** = waktu yang sama, notasi berbeda (pecahan detik dibuang, ISO↔spasi, kolom DATE). **converted** = ISO-UTC yang sengaja dikonversi ke WIB-naif dan cocok dengan nilai harapan. **diff** = nilai berbeda (harus 0).

## ISO-UTC dikonversi ke WIB-naif sesuai keputusan §12.4 (converted)

| Tabel | Kolom × jumlah (contoh kunci) |
|---|---|
| `public.invoices` | payment_date ×106 (1759, 1761, 1762) |
| `public.technician_sessions` | expires_at ×95 (1, 2, 3) |

## Notasi waktu berbeda, waktu sama (notation)

| Tabel | Kolom × jumlah (contoh kunci) |
|---|---|
| `public.customer_usage` | last_updated ×196 (3573, 3572, 3571) |
| `public.customers` | join_date ×23 (9422, 9421, 9420) |

## '' → NULL (normalized)

| Tabel | Kolom × jumlah (contoh kunci) |
|---|---|
| `public.cable_routes` | odp_attenuation ×180 (9, 10, 11); house_attenuation ×180 (9, 10, 11) |
| `public.customers` | odp_id ×159 (8980, 8981, 8983) |
| `public.odps` | input_attenuation ×55 (9, 10, 11) |
| `public.technician_psb_submissions` | odp_id ×3 (1, 2, 5) |

