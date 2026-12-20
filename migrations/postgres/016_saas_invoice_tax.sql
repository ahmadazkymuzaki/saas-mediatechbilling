-- 016 — PPN opsional pada invoice langganan SaaS (Pengaturan Platform → Kebijakan Trial & Billing).
-- Kolom baru saja; invoice lama tetap tax_amount = 0. Idempotent.
ALTER TABLE public.saas_invoices ADD COLUMN IF NOT EXISTS tax_percent NUMERIC(5,2) NOT NULL DEFAULT 0;
ALTER TABLE public.saas_invoices ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
