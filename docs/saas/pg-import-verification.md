# Verifikasi Impor SQLite → PostgreSQL

Dibuat oleh `scripts/pg/migrate-sqlite-to-pg.js` pada 2026-12-19T23:39:24.306Z. **Data tersimpan (COMMIT).**

| Item | Hasil |
|---|---|
| Tenant | `mediatech` — tenant default sudah ada (dipakai ulang) |
| Sumber | `billing.db` (44.2 MB, quick_check ok) · `logs.db` (67.3 MB, quick_check ok) · `mediatech_gis.sqlite` (0.7 MB, quick_check ok) |
| Tabel sumber | **245** (diimpor 244, dilewati 1) |
| Total baris | sumber 737.829 · masuk PostgreSQL 737.706 · 123 baris tabel global sudah ada (kunci sama, dipertahankan) |
| Verifikasi tabel | **244/244 OK** (jumlah baris, non-NULL per kolom, SUM kolom angka) |
| FK baris yatim | public.installation_job_status_history(job_id) → public.installation_jobs: 2; public.technician_activities(technician_id) → public.technicians: 4 |
| Sequence dinaikkan | 0 |
| Durasi | 63 detik |

## Baris yatim (FK)

| Constraint | Anak → induk | Baris | Tindakan |
|---|---|---:|---|
| `fk_installation_job_status_history_job_id` | public.installation_job_status_history(job_id) → public.installation_jobs | 2 | constraint sudah NOT VALID |
| `fk_technician_activities_technician_id` | public.technician_activities(technician_id) → public.technicians | 4 | constraint sudah NOT VALID |

## Normalisasi nilai

| Tabel | Kolom: perlakuan × jumlah |
|---|---|
| `public.cable_routes` | odp_attenuation: '' → NULL ×180; house_attenuation: '' → NULL ×180 |
| `public.customers` | odp_id: '' → NULL ×184 |
| `public.invoices` | payment_date: ISO-UTC → WIB-naif (+7 jam) ×1.187 |
| `public.odps` | input_attenuation: '' → NULL ×55 |
| `public.technician_psb_submissions` | odp_id: '' → NULL ×3 |
| `public.technician_sessions` | expires_at: ISO-UTC → WIB-naif (+7 jam) ×95 |

## Kolom waktu berformat campuran

Nilai tanpa zona disimpan apa adanya (§7.2 audit). Nilai ISO-UTC di kolom berkonvensi WIB (`invoices.payment_date`, `technician_sessions.expires_at`) dikonversi ke WIB-naif (+7 jam), keputusan §12.4; jumlahnya ada di tabel normalisasi. `customer_usage.last_updated` konsisten UTC dan tidak dikonversi.

- `public.customer_usage`: last_updated
- `public.customers`: join_date
- `public.invoices`: payment_date
- `public.technician_sessions`: expires_at

## Verifikasi per tabel

| # | Tabel sumber | Tabel PostgreSQL | Lingkup | Baris sumber | Baris PostgreSQL | Status |
|---:|---|---|---|---:|---:|---|
| 1 | `gis.gis_access_tokens` | `gis.gis_access_tokens` | tenant | 6 | 6 | OK |
| 2 | `gis.gis_audit_logs` | `gis.gis_audit_logs` | tenant | 560 | 560 | OK |
| 3 | `gis.gis_export_batches` | `gis.gis_export_batches` | tenant | 1 | 1 | OK |
| 4 | `gis.gis_external_mappings` | `gis.gis_external_mappings` | tenant | 0 | 0 | OK |
| 5 | `gis.gis_feature_relations` | `gis.gis_feature_relations` | tenant | 87 | 87 | OK |
| 6 | `gis.gis_feature_rtree` | `gis.gis_feature_rtree` | tenant | 498 | 498 | OK |
| 7 | `gis.gis_features` | `gis.gis_features` | tenant | 498 | 498 | OK |
| 8 | `gis.gis_geometries` | `gis.gis_geometries` | tenant | 498 | 498 | OK |
| 9 | `gis.gis_import_batches` | `gis.gis_import_batches` | tenant | 0 | 0 | OK |
| 10 | `gis.gis_layers` | `gis.gis_layers` | tenant | 11 | 11 | OK |
| 11 | `gis.gis_meta` | `gis.gis_meta` | global | 1 | 1 | OK (tabel global sudah berisi 1 baris; baris dengan kunci sama dipertahankan) |
| 12 | `gis.gis_permission_overrides` | `gis.gis_permission_overrides` | tenant | 0 | 0 | OK |
| 13 | `gis.gis_sync_conflicts` | `gis.gis_sync_conflicts` | tenant | 0 | 0 | OK |
| 14 | `gis.gis_sync_connections` | `gis.gis_sync_connections` | tenant | 0 | 0 | OK |
| 15 | `gis.gis_sync_jobs` | `gis.gis_sync_jobs` | tenant | 0 | 0 | OK |
| 16 | `gis.gis_sync_logs` | `gis.gis_sync_logs` | tenant | 0 | 0 | OK |
| 17 | `gis.gis_tombstones` | `gis.gis_tombstones` | tenant | 0 | 0 | OK |
| 18 | `logs.activity_logs` | `logs.activity_logs` | tenant | 1.342 | 1.342 | OK |
| 19 | `logs.admin_notifications` | `logs.admin_notifications` | tenant | 2.538 | 2.538 | OK |
| 20 | `logs.ap_snmp_history` | `logs.ap_snmp_history` | tenant | 1.918 | 1.918 | OK |
| 21 | `logs.audit_logs` | `logs.audit_logs` | tenant | 3.566 | 3.566 | OK |
| 22 | `logs.downtime_logs` | — | - | 0 | - | dilewati: duplikat kosong; tabel live = public.downtime_logs (audit §1.3) |
| 23 | `logs.login_history` | `logs.login_history` | tenant | 2.108 | 2.108 | OK |
| 24 | `logs.mikrotik_traffic_history` | `logs.mikrotik_traffic_history` | tenant | 10.019 | 10.019 | OK |
| 25 | `logs.monitor_logs` | `logs.monitor_logs` | tenant | 260.946 | 260.946 | OK |
| 26 | `logs.noc_monitoring_snapshots` | `logs.noc_monitoring_snapshots` | tenant | 134.486 | 134.486 | OK |
| 27 | `logs.olt_onu_events` | `logs.olt_onu_events` | tenant | 135 | 135 | OK |
| 28 | `logs.olt_system_events` | `logs.olt_system_events` | tenant | 104 | 104 | OK |
| 29 | `logs.olt_traffic_history` | `logs.olt_traffic_history` | tenant | 784 | 784 | OK |
| 30 | `logs.security_events` | `logs.security_events` | tenant | 242 | 242 | OK |
| 31 | `logs.service_health_history` | `logs.service_health_history` | tenant | 196.348 | 196.348 | OK |
| 32 | `logs.system_logs` | `logs.system_logs` | tenant | 15.333 | 15.333 | OK |
| 33 | `logs.user_notifications` | `logs.user_notifications` | tenant | 14.213 | 14.213 | OK |
| 34 | `public.access_points` | `public.access_points` | tenant | 8 | 8 | OK |
| 35 | `public.acs_audit_log` | `public.acs_audit_log` | tenant | 482 | 482 | OK |
| 36 | `public.acsl_alert` | `public.acsl_alert` | tenant | 410 | 410 | OK |
| 37 | `public.acsl_audit` | `public.acsl_audit` | tenant | 456 | 456 | OK |
| 38 | `public.acsl_audit_history` | `public.acsl_audit_history` | tenant | 1.217 | 1.217 | OK |
| 39 | `public.acsl_audit_run` | `public.acsl_audit_run` | tenant | 500 | 500 | OK |
| 40 | `public.acsl_device` | `public.acsl_device` | tenant | 410 | 410 | OK |
| 41 | `public.acsl_interval` | `public.acsl_interval` | tenant | 409 | 409 | OK |
| 42 | `public.acsl_link` | `public.acsl_link` | tenant | 388 | 388 | OK |
| 43 | `public.acsl_link_history` | `public.acsl_link_history` | tenant | 390 | 390 | OK |
| 44 | `public.acsl_move` | `public.acsl_move` | tenant | 1 | 1 | OK |
| 45 | `public.acsl_net` | `public.acsl_net` | tenant | 410 | 410 | OK |
| 46 | `public.acsl_pending` | `public.acsl_pending` | tenant | 0 | 0 | OK |
| 47 | `public.acsl_sync_log` | `public.acsl_sync_log` | tenant | 200 | 200 | OK |
| 48 | `public.acsl_url` | `public.acsl_url` | tenant | 410 | 410 | OK |
| 49 | `public.acsl_wifi` | `public.acsl_wifi` | tenant | 459 | 459 | OK |
| 50 | `public.admins` | `public.admins` | tenant | 2 | 2 | OK |
| 51 | `public.agent_balance_requests` | `public.agent_balance_requests` | tenant | 0 | 0 | OK |
| 52 | `public.agent_balances` | `public.agent_balances` | tenant | 0 | 0 | OK |
| 53 | `public.agent_monthly_payments` | `public.agent_monthly_payments` | tenant | 0 | 0 | OK |
| 54 | `public.agent_notifications` | `public.agent_notifications` | tenant | 0 | 0 | OK |
| 55 | `public.agent_payments` | `public.agent_payments` | tenant | 0 | 0 | OK |
| 56 | `public.agent_transactions` | `public.agent_transactions` | tenant | 0 | 0 | OK |
| 57 | `public.agent_voucher_sales` | `public.agent_voucher_sales` | tenant | 0 | 0 | OK |
| 58 | `public.agents` | `public.agents` | tenant | 0 | 0 | OK |
| 59 | `public.ap_snmp_peaks` | `public.ap_snmp_peaks` | tenant | 8 | 8 | OK |
| 60 | `public.apk_build_artifacts` | `public.apk_build_artifacts` | tenant | 3 | 3 | OK |
| 61 | `public.apk_build_audit_logs` | `public.apk_build_audit_logs` | tenant | 58 | 58 | OK |
| 62 | `public.apk_build_configs` | `public.apk_build_configs` | tenant | 3 | 3 | OK |
| 63 | `public.apk_build_jobs` | `public.apk_build_jobs` | tenant | 5 | 5 | OK |
| 64 | `public.apk_firebase_configs_history` | `public.apk_firebase_configs_history` | tenant | 4 | 4 | OK |
| 65 | `public.app_settings` | `public.app_settings` | tenant | 9 | 9 | OK |
| 66 | `public.attendance_face_checks` | `public.attendance_face_checks` | tenant | 1 | 1 | OK |
| 67 | `public.attendances` | `public.attendances` | tenant | 1 | 1 | OK |
| 68 | `public.audit_logs_legacy` | `public.audit_logs_legacy` | tenant | 37 | 37 | OK |
| 69 | `public.backup_audit_logs` | `public.backup_audit_logs` | tenant | 73 | 73 | OK |
| 70 | `public.backup_drive_configs` | `public.backup_drive_configs` | tenant | 1 | 1 | OK |
| 71 | `public.backup_file_records` | `public.backup_file_records` | tenant | 42.607 | 42.607 | OK |
| 72 | `public.backup_jobs` | `public.backup_jobs` | tenant | 26 | 26 | OK |
| 73 | `public.backup_manifests` | `public.backup_manifests` | tenant | 26 | 26 | OK |
| 74 | `public.bot_auto_replies` | `public.bot_auto_replies` | tenant | 3 | 3 | OK |
| 75 | `public.cable_maintenance_logs` | `public.cable_maintenance_logs` | tenant | 0 | 0 | OK |
| 76 | `public.cable_routes` | `public.cable_routes` | tenant | 186 | 186 | OK |
| 77 | `public.cashiers` | `public.cashiers` | tenant | 1 | 1 | OK |
| 78 | `public.chatbot_logs` | `public.chatbot_logs` | tenant | 618 | 618 | OK |
| 79 | `public.collector_assignments` | `public.collector_assignments` | tenant | 0 | 0 | OK |
| 80 | `public.collector_coverage_areas` | `public.collector_coverage_areas` | tenant | 45 | 45 | OK |
| 81 | `public.collector_monthly_summary` | `public.collector_monthly_summary` | tenant | 0 | 0 | OK |
| 82 | `public.collector_payment_requests` | `public.collector_payment_requests` | tenant | 373 | 373 | OK |
| 83 | `public.collector_payments` | `public.collector_payments` | tenant | 2.188 | 2.188 | OK |
| 84 | `public.collector_remittances` | `public.collector_remittances` | tenant | 202 | 202 | OK |
| 85 | `public.collectors` | `public.collectors` | tenant | 12 | 12 | OK |
| 86 | `public.coverage_areas` | `public.coverage_areas` | tenant | 23 | 23 | OK |
| 87 | `public.customer_connections` | `public.customer_connections` | tenant | 9 | 9 | OK |
| 88 | `public.customer_docs` | `public.customer_docs` | tenant | 0 | 0 | OK |
| 89 | `public.customer_registration_drafts` | `public.customer_registration_drafts` | tenant | 0 | 0 | OK |
| 90 | `public.customer_usage` | `public.customer_usage` | tenant | 3.569 | 3.569 | OK |
| 91 | `public.customers` | `public.customers` | tenant | 480 | 480 | OK |
| 92 | `public.device_metrics_history` | `public.device_metrics_history` | tenant | 0 | 0 | OK |
| 93 | `public.digital_signature_audit_logs` | `public.digital_signature_audit_logs` | tenant | 25 | 25 | OK |
| 94 | `public.digital_signature_certificates` | `public.digital_signature_certificates` | tenant | 2 | 2 | OK |
| 95 | `public.digital_signature_documents` | `public.digital_signature_documents` | tenant | 16 | 16 | OK |
| 96 | `public.digital_signature_providers` | `public.digital_signature_providers` | tenant | 7 | 7 | OK |
| 97 | `public.digital_signature_records` | `public.digital_signature_records` | tenant | 16 | 16 | OK |
| 98 | `public.digital_signature_timestamps` | `public.digital_signature_timestamps` | tenant | 29 | 29 | OK |
| 99 | `public.digital_signature_validations` | `public.digital_signature_validations` | tenant | 16 | 16 | OK |
| 100 | `public.downtime_logs` | `public.downtime_logs` | tenant | 4.219 | 4.219 | OK |
| 101 | `public.email_log` | `public.email_log` | tenant | 4 | 4 | OK |
| 102 | `public.email_otps` | `public.email_otps` | tenant | 2 | 2 | OK |
| 103 | `public.email_settings` | `public.email_settings` | tenant | 1 | 1 | OK |
| 104 | `public.employee_faces` | `public.employee_faces` | tenant | 1 | 1 | OK |
| 105 | `public.expenses` | `public.expenses` | tenant | 2.452 | 2.452 | OK |
| 106 | `public.fcm_audit_logs` | `public.fcm_audit_logs` | tenant | 54 | 54 | OK |
| 107 | `public.fcm_devices` | `public.fcm_devices` | tenant | 14 | 14 | OK |
| 108 | `public.fcm_notification_batches` | `public.fcm_notification_batches` | tenant | 207 | 207 | OK |
| 109 | `public.fcm_notification_logs` | `public.fcm_notification_logs` | tenant | 1.392 | 1.392 | OK |
| 110 | `public.finance_account_snapshots` | `public.finance_account_snapshots` | tenant | 0 | 0 | OK |
| 111 | `public.finance_accounts` | `public.finance_accounts` | tenant | 1 | 1 | OK |
| 112 | `public.fo_cable_segments` | `public.fo_cable_segments` | tenant | 43 | 43 | OK |
| 113 | `public.fo_cables` | `public.fo_cables` | tenant | 43 | 43 | OK |
| 114 | `public.fo_closures` | `public.fo_closures` | tenant | 0 | 0 | OK |
| 115 | `public.fo_cores` | `public.fo_cores` | tenant | 24 | 24 | OK |
| 116 | `public.fo_customer_links` | `public.fo_customer_links` | tenant | 0 | 0 | OK |
| 117 | `public.fo_outage_impacts` | `public.fo_outage_impacts` | tenant | 0 | 0 | OK |
| 118 | `public.fo_outages` | `public.fo_outages` | tenant | 0 | 0 | OK |
| 119 | `public.fo_splices` | `public.fo_splices` | tenant | 0 | 0 | OK |
| 120 | `public.fo_splitter_ports` | `public.fo_splitter_ports` | tenant | 0 | 0 | OK |
| 121 | `public.fo_splitters` | `public.fo_splitters` | tenant | 0 | 0 | OK |
| 122 | `public.gold_inventory` | `public.gold_inventory` | tenant | 15 | 15 | OK |
| 123 | `public.gold_prices` | `public.gold_prices` | tenant | 1 | 1 | OK |
| 124 | `public.gold_prices_multi` | `public.gold_prices_multi` | tenant | 3 | 3 | OK |
| 125 | `public.hotspot_users_cache` | `public.hotspot_users_cache` | tenant | 273 | 273 | OK |
| 126 | `public.hris_settings` | `public.hris_settings` | tenant | 7 | 7 | OK |
| 127 | `public.installation_job_status_history` | `public.installation_job_status_history` | tenant | 2 | 2 | OK |
| 128 | `public.installation_jobs` | `public.installation_jobs` | tenant | 0 | 0 | OK |
| 129 | `public.inventory_categories` | `public.inventory_categories` | tenant | 8 | 8 | OK |
| 130 | `public.inventory_items` | `public.inventory_items` | tenant | 0 | 0 | OK |
| 131 | `public.inventory_logs` | `public.inventory_logs` | tenant | 0 | 0 | OK |
| 132 | `public.inventory_mutations` | `public.inventory_mutations` | tenant | 0 | 0 | OK |
| 133 | `public.invoice_signatures` | `public.invoice_signatures` | tenant | 4 | 4 | OK |
| 134 | `public.invoices` | `public.invoices` | tenant | 3.658 | 3.658 | OK |
| 135 | `public.isolir_page_views` | `public.isolir_page_views` | tenant | 12 | 12 | OK |
| 136 | `public.isolir_stage` | `public.isolir_stage` | tenant | 0 | 0 | OK |
| 137 | `public.live_chats` | `public.live_chats` | tenant | 5 | 5 | OK |
| 138 | `public.megadata_migration_config` | `public.megadata_migration_config` | tenant | 1 | 1 | OK |
| 139 | `public.megadata_migration_history` | `public.megadata_migration_history` | tenant | 4 | 4 | OK |
| 140 | `public.metro_sources` | `public.metro_sources` | tenant | 1 | 1 | OK |
| 141 | `public.migrations` | `public.migrations` | global | 94 | 94 | OK (tabel global sudah berisi 94 baris; baris dengan kunci sama dipertahankan) |
| 142 | `public.mikrotik_interface_peaks` | `public.mikrotik_interface_peaks` | tenant | 16 | 16 | OK |
| 143 | `public.mikrotik_provisioning_jobs` | `public.mikrotik_provisioning_jobs` | tenant | 0 | 0 | OK |
| 144 | `public.mikrotik_users_cache` | `public.mikrotik_users_cache` | tenant | 464 | 464 | OK |
| 145 | `public.monitoring_alert_rules` | `public.monitoring_alert_rules` | tenant | 10 | 10 | OK |
| 146 | `public.monitoring_alerts` | `public.monitoring_alerts` | tenant | 12 | 12 | OK |
| 147 | `public.monitoring_archives` | `public.monitoring_archives` | tenant | 0 | 0 | OK |
| 148 | `public.monitoring_runtime_flags` | `public.monitoring_runtime_flags` | tenant | 1 | 1 | OK |
| 149 | `public.monitors` | `public.monitors` | tenant | 4 | 4 | OK |
| 150 | `public.monthly_summary` | `public.monthly_summary` | tenant | 5 | 5 | OK |
| 151 | `public.network_segments` | `public.network_segments` | tenant | 0 | 0 | OK |
| 152 | `public.noc_account_permissions` | `public.noc_account_permissions` | tenant | 26 | 26 | OK |
| 153 | `public.noc_accounts` | `public.noc_accounts` | tenant | 1 | 1 | OK |
| 154 | `public.noc_admin_permissions` | `public.noc_admin_permissions` | tenant | 0 | 0 | OK |
| 155 | `public.noc_alert_rules` | `public.noc_alert_rules` | tenant | 7 | 7 | OK |
| 156 | `public.noc_alerts` | `public.noc_alerts` | tenant | 730 | 730 | OK |
| 157 | `public.noc_audit_logs` | `public.noc_audit_logs` | tenant | 4 | 4 | OK |
| 158 | `public.noc_device_commands` | `public.noc_device_commands` | tenant | 0 | 0 | OK |
| 159 | `public.noc_device_credentials` | `public.noc_device_credentials` | tenant | 0 | 0 | OK |
| 160 | `public.noc_device_status` | `public.noc_device_status` | tenant | 9 | 9 | OK |
| 161 | `public.noc_devices` | `public.noc_devices` | tenant | 9 | 9 | OK |
| 162 | `public.noc_incident_comments` | `public.noc_incident_comments` | tenant | 0 | 0 | OK |
| 163 | `public.noc_incident_customers` | `public.noc_incident_customers` | tenant | 0 | 0 | OK |
| 164 | `public.noc_incident_devices` | `public.noc_incident_devices` | tenant | 0 | 0 | OK |
| 165 | `public.noc_incidents` | `public.noc_incidents` | tenant | 0 | 0 | OK |
| 166 | `public.noc_interface_metrics` | `public.noc_interface_metrics` | tenant | 536 | 536 | OK |
| 167 | `public.noc_maintenances` | `public.noc_maintenances` | tenant | 0 | 0 | OK |
| 168 | `public.noc_network_targets` | `public.noc_network_targets` | tenant | 1 | 1 | OK |
| 169 | `public.noc_permissions` | `public.noc_permissions` | global | 28 | 28 | OK (tabel global sudah berisi 28 baris; baris dengan kunci sama dipertahankan) |
| 170 | `public.noc_role_permissions` | `public.noc_role_permissions` | tenant | 82 | 82 | OK |
| 171 | `public.noc_shift_handovers` | `public.noc_shift_handovers` | tenant | 0 | 0 | OK |
| 172 | `public.noc_topology_connections` | `public.noc_topology_connections` | tenant | 1 | 1 | OK |
| 173 | `public.noc_topology_nodes` | `public.noc_topology_nodes` | tenant | 2 | 2 | OK |
| 174 | `public.noc_worker_state` | `public.noc_worker_state` | tenant | 1 | 1 | OK |
| 175 | `public.oauth_login_logs` | `public.oauth_login_logs` | tenant | 13 | 13 | OK |
| 176 | `public.odp_connections` | `public.odp_connections` | tenant | 55 | 55 | OK |
| 177 | `public.odp_splicing` | `public.odp_splicing` | tenant | 0 | 0 | OK |
| 178 | `public.odps` | `public.odps` | tenant | 56 | 56 | OK |
| 179 | `public.olt_alarm_events` | `public.olt_alarm_events` | tenant | 52 | 52 | OK |
| 180 | `public.olt_devices` | `public.olt_devices` | tenant | 0 | 0 | OK |
| 181 | `public.olt_onu_state` | `public.olt_onu_state` | tenant | 448 | 448 | OK |
| 182 | `public.olt_onus` | `public.olt_onus` | tenant | 448 | 448 | OK |
| 183 | `public.olt_poll_status` | `public.olt_poll_status` | tenant | 5 | 5 | OK |
| 184 | `public.olt_pon_events` | `public.olt_pon_events` | tenant | 0 | 0 | OK |
| 185 | `public.olt_pon_traffic_peaks` | `public.olt_pon_traffic_peaks` | tenant | 59 | 59 | OK |
| 186 | `public.olt_port_aliases` | `public.olt_port_aliases` | tenant | 0 | 0 | OK |
| 187 | `public.olts` | `public.olts` | tenant | 5 | 5 | OK |
| 188 | `public.onu_devices` | `public.onu_devices` | tenant | 3 | 3 | OK |
| 189 | `public.other_incomes` | `public.other_incomes` | tenant | 0 | 0 | OK |
| 190 | `public.package_mutations` | `public.package_mutations` | tenant | 0 | 0 | OK |
| 191 | `public.packages` | `public.packages` | tenant | 92 | 92 | OK |
| 192 | `public.payment_confirmations` | `public.payment_confirmations` | tenant | 3 | 3 | OK |
| 193 | `public.payment_gateway_transactions` | `public.payment_gateway_transactions` | tenant | 350 | 350 | OK |
| 194 | `public.payments` | `public.payments` | tenant | 2.861 | 2.861 | OK |
| 195 | `public.payrolls` | `public.payrolls` | tenant | 0 | 0 | OK |
| 196 | `public.poles` | `public.poles` | tenant | 0 | 0 | OK |
| 197 | `public.pppoe_downtime_meta` | `public.pppoe_downtime_meta` | tenant | 3 | 3 | OK |
| 198 | `public.pppoe_downtime_monthly` | `public.pppoe_downtime_monthly` | tenant | 0 | 0 | OK |
| 199 | `public.pppoe_downtime_state` | `public.pppoe_downtime_state` | tenant | 429 | 429 | OK |
| 200 | `public.products` | `public.products` | tenant | 1 | 1 | OK |
| 201 | `public.provisioning_tokens` | `public.provisioning_tokens` | tenant | 0 | 0 | OK |
| 202 | `public.push_templates` | `public.push_templates` | tenant | 9 | 9 | OK |
| 203 | `public.recovery_jobs` | `public.recovery_jobs` | tenant | 0 | 0 | OK |
| 204 | `public.registration_form_archive` | `public.registration_form_archive` | tenant | 21 | 21 | OK |
| 205 | `public.registration_signatures` | `public.registration_signatures` | tenant | 17 | 17 | OK |
| 206 | `public.routers` | `public.routers` | tenant | 2 | 2 | OK |
| 207 | `public.schedules` | `public.schedules` | tenant | 0 | 0 | OK |
| 208 | `public.security_auth_events` | `public.security_auth_events` | tenant | 201 | 201 | OK |
| 209 | `public.security_ip_whitelist` | `public.security_ip_whitelist` | tenant | 1 | 1 | OK |
| 210 | `public.security_ip_whitelist_history` | `public.security_ip_whitelist_history` | tenant | 3 | 3 | OK |
| 211 | `public.security_lockouts` | `public.security_lockouts` | tenant | 1 | 1 | OK |
| 212 | `public.security_rate_counters` | `public.security_rate_counters` | global | 0 | 0 | OK |
| 213 | `public.security_used_captcha_tokens` | `public.security_used_captcha_tokens` | global | 0 | 0 | OK |
| 214 | `public.service_health_checks` | `public.service_health_checks` | tenant | 9 | 9 | OK |
| 215 | `public.service_requests` | `public.service_requests` | tenant | 0 | 0 | OK |
| 216 | `public.subscriber_vouchers` | `public.subscriber_vouchers` | tenant | 3 | 3 | OK |
| 217 | `public.technician_activities` | `public.technician_activities` | tenant | 617 | 617 | OK |
| 218 | `public.technician_coverage_areas` | `public.technician_coverage_areas` | tenant | 47 | 47 | OK |
| 219 | `public.technician_psb_submissions` | `public.technician_psb_submissions` | tenant | 8 | 8 | OK |
| 220 | `public.technician_sessions` | `public.technician_sessions` | tenant | 108 | 108 | OK |
| 221 | `public.technicians` | `public.technicians` | tenant | 4 | 4 | OK |
| 222 | `public.telegram_sessions` | `public.telegram_sessions` | tenant | 0 | 0 | OK |
| 223 | `public.telegram_users` | `public.telegram_users` | tenant | 0 | 0 | OK |
| 224 | `public.transactions` | `public.transactions` | tenant | 3.222 | 3.222 | OK |
| 225 | `public.user_oauth_accounts` | `public.user_oauth_accounts` | tenant | 2 | 2 | OK |
| 226 | `public.users` | `public.users` | tenant | 1 | 1 | OK |
| 227 | `public.verified_emails` | `public.verified_emails` | tenant | 2 | 2 | OK |
| 228 | `public.voucher_customers` | `public.voucher_customers` | tenant | 2 | 2 | OK |
| 229 | `public.voucher_delivery_logs` | `public.voucher_delivery_logs` | tenant | 1 | 1 | OK |
| 230 | `public.voucher_generation_settings` | `public.voucher_generation_settings` | tenant | 6 | 6 | OK |
| 231 | `public.voucher_issued` | `public.voucher_issued` | tenant | 1 | 1 | OK |
| 232 | `public.voucher_online_settings` | `public.voucher_online_settings` | tenant | 6 | 6 | OK |
| 233 | `public.voucher_pricing` | `public.voucher_pricing` | tenant | 20 | 20 | OK |
| 234 | `public.voucher_purchases` | `public.voucher_purchases` | tenant | 2 | 2 | OK |
| 235 | `public.voucher_status_history` | `public.voucher_status_history` | tenant | 6 | 6 | OK |
| 236 | `public.voucher_transactions` | `public.voucher_transactions` | tenant | 2 | 2 | OK |
| 237 | `public.wa_broadcast_batches` | `public.wa_broadcast_batches` | tenant | 0 | 0 | OK |
| 238 | `public.wa_event_log` | `public.wa_event_log` | tenant | 9.359 | 9.359 | OK |
| 239 | `public.wa_outbound_attempts` | `public.wa_outbound_attempts` | tenant | 563 | 563 | OK |
| 240 | `public.wa_outbound_messages` | `public.wa_outbound_messages` | tenant | 563 | 563 | OK |
| 241 | `public.wa_session_events` | `public.wa_session_events` | tenant | 500 | 500 | OK |
| 242 | `public.wallet_ledger` | `public.wallet_ledger` | tenant | 45 | 45 | OK |
| 243 | `public.web_settings` | `public.web_settings` | tenant | 1 | 1 | OK |
| 244 | `public.whatsapp_templates` | `public.whatsapp_templates` | tenant | 19 | 19 | OK |
| 245 | `public.wireguard_peers` | `public.wireguard_peers` | tenant | 2 | 2 | OK |

Tabel PostgreSQL tanpa sumber SQLite (tabel platform SaaS, tidak diimpor): `public.saas_audit_logs`, `public.saas_auth_tokens`, `public.saas_invoices`, `public.saas_payment_logs`, `public.saas_plans`, `public.saas_platform_settings`, `public.saas_superadmins`, `public.schema_migrations`, `public.tenant_domains`, `public.tenant_settings`, `public.tenants`, `public.user_sessions`.

