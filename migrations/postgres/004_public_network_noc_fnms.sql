-- Schema public: jaringan, MikroTik, OLT, NOC, FNMS/ODP, ACS, monitoring
-- DIHASILKAN OTOMATIS oleh scripts/pg/generate-schema-from-sqlite.js dari skema SQLite produksi.
-- Sudah direview; jangan di-generate ulang setelah dipakai produksi (buat migrasi baru).

CREATE TABLE IF NOT EXISTS public."access_points" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "ip_address" TEXT NOT NULL,
    "web_port" BIGINT DEFAULT 80,
    "username" TEXT,
    "password" TEXT,
    "brand" TEXT,
    "model" TEXT,
    "description" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "snmp_community" TEXT DEFAULT 'public',
    "snmp_port" BIGINT DEFAULT 161,
    "snmp_version" TEXT DEFAULT 'auto',
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_access_points_tenant" ON public."access_points" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."acs_audit_log" (
    "id" BIGSERIAL PRIMARY KEY,
    "action" TEXT NOT NULL,
    "device_id" TEXT,
    "customer_id" BIGINT,
    "detail" TEXT,
    "actor" TEXT,
    "actor_role" TEXT,
    "ip" TEXT,
    "result" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_acs_audit_dev" ON public."acs_audit_log" (tenant_id, "device_id", "id");
CREATE INDEX IF NOT EXISTS "idx_acs_audit_log_tenant" ON public."acs_audit_log" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."acsl_alert" (
    "sn" TEXT,
    "down" BIGINT NOT NULL,
    "since" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "sn")
);

CREATE TABLE IF NOT EXISTS public."acsl_audit" (
    "key" TEXT,
    "customer_id" BIGINT,
    "sn" TEXT,
    "status" TEXT NOT NULL,
    "billing_sn" TEXT,
    "candidates" TEXT,
    "reason" TEXT,
    "changed_at" TIMESTAMPTZ NOT NULL,
    "checked_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "key")
);
COMMENT ON COLUMN public."acsl_audit"."changed_at" IS 'fmt:iso';
COMMENT ON COLUMN public."acsl_audit"."checked_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_acsl_audit_customer" ON public."acsl_audit" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_acsl_audit_status" ON public."acsl_audit" (tenant_id, "status");

CREATE TABLE IF NOT EXISTS public."acsl_audit_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT,
    "sn_before" TEXT,
    "sn_after" TEXT,
    "status_before" TEXT,
    "status_after" TEXT,
    "source" TEXT NOT NULL,
    "actor" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN public."acsl_audit_history"."created_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_acsl_audit_history_customer" ON public."acsl_audit_history" (tenant_id, "customer_id", "id");
CREATE INDEX IF NOT EXISTS "idx_acsl_audit_history_tenant" ON public."acsl_audit_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."acsl_audit_run" (
    "id" BIGSERIAL PRIMARY KEY,
    "at" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "changed" BIGINT,
    "message" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_acsl_audit_run_tenant" ON public."acsl_audit_run" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."acsl_device" (
    "sn" TEXT,
    "manufacturer" TEXT,
    "product_class" TEXT,
    "vendor" TEXT,
    "model" TEXT,
    "hardware" TEXT,
    "software" TEXT,
    "online" BIGINT NOT NULL DEFAULT 0,
    "seen" BIGINT NOT NULL DEFAULT 0,
    "last_inform" TEXT,
    "ip" TEXT,
    "wan_ip" TEXT,
    "pppoe" TEXT,
    "ssid" TEXT,
    "clients" BIGINT,
    "rx" DOUBLE PRECISION,
    "temp" DOUBLE PRECISION,
    "problems" TEXT,
    "missing" BIGINT NOT NULL DEFAULT 0,
    "synced_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "sn")
);
COMMENT ON COLUMN public."acsl_device"."synced_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_acsl_device_pppoe" ON public."acsl_device" (tenant_id, "pppoe");

CREATE TABLE IF NOT EXISTS public."acsl_interval" (
    "sn" TEXT,
    "seconds" BIGINT NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "sn")
);

CREATE TABLE IF NOT EXISTS public."acsl_link" (
    "sn" TEXT,
    "customer_id" BIGINT NOT NULL,
    "source" TEXT NOT NULL,
    "linked_by" TEXT,
    "linked_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "sn")
);
CREATE INDEX IF NOT EXISTS "idx_acsl_link_customer" ON public."acsl_link" (tenant_id, "customer_id");

CREATE TABLE IF NOT EXISTS public."acsl_link_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "sn" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "from_customer" BIGINT,
    "to_customer" BIGINT,
    "source" TEXT,
    "actor" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_acsl_history_sn" ON public."acsl_link_history" (tenant_id, "sn", "id");
CREATE INDEX IF NOT EXISTS "idx_acsl_link_history_tenant" ON public."acsl_link_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."acsl_move" (
    "sn" TEXT,
    "old_url" TEXT NOT NULL,
    "new_url" TEXT NOT NULL,
    "sent_at" TIMESTAMPTZ NOT NULL,
    "first_inform" TEXT,
    "state" TEXT NOT NULL,
    "actor" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "sn")
);
COMMENT ON COLUMN public."acsl_move"."sent_at" IS 'fmt:iso';

CREATE TABLE IF NOT EXISTS public."acsl_net" (
    "sn" TEXT,
    "mac" TEXT,
    "oui" TEXT,
    "lan_ip" TEXT,
    "gateway" TEXT,
    "dns" TEXT,
    "tx" DOUBLE PRECISION,
    "uptime" TEXT,
    "cpu" TEXT,
    "mem_total" TEXT,
    "mem_free" TEXT,
    "wan_status" TEXT,
    "hosts" TEXT,
    "updated_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "sn")
);
COMMENT ON COLUMN public."acsl_net"."updated_at" IS 'fmt:iso';

CREATE TABLE IF NOT EXISTS public."acsl_pending" (
    "sn" TEXT,
    "band" TEXT NOT NULL,
    "ssid" TEXT NOT NULL,
    "old" TEXT NOT NULL,
    "sent_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "sn")
);

CREATE TABLE IF NOT EXISTS public."acsl_sync_log" (
    "id" BIGSERIAL PRIMARY KEY,
    "started_at" TIMESTAMPTZ NOT NULL,
    "finished_at" TIMESTAMPTZ NOT NULL,
    "ok" BIGINT NOT NULL,
    "devices" BIGINT,
    "changed" BIGINT,
    "message" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN public."acsl_sync_log"."started_at" IS 'fmt:iso';
COMMENT ON COLUMN public."acsl_sync_log"."finished_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_acsl_sync_log_tenant" ON public."acsl_sync_log" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."acsl_url" (
    "sn" TEXT,
    "url" TEXT NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "sn")
);

CREATE TABLE IF NOT EXISTS public."acsl_wifi" (
    "sn" TEXT NOT NULL,
    "band" TEXT NOT NULL,
    "ssid" TEXT,
    "enabled" BIGINT,
    "channel" BIGINT,
    "security" TEXT,
    "clients" BIGINT,
    "password_enc" TEXT,
    "password_customer" BIGINT,
    "password_at" TIMESTAMPTZ,
    "updated_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "sn", "band")
);
COMMENT ON COLUMN public."acsl_wifi"."updated_at" IS 'fmt:iso';

CREATE TABLE IF NOT EXISTS public."ap_snmp_peaks" (
    "ap_id" BIGINT,
    "max_rx_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "max_rx_at" TIMESTAMPTZ,
    "max_tx_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "max_tx_at" TIMESTAMPTZ,
    "worst_signal_dbm" DOUBLE PRECISION,
    "worst_signal_at" TIMESTAMPTZ,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "ap_id")
);
COMMENT ON COLUMN public."ap_snmp_peaks"."max_rx_at" IS 'fmt:iso';
COMMENT ON COLUMN public."ap_snmp_peaks"."max_tx_at" IS 'fmt:iso';
COMMENT ON COLUMN public."ap_snmp_peaks"."worst_signal_at" IS 'fmt:iso';
COMMENT ON COLUMN public."ap_snmp_peaks"."updated_at" IS 'fmt:iso';

CREATE TABLE IF NOT EXISTS public."cable_maintenance_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "cable_route_id" BIGINT,
    "network_segment_id" BIGINT,
    "maintenance_type" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "performed_by" BIGINT,
    "maintenance_date" DATE NOT NULL,
    "duration_hours" NUMERIC,
    "cost" NUMERIC,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (maintenance_type IN ('repair', 'replacement', 'inspection', 'upgrade'))
);
CREATE INDEX IF NOT EXISTS "idx_maintenance_logs_date" ON public."cable_maintenance_logs" (tenant_id, "maintenance_date");
CREATE INDEX IF NOT EXISTS "idx_maintenance_logs_segment" ON public."cable_maintenance_logs" (tenant_id, "network_segment_id");
CREATE INDEX IF NOT EXISTS "idx_maintenance_logs_route" ON public."cable_maintenance_logs" (tenant_id, "cable_route_id");
CREATE INDEX IF NOT EXISTS "idx_cable_maintenance_logs_tenant" ON public."cable_maintenance_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."cable_routes" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT NOT NULL,
    "odp_id" BIGINT NOT NULL,
    "cable_length" NUMERIC,
    "cable_type" TEXT DEFAULT 'Fiber Optic',
    "installation_date" DATE,
    "status" TEXT DEFAULT 'connected',
    "port_number" BIGINT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "odp_attenuation" NUMERIC,
    "house_attenuation" NUMERIC,
    "connector_type" TEXT,
    "ont_sn" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (status IN ('connected', 'disconnected', 'maintenance', 'damaged'))
);
CREATE INDEX IF NOT EXISTS "idx_cable_routes_customer" ON public."cable_routes" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_cable_routes_odp" ON public."cable_routes" (tenant_id, "odp_id");
CREATE INDEX IF NOT EXISTS "idx_cable_routes_status" ON public."cable_routes" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_cable_routes_tenant" ON public."cable_routes" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."coverage_areas" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "description" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "longitude" NUMERIC,
    "latitude" NUMERIC,
    "radius_meters" BIGINT DEFAULT 100,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_coverage_areas_tenant" ON public."coverage_areas" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."customer_connections" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT NOT NULL,
    "label" TEXT,
    "pppoe_username" TEXT NOT NULL,
    "pppoe_profile" TEXT NOT NULL,
    "router_id" BIGINT,
    "last_action" TEXT,
    "last_ok" BIGINT,
    "last_error" TEXT,
    "last_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "pppoe_username")
);
COMMENT ON COLUMN public."customer_connections"."created_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_customer_connections_tenant" ON public."customer_connections" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."customer_usage" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT NOT NULL,
    "year" BIGINT NOT NULL,
    "month" BIGINT NOT NULL,
    "download_mb" DOUBLE PRECISION DEFAULT 0,
    "upload_mb" DOUBLE PRECISION DEFAULT 0,
    "last_session_bytes_down" BIGINT DEFAULT 0,
    "last_session_bytes_up" BIGINT DEFAULT 0,
    "last_updated" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "customer_id", "year", "month")
);
CREATE INDEX IF NOT EXISTS "idx_usage_lookup" ON public."customer_usage" (tenant_id, "customer_id", "year", "month");
CREATE INDEX IF NOT EXISTS "idx_customer_usage_tenant" ON public."customer_usage" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."device_metrics_history" (
    "id" BIGSERIAL PRIMARY KEY,
    "onu_device_id" BIGINT,
    "rx_power" TEXT,
    "uptime" TEXT,
    "connected_devices" BIGINT,
    "timestamp" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_device_metrics_timestamp" ON public."device_metrics_history" (tenant_id, "timestamp");
CREATE INDEX IF NOT EXISTS "idx_device_metrics_onu_id" ON public."device_metrics_history" (tenant_id, "onu_device_id");
CREATE INDEX IF NOT EXISTS "idx_device_metrics_history_tenant" ON public."device_metrics_history" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."downtime_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT,
    "username" TEXT,
    "disconnect_time" TIMESTAMPTZ DEFAULT now(),
    "reconnect_time" TIMESTAMPTZ,
    "duration_minutes" BIGINT,
    "reason" TEXT,
    "source" TEXT,
    "duration_seconds" BIGINT,
    "router_reason" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_downtime_user_time" ON public."downtime_logs" (tenant_id, "username", "disconnect_time");
CREATE INDEX IF NOT EXISTS "idx_downtime_logs_tenant" ON public."downtime_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fo_cable_segments" (
    "id" BIGSERIAL PRIMARY KEY,
    "cable_id" BIGINT NOT NULL,
    "segment_order" BIGINT NOT NULL DEFAULT 1,
    "segment_name" TEXT,
    "from_node_type" TEXT NOT NULL DEFAULT 'POINT',
    "from_node_id" BIGINT,
    "from_label" TEXT,
    "to_node_type" TEXT NOT NULL DEFAULT 'POINT',
    "to_node_id" BIGINT,
    "to_label" TEXT,
    "pole_ids_json" TEXT DEFAULT '[]',
    "coordinates_geojson" TEXT,
    "length_m" DOUBLE PRECISION DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'active',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (status IN ('active', 'standby', 'maintenance', 'damaged', 'disconnected', 'retired'))
);
CREATE INDEX IF NOT EXISTS "idx_fo_segments_cable_order" ON public."fo_cable_segments" (tenant_id, "cable_id", "segment_order");
CREATE INDEX IF NOT EXISTS "idx_fo_cable_segments_tenant" ON public."fo_cable_segments" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fo_cables" (
    "id" BIGSERIAL PRIMARY KEY,
    "cable_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Backbone',
    "cable_type" TEXT DEFAULT 'Figure 8',
    "fiber_count" BIGINT NOT NULL DEFAULT 12,
    "manufacturer" TEXT,
    "installation_method" TEXT DEFAULT 'Aerial',
    "start_node_type" TEXT,
    "start_node_id" BIGINT,
    "start_label" TEXT,
    "end_node_type" TEXT,
    "end_node_id" BIGINT,
    "end_label" TEXT,
    "total_length_m" DOUBLE PRECISION DEFAULT 0,
    "installation_date" DATE,
    "ownership" TEXT DEFAULT 'Milik Sendiri',
    "status" TEXT NOT NULL DEFAULT 'active',
    "legacy_connection_id" BIGINT,
    "documentation_url" TEXT,
    "notes" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "cable_code"),
    CHECK (category IN ('Backbone', 'Feeder', 'Distribution', 'Dropcore')),
    CHECK (status IN ('active', 'standby', 'maintenance', 'damaged', 'disconnected', 'retired'))
);
CREATE INDEX IF NOT EXISTS "idx_fo_cables_status" ON public."fo_cables" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_fo_cables_category" ON public."fo_cables" (tenant_id, "category");
CREATE INDEX IF NOT EXISTS "idx_fo_cables_tenant" ON public."fo_cables" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fo_closures" (
    "id" BIGSERIAL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "closure_type" TEXT DEFAULT 'Inline',
    "capacity_trays" BIGINT DEFAULT 4,
    "pole_id" BIGINT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "address" TEXT,
    "status" TEXT DEFAULT 'active',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "code"),
    CHECK (closure_type IN ('Inline', 'Dome', 'Box')),
    CHECK (status IN ('active', 'maintenance', 'damaged', 'inactive'))
);
CREATE INDEX IF NOT EXISTS "idx_fo_closures_status" ON public."fo_closures" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_fo_closures_tenant" ON public."fo_closures" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fo_cores" (
    "id" BIGSERIAL PRIMARY KEY,
    "cable_id" BIGINT NOT NULL,
    "core_number" BIGINT NOT NULL,
    "tube_number" BIGINT NOT NULL DEFAULT 1,
    "tube_color" TEXT NOT NULL,
    "core_color" TEXT NOT NULL,
    "core_hex" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Available',
    "assignment_type" TEXT,
    "assignment_id" BIGINT,
    "assignment_label" TEXT,
    "source_label" TEXT,
    "dest_label" TEXT,
    "connection_ref" TEXT,
    "notes" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "cable_id", "core_number"),
    CHECK (status IN ('Available', 'In Use', 'Reserved', 'Spare', 'Damaged', 'Dark Fiber'))
);
CREATE INDEX IF NOT EXISTS "idx_fo_cores_status" ON public."fo_cores" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_fo_cores_cable" ON public."fo_cores" (tenant_id, "cable_id", "core_number");
CREATE INDEX IF NOT EXISTS "idx_fo_cores_tenant" ON public."fo_cores" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fo_customer_links" (
    "id" BIGSERIAL PRIMARY KEY,
    "customer_id" BIGINT NOT NULL,
    "pop_metro_id" BIGINT,
    "olt_id" BIGINT,
    "pon_port" TEXT,
    "odc_id" BIGINT,
    "odp_id" BIGINT,
    "splitter_id" BIGINT,
    "splitter_port_id" BIGINT,
    "dropcore_cable_id" BIGINT,
    "dropcore_core_id" BIGINT,
    "onu_sn" TEXT,
    "installation_date" DATE,
    "notes" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "customer_id")
);
CREATE INDEX IF NOT EXISTS "idx_fo_cust_links_splitter" ON public."fo_customer_links" (tenant_id, "splitter_id");
CREATE INDEX IF NOT EXISTS "idx_fo_cust_links_odp" ON public."fo_customer_links" (tenant_id, "odp_id");
CREATE INDEX IF NOT EXISTS "idx_fo_customer_links_tenant" ON public."fo_customer_links" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fo_outage_impacts" (
    "id" BIGSERIAL PRIMARY KEY,
    "outage_id" BIGINT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" BIGINT,
    "entity_label" TEXT,
    "onu_status" TEXT,
    "down_reason" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_fo_outage_impacts_outage" ON public."fo_outage_impacts" (tenant_id, "outage_id");
CREATE INDEX IF NOT EXISTS "idx_fo_outage_impacts_tenant" ON public."fo_outage_impacts" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fo_outages" (
    "id" BIGSERIAL PRIMARY KEY,
    "outage_code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "outage_type" TEXT NOT NULL DEFAULT 'Fiber Cut',
    "severity" TEXT NOT NULL DEFAULT 'high',
    "status" TEXT NOT NULL DEFAULT 'open',
    "cable_id" BIGINT,
    "segment_id" BIGINT,
    "affected_core_ids_json" TEXT DEFAULT '[]',
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "location_notes" TEXT,
    "affected_customers_count" BIGINT NOT NULL DEFAULT 0,
    "affected_devices_count" BIGINT NOT NULL DEFAULT 0,
    "noc_incident_id" BIGINT,
    "photo_path" TEXT,
    "repair_notes" TEXT,
    "reported_by" TEXT,
    "reported_at" TIMESTAMPTZ DEFAULT now(),
    "resolved_by" TEXT,
    "resolved_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "outage_code"),
    CHECK (severity IN ('critical', 'high', 'medium', 'low')),
    CHECK (status IN ('open', 'investigating', 'repairing', 'resolved'))
);
CREATE INDEX IF NOT EXISTS "idx_fo_outages_status" ON public."fo_outages" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_fo_outages_tenant" ON public."fo_outages" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fo_splices" (
    "id" BIGSERIAL PRIMARY KEY,
    "splice_code" TEXT NOT NULL,
    "closure_id" BIGINT,
    "splice_type" TEXT NOT NULL,
    "in_cable_id" BIGINT NOT NULL,
    "in_core_id" BIGINT NOT NULL,
    "out_cable_id" BIGINT,
    "out_core_id" BIGINT,
    "termination_target_type" TEXT,
    "termination_target_id" BIGINT,
    "termination_target_label" TEXT,
    "termination_port" TEXT,
    "splice_loss_db" DOUBLE PRECISION,
    "technician_id" BIGINT,
    "technician_name" TEXT,
    "photo_path" TEXT,
    "notes" TEXT,
    "spliced_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "splice_code"),
    CHECK (splice_type IN ('STRAIGHT', 'BRANCH', 'TERMINATION'))
);
CREATE INDEX IF NOT EXISTS "idx_fo_splices_out_core" ON public."fo_splices" (tenant_id, "out_core_id");
CREATE INDEX IF NOT EXISTS "idx_fo_splices_in_core" ON public."fo_splices" (tenant_id, "in_core_id");
CREATE INDEX IF NOT EXISTS "idx_fo_splices_closure" ON public."fo_splices" (tenant_id, "closure_id");
CREATE INDEX IF NOT EXISTS "idx_fo_splices_tenant" ON public."fo_splices" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fo_splitter_ports" (
    "id" BIGSERIAL PRIMARY KEY,
    "splitter_id" BIGINT NOT NULL,
    "port_number" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Available',
    "customer_id" BIGINT,
    "dropcore_cable_id" BIGINT,
    "onu_sn" TEXT,
    "notes" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "splitter_id", "port_number"),
    CHECK (status IN ('Available', 'In Use', 'Reserved', 'Damaged'))
);
CREATE INDEX IF NOT EXISTS "idx_fo_splitter_ports_cust" ON public."fo_splitter_ports" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_fo_splitter_ports_tenant" ON public."fo_splitter_ports" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."fo_splitters" (
    "id" BIGSERIAL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parent_type" TEXT NOT NULL DEFAULT 'ODP',
    "parent_id" BIGINT,
    "ratio" TEXT NOT NULL DEFAULT '1:8',
    "total_ports" BIGINT NOT NULL DEFAULT 8,
    "used_ports" BIGINT NOT NULL DEFAULT 0,
    "input_cable_id" BIGINT,
    "input_core_id" BIGINT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'active',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "code"),
    CHECK (parent_type IN ('ODC', 'ODP', 'CLOSURE')),
    CHECK (ratio IN ('1:2', '1:4', '1:8', '1:16', '1:32', '1:64')),
    CHECK (status IN ('active', 'maintenance', 'damaged', 'inactive'))
);
CREATE INDEX IF NOT EXISTS "idx_fo_splitters_parent" ON public."fo_splitters" (tenant_id, "parent_type", "parent_id");
CREATE INDEX IF NOT EXISTS "idx_fo_splitters_tenant" ON public."fo_splitters" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."hotspot_users_cache" (
    "name" TEXT,
    "password" TEXT,
    "profile" TEXT,
    "comment" TEXT,
    "active" SMALLINT DEFAULT 0,
    "uptime" TEXT,
    "bytes_in" TEXT,
    "bytes_out" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "name")
);

CREATE TABLE IF NOT EXISTS public."isolir_page_views" (
    "customer_id" BIGINT,
    "total" BIGINT NOT NULL,
    "first_at" TIMESTAMPTZ NOT NULL,
    "last_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "customer_id")
);
COMMENT ON COLUMN public."isolir_page_views"."first_at" IS 'fmt:iso';
COMMENT ON COLUMN public."isolir_page_views"."last_at" IS 'fmt:iso';

CREATE TABLE IF NOT EXISTS public."isolir_stage" (
    "customer_id" BIGINT,
    "since" TEXT NOT NULL,
    "blocked_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "customer_id")
);

CREATE TABLE IF NOT EXISTS public."metro_sources" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "provider" TEXT,
    "capacity" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_metro_sources_tenant" ON public."metro_sources" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."mikrotik_interface_peaks" (
    "router_id" BIGINT NOT NULL,
    "interface_name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'ethernet',
    "max_rx_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "max_rx_at" TIMESTAMPTZ,
    "max_tx_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "max_tx_at" TIMESTAMPTZ,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "router_id", "interface_name")
);
COMMENT ON COLUMN public."mikrotik_interface_peaks"."max_rx_at" IS 'fmt:iso';
COMMENT ON COLUMN public."mikrotik_interface_peaks"."max_tx_at" IS 'fmt:iso';
COMMENT ON COLUMN public."mikrotik_interface_peaks"."updated_at" IS 'fmt:iso';

CREATE TABLE IF NOT EXISTS public."mikrotik_provisioning_jobs" (
    "id" BIGSERIAL PRIMARY KEY,
    "job_type" TEXT NOT NULL DEFAULT 'create_pppoe',
    "customer_id" BIGINT,
    "router_id" BIGINT,
    "pppoe_username" TEXT NOT NULL,
    "payload_json" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" BIGINT NOT NULL DEFAULT 0,
    "max_attempts" BIGINT NOT NULL DEFAULT 12,
    "last_error" TEXT,
    "triggered_by" TEXT,
    "next_retry_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "updated_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "completed_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_mt_prov_jobs_customer" ON public."mikrotik_provisioning_jobs" (tenant_id, "customer_id", "pppoe_username");
CREATE INDEX IF NOT EXISTS "idx_mt_prov_jobs_due" ON public."mikrotik_provisioning_jobs" (tenant_id, "status", "next_retry_at");
CREATE INDEX IF NOT EXISTS "idx_mikrotik_provisioning_jobs_tenant" ON public."mikrotik_provisioning_jobs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."mikrotik_users_cache" (
    "name" TEXT,
    "password" TEXT,
    "profile" TEXT,
    "comment" TEXT,
    "active" SMALLINT DEFAULT 0,
    "uptime" TEXT,
    "last_logged_out" TEXT,
    "remote_address" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "name")
);

CREATE TABLE IF NOT EXISTS public."monitoring_alert_rules" (
    "rule_key" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'WARNING',
    "enabled" BIGINT NOT NULL DEFAULT 1,
    "threshold_count" BIGINT NOT NULL DEFAULT 5,
    "window_minutes" BIGINT NOT NULL DEFAULT 15,
    "cooldown_minutes" BIGINT NOT NULL DEFAULT 30,
    "updated_by" TEXT,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "rule_key")
);

CREATE TABLE IF NOT EXISTS public."monitoring_alerts" (
    "id" BIGSERIAL PRIMARY KEY,
    "rule_key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "cause_summary" TEXT NOT NULL,
    "event_count" BIGINT NOT NULL DEFAULT 1,
    "window_minutes" BIGINT NOT NULL DEFAULT 15,
    "related_actor" TEXT,
    "related_ip" TEXT,
    "related_service" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "triggered_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    "acknowledged_by" TEXT,
    "acknowledged_at" TIMESTAMPTZ,
    "resolved_by" TEXT,
    "resolved_at" TIMESTAMPTZ,
    "metadata" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_monitoring_alerts_rule" ON public."monitoring_alerts" (tenant_id, "rule_key", "status", "last_seen_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_monitoring_alerts_status" ON public."monitoring_alerts" (tenant_id, "status", "triggered_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_monitoring_alerts_tenant" ON public."monitoring_alerts" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."monitoring_archives" (
    "id" BIGSERIAL PRIMARY KEY,
    "table_name" TEXT NOT NULL,
    "archived_count" BIGINT NOT NULL,
    "first_id" BIGINT,
    "last_id" BIGINT,
    "first_prev_hash" TEXT,
    "last_entry_hash" TEXT,
    "cutoff_timestamp" TIMESTAMPTZ NOT NULL,
    "archive_file" TEXT NOT NULL,
    "archive_sha256" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_monitoring_archives_tenant" ON public."monitoring_archives" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."monitoring_runtime_flags" (
    "flag_key" TEXT,
    "flag_value" TEXT NOT NULL DEFAULT '0',
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "flag_key")
);

CREATE TABLE IF NOT EXISTS public."monitors" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "interval_minutes" BIGINT DEFAULT 5,
    "is_public" SMALLINT DEFAULT 0,
    "current_status" TEXT DEFAULT 'PAUSED',
    "last_checked" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (type IN ('PING', 'HTTP')),
    CHECK (current_status IN ('UP', 'DOWN', 'PAUSED'))
);
CREATE INDEX IF NOT EXISTS "idx_monitors_tenant" ON public."monitors" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."network_segments" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "start_odp_id" BIGINT NOT NULL,
    "end_odp_id" BIGINT,
    "segment_type" TEXT DEFAULT 'Backbone',
    "cable_length" NUMERIC,
    "status" TEXT DEFAULT 'active',
    "installation_date" DATE,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "core_count" BIGINT,
    "core_color" TEXT,
    "tube_color" TEXT,
    "coordinates" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (segment_type IN ('Backbone', 'Distribution', 'Access')),
    CHECK (status IN ('active', 'maintenance', 'damaged', 'inactive'))
);
CREATE INDEX IF NOT EXISTS "idx_network_segments_status" ON public."network_segments" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_network_segments_end" ON public."network_segments" (tenant_id, "end_odp_id");
CREATE INDEX IF NOT EXISTS "idx_network_segments_start" ON public."network_segments" (tenant_id, "start_odp_id");
CREATE INDEX IF NOT EXISTS "idx_network_segments_tenant" ON public."network_segments" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_account_permissions" (
    "noc_account_id" BIGINT NOT NULL,
    "permission_code" TEXT NOT NULL,
    "allowed" BIGINT NOT NULL DEFAULT 1,
    "updated_by" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "noc_account_id", "permission_code")
);

CREATE TABLE IF NOT EXISTS public."noc_accounts" (
    "id" BIGSERIAL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT DEFAULT '',
    "phone_number" TEXT DEFAULT '',
    "phone_country_code" TEXT DEFAULT 'ID',
    "role" TEXT NOT NULL DEFAULT 'noc',
    "permission_group" TEXT NOT NULL DEFAULT 'noc_operator',
    "is_active" BIGINT NOT NULL DEFAULT 1,
    "is_two_factor_enabled" BIGINT NOT NULL DEFAULT 0,
    "two_factor_secret" TEXT,
    "wa_otp_code" TEXT,
    "wa_otp_expires" TIMESTAMPTZ,
    "last_login_at" TIMESTAMPTZ,
    "last_active_at" TIMESTAMPTZ,
    "last_ip" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "two_factor_recovery_hashes" TEXT,
    "two_factor_updated_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "username"),
    CHECK (role = 'noc')
);
CREATE INDEX IF NOT EXISTS "idx_noc_accounts_active" ON public."noc_accounts" (tenant_id, "is_active", "last_active_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_noc_accounts_tenant" ON public."noc_accounts" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_admin_permissions" (
    "admin_id" BIGINT NOT NULL,
    "permission_code" TEXT NOT NULL,
    "allowed" BIGINT NOT NULL DEFAULT 1,
    "updated_by" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "admin_id", "permission_code")
);

CREATE TABLE IF NOT EXISTS public."noc_alert_rules" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "operator" TEXT NOT NULL DEFAULT 'gte',
    "threshold" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "time_window_sec" BIGINT NOT NULL DEFAULT 300,
    "cooldown_sec" BIGINT NOT NULL DEFAULT 900,
    "priority" TEXT NOT NULL DEFAULT 'high',
    "notify_whatsapp" BIGINT NOT NULL DEFAULT 0,
    "wa_recipients_json" TEXT DEFAULT '[]',
    "message_template" TEXT,
    "is_active" BIGINT NOT NULL DEFAULT 1,
    "updated_by" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_noc_alert_rules_tenant" ON public."noc_alert_rules" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_alerts" (
    "id" BIGSERIAL PRIMARY KEY,
    "dedup_key" TEXT NOT NULL,
    "rule_id" BIGINT,
    "category" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'medium',
    "device_id" BIGINT,
    "target_id" BIGINT,
    "area_id" BIGINT,
    "title" TEXT NOT NULL,
    "trigger_condition" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "incident_id" BIGINT,
    "wa_notified_at" TIMESTAMPTZ,
    "triggered_at" TIMESTAMPTZ DEFAULT now(),
    "acknowledged_by" TEXT,
    "acknowledged_at" TIMESTAMPTZ,
    "resolved_by" TEXT,
    "resolved_at" TIMESTAMPTZ,
    "history_json" TEXT DEFAULT '[]',
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_noc_alerts_dedup" ON public."noc_alerts" (tenant_id, "dedup_key", "status");
CREATE INDEX IF NOT EXISTS "idx_noc_alerts_status" ON public."noc_alerts" (tenant_id, "status", "priority", "triggered_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_noc_alerts_tenant" ON public."noc_alerts" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_audit_logs" (
    "id" BIGSERIAL PRIMARY KEY,
    "actor_username" TEXT NOT NULL,
    "actor_role" TEXT NOT NULL,
    "device_id" BIGINT,
    "device_label" TEXT,
    "action_type" TEXT NOT NULL,
    "safe_params_json" TEXT DEFAULT '{}',
    "reason" TEXT,
    "result_status" TEXT NOT NULL,
    "result_message" TEXT,
    "source_ip" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_noc_audit_time" ON public."noc_audit_logs" (tenant_id, "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_noc_audit_logs_tenant" ON public."noc_audit_logs" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_device_commands" (
    "id" BIGSERIAL PRIMARY KEY,
    "device_id" BIGINT,
    "device_type" TEXT NOT NULL,
    "target_ref" TEXT,
    "command_key" TEXT NOT NULL,
    "params_json" TEXT DEFAULT '{}',
    "risk_level" TEXT NOT NULL DEFAULT 'low',
    "requires_approval" BIGINT NOT NULL DEFAULT 0,
    "approval_status" TEXT NOT NULL DEFAULT 'not_required',
    "approved_by" TEXT,
    "approved_at" TIMESTAMPTZ,
    "approval_note" TEXT,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "requested_by" TEXT NOT NULL,
    "requested_role" TEXT NOT NULL,
    "result_summary" TEXT,
    "result_json" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "executed_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_noc_cmd_status" ON public."noc_device_commands" (tenant_id, "status", "approval_status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_noc_device_commands_tenant" ON public."noc_device_commands" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_device_credentials" (
    "id" BIGSERIAL PRIMARY KEY,
    "device_id" BIGINT NOT NULL,
    "username_enc" TEXT,
    "password_enc" TEXT,
    "community_enc" TEXT,
    "token_enc" TEXT,
    "key_version" BIGINT NOT NULL DEFAULT 1,
    "updated_by" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "device_id")
);
CREATE INDEX IF NOT EXISTS "idx_noc_device_credentials_tenant" ON public."noc_device_credentials" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_device_status" (
    "device_id" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'not_configured',
    "identity" TEXT,
    "version" TEXT,
    "uptime" TEXT,
    "cpu_load" DOUBLE PRECISION,
    "memory_usage" DOUBLE PRECISION,
    "storage_usage" DOUBLE PRECISION,
    "temperature" DOUBLE PRECISION,
    "latency_ms" DOUBLE PRECISION,
    "packet_loss" DOUBLE PRECISION,
    "rx_bps" DOUBLE PRECISION,
    "tx_bps" DOUBLE PRECISION,
    "active_pppoe" BIGINT,
    "interfaces_down" BIGINT,
    "onu_total" BIGINT,
    "onu_online" BIGINT,
    "onu_offline" BIGINT,
    "details_json" TEXT DEFAULT '{}',
    "last_checked_at" TIMESTAMPTZ,
    "last_online_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "device_id")
);
COMMENT ON COLUMN public."noc_device_status"."last_checked_at" IS 'fmt:iso';
COMMENT ON COLUMN public."noc_device_status"."last_online_at" IS 'fmt:iso';

CREATE TABLE IF NOT EXISTS public."noc_devices" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "device_type" TEXT NOT NULL,
    "host" TEXT,
    "port" BIGINT,
    "protocol" TEXT DEFAULT 'api',
    "external_ref_table" TEXT,
    "external_ref_id" BIGINT,
    "area_id" BIGINT,
    "location" TEXT,
    "vendor" TEXT,
    "model" TEXT,
    "is_active" BIGINT NOT NULL DEFAULT 1,
    "polling_interval_sec" BIGINT NOT NULL DEFAULT 60,
    "metadata_json" TEXT DEFAULT '{}',
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_noc_devices_ref" ON public."noc_devices" (tenant_id, "external_ref_table", "external_ref_id");
CREATE INDEX IF NOT EXISTS "idx_noc_devices_type" ON public."noc_devices" (tenant_id, "device_type", "is_active");
CREATE INDEX IF NOT EXISTS "idx_noc_devices_tenant" ON public."noc_devices" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_incident_comments" (
    "id" BIGSERIAL PRIMARY KEY,
    "incident_id" BIGINT NOT NULL,
    "author_username" TEXT NOT NULL,
    "author_role" TEXT NOT NULL,
    "action_type" TEXT DEFAULT 'comment',
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_noc_inc_comments" ON public."noc_incident_comments" (tenant_id, "incident_id", "created_at");
CREATE INDEX IF NOT EXISTS "idx_noc_incident_comments_tenant" ON public."noc_incident_comments" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_incident_customers" (
    "incident_id" BIGINT NOT NULL,
    "customer_id" BIGINT NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "incident_id", "customer_id")
);

CREATE TABLE IF NOT EXISTS public."noc_incident_devices" (
    "incident_id" BIGINT NOT NULL,
    "device_id" BIGINT NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "incident_id", "device_id")
);

CREATE TABLE IF NOT EXISTS public."noc_incidents" (
    "id" BIGSERIAL PRIMARY KEY,
    "incident_number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'medium',
    "status" TEXT NOT NULL DEFAULT 'open',
    "area_id" BIGINT,
    "location" TEXT,
    "affected_customers_count" BIGINT NOT NULL DEFAULT 0,
    "is_mass_outage" BIGINT NOT NULL DEFAULT 0,
    "mass_outage_key" TEXT,
    "assigned_to" TEXT,
    "assigned_technician_id" BIGINT,
    "created_by" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ DEFAULT now(),
    "acknowledged_at" TIMESTAMPTZ,
    "resolved_at" TIMESTAMPTZ,
    "closed_at" TIMESTAMPTZ,
    "chronology" TEXT,
    "troubleshooting_steps" TEXT,
    "inspection_result" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "incident_number")
);
CREATE INDEX IF NOT EXISTS "idx_noc_incidents_mass" ON public."noc_incidents" (tenant_id, "mass_outage_key", "status");
CREATE INDEX IF NOT EXISTS "idx_noc_incidents_status" ON public."noc_incidents" (tenant_id, "status", "priority", "occurred_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_noc_incidents_tenant" ON public."noc_incidents" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_interface_metrics" (
    "id" BIGSERIAL PRIMARY KEY,
    "device_id" BIGINT NOT NULL,
    "interface_name" TEXT NOT NULL,
    "interface_type" TEXT,
    "running" BIGINT,
    "disabled" BIGINT,
    "rx_bps" DOUBLE PRECISION DEFAULT 0,
    "tx_bps" DOUBLE PRECISION DEFAULT 0,
    "mac_address" TEXT,
    "comment" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "device_id", "interface_name")
);
CREATE INDEX IF NOT EXISTS "idx_noc_interface_metrics_tenant" ON public."noc_interface_metrics" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_maintenances" (
    "id" BIGSERIAL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "device_id" BIGINT,
    "area_id" BIGINT,
    "target_label" TEXT,
    "scheduled_start" TIMESTAMPTZ NOT NULL,
    "scheduled_end" TIMESTAMPTZ NOT NULL,
    "description" TEXT,
    "assigned_staff" TEXT,
    "service_impact" TEXT,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_noc_maintenances_tenant" ON public."noc_maintenances" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_network_targets" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "provider" TEXT,
    "gateway_ip" TEXT,
    "target_ips_json" TEXT NOT NULL DEFAULT '[]',
    "router_id" BIGINT,
    "interface_name" TEXT,
    "bandwidth_mbps" DOUBLE PRECISION,
    "location" TEXT,
    "status" TEXT NOT NULL DEFAULT 'not_configured',
    "latency_ms" DOUBLE PRECISION,
    "packet_loss" DOUBLE PRECISION,
    "rx_bps" DOUBLE PRECISION,
    "tx_bps" DOUBLE PRECISION,
    "utilization_pct" DOUBLE PRECISION,
    "targets_reachable" BIGINT DEFAULT 0,
    "targets_total" BIGINT DEFAULT 0,
    "last_checked_at" TIMESTAMPTZ,
    "last_downtime_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "is_active" BIGINT NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN public."noc_network_targets"."last_checked_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_noc_network_targets_tenant" ON public."noc_network_targets" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_permissions" (
    "code" TEXT,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    PRIMARY KEY ("code")
);

CREATE TABLE IF NOT EXISTS public."noc_role_permissions" (
    "role" TEXT NOT NULL,
    "permission_code" TEXT NOT NULL,
    "allowed" BIGINT NOT NULL DEFAULT 1,
    "updated_by" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "role", "permission_code")
);

CREATE TABLE IF NOT EXISTS public."noc_shift_handovers" (
    "id" BIGSERIAL PRIMARY KEY,
    "outgoing_staff" TEXT NOT NULL,
    "incoming_staff" TEXT NOT NULL,
    "open_incidents_json" TEXT DEFAULT '[]',
    "ongoing_issues" TEXT,
    "completed_activities" TEXT,
    "pending_tasks" TEXT,
    "handover_notes" TEXT,
    "handover_at" TIMESTAMPTZ DEFAULT now(),
    "created_by" TEXT NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_noc_shift_handovers_tenant" ON public."noc_shift_handovers" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_topology_connections" (
    "id" BIGSERIAL PRIMARY KEY,
    "parent_node_id" BIGINT NOT NULL,
    "child_node_id" BIGINT NOT NULL,
    "link_label" TEXT,
    "link_type" TEXT DEFAULT 'fiber',
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "parent_node_id", "child_node_id")
);
CREATE INDEX IF NOT EXISTS "idx_noc_topology_connections_tenant" ON public."noc_topology_connections" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_topology_nodes" (
    "id" BIGSERIAL PRIMARY KEY,
    "label" TEXT NOT NULL,
    "node_type" TEXT NOT NULL,
    "device_id" BIGINT,
    "external_ref_table" TEXT,
    "external_ref_id" BIGINT,
    "area_id" BIGINT,
    "pos_x" DOUBLE PRECISION DEFAULT 0,
    "pos_y" DOUBLE PRECISION DEFAULT 0,
    "metadata_json" TEXT DEFAULT '{}',
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_noc_topology_nodes_tenant" ON public."noc_topology_nodes" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."noc_worker_state" (
    "id" BIGSERIAL PRIMARY KEY,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "started_at" TIMESTAMPTZ,
    "last_poll_started_at" TIMESTAMPTZ,
    "last_poll_completed_at" TIMESTAMPTZ,
    "last_duration_ms" BIGINT,
    "total_cycles" BIGINT NOT NULL DEFAULT 0,
    "polled_devices" BIGINT NOT NULL DEFAULT 0,
    "polled_targets" BIGINT NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (id = 1)
);
COMMENT ON COLUMN public."noc_worker_state"."started_at" IS 'fmt:iso';
COMMENT ON COLUMN public."noc_worker_state"."last_poll_started_at" IS 'fmt:iso';
COMMENT ON COLUMN public."noc_worker_state"."last_poll_completed_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_noc_worker_state_tenant" ON public."noc_worker_state" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."odp_connections" (
    "id" BIGSERIAL PRIMARY KEY,
    "from_type" TEXT NOT NULL DEFAULT 'ODP',
    "from_odp_id" BIGINT,
    "from_olt_id" BIGINT,
    "to_type" TEXT NOT NULL DEFAULT 'ODP',
    "to_odp_id" BIGINT,
    "to_olt_id" BIGINT,
    "connection_type" TEXT DEFAULT 'fiber',
    "cable_length" NUMERIC,
    "cable_capacity" TEXT DEFAULT '1G',
    "status" TEXT DEFAULT 'active',
    "installation_date" DATE,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "polyline_geojson" TEXT,
    "coordinates" TEXT,
    "tube_core_mapping" TEXT,
    "from_router_id" BIGINT,
    "from_metro_id" BIGINT,
    "to_router_id" BIGINT,
    "to_metro_id" BIGINT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    CHECK (connection_type IN ('fiber', 'copper', 'wireless', 'microwave')),
    CHECK (cable_capacity IN ('100M', '1G', '10G', '100G')),
    CHECK (status IN ('active', 'maintenance', 'inactive', 'damaged'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "idx_odp_conn_olt_olt_unique" ON public."odp_connections" (tenant_id, "from_olt_id", "to_olt_id") WHERE from_type = 'OLT' AND to_type = 'OLT' AND from_olt_id IS NOT NULL AND to_olt_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "idx_odp_conn_odp_olt_unique" ON public."odp_connections" (tenant_id, "from_odp_id", "to_olt_id") WHERE from_type = 'ODP' AND to_type = 'OLT' AND from_odp_id IS NOT NULL AND to_olt_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "idx_odp_conn_olt_odp_unique" ON public."odp_connections" (tenant_id, "from_olt_id", "to_odp_id") WHERE from_type = 'OLT' AND to_type = 'ODP' AND from_olt_id IS NOT NULL AND to_odp_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "idx_odp_conn_odp_unique" ON public."odp_connections" (tenant_id, "from_odp_id", "to_odp_id") WHERE from_type = 'ODP' AND to_type = 'ODP' AND from_odp_id IS NOT NULL AND to_odp_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_odp_connections_tenant" ON public."odp_connections" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."odp_splicing" (
    "id" BIGSERIAL PRIMARY KEY,
    "odp_id" BIGINT NOT NULL,
    "core_number" BIGINT NOT NULL,
    "color" TEXT,
    "status" TEXT DEFAULT 'Spare',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_odp_splicing_tenant" ON public."odp_splicing" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."odps" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "latitude" NUMERIC NOT NULL,
    "longitude" NUMERIC NOT NULL,
    "address" TEXT,
    "capacity" BIGINT DEFAULT 64,
    "used_ports" BIGINT DEFAULT 0,
    "status" TEXT DEFAULT 'active',
    "installation_date" DATE,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "is_pole" BIGINT DEFAULT 0,
    "parent_odp_id" BIGINT,
    "type" TEXT DEFAULT 'ODP',
    "uplink_source" TEXT,
    "core_in" TEXT,
    "tube_in" TEXT,
    "splitter_type" TEXT,
    "splitter_ratio" TEXT,
    "input_attenuation" DOUBLE PRECISION,
    "coverage_area_id" BIGINT,
    "host_customer_id" BIGINT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "code"),
    UNIQUE (tenant_id, "name"),
    CHECK (status IN ('active', 'maintenance', 'inactive'))
);
CREATE INDEX IF NOT EXISTS "idx_odps_status" ON public."odps" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_odps_location" ON public."odps" (tenant_id, "latitude", "longitude");
CREATE INDEX IF NOT EXISTS "idx_odps_tenant" ON public."odps" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."olt_alarm_events" (
    "id" BIGSERIAL PRIMARY KEY,
    "alarm_key" TEXT NOT NULL,
    "olt_id" BIGINT,
    "olt_name" TEXT,
    "ip_address" TEXT,
    "category" TEXT NOT NULL,
    "alarm_type" TEXT NOT NULL,
    "resource_key" TEXT,
    "severity" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "cause" TEXT,
    "data_source" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "acknowledged_by" TEXT,
    "acknowledged_at" TIMESTAMPTZ,
    "first_detected_at" TIMESTAMPTZ NOT NULL,
    "last_detected_at" TIMESTAMPTZ NOT NULL,
    "resolved_at" TIMESTAMPTZ,
    "wa_notified_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
COMMENT ON COLUMN public."olt_alarm_events"."first_detected_at" IS 'fmt:iso';
COMMENT ON COLUMN public."olt_alarm_events"."last_detected_at" IS 'fmt:iso';
COMMENT ON COLUMN public."olt_alarm_events"."resolved_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_olt_alarm_key_status" ON public."olt_alarm_events" (tenant_id, "alarm_key", "status");
CREATE INDEX IF NOT EXISTS "idx_olt_alarm_status" ON public."olt_alarm_events" (tenant_id, "status", "severity", "first_detected_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_olt_alarm_events_tenant" ON public."olt_alarm_events" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."olt_devices" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "port" BIGINT DEFAULT 23,
    "username" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "brand" TEXT DEFAULT 'HIOSO',
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_olt_devices_tenant" ON public."olt_devices" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."olt_onu_state" (
    "olt_id" BIGINT NOT NULL,
    "onu_index" TEXT NOT NULL,
    "sn" TEXT,
    "pon_port" TEXT,
    "status" TEXT NOT NULL,
    "first_seen_at" TIMESTAMPTZ NOT NULL,
    "status_since" TIMESTAMPTZ NOT NULL,
    "last_seen_at" TIMESTAMPTZ NOT NULL,
    "last_online_at" TIMESTAMPTZ,
    "last_disconnect_at" TIMESTAMPTZ,
    "down_since_exact" BIGINT NOT NULL DEFAULT 0,
    "last_downtime_seconds" BIGINT,
    "down_reason" TEXT,
    "down_evidence" TEXT,
    "last_valid_rx" DOUBLE PRECISION,
    "rx_before_disconnect" DOUBLE PRECISION,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "olt_id", "onu_index")
);
COMMENT ON COLUMN public."olt_onu_state"."first_seen_at" IS 'fmt:iso';
COMMENT ON COLUMN public."olt_onu_state"."status_since" IS 'fmt:iso';
COMMENT ON COLUMN public."olt_onu_state"."last_seen_at" IS 'fmt:iso';
COMMENT ON COLUMN public."olt_onu_state"."last_online_at" IS 'fmt:iso';
COMMENT ON COLUMN public."olt_onu_state"."last_disconnect_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_olt_onu_state_pon" ON public."olt_onu_state" (tenant_id, "olt_id", "pon_port", "status");
CREATE INDEX IF NOT EXISTS "idx_olt_onu_state_status" ON public."olt_onu_state" (tenant_id, "olt_id", "status");

CREATE TABLE IF NOT EXISTS public."olt_onus" (
    "id" BIGSERIAL PRIMARY KEY,
    "olt_id" BIGINT NOT NULL,
    "onu_index" TEXT NOT NULL,
    "name" TEXT,
    "sn" TEXT,
    "tx_power" TEXT,
    "rx_power" TEXT,
    "status" TEXT,
    "last_updated" TIMESTAMPTZ DEFAULT now(),
    "custom_name" TEXT,
    "customer_id" BIGINT,
    "onu_id" BIGINT,
    "mac" TEXT,
    "distance_m" BIGINT,
    "temperature" TEXT,
    "voltage" TEXT,
    "bias_current" TEXT,
    "fw_version" TEXT,
    "olt_last_online" TEXT,
    "olt_last_offline" TEXT,
    "olt_offline_reason" TEXT,
    "offline_count" BIGINT,
    "stale_since" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_olt_onus_olt_id" ON public."olt_onus" (tenant_id, "olt_id");
CREATE INDEX IF NOT EXISTS "idx_olt_onus_tenant" ON public."olt_onus" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."olt_poll_status" (
    "olt_id" BIGINT,
    "last_poll_at" TIMESTAMPTZ,
    "last_success_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "onu_count" BIGINT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "olt_id")
);
COMMENT ON COLUMN public."olt_poll_status"."last_poll_at" IS 'fmt:iso';
COMMENT ON COLUMN public."olt_poll_status"."last_success_at" IS 'fmt:iso';

CREATE TABLE IF NOT EXISTS public."olt_pon_events" (
    "id" BIGSERIAL PRIMARY KEY,
    "olt_id" BIGINT NOT NULL,
    "pon_port" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "onus_affected" BIGINT NOT NULL,
    "onus_total" BIGINT NOT NULL,
    "started_at" TIMESTAMPTZ NOT NULL,
    "resolved_at" TIMESTAMPTZ,
    "evidence" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_olt_pon_events_open" ON public."olt_pon_events" (tenant_id, "olt_id", "pon_port", "resolved_at");
CREATE INDEX IF NOT EXISTS "idx_olt_pon_events_tenant" ON public."olt_pon_events" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."olt_pon_traffic_peaks" (
    "olt_id" BIGINT NOT NULL,
    "port_name" TEXT NOT NULL,
    "period_date" TEXT NOT NULL,
    "max_up_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "max_up_at" TIMESTAMPTZ,
    "max_down_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "max_down_at" TIMESTAMPTZ,
    "sum_up_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sum_down_mbps" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "samples" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ NOT NULL,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "olt_id", "port_name", "period_date")
);
COMMENT ON COLUMN public."olt_pon_traffic_peaks"."max_up_at" IS 'fmt:iso';
COMMENT ON COLUMN public."olt_pon_traffic_peaks"."max_down_at" IS 'fmt:iso';
COMMENT ON COLUMN public."olt_pon_traffic_peaks"."updated_at" IS 'fmt:iso';
CREATE INDEX IF NOT EXISTS "idx_olt_peaks_date" ON public."olt_pon_traffic_peaks" (tenant_id, "period_date", "olt_id");

CREATE TABLE IF NOT EXISTS public."olt_port_aliases" (
    "id" BIGSERIAL PRIMARY KEY,
    "olt_id" BIGINT NOT NULL,
    "port_index" TEXT NOT NULL,
    "alias" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    "updated_at" TIMESTAMPTZ DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "olt_id", "port_index")
);
CREATE INDEX IF NOT EXISTS "idx_olt_port_aliases_tenant" ON public."olt_port_aliases" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."olts" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "ip_address" TEXT NOT NULL,
    "web_port" BIGINT DEFAULT 80,
    "username" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "brand" TEXT,
    "description" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "snmp_community" TEXT DEFAULT 'public',
    "snmp_port" BIGINT DEFAULT 161,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_olts_tenant" ON public."olts" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."onu_devices" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "serial_number" TEXT,
    "mac_address" TEXT,
    "ip_address" TEXT,
    "status" TEXT DEFAULT 'online',
    "latitude" NUMERIC,
    "longitude" NUMERIC,
    "customer_id" BIGINT,
    "odp_id" BIGINT,
    "ssid" TEXT,
    "password" TEXT,
    "model" TEXT,
    "firmware_version" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "genieacs_id" TEXT,
    "last_rx_power" TEXT,
    "last_uptime" TEXT,
    "last_software_version" TEXT,
    "last_connected_devices" BIGINT DEFAULT 0,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "serial_number"),
    CHECK (status IN ('online', 'offline', 'maintenance'))
);
CREATE INDEX IF NOT EXISTS "idx_onu_devices_coordinates" ON public."onu_devices" (tenant_id, "latitude", "longitude");
CREATE INDEX IF NOT EXISTS "idx_onu_devices_status" ON public."onu_devices" (tenant_id, "status");
CREATE INDEX IF NOT EXISTS "idx_onu_devices_odp_id" ON public."onu_devices" (tenant_id, "odp_id");
CREATE INDEX IF NOT EXISTS "idx_onu_devices_customer_id" ON public."onu_devices" (tenant_id, "customer_id");
CREATE INDEX IF NOT EXISTS "idx_onu_devices_tenant" ON public."onu_devices" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."poles" (
    "id" BIGSERIAL PRIMARY KEY,
    "pole_code" TEXT NOT NULL,
    "pole_type" TEXT NOT NULL,
    "height" NUMERIC NOT NULL,
    "status" TEXT DEFAULT 'active',
    "installation_date" DATE,
    "latitude" NUMERIC NOT NULL,
    "longitude" NUMERIC NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "pole_code"),
    CHECK (status IN ('active', 'maintenance', 'damaged', 'inactive'))
);
CREATE INDEX IF NOT EXISTS "idx_poles_tenant" ON public."poles" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."pppoe_downtime_meta" (
    "key" TEXT,
    "value" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "key")
);

CREATE TABLE IF NOT EXISTS public."pppoe_downtime_monthly" (
    "period" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "customer_id" BIGINT,
    "name" TEXT,
    "phone" TEXT,
    "outages" BIGINT,
    "down_seconds" BIGINT,
    "longest_seconds" BIGINT,
    "isolir_seconds" BIGINT,
    "uptime_pct" DOUBLE PRECISION,
    "created_at" TIMESTAMPTZ,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "period", "username")
);

CREATE TABLE IF NOT EXISTS public."pppoe_downtime_state" (
    "username" TEXT,
    "online" BIGINT NOT NULL,
    "seen_at" TIMESTAMPTZ NOT NULL,
    "router" TEXT,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "username")
);

CREATE TABLE IF NOT EXISTS public."routers" (
    "id" BIGSERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "ip_address" TEXT NOT NULL,
    "api_port" BIGINT DEFAULT 8728,
    "username" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "description" TEXT,
    "is_active" SMALLINT DEFAULT 1,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    "updated_at" TIMESTAMPTZ DEFAULT now(),
    "auth_mode" TEXT DEFAULT 'mikrotik',
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "idx_routers_tenant" ON public."routers" (tenant_id, id);

CREATE TABLE IF NOT EXISTS public."service_health_checks" (
    "service_key" TEXT,
    "service_name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Unknown',
    "configured" BIGINT NOT NULL DEFAULT 0,
    "latency_ms" BIGINT,
    "last_checked_at" TIMESTAMPTZ,
    "last_online_at" TIMESTAMPTZ,
    "downtime_started_at" TIMESTAMPTZ,
    "last_downtime_duration_sec" BIGINT DEFAULT 0,
    "consecutive_failures" BIGINT NOT NULL DEFAULT 0,
    "status_message" TEXT,
    "details" TEXT,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 hours'),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, "service_key")
);

CREATE TABLE IF NOT EXISTS public."wireguard_peers" (
    "id" BIGSERIAL PRIMARY KEY,
    "router_id" BIGINT,
    "hub_router_id" BIGINT NOT NULL,
    "peer_type" TEXT NOT NULL DEFAULT 'router',
    "branch_name" TEXT NOT NULL,
    "tunnel_ip" TEXT NOT NULL,
    "client_public_key" TEXT NOT NULL,
    "hub_peer_ros_id" TEXT,
    "virtual_subnet" TEXT,
    "remote_local_subnet" TEXT,
    "api_port" BIGINT DEFAULT 8728,
    "created_at" TIMESTAMPTZ DEFAULT now(),
    tenant_id UUID NOT NULL DEFAULT (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, "tunnel_ip")
);
CREATE INDEX IF NOT EXISTS "idx_wireguard_peers_tenant" ON public."wireguard_peers" (tenant_id, id);
