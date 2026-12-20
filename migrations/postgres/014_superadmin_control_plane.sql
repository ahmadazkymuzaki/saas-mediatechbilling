-- 014 — Control plane superadmin: RBAC + 2FA superadmin, kupon promo, pengumuman & broadcast, tiket bantuan B2B,
-- backup PostgreSQL, riwayat update aplikasi, verifikasi DNS custom domain.
-- Hanya MENAMBAH objek/kolom (IF NOT EXISTS); tidak mengubah atau menghapus data yang ada. Idempotent.

-- ===== Superadmin: peran & 2FA =====
ALTER TABLE public.saas_superadmins ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'super_owner';
DO $$ BEGIN
    ALTER TABLE public.saas_superadmins ADD CONSTRAINT saas_superadmins_role_chk CHECK (role IN ('super_owner', 'billing_finance', 'support_ops'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE public.saas_superadmins ADD COLUMN IF NOT EXISTS totp_secret TEXT;          -- terenkripsi AES-256-GCM (SAAS_MASTER_KEY)
ALTER TABLE public.saas_superadmins ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.saas_superadmins ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS uq_saas_superadmins_email ON public.saas_superadmins (email);

-- ===== Tenant: aktivitas terakhir & kupon dari halaman registrasi =====
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS pending_coupon_code TEXT;

-- ===== Kupon promo =====
CREATE TABLE IF NOT EXISTS public.saas_coupons (
    id              BIGSERIAL PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'),
    description     TEXT,
    discount_type   TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
    discount_value  NUMERIC(14,2) NOT NULL CHECK (discount_value > 0),
    max_uses        INTEGER CHECK (max_uses IS NULL OR max_uses > 0),
    used_count      INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
    plan_ids        BIGINT[] NOT NULL DEFAULT '{}',          -- kosong = semua paket
    billing_cycle   TEXT CHECK (billing_cycle IS NULL OR billing_cycle IN ('monthly', 'yearly')),
    expires_at      TIMESTAMPTZ,
    is_active       BOOLEAN NOT NULL DEFAULT true,
    created_by      BIGINT REFERENCES public.saas_superadmins(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT saas_coupons_percent_chk CHECK (discount_type <> 'percent' OR discount_value <= 100)
);

ALTER TABLE public.saas_invoices ADD COLUMN IF NOT EXISTS subtotal NUMERIC(14,2);
ALTER TABLE public.saas_invoices ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE public.saas_invoices ADD COLUMN IF NOT EXISTS coupon_id BIGINT REFERENCES public.saas_coupons(id) ON DELETE SET NULL;
ALTER TABLE public.saas_invoices ADD COLUMN IF NOT EXISTS coupon_code TEXT;
ALTER TABLE public.saas_invoices ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ;
ALTER TABLE public.saas_invoices ADD COLUMN IF NOT EXISTS created_by_superadmin BIGINT REFERENCES public.saas_superadmins(id) ON DELETE SET NULL;
DO $$ BEGIN
    ALTER TABLE public.saas_invoices ADD CONSTRAINT saas_invoices_discount_chk CHECK (discount_amount >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Satu kupon sekali per workspace; dilepas (released) bila invoice dibatalkan/kedaluwarsa sebelum lunas.
CREATE TABLE IF NOT EXISTS public.saas_coupon_redemptions (
    id              BIGSERIAL PRIMARY KEY,
    coupon_id       BIGINT NOT NULL REFERENCES public.saas_coupons(id) ON DELETE CASCADE,
    tenant_id       UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    invoice_id      BIGINT REFERENCES public.saas_invoices(id) ON DELETE SET NULL,
    discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    status          TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'applied', 'released')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_coupon_redemption_active ON public.saas_coupon_redemptions (coupon_id, tenant_id) WHERE status <> 'released';
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_invoice ON public.saas_coupon_redemptions (invoice_id);

-- ===== Pengumuman (banner di /admin) & broadcast ke owner ISP =====
CREATE TABLE IF NOT EXISTS public.saas_announcements (
    id              BIGSERIAL PRIMARY KEY,
    title           TEXT NOT NULL,
    body            TEXT,
    type            TEXT NOT NULL DEFAULT 'info' CHECK (type IN ('info', 'warning', 'maintenance')),
    starts_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    ends_at         TIMESTAMPTZ,
    is_active       BOOLEAN NOT NULL DEFAULT true,
    created_by      BIGINT REFERENCES public.saas_superadmins(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_saas_announcements_window ON public.saas_announcements (is_active, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS public.saas_broadcasts (
    id              BIGSERIAL PRIMARY KEY,
    channel         TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email')),
    subject         TEXT,
    message         TEXT NOT NULL,
    audience        TEXT NOT NULL DEFAULT 'active' CHECK (audience IN ('all', 'active', 'trial')),
    status          TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'done', 'failed', 'cancelled')),
    total           INTEGER NOT NULL DEFAULT 0,
    sent            INTEGER NOT NULL DEFAULT 0,
    failed          INTEGER NOT NULL DEFAULT 0,
    last_error      TEXT,
    created_by      BIGINT REFERENCES public.saas_superadmins(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at      TIMESTAMPTZ,
    finished_at     TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS public.saas_broadcast_recipients (
    id              BIGSERIAL PRIMARY KEY,
    broadcast_id    BIGINT NOT NULL REFERENCES public.saas_broadcasts(id) ON DELETE CASCADE,
    tenant_id       UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
    target          TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
    error           TEXT,
    sent_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_queue ON public.saas_broadcast_recipients (broadcast_id, status);

-- ===== Tiket bantuan B2B (dibaca/ditulis admin ISP di workspace-nya → tenant_id + RLS tenant) =====
CREATE TABLE IF NOT EXISTS public.saas_support_tickets (
    id                  BIGSERIAL PRIMARY KEY,
    tenant_id           UUID NOT NULL DEFAULT public.app_current_tenant_id() REFERENCES public.tenants(id) ON DELETE CASCADE,
    ticket_number       TEXT NOT NULL UNIQUE,
    subject             TEXT NOT NULL,
    category            TEXT NOT NULL DEFAULT 'umum' CHECK (category IN ('umum', 'tagihan', 'teknis', 'integrasi', 'akun', 'lainnya')),
    priority            TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
    status              TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
    created_by_admin_id BIGINT,
    created_by_name     TEXT,
    assigned_to         BIGINT REFERENCES public.saas_superadmins(id) ON DELETE SET NULL,
    last_reply_by       TEXT CHECK (last_reply_by IS NULL OR last_reply_by IN ('tenant', 'platform')),
    last_reply_at       TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_tenant ON public.saas_support_tickets (tenant_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON public.saas_support_tickets (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_ticket_messages (
    id              BIGSERIAL PRIMARY KEY,
    ticket_id       BIGINT NOT NULL REFERENCES public.saas_support_tickets(id) ON DELETE CASCADE,
    tenant_id       UUID NOT NULL DEFAULT public.app_current_tenant_id() REFERENCES public.tenants(id) ON DELETE CASCADE,
    author_type     TEXT NOT NULL CHECK (author_type IN ('tenant', 'platform')),
    author_id       TEXT,
    author_name     TEXT,
    body            TEXT NOT NULL,
    attachment_path TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket ON public.saas_ticket_messages (ticket_id, created_at);

-- ===== Backup PostgreSQL & riwayat update aplikasi (platform) =====
CREATE TABLE IF NOT EXISTS public.saas_db_backups (
    id              BIGSERIAL PRIMARY KEY,
    file_name       TEXT NOT NULL,
    size_bytes      BIGINT,
    status          TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed', 'deleted')),
    trigger_source  TEXT NOT NULL DEFAULT 'manual' CHECK (trigger_source IN ('manual', 'scheduled')),
    error           TEXT,
    created_by      BIGINT REFERENCES public.saas_superadmins(id) ON DELETE SET NULL,
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at     TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS public.saas_update_runs (
    id              BIGSERIAL PRIMARY KEY,
    status          TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'success', 'failed')),
    from_commit     TEXT,
    to_commit       TEXT,
    steps           JSONB NOT NULL DEFAULT '[]'::jsonb,
    log             TEXT NOT NULL DEFAULT '',
    started_by      BIGINT REFERENCES public.saas_superadmins(id) ON DELETE SET NULL,
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at     TIMESTAMPTZ
);

-- ===== Custom domain: status DNS/SSL & persetujuan =====
ALTER TABLE public.tenant_domains ADD COLUMN IF NOT EXISTS dns_status TEXT;
ALTER TABLE public.tenant_domains ADD COLUMN IF NOT EXISTS dns_detail JSONB;
ALTER TABLE public.tenant_domains ADD COLUMN IF NOT EXISTS dns_checked_at TIMESTAMPTZ;
ALTER TABLE public.tenant_domains ADD COLUMN IF NOT EXISTS ssl_status TEXT;
ALTER TABLE public.tenant_domains ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE public.tenant_domains ADD COLUMN IF NOT EXISTS approved_by BIGINT REFERENCES public.saas_superadmins(id) ON DELETE SET NULL;

-- ===== RLS =====
DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['saas_coupons', 'saas_coupon_redemptions', 'saas_announcements', 'saas_broadcasts',
                             'saas_broadcast_recipients', 'saas_db_backups', 'saas_update_runs'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS platform_only ON public.%I', t);
        EXECUTE format('CREATE POLICY platform_only ON public.%I AS PERMISSIVE FOR ALL '
                       'USING ((SELECT public.app_bypass_rls())) WITH CHECK ((SELECT public.app_bypass_rls()))', t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['saas_support_tickets', 'saas_ticket_messages'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON public.%I AS PERMISSIVE FOR ALL '
                       'USING (tenant_id = (SELECT public.app_current_tenant_id()) OR (SELECT public.app_bypass_rls())) '
                       'WITH CHECK (tenant_id = (SELECT public.app_current_tenant_id()) OR (SELECT public.app_bypass_rls()))', t);
    END LOOP;
END $$;
