-- 011 — Tabel pendukung SaaS komersial (Phase 6). Hanya MENAMBAH objek; tidak mengubah/menghapus data.

-- Email admin (login terpadu dengan email & reset password). Nullable: admin lama tetap valid.
ALTER TABLE public.admins ADD COLUMN IF NOT EXISTS email TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_admins_tenant_email ON public.admins (tenant_id, lower(email)) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_admins_email_lower ON public.admins (lower(email)) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_admins_username_lower ON public.admins (lower(username));

-- Token sekali pakai lintas host: SSO platform → workspace, reset password, impersonation superadmin.
-- Hanya hash token yang disimpan. Platform-only (RLS).
CREATE TABLE IF NOT EXISTS public.saas_auth_tokens (
    id              BIGSERIAL PRIMARY KEY,
    purpose         TEXT NOT NULL CHECK (purpose IN ('sso', 'password_reset', 'impersonation')),
    token_hash      TEXT NOT NULL,
    tenant_id       UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    admin_id        BIGINT,
    superadmin_id   BIGINT REFERENCES public.saas_superadmins(id) ON DELETE SET NULL,
    expires_at      TIMESTAMPTZ NOT NULL,
    used_at         TIMESTAMPTZ,
    created_ip      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_saas_auth_tokens_hash ON public.saas_auth_tokens (token_hash);
CREATE INDEX IF NOT EXISTS idx_saas_auth_tokens_expiry ON public.saas_auth_tokens (expires_at);

-- Pengaturan platform (rekening bank, payment gateway platform). Secret terenkripsi AES-256-GCM di aplikasi.
CREATE TABLE IF NOT EXISTS public.saas_platform_settings (
    key             TEXT PRIMARY KEY,
    value_json      JSONB,
    is_encrypted    BOOLEAN NOT NULL DEFAULT false,
    updated_by      BIGINT REFERENCES public.saas_superadmins(id) ON DELETE SET NULL,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.saas_auth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saas_auth_tokens FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_only ON public.saas_auth_tokens;
CREATE POLICY platform_only ON public.saas_auth_tokens AS PERMISSIVE FOR ALL
    USING ((SELECT public.app_bypass_rls()))
    WITH CHECK ((SELECT public.app_bypass_rls()));

ALTER TABLE public.saas_platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saas_platform_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_only ON public.saas_platform_settings;
CREATE POLICY platform_only ON public.saas_platform_settings AS PERMISSIVE FOR ALL
    USING ((SELECT public.app_bypass_rls()))
    WITH CHECK ((SELECT public.app_bypass_rls()));

-- saas_plans dibaca publik (halaman harga) tetapi hanya platform yang boleh mengubah.
ALTER TABLE public.saas_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saas_plans FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS plans_read ON public.saas_plans;
CREATE POLICY plans_read ON public.saas_plans AS PERMISSIVE FOR SELECT USING (true);
DROP POLICY IF EXISTS plans_write ON public.saas_plans;
CREATE POLICY plans_write ON public.saas_plans AS PERMISSIVE FOR ALL
    USING ((SELECT public.app_bypass_rls()))
    WITH CHECK ((SELECT public.app_bypass_rls()));
