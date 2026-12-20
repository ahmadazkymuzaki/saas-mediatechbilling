-- 017 — Riwayat job "Migrasi dari SQLite (billing.db)" per workspace.
-- Additive & idempoten. Data impor sendiri masuk ke tabel bisnis yang sudah ada; tabel ini hanya ringkasan job
-- (tanpa isi data pelanggan / secret). Path file sementara disimpan agar file bisa dibersihkan saat kedaluwarsa.
CREATE TABLE IF NOT EXISTS public.tenant_migration_jobs (
    id BIGSERIAL PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    job_uuid UUID NOT NULL,
    initiated_by_role TEXT NOT NULL CHECK (initiated_by_role IN ('admin', 'superadmin')),
    initiated_by_id TEXT,
    status TEXT NOT NULL DEFAULT 'analyzing'
        CHECK (status IN ('analyzing', 'ready', 'running', 'completed', 'failed', 'expired', 'cancelled')),
    mode TEXT CHECK (mode IN ('clean_replace', 'merge')),
    quota_override BOOLEAN NOT NULL DEFAULT FALSE,
    work_dir TEXT,
    summary_json JSONB,
    result_json JSONB,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    files_purged_at TIMESTAMPTZ,
    UNIQUE (tenant_id, job_uuid)
);

CREATE INDEX IF NOT EXISTS idx_tenant_migration_jobs_tenant ON public.tenant_migration_jobs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tenant_migration_jobs_open ON public.tenant_migration_jobs (status, created_at)
    WHERE files_purged_at IS NULL;

ALTER TABLE public.tenant_migration_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_migration_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.tenant_migration_jobs;
CREATE POLICY tenant_isolation ON public.tenant_migration_jobs AS PERMISSIVE FOR ALL
    USING (tenant_id = (SELECT public.app_current_tenant_id()) OR (SELECT public.app_bypass_rls()))
    WITH CHECK (tenant_id = (SELECT public.app_current_tenant_id()) OR (SELECT public.app_bypass_rls()));
