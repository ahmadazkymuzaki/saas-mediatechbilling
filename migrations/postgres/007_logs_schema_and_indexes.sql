-- Schema logs (dari logs.db). logs.downtime_logs tidak dibuat: tabel live ada di public (audit §1.3)
-- DIHASILKAN OTOMATIS oleh scripts/pg/generate-schema-from-sqlite.js dari skema SQLite produksi.
-- Sudah direview; jangan di-generate ulang setelah dipakai produksi (buat migrasi baru).

CREATE TABLE IF NOT EXISTS logs."activity_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "timestamp" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    "actor_type" TEXT NOT NULL DEFAULT 'human',
    "actor_id" TEXT,
    "actor_name" TEXT,
    "actor_role" TEXT NOT NULL DEFAULT 'System',
    "action" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "resource_type" TEXT,
    "resource_id" TEXT,
    "description" TEXT,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "request_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUCCESS',
    "severity" TEXT NOT NULL DEFAULT 'INFO',
    "is_security_event" BIGINT NOT NULL DEFAULT 0,
    "before_data" TEXT,
    "after_data" TEXT,
    "metadata" TEXT,
    "prev_hash" TEXT NOT NULL,
    "entry_hash" TEXT NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_activity_logs_sec" ON logs."activity_logs" (tenant_id, "is_security_event", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_activity_logs_res" ON logs."activity_logs" (tenant_id, "resource_type", "resource_id");
CREATE INDEX IF NOT EXISTS "idx_activity_logs_req" ON logs."activity_logs" (tenant_id, "request_id");
CREATE INDEX IF NOT EXISTS "idx_activity_logs_ip" ON logs."activity_logs" (tenant_id, "ip_address", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_activity_logs_actor_id" ON logs."activity_logs" (tenant_id, "actor_id", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_activity_logs_status_sev" ON logs."activity_logs" (tenant_id, "status", "severity", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_activity_logs_action_ts" ON logs."activity_logs" (tenant_id, "action", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_activity_logs_module_ts" ON logs."activity_logs" (tenant_id, "module", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_activity_logs_role_ts" ON logs."activity_logs" (tenant_id, "actor_role", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_activity_logs_ts" ON logs."activity_logs" (tenant_id, "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_activity_logs_tenant" ON logs."activity_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."admin_notifications" (
    "id" BIGSERIAL PRIMARY KEY,
    "type" TEXT,
    "title" TEXT,
    "message" TEXT,
    "agent_id" BIGINT,
    "status" TEXT DEFAULT 'unread',
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_admin_notifications_tenant" ON logs."admin_notifications" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."ap_snmp_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "ap_id" BIGINT NOT NULL,
    "rx_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tx_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "signal_dbm" DOUBLE PRECISION,
    "noise_dbm" DOUBLE PRECISION,
    "ccq_pct" DOUBLE PRECISION,
    "sta_count" BIGINT DEFAULT 0,
    "cpu_pct" DOUBLE PRECISION,
    "ram_pct" DOUBLE PRECISION,
    "latency_ms" BIGINT,
    "online" BIGINT NOT NULL DEFAULT 1,
    "recorded_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN logs."ap_snmp_history"."recorded_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_ap_snmp_history_ap_time" ON logs."ap_snmp_history" (tenant_id, "ap_id", "recorded_at");
CREATE INDEX IF NOT EXISTS "idx_ap_snmp_history_tenant" ON logs."ap_snmp_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."audit_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "admin_id" TEXT,
    "action" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "target_id" TEXT,
    "details" TEXT,
    "ip_address" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_audit_logs_tenant" ON logs."audit_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."login_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "user_id" TEXT,
    "user_type" TEXT NOT NULL,
    "username" TEXT,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "status" TEXT NOT NULL,
    "message" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_login_history_tenant" ON logs."login_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."mikrotik_traffic_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "router_id" BIGINT NOT NULL,
    "interface_name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'ethernet',
    "rx_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tx_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cpu_percent" DOUBLE PRECISION,
    "ram_percent" DOUBLE PRECISION,
    "recorded_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN logs."mikrotik_traffic_history"."recorded_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_mt_hist_cat_time" ON logs."mikrotik_traffic_history" (tenant_id, "category", "recorded_at");
CREATE INDEX IF NOT EXISTS "idx_mt_hist_lookup" ON logs."mikrotik_traffic_history" (tenant_id, "router_id", "interface_name", "recorded_at");
CREATE INDEX IF NOT EXISTS "idx_mikrotik_traffic_history_tenant" ON logs."mikrotik_traffic_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."monitor_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "monitor_id" BIGINT NOT NULL,
    "status" TEXT NOT NULL,
    "ping_ms" BIGINT,
    "timestamp" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_monitor_logs_id" ON logs."monitor_logs" (tenant_id, "monitor_id");
CREATE INDEX IF NOT EXISTS "idx_monitor_logs_tenant" ON logs."monitor_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."noc_monitoring_snapshots" (
    "id" BIGSERIAL PRIMARY KEY,
    "device_id" BIGINT NOT NULL,
    "status" TEXT NOT NULL,
    "cpu_load" DOUBLE PRECISION,
    "memory_usage" DOUBLE PRECISION,
    "latency_ms" DOUBLE PRECISION,
    "packet_loss" DOUBLE PRECISION,
    "rx_bps" DOUBLE PRECISION,
    "tx_bps" DOUBLE PRECISION,
    "active_pppoe" BIGINT,
    "onu_online" BIGINT,
    "onu_offline" BIGINT,
    "captured_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_noc_snap_dev_time" ON logs."noc_monitoring_snapshots" (tenant_id, "device_id", "captured_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_noc_monitoring_snapshots_tenant" ON logs."noc_monitoring_snapshots" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."olt_onu_events" (
    "id" BIGSERIAL PRIMARY KEY,
    "olt_id" BIGINT NOT NULL,
    "onu_index" TEXT NOT NULL,
    "sn" TEXT,
    "pon_port" TEXT,
    "customer_id" BIGINT,
    "event_type" TEXT NOT NULL,
    "reason" TEXT,
    "evidence" TEXT,
    "duration_seconds" BIGINT,
    "occurred_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN logs."olt_onu_events"."occurred_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_olt_onu_events_onu" ON logs."olt_onu_events" (tenant_id, "olt_id", "onu_index", "occurred_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_olt_onu_events_olt_time" ON logs."olt_onu_events" (tenant_id, "olt_id", "occurred_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_olt_onu_events_tenant" ON logs."olt_onu_events" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."olt_system_events" (
    "id" BIGSERIAL PRIMARY KEY,
    "olt_id" BIGINT,
    "olt_name" TEXT,
    "event_type" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'info',
    "resource_key" TEXT,
    "description" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN logs."olt_system_events"."occurred_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_olt_sys_events_olt" ON logs."olt_system_events" (tenant_id, "olt_id", "occurred_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_olt_sys_events_time" ON logs."olt_system_events" (tenant_id, "occurred_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_olt_system_events_tenant" ON logs."olt_system_events" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."olt_traffic_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "olt_id" BIGINT NOT NULL,
    "up_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "down_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cpu_percent" DOUBLE PRECISION,
    "ram_percent" DOUBLE PRECISION,
    "recorded_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN logs."olt_traffic_history"."recorded_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_olt_hist_time" ON logs."olt_traffic_history" (tenant_id, "olt_id", "recorded_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_olt_traffic_history_tenant" ON logs."olt_traffic_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."security_events" (
    "id" BIGSERIAL PRIMARY KEY,
    "timestamp" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    "activity_log_id" BIGINT,
    "event_type" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'WARNING',
    "risk_score" BIGINT NOT NULL DEFAULT 50,
    "actor_type" TEXT NOT NULL DEFAULT 'human',
    "actor_role" TEXT NOT NULL DEFAULT 'Anonymous',
    "actor_id" TEXT,
    "actor_name" TEXT,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "request_id" TEXT,
    "target_resource" TEXT,
    "description" TEXT NOT NULL,
    "details" TEXT,
    "status" TEXT NOT NULL DEFAULT 'BLOCKED',
    "prev_hash" TEXT NOT NULL,
    "entry_hash" TEXT NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_security_events_req" ON logs."security_events" (tenant_id, "request_id");
CREATE INDEX IF NOT EXISTS "idx_security_events_ip" ON logs."security_events" (tenant_id, "ip_address", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_security_events_role_ts" ON logs."security_events" (tenant_id, "actor_role", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_security_events_sev_ts" ON logs."security_events" (tenant_id, "severity", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_security_events_type_ts" ON logs."security_events" (tenant_id, "event_type", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_security_events_ts" ON logs."security_events" (tenant_id, "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_security_events_tenant" ON logs."security_events" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."service_health_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "service_key" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "latency_ms" BIGINT,
    "status_message" TEXT,
    "checked_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_health_history_svc_ts" ON logs."service_health_history" (tenant_id, "service_key", "checked_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_service_health_history_tenant" ON logs."service_health_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."system_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "timestamp" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    "service" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'APPLICATION',
    "event" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'INFO',
    "error_code" TEXT,
    "message" TEXT NOT NULL,
    "request_id" TEXT,
    "duration_ms" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'OK',
    "stack_trace" TEXT,
    "metadata" TEXT,
    "prev_hash" TEXT NOT NULL,
    "entry_hash" TEXT NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_system_logs_req" ON logs."system_logs" (tenant_id, "request_id");
CREATE INDEX IF NOT EXISTS "idx_system_logs_code_ts" ON logs."system_logs" (tenant_id, "error_code", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_system_logs_sev_ts" ON logs."system_logs" (tenant_id, "severity", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_system_logs_cat_sev" ON logs."system_logs" (tenant_id, "category", "severity", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_system_logs_service_ts" ON logs."system_logs" (tenant_id, "service", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_system_logs_ts" ON logs."system_logs" (tenant_id, "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "idx_system_logs_tenant" ON logs."system_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS logs."user_notifications" (
    "id" BIGSERIAL PRIMARY KEY,
    "user_id" BIGINT NOT NULL,
    "user_role" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT DEFAULT 'unread',
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_user_notif_target" ON logs."user_notifications" (tenant_id, "user_role", "user_id", "status");
CREATE INDEX IF NOT EXISTS "idx_user_notifications_tenant" ON logs."user_notifications" (tenant_id, id);
