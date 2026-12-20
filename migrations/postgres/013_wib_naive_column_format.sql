-- 013 — Format keluaran technician_sessions.expires_at mengikuti konvensi WIB-naif (Phase 7, keputusan audit §12.4).
--
-- Kolom ini diberi COMMENT 'fmt:iso' oleh generator karena mayoritas nilai lama berupa ISO-UTC dari kode lama.
-- Semua penulis & pembanding saat ini memakai datetime('now', '+7 hours' …) (WIB-naif), dan impor kini
-- mengonversi nilai ISO-UTC lama ke WIB-naif. Dengan 'fmt:iso', pgPool akan menambahkan akhiran 'Z' pada nilai
-- WIB-naif (salah 7 jam bila dibaca dengan new Date()). Tanpa COMMENT, keluaran = 'YYYY-MM-DD HH:MM:SS' seperti
-- kolom WIB-naif lain. Hanya metadata; tidak ada data yang diubah.
COMMENT ON COLUMN public.technician_sessions.expires_at IS NULL;
