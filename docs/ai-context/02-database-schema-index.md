# 02 — Skema Database PostgreSQL (Indeks)

Baca sebelum: menulis/mengubah query, menambah tabel atau kolom, menulis migrasi, men-debug "0 baris / tenant_id NULL".
Tabel disebut dengan nama sebenarnya; daftar lengkap & mutakhir ada di blok otomatis di bawah (`npm run ai:map`).

## 1. Sumber kebenaran & cara menjalankan

- Skema hidup di `migrations/postgres/NNN_*.sql` (urut nomor). Runner: `npm run db:migrate` (`scripts/pg/migrate.js`; `--status` untuk melihat). Memakai `DATABASE_URL` (role **owner**), bukan role runtime. Tercatat di `public.schema_migrations` + checksum, dijaga advisory lock.
- **File migrasi yang sudah diterapkan tidak boleh diubah** (checksum beda → runner GAGAL). Perubahan = file baru bernomor berikutnya.
- Saat boot server mode SaaS migrasi yang tertunda dijalankan otomatis (`PG_AUTO_MIGRATE=false` mematikan; wizard `/setup` untuk instalasi pertama: `services/saas/setupMode.js`, `setupWizard.js`).
- `migrations/postgres/schema-manifest.json` = snapshot kolom/tipe tabel hasil `npm run db:generate-schema` (turunan dari skema SQLite lama). Dipakai test (`tests/saas/pg-schema-and-rls.test.js`) dan oleh generator indeks. Tabel yang dibuat **langsung** di migrasi 002/011/014 (tabel `saas_*`, `tenants`, …) tidak ada di manifest tetapi tetap terdeteksi dari `CREATE TABLE`.
- Tiga schema, `search_path=public,gis,logs`, zona waktu sesi UTC. Role runtime `mediatech_app` (NOSUPERUSER NOBYPASSRLS, tanpa DDL; dibuat `npm run db:create-app-role`, hak diberikan migrasi 009 termasuk `ALTER DEFAULT PRIVILEGES` untuk tabel baru).

| Schema | Isi |
|---|---|
| `public` | Data bisnis ISP + tabel platform SaaS (`tenants`, `saas_*`, `tenant_settings`, `user_sessions`) |
| `gis` | Peta/GIS: fitur, geometri, layer, sinkron, token akses. Indeks spasial `idx_gis_rtree_bbox` = **GiST** pada `box(point(min_lng,min_lat), point(max_lng,max_lat))` di `gis.gis_feature_rtree` (bukan PostGIS) — migrasi 006 |
| `logs` | Log/riwayat besar (audit, aktivitas, login, histori trafik MikroTik/OLT/AP, snapshot NOC) — migrasi 007 |

## 2. Tenant-scoped vs platform-global

**Tenant-scoped** (mayoritas): kolom
`tenant_id UUID NOT NULL DEFAULT public.app_current_tenant_id() REFERENCES public.tenants(id)`, keunikan komposit `UNIQUE (tenant_id, <kolom>)`, indeks diawali `tenant_id`. Migrasi 008 mengaktifkan `ENABLE` + `FORCE ROW LEVEL SECURITY` dan policy `tenant_isolation`:
`tenant_id = app_current_tenant_id() OR app_bypass_rls()` (USING dan WITH CHECK). `FORCE` membuat owner tabel ikut terikat. Tabel singleton lama (`CHECK id = 1`) kini satu baris **per tenant** (PK `(tenant_id, id)`, migrasi 012) — `ON CONFLICT (tenant_id, id)`.

**Platform-global / khusus platform** (kebijakan sesuai migrasi 008/011/014):
- `tenants` — policy `tenant_self`: tenant hanya melihat barisnya; tulis hanya platform.
- `saas_plans` — `plans_read` (SELECT terbuka, dipakai halaman harga publik) + `plans_write` (hanya platform).
- `platform_only` (hanya `app_bypass_rls()`): `saas_superadmins`, `saas_audit_logs`, `saas_auth_tokens`, `saas_platform_settings`, `saas_coupons`, `saas_coupon_redemptions`, `saas_announcements`, `saas_broadcasts`, `saas_broadcast_recipients`, `saas_db_backups`, `saas_update_runs`. Sebagian punya kolom `tenant_id` (referensi saja), tetapi **bukan** `tenant_isolation` — tenant tidak boleh membacanya langsung.
- `tenant_isolation` pada tabel platform yang memang dibuka untuk workspace: `tenant_domains`, `tenant_settings`, `saas_invoices`, `saas_payment_logs`, `saas_support_tickets`, `saas_ticket_messages`.
- `user_sessions` — tanpa `tenant_id`; pengikatan sesi ke tenant dilakukan aplikasi (`session.tenantId`, lihat `01`).
- Tanpa `tenant_id` dan tanpa RLS tenant (jangan simpan data ISP di sini): `migrations`, `noc_permissions`, `security_rate_counters`, `security_used_captcha_tokens`, `gis.gis_meta` (lihat blok otomatis).

Akibat praktis:
1. Query tenant **tanpa** konteks tenant = 0 baris (fail-closed); INSERT gagal karena `tenant_id` NULL. Jangan "memperbaiki" dengan `runAsPlatform` di rute tenant.
2. Lintas-tenant (laporan platform, orkestrator) hanya via `runAsPlatform` (lihat `01-tenancy-auth-and-routing.md`).
3. Jangan `INSERT … tenant_id` manual dari input pengguna; biarkan `DEFAULT app_current_tenant_id()` mengisi dari konteks.
4. Tabel baru dengan `tenant_id` **tidak otomatis** ber-RLS (blok 008 sudah terapkan sekali). Sertakan `ENABLE/FORCE ROW LEVEL SECURITY` + policy sendiri di migrasinya (contoh pola: akhir `014_superadmin_control_plane.sql`).

## 3. Konvensi tipe & data

- `DATETIME` lama → `TIMESTAMPTZ`. `pgPool` mengembalikan timestamp sebagai **string** sesuai format kolom (default `'YYYY-MM-DD HH:MM:SS'`, UTC) agar kode lama tidak berubah; `int8`/`numeric` → `Number`; `date` → `'YYYY-MM-DD'`. Kolom bertanda WIB-naif: migrasi 013. Tanggal tampilan WIB (+7, tanpa DST).
- SQL baru: tulis native PostgreSQL (`$1,$2`, `ON CONFLICT … DO UPDATE`, `RETURNING`, `DISTINCT ON`, `GROUP BY` ketat — semua kolom non-agregat harus di GROUP BY). Placeholder `?` masih diterjemahkan, tetapi kode baru tidak boleh menambah sintaks SQLite (`datetime('now')`, `INSERT OR REPLACE`, `PRAGMA`, `AUTOINCREMENT`, …).
- DDL saat runtime ditolak untuk role aplikasi (`PG_ALLOW_RUNTIME_DDL`); `ALTER TABLE` "malas" dari kode lama dipindah ke migrasi 010.
- Settings & secret bukan di kolom biasa: `tenant_settings` (secret terenkripsi, lihat `01`).

## 4. Pola menambah migrasi (aman & idempotent)

1. Nama file berikutnya, mis. `017_<topik>.sql` (lihat nomor terakhir di blok otomatis di `04`). Komentar judul di baris pertama.
2. Hanya **menambah**: `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`; constraint dibungkus `DO $$ … EXCEPTION WHEN duplicate_object THEN NULL; END $$`. Tidak ada `DROP`/`TRUNCATE`/`DELETE` data tanpa persetujuan eksplisit; konversi tipe harus lossless.
3. Tabel tenant: sertakan `tenant_id` seperti §2, `UNIQUE (tenant_id, …)`, indeks berawalan `tenant_id`, lalu blok RLS `tenant_isolation`. Tabel platform: policy `platform_only`.
4. Tidak perlu `GRANT` (default privileges di 009 mencakup tabel/sequence baru milik owner).
5. Jalankan `npm run db:migrate` pada DB **uji/smoke** dulu (`npm run saas:smoke-db` membuat `<db>_smoke`), jalankan `npm run test:saas`, lalu `npm run ai:map`. **Jangan mengedit `schema-manifest.json` untuk tabel baru**: ia snapshot generator dan test `pg-schema-and-rls` mengunci jumlahnya (244 tabel); tabel baru terdeteksi dari `CREATE TABLE` di file migrasi.
6. Migrasi produksi destruktif: **minta persetujuan** (aturan CLAUDE.md). Jangan pernah mereset database.

## 5. Inventaris tabel (otomatis)

<!-- AUTO-GENERATED-START -->
> Dibuat otomatis oleh `npm run ai:map` dari `migrations/postgres/schema-manifest.json` + `CREATE TABLE` di file `.sql`. **Jangan edit manual.**

Total **265** tabel: `gis` 17 · `logs` 15 · `public` 233. Tenant-scoped (punya `tenant_id` + RLS): **250**. Tanpa kolom `tenant_id`: **15**.

Tanpa kolom `tenant_id` (platform-global / infrastruktur): `gis.gis_meta`, `public.migrations`, `public.noc_permissions`, `public.saas_announcements`, `public.saas_broadcasts`, `public.saas_coupons`, `public.saas_db_backups`, `public.saas_plans`, `public.saas_platform_settings`, `public.saas_superadmins`, `public.saas_update_runs`, `public.security_rate_counters`, `public.security_used_captcha_tokens`, `public.tenants`, `public.user_sessions`.

Penanda: `*` = tabel tanpa kolom `tenant_id`. Pengelompokan domain memakai aturan awalan nama di `DOMAIN_RULES` (scripts/update-ai-map.js); tabel baru yang tak cocok masuk "Lainnya".

| Domain | Jumlah | Tabel (public tanpa awalan schema) |
|---|---|---|
| Access point | 2 | `access_points`, `ap_snmp_peaks` |
| Akun, auth & keamanan | 15 | `admins`, `email_log`, `email_otps`, `email_settings`, `oauth_login_logs`, `security_auth_events`, `security_ip_whitelist`, `security_ip_whitelist_history`, `security_lockouts`, `security_rate_counters*`, `security_used_captcha_tokens*`, `technician_sessions`, `user_oauth_accounts`, `users`, `verified_emails` |
| APK builder & backup | 12 | `apk_build_artifacts`, `apk_build_audit_logs`, `apk_build_configs`, `apk_build_jobs`, `apk_firebase_configs_history`, `backup_audit_logs`, `backup_drive_configs`, `backup_file_records`, `backup_jobs`, `backup_manifests`, `provisioning_tokens`, `recovery_jobs` |
| Billing, invoice & keuangan | 18 | `expenses`, `finance_account_snapshots`, `finance_accounts`, `gold_inventory`, `gold_prices`, `gold_prices_multi`, `invoice_signatures`, `invoices`, `monthly_summary`, `other_incomes`, `package_mutations`, `packages`, `payment_confirmations`, `payment_gateway_transactions`, `payments`, `products`, `transactions`, `wallet_ledger` |
| Jaringan fiber (FNMS) | 17 | `cable_maintenance_logs`, `cable_routes`, `coverage_areas`, `fo_cable_segments`, `fo_cables`, `fo_closures`, `fo_cores`, `fo_customer_links`, `fo_outage_impacts`, `fo_outages`, `fo_splices`, `fo_splitter_ports`, `fo_splitters`, `odp_connections`, `odp_splicing`, `odps`, `poles` |
| Kolektor, kasir & agen | 16 | `agent_balance_requests`, `agent_balances`, `agent_monthly_payments`, `agent_notifications`, `agent_payments`, `agent_transactions`, `agent_voucher_sales`, `agents`, `cashiers`, `collector_assignments`, `collector_coverage_areas`, `collector_monthly_summary`, `collector_payment_requests`, `collector_payments`, `collector_remittances`, `collectors` |
| MikroTik, PPPoE & isolir | 13 | `downtime_logs`, `isolir_page_views`, `isolir_stage`, `metro_sources`, `mikrotik_interface_peaks`, `mikrotik_provisioning_jobs`, `mikrotik_users_cache`, `network_segments`, `pppoe_downtime_meta`, `pppoe_downtime_monthly`, `pppoe_downtime_state`, `routers`, `wireguard_peers` |
| NOC & monitoring | 30 | `device_metrics_history`, `monitoring_alert_rules`, `monitoring_alerts`, `monitoring_archives`, `monitoring_runtime_flags`, `monitors`, `noc_account_permissions`, `noc_accounts`, `noc_admin_permissions`, `noc_alert_rules`, `noc_alerts`, `noc_audit_logs`, `noc_device_commands`, `noc_device_credentials`, `noc_device_status`, `noc_devices`, `noc_incident_comments`, `noc_incident_customers`, `noc_incident_devices`, `noc_incidents`, `noc_interface_metrics`, `noc_maintenances`, `noc_network_targets`, `noc_permissions*`, `noc_role_permissions`, `noc_shift_handovers`, `noc_topology_connections`, `noc_topology_nodes`, `noc_worker_state`, `service_health_checks` |
| OLT, ONU & ACS (TR-069) | 25 | `acs_audit_log`, `acsl_alert`, `acsl_audit`, `acsl_audit_history`, `acsl_audit_run`, `acsl_device`, `acsl_interval`, `acsl_link`, `acsl_link_history`, `acsl_move`, `acsl_net`, `acsl_pending`, `acsl_sync_log`, `acsl_url`, `acsl_wifi`, `olt_alarm_events`, `olt_devices`, `olt_onu_state`, `olt_onus`, `olt_poll_status`, `olt_pon_events`, `olt_pon_traffic_peaks`, `olt_port_aliases`, `olts`, `onu_devices` |
| Pelanggan, PSB & instalasi | 13 | `customer_connections`, `customer_docs`, `customer_registration_drafts`, `customer_usage`, `customers`, `installation_job_status_history`, `installation_jobs`, `megadata_migration_config`, `megadata_migration_history`, `registration_form_archive`, `registration_signatures`, `service_requests`, `technician_psb_submissions` |
| SaaS platform (control plane, bukan data ISP) | 21 | `saas_announcements*`, `saas_audit_logs`, `saas_auth_tokens`, `saas_broadcast_recipients`, `saas_broadcasts*`, `saas_coupon_redemptions`, `saas_coupons*`, `saas_db_backups*`, `saas_invoices`, `saas_payment_logs`, `saas_plans*`, `saas_platform_settings*`, `saas_superadmins*`, `saas_support_tickets`, `saas_ticket_messages`, `saas_update_runs*`, `tenant_domains`, `tenant_migration_jobs`, `tenant_settings`, `tenants*`, `user_sessions*` |
| Tanda tangan digital (TTE) | 7 | `digital_signature_audit_logs`, `digital_signature_certificates`, `digital_signature_documents`, `digital_signature_providers`, `digital_signature_records`, `digital_signature_timestamps`, `digital_signature_validations` |
| Teknisi, HRIS & inventaris | 12 | `attendance_face_checks`, `attendances`, `employee_faces`, `hris_settings`, `inventory_categories`, `inventory_items`, `inventory_logs`, `inventory_mutations`, `payrolls`, `technician_activities`, `technician_coverage_areas`, `technicians` |
| Voucher & hotspot | 11 | `hotspot_users_cache`, `subscriber_vouchers`, `voucher_customers`, `voucher_delivery_logs`, `voucher_generation_settings`, `voucher_issued`, `voucher_online_settings`, `voucher_pricing`, `voucher_purchases`, `voucher_status_history`, `voucher_transactions` |
| WhatsApp, Telegram, FCM & bot | 17 | `bot_auto_replies`, `chatbot_logs`, `fcm_audit_logs`, `fcm_devices`, `fcm_notification_batches`, `fcm_notification_logs`, `live_chats`, `push_templates`, `schedules`, `telegram_sessions`, `telegram_users`, `wa_broadcast_batches`, `wa_event_log`, `wa_outbound_attempts`, `wa_outbound_messages`, `wa_session_events`, `whatsapp_templates` |
| Schema gis | 17 | `gis.gis_access_tokens`, `gis.gis_audit_logs`, `gis.gis_export_batches`, `gis.gis_external_mappings`, `gis.gis_feature_relations`, `gis.gis_feature_rtree`, `gis.gis_features`, `gis.gis_geometries`, `gis.gis_import_batches`, `gis.gis_layers`, `gis.gis_meta*`, `gis.gis_permission_overrides`, `gis.gis_sync_conflicts`, `gis.gis_sync_connections`, `gis.gis_sync_jobs`, `gis.gis_sync_logs`, `gis.gis_tombstones` |
| Schema logs | 15 | `logs.activity_logs`, `logs.admin_notifications`, `logs.ap_snmp_history`, `logs.audit_logs`, `logs.login_history`, `logs.mikrotik_traffic_history`, `logs.monitor_logs`, `logs.noc_monitoring_snapshots`, `logs.olt_onu_events`, `logs.olt_system_events`, `logs.olt_traffic_history`, `logs.security_events`, `logs.service_health_history`, `logs.system_logs`, `logs.user_notifications` |
| Lainnya (pengaturan, migrasi, dll.) | 4 | `app_settings`, `audit_logs_legacy`, `migrations*`, `web_settings` |
<!-- AUTO-GENERATED-END -->
