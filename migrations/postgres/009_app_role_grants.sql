-- 009 — Hak akses role runtime aplikasi
-- Role dibuat oleh `npm run db:create-app-role` (password tidak pernah ditulis di file migrasi).
-- Role ini NOSUPERUSER NOBYPASSRLS sehingga policy RLS (008) benar-benar berlaku.
-- Role TIDAK punya hak DDL: perubahan skema hanya lewat migrasi (DATABASE_URL owner).

DO $$
DECLARE
    app_role text := 'mediatech_app';
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
        RAISE NOTICE 'Role % belum ada — lewati grant (jalankan npm run db:create-app-role lalu npm run db:migrate)', app_role;
        RETURN;
    END IF;

    EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), app_role);
    EXECUTE format('GRANT USAGE ON SCHEMA public, gis, logs TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public, gis, logs TO %I', app_role);
    EXECUTE format('GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public, gis, logs TO %I', app_role);
    EXECUTE format('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO %I', app_role);
    -- Tabel/sequence yang dibuat migrasi berikutnya oleh owner otomatis ikut ter-grant
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public, gis, logs GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', app_role);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public, gis, logs GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO %I', app_role);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO %I', app_role);
END
$$;
