-- Schema gis (dari mediatech_gis.sqlite) + GiST bbox index pengganti R-Tree
-- DIHASILKAN OTOMATIS oleh scripts/pg/generate-schema-from-sqlite.js dari skema SQLite produksi.
-- Sudah direview; jangan di-generate ulang setelah dipakai produksi (buat migrasi baru).

CREATE TABLE IF NOT EXISTS gis."gis_access_tokens" (
    "id" BIGSERIAL PRIMARY KEY,
    "token_hash" TEXT NOT NULL,
    "token_prefix" TEXT NOT NULL,
    "label" TEXT,
    "purpose" TEXT NOT NULL DEFAULT 'google_earth',
    "scope_json" TEXT,
    "expires_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "created_by" TEXT,
    "last_used_at" TIMESTAMPTZ,
    "use_count" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "token_hash")
);
CREATE INDEX IF NOT EXISTS "idx_gis_access_tokens_tenant" ON gis."gis_access_tokens" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_audit_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "actor" TEXT,
    "action" TEXT NOT NULL,
    "feature_uuid" TEXT,
    "provider" TEXT,
    "old_value_json" TEXT,
    "new_value_json" TEXT,
    "result" TEXT,
    "details_json" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_gis_audit_time" ON gis."gis_audit_logs" (tenant_id, "created_at");
CREATE INDEX IF NOT EXISTS "idx_gis_audit_logs_tenant" ON gis."gis_audit_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_export_batches" (
    "id" BIGSERIAL PRIMARY KEY,
    "batch_uuid" TEXT NOT NULL,
    "format" TEXT,
    "layer_filter_json" TEXT,
    "total_features" BIGINT DEFAULT 0,
    "file_path" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "exported_by" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "completed_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "batch_uuid")
);
CREATE INDEX IF NOT EXISTS "idx_gis_export_batches_tenant" ON gis."gis_export_batches" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_external_mappings" (
    "id" BIGSERIAL PRIMARY KEY,
    "feature_uuid" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "external_id" TEXT,
    "external_reference" TEXT,
    "last_synced_revision" BIGINT NOT NULL DEFAULT 0,
    "last_synced_at" TIMESTAMPTZ,
    "sync_status" TEXT NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "feature_uuid", "provider")
);
CREATE INDEX IF NOT EXISTS "idx_gis_ext_lookup" ON gis."gis_external_mappings" (tenant_id, "provider", "external_id");
CREATE INDEX IF NOT EXISTS "idx_gis_external_mappings_tenant" ON gis."gis_external_mappings" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_feature_relations" (
    "id" BIGSERIAL PRIMARY KEY,
    "parent_uuid" TEXT NOT NULL,
    "child_uuid" TEXT NOT NULL,
    "relation_type" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "parent_uuid", "child_uuid", "relation_type")
);
CREATE INDEX IF NOT EXISTS "idx_gis_rel_child" ON gis."gis_feature_relations" (tenant_id, "child_uuid");
CREATE INDEX IF NOT EXISTS "idx_gis_feature_relations_tenant" ON gis."gis_feature_relations" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_feature_rtree" (
    id BIGINT PRIMARY KEY,
    min_lng DOUBLE PRECISION NOT NULL,
    max_lng DOUBLE PRECISION NOT NULL,
    min_lat DOUBLE PRECISION NOT NULL,
    max_lat DOUBLE PRECISION NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_gis_rtree_bbox ON gis."gis_feature_rtree" USING GIST (box(point(min_lng, min_lat), point(max_lng, max_lat)));
CREATE INDEX IF NOT EXISTS idx_gis_rtree_tenant ON gis."gis_feature_rtree" (tenant_id);

CREATE TABLE IF NOT EXISTS gis."gis_features" (
    "id" BIGSERIAL PRIMARY KEY,
    "uuid" TEXT NOT NULL,
    "source_type" TEXT,
    "source_id" TEXT,
    "layer_code" TEXT,
    "feature_code" TEXT,
    "name" TEXT,
    "description" TEXT,
    "status" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "geometry_type" TEXT,
    "properties_json" TEXT,
    "source_hash" TEXT,
    "revision" BIGINT NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "deleted_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "uuid")
);
CREATE INDEX IF NOT EXISTS "idx_gis_features_coord" ON gis."gis_features" (tenant_id, "latitude", "longitude");
CREATE INDEX IF NOT EXISTS "idx_gis_features_updated" ON gis."gis_features" (tenant_id, "updated_at");
CREATE INDEX IF NOT EXISTS "idx_gis_features_name" ON gis."gis_features" (tenant_id, "name");
CREATE INDEX IF NOT EXISTS "idx_gis_features_code" ON gis."gis_features" (tenant_id, "feature_code");
CREATE INDEX IF NOT EXISTS "idx_gis_features_status" ON gis."gis_features" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_gis_features_layer" ON gis."gis_features" (tenant_id, "layer_code", "deleted_at");
CREATE UNIQUE INDEX IF NOT EXISTS "idx_gis_features_source" ON gis."gis_features" (tenant_id, "source_type", "source_id") WHERE source_type IS NOT NULL AND source_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS "idx_gis_features_tenant" ON gis."gis_features" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_geometries" (
    "id" BIGSERIAL PRIMARY KEY,
    "feature_uuid" TEXT NOT NULL,
    "geometry_type" TEXT NOT NULL,
    "geometry_json" TEXT NOT NULL,
    "srid" BIGINT NOT NULL DEFAULT 4326,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "feature_uuid")
);
CREATE INDEX IF NOT EXISTS "idx_gis_geometries_tenant" ON gis."gis_geometries" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_import_batches" (
    "id" BIGSERIAL PRIMARY KEY,
    "batch_uuid" TEXT NOT NULL,
    "filename" TEXT,
    "format" TEXT,
    "total_features" BIGINT DEFAULT 0,
    "new_features" BIGINT DEFAULT 0,
    "updated_features" BIGINT DEFAULT 0,
    "duplicate_features" BIGINT DEFAULT 0,
    "invalid_features" BIGINT DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'preview',
    "imported_by" TEXT,
    "plan_json" TEXT,
    "options_json" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "completed_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "batch_uuid")
);
CREATE INDEX IF NOT EXISTS "idx_gis_import_batches_tenant" ON gis."gis_import_batches" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_layers" (
    "id" BIGSERIAL PRIMARY KEY,
    "layer_code" TEXT NOT NULL,
    "layer_name" TEXT NOT NULL,
    "description" TEXT,
    "icon" TEXT,
    "color" TEXT,
    "is_visible" BIGINT NOT NULL DEFAULT 1,
    "sort_order" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "layer_code")
);
CREATE INDEX IF NOT EXISTS "idx_gis_layers_tenant" ON gis."gis_layers" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_meta" (
    "key" TEXT,
    "value" TEXT,
    PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS gis."gis_permission_overrides" (
    "id" BIGSERIAL PRIMARY KEY,
    "subject" TEXT NOT NULL,
    "permission" TEXT NOT NULL,
    "allowed" BIGINT NOT NULL,
    "updated_by" TEXT,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "subject", "permission")
);
CREATE INDEX IF NOT EXISTS "idx_gis_permission_overrides_tenant" ON gis."gis_permission_overrides" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_sync_conflicts" (
    "id" BIGSERIAL PRIMARY KEY,
    "feature_uuid" TEXT NOT NULL,
    "provider" TEXT,
    "local_revision" BIGINT,
    "external_revision" BIGINT,
    "local_data_json" TEXT,
    "external_data_json" TEXT,
    "conflict_fields_json" TEXT,
    "resolution_status" TEXT NOT NULL DEFAULT 'open',
    "resolved_by" TEXT,
    "resolved_at" TIMESTAMPTZ,
    "batch_uuid" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_gis_conf_status" ON gis."gis_sync_conflicts" (tenant_id, "resolution_status");
CREATE INDEX IF NOT EXISTS "idx_gis_sync_conflicts_tenant" ON gis."gis_sync_conflicts" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_sync_connections" (
    "id" BIGSERIAL PRIMARY KEY,
    "provider" TEXT NOT NULL,
    "connection_name" TEXT NOT NULL,
    "connection_config_json" TEXT,
    "is_enabled" BIGINT NOT NULL DEFAULT 1,
    "last_success_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_gis_sync_connections_tenant" ON gis."gis_sync_connections" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_sync_jobs" (
    "id" BIGSERIAL PRIMARY KEY,
    "job_uuid" TEXT NOT NULL,
    "provider" TEXT,
    "direction" TEXT,
    "operation" TEXT,
    "feature_uuid" TEXT,
    "payload_json" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" BIGINT NOT NULL DEFAULT 0,
    "max_attempts" BIGINT NOT NULL DEFAULT 5,
    "available_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "locked_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "error_message" TEXT,
    "idempotency_key" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "job_uuid")
);
CREATE INDEX IF NOT EXISTS "idx_gis_jobs_pick" ON gis."gis_sync_jobs" (tenant_id, "status", "available_at");
CREATE UNIQUE INDEX IF NOT EXISTS "idx_gis_jobs_idem" ON gis."gis_sync_jobs" (tenant_id, "idempotency_key") WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_gis_sync_jobs_tenant" ON gis."gis_sync_jobs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_sync_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "job_uuid" TEXT,
    "provider" TEXT,
    "direction" TEXT,
    "operation" TEXT,
    "status" TEXT,
    "records_processed" BIGINT DEFAULT 0,
    "records_failed" BIGINT DEFAULT 0,
    "duration_ms" BIGINT DEFAULT 0,
    "details_json" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_gis_sync_logs_tenant" ON gis."gis_sync_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS gis."gis_tombstones" (
    "id" BIGSERIAL PRIMARY KEY,
    "feature_uuid" TEXT NOT NULL,
    "source_type" TEXT,
    "source_id" TEXT,
    "deleted_revision" BIGINT,
    "deleted_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "propagated_providers_json" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_gis_tombstones_tenant" ON gis."gis_tombstones" (tenant_id, id);
