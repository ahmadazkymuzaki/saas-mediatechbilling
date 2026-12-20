-- Schema public: operasional, HRIS, TTE, WhatsApp, FCM, backup, keamanan + FK & trigger lintas modul
-- DIHASILKAN OTOMATIS oleh scripts/pg/generate-schema-from-sqlite.js dari skema SQLite produksi.
-- Sudah direview; jangan di-generate ulang setelah dipakai produksi (buat migrasi baru).

CREATE TABLE IF NOT EXISTS public."apk_build_artifacts" (
    "id" BIGSERIAL PRIMARY KEY,
    "build_job_id" BIGINT NOT NULL,
    "build_id" TEXT NOT NULL,
    "portal_type" TEXT NOT NULL,
    "app_name" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_path" TEXT NOT NULL,
    "file_size" BIGINT NOT NULL,
    "checksum" TEXT NOT NULL,
    "package_name" TEXT NOT NULL,
    "version_name" TEXT NOT NULL,
    "version_code" BIGINT NOT NULL,
    "firebase_project_id" TEXT,
    "signing_cert_sha256" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_apk_artifacts_portal" ON public."apk_build_artifacts" (tenant_id, "portal_type", "created_at");
CREATE INDEX IF NOT EXISTS "idx_apk_build_artifacts_tenant" ON public."apk_build_artifacts" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."apk_build_audit_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "actor_name" TEXT,
    "action" TEXT NOT NULL,
    "portal_type" TEXT,
    "description" TEXT NOT NULL,
    "ip_address" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_apk_audit_portal_created" ON public."apk_build_audit_logs" (tenant_id, "portal_type", "created_at");
CREATE INDEX IF NOT EXISTS "idx_apk_build_audit_logs_tenant" ON public."apk_build_audit_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."apk_build_configs" (
    "id" BIGSERIAL PRIMARY KEY,
    "portal_type" TEXT NOT NULL,
    "app_name" TEXT NOT NULL,
    "package_name" TEXT NOT NULL,
    "portal_url" TEXT NOT NULL,
    "app_description" TEXT,
    "version_name" TEXT NOT NULL DEFAULT '1.0.0',
    "version_code" BIGINT NOT NULL DEFAULT 1,
    "primary_color" TEXT NOT NULL DEFAULT '#0B5ED7',
    "splash_bg_color" TEXT NOT NULL DEFAULT '#FFFFFF',
    "icon_path" TEXT,
    "logo_path" TEXT,
    "splash_path" TEXT,
    "min_sdk" BIGINT NOT NULL DEFAULT 24,
    "target_sdk" BIGINT NOT NULL DEFAULT 36,
    "notification_channel_id" TEXT NOT NULL DEFAULT 'sibango_fcm_notifications',
    "notification_channel_name" TEXT NOT NULL DEFAULT 'MediaTech Push Notifications',
    "permissions_json" TEXT NOT NULL DEFAULT '{}',
    "firebase_project_id" TEXT,
    "firebase_project_number" TEXT,
    "firebase_mobilesdk_app_id" TEXT,
    "firebase_package_name" TEXT,
    "firebase_config_path" TEXT,
    "firebase_updated_at" TIMESTAMPTZ,
    "signing_mode" TEXT NOT NULL DEFAULT 'unconfigured',
    "signing_keystore_path" TEXT,
    "signing_key_alias" TEXT,
    "signing_store_pass_enc" TEXT,
    "signing_key_pass_enc" TEXT,
    "signing_cert_sha256" TEXT,
    "signing_updated_at" TIMESTAMPTZ,
    "build_enabled" BIGINT NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "updated_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "portal_type")
);
CREATE INDEX IF NOT EXISTS "idx_apk_build_configs_tenant" ON public."apk_build_configs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."apk_build_jobs" (
    "id" BIGSERIAL PRIMARY KEY,
    "build_id" TEXT NOT NULL,
    "portal_type" TEXT NOT NULL,
    "app_name" TEXT NOT NULL,
    "package_name" TEXT NOT NULL,
    "version_name" TEXT NOT NULL,
    "version_code" BIGINT NOT NULL,
    "build_status" TEXT NOT NULL DEFAULT 'Queued',
    "config_snapshot_json" TEXT,
    "log_summary" TEXT,
    "error_summary" TEXT,
    "build_started_at" TIMESTAMPTZ,
    "build_completed_at" TIMESTAMPTZ,
    "duration" BIGINT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "build_id")
);
CREATE INDEX IF NOT EXISTS "idx_apk_jobs_status" ON public."apk_build_jobs" (tenant_id, "build_status");
CREATE INDEX IF NOT EXISTS "idx_apk_jobs_portal_created" ON public."apk_build_jobs" (tenant_id, "portal_type", "created_at");
CREATE INDEX IF NOT EXISTS "idx_apk_build_jobs_tenant" ON public."apk_build_jobs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."apk_firebase_configs_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "portal_type" TEXT NOT NULL,
    "firebase_project_id" TEXT NOT NULL,
    "firebase_project_number" TEXT,
    "package_name" TEXT NOT NULL,
    "file_sha256" TEXT NOT NULL,
    "uploaded_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_apk_fb_hist_portal" ON public."apk_firebase_configs_history" (tenant_id, "portal_type", "created_at");
CREATE INDEX IF NOT EXISTS "idx_apk_firebase_configs_history_tenant" ON public."apk_firebase_configs_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."app_settings" (
    "id" BIGSERIAL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "value" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "key")
);
CREATE INDEX IF NOT EXISTS "idx_app_settings_tenant" ON public."app_settings" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."attendance_face_checks" (
    "id" BIGSERIAL PRIMARY KEY,
    "attendance_id" BIGINT NOT NULL,
    "type" TEXT NOT NULL,
    "distance" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_attendance_face_checks_tenant" ON public."attendance_face_checks" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."attendances" (
    "id" BIGSERIAL PRIMARY KEY,
    "user_id" BIGINT,
    "date" DATE,
    "clock_in" TIMESTAMPTZ,
    "clock_out" TIMESTAMPTZ,
    "photo_in" TEXT,
    "lat_in" TEXT,
    "lng_in" TEXT,
    "status" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN public."attendances"."clock_in" IS 'fmt:iso';
COMMENT ON COLUMN public."attendances"."clock_out" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_attendances_tenant" ON public."attendances" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."audit_logs_legacy" (
    "id" BIGSERIAL PRIMARY KEY,
    "action" TEXT NOT NULL,
    "table_name" TEXT NOT NULL,
    "record_id" BIGINT NOT NULL,
    "changed_by" BIGINT,
    "old_value" TEXT,
    "new_value" TEXT,
    "timestamp" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (action IN ('Edit', 'Delete', 'Void'))
);
CREATE INDEX IF NOT EXISTS "idx_audit_logs_record" ON public."audit_logs_legacy" (tenant_id, "table_name", "record_id");
CREATE INDEX IF NOT EXISTS "idx_audit_logs_legacy_tenant" ON public."audit_logs_legacy" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."backup_audit_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "actor_name" TEXT,
    "action" TEXT NOT NULL,
    "backup_id" TEXT,
    "recovery_id" TEXT,
    "description" TEXT NOT NULL,
    "ip_address" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_backup_audit_created" ON public."backup_audit_logs" (tenant_id, "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_backup_audit_logs_tenant" ON public."backup_audit_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."backup_drive_configs" (
    "id" BIGSERIAL PRIMARY KEY,
    "auth_mode" TEXT NOT NULL DEFAULT 'oauth2',
    "drive_account" TEXT,
    "drive_email" TEXT,
    "root_folder_id" TEXT,
    "root_folder_name" TEXT DEFAULT 'MediaTech Billing Backup',
    "folder_map_json" TEXT,
    "encrypted_credentials" TEXT,
    "connection_status" TEXT NOT NULL DEFAULT 'disconnected',
    "quota_total" BIGINT DEFAULT 0,
    "quota_used" BIGINT DEFAULT 0,
    "last_verified_at" TIMESTAMPTZ,
    "updated_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (id = 1)
);
CREATE INDEX IF NOT EXISTS "idx_backup_drive_configs_tenant" ON public."backup_drive_configs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."backup_file_records" (
    "id" BIGSERIAL PRIMARY KEY,
    "backup_id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "storage_scope" TEXT NOT NULL,
    "original_path" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "customer_ref" TEXT,
    "drive_file_id" TEXT,
    "drive_folder_id" TEXT,
    "file_size" BIGINT NOT NULL DEFAULT 0,
    "uploaded_size" BIGINT NOT NULL DEFAULT 0,
    "checksum" TEXT NOT NULL,
    "encrypted_checksum" TEXT,
    "is_encrypted" BIGINT NOT NULL DEFAULT 0,
    "last_modified" TEXT,
    "change_type" TEXT NOT NULL DEFAULT 'new',
    "upload_status" TEXT NOT NULL DEFAULT 'uploaded',
    "created_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_bfr_drive_id" ON public."backup_file_records" (tenant_id, "drive_file_id");
CREATE INDEX IF NOT EXISTS "idx_bfr_checksum" ON public."backup_file_records" (tenant_id, "checksum");
CREATE INDEX IF NOT EXISTS "idx_bfr_orig_path" ON public."backup_file_records" (tenant_id, "original_path");
CREATE INDEX IF NOT EXISTS "idx_bfr_backup_id" ON public."backup_file_records" (tenant_id, "backup_id");
CREATE INDEX IF NOT EXISTS "idx_backup_file_records_tenant" ON public."backup_file_records" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."backup_jobs" (
    "id" BIGSERIAL PRIMARY KEY,
    "backup_id" TEXT NOT NULL,
    "backup_type" TEXT NOT NULL,
    "backup_mode" TEXT NOT NULL DEFAULT 'incremental',
    "tier" TEXT NOT NULL DEFAULT 'daily',
    "status" TEXT NOT NULL DEFAULT 'Queued',
    "started_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "duration" BIGINT DEFAULT 0,
    "total_files" BIGINT DEFAULT 0,
    "uploaded_files" BIGINT DEFAULT 0,
    "skipped_files" BIGINT DEFAULT 0,
    "total_size" BIGINT DEFAULT 0,
    "db_snapshot_id" TEXT,
    "db_drive_file_id" TEXT,
    "manifest_drive_file_id" TEXT,
    "is_pinned" BIGINT NOT NULL DEFAULT 0,
    "checkpoint_json" TEXT,
    "error_message" TEXT,
    "triggered_by" TEXT DEFAULT 'scheduler',
    "created_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "backup_id")
);
CREATE INDEX IF NOT EXISTS "idx_backup_jobs_created" ON public."backup_jobs" (tenant_id, "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_backup_jobs_type" ON public."backup_jobs" (tenant_id, "backup_type", "tier");
CREATE INDEX IF NOT EXISTS "idx_backup_jobs_status" ON public."backup_jobs" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_backup_jobs_tenant" ON public."backup_jobs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."backup_manifests" (
    "id" BIGSERIAL PRIMARY KEY,
    "backup_id" TEXT NOT NULL,
    "manifest_path" TEXT,
    "drive_file_id" TEXT,
    "checksum" TEXT NOT NULL,
    "backup_timestamp" TIMESTAMPTZ NOT NULL,
    "backup_type" TEXT NOT NULL,
    "tier" TEXT NOT NULL DEFAULT 'daily',
    "database_snapshot_id" TEXT,
    "db_drive_file_id" TEXT,
    "db_file_name" TEXT,
    "db_checksum" TEXT,
    "db_size" BIGINT DEFAULT 0,
    "encrypted" BIGINT NOT NULL DEFAULT 1,
    "total_files" BIGINT DEFAULT 0,
    "total_size" BIGINT DEFAULT 0,
    "schema_version" TEXT,
    "app_version" TEXT,
    "is_pinned" BIGINT NOT NULL DEFAULT 0,
    "manifest_status" TEXT NOT NULL DEFAULT 'verified',
    "created_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "backup_id")
);
CREATE INDEX IF NOT EXISTS "idx_backup_manifests_status" ON public."backup_manifests" (tenant_id, "manifest_status", "tier");
CREATE INDEX IF NOT EXISTS "idx_backup_manifests_ts" ON public."backup_manifests" (tenant_id, "backup_timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_backup_manifests_tenant" ON public."backup_manifests" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."bot_auto_replies" (
    "id" BIGSERIAL PRIMARY KEY,
    "keyword" TEXT NOT NULL,
    "response_text" TEXT NOT NULL,
    "match_type" TEXT DEFAULT 'exact',
    "is_active" SMALLINT DEFAULT 1,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "keyword")
);
CREATE INDEX IF NOT EXISTS "idx_bot_auto_replies_tenant" ON public."bot_auto_replies" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."chatbot_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT,
    "phone" TEXT,
    "sender" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_chatbot_logs_tenant" ON public."chatbot_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."digital_signature_audit_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "action" TEXT NOT NULL,
    "document_id" BIGINT,
    "certificate_id" BIGINT,
    "provider_code" TEXT,
    "actor_id" TEXT,
    "actor_username" TEXT,
    "actor_role" TEXT,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUCCESS',
    "summary" TEXT NOT NULL,
    "metadata_json" TEXT,
    "prev_hash" TEXT NOT NULL,
    "entry_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_dsig_audit_created" ON public."digital_signature_audit_logs" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_digital_signature_audit_logs_tenant" ON public."digital_signature_audit_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."digital_signature_certificates" (
    "id" BIGSERIAL PRIMARY KEY,
    "provider_code" TEXT NOT NULL DEFAULT 'local_pkcs12',
    "cert_role" TEXT NOT NULL DEFAULT 'signer',
    "label" TEXT NOT NULL,
    "common_name" TEXT,
    "signer_email" TEXT,
    "signer_title" TEXT,
    "organization" TEXT,
    "organizational_unit" TEXT,
    "country" TEXT,
    "subject_dn" TEXT NOT NULL,
    "issuer_dn" TEXT NOT NULL,
    "serial_number" TEXT NOT NULL,
    "fingerprint_sha256" TEXT NOT NULL,
    "fingerprint_sha1" TEXT,
    "key_algorithm" TEXT,
    "key_size" BIGINT,
    "signature_algorithm" TEXT,
    "not_before" TEXT NOT NULL,
    "not_after" TEXT NOT NULL,
    "is_self_signed" BIGINT NOT NULL DEFAULT 0,
    "is_trusted_ca" BIGINT NOT NULL DEFAULT 0,
    "is_psre_issued" BIGINT NOT NULL DEFAULT 0,
    "ocsp_url" TEXT,
    "crl_url" TEXT,
    "ca_issuers_url" TEXT,
    "pem_cert" TEXT NOT NULL,
    "chain_pem" TEXT,
    "encrypted_keystore_path" TEXT,
    "revocation_status" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "revocation_checked_at" TIMESTAMPTZ,
    "revocation_reason" TEXT,
    "is_active" BIGINT NOT NULL DEFAULT 1,
    "is_default" BIGINT NOT NULL DEFAULT 0,
    "created_by" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "updated_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "fingerprint_sha256")
);
CREATE INDEX IF NOT EXISTS "idx_dsig_certs_role" ON public."digital_signature_certificates" (tenant_id, "cert_role", "is_active");
CREATE INDEX IF NOT EXISTS "idx_digital_signature_certificates_tenant" ON public."digital_signature_certificates" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."digital_signature_documents" (
    "id" BIGSERIAL PRIMARY KEY,
    "doc_uid" TEXT NOT NULL,
    "verify_code" TEXT NOT NULL,
    "doc_type" TEXT NOT NULL DEFAULT 'uploaded_pdf',
    "doc_number" TEXT,
    "doc_title" TEXT NOT NULL,
    "customer_id" BIGINT,
    "invoice_id" BIGINT,
    "registration_archive_id" BIGINT,
    "original_filename" TEXT NOT NULL,
    "original_path" TEXT,
    "original_sha256" TEXT NOT NULL,
    "signed_filename" TEXT,
    "signed_path" TEXT,
    "signed_sha256" TEXT,
    "file_size" BIGINT NOT NULL DEFAULT 0,
    "page_count" BIGINT NOT NULL DEFAULT 1,
    "signature_count" BIGINT NOT NULL DEFAULT 0,
    "requested_pades_level" TEXT DEFAULT 'B-LT',
    "actual_pades_level" TEXT DEFAULT 'NONE',
    "ltv_supported" BIGINT NOT NULL DEFAULT 0,
    "timestamp_status" TEXT NOT NULL DEFAULT 'UNAVAILABLE',
    "identity_status" TEXT NOT NULL DEFAULT 'UNVERIFIED',
    "validation_status" TEXT NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "created_by_id" BIGINT,
    "created_by_username" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "updated_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "verify_code"),
    UNIQUE (tenant_id, "doc_uid")
);
CREATE INDEX IF NOT EXISTS "idx_dsig_docs_sha256" ON public."digital_signature_documents" (tenant_id, "signed_sha256");
CREATE INDEX IF NOT EXISTS "idx_dsig_docs_invoice" ON public."digital_signature_documents" (tenant_id, "invoice_id");
CREATE INDEX IF NOT EXISTS "idx_dsig_docs_customer" ON public."digital_signature_documents" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_dsig_docs_type" ON public."digital_signature_documents" (tenant_id, "doc_type");
CREATE INDEX IF NOT EXISTS "idx_digital_signature_documents_tenant" ON public."digital_signature_documents" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."digital_signature_providers" (
    "id" BIGSERIAL PRIMARY KEY,
    "provider_code" TEXT NOT NULL,
    "provider_name" TEXT NOT NULL,
    "provider_type" TEXT NOT NULL DEFAULT 'psre_rest',
    "is_enabled" BIGINT NOT NULL DEFAULT 0,
    "is_default" BIGINT NOT NULL DEFAULT 0,
    "api_base_url" TEXT,
    "api_client_id" TEXT,
    "auth_scheme" TEXT DEFAULT 'bearer',
    "tsa_url" TEXT,
    "tsa_username" TEXT,
    "ocsp_override_url" TEXT,
    "crl_override_url" TEXT,
    "default_pades_level" TEXT NOT NULL DEFAULT 'B-LT',
    "ltv_enabled" BIGINT NOT NULL DEFAULT 1,
    "require_tsa" BIGINT NOT NULL DEFAULT 0,
    "max_pdf_size_mb" BIGINT NOT NULL DEFAULT 25,
    "retention_days" BIGINT NOT NULL DEFAULT 3650,
    "default_reason" TEXT DEFAULT 'Dokumen Resmi MediaTech Digital',
    "default_location" TEXT DEFAULT 'Indonesia',
    "default_visual_config" TEXT,
    "connection_status" TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',
    "tsa_status" TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',
    "last_checked_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "config_json" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "updated_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "provider_code")
);
CREATE INDEX IF NOT EXISTS "idx_digital_signature_providers_tenant" ON public."digital_signature_providers" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."digital_signature_records" (
    "id" BIGSERIAL PRIMARY KEY,
    "document_id" BIGINT NOT NULL,
    "signature_index" BIGINT NOT NULL DEFAULT 1,
    "field_name" TEXT,
    "provider_code" TEXT NOT NULL,
    "certificate_id" BIGINT,
    "cert_fingerprint_sha256" TEXT NOT NULL,
    "cert_serial_number" TEXT,
    "signer_name" TEXT NOT NULL,
    "signer_email" TEXT,
    "signer_title" TEXT,
    "signer_org" TEXT,
    "cert_subject_dn" TEXT,
    "cert_issuer_dn" TEXT,
    "reason" TEXT,
    "location" TEXT,
    "contact_info" TEXT,
    "sub_filter" TEXT NOT NULL DEFAULT 'ETSI.CAdES.detached',
    "signature_algorithm" TEXT,
    "hash_algorithm" TEXT NOT NULL DEFAULT 'SHA-256',
    "byte_range_json" TEXT NOT NULL,
    "visual_rect_json" TEXT,
    "visual_page" BIGINT,
    "claimed_signing_time" TIMESTAMPTZ NOT NULL,
    "trusted_signing_time" TIMESTAMPTZ,
    "actual_pades_level" TEXT NOT NULL,
    "chain_status" TEXT NOT NULL DEFAULT 'UNTRUSTED',
    "revocation_status" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "ltv_supported" BIGINT NOT NULL DEFAULT 0,
    "dss_embedded" BIGINT NOT NULL DEFAULT 0,
    "doc_timestamp_embedded" BIGINT NOT NULL DEFAULT 0,
    "consent_confirmed" BIGINT NOT NULL DEFAULT 0,
    "auth_method" TEXT,
    "actor_admin_id" BIGINT,
    "actor_username" TEXT,
    "ip_address" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN public."digital_signature_records"."claimed_signing_time" IS 'fmt:iso';
COMMENT ON COLUMN public."digital_signature_records"."trusted_signing_time" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_dsig_records_doc" ON public."digital_signature_records" (tenant_id, "document_id");
CREATE INDEX IF NOT EXISTS "idx_digital_signature_records_tenant" ON public."digital_signature_records" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."digital_signature_timestamps" (
    "id" BIGSERIAL PRIMARY KEY,
    "document_id" BIGINT NOT NULL,
    "record_id" BIGINT,
    "ts_type" TEXT NOT NULL DEFAULT 'SIGNATURE_TIMESTAMP',
    "tsa_url" TEXT,
    "tsa_status" TEXT NOT NULL DEFAULT 'UNAVAILABLE',
    "gen_time" TIMESTAMPTZ,
    "tsa_subject" TEXT,
    "tsa_issuer" TEXT,
    "tsa_serial" TEXT,
    "tsa_cert_fingerprint" TEXT,
    "policy_oid" TEXT,
    "hash_algorithm" TEXT DEFAULT 'SHA-256',
    "message_imprint_hex" TEXT,
    "nonce_hex" TEXT,
    "chain_trusted" BIGINT NOT NULL DEFAULT 0,
    "token_der_base64" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN public."digital_signature_timestamps"."gen_time" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_digital_signature_timestamps_tenant" ON public."digital_signature_timestamps" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."digital_signature_validations" (
    "id" BIGSERIAL PRIMARY KEY,
    "document_id" BIGINT,
    "source_type" TEXT NOT NULL DEFAULT 'verify_upload',
    "filename" TEXT,
    "file_sha256" TEXT NOT NULL,
    "file_size" BIGINT DEFAULT 0,
    "signature_count" BIGINT NOT NULL DEFAULT 0,
    "document_authentic" TEXT NOT NULL,
    "integrity_status" TEXT NOT NULL,
    "signer_identity_status" TEXT NOT NULL,
    "signing_time_status" TEXT NOT NULL,
    "timestamp_status" TEXT NOT NULL,
    "ltv_status" TEXT NOT NULL,
    "pades_level" TEXT NOT NULL,
    "chain_status" TEXT NOT NULL,
    "overall_status" TEXT NOT NULL,
    "report_json" TEXT NOT NULL,
    "verified_by" TEXT,
    "ip_address" TEXT,
    "verified_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_digital_signature_validations_tenant" ON public."digital_signature_validations" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."email_log" (
    "id" BIGSERIAL PRIMARY KEY,
    "at" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "recipient" TEXT,
    "ok" BIGINT NOT NULL,
    "error" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_email_log_tenant" ON public."email_log" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."email_otps" (
    "id" BIGSERIAL PRIMARY KEY,
    "purpose" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "ip" TEXT,
    "attempts" BIGINT NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "created_at" BIGINT NOT NULL,
    "expires_at" BIGINT NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_email_otps_account" ON public."email_otps" (tenant_id, "role", "account_id", "purpose", "created_at");
CREATE INDEX IF NOT EXISTS "idx_email_otps_tenant" ON public."email_otps" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."email_settings" (
    "id" BIGSERIAL PRIMARY KEY,
    "data" TEXT NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (id = 1)
);
CREATE INDEX IF NOT EXISTS "idx_email_settings_tenant" ON public."email_settings" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."employee_faces" (
    "technician_id" BIGINT,
    "descriptors" TEXT NOT NULL,
    "enrolled_by" TEXT,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "technician_id")
);

CREATE TABLE IF NOT EXISTS public."fcm_audit_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "actor_id" TEXT,
    "actor_name" TEXT NOT NULL,
    "actor_role" TEXT NOT NULL,
    "action_type" TEXT NOT NULL,
    "target_device_id" BIGINT,
    "target_user_id" BIGINT,
    "target_role" TEXT,
    "ip_address" TEXT,
    "summary" TEXT NOT NULL,
    "details_json" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_fcm_audit_target_device" ON public."fcm_audit_logs" (tenant_id, "target_device_id");
CREATE INDEX IF NOT EXISTS "idx_fcm_audit_action" ON public."fcm_audit_logs" (tenant_id, "action_type");
CREATE INDEX IF NOT EXISTS "idx_fcm_audit_created" ON public."fcm_audit_logs" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_fcm_audit_logs_tenant" ON public."fcm_audit_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fcm_devices" (
    "id" BIGSERIAL PRIMARY KEY,
    "user_id" BIGINT NOT NULL,
    "role" TEXT NOT NULL,
    "installation_id" TEXT NOT NULL,
    "device_name" TEXT,
    "device_model" TEXT,
    "manufacturer" TEXT,
    "platform" TEXT NOT NULL DEFAULT 'android',
    "app_name" TEXT,
    "package_name" TEXT,
    "app_version" TEXT,
    "fcm_token" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "token_status" TEXT NOT NULL DEFAULT 'active',
    "notification_permission" TEXT NOT NULL DEFAULT 'unknown',
    "firebase_project_id" TEXT,
    "last_error_code" TEXT,
    "last_error_message" TEXT,
    "last_registered_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "last_token_refresh_at" TIMESTAMPTZ,
    "last_seen_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "last_notification_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "updated_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "token_hash"),
    UNIQUE (tenant_id, "fcm_token")
);
CREATE INDEX IF NOT EXISTS "idx_fcm_devices_created" ON public."fcm_devices" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_fcm_devices_status" ON public."fcm_devices" (tenant_id, "token_status");
CREATE INDEX IF NOT EXISTS "idx_fcm_devices_token_hash" ON public."fcm_devices" (tenant_id, "token_hash");
CREATE INDEX IF NOT EXISTS "idx_fcm_devices_installation" ON public."fcm_devices" (tenant_id, "installation_id");
CREATE INDEX IF NOT EXISTS "idx_fcm_devices_user_role" ON public."fcm_devices" (tenant_id, "role", "user_id", "token_status");
CREATE UNIQUE INDEX IF NOT EXISTS "idx_fcm_devices_user_install" ON public."fcm_devices" (tenant_id, "role", "user_id", "installation_id");
CREATE INDEX IF NOT EXISTS "idx_fcm_devices_tenant" ON public."fcm_devices" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fcm_notification_batches" (
    "id" BIGSERIAL PRIMARY KEY,
    "batch_id" TEXT NOT NULL,
    "notification_type" TEXT NOT NULL,
    "target_role" TEXT,
    "target_user_id" BIGINT,
    "title" TEXT,
    "body_summary" TEXT,
    "total_devices" BIGINT NOT NULL DEFAULT 0,
    "success_count" BIGINT NOT NULL DEFAULT 0,
    "failed_count" BIGINT NOT NULL DEFAULT 0,
    "invalid_token_count" BIGINT NOT NULL DEFAULT 0,
    "skipped_count" BIGINT NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "triggered_by" TEXT,
    "started_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "completed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "batch_id")
);
CREATE INDEX IF NOT EXISTS "idx_fcm_batches_role_status" ON public."fcm_notification_batches" (tenant_id, "target_role", "status");
CREATE INDEX IF NOT EXISTS "idx_fcm_batches_created" ON public."fcm_notification_batches" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_fcm_notification_batches_tenant" ON public."fcm_notification_batches" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fcm_notification_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "notification_id" TEXT NOT NULL,
    "batch_id" TEXT,
    "user_id" BIGINT,
    "device_id" BIGINT,
    "role" TEXT NOT NULL,
    "notification_type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "delivery_status" TEXT NOT NULL DEFAULT 'Pending',
    "telemetry_status" TEXT NOT NULL DEFAULT 'pending',
    "firebase_message_id" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "retry_count" BIGINT NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMPTZ,
    "delivered_at" TIMESTAMPTZ,
    "opened_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_fcm_logs_created_at" ON public."fcm_notification_logs" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_fcm_logs_sent_at" ON public."fcm_notification_logs" (tenant_id, "sent_at");
CREATE INDEX IF NOT EXISTS "idx_fcm_logs_type" ON public."fcm_notification_logs" (tenant_id, "notification_type");
CREATE INDEX IF NOT EXISTS "idx_fcm_logs_status" ON public."fcm_notification_logs" (tenant_id, "delivery_status");
CREATE INDEX IF NOT EXISTS "idx_fcm_logs_batch" ON public."fcm_notification_logs" (tenant_id, "batch_id");
CREATE INDEX IF NOT EXISTS "idx_fcm_logs_device" ON public."fcm_notification_logs" (tenant_id, "device_id");
CREATE INDEX IF NOT EXISTS "idx_fcm_logs_user_role" ON public."fcm_notification_logs" (tenant_id, "role", "user_id");
CREATE INDEX IF NOT EXISTS "idx_fcm_notification_logs_tenant" ON public."fcm_notification_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."gold_inventory" (
    "id" BIGSERIAL PRIMARY KEY,
    "gold_type" TEXT NOT NULL,
    "gold_brand" TEXT,
    "weight_grams" NUMERIC NOT NULL,
    "purchase_price_per_gram" NUMERIC NOT NULL,
    "purchase_date" TIMESTAMPTZ NOT NULL,
    "photo_path" TEXT,
    "cert_path" TEXT,
    "is_sold" BIGINT DEFAULT 0,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN public."gold_inventory"."purchase_date" IS 'fmt:date';
CREATE INDEX IF NOT EXISTS "idx_gold_inventory_tenant" ON public."gold_inventory" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."gold_prices" (
    "id" BIGSERIAL PRIMARY KEY,
    "current_spot_price" NUMERIC DEFAULT 0,
    "current_buyback_price" NUMERIC DEFAULT 0,
    "last_updated" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_gold_prices_tenant" ON public."gold_prices" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."gold_prices_multi" (
    "brand" TEXT,
    "current_sell_price" NUMERIC DEFAULT 0,
    "current_buyback_price" NUMERIC DEFAULT 0,
    "last_updated" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "brand")
);

CREATE TABLE IF NOT EXISTS public."hris_settings" (
    "id" BIGSERIAL PRIMARY KEY,
    "setting_key" TEXT,
    "setting_value" TEXT,
    "description" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "setting_key")
);
CREATE INDEX IF NOT EXISTS "idx_hris_settings_tenant" ON public."hris_settings" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."installation_job_status_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "job_id" BIGINT NOT NULL,
    "old_status" TEXT,
    "new_status" TEXT NOT NULL,
    "changed_by_type" TEXT NOT NULL,
    "changed_by_id" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_job_history_job_id" ON public."installation_job_status_history" (tenant_id, "job_id");
CREATE INDEX IF NOT EXISTS "idx_installation_job_status_history_tenant" ON public."installation_job_status_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."installation_jobs" (
    "id" BIGSERIAL PRIMARY KEY,
    "job_number" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "customer_phone" TEXT NOT NULL,
    "customer_address" TEXT NOT NULL,
    "package_id" BIGINT,
    "installation_date" DATE,
    "installation_time" TIMESTAMPTZ,
    "assigned_technician_id" BIGINT,
    "status" TEXT DEFAULT 'scheduled',
    "priority" TEXT DEFAULT 'normal',
    "notes" TEXT,
    "equipment_needed" TEXT,
    "estimated_duration" BIGINT DEFAULT 120,
    "customer_latitude" DOUBLE PRECISION,
    "customer_longitude" DOUBLE PRECISION,
    "created_by_admin_id" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "phone_country_code" TEXT DEFAULT 'ID',
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "job_number"),
    CHECK (status IN ('scheduled', 'assigned', 'in_progress', 'completed', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS "idx_installation_jobs_number" ON public."installation_jobs" (tenant_id, "job_number");
CREATE INDEX IF NOT EXISTS "idx_installation_jobs_date" ON public."installation_jobs" (tenant_id, "installation_date");
CREATE INDEX IF NOT EXISTS "idx_installation_jobs_technician" ON public."installation_jobs" (tenant_id, "assigned_technician_id");
CREATE INDEX IF NOT EXISTS "idx_installation_jobs_status" ON public."installation_jobs" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_installation_jobs_tenant" ON public."installation_jobs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."inventory_categories" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (type IN ('unique', 'bulk', 'tool'))
);
CREATE INDEX IF NOT EXISTS "idx_inventory_categories_tenant" ON public."inventory_categories" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."inventory_items" (
    "id" BIGSERIAL PRIMARY KEY,
    "item_code" TEXT,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "unit" TEXT,
    "stock" BIGINT DEFAULT 0,
    "min_stock" BIGINT DEFAULT 5,
    "purchase_price" DOUBLE PRECISION DEFAULT 0,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "price" NUMERIC DEFAULT 0,
    "category_id" BIGINT NOT NULL DEFAULT 1,
    "brand" TEXT,
    "model" TEXT,
    "stock_quantity" NUMERIC DEFAULT 0,
    "serial_number" TEXT,
    "mac_address" TEXT,
    "status" TEXT DEFAULT 'available',
    "current_holder_type" TEXT DEFAULT 'warehouse',
    "current_holder_id" BIGINT,
    "purchase_date" DATE,
    "warranty_expiry_date" DATE,
    "vendor" TEXT,
    "notes" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "item_code")
);
CREATE INDEX IF NOT EXISTS "idx_inventory_items_tenant" ON public."inventory_items" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."inventory_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "item_id" BIGINT,
    "transaction_type" TEXT,
    "quantity" BIGINT NOT NULL,
    "reference_type" TEXT,
    "reference_id" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (transaction_type IN ('IN', 'OUT'))
);
CREATE INDEX IF NOT EXISTS "idx_inventory_logs_tenant" ON public."inventory_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."inventory_mutations" (
    "id" BIGSERIAL PRIMARY KEY,
    "item_id" BIGINT NOT NULL,
    "mutation_type" TEXT NOT NULL,
    "quantity_change" NUMERIC DEFAULT 0,
    "previous_holder_type" TEXT,
    "previous_holder_id" BIGINT,
    "new_holder_type" TEXT,
    "new_holder_id" BIGINT,
    "notes" TEXT,
    "performed_by" BIGINT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (mutation_type IN ('stock_in', 'stock_out', 'assign_tech', 'assign_cust', 'return', 'status_change', 'audit'))
);
CREATE INDEX IF NOT EXISTS "idx_inventory_mutations_tenant" ON public."inventory_mutations" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."invoice_signatures" (
    "id" BIGSERIAL PRIMARY KEY,
    "invoice_key" TEXT NOT NULL,
    "verify_code" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "revoked" BIGINT NOT NULL DEFAULT 0,
    "content_hash" TEXT,
    "revision" BIGINT DEFAULT 1,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "verify_code"),
    UNIQUE (tenant_id, "invoice_key")
);
CREATE INDEX IF NOT EXISTS "idx_invoice_signatures_tenant" ON public."invoice_signatures" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."live_chats" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT NOT NULL,
    "message" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "is_read" BIGINT DEFAULT 0,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_chat_customer" ON public."live_chats" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_live_chats_tenant" ON public."live_chats" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."megadata_migration_config" (
    "id" BIGSERIAL PRIMARY KEY,
    "kode_mitra" TEXT NOT NULL DEFAULT '0857',
    "package_mappings_json" TEXT NOT NULL DEFAULT '{}',
    "connection_defaults_json" TEXT NOT NULL DEFAULT '{}',
    "service_type_defaults_json" TEXT NOT NULL DEFAULT '{}',
    "billing_group_defaults_json" TEXT NOT NULL DEFAULT '{}',
    "updated_by" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (id = 1)
);
CREATE INDEX IF NOT EXISTS "idx_megadata_migration_config_tenant" ON public."megadata_migration_config" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."megadata_migration_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "exported_at" TIMESTAMPTZ DEFAULT now(),
    "admin_username" TEXT NOT NULL,
    "selected_count" BIGINT NOT NULL DEFAULT 0,
    "valid_count" BIGINT NOT NULL DEFAULT 0,
    "exported_count" BIGINT NOT NULL DEFAULT 0,
    "skipped_count" BIGINT NOT NULL DEFAULT 0,
    "filename" TEXT NOT NULL,
    "file_path" TEXT NOT NULL,
    "customer_ids_json" TEXT NOT NULL DEFAULT '[]',
    "customer_summary_json" TEXT NOT NULL DEFAULT '[]',
    "config_snapshot_json" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'completed',
    "notes" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_megadata_history_exported_at" ON public."megadata_migration_history" (tenant_id, "exported_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_megadata_migration_history_tenant" ON public."megadata_migration_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."migrations" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "executed_at" TIMESTAMPTZ DEFAULT now(),
    UNIQUE ("name")
);

CREATE TABLE IF NOT EXISTS public."oauth_login_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "user_id" TEXT,
    "username" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'GOOGLE',
    "role" TEXT NOT NULL,
    "action" TEXT NOT NULL DEFAULT 'login',
    "login_status" TEXT NOT NULL,
    "failure_reason" TEXT,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_oauth_logs_status" ON public."oauth_login_logs" (tenant_id, "login_status", "role");
CREATE INDEX IF NOT EXISTS "idx_oauth_logs_created" ON public."oauth_login_logs" (tenant_id, "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_oauth_login_logs_tenant" ON public."oauth_login_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."payrolls" (
    "id" BIGSERIAL PRIMARY KEY,
    "user_id" BIGINT,
    "month" BIGINT,
    "year" BIGINT,
    "basic_salary" NUMERIC,
    "allowance" NUMERIC,
    "deduction" NUMERIC,
    "net_salary" NUMERIC,
    "status" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_payrolls_tenant" ON public."payrolls" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."products" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "price" BIGINT DEFAULT 0,
    "image_url" TEXT,
    "category" TEXT,
    "is_active" SMALLINT DEFAULT 1,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_products_tenant" ON public."products" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."provisioning_tokens" (
    "id" BIGSERIAL PRIMARY KEY,
    "token" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "used" BIGINT DEFAULT 0,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "token")
);
CREATE INDEX IF NOT EXISTS "idx_provisioning_tokens_tenant" ON public."provisioning_tokens" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."push_templates" (
    "id" TEXT,
    "title" TEXT,
    "body" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "is_active" BIGINT DEFAULT 1,
    "target_role" TEXT DEFAULT 'Customer',
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "id")
);

CREATE TABLE IF NOT EXISTS public."recovery_jobs" (
    "id" BIGSERIAL PRIMARY KEY,
    "recovery_id" TEXT NOT NULL,
    "backup_id" TEXT NOT NULL,
    "manifest_drive_file_id" TEXT,
    "recovery_type" TEXT NOT NULL,
    "execution_mode" TEXT NOT NULL DEFAULT 'staged_only',
    "target_database" TEXT,
    "target_directory" TEXT,
    "pre_restore_backup_path" TEXT,
    "files_total" BIGINT DEFAULT 0,
    "files_restored" BIGINT DEFAULT 0,
    "files_verified" BIGINT DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'Preparing',
    "error_message" TEXT,
    "summary_json" TEXT,
    "started_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "duration" BIGINT DEFAULT 0,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "recovery_id")
);
CREATE INDEX IF NOT EXISTS "idx_recovery_jobs_created" ON public."recovery_jobs" (tenant_id, "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_recovery_jobs_tenant" ON public."recovery_jobs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."registration_signatures" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT NOT NULL,
    "reg_number" TEXT NOT NULL,
    "admin_id" BIGINT NOT NULL,
    "admin_name" TEXT NOT NULL,
    "admin_role" TEXT,
    "signed_at" TIMESTAMPTZ NOT NULL,
    "verify_code" TEXT NOT NULL,
    "revoked" BIGINT DEFAULT 0,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "customer_id", "admin_id", "signed_at"),
    UNIQUE (tenant_id, "verify_code")
);
CREATE INDEX IF NOT EXISTS "idx_reg_signature_customer" ON public."registration_signatures" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_registration_signatures_tenant" ON public."registration_signatures" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."schedules" (
    "id" BIGSERIAL PRIMARY KEY,
    "user_id" BIGINT,
    "date" DATE,
    "shift" TEXT,
    "assigned_area" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_schedules_tenant" ON public."schedules" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."security_auth_events" (
    "id" BIGSERIAL PRIMARY KEY,
    "timestamp_wib" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    "event_type" TEXT NOT NULL,
    "username" TEXT,
    "role" TEXT,
    "portal" TEXT,
    "ip_address" TEXT,
    "ip_scope" TEXT,
    "is_whitelisted" BIGINT NOT NULL DEFAULT 0,
    "whitelist_category" TEXT,
    "user_agent" TEXT,
    "endpoint" TEXT,
    "severity" TEXT NOT NULL DEFAULT 'INFO',
    "auth_status" TEXT NOT NULL,
    "reason" TEXT,
    "metadata_json" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_sec_events_portal" ON public."security_auth_events" (tenant_id, "portal", "timestamp_wib" DESC);
CREATE INDEX IF NOT EXISTS "idx_sec_events_user" ON public."security_auth_events" (tenant_id, "username", "timestamp_wib" DESC);
CREATE INDEX IF NOT EXISTS "idx_sec_events_ip" ON public."security_auth_events" (tenant_id, "ip_address", "timestamp_wib" DESC);
CREATE INDEX IF NOT EXISTS "idx_sec_events_type" ON public."security_auth_events" (tenant_id, "event_type", "timestamp_wib" DESC);
CREATE INDEX IF NOT EXISTS "idx_sec_events_time" ON public."security_auth_events" (tenant_id, "timestamp_wib" DESC);
CREATE INDEX IF NOT EXISTS "idx_security_auth_events_tenant" ON public."security_auth_events" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."security_ip_whitelist" (
    "id" BIGSERIAL PRIMARY KEY,
    "ip_or_cidr" TEXT NOT NULL,
    "entry_type" TEXT NOT NULL DEFAULT 'SINGLE_IP',
    "network_name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL DEFAULT 'CUSTOMER_NETWORK',
    "is_active" BIGINT NOT NULL DEFAULT 1,
    "expires_at" TIMESTAMPTZ,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "ip_or_cidr")
);
CREATE INDEX IF NOT EXISTS "idx_sec_whitelist_active" ON public."security_ip_whitelist" (tenant_id, "is_active", "category");
CREATE INDEX IF NOT EXISTS "idx_security_ip_whitelist_tenant" ON public."security_ip_whitelist" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."security_ip_whitelist_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "whitelist_id" BIGINT,
    "action" TEXT NOT NULL,
    "ip_or_cidr" TEXT NOT NULL,
    "category" TEXT,
    "network_name" TEXT,
    "actor_id" TEXT,
    "actor_name" TEXT,
    "ip_address" TEXT,
    "before_json" TEXT,
    "after_json" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_sec_whitelist_hist_created" ON public."security_ip_whitelist_history" (tenant_id, "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_security_ip_whitelist_history_tenant" ON public."security_ip_whitelist_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."security_lockouts" (
    "id" BIGSERIAL PRIMARY KEY,
    "lock_key" TEXT NOT NULL,
    "lock_type" TEXT NOT NULL,
    "target_value" TEXT NOT NULL,
    "portal" TEXT DEFAULT 'all',
    "reason" TEXT,
    "failure_count" BIGINT NOT NULL DEFAULT 0,
    "is_active" BIGINT NOT NULL DEFAULT 1,
    "locked_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    "expires_at" TIMESTAMPTZ,
    "expires_at_ms" BIGINT,
    "created_by" TEXT DEFAULT 'SYSTEM',
    "unlocked_by" TEXT,
    "unlocked_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "lock_key")
);
CREATE INDEX IF NOT EXISTS "idx_sec_lockouts_target" ON public."security_lockouts" (tenant_id, "target_value", "is_active");
CREATE INDEX IF NOT EXISTS "idx_sec_lockouts_active" ON public."security_lockouts" (tenant_id, "is_active", "lock_type", "expires_at_ms");
CREATE INDEX IF NOT EXISTS "idx_security_lockouts_tenant" ON public."security_lockouts" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."security_rate_counters" (
    "counter_key" TEXT,
    "bucket_type" TEXT NOT NULL,
    "target_value" TEXT,
    "portal" TEXT,
    "count" BIGINT NOT NULL DEFAULT 0,
    "first_hit_ms" BIGINT NOT NULL,
    "last_hit_ms" BIGINT NOT NULL,
    "expires_ms" BIGINT NOT NULL,
    PRIMARY KEY ("counter_key")
);
CREATE INDEX IF NOT EXISTS "idx_sec_counters_expires" ON public."security_rate_counters" ("expires_ms");

CREATE TABLE IF NOT EXISTS public."security_used_captcha_tokens" (
    "token_hash" TEXT,
    "ip_address" TEXT,
    "portal" TEXT,
    "used_at_ms" BIGINT NOT NULL,
    "expires_at_ms" BIGINT NOT NULL,
    PRIMARY KEY ("token_hash")
);
CREATE INDEX IF NOT EXISTS "idx_sec_captcha_expires" ON public."security_used_captcha_tokens" ("expires_at_ms");

CREATE TABLE IF NOT EXISTS public."service_requests" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT NOT NULL,
    "type" TEXT DEFAULT 'package_change',
    "old_package_id" BIGINT,
    "new_package_id" BIGINT,
    "status" TEXT DEFAULT 'pending',
    "customer_notes" TEXT,
    "admin_notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_service_requests_tenant" ON public."service_requests" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."technician_activities" (
    "id" BIGSERIAL PRIMARY KEY,
    "technician_id" BIGINT NOT NULL,
    "activity_type" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "metadata" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_technician_activities_type" ON public."technician_activities" (tenant_id, "activity_type");
CREATE INDEX IF NOT EXISTS "idx_technician_activities_technician" ON public."technician_activities" (tenant_id, "technician_id");
CREATE INDEX IF NOT EXISTS "idx_technician_activities_tenant" ON public."technician_activities" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."technician_coverage_areas" (
    "id" BIGSERIAL PRIMARY KEY,
    "technician_id" BIGINT NOT NULL,
    "coverage_area_id" BIGINT NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_technician_coverage_areas_tenant" ON public."technician_coverage_areas" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."technician_psb_submissions" (
    "id" BIGSERIAL PRIMARY KEY,
    "submission_number" TEXT,
    "customer_id" BIGINT,
    "technician_id" BIGINT,
    "technician_name" TEXT,
    "customer_name" TEXT NOT NULL,
    "customer_phone" TEXT NOT NULL,
    "customer_nik" TEXT,
    "customer_username" TEXT,
    "customer_email" TEXT,
    "customer_address" TEXT,
    "latitude" TEXT,
    "longitude" TEXT,
    "package_id" BIGINT,
    "package_name" TEXT,
    "coverage_area_id" BIGINT,
    "area_name" TEXT,
    "router_id" BIGINT,
    "odp_id" BIGINT,
    "odp_name" TEXT,
    "port_number" BIGINT,
    "olt_id" BIGINT,
    "onu_sn" TEXT,
    "onu_type" TEXT,
    "pon_port" TEXT,
    "onu_index" BIGINT,
    "cable_type" TEXT,
    "cable_length" BIGINT,
    "billing_day" BIGINT,
    "pppoe_username" TEXT,
    "static_ip" TEXT,
    "ktp_filename" TEXT,
    "foto_rumah" TEXT,
    "foto_modem" TEXT,
    "installation_notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    "rejection_reason" TEXT,
    "reviewed_by" TEXT,
    "reviewed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "submission_number")
);
CREATE INDEX IF NOT EXISTS "idx_tech_psb_status" ON public."technician_psb_submissions" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_tech_psb_cust_id" ON public."technician_psb_submissions" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_tech_psb_tech_id" ON public."technician_psb_submissions" (tenant_id, "technician_id");
CREATE INDEX IF NOT EXISTS "idx_technician_psb_submissions_tenant" ON public."technician_psb_submissions" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."technician_sessions" (
    "id" BIGSERIAL PRIMARY KEY,
    "session_id" TEXT NOT NULL,
    "technician_id" BIGINT NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "is_active" BIGINT DEFAULT 1,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "last_activity" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "session_id"),
    CHECK (is_active IN (0, 1))
);
COMMENT ON COLUMN public."technician_sessions"."expires_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_technician_sessions_expires" ON public."technician_sessions" (tenant_id, "expires_at");
CREATE INDEX IF NOT EXISTS "idx_technician_sessions_id" ON public."technician_sessions" (tenant_id, "session_id");
CREATE INDEX IF NOT EXISTS "idx_technician_sessions_tenant" ON public."technician_sessions" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."technicians" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "email" TEXT,
    "notes" TEXT,
    "is_active" BIGINT DEFAULT 1,
    "area_coverage" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "last_login" TIMESTAMPTZ,
    "join_date" TIMESTAMPTZ,
    "whatsapp_group_id" TEXT,
    "push_subscription" TEXT,
    "base_salary" NUMERIC DEFAULT 0,
    "username" TEXT,
    "password" TEXT,
    "fcm_token" TEXT,
    "phone_country_code" TEXT DEFAULT 'ID',
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "phone"),
    CHECK (role IN ('technician', 'field_officer', 'collector')),
    CHECK (is_active IN (0, 1))
);
CREATE UNIQUE INDEX IF NOT EXISTS "idx_technicians_username" ON public."technicians" (tenant_id, "username");
CREATE INDEX IF NOT EXISTS "idx_technicians_whatsapp_group" ON public."technicians" (tenant_id, "whatsapp_group_id");
CREATE INDEX IF NOT EXISTS "idx_technicians_role" ON public."technicians" (tenant_id, "role");
CREATE INDEX IF NOT EXISTS "idx_technicians_active" ON public."technicians" (tenant_id, "is_active");
CREATE INDEX IF NOT EXISTS "idx_technicians_phone" ON public."technicians" (tenant_id, "phone");
CREATE INDEX IF NOT EXISTS "idx_technicians_tenant" ON public."technicians" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."telegram_sessions" (
    "id" BIGSERIAL PRIMARY KEY,
    "telegram_user_id" BIGINT NOT NULL,
    "username" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "login_time" TIMESTAMPTZ DEFAULT now(),
    "last_activity" TIMESTAMPTZ DEFAULT now(),
    "expires_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "telegram_user_id")
);
CREATE INDEX IF NOT EXISTS "idx_telegram_sessions_expires_at" ON public."telegram_sessions" (tenant_id, "expires_at");
CREATE INDEX IF NOT EXISTS "idx_telegram_sessions_user_id" ON public."telegram_sessions" (tenant_id, "telegram_user_id");
CREATE INDEX IF NOT EXISTS "idx_telegram_sessions_tenant" ON public."telegram_sessions" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."telegram_users" (
    "id" BIGSERIAL PRIMARY KEY,
    "telegram_user_id" TEXT NOT NULL,
    "username" TEXT,
    "name" TEXT NOT NULL,
    "linked_role" TEXT NOT NULL DEFAULT 'admin',
    "linked_user_id" BIGINT,
    "linked_username" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "updated_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "telegram_user_id")
);
CREATE INDEX IF NOT EXISTS "idx_telegram_users_linked_role" ON public."telegram_users" (tenant_id, "linked_role");
CREATE INDEX IF NOT EXISTS "idx_telegram_users_status" ON public."telegram_users" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_telegram_users_tg_id" ON public."telegram_users" (tenant_id, "telegram_user_id");
CREATE INDEX IF NOT EXISTS "idx_telegram_users_tenant" ON public."telegram_users" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."user_oauth_accounts" (
    "id" BIGSERIAL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "role_type" TEXT NOT NULL,
    "entity_id" BIGINT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'GOOGLE',
    "provider_user_id" TEXT NOT NULL,
    "provider_email" TEXT,
    "provider_email_verified" BIGINT NOT NULL DEFAULT 0,
    "provider_name" TEXT,
    "provider_avatar" TEXT,
    "linked_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    "last_login_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "provider", "user_id"),
    UNIQUE (tenant_id, "provider", "provider_user_id")
);
CREATE INDEX IF NOT EXISTS "idx_uoa_email" ON public."user_oauth_accounts" (tenant_id, "provider_email");
CREATE INDEX IF NOT EXISTS "idx_uoa_role_entity" ON public."user_oauth_accounts" (tenant_id, "role_type", "entity_id");
CREATE INDEX IF NOT EXISTS "idx_uoa_provider_sub" ON public."user_oauth_accounts" (tenant_id, "provider", "provider_user_id");
CREATE INDEX IF NOT EXISTS "idx_user_oauth_accounts_tenant" ON public."user_oauth_accounts" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."verified_emails" (
    "role" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "verified_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "role", "account_id")
);
COMMENT ON COLUMN public."verified_emails"."verified_at" IS 'fmt:iso';

CREATE TABLE IF NOT EXISTS public."wa_broadcast_batches" (
    "id" TEXT,
    "name" TEXT,
    "category" TEXT,
    "created_by" TEXT,
    "total" BIGINT NOT NULL DEFAULT 0,
    "rejected" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "id")
);

CREATE TABLE IF NOT EXISTS public."wa_event_log" (
    "id" BIGSERIAL PRIMARY KEY,
    "at" BIGINT NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'info',
    "kind" TEXT NOT NULL,
    "peer" TEXT,
    "text" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_wa_event_log_kind" ON public."wa_event_log" (tenant_id, "kind", "id");
CREATE INDEX IF NOT EXISTS "idx_wa_event_log_at" ON public."wa_event_log" (tenant_id, "at");
CREATE INDEX IF NOT EXISTS "idx_wa_event_log_tenant" ON public."wa_event_log" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."wa_outbound_attempts" (
    "id" BIGSERIAL PRIMARY KEY,
    "message_id" TEXT NOT NULL,
    "attempt_no" BIGINT NOT NULL,
    "worker_id" TEXT,
    "started_at" TIMESTAMPTZ NOT NULL,
    "finished_at" TIMESTAMPTZ,
    "duration_ms" BIGINT,
    "outcome" TEXT,
    "error_class" TEXT,
    "error" TEXT,
    "wa_message_id" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN public."wa_outbound_attempts"."started_at" IS 'fmt:iso';
COMMENT ON COLUMN public."wa_outbound_attempts"."finished_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_wa_att_msg" ON public."wa_outbound_attempts" (tenant_id, "message_id");
CREATE INDEX IF NOT EXISTS "idx_wa_outbound_attempts_tenant" ON public."wa_outbound_attempts" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."wa_outbound_messages" (
    "id" TEXT,
    "session_id" TEXT NOT NULL DEFAULT 'default',
    "batch_id" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'notification',
    "priority" BIGINT NOT NULL DEFAULT 3,
    "recipient_jid" TEXT NOT NULL,
    "recipient_masked" TEXT,
    "recipient_name" TEXT,
    "payload_json" TEXT,
    "payload_hash" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" BIGINT NOT NULL DEFAULT 0,
    "max_attempts" BIGINT NOT NULL DEFAULT 3,
    "next_attempt_at" BIGINT NOT NULL DEFAULT 0,
    "locked_by" TEXT,
    "locked_at" BIGINT,
    "wa_message_id" TEXT,
    "ack_level" BIGINT NOT NULL DEFAULT 0,
    "unknown_outcome" BIGINT NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "last_error_class" TEXT,
    "meta_json" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "sent_at" TIMESTAMPTZ,
    "server_ack_at" TIMESTAMPTZ,
    "delivered_at" TIMESTAMPTZ,
    "read_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "id")
);
COMMENT ON COLUMN public."wa_outbound_messages"."created_at" IS 'fmt:iso';
COMMENT ON COLUMN public."wa_outbound_messages"."updated_at" IS 'fmt:iso';
COMMENT ON COLUMN public."wa_outbound_messages"."sent_at" IS 'fmt:iso';
COMMENT ON COLUMN public."wa_outbound_messages"."server_ack_at" IS 'fmt:iso';
COMMENT ON COLUMN public."wa_outbound_messages"."delivered_at" IS 'fmt:iso';
COMMENT ON COLUMN public."wa_outbound_messages"."read_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_wa_out_waid" ON public."wa_outbound_messages" (tenant_id, "wa_message_id");
CREATE INDEX IF NOT EXISTS "idx_wa_out_batch" ON public."wa_outbound_messages" (tenant_id, "batch_id");
CREATE INDEX IF NOT EXISTS "idx_wa_out_pick" ON public."wa_outbound_messages" (tenant_id, "status", "priority", "next_attempt_at", "created_at");

CREATE TABLE IF NOT EXISTS public."wa_session_events" (
    "id" BIGSERIAL PRIMARY KEY,
    "session_id" TEXT NOT NULL DEFAULT 'default',
    "event" TEXT NOT NULL,
    "state" TEXT,
    "status_code" BIGINT,
    "detail" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN public."wa_session_events"."created_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_wa_evt_time" ON public."wa_session_events" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_wa_session_events_tenant" ON public."wa_session_events" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."whatsapp_templates" (
    "id" TEXT,
    "title" TEXT,
    "template" TEXT NOT NULL,
    "enabled" BIGINT DEFAULT 1,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "id")
);

-- ===== Foreign key schema public (dibuat setelah semua tabel ada) =====
ALTER TABLE public."agent_balance_requests" ADD CONSTRAINT "fk_agent_balance_requests_agent_id" FOREIGN KEY ("agent_id") REFERENCES public."agents" ("id") ON DELETE CASCADE;
ALTER TABLE public."agent_balances" ADD CONSTRAINT "fk_agent_balances_agent_id" FOREIGN KEY ("agent_id") REFERENCES public."agents" ("id") ON DELETE CASCADE;
ALTER TABLE public."agent_monthly_payments" ADD CONSTRAINT "fk_agent_monthly_payments_invoice_id" FOREIGN KEY ("invoice_id") REFERENCES public."invoices" ("id") ON DELETE CASCADE;
ALTER TABLE public."agent_monthly_payments" ADD CONSTRAINT "fk_agent_monthly_payments_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id") ON DELETE CASCADE;
ALTER TABLE public."agent_monthly_payments" ADD CONSTRAINT "fk_agent_monthly_payments_agent_id" FOREIGN KEY ("agent_id") REFERENCES public."agents" ("id") ON DELETE CASCADE;
ALTER TABLE public."agent_notifications" ADD CONSTRAINT "fk_agent_notifications_agent_id" FOREIGN KEY ("agent_id") REFERENCES public."agents" ("id") ON DELETE CASCADE;
ALTER TABLE public."agent_payments" ADD CONSTRAINT "fk_agent_payments_invoice_id" FOREIGN KEY ("invoice_id") REFERENCES public."invoices" ("id") ON DELETE CASCADE;
ALTER TABLE public."agent_payments" ADD CONSTRAINT "fk_agent_payments_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id") ON DELETE CASCADE;
ALTER TABLE public."agent_payments" ADD CONSTRAINT "fk_agent_payments_agent_id" FOREIGN KEY ("agent_id") REFERENCES public."agents" ("id") ON DELETE CASCADE;
ALTER TABLE public."agent_transactions" ADD CONSTRAINT "fk_agent_transactions_agent_id" FOREIGN KEY ("agent_id") REFERENCES public."agents" ("id") ON DELETE CASCADE;
ALTER TABLE public."agent_voucher_sales" ADD CONSTRAINT "fk_agent_voucher_sales_agent_id" FOREIGN KEY ("agent_id") REFERENCES public."agents" ("id") ON DELETE CASCADE;
ALTER TABLE public."apk_build_artifacts" ADD CONSTRAINT "fk_apk_build_artifacts_build_job_id" FOREIGN KEY ("build_job_id") REFERENCES public."apk_build_jobs" ("id") ON DELETE CASCADE;
ALTER TABLE public."cable_maintenance_logs" ADD CONSTRAINT "fk_cable_maintenance_logs_network_segment_id" FOREIGN KEY ("network_segment_id") REFERENCES public."network_segments" ("id") ON DELETE CASCADE;
ALTER TABLE public."cable_maintenance_logs" ADD CONSTRAINT "fk_cable_maintenance_logs_cable_route_id" FOREIGN KEY ("cable_route_id") REFERENCES public."cable_routes" ("id") ON DELETE CASCADE;
ALTER TABLE public."cable_routes" ADD CONSTRAINT "fk_cable_routes_odp_id" FOREIGN KEY ("odp_id") REFERENCES public."odps" ("id") ON DELETE CASCADE;
ALTER TABLE public."cable_routes" ADD CONSTRAINT "fk_cable_routes_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id") ON DELETE CASCADE;
ALTER TABLE public."chatbot_logs" ADD CONSTRAINT "fk_chatbot_logs_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id") ON DELETE SET NULL;
ALTER TABLE public."collector_assignments" ADD CONSTRAINT "fk_collector_assignments_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id");
ALTER TABLE public."collector_assignments" ADD CONSTRAINT "fk_collector_assignments_collector_id" FOREIGN KEY ("collector_id") REFERENCES public."collectors" ("id");
ALTER TABLE public."collector_coverage_areas" ADD CONSTRAINT "fk_collector_coverage_areas_coverage_area_id" FOREIGN KEY ("coverage_area_id") REFERENCES public."coverage_areas" ("id") ON DELETE CASCADE;
ALTER TABLE public."collector_coverage_areas" ADD CONSTRAINT "fk_collector_coverage_areas_collector_id" FOREIGN KEY ("collector_id") REFERENCES public."collectors" ("id") ON DELETE CASCADE;
ALTER TABLE public."collector_payment_requests" ADD CONSTRAINT "fk_collector_payment_requests_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id");
ALTER TABLE public."collector_payment_requests" ADD CONSTRAINT "fk_collector_payment_requests_collector_id" FOREIGN KEY ("collector_id") REFERENCES public."collectors" ("id");
ALTER TABLE public."collector_payments" ADD CONSTRAINT "fk_collector_payments_invoice_id" FOREIGN KEY ("invoice_id") REFERENCES public."invoices" ("id");
ALTER TABLE public."collector_payments" ADD CONSTRAINT "fk_collector_payments_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id");
ALTER TABLE public."collector_payments" ADD CONSTRAINT "fk_collector_payments_collector_id" FOREIGN KEY ("collector_id") REFERENCES public."collectors" ("id");
ALTER TABLE public."customer_docs" ADD CONSTRAINT "fk_customer_docs_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id") ON DELETE CASCADE;
ALTER TABLE public."customer_usage" ADD CONSTRAINT "fk_customer_usage_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id") ON DELETE CASCADE;
ALTER TABLE public."customers" ADD CONSTRAINT "fk_customers_package_id" FOREIGN KEY ("package_id") REFERENCES public."packages" ("id");
ALTER TABLE public."customers" ADD CONSTRAINT "fk_customers_router_id" FOREIGN KEY ("router_id") REFERENCES public."routers" ("id");
ALTER TABLE public."device_metrics_history" ADD CONSTRAINT "fk_device_metrics_history_onu_device_id" FOREIGN KEY ("onu_device_id") REFERENCES public."onu_devices" ("id") ON DELETE CASCADE;
ALTER TABLE public."digital_signature_records" ADD CONSTRAINT "fk_digital_signature_records_document_id" FOREIGN KEY ("document_id") REFERENCES public."digital_signature_documents" ("id") ON DELETE CASCADE;
ALTER TABLE public."digital_signature_timestamps" ADD CONSTRAINT "fk_digital_signature_timestamps_document_id" FOREIGN KEY ("document_id") REFERENCES public."digital_signature_documents" ("id") ON DELETE CASCADE;
ALTER TABLE public."downtime_logs" ADD CONSTRAINT "fk_downtime_logs_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id") ON DELETE CASCADE;
ALTER TABLE public."fcm_notification_logs" ADD CONSTRAINT "fk_fcm_notification_logs_device_id" FOREIGN KEY ("device_id") REFERENCES public."fcm_devices" ("id") ON DELETE SET NULL;
ALTER TABLE public."finance_account_snapshots" ADD CONSTRAINT "fk_finance_account_snapshots_account_id" FOREIGN KEY ("account_id") REFERENCES public."finance_accounts" ("id") ON DELETE CASCADE;
ALTER TABLE public."fo_cable_segments" ADD CONSTRAINT "fk_fo_cable_segments_cable_id" FOREIGN KEY ("cable_id") REFERENCES public."fo_cables" ("id") ON DELETE CASCADE;
ALTER TABLE public."fo_cores" ADD CONSTRAINT "fk_fo_cores_cable_id" FOREIGN KEY ("cable_id") REFERENCES public."fo_cables" ("id") ON DELETE CASCADE;
ALTER TABLE public."fo_customer_links" ADD CONSTRAINT "fk_fo_customer_links_dropcore_core_id" FOREIGN KEY ("dropcore_core_id") REFERENCES public."fo_cores" ("id") ON DELETE SET NULL;
ALTER TABLE public."fo_customer_links" ADD CONSTRAINT "fk_fo_customer_links_dropcore_cable_id" FOREIGN KEY ("dropcore_cable_id") REFERENCES public."fo_cables" ("id") ON DELETE SET NULL;
ALTER TABLE public."fo_customer_links" ADD CONSTRAINT "fk_fo_customer_links_splitter_port_id" FOREIGN KEY ("splitter_port_id") REFERENCES public."fo_splitter_ports" ("id") ON DELETE SET NULL;
ALTER TABLE public."fo_customer_links" ADD CONSTRAINT "fk_fo_customer_links_splitter_id" FOREIGN KEY ("splitter_id") REFERENCES public."fo_splitters" ("id") ON DELETE SET NULL;
ALTER TABLE public."fo_outage_impacts" ADD CONSTRAINT "fk_fo_outage_impacts_outage_id" FOREIGN KEY ("outage_id") REFERENCES public."fo_outages" ("id") ON DELETE CASCADE;
ALTER TABLE public."fo_outages" ADD CONSTRAINT "fk_fo_outages_segment_id" FOREIGN KEY ("segment_id") REFERENCES public."fo_cable_segments" ("id") ON DELETE SET NULL;
ALTER TABLE public."fo_outages" ADD CONSTRAINT "fk_fo_outages_cable_id" FOREIGN KEY ("cable_id") REFERENCES public."fo_cables" ("id") ON DELETE SET NULL;
ALTER TABLE public."fo_splices" ADD CONSTRAINT "fk_fo_splices_out_core_id" FOREIGN KEY ("out_core_id") REFERENCES public."fo_cores" ("id") ON DELETE CASCADE;
ALTER TABLE public."fo_splices" ADD CONSTRAINT "fk_fo_splices_out_cable_id" FOREIGN KEY ("out_cable_id") REFERENCES public."fo_cables" ("id") ON DELETE CASCADE;
ALTER TABLE public."fo_splices" ADD CONSTRAINT "fk_fo_splices_in_core_id" FOREIGN KEY ("in_core_id") REFERENCES public."fo_cores" ("id") ON DELETE CASCADE;
ALTER TABLE public."fo_splices" ADD CONSTRAINT "fk_fo_splices_in_cable_id" FOREIGN KEY ("in_cable_id") REFERENCES public."fo_cables" ("id") ON DELETE CASCADE;
ALTER TABLE public."fo_splices" ADD CONSTRAINT "fk_fo_splices_closure_id" FOREIGN KEY ("closure_id") REFERENCES public."fo_closures" ("id") ON DELETE SET NULL;
ALTER TABLE public."fo_splitter_ports" ADD CONSTRAINT "fk_fo_splitter_ports_dropcore_cable_id" FOREIGN KEY ("dropcore_cable_id") REFERENCES public."fo_cables" ("id") ON DELETE SET NULL;
ALTER TABLE public."fo_splitter_ports" ADD CONSTRAINT "fk_fo_splitter_ports_splitter_id" FOREIGN KEY ("splitter_id") REFERENCES public."fo_splitters" ("id") ON DELETE CASCADE;
ALTER TABLE public."fo_splitters" ADD CONSTRAINT "fk_fo_splitters_input_core_id" FOREIGN KEY ("input_core_id") REFERENCES public."fo_cores" ("id") ON DELETE SET NULL;
ALTER TABLE public."fo_splitters" ADD CONSTRAINT "fk_fo_splitters_input_cable_id" FOREIGN KEY ("input_cable_id") REFERENCES public."fo_cables" ("id") ON DELETE SET NULL;
ALTER TABLE public."installation_job_status_history" ADD CONSTRAINT "fk_installation_job_status_history_job_id" FOREIGN KEY ("job_id") REFERENCES public."installation_jobs" ("id") ON DELETE CASCADE;
ALTER TABLE public."installation_jobs" ADD CONSTRAINT "fk_installation_jobs_assigned_technician_id" FOREIGN KEY ("assigned_technician_id") REFERENCES public."technicians" ("id") ON DELETE SET NULL;
ALTER TABLE public."installation_jobs" ADD CONSTRAINT "fk_installation_jobs_package_id" FOREIGN KEY ("package_id") REFERENCES public."packages" ("id") ON DELETE SET NULL;
ALTER TABLE public."inventory_logs" ADD CONSTRAINT "fk_inventory_logs_item_id" FOREIGN KEY ("item_id") REFERENCES public."inventory_items" ("id");
ALTER TABLE public."inventory_mutations" ADD CONSTRAINT "fk_inventory_mutations_performed_by" FOREIGN KEY ("performed_by") REFERENCES public."users" ("id");
ALTER TABLE public."inventory_mutations" ADD CONSTRAINT "fk_inventory_mutations_item_id" FOREIGN KEY ("item_id") REFERENCES public."inventory_items" ("id");
ALTER TABLE public."invoices" ADD CONSTRAINT "fk_invoices_package_id" FOREIGN KEY ("package_id") REFERENCES public."packages" ("id");
ALTER TABLE public."invoices" ADD CONSTRAINT "fk_invoices_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id");
ALTER TABLE public."invoices" ADD CONSTRAINT "fk_invoices_cashier_id" FOREIGN KEY ("cashier_id") REFERENCES public."cashiers" ("id");
ALTER TABLE public."live_chats" ADD CONSTRAINT "fk_live_chats_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id");
ALTER TABLE public."network_segments" ADD CONSTRAINT "fk_network_segments_end_odp_id" FOREIGN KEY ("end_odp_id") REFERENCES public."odps" ("id") ON DELETE CASCADE;
ALTER TABLE public."network_segments" ADD CONSTRAINT "fk_network_segments_start_odp_id" FOREIGN KEY ("start_odp_id") REFERENCES public."odps" ("id") ON DELETE CASCADE;
ALTER TABLE public."odp_connections" ADD CONSTRAINT "fk_odp_connections_to_olt_id" FOREIGN KEY ("to_olt_id") REFERENCES public."olts" ("id") ON DELETE CASCADE;
ALTER TABLE public."odp_connections" ADD CONSTRAINT "fk_odp_connections_to_odp_id" FOREIGN KEY ("to_odp_id") REFERENCES public."odps" ("id") ON DELETE CASCADE;
ALTER TABLE public."odp_connections" ADD CONSTRAINT "fk_odp_connections_from_olt_id" FOREIGN KEY ("from_olt_id") REFERENCES public."olts" ("id") ON DELETE CASCADE;
ALTER TABLE public."odp_connections" ADD CONSTRAINT "fk_odp_connections_from_odp_id" FOREIGN KEY ("from_odp_id") REFERENCES public."odps" ("id") ON DELETE CASCADE;
ALTER TABLE public."odp_splicing" ADD CONSTRAINT "fk_odp_splicing_odp_id" FOREIGN KEY ("odp_id") REFERENCES public."odps" ("id") ON DELETE CASCADE;
ALTER TABLE public."olt_onus" ADD CONSTRAINT "fk_olt_onus_olt_id" FOREIGN KEY ("olt_id") REFERENCES public."olts" ("id") ON DELETE CASCADE;
ALTER TABLE public."olt_port_aliases" ADD CONSTRAINT "fk_olt_port_aliases_olt_id" FOREIGN KEY ("olt_id") REFERENCES public."olts" ("id") ON DELETE CASCADE;
ALTER TABLE public."onu_devices" ADD CONSTRAINT "fk_onu_devices_odp_id" FOREIGN KEY ("odp_id") REFERENCES public."odps" ("id") ON DELETE SET NULL;
ALTER TABLE public."onu_devices" ADD CONSTRAINT "fk_onu_devices_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id") ON DELETE SET NULL;
ALTER TABLE public."package_mutations" ADD CONSTRAINT "fk_package_mutations_new_package_id" FOREIGN KEY ("new_package_id") REFERENCES public."packages" ("id") ON DELETE RESTRICT;
ALTER TABLE public."package_mutations" ADD CONSTRAINT "fk_package_mutations_old_package_id" FOREIGN KEY ("old_package_id") REFERENCES public."packages" ("id") ON DELETE SET NULL;
ALTER TABLE public."package_mutations" ADD CONSTRAINT "fk_package_mutations_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id") ON DELETE CASCADE;
ALTER TABLE public."packages" ADD CONSTRAINT "fk_packages_router_id" FOREIGN KEY ("router_id") REFERENCES public."routers" ("id");
ALTER TABLE public."payment_confirmations" ADD CONSTRAINT "fk_payment_confirmations_collector_id" FOREIGN KEY ("collector_id") REFERENCES public."collectors" ("id");
ALTER TABLE public."payment_confirmations" ADD CONSTRAINT "fk_payment_confirmations_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id");
ALTER TABLE public."payment_confirmations" ADD CONSTRAINT "fk_payment_confirmations_invoice_id" FOREIGN KEY ("invoice_id") REFERENCES public."invoices" ("id");
ALTER TABLE public."payment_gateway_transactions" ADD CONSTRAINT "fk_payment_gateway_transactions_invoice_id" FOREIGN KEY ("invoice_id") REFERENCES public."invoices" ("id");
ALTER TABLE public."payments" ADD CONSTRAINT "fk_payments_invoice_id" FOREIGN KEY ("invoice_id") REFERENCES public."invoices" ("id");
ALTER TABLE public."payments" ADD CONSTRAINT "fk_payments_cashier_id" FOREIGN KEY ("cashier_id") REFERENCES public."cashiers" ("id");
ALTER TABLE public."service_requests" ADD CONSTRAINT "fk_service_requests_new_package_id" FOREIGN KEY ("new_package_id") REFERENCES public."packages" ("id");
ALTER TABLE public."service_requests" ADD CONSTRAINT "fk_service_requests_old_package_id" FOREIGN KEY ("old_package_id") REFERENCES public."packages" ("id");
ALTER TABLE public."service_requests" ADD CONSTRAINT "fk_service_requests_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id");
ALTER TABLE public."technician_activities" ADD CONSTRAINT "fk_technician_activities_technician_id" FOREIGN KEY ("technician_id") REFERENCES public."technicians" ("id") ON DELETE CASCADE;
ALTER TABLE public."technician_coverage_areas" ADD CONSTRAINT "fk_technician_coverage_areas_coverage_area_id" FOREIGN KEY ("coverage_area_id") REFERENCES public."coverage_areas" ("id") ON DELETE CASCADE;
ALTER TABLE public."technician_coverage_areas" ADD CONSTRAINT "fk_technician_coverage_areas_technician_id" FOREIGN KEY ("technician_id") REFERENCES public."technicians" ("id") ON DELETE CASCADE;
ALTER TABLE public."technician_sessions" ADD CONSTRAINT "fk_technician_sessions_technician_id" FOREIGN KEY ("technician_id") REFERENCES public."technicians" ("id") ON DELETE CASCADE;
ALTER TABLE public."transactions" ADD CONSTRAINT "fk_transactions_invoice_id" FOREIGN KEY ("invoice_id") REFERENCES public."invoices" ("id");
ALTER TABLE public."transactions" ADD CONSTRAINT "fk_transactions_cashier_id" FOREIGN KEY ("cashier_id") REFERENCES public."cashiers" ("id");
ALTER TABLE public."voucher_delivery_logs" ADD CONSTRAINT "fk_voucher_delivery_logs_purchase_id" FOREIGN KEY ("purchase_id") REFERENCES public."voucher_purchases" ("id") ON DELETE CASCADE;
ALTER TABLE public."voucher_issued" ADD CONSTRAINT "fk_voucher_issued_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."voucher_customers" ("id");
ALTER TABLE public."voucher_issued" ADD CONSTRAINT "fk_voucher_issued_transaction_id" FOREIGN KEY ("transaction_id") REFERENCES public."voucher_transactions" ("id") ON DELETE CASCADE;
ALTER TABLE public."voucher_status_history" ADD CONSTRAINT "fk_voucher_status_history_transaction_id" FOREIGN KEY ("transaction_id") REFERENCES public."voucher_transactions" ("id") ON DELETE CASCADE;
ALTER TABLE public."voucher_transactions" ADD CONSTRAINT "fk_voucher_transactions_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."voucher_customers" ("id");
ALTER TABLE public."voucher_transactions" ADD CONSTRAINT "fk_voucher_transactions_purchase_id" FOREIGN KEY ("purchase_id") REFERENCES public."voucher_purchases" ("id") ON DELETE CASCADE;
ALTER TABLE public."wallet_ledger" ADD CONSTRAINT "fk_wallet_ledger_customer_id" FOREIGN KEY ("customer_id") REFERENCES public."customers" ("id") ON DELETE CASCADE;

-- ===== Trigger (port dari SQLite) =====
DROP TRIGGER IF EXISTS "update_agents_updated_at" ON public."agents";
CREATE TRIGGER "update_agents_updated_at" BEFORE UPDATE ON public."agents" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_cable_routes_updated_at" ON public."cable_routes";
CREATE TRIGGER "update_cable_routes_updated_at" BEFORE UPDATE ON public."cable_routes" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_cashiers_updated_at" ON public."cashiers";
CREATE TRIGGER "update_cashiers_updated_at" BEFORE UPDATE ON public."cashiers" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'wib', 'ts');
DROP TRIGGER IF EXISTS "update_collector_assignments_updated_at" ON public."collector_assignments";
CREATE TRIGGER "update_collector_assignments_updated_at" BEFORE UPDATE ON public."collector_assignments" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_collector_payments_updated_at" ON public."collector_payments";
CREATE TRIGGER "update_collector_payments_updated_at" BEFORE UPDATE ON public."collector_payments" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_collectors_updated_at" ON public."collectors";
CREATE TRIGGER "update_collectors_updated_at" BEFORE UPDATE ON public."collectors" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_customers_updated_at" ON public."customers";
CREATE TRIGGER "update_customers_updated_at" BEFORE UPDATE ON public."customers" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'wib', 'ts');
DROP TRIGGER IF EXISTS "update_installation_jobs_updated_at" ON public."installation_jobs";
CREATE TRIGGER "update_installation_jobs_updated_at" BEFORE UPDATE ON public."installation_jobs" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_invoices_updated_at" ON public."invoices";
CREATE TRIGGER "update_invoices_updated_at" BEFORE UPDATE ON public."invoices" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'wib', 'ts');
DROP TRIGGER IF EXISTS "update_monthly_summary_updated_at" ON public."monthly_summary";
CREATE TRIGGER "update_monthly_summary_updated_at" BEFORE UPDATE ON public."monthly_summary" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_network_segments_updated_at" ON public."network_segments";
CREATE TRIGGER "update_network_segments_updated_at" BEFORE UPDATE ON public."network_segments" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_odp_connections_updated_at" ON public."odp_connections";
CREATE TRIGGER "update_odp_connections_updated_at" BEFORE UPDATE ON public."odp_connections" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'wib', 'ts');
DROP TRIGGER IF EXISTS "update_odp_used_ports_change" ON public."cable_routes";
CREATE TRIGGER "update_odp_used_ports_change" AFTER UPDATE OF odp_id ON public."cable_routes" FOR EACH ROW WHEN (NEW.odp_id IS DISTINCT FROM OLD.odp_id) EXECUTE FUNCTION public.trg_odp_used_ports_change();
DROP TRIGGER IF EXISTS "update_odp_used_ports_delete" ON public."cable_routes";
CREATE TRIGGER "update_odp_used_ports_delete" AFTER DELETE ON public."cable_routes" FOR EACH ROW EXECUTE FUNCTION public.trg_odp_used_ports_delete();
DROP TRIGGER IF EXISTS "update_odp_used_ports_insert" ON public."cable_routes";
CREATE TRIGGER "update_odp_used_ports_insert" AFTER INSERT ON public."cable_routes" FOR EACH ROW EXECUTE FUNCTION public.trg_odp_used_ports_insert();
DROP TRIGGER IF EXISTS "update_odps_updated_at" ON public."odps";
CREATE TRIGGER "update_odps_updated_at" BEFORE UPDATE ON public."odps" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_poles_updated_at" ON public."poles";
CREATE TRIGGER "update_poles_updated_at" BEFORE UPDATE ON public."poles" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_technicians_updated_at" ON public."technicians";
CREATE TRIGGER "update_technicians_updated_at" BEFORE UPDATE ON public."technicians" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_voucher_generation_settings_updated_at" ON public."voucher_generation_settings";
CREATE TRIGGER "update_voucher_generation_settings_updated_at" BEFORE UPDATE ON public."voucher_generation_settings" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_voucher_online_settings_updated_at" ON public."voucher_online_settings";
CREATE TRIGGER "update_voucher_online_settings_updated_at" BEFORE UPDATE ON public."voucher_online_settings" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_voucher_purchases_updated_at" ON public."voucher_purchases";
CREATE TRIGGER "update_voucher_purchases_updated_at" BEFORE UPDATE ON public."voucher_purchases" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
DROP TRIGGER IF EXISTS "update_whatsapp_templates_time" ON public."whatsapp_templates";
CREATE TRIGGER "update_whatsapp_templates_time" BEFORE UPDATE ON public."whatsapp_templates" FOR EACH ROW EXECUTE FUNCTION public.trg_touch_column('updated_at', 'utc', 'ts');
