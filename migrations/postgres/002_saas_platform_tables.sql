-- 002 — Tabel platform SaaS + fungsi bantu tenant/RLS + fungsi trigger bersama

-- ===== Fungsi konteks tenant =====
CREATE OR REPLACE FUNCTION public.app_current_tenant_id() RETURNS uuid
    LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.current_tenant_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION public.app_bypass_rls() RETURNS boolean
    LANGUAGE sql STABLE AS
$$ SELECT COALESCE(current_setting('app.bypass_rls', true), '') = 'on' $$;

-- ===== Paket langganan =====
CREATE TABLE IF NOT EXISTS public.saas_plans (
    id              BIGSERIAL PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9_-]{1,31}$'),
    name            TEXT NOT NULL,
    tagline         TEXT,
    description     TEXT,
    price_monthly   NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (price_monthly >= 0),
    price_yearly    NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (price_yearly >= 0),
    -- NULL = tanpa batas
    max_customers   INTEGER CHECK (max_customers IS NULL OR max_customers >= 0),
    max_routers     INTEGER CHECK (max_routers IS NULL OR max_routers >= 0),
    max_olts        INTEGER CHECK (max_olts IS NULL OR max_olts >= 0),
    max_aps         INTEGER CHECK (max_aps IS NULL OR max_aps >= 0),
    max_admins      INTEGER CHECK (max_admins IS NULL OR max_admins >= 0),
    features        JSONB NOT NULL DEFAULT '{}'::jsonb,
    trial_days      INTEGER NOT NULL DEFAULT 14 CHECK (trial_days >= 0),
    is_active       BOOLEAN NOT NULL DEFAULT true,
    is_public       BOOLEAN NOT NULL DEFAULT true,
    is_popular      BOOLEAN NOT NULL DEFAULT false,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===== Tenant (ISP) =====
CREATE TABLE IF NOT EXISTS public.tenants (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug                TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])?$'),
    name                TEXT NOT NULL,
    legal_name          TEXT,
    owner_name          TEXT,
    owner_email         TEXT,
    owner_phone         TEXT,
    plan_id             BIGINT REFERENCES public.saas_plans(id) ON DELETE RESTRICT,
    billing_cycle       TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'yearly')),
    status              TEXT NOT NULL DEFAULT 'trial' CHECK (status IN ('trial', 'active', 'suspended', 'expired', 'cancelled')),
    trial_ends_at       TIMESTAMPTZ,
    current_period_end  TIMESTAMPTZ,
    suspended_at        TIMESTAMPTZ,
    suspend_reason      TEXT,
    custom_quota        JSONB NOT NULL DEFAULT '{}'::jsonb,
    onboarding          JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_default          BOOLEAN NOT NULL DEFAULT false,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tenants_status ON public.tenants (status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenants_single_default ON public.tenants (is_default) WHERE is_default;

CREATE TABLE IF NOT EXISTS public.tenant_domains (
    id                  BIGSERIAL PRIMARY KEY,
    tenant_id           UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    domain              TEXT NOT NULL CHECK (domain = lower(domain)),
    kind                TEXT NOT NULL DEFAULT 'custom' CHECK (kind IN ('subdomain', 'custom')),
    is_primary          BOOLEAN NOT NULL DEFAULT false,
    verification_token  TEXT,
    verified_at         TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_domains_domain ON public.tenant_domains (domain);
CREATE INDEX IF NOT EXISTS idx_tenant_domains_tenant ON public.tenant_domains (tenant_id);

-- Pengaturan per tenant (pengganti settings.json). Secret dienkripsi AES-256-GCM di aplikasi.
CREATE TABLE IF NOT EXISTS public.tenant_settings (
    tenant_id       UUID NOT NULL DEFAULT public.app_current_tenant_id() REFERENCES public.tenants(id) ON DELETE CASCADE,
    key             TEXT NOT NULL,
    value_json      JSONB,
    is_encrypted    BOOLEAN NOT NULL DEFAULT false,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, key)
);

-- ===== Superadmin platform =====
CREATE TABLE IF NOT EXISTS public.saas_superadmins (
    id              BIGSERIAL PRIMARY KEY,
    email           TEXT NOT NULL CHECK (email = lower(email)),
    name            TEXT NOT NULL,
    password_hash   TEXT NOT NULL,
    is_active       BOOLEAN NOT NULL DEFAULT true,
    last_login_at   TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_saas_superadmins_email ON public.saas_superadmins (email);

-- ===== Tagihan langganan ISP ke platform =====
CREATE TABLE IF NOT EXISTS public.saas_invoices (
    id                  BIGSERIAL PRIMARY KEY,
    tenant_id           UUID NOT NULL DEFAULT public.app_current_tenant_id() REFERENCES public.tenants(id) ON DELETE RESTRICT,
    invoice_number      TEXT NOT NULL,
    kind                TEXT NOT NULL DEFAULT 'renewal' CHECK (kind IN ('new', 'renewal', 'upgrade', 'downgrade')),
    plan_id             BIGINT NOT NULL REFERENCES public.saas_plans(id) ON DELETE RESTRICT,
    billing_cycle       TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly')),
    period_start        TIMESTAMPTZ,
    period_end          TIMESTAMPTZ,
    amount              NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
    status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'waiting_approval', 'paid', 'cancelled', 'expired')),
    payment_method      TEXT,
    gateway             TEXT,
    gateway_reference   TEXT,
    payment_url         TEXT,
    proof_path          TEXT,
    due_at              TIMESTAMPTZ,
    paid_at             TIMESTAMPTZ,
    approved_by         BIGINT REFERENCES public.saas_superadmins(id) ON DELETE SET NULL,
    notes               TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_saas_invoices_number ON public.saas_invoices (invoice_number);
CREATE INDEX IF NOT EXISTS idx_saas_invoices_tenant ON public.saas_invoices (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_saas_invoices_status ON public.saas_invoices (status);

CREATE TABLE IF NOT EXISTS public.saas_payment_logs (
    id              BIGSERIAL PRIMARY KEY,
    tenant_id       UUID NOT NULL DEFAULT public.app_current_tenant_id() REFERENCES public.tenants(id) ON DELETE RESTRICT,
    invoice_id      BIGINT REFERENCES public.saas_invoices(id) ON DELETE SET NULL,
    gateway         TEXT,
    event           TEXT NOT NULL,
    payload         JSONB,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_saas_payment_logs_invoice ON public.saas_payment_logs (invoice_id);

-- Audit aksi platform (superadmin, impersonation, provisioning). Tanpa RLS: hanya diakses runAsPlatform.
CREATE TABLE IF NOT EXISTS public.saas_audit_logs (
    id              BIGSERIAL PRIMARY KEY,
    actor_type      TEXT NOT NULL CHECK (actor_type IN ('superadmin', 'tenant_admin', 'system', 'public')),
    actor_id        TEXT,
    tenant_id       UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
    action          TEXT NOT NULL,
    target          TEXT,
    detail          JSONB,
    ip_address      TEXT,
    user_agent      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_saas_audit_tenant ON public.saas_audit_logs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_saas_audit_created ON public.saas_audit_logs (created_at DESC);

-- ===== Session store (skema connect-pg-simple) =====
CREATE TABLE IF NOT EXISTS public.user_sessions (
    sid     VARCHAR NOT NULL PRIMARY KEY,
    sess    JSON NOT NULL,
    expire  TIMESTAMP(6) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expire ON public.user_sessions (expire);

-- ===== Fungsi trigger bersama (port trigger SQLite) =====

-- Setara trigger SQLite "AFTER UPDATE … SET <col> = CURRENT_TIMESTAMP / datetime('now','+7 hours')".
-- TG_ARGV: [0] nama kolom, [1] 'utc' | 'wib', [2] 'ts' (timestamptz) | 'text'
CREATE OR REPLACE FUNCTION public.trg_touch_column() RETURNS trigger
    LANGUAGE plpgsql AS
$$
DECLARE
    ts timestamptz := CASE WHEN TG_ARGV[1] = 'wib' THEN now() + interval '7 hours' ELSE now() END;
    val text;
BEGIN
    IF TG_ARGV[2] = 'text' THEN
        val := to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS');
    ELSE
        val := ts::text;
    END IF;
    NEW := jsonb_populate_record(NEW, jsonb_build_object(TG_ARGV[0], val));
    RETURN NEW;
END
$$;

-- Hitung ulang odps.used_ports ketika cable_routes berubah (port dari 3 trigger SQLite).
CREATE OR REPLACE FUNCTION public.trg_odp_used_ports_insert() RETURNS trigger
    LANGUAGE plpgsql AS
$$
BEGIN
    UPDATE public.odps SET used_ports = used_ports + 1 WHERE id = NEW.odp_id;
    RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION public.trg_odp_used_ports_delete() RETURNS trigger
    LANGUAGE plpgsql AS
$$
BEGIN
    UPDATE public.odps SET used_ports = used_ports - 1 WHERE id = OLD.odp_id;
    RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION public.trg_odp_used_ports_change() RETURNS trigger
    LANGUAGE plpgsql AS
$$
BEGIN
    UPDATE public.odps SET used_ports = used_ports - 1 WHERE id = OLD.odp_id;
    UPDATE public.odps SET used_ports = used_ports + 1 WHERE id = NEW.odp_id;
    RETURN NULL;
END
$$;

-- updated_at otomatis untuk tabel platform
DROP TRIGGER IF EXISTS trg_saas_plans_touch ON public.saas_plans;
CREATE TRIGGER trg_saas_plans_touch BEFORE UPDATE ON public.saas_plans FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS trg_tenants_touch ON public.tenants;
CREATE TRIGGER trg_tenants_touch BEFORE UPDATE ON public.tenants FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS trg_saas_invoices_touch ON public.saas_invoices;
CREATE TRIGGER trg_saas_invoices_touch BEFORE UPDATE ON public.saas_invoices FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS trg_saas_superadmins_touch ON public.saas_superadmins;
CREATE TRIGGER trg_saas_superadmins_touch BEFORE UPDATE ON public.saas_superadmins FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
