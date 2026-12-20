-- 001 — Extension & schema dasar
-- Satu database PostgreSQL dengan tiga schema: public (billing), gis, logs.
-- search_path aplikasi: public, gis, logs (diset per koneksi oleh services/pgPool.js).

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE SCHEMA IF NOT EXISTS gis;
CREATE SCHEMA IF NOT EXISTS logs;
