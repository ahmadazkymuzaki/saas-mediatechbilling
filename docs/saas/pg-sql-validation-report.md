# Laporan Validasi SQL terhadap PostgreSQL

Dihasilkan: 2026-12-20T03:46:08.024Z oleh `scripts/pg/validate-sql.js` (PREPARE dalam transaksi ROLLBACK, tanpa eksekusi).

| Statement | OK | Error PG | Error translator | Template tak ter-stub | Di-skip |
|---:|---:|---:|---:|---:|---:|
| 2983 | 2850 | 0 | 0 | 95 | 0 |

## allowlisted (3)

- `config/billing.js:6038` [42803] column "c.id" must appear in the GROUP BY clause or be used in an aggregate function — diverifikasi manual: GROUP BY c.id, c.name ditambahkan via sql += di bawahnya
- `services/mikrotikProvisioningQueue.js:161` [42804] column "next_retry_at" is of type timestamp with time zone but expression is of type integer — diverifikasi manual: next_retry_at = ${backoff.expr} → datetime('now','+7 hours','+N seconds') _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `services/voucherSalesService.js:353` [42846] cannot cast type integer to timestamp with time zone — diverifikasi manual: helper LOCAL(col) = datetime(col, '+7 hours'), bukan konstanta string _(template ${…} di-stub: periksa manual, bisa artefak validator)_

## preexisting (35)

- `config/billing.js:195` [42703] column "serial_number" does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: serial_number
- `config/billing.js:5767` [42703] column pgt.payment_method does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: pgt.payment_method
- `config/billing.js:5843` [42703] column pgt.payment_method does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: pgt.payment_method
- `config/whatsapp.js:3760` [42703] column "phone" does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: phone
- `controllers/pushController.js:134` [42601] syntax error at or near "WHERE" — SQLite juga gagal: SQLITE_ERROR: near "WHERE": syntax error _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `middleware/uploadAuth.js:75` [42703] column c.ktp_photo does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: c.ktp_photo
- `routes/adminBilling.js:356` [42P01] relation "system_settings" does not exist — SQLite juga gagal: SQLITE_ERROR: no such table: system_settings
- `routes/adminBilling.js:472` [42703] column "billing_month" does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: billing_month
- `routes/adminBilling.js:1396` [42601] syntax error at or near "1" — SQLite juga gagal: SQLITE_ERROR: near "1": syntax error _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `routes/adminBilling.js:8520` [42703] column c.from_odp_id does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: c.name
- `routes/adminCableNetwork.js:1501` [42P10] there is no unique or exclusion constraint matching the ON CONFLICT specification — SQLite juga gagal: SQLITE_ERROR: ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE constraint
- `routes/adminCableNetwork.js:2346` [42P01] relation "splicing_plans" does not exist — SQLite juga gagal: SQLITE_ERROR: no such table: splicing_plans
- `routes/adminCableNetwork.js:2378` [42P01] relation "splicing_plans" does not exist — SQLite juga gagal: SQLITE_ERROR: no such table: splicing_plans
- `routes/adminCableNetwork.js:2380` [42P01] relation "splicing_plans" does not exist — SQLite juga gagal: SQLITE_ERROR: no such table: splicing_plans
- `routes/adminFcmManagement.js:49` [42P01] relation "noc_user_permissions" does not exist — SQLite juga gagal: SQLITE_ERROR: no such table: noc_user_permissions _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `routes/adminHotspot.js:1161` INSERT OR REPLACE: metadata tabel 'settings' tidak tersedia — SQLite juga gagal: SQLITE_ERROR: no such table: settings
- `routes/adminInstallationJobs.js:855` [42703] column ij.customer_id does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: ij.customer_id
- `routes/adminWhatsAppBroadcast.js:312` [42601] syntax error at or near "INTO" — SQLite juga gagal: SQLITE_ERROR: near "INSERT": syntax error _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `routes/adminWhatsAppBroadcast.js:317` [42601] syntax error at or near "INTO" — SQLite juga gagal: SQLITE_ERROR: near "INSERT": syntax error _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `routes/technicianDashboard.js:2184` [42703] column "amount" does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: amount
- `routes/technicianDashboard.js:3319` [42703] column cp.amount does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: cp.amount
- `services/fcmDeviceService.js:1339` [42712] table name "d" specified more than once — SQLite juga gagal: SQLITE_ERROR: no such column: l.device_id _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `services/financeService.js:536` [42703] column "expense_date" does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: expense_date _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `services/financeService.js:1410` [42703] column "expense_date" does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: expense_date _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `services/fnmsCableService.js:191` [42601] syntax error at or near "$1" — SQLite juga gagal: SQLITE_ERROR: near "?": syntax error _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `services/fnmsSpliceService.js:179` [42601] syntax error at or near "$1" — SQLite juga gagal: SQLITE_ERROR: near "?": syntax error _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `services/googleOAuthService.js:433` [42703] column "full_name" does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: full_name
- `services/noc/adapters/pppoeMonitoringAdapter.js:98` [42703] column "updated_at" does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: updated_at
- `services/noc/nocAccountService.js:99` [42703] column "login_time" does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: login_time
- `services/saas/superadminService.js:306` [42601] syntax error at or near "$1" — SQLite juga gagal: SQLITE_ERROR: near "?": syntax error _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `services/saas/superadminService.js:310` [42601] syntax error at or near "0" — SQLite juga gagal: SQLITE_ERROR: near "0": syntax error _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `services/userManagementService.js:1411` [42703] column "technician_id" does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: technician_id
- `services/userManagementService.js:1412` [42703] column "technician_id" does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: technician_id
- `services/waEventLog.js:118` [42601] syntax error at or near "$1" — SQLite juga gagal: SQLITE_ERROR: near "?": syntax error _(template ${…} di-stub: periksa manual, bisa artefak validator)_
- `services/zteService.js:495` [42703] column "phase_state" does not exist — SQLite juga gagal: SQLITE_ERROR: no such column: phase_state

## unresolved (95)

- `config/scheduler.js:376` template ${…} tidak dapat di-stub
- `config/scheduler.js:413` template ${…} tidak dapat di-stub
- `config/whatsapp-message-handler.js:259` template ${…} tidak dapat di-stub
- `controllers/broadcastController.js:148` template ${…} tidak dapat di-stub
- `controllers/broadcastController.js:219` template ${…} tidak dapat di-stub
- `routes/adminAuth.js:217` template ${…} tidak dapat di-stub
- `routes/adminAuth.js:508` template ${…} tidak dapat di-stub
- `routes/adminAuth.js:513` template ${…} tidak dapat di-stub
- `routes/adminAuth.js:587` template ${…} tidak dapat di-stub
- `routes/adminAuth.js:677` template ${…} tidak dapat di-stub
- `routes/adminAuth.js:688` template ${…} tidak dapat di-stub
- `routes/adminCableNetwork.js:188` template ${…} tidak dapat di-stub
- `routes/adminMappingNew.js:614` template ${…} tidak dapat di-stub
- `routes/adminPushBroadcast.js:195` template ${…} tidak dapat di-stub
- `routes/adminSetting.js:1269` template ${…} tidak dapat di-stub
- `routes/adminSetting.js:1277` template ${…} tidak dapat di-stub
- `routes/adminSetting.js:1350` template ${…} tidak dapat di-stub
- `routes/adminWhatsAppBroadcast.js:23` template ${…} tidak dapat di-stub
- `routes/adminWhatsAppBroadcast.js:59` template ${…} tidak dapat di-stub
- `routes/technicianDashboard.js:2487` template ${…} tidak dapat di-stub
- `services/acslite/cache.js:102` template ${…} tidak dapat di-stub
- `services/acslite/customerAudit.js:239` template ${…} tidak dapat di-stub
- `services/acslite/mapping.js:123` template ${…} tidak dapat di-stub
- `services/acslite/mapping.js:127` template ${…} tidak dapat di-stub
- `services/apkBuilderService.js:731` template ${…} tidak dapat di-stub
- `services/auditService.js:274` template ${…} tidak dapat di-stub
- `services/auditService.js:517` template ${…} tidak dapat di-stub
- `services/backupDrEngine.js:489` template ${…} tidak dapat di-stub
- `services/backupDrEngine.js:608` template ${…} tidak dapat di-stub
- `services/backupDrEngine.js:615` template ${…} tidak dapat di-stub
- `services/fcmDeviceService.js:256` template ${…} tidak dapat di-stub
- `services/fcmDeviceService.js:665` template ${…} tidak dapat di-stub
- `services/fcmDeviceService.js:1345` template ${…} tidak dapat di-stub
- `services/fcmDeviceService.js:1388` template ${…} tidak dapat di-stub
- `services/fcmDeviceService.js:1908` template ${…} tidak dapat di-stub
- `services/fcmDeviceService.js:1909` template ${…} tidak dapat di-stub
- `services/fcmDeviceService.js:2026` template ${…} tidak dapat di-stub
- `services/fcmDeviceService.js:2048` template ${…} tidak dapat di-stub
- `services/fnmsCableService.js:324` template ${…} tidak dapat di-stub
- `services/fnmsCableService.js:513` template ${…} tidak dapat di-stub
- `services/fnmsCableService.js:514` template ${…} tidak dapat di-stub
- `services/fnmsSplitterService.js:231` template ${…} tidak dapat di-stub
- `services/fnmsSplitterService.js:256` template ${…} tidak dapat di-stub
- `services/gis/repository.js:57` template ${…} tidak dapat di-stub
- `services/inventoryService.js:139` template ${…} tidak dapat di-stub
- `services/logDatabaseService.js:99` template ${…} tidak dapat di-stub
- `services/logDatabaseService.js:114` template ${…} tidak dapat di-stub
- `services/logDatabaseService.js:118` template ${…} tidak dapat di-stub
- `services/logDatabaseService.js:178` template ${…} tidak dapat di-stub
- `services/mikrotikSync.js:19` template ${…} tidak dapat di-stub
- `services/monitoringService.js:1391` template ${…} tidak dapat di-stub
- `services/monitoringService.js:1432` template ${…} tidak dapat di-stub
- `services/noc/nocOperationsService.js:60` template ${…} tidak dapat di-stub
- `services/noc/nocOperationsService.js:125` template ${…} tidak dapat di-stub
- `services/paymentProof.js:154` template ${…} tidak dapat di-stub
- `services/paymentProof.js:171` template ${…} tidak dapat di-stub
- `services/paymentProof.js:189` template ${…} tidak dapat di-stub
- `services/pg/sqlTranslator.js:298` template ${…} tidak dapat di-stub
- `services/pg/sqlTranslator.js:317` template ${…} tidak dapat di-stub
- `services/pg/sqlTranslator.js:342` template ${…} tidak dapat di-stub
- `services/pushService.js:38` template ${…} tidak dapat di-stub
- `services/saas/saasBillingService.js:57` template ${…} tidak dapat di-stub
- `services/saas/saasBillingService.js:67` template ${…} tidak dapat di-stub
- `services/userManagementService.js:58` template ${…} tidak dapat di-stub
- `services/userManagementService.js:59` template ${…} tidak dapat di-stub
- `services/userManagementService.js:1244` template ${…} tidak dapat di-stub
- `services/voucherSalesService.js:235` template ${…} tidak dapat di-stub
- `services/voucherSalesService.js:289` template ${…} tidak dapat di-stub
- `services/voucherSalesService.js:290` template ${…} tidak dapat di-stub
- `services/voucherSalesService.js:295` template ${…} tidak dapat di-stub
- `services/voucherSalesService.js:304` template ${…} tidak dapat di-stub
- `services/voucherSalesService.js:309` template ${…} tidak dapat di-stub
- `services/voucherSalesService.js:310` template ${…} tidak dapat di-stub
- `services/voucherSalesService.js:336` template ${…} tidak dapat di-stub
- `services/voucherSalesService.js:342` template ${…} tidak dapat di-stub
- `services/voucherSalesService.js:393` template ${…} tidak dapat di-stub
- `services/voucherSalesService.js:399` template ${…} tidak dapat di-stub
- `services/whatsappOutboundQueue.js:401` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:138` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:173` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:253` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:374` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:414` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:500` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:508` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:522` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:537` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:552` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:610` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:696` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:730` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:736` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:888` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:941` template ${…} tidak dapat di-stub
- `utils/mapLayers.js:962` template ${…} tidak dapat di-stub

