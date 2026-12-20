# Lampiran A — Inventaris Tabel SQLite → PostgreSQL

> Dihasilkan otomatis dari pembacaan **read-only** `sqlite_master` + `PRAGMA table_info/index_list/foreign_key_list` pada 2026-12-19.
> Kolom "Kunci natural" = PK non-`id` / composite PK / UNIQUE yang harus menjadi composite `(tenant_id, …)` di PostgreSQL.

## Schema `public` — sumber `data/billing.db` (212 tabel, 91.586 baris)

| # | Tabel | Baris | PK | UNIQUE / Kunci natural | FK | Klasifikasi | Catatan PG |
|---|---|---:|---|---|---:|---|---|
| 1 | `access_points` | 8 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 2 | `acs_audit_log` | 482 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 3 | `acsl_alert` | 410 | sn:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, sn) |
| 4 | `acsl_audit` | 456 | key:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, key) |
| 5 | `acsl_audit_history` | 1217 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 6 | `acsl_audit_run` | 500 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 7 | `acsl_device` | 410 | sn:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, sn) |
| 8 | `acsl_interval` | 409 | sn:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, sn) |
| 9 | `acsl_link` | 388 | sn:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, sn) |
| 10 | `acsl_link_history` | 390 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 11 | `acsl_move` | 1 | sn:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, sn) |
| 12 | `acsl_net` | 410 | sn:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, sn) |
| 13 | `acsl_pending` | 0 | sn:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, sn) |
| 14 | `acsl_sync_log` | 200 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 15 | `acsl_url` | 410 | sn:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, sn) |
| 16 | `acsl_wifi` | 459 | sn:TEXT, band:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, sn, band) |
| 17 | `admins` | 2 | id:INTEGER | (username) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 18 | `agent_balance_requests` | 0 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 19 | `agent_balances` | 0 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 20 | `agent_monthly_payments` | 0 | id:INTEGER | — | 3 | tenant-scoped | BIGSERIAL |
| 21 | `agent_notifications` | 0 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 22 | `agent_payments` | 0 | id:INTEGER | — | 3 | tenant-scoped | BIGSERIAL |
| 23 | `agent_transactions` | 0 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 24 | `agent_voucher_sales` | 0 | id:INTEGER | (voucher_code) | 1 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 25 | `agents` | 0 | id:INTEGER | (phone) (username) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 26 | `ap_snmp_peaks` | 8 | ap_id:INTEGER | — | 0 | tenant-scoped | PK → (tenant_id, ap_id) |
| 27 | `apk_build_artifacts` | 3 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 28 | `apk_build_audit_logs` | 58 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 29 | `apk_build_configs` | 3 | id:INTEGER | (portal_type) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 30 | `apk_build_jobs` | 5 | id:INTEGER | (build_id) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 31 | `apk_firebase_configs_history` | 4 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 32 | `app_settings` | 9 | id:INTEGER | (key) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 33 | `attendance_face_checks` | 1 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 34 | `attendances` | 1 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 35 | `audit_logs_legacy` | 37 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 36 | `backup_audit_logs` | 73 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 37 | `backup_drive_configs` | 1 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL (rowid alias) |
| 38 | `backup_file_records` | 42607 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 39 | `backup_jobs` | 26 | id:INTEGER | (backup_id) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 40 | `backup_manifests` | 26 | id:INTEGER | (backup_id) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 41 | `bot_auto_replies` | 3 | id:INTEGER | (keyword) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 42 | `cable_maintenance_logs` | 0 | id:INTEGER | — | 2 | tenant-scoped | BIGSERIAL |
| 43 | `cable_routes` | 186 | id:INTEGER | — | 2 | tenant-scoped | BIGSERIAL |
| 44 | `cashiers` | 1 | id:INTEGER | (username) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 45 | `chatbot_logs` | 618 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 46 | `collector_assignments` | 0 | id:INTEGER | (collector_id,customer_id) | 2 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 47 | `collector_coverage_areas` | 45 | collector_id:INTEGER, coverage_area_id:INTEGER | — | 2 | tenant-scoped | PK → (tenant_id, collector_id, coverage_area_id) |
| 48 | `collector_monthly_summary` | 0 | id:INTEGER | (collector_id,year,month) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 49 | `collector_payment_requests` | 373 | id:INTEGER | — | 2 | tenant-scoped | BIGSERIAL |
| 50 | `collector_payments` | 2188 | id:INTEGER | — | 3 | tenant-scoped | BIGSERIAL |
| 51 | `collector_remittances` | 202 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 52 | `collectors` | 12 | id:INTEGER | (phone) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 53 | `coverage_areas` | 23 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 54 | `customer_connections` | 9 | id:INTEGER | (pppoe_username) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 55 | `customer_docs` | 0 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 56 | `customer_registration_drafts` | 0 | id:INTEGER | (idempotency_key) (draft_token) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 57 | `customer_usage` | 3569 | id:INTEGER | (customer_id,year,month) | 1 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 58 | `customers` | 480 | id:INTEGER | (google_id) (whatsapp_lid) (phone) (username) | 2 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 59 | `device_metrics_history` | 0 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 60 | `digital_signature_audit_logs` | 25 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 61 | `digital_signature_certificates` | 2 | id:INTEGER | (fingerprint_sha256) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 62 | `digital_signature_documents` | 16 | id:INTEGER | (verify_code) (doc_uid) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 63 | `digital_signature_providers` | 7 | id:INTEGER | (provider_code) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 64 | `digital_signature_records` | 16 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 65 | `digital_signature_timestamps` | 29 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 66 | `digital_signature_validations` | 16 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 67 | `downtime_logs` | 4219 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL; **Tabel live ada di billing.db (logs.db versi kosong)** |
| 68 | `email_log` | 4 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 69 | `email_otps` | 2 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 70 | `email_settings` | 1 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL (rowid alias) |
| 71 | `employee_faces` | 1 | technician_id:INTEGER | — | 0 | tenant-scoped | PK → (tenant_id, technician_id) |
| 72 | `expenses` | 2452 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 73 | `fcm_audit_logs` | 54 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 74 | `fcm_devices` | 14 | id:INTEGER | (role,user_id,installation_id) (token_hash) (fcm_token) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 75 | `fcm_notification_batches` | 207 | id:INTEGER | (batch_id) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 76 | `fcm_notification_logs` | 1392 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 77 | `finance_account_snapshots` | 0 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 78 | `finance_accounts` | 1 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 79 | `fo_cable_segments` | 43 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 80 | `fo_cables` | 43 | id:INTEGER | (cable_code) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 81 | `fo_closures` | 0 | id:INTEGER | (code) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 82 | `fo_cores` | 24 | id:INTEGER | (cable_id,core_number) | 1 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 83 | `fo_customer_links` | 0 | id:INTEGER | (customer_id) | 4 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 84 | `fo_outage_impacts` | 0 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 85 | `fo_outages` | 0 | id:INTEGER | (outage_code) | 2 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 86 | `fo_splices` | 0 | id:INTEGER | (splice_code) | 5 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 87 | `fo_splitter_ports` | 0 | id:INTEGER | (splitter_id,port_number) | 2 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 88 | `fo_splitters` | 0 | id:INTEGER | (code) | 2 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 89 | `gold_inventory` | 15 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 90 | `gold_prices` | 1 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 91 | `gold_prices_multi` | 3 | brand:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, brand) |
| 92 | `hotspot_users_cache` | 273 | name:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, name) |
| 93 | `hris_settings` | 7 | id:INTEGER | (setting_key) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 94 | `installation_job_status_history` | 2 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 95 | `installation_jobs` | 0 | id:INTEGER | (job_number) | 2 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 96 | `inventory_categories` | 8 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 97 | `inventory_items` | 0 | id:INTEGER | (item_code) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 98 | `inventory_logs` | 0 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 99 | `inventory_mutations` | 0 | id:INTEGER | — | 2 | tenant-scoped | BIGSERIAL |
| 100 | `invoice_signatures` | 4 | id:INTEGER | (verify_code) (invoice_key) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 101 | `invoices` | 3658 | id:INTEGER | (invoice_number) | 3 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 102 | `isolir_page_views` | 12 | customer_id:INTEGER | — | 0 | tenant-scoped | PK → (tenant_id, customer_id) |
| 103 | `isolir_stage` | 0 | customer_id:INTEGER | — | 0 | tenant-scoped | PK → (tenant_id, customer_id) |
| 104 | `live_chats` | 5 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 105 | `megadata_migration_config` | 1 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL (rowid alias) |
| 106 | `megadata_migration_history` | 4 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 107 | `metro_sources` | 1 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 108 | `migrations` | 94 | id:INTEGER | (name) | 0 | platform-global | BIGSERIAL; UNIQUE → + tenant_id; Catatan migrasi lama SQLite; diganti tabel platform `schema_migrations` |
| 109 | `mikrotik_interface_peaks` | 16 | router_id:INTEGER, interface_name:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, router_id, interface_name) |
| 110 | `mikrotik_provisioning_jobs` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 111 | `mikrotik_users_cache` | 464 | name:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, name) |
| 112 | `monitoring_alert_rules` | 10 | rule_key:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, rule_key) |
| 113 | `monitoring_alerts` | 12 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 114 | `monitoring_archives` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 115 | `monitoring_runtime_flags` | 1 | flag_key:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, flag_key) |
| 116 | `monitors` | 4 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 117 | `monthly_summary` | 5 | id:INTEGER | (year,month) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 118 | `network_segments` | 0 | id:INTEGER | — | 2 | tenant-scoped | BIGSERIAL |
| 119 | `noc_account_permissions` | 26 | noc_account_id:INTEGER, permission_code:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, noc_account_id, permission_code) |
| 120 | `noc_accounts` | 1 | id:INTEGER | (username) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 121 | `noc_admin_permissions` | 0 | admin_id:INTEGER, permission_code:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, admin_id, permission_code) |
| 122 | `noc_alert_rules` | 7 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 123 | `noc_alerts` | 730 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 124 | `noc_audit_logs` | 4 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 125 | `noc_device_commands` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 126 | `noc_device_credentials` | 0 | id:INTEGER | (device_id) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 127 | `noc_device_status` | 9 | device_id:INTEGER | — | 0 | tenant-scoped | PK → (tenant_id, device_id) |
| 128 | `noc_devices` | 9 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 129 | `noc_incident_comments` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 130 | `noc_incident_customers` | 0 | incident_id:INTEGER, customer_id:INTEGER | — | 0 | tenant-scoped | PK → (tenant_id, incident_id, customer_id) |
| 131 | `noc_incident_devices` | 0 | incident_id:INTEGER, device_id:INTEGER | — | 0 | tenant-scoped | PK → (tenant_id, incident_id, device_id) |
| 132 | `noc_incidents` | 0 | id:INTEGER | (incident_number) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 133 | `noc_interface_metrics` | 536 | id:INTEGER | (device_id,interface_name) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 134 | `noc_maintenances` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 135 | `noc_network_targets` | 1 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 136 | `noc_permissions` | 28 | code:TEXT | — | 0 | platform-global | PK → (tenant_id, code); Katalog kode permission (data referensi identik untuk semua tenant) |
| 137 | `noc_role_permissions` | 82 | role:TEXT, permission_code:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, role, permission_code) |
| 138 | `noc_shift_handovers` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 139 | `noc_topology_connections` | 1 | id:INTEGER | (parent_node_id,child_node_id) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 140 | `noc_topology_nodes` | 2 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 141 | `noc_worker_state` | 1 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL (rowid alias) |
| 142 | `oauth_login_logs` | 13 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 143 | `odp_connections` | 55 | id:INTEGER | (from_olt_id,to_olt_id) (from_odp_id,to_olt_id) (from_olt_id,to_odp_id) (from_odp_id,to_odp_id) | 4 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 144 | `odp_splicing` | 0 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 145 | `odps` | 56 | id:INTEGER | (code) (name) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 146 | `olt_alarm_events` | 52 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 147 | `olt_devices` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 148 | `olt_onu_state` | 448 | olt_id:INTEGER, onu_index:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, olt_id, onu_index) |
| 149 | `olt_onus` | 448 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 150 | `olt_poll_status` | 5 | olt_id:INTEGER | — | 0 | tenant-scoped | PK → (tenant_id, olt_id) |
| 151 | `olt_pon_events` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 152 | `olt_pon_traffic_peaks` | 58 | olt_id:INTEGER, port_name:TEXT, period_date:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, olt_id, port_name, period_date) |
| 153 | `olt_port_aliases` | 0 | id:INTEGER | (olt_id,port_index) | 1 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 154 | `olts` | 5 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 155 | `onu_devices` | 3 | id:INTEGER | (serial_number) | 2 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 156 | `other_incomes` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 157 | `package_mutations` | 0 | id:INTEGER | — | 3 | tenant-scoped | BIGSERIAL |
| 158 | `packages` | 92 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 159 | `payment_confirmations` | 3 | id:INTEGER | — | 3 | tenant-scoped | BIGSERIAL |
| 160 | `payment_gateway_transactions` | 350 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 161 | `payments` | 2861 | id:INTEGER | — | 2 | tenant-scoped | BIGSERIAL |
| 162 | `payrolls` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 163 | `poles` | 0 | id:INTEGER | (pole_code) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 164 | `pppoe_downtime_meta` | 3 | key:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, key) |
| 165 | `pppoe_downtime_monthly` | 0 | period:TEXT, username:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, period, username) |
| 166 | `pppoe_downtime_state` | 429 | username:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, username) |
| 167 | `products` | 1 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 168 | `provisioning_tokens` | 0 | id:INTEGER | (token) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 169 | `push_templates` | 9 | id:TEXT | — | 0 | tenant-scoped | PK TEXT → (tenant_id, id) atau UUID |
| 170 | `recovery_jobs` | 0 | id:INTEGER | (recovery_id) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 171 | `registration_form_archive` | 21 | id:INTEGER | (customer_id,version) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 172 | `registration_signatures` | 17 | id:INTEGER | (customer_id,admin_id,signed_at) (verify_code) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 173 | `routers` | 2 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 174 | `schedules` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 175 | `security_auth_events` | 201 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 176 | `security_ip_whitelist` | 1 | id:INTEGER | (ip_or_cidr) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 177 | `security_ip_whitelist_history` | 3 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 178 | `security_lockouts` | 1 | id:INTEGER | (lock_key) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 179 | `security_rate_counters` | 0 | counter_key:TEXT | — | 0 | platform-global | PK → (tenant_id, counter_key); Rate-limit per IP lintas-tenant (proteksi platform) |
| 180 | `security_used_captcha_tokens` | 0 | token_hash:TEXT | — | 0 | platform-global | PK → (tenant_id, token_hash); Anti-replay token captcha (proteksi platform) |
| 181 | `service_health_checks` | 9 | service_key:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, service_key) |
| 182 | `service_requests` | 0 | id:INTEGER | — | 3 | tenant-scoped | BIGSERIAL |
| 183 | `subscriber_vouchers` | 3 | customer_id:INTEGER | (username) | 0 | tenant-scoped | PK → (tenant_id, customer_id); UNIQUE → + tenant_id |
| 184 | `technician_activities` | 617 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 185 | `technician_coverage_areas` | 47 | id:INTEGER | — | 2 | tenant-scoped | BIGSERIAL |
| 186 | `technician_psb_submissions` | 8 | id:INTEGER | (submission_number) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 187 | `technician_sessions` | 108 | id:INTEGER | (session_id) | 1 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 188 | `technicians` | 4 | id:INTEGER | (username) (phone) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 189 | `telegram_sessions` | 0 | id:INTEGER | (telegram_user_id) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 190 | `telegram_users` | 0 | id:INTEGER | (telegram_user_id) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 191 | `transactions` | 3222 | id:INTEGER | — | 2 | tenant-scoped | BIGSERIAL |
| 192 | `user_oauth_accounts` | 2 | id:INTEGER | (provider,user_id) (provider,provider_user_id) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 193 | `users` | 1 | id:INTEGER | (username) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 194 | `verified_emails` | 2 | role:TEXT, account_id:TEXT | — | 0 | tenant-scoped | PK → (tenant_id, role, account_id) |
| 195 | `voucher_customers` | 2 | id:INTEGER | (whatsapp) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 196 | `voucher_delivery_logs` | 1 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 197 | `voucher_generation_settings` | 6 | id:INTEGER | (setting_key) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 198 | `voucher_issued` | 1 | id:INTEGER | (transaction_id,mikrotik_username) | 2 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 199 | `voucher_online_settings` | 6 | id:INTEGER | (package_id) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 200 | `voucher_pricing` | 20 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 201 | `voucher_purchases` | 2 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 202 | `voucher_status_history` | 6 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 203 | `voucher_transactions` | 2 | id:INTEGER | (transaction_code) (purchase_id) | 2 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 204 | `wa_broadcast_batches` | 0 | id:TEXT | — | 0 | tenant-scoped | PK TEXT → (tenant_id, id) atau UUID |
| 205 | `wa_event_log` | 9359 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 206 | `wa_outbound_attempts` | 563 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 207 | `wa_outbound_messages` | 563 | id:TEXT | — | 0 | tenant-scoped | PK TEXT → (tenant_id, id) atau UUID |
| 208 | `wa_session_events` | 500 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 209 | `wallet_ledger` | 45 | id:INTEGER | — | 1 | tenant-scoped | BIGSERIAL |
| 210 | `web_settings` | 1 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 211 | `whatsapp_templates` | 19 | id:TEXT | — | 0 | tenant-scoped | PK TEXT → (tenant_id, id) atau UUID |
| 212 | `wireguard_peers` | 2 | id:INTEGER | (tunnel_ip) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |

### Trigger di `public` (22) — wajib diport ke PL/pgSQL

- `update_agents_updated_at` on `agents`
- `update_cable_routes_updated_at` on `cable_routes`
- `update_cashiers_updated_at` on `cashiers`
- `update_collector_assignments_updated_at` on `collector_assignments`
- `update_collector_payments_updated_at` on `collector_payments`
- `update_collectors_updated_at` on `collectors`
- `update_customers_updated_at` on `customers`
- `update_installation_jobs_updated_at` on `installation_jobs`
- `update_invoices_updated_at` on `invoices`
- `update_monthly_summary_updated_at` on `monthly_summary`
- `update_network_segments_updated_at` on `network_segments`
- `update_odp_connections_updated_at` on `odp_connections`
- `update_odp_used_ports_change` on `cable_routes`
- `update_odp_used_ports_delete` on `cable_routes`
- `update_odp_used_ports_insert` on `cable_routes`
- `update_odps_updated_at` on `odps`
- `update_poles_updated_at` on `poles`
- `update_technicians_updated_at` on `technicians`
- `update_voucher_generation_settings_updated_at` on `voucher_generation_settings`
- `update_voucher_online_settings_updated_at` on `voucher_online_settings`
- `update_voucher_purchases_updated_at` on `voucher_purchases`
- `update_whatsapp_templates_time` on `whatsapp_templates`

### Foreign key di `public` (102)

Di PostgreSQL FK menjadi composite `(tenant_id, x) → (tenant_id, id)` atau FK tunggal + RLS; urutan import mengikuti graf ini.

- `agent_balance_requests.agent_id` → `agents.id` ON DELETE CASCADE
- `agent_balances.agent_id` → `agents.id` ON DELETE CASCADE
- `agent_monthly_payments.invoice_id` → `invoices.id` ON DELETE CASCADE
- `agent_monthly_payments.customer_id` → `customers.id` ON DELETE CASCADE
- `agent_monthly_payments.agent_id` → `agents.id` ON DELETE CASCADE
- `agent_notifications.agent_id` → `agents.id` ON DELETE CASCADE
- `agent_payments.invoice_id` → `invoices.id` ON DELETE CASCADE
- `agent_payments.customer_id` → `customers.id` ON DELETE CASCADE
- `agent_payments.agent_id` → `agents.id` ON DELETE CASCADE
- `agent_transactions.agent_id` → `agents.id` ON DELETE CASCADE
- `agent_voucher_sales.agent_id` → `agents.id` ON DELETE CASCADE
- `apk_build_artifacts.build_job_id` → `apk_build_jobs.id` ON DELETE CASCADE
- `cable_maintenance_logs.network_segment_id` → `network_segments.id` ON DELETE CASCADE
- `cable_maintenance_logs.cable_route_id` → `cable_routes.id` ON DELETE CASCADE
- `cable_routes.odp_id` → `odps.id` ON DELETE CASCADE
- `cable_routes.customer_id` → `customers.id` ON DELETE CASCADE
- `chatbot_logs.customer_id` → `customers.id` ON DELETE SET NULL
- `collector_assignments.customer_id` → `customers.id`
- `collector_assignments.collector_id` → `collectors.id`
- `collector_coverage_areas.coverage_area_id` → `coverage_areas.id` ON DELETE CASCADE
- `collector_coverage_areas.collector_id` → `collectors.id` ON DELETE CASCADE
- `collector_payment_requests.customer_id` → `customers.id`
- `collector_payment_requests.collector_id` → `collectors.id`
- `collector_payments.invoice_id` → `invoices.id`
- `collector_payments.customer_id` → `customers.id`
- `collector_payments.collector_id` → `collectors.id`
- `customer_docs.customer_id` → `customers.id` ON DELETE CASCADE
- `customer_usage.customer_id` → `customers.id` ON DELETE CASCADE
- `customers.package_id` → `packages.id`
- `customers.router_id` → `routers.id`
- `device_metrics_history.onu_device_id` → `onu_devices.id` ON DELETE CASCADE
- `digital_signature_records.document_id` → `digital_signature_documents.id` ON DELETE CASCADE
- `digital_signature_timestamps.document_id` → `digital_signature_documents.id` ON DELETE CASCADE
- `downtime_logs.customer_id` → `customers.id` ON DELETE CASCADE
- `fcm_notification_logs.device_id` → `fcm_devices.id` ON DELETE SET NULL
- `finance_account_snapshots.account_id` → `finance_accounts.id` ON DELETE CASCADE
- `fo_cable_segments.cable_id` → `fo_cables.id` ON DELETE CASCADE
- `fo_cores.cable_id` → `fo_cables.id` ON DELETE CASCADE
- `fo_customer_links.dropcore_core_id` → `fo_cores.id` ON DELETE SET NULL
- `fo_customer_links.dropcore_cable_id` → `fo_cables.id` ON DELETE SET NULL
- `fo_customer_links.splitter_port_id` → `fo_splitter_ports.id` ON DELETE SET NULL
- `fo_customer_links.splitter_id` → `fo_splitters.id` ON DELETE SET NULL
- `fo_outage_impacts.outage_id` → `fo_outages.id` ON DELETE CASCADE
- `fo_outages.segment_id` → `fo_cable_segments.id` ON DELETE SET NULL
- `fo_outages.cable_id` → `fo_cables.id` ON DELETE SET NULL
- `fo_splices.out_core_id` → `fo_cores.id` ON DELETE CASCADE
- `fo_splices.out_cable_id` → `fo_cables.id` ON DELETE CASCADE
- `fo_splices.in_core_id` → `fo_cores.id` ON DELETE CASCADE
- `fo_splices.in_cable_id` → `fo_cables.id` ON DELETE CASCADE
- `fo_splices.closure_id` → `fo_closures.id` ON DELETE SET NULL
- `fo_splitter_ports.dropcore_cable_id` → `fo_cables.id` ON DELETE SET NULL
- `fo_splitter_ports.splitter_id` → `fo_splitters.id` ON DELETE CASCADE
- `fo_splitters.input_core_id` → `fo_cores.id` ON DELETE SET NULL
- `fo_splitters.input_cable_id` → `fo_cables.id` ON DELETE SET NULL
- `installation_job_status_history.job_id` → `installation_jobs.id` ON DELETE CASCADE
- `installation_jobs.assigned_technician_id` → `technicians.id` ON DELETE SET NULL
- `installation_jobs.package_id` → `packages.id` ON DELETE SET NULL
- `inventory_logs.item_id` → `inventory_items.id`
- `inventory_mutations.performed_by` → `users.id`
- `inventory_mutations.item_id` → `inventory_items.id`
- `invoices.package_id` → `packages.id`
- `invoices.customer_id` → `customers.id`
- `invoices.cashier_id` → `cashiers.id`
- `live_chats.customer_id` → `customers.id`
- `network_segments.end_odp_id` → `odps.id` ON DELETE CASCADE
- `network_segments.start_odp_id` → `odps.id` ON DELETE CASCADE
- `odp_connections.to_olt_id` → `olts.id` ON DELETE CASCADE
- `odp_connections.to_odp_id` → `odps.id` ON DELETE CASCADE
- `odp_connections.from_olt_id` → `olts.id` ON DELETE CASCADE
- `odp_connections.from_odp_id` → `odps.id` ON DELETE CASCADE
- `odp_splicing.odp_id` → `odps.id` ON DELETE CASCADE
- `olt_onus.olt_id` → `olts.id` ON DELETE CASCADE
- `olt_port_aliases.olt_id` → `olts.id` ON DELETE CASCADE
- `onu_devices.odp_id` → `odps.id` ON DELETE SET NULL
- `onu_devices.customer_id` → `customers.id` ON DELETE SET NULL
- `package_mutations.new_package_id` → `packages.id` ON DELETE RESTRICT
- `package_mutations.old_package_id` → `packages.id` ON DELETE SET NULL
- `package_mutations.customer_id` → `customers.id` ON DELETE CASCADE
- `packages.router_id` → `routers.id`
- `payment_confirmations.collector_id` → `collectors.id`
- `payment_confirmations.customer_id` → `customers.id`
- `payment_confirmations.invoice_id` → `invoices.id`
- `payment_gateway_transactions.invoice_id` → `invoices.id`
- `payments.invoice_id` → `invoices.id`
- `payments.cashier_id` → `cashiers.id`
- `service_requests.new_package_id` → `packages.id`
- `service_requests.old_package_id` → `packages.id`
- `service_requests.customer_id` → `customers.id`
- `technician_activities.technician_id` → `technicians.id` ON DELETE CASCADE
- `technician_coverage_areas.coverage_area_id` → `coverage_areas.id` ON DELETE CASCADE
- `technician_coverage_areas.technician_id` → `technicians.id` ON DELETE CASCADE
- `technician_sessions.technician_id` → `technicians.id` ON DELETE CASCADE
- `transactions.invoice_id` → `invoices.id`
- `transactions.cashier_id` → `cashiers.id`
- `voucher_delivery_logs.purchase_id` → `voucher_purchases.id` ON DELETE CASCADE
- `voucher_issued.customer_id` → `voucher_customers.id`
- `voucher_issued.transaction_id` → `voucher_transactions.id` ON DELETE CASCADE
- `voucher_purchases.payment_transaction_id` → `payment_gateway_transactions.id`
- `voucher_status_history.transaction_id` → `voucher_transactions.id` ON DELETE CASCADE
- `voucher_transactions.customer_id` → `voucher_customers.id`
- `voucher_transactions.purchase_id` → `voucher_purchases.id` ON DELETE CASCADE
- `wallet_ledger.customer_id` → `customers.id` ON DELETE CASCADE

## Schema `logs` — sumber `data/logs.db` (16 tabel, 644.056 baris)

| # | Tabel | Baris | PK | UNIQUE / Kunci natural | FK | Klasifikasi | Catatan PG |
|---|---|---:|---|---|---:|---|---|
| 1 | `activity_logs` | 1342 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 2 | `admin_notifications` | 2538 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 3 | `ap_snmp_history` | 1918 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 4 | `audit_logs` | 3566 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 5 | `downtime_logs` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL; **Kosong; duplikat nama dgn public.downtime_logs** |
| 6 | `login_history` | 2108 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 7 | `mikrotik_traffic_history` | 10019 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 8 | `monitor_logs` | 260946 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 9 | `noc_monitoring_snapshots` | 134486 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 10 | `olt_onu_events` | 135 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 11 | `olt_system_events` | 92 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 12 | `olt_traffic_history` | 784 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 13 | `security_events` | 242 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 14 | `service_health_history` | 196348 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 15 | `system_logs` | 15319 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 16 | `user_notifications` | 14213 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |

## Schema `gis` — sumber `data/mediatech_gis.sqlite` (17 tabel, 2.160 baris)

| # | Tabel | Baris | PK | UNIQUE / Kunci natural | FK | Klasifikasi | Catatan PG |
|---|---|---:|---|---|---:|---|---|
| 1 | `gis_access_tokens` | 6 | id:INTEGER | (token_hash) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 2 | `gis_audit_logs` | 560 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 3 | `gis_export_batches` | 1 | id:INTEGER | (batch_uuid) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 4 | `gis_external_mappings` | 0 | id:INTEGER | (feature_uuid,provider) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 5 | `gis_feature_relations` | 87 | id:INTEGER | (parent_uuid,child_uuid,relation_type) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 6 | `gis_feature_rtree` | 498 | — (VIRTUAL rtree) | — | 0 | tenant-scoped | Ubah ke tabel biasa + GiST index bbox |
| 7 | `gis_features` | 498 | id:INTEGER | (source_type,source_id) (uuid) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 8 | `gis_geometries` | 498 | id:INTEGER | (feature_uuid) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 9 | `gis_import_batches` | 0 | id:INTEGER | (batch_uuid) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 10 | `gis_layers` | 11 | id:INTEGER | (layer_code) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 11 | `gis_meta` | 1 | key:TEXT | — | 0 | platform-global | PK → (tenant_id, key); Versi skema GIS (metadata platform) |
| 12 | `gis_permission_overrides` | 0 | id:INTEGER | (subject,permission) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 13 | `gis_sync_conflicts` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 14 | `gis_sync_connections` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 15 | `gis_sync_jobs` | 0 | id:INTEGER | (idempotency_key) (job_uuid) | 0 | tenant-scoped | BIGSERIAL; UNIQUE → + tenant_id |
| 16 | `gis_sync_logs` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |
| 17 | `gis_tombstones` | 0 | id:INTEGER | — | 0 | tenant-scoped | BIGSERIAL |

