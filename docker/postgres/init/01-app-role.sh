#!/bin/sh
# Dijalankan image postgres HANYA saat volume data pertama kali diinisialisasi.
# Membuat role runtime aplikasi: NOSUPERUSER NOBYPASSRLS → Row-Level Security benar-benar berlaku.
# Grant tabel diberikan oleh migrations/postgres/009_app_role_grants.sql (container "migrate").
set -eu
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD wajib diisi}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
     -v app_password="$APP_DB_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE mediatech_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mediatech_app') \gexec
SQL
