-- 010_runtime_columns_and_type_alignment.sql
-- Phase 3: objek yang di SQLite dibuat oleh kode saat runtime (ALTER TABLE ... ADD COLUMN lazy) dan
-- penyelarasan tipe kolom yang di SQLite "lolos" berkat type affinity tetapi gagal di PostgreSQL.
-- Non-destruktif: hanya ADD COLUMN IF NOT EXISTS dan konversi tipe yang lossless (gagal keras bila tidak).

-- 1. Kolom lazy dari routes/adminMappingNew.js (ensureCol) — belum pernah terpicu di data produksi.
ALTER TABLE public.cable_routes ADD COLUMN IF NOT EXISTS coordinates TEXT;
ALTER TABLE public.odps ADD COLUMN IF NOT EXISTS uplink_coordinates TEXT;

-- 2. onu_index berisi string PON ("1/2/3:4") di customers (TEXT); salinannya di formulir PSB teknisi
--    ikut TEXT agar COALESCE(c.onu_index, s.onu_index) valid. BIGINT → TEXT lossless.
DO $$
BEGIN
    IF (SELECT format_type(atttypid, atttypmod) FROM pg_attribute
        WHERE attrelid = 'public.technician_psb_submissions'::regclass AND attname = 'onu_index') <> 'text' THEN
        ALTER TABLE public.technician_psb_submissions ALTER COLUMN onu_index TYPE TEXT USING onu_index::text;
    END IF;
END $$;

-- 3. voucher_purchases.payment_transaction_id merujuk payment_gateway_transactions(id) (FK di SQLite),
--    tetapi dideklarasikan TEXT sehingga FK dilewati generator dan `IN (SELECT id ...)` gagal (text = bigint).
--    Data produksi: seluruhnya NULL. Nilai non-numerik akan menggagalkan migrasi (bukan dibuang diam-diam).
DO $$
BEGIN
    IF (SELECT format_type(atttypid, atttypmod) FROM pg_attribute
        WHERE attrelid = 'public.voucher_purchases'::regclass AND attname = 'payment_transaction_id') <> 'bigint' THEN
        ALTER TABLE public.voucher_purchases
            ALTER COLUMN payment_transaction_id TYPE BIGINT USING NULLIF(btrim(payment_transaction_id), '')::bigint;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_voucher_purchases_payment_transaction_id') THEN
        ALTER TABLE public.voucher_purchases
            ADD CONSTRAINT fk_voucher_purchases_payment_transaction_id
            FOREIGN KEY (payment_transaction_id) REFERENCES public.payment_gateway_transactions(id);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_voucher_purchases_payment_transaction_id
    ON public.voucher_purchases (tenant_id, payment_transaction_id);

-- 4. Masa berlaku sertifikat TTE disimpan ISO-8601 ("2029-12-14T13:04:43.000Z") dan dibandingkan dengan
--    datetime('now'). TIMESTAMPTZ + format keluaran iso menjaga nilai yang dibaca kode tetap identik.
DO $$
DECLARE c TEXT;
BEGIN
    FOREACH c IN ARRAY ARRAY['not_before', 'not_after'] LOOP
        IF (SELECT format_type(atttypid, atttypmod) FROM pg_attribute
            WHERE attrelid = 'public.digital_signature_certificates'::regclass AND attname = c) <> 'timestamp with time zone' THEN
            EXECUTE format('ALTER TABLE public.digital_signature_certificates ALTER COLUMN %I TYPE TIMESTAMPTZ USING NULLIF(btrim(%I), '''')::timestamptz', c, c);
        END IF;
        EXECUTE format('COMMENT ON COLUMN public.digital_signature_certificates.%I IS %L', c, 'fmt:iso');
    END LOOP;
END $$;
