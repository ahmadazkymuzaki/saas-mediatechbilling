-- 012 — Tabel konfigurasi singleton (CHECK id = 1) menjadi satu baris PER TENANT (Phase 7).
--
-- Di SQLite tabel ini berisi tepat satu baris (id = 1). Skema 003–005 memberi PRIMARY KEY (id), sehingga di
-- PostgreSQL hanya SATU tenant yang bisa menyimpan baris id = 1, dan upsert hasil translator
-- (`ON CONFLICT (tenant_id, id)`) gagal untuk semua tenant: "no unique or exclusion constraint matching".
-- Dampak sebelum migrasi ini: simpan pengaturan email, Google Drive backup, dan konfigurasi migrasi Megadata
-- selalu gagal di mode PostgreSQL.
--
-- Tidak ada data yang diubah: hanya kunci primer diganti (id) → (tenant_id, id). CHECK (id = 1) tetap berlaku,
-- jadi tetap paling banyak satu baris per tenant. Tidak ada FK yang merujuk tabel-tabel ini.

DO $$
DECLARE
    t TEXT;
    pk TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['email_settings', 'backup_drive_configs', 'megadata_migration_config', 'noc_worker_state'] LOOP
        SELECT conname INTO pk FROM pg_constraint WHERE conrelid = format('public.%I', t)::regclass AND contype = 'p';
        -- Idempoten: lewati bila PK sudah (tenant_id, id)
        IF pk IS NOT NULL AND (
            SELECT array_agg(a.attname::text ORDER BY k.o)
              FROM pg_constraint c
              CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(n, o)
              JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n
             WHERE c.conname = pk AND c.conrelid = format('public.%I', t)::regclass
        ) = ARRAY['tenant_id', 'id'] THEN
            CONTINUE;
        END IF;
        IF pk IS NOT NULL THEN
            EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', t, pk);
        END IF;
        EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I PRIMARY KEY (tenant_id, id)', t, t || '_pkey');
        -- Indeks (tenant_id, id) lama kini tercakup PK
        EXECUTE format('DROP INDEX IF EXISTS public.%I', 'idx_' || t || '_tenant');
    END LOOP;
END $$;
