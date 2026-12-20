-- 008 — Row-Level Security
-- Semua tabel ber-kolom tenant_id di schema public/gis/logs: ENABLE + FORCE RLS dengan satu policy
--   tenant_id = app.current_tenant_id  ATAU  app.bypass_rls = 'on' (hanya runAsPlatform).
-- FORCE membuat owner tabel pun tunduk pada policy. SUPERUSER / role BYPASSRLS tetap melewati RLS,
-- karena itu runtime aplikasi WAJIB memakai role terpisah (lihat 009 & docs/pg-saas-audit.md D5).
-- Blok ini idempotent dan otomatis mencakup tabel tenant baru bila migrasi dijalankan ulang.

DO $$
DECLARE
    r record;
BEGIN
    FOR r IN
        SELECT c.table_schema, c.table_name
        FROM information_schema.columns c
        JOIN information_schema.tables t
          ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
        WHERE c.column_name = 'tenant_id'
          AND c.table_schema IN ('public', 'gis', 'logs')
          AND c.table_name NOT IN ('saas_audit_logs')   -- audit platform: tenant_id opsional, akses hanya platform
    LOOP
        EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', r.table_schema, r.table_name);
        EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', r.table_schema, r.table_name);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I.%I', r.table_schema, r.table_name);
        EXECUTE format(
            'CREATE POLICY tenant_isolation ON %I.%I AS PERMISSIVE FOR ALL '
            'USING (tenant_id = (SELECT public.app_current_tenant_id()) OR (SELECT public.app_bypass_rls())) '
            'WITH CHECK (tenant_id = (SELECT public.app_current_tenant_id()) OR (SELECT public.app_bypass_rls()))',
            r.table_schema, r.table_name);
    END LOOP;
END
$$;

-- Tabel tenants: tenant hanya melihat barisnya sendiri; platform melihat semua.
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_self ON public.tenants;
CREATE POLICY tenant_self ON public.tenants AS PERMISSIVE FOR ALL
    USING (id = (SELECT public.app_current_tenant_id()) OR (SELECT public.app_bypass_rls()))
    WITH CHECK ((SELECT public.app_bypass_rls()));

-- saas_audit_logs & saas_superadmins: hanya konteks platform.
ALTER TABLE public.saas_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saas_audit_logs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_only ON public.saas_audit_logs;
CREATE POLICY platform_only ON public.saas_audit_logs AS PERMISSIVE FOR ALL
    USING ((SELECT public.app_bypass_rls()))
    WITH CHECK ((SELECT public.app_bypass_rls()) OR tenant_id = (SELECT public.app_current_tenant_id()));

ALTER TABLE public.saas_superadmins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saas_superadmins FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_only ON public.saas_superadmins;
CREATE POLICY platform_only ON public.saas_superadmins AS PERMISSIVE FOR ALL
    USING ((SELECT public.app_bypass_rls()))
    WITH CHECK ((SELECT public.app_bypass_rls()));
