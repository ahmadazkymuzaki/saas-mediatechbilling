-- Schema public: billing, pelanggan, keuangan, agen/kolektor/kasir, voucher, CMS
-- DIHASILKAN OTOMATIS oleh scripts/pg/generate-schema-from-sqlite.js dari skema SQLite produksi.
-- Sudah direview; jangan di-generate ulang setelah dipakai produksi (buat migrasi baru).

CREATE TABLE IF NOT EXISTS public."admins" (
    "id" BIGSERIAL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "phone_number" TEXT,
    "two_factor_secret" TEXT,
    "is_two_factor_enabled" SMALLINT DEFAULT 0,
    "wa_otp_code" TEXT,
    "wa_otp_expires" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "push_subscription" TEXT,
    "fcm_token" TEXT,
    "permissions" TEXT DEFAULT '["monitoring_view","monitoring_export","monitoring_verify","monitoring_alerts_config"]',
    "name" TEXT,
    "role" TEXT DEFAULT 'admin',
    "is_active" BIGINT DEFAULT 1,
    "phone_country_code" TEXT DEFAULT 'ID',
    "two_factor_recovery_hashes" TEXT,
    "two_factor_updated_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "username")
);
CREATE INDEX IF NOT EXISTS "idx_admins_tenant" ON public."admins" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."agent_balance_requests" (
    "id" BIGSERIAL PRIMARY KEY,
    "agent_id" BIGINT NOT NULL,
    "amount" NUMERIC NOT NULL,
    "status" TEXT DEFAULT 'pending',
    "admin_notes" TEXT,
    "requested_at" TIMESTAMPTZ DEFAULT now(),
    "processed_at" TIMESTAMPTZ,
    "processed_by" BIGINT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (status IN ('pending', 'approved', 'rejected'))
);
CREATE INDEX IF NOT EXISTS "idx_agent_balance_requests_status" ON public."agent_balance_requests" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_agent_balance_requests_agent_id" ON public."agent_balance_requests" (tenant_id, "agent_id");
CREATE INDEX IF NOT EXISTS "idx_agent_balance_requests_tenant" ON public."agent_balance_requests" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."agent_balances" (
    "id" BIGSERIAL PRIMARY KEY,
    "agent_id" BIGINT NOT NULL,
    "balance" NUMERIC DEFAULT 0.00,
    "last_updated" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_agent_balances_agent_id" ON public."agent_balances" (tenant_id, "agent_id");
CREATE INDEX IF NOT EXISTS "idx_agent_balances_tenant" ON public."agent_balances" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."agent_monthly_payments" (
    "id" BIGSERIAL PRIMARY KEY,
    "agent_id" BIGINT NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "invoice_id" BIGINT NOT NULL,
    "payment_amount" NUMERIC NOT NULL,
    "commission_amount" NUMERIC DEFAULT 0.00,
    "payment_method" TEXT DEFAULT 'cash',
    "notes" TEXT,
    "status" TEXT DEFAULT 'completed',
    "paid_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (status IN ('completed', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS "idx_agent_monthly_payments_agent_id" ON public."agent_monthly_payments" (tenant_id, "agent_id");
CREATE INDEX IF NOT EXISTS "idx_agent_monthly_payments_tenant" ON public."agent_monthly_payments" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."agent_notifications" (
    "id" BIGSERIAL PRIMARY KEY,
    "agent_id" BIGINT NOT NULL,
    "notification_type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "is_read" BIGINT DEFAULT 0,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (notification_type IN ('voucher_sold', 'payment_received', 'balance_updated', 'request_approved', 'request_rejected', 'registration_success', 'registration_approved', 'registration_rejected'))
);
CREATE INDEX IF NOT EXISTS "idx_agent_notifications_is_read" ON public."agent_notifications" (tenant_id, "is_read");
CREATE INDEX IF NOT EXISTS "idx_agent_notifications_agent_id" ON public."agent_notifications" (tenant_id, "agent_id");
CREATE INDEX IF NOT EXISTS "idx_agent_notifications_tenant" ON public."agent_notifications" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."agent_payments" (
    "id" BIGSERIAL PRIMARY KEY,
    "agent_id" BIGINT NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "invoice_id" BIGINT NOT NULL,
    "amount" NUMERIC NOT NULL,
    "payment_method" TEXT DEFAULT 'cash',
    "notes" TEXT,
    "status" TEXT DEFAULT 'completed',
    "paid_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (status IN ('completed', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS "idx_agent_payments_invoice_id" ON public."agent_payments" (tenant_id, "invoice_id");
CREATE INDEX IF NOT EXISTS "idx_agent_payments_customer_id" ON public."agent_payments" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_agent_payments_agent_id" ON public."agent_payments" (tenant_id, "agent_id");
CREATE INDEX IF NOT EXISTS "idx_agent_payments_tenant" ON public."agent_payments" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."agent_transactions" (
    "id" BIGSERIAL PRIMARY KEY,
    "agent_id" BIGINT NOT NULL,
    "transaction_type" TEXT NOT NULL,
    "amount" NUMERIC NOT NULL,
    "description" TEXT,
    "reference_id" TEXT,
    "status" TEXT DEFAULT 'completed',
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (transaction_type IN ('deposit', 'withdrawal', 'voucher_sale', 'monthly_payment', 'commission', 'balance_request')),
    CHECK (status IN ('pending', 'completed', 'failed', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS "idx_agent_transactions_created_at" ON public."agent_transactions" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_agent_transactions_type" ON public."agent_transactions" (tenant_id, "transaction_type");
CREATE INDEX IF NOT EXISTS "idx_agent_transactions_agent_id" ON public."agent_transactions" (tenant_id, "agent_id");
CREATE INDEX IF NOT EXISTS "idx_agent_transactions_tenant" ON public."agent_transactions" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."agent_voucher_sales" (
    "id" BIGSERIAL PRIMARY KEY,
    "agent_id" BIGINT NOT NULL,
    "voucher_code" TEXT NOT NULL,
    "package_id" TEXT NOT NULL,
    "package_name" TEXT NOT NULL,
    "customer_phone" TEXT,
    "customer_name" TEXT,
    "price" NUMERIC NOT NULL,
    "commission" NUMERIC DEFAULT 0.00,
    "status" TEXT DEFAULT 'active',
    "sold_at" TIMESTAMPTZ DEFAULT now(),
    "used_at" TIMESTAMPTZ,
    "notes" TEXT,
    "agent_price" NUMERIC DEFAULT 0.00,
    "commission_amount" NUMERIC DEFAULT 0.00,
    "phone_country_code" TEXT DEFAULT 'ID',
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "voucher_code"),
    CHECK (status IN ('active', 'used', 'expired', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS "idx_agent_voucher_sales_agent_id" ON public."agent_voucher_sales" (tenant_id, "agent_id");
CREATE INDEX IF NOT EXISTS "idx_agent_voucher_sales_status" ON public."agent_voucher_sales" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_agent_voucher_sales_code" ON public."agent_voucher_sales" (tenant_id, "voucher_code");
CREATE INDEX IF NOT EXISTS "idx_agent_voucher_sales_tenant" ON public."agent_voucher_sales" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."agents" (
    "id" BIGSERIAL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "password" TEXT NOT NULL,
    "address" TEXT,
    "status" TEXT DEFAULT 'active',
    "commission_rate" NUMERIC DEFAULT 5.00,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "push_subscription" TEXT,
    "fcm_token" TEXT,
    "phone_country_code" TEXT DEFAULT 'ID',
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "phone"),
    UNIQUE (tenant_id, "username"),
    CHECK (status IN ('active', 'inactive', 'suspended'))
);
CREATE INDEX IF NOT EXISTS "idx_agents_username" ON public."agents" (tenant_id, "username");
CREATE INDEX IF NOT EXISTS "idx_agents_status" ON public."agents" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_agents_phone" ON public."agents" (tenant_id, "phone");
CREATE INDEX IF NOT EXISTS "idx_agents_tenant" ON public."agents" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."cashiers" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "status" TEXT DEFAULT 'active',
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "updated_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "phone_country_code" TEXT DEFAULT 'ID',
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "username"),
    CHECK (status IN ('active', 'inactive'))
);
CREATE INDEX IF NOT EXISTS "idx_cashiers_status" ON public."cashiers" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_cashiers_username" ON public."cashiers" (tenant_id, "username");
CREATE INDEX IF NOT EXISTS "idx_cashiers_tenant" ON public."cashiers" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."collector_assignments" (
    "id" BIGSERIAL PRIMARY KEY,
    "collector_id" BIGINT NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "assigned_date" TIMESTAMPTZ DEFAULT now(),
    "status" TEXT DEFAULT 'active',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "collector_id", "customer_id"),
    CHECK (status IN ('active', 'completed', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS "idx_collector_assignments_customer_id" ON public."collector_assignments" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_collector_assignments_collector_id" ON public."collector_assignments" (tenant_id, "collector_id");
CREATE INDEX IF NOT EXISTS "idx_collector_assignments_tenant" ON public."collector_assignments" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."collector_coverage_areas" (
    "collector_id" BIGINT NOT NULL,
    "coverage_area_id" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "collector_id", "coverage_area_id")
);
CREATE INDEX IF NOT EXISTS "idx_collector_coverage_areas_coverage_area_id" ON public."collector_coverage_areas" (tenant_id, "coverage_area_id");
CREATE INDEX IF NOT EXISTS "idx_collector_coverage_areas_collector_id" ON public."collector_coverage_areas" (tenant_id, "collector_id");

CREATE TABLE IF NOT EXISTS public."collector_monthly_summary" (
    "id" BIGSERIAL PRIMARY KEY,
    "collector_id" BIGINT NOT NULL,
    "year" BIGINT NOT NULL,
    "month" BIGINT NOT NULL,
    "total_payments" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "total_commission" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "payment_count" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "updated_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "collector_id", "year", "month")
);
CREATE INDEX IF NOT EXISTS "idx_collector_monthly_summary_tenant" ON public."collector_monthly_summary" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."collector_payment_requests" (
    "id" BIGSERIAL PRIMARY KEY,
    "collector_id" BIGINT NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "amount" NUMERIC NOT NULL,
    "payment_method" TEXT NOT NULL,
    "proof_image" TEXT,
    "notes" TEXT,
    "status" TEXT DEFAULT 'pending',
    "admin_id" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "invoice_ids" TEXT,
    "compensation" NUMERIC DEFAULT 0,
    "admin_notes" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (status IN ('pending', 'approved', 'rejected'))
);
CREATE INDEX IF NOT EXISTS "idx_collector_payment_requests_tenant" ON public."collector_payment_requests" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."collector_payments" (
    "id" BIGSERIAL PRIMARY KEY,
    "collector_id" BIGINT NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "invoice_id" BIGINT NOT NULL,
    "payment_amount" NUMERIC NOT NULL,
    "commission_amount" NUMERIC NOT NULL,
    "payment_method" TEXT DEFAULT 'cash',
    "payment_date" TIMESTAMPTZ DEFAULT now(),
    "notes" TEXT,
    "status" TEXT DEFAULT 'completed',
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "collected_at" TIMESTAMPTZ,
    "admin_id" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (payment_method IN ('cash', 'transfer', 'other')),
    CHECK (status IN ('completed', 'pending', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS "idx_collector_payments_payment_date" ON public."collector_payments" (tenant_id, "payment_date");
CREATE INDEX IF NOT EXISTS "idx_collector_payments_invoice_id" ON public."collector_payments" (tenant_id, "invoice_id");
CREATE INDEX IF NOT EXISTS "idx_collector_payments_customer_id" ON public."collector_payments" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_collector_payments_collector_id" ON public."collector_payments" (tenant_id, "collector_id");
CREATE INDEX IF NOT EXISTS "idx_collector_payments_tenant" ON public."collector_payments" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."collector_remittances" (
    "id" BIGSERIAL PRIMARY KEY,
    "collector_id" BIGINT,
    "admin_name" TEXT,
    "amount" DOUBLE PRECISION,
    "payment_method" TEXT,
    "notes" TEXT,
    "received_at" TIMESTAMPTZ DEFAULT now(),
    "proof_image" TEXT,
    "status" TEXT DEFAULT 'verified',
    "expense_id" BIGINT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN public."collector_remittances"."received_at" IS 'fmt:minute';
CREATE INDEX IF NOT EXISTS "idx_collector_remittances_tenant" ON public."collector_remittances" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."collectors" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "address" TEXT,
    "status" TEXT DEFAULT 'active',
    "commission_rate" NUMERIC DEFAULT 5.00,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "password" TEXT,
    "push_subscription" TEXT,
    "fcm_token" TEXT,
    "phone_country_code" TEXT DEFAULT 'ID',
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "phone"),
    CHECK (status IN ('active', 'inactive', 'suspended'))
);
CREATE INDEX IF NOT EXISTS "idx_collectors_status" ON public."collectors" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_collectors_phone" ON public."collectors" (tenant_id, "phone");
CREATE INDEX IF NOT EXISTS "idx_collectors_tenant" ON public."collectors" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."customer_docs" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT NOT NULL,
    "doc_type" TEXT NOT NULL,
    "telegram_file_id" TEXT,
    "file_path" TEXT,
    "uploaded_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_customer_docs_tenant" ON public."customer_docs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."customer_registration_drafts" (
    "id" BIGSERIAL PRIMARY KEY,
    "draft_token" TEXT NOT NULL,
    "created_by" BIGINT,
    "created_by_user" TEXT NOT NULL,
    "pending_customer_id" BIGINT,
    "current_step" BIGINT NOT NULL DEFAULT 1,
    "completed_steps" TEXT NOT NULL DEFAULT '[]',
    "form_data" TEXT NOT NULL DEFAULT '{}',
    "upload_references" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "idempotency_key" TEXT,
    "submitted_customer_id" BIGINT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "expires_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "draft_token")
);
CREATE UNIQUE INDEX IF NOT EXISTS "idx_reg_drafts_idempotency" ON public."customer_registration_drafts" (tenant_id, "idempotency_key") WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_reg_drafts_expires_at" ON public."customer_registration_drafts" (tenant_id, "expires_at");
CREATE INDEX IF NOT EXISTS "idx_reg_drafts_owner_status" ON public."customer_registration_drafts" (tenant_id, "created_by", "created_by_user", "status");
CREATE INDEX IF NOT EXISTS "idx_customer_registration_drafts_tenant" ON public."customer_registration_drafts" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."customers" (
    "id" BIGSERIAL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "password" TEXT,
    "whatsapp_lid" TEXT,
    "pppoe_username" TEXT,
    "email" TEXT,
    "address" TEXT,
    "latitude" NUMERIC,
    "longitude" NUMERIC,
    "package_id" BIGINT,
    "pppoe_profile" TEXT,
    "status" TEXT DEFAULT 'active',
    "join_date" TIMESTAMPTZ DEFAULT now(),
    "cable_type" TEXT,
    "cable_length" BIGINT,
    "port_number" BIGINT,
    "cable_status" TEXT DEFAULT 'connected',
    "cable_notes" TEXT,
    "auto_suspension" SMALLINT DEFAULT 1,
    "billing_day" BIGINT DEFAULT 15,
    "odp_id" BIGINT,
    "onu_id" BIGINT,
    "pon_id" BIGINT,
    "olt_id" BIGINT,
    "coverage_area_id" BIGINT,
    "static_ip" TEXT,
    "assigned_ip" TEXT,
    "mac_address" TEXT,
    "otp_code" TEXT,
    "otp_expires_at" TIMESTAMPTZ,
    "is_verified" SMALLINT DEFAULT 0,
    "wallet_balance" NUMERIC DEFAULT 0,
    "onu_index" TEXT,
    "olt_shelf" BIGINT,
    "olt_slot" BIGINT,
    "olt_pon" BIGINT,
    "onu_sn" TEXT,
    "olt_rack" BIGINT,
    "last_seen" TIMESTAMPTZ,
    "is_online" SMALLINT DEFAULT 0,
    "bot_status" SMALLINT DEFAULT 1,
    "ktp_filename" TEXT,
    "google_id" TEXT,
    "avatar_url" TEXT,
    "push_subscription" TEXT,
    "is_free" BIGINT DEFAULT 0,
    "router_id" BIGINT,
    "registration_source" TEXT DEFAULT 'manual',
    "pppoe_password" TEXT,
    "ktp_photo_path" TEXT,
    "foto_rumah" TEXT,
    "foto_modem" TEXT,
    "created_by_technician_id" BIGINT,
    "nik" TEXT,
    "onu_type" TEXT DEFAULT 'XPON',
    "approved_by_admin_id" BIGINT,
    "approval_date" TIMESTAMPTZ,
    "updated_at" TIMESTAMPTZ,
    "last_broadcast_at" TIMESTAMPTZ,
    "fcm_token" TEXT,
    "phone_country_code" TEXT DEFAULT 'ID',
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "whatsapp_lid"),
    UNIQUE (tenant_id, "phone"),
    UNIQUE (tenant_id, "username")
);
CREATE INDEX IF NOT EXISTS "idx_customers_registered_by" ON public."customers" (tenant_id, "created_by_technician_id");
CREATE INDEX IF NOT EXISTS "idx_customers_router_id" ON public."customers" (tenant_id, "router_id");
CREATE UNIQUE INDEX IF NOT EXISTS "idx_customers_google_id" ON public."customers" (tenant_id, "google_id");
CREATE INDEX IF NOT EXISTS "idx_customers_package" ON public."customers" (tenant_id, "package_id");
CREATE INDEX IF NOT EXISTS "idx_customers_status" ON public."customers" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_customers_tenant" ON public."customers" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."expenses" (
    "id" BIGSERIAL PRIMARY KEY,
    "description" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "category" TEXT NOT NULL,
    "expense_date" DATE NOT NULL,
    "payment_method" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "purchase_source" TEXT,
    "proof_of_purchase" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_expenses_date" ON public."expenses" (tenant_id, "expense_date");
CREATE INDEX IF NOT EXISTS "idx_expenses_tenant" ON public."expenses" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."finance_account_snapshots" (
    "id" BIGSERIAL PRIMARY KEY,
    "account_id" BIGINT NOT NULL,
    "balance" NUMERIC NOT NULL,
    "notes" TEXT,
    "admin_id" BIGINT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_finance_account_snapshots_tenant" ON public."finance_account_snapshots" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."finance_accounts" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'bank',
    "account_number" TEXT,
    "current_balance" NUMERIC DEFAULT 0,
    "category" TEXT DEFAULT 'asset',
    "is_active" BIGINT DEFAULT 1,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_finance_accounts_tenant" ON public."finance_accounts" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."invoices" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT,
    "package_id" BIGINT,
    "invoice_number" TEXT NOT NULL,
    "amount" NUMERIC NOT NULL,
    "due_date" DATE NOT NULL,
    "status" TEXT DEFAULT 'unpaid',
    "payment_date" TIMESTAMPTZ,
    "payment_method" TEXT,
    "payment_gateway" TEXT,
    "payment_token" TEXT,
    "payment_url" TEXT,
    "payment_status" TEXT DEFAULT 'pending',
    "notes" TEXT,
    "items" TEXT,
    "invoice_type" TEXT DEFAULT 'auto',
    "non_customer_name" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "package_name" TEXT,
    "created_by" BIGINT,
    "description" TEXT,
    "base_amount" NUMERIC,
    "tax_rate" NUMERIC,
    "unique_code" BIGINT DEFAULT 0,
    "payment_proof" TEXT,
    "gateway_url" TEXT,
    "amount_paid" NUMERIC DEFAULT 0,
    "discount" BIGINT DEFAULT 0,
    "discount_note" TEXT,
    "proof_of_payment" TEXT,
    "collector_id" BIGINT,
    "updated_at" TIMESTAMPTZ,
    "arrears_amount" NUMERIC DEFAULT 0,
    "last_broadcast_at" TIMESTAMPTZ,
    "confirmed_by" BIGINT,
    "cashier_id" BIGINT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "invoice_number")
);
CREATE INDEX IF NOT EXISTS "idx_invoices_created" ON public."invoices" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_invoices_due_date" ON public."invoices" (tenant_id, "due_date");
CREATE INDEX IF NOT EXISTS "idx_invoices_customer" ON public."invoices" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_invoices_status" ON public."invoices" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_invoices_tenant" ON public."invoices" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."monthly_summary" (
    "id" BIGSERIAL PRIMARY KEY,
    "year" BIGINT NOT NULL,
    "month" BIGINT NOT NULL,
    "total_customers" BIGINT DEFAULT 0,
    "active_customers" BIGINT DEFAULT 0,
    "monthly_invoices" BIGINT DEFAULT 0,
    "voucher_invoices" BIGINT DEFAULT 0,
    "paid_monthly_invoices" BIGINT DEFAULT 0,
    "paid_voucher_invoices" BIGINT DEFAULT 0,
    "unpaid_monthly_invoices" BIGINT DEFAULT 0,
    "unpaid_voucher_invoices" BIGINT DEFAULT 0,
    "monthly_revenue" NUMERIC DEFAULT 0,
    "voucher_revenue" NUMERIC DEFAULT 0,
    "monthly_unpaid" NUMERIC DEFAULT 0,
    "voucher_unpaid" NUMERIC DEFAULT 0,
    "total_revenue" NUMERIC DEFAULT 0,
    "total_unpaid" NUMERIC DEFAULT 0,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "year", "month")
);
CREATE INDEX IF NOT EXISTS "idx_monthly_summary_created_at" ON public."monthly_summary" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_monthly_summary_year_month" ON public."monthly_summary" (tenant_id, "year", "month");
CREATE INDEX IF NOT EXISTS "idx_monthly_summary_tenant" ON public."monthly_summary" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."other_incomes" (
    "id" BIGSERIAL PRIMARY KEY,
    "description" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "category" TEXT,
    "income_date" DATE NOT NULL,
    "payment_method" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_other_incomes_date" ON public."other_incomes" (tenant_id, "income_date");
CREATE INDEX IF NOT EXISTS "idx_other_incomes_tenant" ON public."other_incomes" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."package_mutations" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT NOT NULL,
    "old_package_id" BIGINT,
    "new_package_id" BIGINT NOT NULL,
    "old_package_name" TEXT,
    "new_package_name" TEXT,
    "old_price" NUMERIC,
    "new_price" NUMERIC,
    "mutation_type" TEXT NOT NULL DEFAULT 'change',
    "reason" TEXT,
    "effective_date" DATE NOT NULL,
    "created_by" TEXT NOT NULL DEFAULT 'admin',
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "mikrotik_updated" BIGINT DEFAULT 0,
    "notes" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_package_mutations_date" ON public."package_mutations" (tenant_id, "effective_date");
CREATE INDEX IF NOT EXISTS "idx_package_mutations_customer" ON public."package_mutations" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_package_mutations_tenant" ON public."package_mutations" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."packages" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "speed" TEXT NOT NULL,
    "price" NUMERIC NOT NULL,
    "tax_rate" NUMERIC DEFAULT 11.00,
    "description" TEXT,
    "pppoe_profile" TEXT DEFAULT 'default',
    "is_active" SMALLINT DEFAULT 1,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "image_filename" TEXT,
    "is_public" SMALLINT DEFAULT 1,
    "show_on_customer" SMALLINT DEFAULT 1,
    "router_id" BIGINT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_packages_image_filename" ON public."packages" (tenant_id, "image_filename");
CREATE INDEX IF NOT EXISTS "idx_packages_tenant" ON public."packages" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."payment_confirmations" (
    "id" BIGSERIAL PRIMARY KEY,
    "invoice_id" BIGINT NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "payment_method" TEXT NOT NULL,
    "collector_id" BIGINT,
    "amount_paid" NUMERIC NOT NULL,
    "payment_date" DATE NOT NULL,
    "bank_name" TEXT,
    "proof_image" TEXT,
    "notes" TEXT,
    "status" TEXT DEFAULT 'pending',
    "admin_notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_pc_invoice" ON public."payment_confirmations" (tenant_id, "invoice_id");
CREATE INDEX IF NOT EXISTS "idx_pc_status" ON public."payment_confirmations" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_payment_confirmations_tenant" ON public."payment_confirmations" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."payment_gateway_transactions" (
    "id" BIGSERIAL PRIMARY KEY,
    "invoice_id" BIGINT NOT NULL,
    "gateway" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "payment_url" TEXT,
    "token" TEXT,
    "amount" NUMERIC NOT NULL,
    "status" TEXT DEFAULT 'pending',
    "payment_type" TEXT,
    "fraud_status" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "payment_data" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_payment_gateway_transactions_tenant" ON public."payment_gateway_transactions" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."payments" (
    "id" BIGSERIAL PRIMARY KEY,
    "invoice_id" BIGINT NOT NULL,
    "amount" NUMERIC NOT NULL,
    "payment_date" TIMESTAMPTZ DEFAULT now(),
    "payment_method" TEXT NOT NULL,
    "reference_number" TEXT,
    "notes" TEXT,
    "remittance_status" TEXT,
    "remittance_date" TIMESTAMPTZ,
    "remittance_notes" TEXT,
    "collector_id" BIGINT,
    "commission_amount" NUMERIC DEFAULT 0,
    "payment_type" TEXT DEFAULT 'direct',
    "updated_at" TIMESTAMPTZ,
    "proof_image" TEXT,
    "cashier_id" BIGINT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (remittance_status IN ('pending', 'remitted', 'cancelled')),
    CHECK (payment_type IN ('direct', 'collector', 'online', 'manual'))
);
CREATE INDEX IF NOT EXISTS "idx_payments_invoice" ON public."payments" (tenant_id, "invoice_id");
CREATE INDEX IF NOT EXISTS "idx_payments_payment_type" ON public."payments" (tenant_id, "payment_type");
CREATE INDEX IF NOT EXISTS "idx_payments_collector_id" ON public."payments" (tenant_id, "collector_id");
CREATE INDEX IF NOT EXISTS "idx_payments_remittance_date" ON public."payments" (tenant_id, "remittance_date");
CREATE INDEX IF NOT EXISTS "idx_payments_remittance_status" ON public."payments" (tenant_id, "remittance_status");
CREATE INDEX IF NOT EXISTS "idx_payments_tenant" ON public."payments" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."registration_form_archive" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT NOT NULL,
    "reg_number" TEXT NOT NULL,
    "version" BIGINT NOT NULL,
    "file_path" TEXT NOT NULL,
    "data_hash" TEXT NOT NULL,
    "generated_by" TEXT,
    "generated_at" TIMESTAMPTZ DEFAULT now(),
    "layout_version" BIGINT DEFAULT 1,
    "signature_code" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "customer_id", "version")
);
CREATE INDEX IF NOT EXISTS "idx_reg_form_archive_customer" ON public."registration_form_archive" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_registration_form_archive_tenant" ON public."registration_form_archive" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."subscriber_vouchers" (
    "customer_id" BIGINT,
    "router_id" BIGINT,
    "username" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "customer_id"),
    UNIQUE (tenant_id, "username")
);

CREATE TABLE IF NOT EXISTS public."transactions" (
    "id" BIGSERIAL PRIMARY KEY,
    "invoice_id" BIGINT,
    "type" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount" NUMERIC NOT NULL,
    "payment_method" TEXT NOT NULL,
    "collector_id" BIGINT,
    "admin_id" TEXT,
    "status" TEXT DEFAULT 'Verified',
    "timestamp" TIMESTAMPTZ DEFAULT now(),
    "expense_id" BIGINT,
    "income_id" BIGINT,
    "notes" TEXT,
    "customer_id" BIGINT,
    "payment_id" BIGINT,
    "updated_at" TIMESTAMPTZ,
    "cashier_id" BIGINT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (type IN ('Income', 'Expense', 'Other')),
    CHECK (status IN ('Pending Setoran', 'Verified'))
);
CREATE INDEX IF NOT EXISTS "idx_transactions_timestamp" ON public."transactions" (tenant_id, "timestamp");
CREATE INDEX IF NOT EXISTS "idx_transactions_status" ON public."transactions" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_transactions_type" ON public."transactions" (tenant_id, "type");
CREATE INDEX IF NOT EXISTS "idx_transactions_invoice" ON public."transactions" (tenant_id, "invoice_id");
CREATE INDEX IF NOT EXISTS "idx_transactions_tenant" ON public."transactions" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."users" (
    "id" BIGSERIAL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'admin',
    "name" TEXT NOT NULL,
    "phone_number" TEXT,
    "email" TEXT,
    "push_subscription" TEXT,
    "is_two_factor_enabled" SMALLINT DEFAULT 0,
    "two_factor_secret" TEXT,
    "is_active" SMALLINT DEFAULT 1,
    "base_salary" NUMERIC DEFAULT 0,
    "last_login" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "fcm_token" TEXT,
    "phone_country_code" TEXT DEFAULT 'ID',
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "username")
);
CREATE INDEX IF NOT EXISTS "idx_users_tenant" ON public."users" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."voucher_customers" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "whatsapp" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "whatsapp")
);
CREATE INDEX IF NOT EXISTS "idx_voucher_customers_tenant" ON public."voucher_customers" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."voucher_delivery_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "purchase_id" BIGINT NOT NULL,
    "phone" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (status IN ('sent', 'failed', 'error'))
);
CREATE INDEX IF NOT EXISTS "idx_voucher_delivery_logs_created_at" ON public."voucher_delivery_logs" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_voucher_delivery_logs_status" ON public."voucher_delivery_logs" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_voucher_delivery_logs_purchase_id" ON public."voucher_delivery_logs" (tenant_id, "purchase_id");
CREATE INDEX IF NOT EXISTS "idx_voucher_delivery_logs_tenant" ON public."voucher_delivery_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."voucher_generation_settings" (
    "id" BIGSERIAL PRIMARY KEY,
    "setting_key" TEXT NOT NULL,
    "setting_value" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "setting_key")
);
CREATE INDEX IF NOT EXISTS "idx_voucher_generation_settings_key" ON public."voucher_generation_settings" (tenant_id, "setting_key");
CREATE INDEX IF NOT EXISTS "idx_voucher_generation_settings_tenant" ON public."voucher_generation_settings" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."voucher_issued" (
    "id" BIGSERIAL PRIMARY KEY,
    "transaction_id" BIGINT NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "mikrotik_username" TEXT NOT NULL,
    "mikrotik_password" TEXT,
    "package_id" TEXT,
    "package_name" TEXT,
    "price" BIGINT NOT NULL DEFAULT 0,
    "profile" TEXT,
    "validity_text" TEXT,
    "activated_at" TIMESTAMPTZ,
    "expired_at" TIMESTAMPTZ,
    "usage_status" TEXT,
    "router_state" TEXT,
    "last_synced_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "transaction_id", "mikrotik_username"),
    CHECK (usage_status IN ('unused','active','expired','cancelled'))
);
CREATE INDEX IF NOT EXISTS "idx_voucher_issued_username" ON public."voucher_issued" (tenant_id, "mikrotik_username");
CREATE INDEX IF NOT EXISTS "idx_voucher_issued_status" ON public."voucher_issued" (tenant_id, "usage_status");
CREATE INDEX IF NOT EXISTS "idx_voucher_issued_customer" ON public."voucher_issued" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_voucher_issued_tenant" ON public."voucher_issued" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."voucher_online_settings" (
    "id" BIGSERIAL PRIMARY KEY,
    "package_id" TEXT NOT NULL,
    "profile" TEXT NOT NULL,
    "enabled" BIGINT NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "duration" BIGINT DEFAULT 24,
    "duration_type" TEXT DEFAULT 'hours',
    "agent_price" NUMERIC DEFAULT 0.00,
    "commission_amount" NUMERIC DEFAULT 0.00,
    "is_active" SMALLINT DEFAULT 1,
    "digits" BIGINT DEFAULT 5,
    "name" TEXT,
    "price" BIGINT DEFAULT 0,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "package_id")
);
CREATE INDEX IF NOT EXISTS "idx_voucher_online_settings_package" ON public."voucher_online_settings" (tenant_id, "package_id");
CREATE INDEX IF NOT EXISTS "idx_voucher_online_settings_tenant" ON public."voucher_online_settings" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."voucher_pricing" (
    "id" BIGSERIAL PRIMARY KEY,
    "package_name" TEXT NOT NULL,
    "customer_price" NUMERIC NOT NULL,
    "agent_price" NUMERIC NOT NULL,
    "commission_amount" NUMERIC NOT NULL,
    "duration" BIGINT DEFAULT 0,
    "description" TEXT,
    "is_active" SMALLINT DEFAULT 1,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "duration_type" TEXT DEFAULT 'hours',
    "account_type" TEXT DEFAULT 'voucher',
    "voucher_digit_type" TEXT DEFAULT 'mixed',
    "voucher_length" BIGINT DEFAULT 8,
    "hotspot_profile" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_voucher_pricing_tenant" ON public."voucher_pricing" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."voucher_purchases" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_name" TEXT NOT NULL,
    "customer_phone" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "description" TEXT,
    "type" TEXT NOT NULL DEFAULT 'voucher',
    "voucher_package" TEXT NOT NULL,
    "voucher_quantity" BIGINT NOT NULL DEFAULT 1,
    "voucher_profile" TEXT NOT NULL,
    "voucher_data" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "payment_gateway" TEXT,
    "payment_transaction_id" TEXT,
    "payment_url" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "completed_at" TIMESTAMPTZ,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "invoice_id" TEXT,
    "phone_country_code" TEXT DEFAULT 'ID',
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (status IN ('pending', 'completed', 'failed', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS "idx_voucher_purchases_invoice_id" ON public."voucher_purchases" (tenant_id, "invoice_id");
CREATE INDEX IF NOT EXISTS "idx_voucher_purchases_package" ON public."voucher_purchases" (tenant_id, "voucher_package");
CREATE INDEX IF NOT EXISTS "idx_voucher_purchases_created" ON public."voucher_purchases" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_voucher_purchases_status" ON public."voucher_purchases" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_voucher_purchases_phone" ON public."voucher_purchases" (tenant_id, "customer_phone");
CREATE INDEX IF NOT EXISTS "idx_voucher_purchases_tenant" ON public."voucher_purchases" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."voucher_status_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "transaction_id" BIGINT NOT NULL,
    "status" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_voucher_history_tx" ON public."voucher_status_history" (tenant_id, "transaction_id");
CREATE INDEX IF NOT EXISTS "idx_voucher_status_history_tenant" ON public."voucher_status_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."voucher_transactions" (
    "id" BIGSERIAL PRIMARY KEY,
    "purchase_id" BIGINT NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "transaction_code" TEXT NOT NULL,
    "package_id" TEXT,
    "package_name" TEXT,
    "quantity" BIGINT NOT NULL DEFAULT 1,
    "amount" BIGINT NOT NULL DEFAULT 0,
    "admin_fee" BIGINT,
    "total_amount" BIGINT,
    "net_amount" BIGINT,
    "gateway" TEXT,
    "payment_method" TEXT,
    "payment_url" TEXT,
    "payment_data" TEXT,
    "expires_at" TIMESTAMPTZ,
    "payment_status" TEXT NOT NULL DEFAULT 'pending',
    "issue_status" TEXT NOT NULL DEFAULT 'waiting',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "paid_at" TIMESTAMPTZ,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "transaction_code"),
    UNIQUE (tenant_id, "purchase_id"),
    CHECK (payment_status IN ('pending','paid','failed','expired','cancelled')),
    CHECK (issue_status IN ('waiting','issued','partial','failed'))
);
CREATE INDEX IF NOT EXISTS "idx_voucher_tx_paid" ON public."voucher_transactions" (tenant_id, "payment_status", "paid_at");
CREATE INDEX IF NOT EXISTS "idx_voucher_tx_created" ON public."voucher_transactions" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_voucher_tx_customer" ON public."voucher_transactions" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_voucher_transactions_tenant" ON public."voucher_transactions" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."wallet_ledger" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT NOT NULL,
    "type" TEXT NOT NULL,
    "amount" NUMERIC NOT NULL,
    "balance_before" NUMERIC DEFAULT 0,
    "balance_after" NUMERIC DEFAULT 0,
    "source" TEXT NOT NULL,
    "reference_id" BIGINT,
    "reference_type" TEXT,
    "notes" TEXT,
    "admin_id" BIGINT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (type IN ('credit', 'debit'))
);
CREATE INDEX IF NOT EXISTS "idx_wallet_ledger_customer" ON public."wallet_ledger" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_wallet_ledger_tenant" ON public."wallet_ledger" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."web_settings" (
    "id" BIGSERIAL PRIMARY KEY,
    "active_theme" TEXT DEFAULT 'modern',
    "hero_title" TEXT DEFAULT 'High Speed Fiber Internet',
    "hero_subtitle" TEXT DEFAULT 'Nikmati koneksi internet tercepat dan stabil untuk keluarga dan bisnis Anda.',
    "about_us" TEXT DEFAULT 'Kami adalah penyedia layanan internet terpercaya dengan jangkauan luas.',
    "contact_phone" TEXT DEFAULT '',
    "contact_email" TEXT DEFAULT '',
    "contact_address" TEXT DEFAULT '',
    "logo_url" TEXT DEFAULT '',
    "hero_banner_url" TEXT DEFAULT '',
    "contact_wa" TEXT,
    "updated_at" TIMESTAMPTZ,
    "is_bot_active" BIGINT DEFAULT 1,
    "ai_sop_prompt" TEXT DEFAULT 'Kamu adalah ''Mita'', Asisten AI Customer Service MediaTech Digital. Jawablah komplain dengan sopan dan ringkas. Dilarang memberikan harga di luar sistem.',
    "push_on_new_invoice" BIGINT DEFAULT 1,
    "push_on_payment_success" BIGINT DEFAULT 1,
    "push_on_ticket_update" BIGINT DEFAULT 1,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_web_settings_tenant" ON public."web_settings" (tenant_id, id);
