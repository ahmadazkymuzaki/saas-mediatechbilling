# Laporan Generator Skema PostgreSQL

Dihasilkan: 2026-12-19T14:17:28.137Z dari `data` (read-only).

Tabel: public 212 · gis 17 · logs 15 · **total 244** · index 283 · CHECK 62 · FK 101 · trigger 22

## Kolom TEXT bernama tanggal → TIMESTAMPTZ (120)

Seluruh isi kolom terbukti tanggal valid.

- public.acs_audit_log.created_at (482 nilai, fmt space)
- public.acsl_audit.changed_at (456 nilai, fmt iso)
- public.acsl_audit.checked_at (456 nilai, fmt iso)
- public.acsl_audit_history.created_at (1217 nilai, fmt iso)
- public.acsl_device.synced_at (410 nilai, fmt iso)
- public.acsl_link.linked_at (388 nilai, fmt space)
- public.acsl_link_history.created_at (390 nilai, fmt space)
- public.acsl_move.sent_at (1 nilai, fmt iso)
- public.acsl_net.updated_at (410 nilai, fmt iso)
- public.acsl_pending.sent_at (0 nilai, fmt space)
- public.acsl_sync_log.started_at (200 nilai, fmt iso)
- public.acsl_sync_log.finished_at (200 nilai, fmt iso)
- public.acsl_wifi.password_at (0 nilai, fmt space)
- public.acsl_wifi.updated_at (459 nilai, fmt iso)
- public.admins.two_factor_updated_at (0 nilai, fmt space)
- public.attendance_face_checks.created_at (1 nilai, fmt space)
- public.backup_audit_logs.created_at (73 nilai, fmt space)
- public.backup_drive_configs.last_verified_at (1 nilai, fmt space)
- public.backup_drive_configs.updated_at (1 nilai, fmt space)
- public.backup_file_records.created_at (42607 nilai, fmt space)
- public.backup_jobs.started_at (26 nilai, fmt space)
- public.backup_jobs.completed_at (26 nilai, fmt space)
- public.backup_jobs.created_at (26 nilai, fmt space)
- public.backup_manifests.backup_timestamp (26 nilai, fmt space)
- public.backup_manifests.created_at (26 nilai, fmt space)
- public.customer_connections.last_at (0 nilai, fmt space)
- public.customer_connections.created_at (9 nilai, fmt iso)
- public.digital_signature_records.claimed_signing_time (16 nilai, fmt iso)
- public.digital_signature_records.trusted_signing_time (16 nilai, fmt iso)
- public.digital_signature_timestamps.gen_time (29 nilai, fmt iso)
- public.employee_faces.updated_at (1 nilai, fmt space)
- public.gold_inventory.purchase_date (15 nilai, fmt date)
- public.invoice_signatures.created_at (4 nilai, fmt space)
- public.isolir_page_views.first_at (12 nilai, fmt iso)
- public.isolir_page_views.last_at (12 nilai, fmt iso)
- public.isolir_stage.blocked_at (0 nilai, fmt space)
- public.noc_accounts.two_factor_updated_at (0 nilai, fmt space)
- public.oauth_login_logs.created_at (13 nilai, fmt space)
- public.olt_alarm_events.acknowledged_at (0 nilai, fmt space)
- public.olt_alarm_events.first_detected_at (52 nilai, fmt iso)
- public.olt_alarm_events.last_detected_at (52 nilai, fmt iso)
- public.olt_alarm_events.resolved_at (40 nilai, fmt iso)
- public.olt_alarm_events.wa_notified_at (0 nilai, fmt space)
- public.olt_onu_state.first_seen_at (448 nilai, fmt iso)
- public.olt_onu_state.status_since (448 nilai, fmt iso)
- public.olt_onu_state.last_seen_at (448 nilai, fmt iso)
- public.olt_onu_state.last_online_at (446 nilai, fmt iso)
- public.olt_onu_state.last_disconnect_at (17 nilai, fmt iso)
- public.olt_onus.stale_since (0 nilai, fmt space)
- public.olt_poll_status.last_poll_at (5 nilai, fmt iso)
- public.olt_poll_status.last_success_at (5 nilai, fmt iso)
- public.olt_pon_events.started_at (0 nilai, fmt space)
- public.olt_pon_events.resolved_at (0 nilai, fmt space)
- public.olt_pon_traffic_peaks.max_up_at (58 nilai, fmt iso)
- public.olt_pon_traffic_peaks.max_down_at (58 nilai, fmt iso)
- public.olt_pon_traffic_peaks.updated_at (58 nilai, fmt iso)
- public.pppoe_downtime_monthly.created_at (0 nilai, fmt space)
- public.pppoe_downtime_state.seen_at (429 nilai, fmt space)
- public.recovery_jobs.started_at (0 nilai, fmt space)
- public.recovery_jobs.completed_at (0 nilai, fmt space)
- public.recovery_jobs.created_at (0 nilai, fmt space)
- public.registration_signatures.signed_at (17 nilai, fmt space)
- public.security_auth_events.timestamp_wib (201 nilai, fmt space)
- public.security_ip_whitelist.expires_at (0 nilai, fmt space)
- public.security_ip_whitelist.created_at (1 nilai, fmt space)
- public.security_ip_whitelist.updated_at (1 nilai, fmt space)
- public.security_ip_whitelist_history.created_at (3 nilai, fmt space)
- public.security_lockouts.locked_at (1 nilai, fmt space)
- public.security_lockouts.expires_at (1 nilai, fmt space)
- public.security_lockouts.unlocked_at (0 nilai, fmt space)
- public.user_oauth_accounts.linked_at (2 nilai, fmt space)
- public.user_oauth_accounts.last_login_at (1 nilai, fmt space)
- public.user_oauth_accounts.created_at (2 nilai, fmt space)
- public.user_oauth_accounts.updated_at (2 nilai, fmt space)
- public.verified_emails.verified_at (2 nilai, fmt iso)
- public.wa_broadcast_batches.created_at (0 nilai, fmt space)
- public.wa_outbound_attempts.started_at (563 nilai, fmt iso)
- public.wa_outbound_attempts.finished_at (563 nilai, fmt iso)
- public.wa_outbound_messages.created_at (563 nilai, fmt iso)
- public.wa_outbound_messages.updated_at (563 nilai, fmt iso)
- public.wa_outbound_messages.sent_at (536 nilai, fmt iso)
- public.wa_outbound_messages.server_ack_at (474 nilai, fmt iso)
- public.wa_outbound_messages.delivered_at (404 nilai, fmt iso)
- public.wa_outbound_messages.read_at (316 nilai, fmt iso)
- public.wa_session_events.created_at (500 nilai, fmt iso)
- gis.gis_access_tokens.expires_at (6 nilai, fmt space)
- gis.gis_access_tokens.revoked_at (2 nilai, fmt space)
- gis.gis_access_tokens.last_used_at (6 nilai, fmt space)
- gis.gis_access_tokens.created_at (6 nilai, fmt space)
- gis.gis_audit_logs.created_at (560 nilai, fmt space)
- gis.gis_export_batches.created_at (1 nilai, fmt space)
- gis.gis_export_batches.completed_at (1 nilai, fmt space)
- gis.gis_external_mappings.last_synced_at (0 nilai, fmt space)
- gis.gis_external_mappings.created_at (0 nilai, fmt space)
- gis.gis_external_mappings.updated_at (0 nilai, fmt space)
- gis.gis_feature_relations.created_at (87 nilai, fmt space)
- gis.gis_features.created_at (498 nilai, fmt space)
- gis.gis_features.updated_at (498 nilai, fmt space)
- gis.gis_features.deleted_at (0 nilai, fmt space)
- gis.gis_geometries.created_at (498 nilai, fmt space)
- gis.gis_geometries.updated_at (498 nilai, fmt space)
- gis.gis_import_batches.created_at (0 nilai, fmt space)
- gis.gis_import_batches.completed_at (0 nilai, fmt space)
- gis.gis_layers.created_at (11 nilai, fmt space)
- gis.gis_layers.updated_at (11 nilai, fmt space)
- gis.gis_permission_overrides.updated_at (0 nilai, fmt space)
- gis.gis_sync_conflicts.resolved_at (0 nilai, fmt space)
- gis.gis_sync_conflicts.created_at (0 nilai, fmt space)
- gis.gis_sync_connections.last_success_at (0 nilai, fmt space)
- gis.gis_sync_connections.created_at (0 nilai, fmt space)
- gis.gis_sync_connections.updated_at (0 nilai, fmt space)
- gis.gis_sync_jobs.available_at (0 nilai, fmt space)
- gis.gis_sync_jobs.locked_at (0 nilai, fmt space)
- gis.gis_sync_jobs.completed_at (0 nilai, fmt space)
- gis.gis_sync_jobs.created_at (0 nilai, fmt space)
- gis.gis_sync_logs.created_at (0 nilai, fmt space)
- gis.gis_tombstones.deleted_at (0 nilai, fmt space)
- logs.olt_onu_events.occurred_at (135 nilai, fmt iso)
- logs.olt_system_events.occurred_at (92 nilai, fmt iso)
- logs.olt_traffic_history.recorded_at (784 nilai, fmt iso)

## Kolom tanggal yang tetap TEXT (1)

Isi tidak seluruhnya tanggal, atau tabel kosong tanpa bukti.

- public.olt_pon_traffic_peaks.period_date (TEXT): 21 nilai bukan tanggal, contoh ["ALL","ALL","ALL"]

## Kolom tanggal dengan format campuran (4)

Disimpan sebagai TIMESTAMPTZ; keluaran memakai format dominan.

- public.customer_usage.last_updated: {"space":3156,"iso":413,"minute":0,"date":0,"bad":0} → output fmt:space
- public.customers.join_date: {"space":457,"iso":0,"minute":0,"date":23,"bad":0} → output fmt:space
- public.invoices.payment_date: {"space":2151,"iso":1187,"minute":0,"date":0,"bad":0} → output fmt:space
- public.technician_sessions.expires_at: {"space":13,"iso":95,"minute":0,"date":0,"bad":0} → output fmt:iso

## Kolom numerik → TEXT/NUMERIC (isi tidak cocok tipe) (2)

- public.customers.onu_index (INTEGER): 405 nilai non-angka, contoh ["0/2:12","0/1:24","0/1:36"]
- public.transactions.admin_id (INTEGER): 25 nilai non-angka, contoh ["muzaki","ngizatun","ngizatun"]

## Angka tersimpan sebagai teks (dikonversi saat import) (0)

_Tidak ada._

## Default yang dibuang (0)

_Tidak ada._

## FK yang tidak dibuat (1)

- public.voucher_purchases(payment_transaction_id text) → public.payment_gateway_transactions(id): tipe kolom berbeda

## CHECK yang tidak diport (0)

_Tidak ada._

## Index yang tidak diport (0)

_Tidak ada._

## Tabel tanpa PK (0)

_Tidak ada._

## Trigger (22)

- update_agents_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_cable_routes_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_cashiers_updated_at: updated_at = datetime('now', '+7 hours') → trg_touch_column(wib, ts)
- update_collector_assignments_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_collector_payments_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_collectors_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_customers_updated_at: updated_at = datetime('now', '+7 hours') → trg_touch_column(wib, ts)
- update_installation_jobs_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_invoices_updated_at: updated_at = datetime('now', '+7 hours') → trg_touch_column(wib, ts)
- update_monthly_summary_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_network_segments_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_odp_connections_updated_at: updated_at = datetime('now', '+7 hours') → trg_touch_column(wib, ts)
- update_odp_used_ports_change: dipindah ke trg_odp_used_ports_change()
- update_odp_used_ports_delete: dipindah ke trg_odp_used_ports_delete()
- update_odp_used_ports_insert: dipindah ke trg_odp_used_ports_insert()
- update_odps_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_poles_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_technicians_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_voucher_generation_settings_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_voucher_online_settings_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_voucher_purchases_updated_at: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
- update_whatsapp_templates_time: updated_at = CURRENT_TIMESTAMP → trg_touch_column(utc, ts)
