# 04 — Worker, Cron & Indeks Otomatis

Baca sebelum: menambah/mengubah proses latar (timer, cron, antrean, sampler), debugging "job tidak jalan / jalan dua kali / jalan di tenant yang salah", atau mencari file rute/service/tabel tertentu lewat indeks di bawah.

## 1. Dua mekanisme worker

| | Worker legacy (`startTenantWorker`) | Job terjadwal multi-tenant (orkestrator) |
|---|---|---|
| Didefinisikan | `app.js` — fungsi `startTenantWorker(name, fn)` | `config/scheduler.js` → `initTenantJobs()` (+ `backupSchedulerService`, `mikrotikBackupService`) |
| Cara jalan | Satu kali saat boot, di dalam konteks **tenant default** (`DEFAULT_TENANT_SLUG`) lewat `saasWorkerOrchestrator.runLegacyWorkerForDefaultTenant`. State di memori (timer, cache) global — **belum** per-tenant | Ticker satu kali per menit (zona Asia/Jakarta); tiap job dievaluasi **per tenant** dengan cron/jam dari settings tenant itu, hanya tenant berstatus `trial`/`active`; dijalankan dalam `runWithTenant`, tanpa overlap per `tenant:job` |
| Konkurensi | tidak relevan | `SAAS_WORKER_CONCURRENCY` (default 4) tenant paralel |
| Mode SQLite lama | `fn()` langsung (tidak berubah) | tidak dipakai |
| Dilewati bila | `SAAS_SAFE_BOOT=1` (`services/saas/safeBoot.js`: smoke/test tanpa efek samping keluar) | sama |

Implikasi:
- Pekerjaan yang harus berlaku untuk **semua ISP** (tagihan bulanan, reminder, suspend/restore, broadcast terjadwal, backup) → daftarkan sebagai job orkestrator: `registerJob(name, schedule, fn)` di `initTenantJobs()`. Jangan `setInterval`/`node-cron` baru yang membaca DB tanpa konteks tenant (akan fail-closed: 0 baris).
- Worker legacy (monitoring PPPoE, sampler SNMP, sinkron ACS, voucher, NOC) saat ini **hanya melayani tenant default**. Memindahkannya ke per-tenant = pekerjaan besar (state global → per tenant); jangan mengklaim "per-tenant" tanpa mengerjakannya.
- API orkestrator (`services/saas/saasWorkerOrchestrator.js`): `registerJob`, `start`, `stop`, `tick`, `status`, `forEachTenant(jobName, fn, {concurrency})`, `runForTenant`, `listRunnableTenants`, `everyTenant`, `cronMatches`, `zonedParts`. Status terlihat di `/superadmin/system-health` (`services/saas/systemHealthService.js`).
- Job di-skip untuk tenant `suspended`/`expired`/`cancelled` (tidak ada tagihan/WA/suspend otomatis untuk workspace yang tidak aktif).
- Cron berbasis jam memakai waktu **WIB** (zona orkestrator); data waktu di DB UTC (`timestamptz`). Jangan membandingkan string tanggal WIB dengan kolom UTC tanpa konversi.

## 2. Worker proses terpisah / opsional

- `workers/gisWorker.js` + `ecosystem.gis.config.js` (PM2): sinkron/maintenance GIS sebagai proses sendiri (variabel `GIS_*`). Mode SaaS membaca schema `gis` lewat `pgPool`; periksa `services/gis/worker.js` sebelum mengaktifkannya multi-tenant.
- Antrean WhatsApp per tenant: `services/whatsappOutboundQueue.js` (salinan modul per tenant, lihat `03`).
- Backup: `services/saas/dbBackupService.js` (`pg_dump`, platform), `services/backupSchedulerService.js` (jadwal backup/Google Drive), `services/mikrotikBackupService.js` (konfigurasi router per tenant).

## 3. Checklist menambah worker/cron

1. Perlu data semua tenant? → job orkestrator (bukan worker legacy); jalankan logika dalam handler yang menerima konteks tenant, baca config lewat `getSetting`.
2. Idempoten & aman diulang (job bisa dijalankan ulang setelah restart; gunakan penanda "sudah diproses" di DB, bukan variabel memori).
3. Beban ke perangkat dibatasi (timeout, backoff); jangan memukul semua router/OLT serentak.
4. Tangani kegagalan per tenant (`try/catch` + `logger.error`, jangan lempar keluar yang menghentikan tenant lain).
5. Lewati di `safeBoot`; jangan mengirim WA/email/push saat smoke test.
6. Jalankan `npm run ai:map` → baris baru muncul di bagian D/E di bawah; tambahkan catatan di dokumen ini bila perilakunya non-trivial.

## 4. Indeks otomatis (rute, service, worker, cron, migrasi, view)

Dihasilkan `npm run ai:map` dari kode; jangan edit manual. Bagian A = urutan mount `app.js` (guard & file rute), B = file `routes/`, C = ekspor `services/`, D = worker, E = cron orkestrator, F = timer lain, G = migrasi, H = direktori `views/`. `npm run ai:map:check` gagal (exit 1) bila blok kedaluwarsa atau ada rujukan path/tabel di `CLAUDE.md`, `AGENTS.md`, `docs/ai-context/*.md` yang tidak ada lagi.

<!-- AUTO-GENERATED-START -->
> Dibuat otomatis oleh `npm run ai:map` (scripts/update-ai-map.js). **Jangan edit manual** — perubahan di antara penanda akan ditimpa.

Ringkasan: 153 mount `app.use` · 128 file routes/ · 209 file services/ · 18 worker `startTenantWorker` · 10 job cron orkestrator · 17 file migrasi · 265 tabel.

### A. Mount rute di `app.js` (urutan = urutan eksekusi)

| Baris | Path | Guard | File |
|---|---|---|---|
| 149 | `(global)` | - | `utils/ipSecurityUtils` |
| 153 | `(global)` | - | `middleware/tenantResolver` |
| 157 | `(global)` | - | `helmet` |
| 168 | `(global)` | - | `securityHeadersMiddleware` |
| 175 | `(global)` | - | `express.json` |
| 181 | `(global)` | - | `express.urlencoded` |
| 206 | `(global)` | - | `sessionMiddleware` |
| 209 | `(global)` | - | `middleware/tenantSessionGuard` |
| 210 | `(global)` | - | `middleware/tenantResolver` |
| 211 | `(global)` | - | `middleware/tenantResolver` |
| 212 | `(global)` | - | `services/quotaGuardService` |
| 214 | `(global)` | - | `middleware/saasPlatformBridge` |
| 218 | `(global)` | - | `middleware/i18n` |
| 220 | `(global)` | - | `config/passport` |
| 221 | `(global)` | - | `config/passport` |
| 225 | `(global)` | - | `services/scanGuard` |
| 235 | `/public/pki` | - | `routes/publicPki` |
| 239 | `(global)` | - | `requestContextMiddleware` |
| 242 | `/api/security` | - | - |
| 245 | `(global)` | - | `csrfOriginGuard` |
| 248 | `(global)` | - | `responseFormatter` |
| 252 | `(global)` | - | `routes/saasPublic` |
| 253 | `/superadmin` | noCache | `routes/superadminAuth`, `routes/superadmin` |
| 273 | `(global)` | - | `sensitivePaths` |
| 276 | `/uploads/attendances, /public/uploads/attendances` | - | `(handler inline)` |
| 326 | `(global)` | - | `(handler inline)` |
| 425 | `(global)` | - | `(handler inline)` |
| 549 | `/pay, /quickpay` | - | `routes/quickPay` |
| 553 | `/auth/google` | noCache | `routes/googleOAuthRoutes` |
| 557 | `/admin/file-manager` | noCache, blockTechnicianAccess, adminAuth | `routes/adminFileManager` |
| 560 | `/admin` | noCache, blockNocFromAdmin | - |
| 566 | `/noc` | noCache | `routes/noc` |
| 571 | `/admin/sso` | noCache | `routes/saasTenantSso` |
| 575 | `/admin` | noCache | `routes/adminAuth` |
| 578 | `/admin/noc-accounts` | noCache, blockTechnicianAccess, adminAuth | `routes/adminNocAccounts` |
| 580 | `/admin/subscription` | noCache, blockTechnicianAccess, adminAuth | `routes/adminSubscription` |
| 581 | `/admin/workspace-export` | noCache, blockTechnicianAccess, adminAuth | `routes/adminWorkspaceExport` |
| 582 | `/admin/platform-support` | noCache, blockTechnicianAccess, adminAuth | `routes/adminPlatformSupport` |
| 583 | `/admin/settings/migrate-sqlite` | noCache, blockTechnicianAccess, adminAuth | `routes/adminSqliteMigration` |
| 593 | `/admin/modem-proxy` | - | `routes/adminModemProxy` |
| 597 | `/admin` | noCache, blockTechnicianAccess | `routes/adminDashboard` |
| 601 | `/admin/finance` | noCache, blockTechnicianAccess | `routes/adminFinance` |
| 604 | `/admin` | blockTechnicianAccess | `routes/adminAcsLite` |
| 610 | `/admin` | blockTechnicianAccess | `routes/adminMappingNew` |
| 611 | `/admin` | blockTechnicianAccess | `routes/adminMapLayers` |
| 612 | `/admin` | blockTechnicianAccess | `routes/adminGis` |
| 615 | `/gis` | - | `routes/gisMapPage` |
| 620 | `/api/gis/google-earth` | - | `routes/gisPublic` |
| 625 | `/api/gis` | blockTechnicianAccess | `routes/gisApi` |
| 635 | `/admin` | blockTechnicianAccess | `routes/adminMikrotik` |
| 636 | `/admin` | blockTechnicianAccess | `routes/adminMikrotikBackup` |
| 640 | `/admin/hotspot` | blockTechnicianAccess | `routes/adminHotspot` |
| 645 | `/admin/digital-signature` | noCache, blockTechnicianAccess, adminAuth | `routes/adminDigitalSignature` |
| 651 | `(global)` | noCache | `middleware/saasPlatformOperationGuard` |
| 656 | `/admin/settings` | noCache, blockTechnicianAccess, adminAuth | `routes/adminSetting` |
| 660 | `/admin/bot-replies` | noCache, blockTechnicianAccess, adminAuth | `routes/admin/botReplies` |
| 664 | `/api` | - | `routes/mikrotikBackupReceiver` |
| 671 | `/admin/update` | blockTechnicianAccess, adminAuth | `routes/adminUpdate` |
| 672 | `/admin/apk-builder` | noCache, blockTechnicianAccess | `routes/adminApkBuilder` |
| 673 | `/admin/backup-restore` | noCache, blockTechnicianAccess | `routes/adminBackupRestore` |
| 674 | `/admin/oauth-management` | noCache, blockTechnicianAccess | `routes/adminOAuthManagement` |
| 678 | `/admin/config` | noCache, blockTechnicianAccess | `routes/configValidation` |
| 682 | `/admin/trouble` | blockTechnicianAccess, adminAuth | `routes/adminTroubleReport` |
| 688 | `/admin/billing` | noCache, blockTechnicianAccess, adminAuth | `routes/registrationForm` |
| 690 | `/admin/billing` | noCache, blockTechnicianAccess, adminAuth | `routes/adminCustomerSummary` |
| 693 | `/admin/billing/megadata-migration` | noCache, blockTechnicianAccess, adminAuth | `routes/megadataMigration` |
| 694 | `/admin/billing` | noCache, blockTechnicianAccess, adminAuth | `routes/adminBilling` |
| 698 | `/admin/installations` | blockTechnicianAccess, adminAuth | `routes/adminInstallationJobs` |
| 702 | `/admin/technicians` | blockTechnicianAccess, adminAuth | `routes/adminTechnicians` |
| 706 | `/agent` | - | `routes/agentAuth` |
| 710 | `/agent` | noCache | `routes/agent` |
| 714 | `/admin` | blockTechnicianAccess, adminAuth | `routes/adminAgents` |
| 718 | `/admin/sync` | blockTechnicianAccess | `routes/adminSync` |
| 722 | `/admin/voucher` | blockTechnicianAccess, adminAuth | `routes/adminVoucherSales` |
| 726 | `/admin/voucher-pricing` | blockTechnicianAccess, adminAuth | `routes/adminVoucherPricing` |
| 737 | `/admin/cable-network` | blockTechnicianAccess, adminAuth | `routes/adminCableNetwork` |
| 738 | `/admin/cable-network` | blockTechnicianAccess, adminAuth | `routes/adminFnmsCables` |
| 739 | `/admin/cable-network` | blockTechnicianAccess, adminAuth | `routes/adminFnmsSplicing` |
| 740 | `/admin/cable-network` | blockTechnicianAccess, adminAuth | `routes/adminFnmsSplitters` |
| 741 | `/admin/cable-network` | blockTechnicianAccess, adminAuth | `routes/adminFnmsTrace` |
| 742 | `/admin/cable-network` | blockTechnicianAccess, adminAuth | `routes/adminFnmsOutages` |
| 743 | `/admin/cable-network` | blockTechnicianAccess, adminAuth | `routes/adminFnmsGis` |
| 744 | `/technician/fnms` | - | `routes/technicianFnms` |
| 748 | `/admin/collectors` | noCache, blockTechnicianAccess | `routes/adminCollectors` |
| 752 | `/admin/inventory` | noCache, blockTechnicianAccess | `routes/adminInventory` |
| 756 | `/admin/auth-history` | blockTechnicianAccess, adminAuth | `routes/adminAuthHistory` |
| 764 | `/admin/network` | blockTechnicianAccess, adminAuth | `routes/adminOlt` |
| 765 | `/admin/network` | blockTechnicianAccess, adminAuth | `routes/adminTraffic` |
| 766 | `/admin/whatsapp/billing-broadcast` | noCache, blockTechnicianAccess, adminAuth | `routes/adminWhatsAppBroadcast` |
| 767 | `/admin/push` | noCache, blockTechnicianAccess, adminAuth | `routes/adminPushBroadcast` |
| 768 | `/admin` | blockTechnicianAccess, adminAuth | `routes/adminWhatsAppChats` |
| 769 | `/admin` | blockTechnicianAccess, adminAuth | `routes/adminPppoeDowntime` |
| 773 | `/admin/network/ap` | blockTechnicianAccess, adminAuth | `routes/adminAccessPoint` |
| 777 | `/admin/layanan/coverage` | blockTechnicianAccess, adminAuth | `routes/adminCoverageArea` |
| 781 | `/admin/layanan/packages` | blockTechnicianAccess, adminAuth | `routes/adminPackage` |
| 788 | `/admin` | blockTechnicianAccess | `routes/adminCMS` |
| 789 | `/admin` | blockTechnicianAccess | `routes/adminCmsEditor` |
| 790 | `/admin` | blockTechnicianAccess | `routes/adminCmsProducts` |
| 791 | `/admin/hris` | blockTechnicianAccess, adminAuth | `routes/adminHris` |
| 798 | `/` | - | `routes/public` |
| 802 | `/` | - | `routes/publicVerifyPdf` |
| 806 | `/api/nms` | blockTechnicianAccess, adminAuth | `routes/api/nms` |
| 810 | `/api/webhook` | - | `routes/mikrotikWebhook` |
| 814 | `/api` | - | `routes/api/checkCoverage` |
| 818 | `/admin/cache` | noCache, blockTechnicianAccess | `routes/cacheManagement` |
| 822 | `/admin/monitoring` | blockTechnicianAccess, adminAuth | `routes/adminMonitoring` |
| 827 | `/api/fcm` | noCache | `routes/fcmClientRoutes` |
| 828 | `/admin/fcm-management` | noCache, blockTechnicianAccess | `routes/adminFcmManagement` |
| 829 | `/admin/monitoring-center/fcm` | noCache, blockTechnicianAccess | `routes/adminFcmManagement` |
| 833 | `/admin/monitoring-center` | noCache, blockTechnicianAccess, adminAuth | `routes/adminMonitoringCenter` |
| 839 | `/admin/notifications` | blockTechnicianAccess, adminAuth | `routes/adminNotifications` |
| 843 | `/admin/broadcast` | blockTechnicianAccess, adminAuth | `routes/admin/broadcast` |
| 847 | `/admin/routers` | blockTechnicianAccess, adminAuth | `routes/admin/routers` |
| 851 | `/admin` | blockTechnicianAccess, adminAuth | `routes/adminMutasi` |
| 855 | `/admin/security` | noCache, blockTechnicianAccess, adminAuth | `routes/adminSecurity` |
| 857 | `/admin/email` | noCache, blockTechnicianAccess, adminAuth | `routes/adminEmail` |
| 861 | `/admin/users` | noCache, blockTechnicianAccess, adminAuth | `routes/adminUsers` |
| 865 | `/payment` | - | `routes/payment` |
| 869 | `/test/trouble` | blockTechnicianAccess, adminAuth | `routes/testTroubleReport` |
| 873 | `/customer/trouble` | - | `routes/troubleReport` |
| 877 | `/voucher` | - | `routes/publicVoucher` |
| 881 | `/tools` | - | `routes/publicTools` |
| 885 | `/api/speedtest` | - | `routes/speedtest` |
| 893 | `/status` | - | `routes/publicStatus` |
| 897 | `/` | - | `routes/publicRegistration` |
| 903 | `/` | - | `routes/publicHub` |
| 906 | `/webhook/voucher` | - | `routes/publicVoucher` |
| 910 | `/api` | - | `routes/apiDashboard` |
| 914 | `/api/diagnostics` | - | `routes/apiDiagnostics` |
| 918 | `/api/customers` | - | `routes/ocrRoutes` |
| 1015 | `(global)` | - | `(handler inline)` |
| 1033 | `/` | - | `routes/staticIcons` |
| 1039 | `/customer` | noCache | `routes/registrationForm` |
| 1041 | `/customer` | noCache | `routes/customerPortal` |
| 1045 | `/employee` | - | `routes/employee` |
| 1049 | `/customer/auth` | - | `routes/customerAuthGoogle` |
| 1053 | `/customer/billing` | - | `routes/customerBilling` |
| 1061 | `/technician` | - | `routes/technicianAuth` |
| 1063 | `/teknisi` | - | `routes/technicianAuth` |
| 1067 | `/technician` | - | `routes/technicianDashboard` |
| 1069 | `/teknisi` | - | `routes/technicianDashboard` |
| 1073 | `/technician` | - | `routes/technicianCableNetwork` |
| 1075 | `/teknisi` | - | `routes/technicianCableNetwork` |
| 1083 | `/cashier` | noCache | `routes/cashierAuth` |
| 1087 | `/cashier` | noCache | `routes/cashierDashboard` |
| 1091 | `/admin/cashiers` | noCache, blockTechnicianAccess, adminAuth | `routes/adminCashiers` |
| 1105 | `/admin/isolir-portal` | noCache, blockTechnicianAccess, adminAuth | `routes/adminIsolirPortal` |
| 1225 | `/collector` | - | `routes/collectorAuth` |
| 1229 | `/collector` | noCache | `routes/collectorDashboard` |
| 1233 | `/api/version` | - | `routes/versionCheck` |
| 1258 | `(global)` | - | `(handler inline)` |
| 1282 | `(global)` | - | `(handler inline)` |
| 1629 | `(global)` | - | `errorHandler` |

### B. File `routes/` (jumlah handler HTTP · service yang di-require)

| File | Handler | Service |
|---|---|---|
| `routes/adminAccessPoint.js` | 9 | `accessPointService`, `apSnmpMonitorService` |
| `routes/adminAcsLite.js` | 34 | `acslite/auth`, `acslite/config`, `acslite/client`, `acslite/sync`, `acslite/mapping`, `acslite/audit` +7 |
| `routes/adminAgents.js` | 22 | `userManagementService`, `dbService` |
| `routes/adminApkBuilder.js` | 11 | `database`, `apkBuilderService`, `auditService` |
| `routes/adminAuth.js` | 13 | `authHistoryService`, `auditService`, `database`, `email/otp`, `fcmDeviceService` |
| `routes/adminAuthHistory.js` | 2 | `authHistoryService` |
| `routes/adminBackupRestore.js` | 17 | `database`, `googleDriveService`, `backupDrEngine`, `disasterRecoveryService`, `backupSchedulerService`, `auditService` |
| `routes/adminBilling.js` | 210 | `invoiceBalance`, `saas/tenantStorage`, `database`, `dbService`, `financeService`, `coverageAreaService` +18 |
| `routes/adminCMS.js` | 2 |  |
| `routes/adminCableNetwork.js` | 34 | `dbConnection` |
| `routes/adminCashiers.js` | 7 | `dbConnection`, `userManagementService` |
| `routes/adminCmsEditor.js` | 4 |  |
| `routes/adminCmsProducts.js` | 5 | `saas/tenantStorage` |
| `routes/adminCollectors.js` | 9 | `dbConnection`, `userManagementService` |
| `routes/adminCoverageArea.js` | 11 | `coverageAreaService`, `dbService`, `whatsappOutboundQueue` |
| `routes/adminCustomerModems.js` | 5 | `dbService`, `customerConnections`, `auditService` |
| `routes/adminCustomerSummary.js` | 2 | `customerSummaryService` |
| `routes/adminDashboard.js` | 8 | `acslite/auth`, `financeAnalytics`, `dbService`, `geminiAi`, `acslite/config`, `acslite/sync` +1 |
| `routes/adminDigitalSignature.js` | 19 | `digitalSignature/digitalSignatureService`, `digitalSignature/pdfIncrementalEngine` |
| `routes/adminEmail.js` | 9 | `email/settings`, `email/sender`, `email/templates`, `email/otp`, `dbService` |
| `routes/adminFcmManagement.js` | 17 | `database`, `fcmService`, `fcmDeviceService`, `monitoringService`, `auditService` |
| `routes/adminFileManager.js` | 6 | `saas/tenantStorage`, `autoFileBackupService` |
| `routes/adminFinance.js` | 68 | `financeService`, `saas/tenantStorage`, `dbService`, `financeAnalytics` |
| `routes/adminFnmsCables.js` | 15 | `dbConnection`, `fnmsCableService`, `fnmsCoreService` |
| `routes/adminFnmsGis.js` | 2 | `dbConnection`, `fnmsGisExportService` |
| `routes/adminFnmsOutages.js` | 6 | `dbConnection`, `fnmsCableService`, `fnmsOutageService` |
| `routes/adminFnmsSplicing.js` | 8 | `dbConnection`, `fnmsCableService`, `fnmsSpliceService` |
| `routes/adminFnmsSplitters.js` | 8 | `dbConnection`, `fnmsCableService`, `fnmsSplitterService` |
| `routes/adminFnmsTrace.js` | 3 | `dbConnection`, `fnmsCableService`, `fnmsSplitterService`, `fiberTraceService` |
| `routes/adminGis.js` | 1 |  |
| `routes/adminHotspot.js` | 26 | `dbConnection`, `mikrotikMirrorService`, `dbService`, `subscriberVoucher` |
| `routes/adminHris.js` | 15 | `faceVerifyService`, `dbService` |
| `routes/adminInstallationJobs.js` | 14 | `dbConnection`, `userNotificationService` |
| `routes/adminInventory.js` | 7 | `inventoryService`, `dbService` |
| `routes/adminIsolirPortal.js` | 15 | `isolirPortal`, `isolirStage`, `upstreamAlert`, `dbService`, `isolirViews` |
| `routes/adminMapLayers.js` | 8 | `dbConnection` |
| `routes/adminMappingNew.js` | 7 | `dbConnection`, `modem` |
| `routes/adminMikrotik.js` | 26 | `dbService`, `mikrotikMirrorService`, `wireguardHubService`, `mikrotikSnmpMonitorService` |
| `routes/adminMikrotikBackup.js` | 3 | `mikrotikBackupService`, `dbService` |
| `routes/adminModemProxy.js` | 9 | `auditService`, `modemProxyService`, `modemRewriteEngine` |
| `routes/adminMonitoring.js` | 8 |  |
| `routes/adminMonitoringCenter.js` | 23 | `monitoringService`, `healthCheckService`, `auditService` |
| `routes/adminMutasi.js` | 3 | `dbService` |
| `routes/adminNocAccounts.js` | 11 | `noc/nocAccountService` |
| `routes/adminNotifications.js` | 3 | `adminNotificationService` |
| `routes/adminOAuthManagement.js` | 6 | `database`, `googleOAuthService`, `auditService` |
| `routes/adminOlt.js` | 36 | `oltService`, `zteService`, `hiosoSnmpService`, `dbService`, `oltOnuStateService`, `oltNocService` +2 |
| `routes/adminPackage.js` | 12 |  |
| `routes/adminPlatformSupport.js` | 5 | `tenantContext`, `saas/supportService`, `saas/platformAuthService`, `saas/tenantStorage` |
| `routes/adminPppoeDowntime.js` | 5 | `pppoeDowntime` |
| `routes/adminPushBroadcast.js` | 6 | `database`, `userNotificationService` |
| `routes/adminSecurity.js` | 20 | `auditService`, `backupService`, `authSecurityService`, `database`, `userManagementService`, `quotaGuardService` |
| `routes/adminSetting.js` | 44 | `dbConnection`, `auditService`, `database`, `whatsappOutboundQueue`, `fcmService`, `dbService` +2 |
| `routes/adminSqliteMigration.js` | 0 |  |
| `routes/adminSubscription.js` | 10 | `quotaGuardService`, `saas/saasBillingService`, `saas/customDomainService`, `pgPool`, `tenantContext`, `saas/platformSettingsService` +2 |
| `routes/adminSync.js` | 8 | `mikrotikSync`, `dbService` |
| `routes/adminTechnicians.js` | 10 | `database`, `userManagementService` |
| `routes/adminTraffic.js` | 3 | `usageService`, `dbService` |
| `routes/adminTroubleReport.js` | 15 | `database`, `saas/tenantModuleScope` |
| `routes/adminUpdate.js` | 6 |  |
| `routes/adminUsers.js` | 10 | `userManagementService` |
| `routes/adminVoucherPricing.js` | 7 | `dbConnection` |
| `routes/adminVoucherSales.js` | 11 | `voucherSalesService` |
| `routes/adminWhatsAppBroadcast.js` | 11 | `database`, `whatsappOutboundQueue`, `auditService` |
| `routes/adminWhatsAppChats.js` | 12 | `waInboundHealth`, `waLogBuffer`, `waEventLog`, `paymentProof` |
| `routes/adminWorkspaceExport.js` | 1 | `saas/workspaceExportService`, `saas/platformAuthService` |
| `routes/admin/botReplies.js` | 5 | `dbService`, `botAutoReply` |
| `routes/admin/broadcast.js` | 2 |  |
| `routes/admin/routers.js` | 13 | `wireguardHubService` |
| `routes/agent.js` | 15 | `dbConnection`, `auditService`, `fcmDeviceService` |
| `routes/agentAuth.js` | 10 | `agentService`, `auditService`, `authHistoryService` |
| `routes/apiDashboard.js` | 5 | `dbService`, `adminNotificationService` |
| `routes/apiDiagnostics.js` | 5 | `dbService` |
| `routes/api/checkCoverage.js` | 1 |  |
| `routes/api/nms.js` | 6 | `oltNmsService` |
| `routes/cacheManagement.js` | 8 |  |
| `routes/cashierAuth.js` | 4 | `authHistoryService`, `dbService`, `auditService` |
| `routes/cashierDashboard.js` | 11 | `dbConnection`, `auditService` |
| `routes/collectorAuth.js` | 6 | `collectorService`, `dbService`, `auditService`, `authHistoryService`, `fcmDeviceService` |
| `routes/collectorDashboard.js` | 18 | `dbConnection`, `saas/tenantStorage`, `adminNotificationService`, `userNotificationService`, `auditService` |
| `routes/configValidation.js` | 3 |  |
| `routes/customerAuthGoogle.js` | 2 | `googleOAuthService` |
| `routes/customerBilling.js` | 17 | `dbConnection`, `saas/tenantStorage`, `invoicePdfService`, `adminNotificationService` |
| `routes/customerPortal.js` | 38 | `modem`, `authHistoryService`, `userNotificationService`, `customerAuthService`, `auditService`, `acslite/customer` +6 |
| `routes/employee.js` | 6 |  |
| `routes/fcmClientRoutes.js` | 4 | `database`, `fcmDeviceService` |
| `routes/gisApi.js` | 23 | `gis/db`, `gis/repository`, `gis/importService`, `gis/exportService`, `gis/billingSource`, `gis/tokenService` +4 |
| `routes/gisMapPage.js` | 1 | `gis/db`, `gis/repository`, `gis/tokenService`, `gis/mapPage` |
| `routes/gisPublic.js` | 2 | `gis/db`, `gis/repository`, `gis/tokenService`, `gis/earthService` |
| `routes/googleOAuthRoutes.js` | 6 | `googleOAuthService` |
| `routes/language.js` | 3 |  |
| `routes/megadataMigration.js` | 7 | `megadataMigrationService`, `auditService` |
| `routes/mikrotikBackupReceiver.js` | 1 | `mikrotikBackupService` |
| `routes/mikrotikWebhook.js` | 1 |  |
| `routes/noc.js` | 45 | `noc/nocPermissionService`, `noc/nocAccountService`, `noc/nocCryptoService`, `noc/nocMonitoringWorker`, `noc/nocAlertIncidentService`, `noc/nocCommandService` +3 |
| `routes/ocrRoutes.js` | 1 | `saas/tenantStorage`, `ocrService` |
| `routes/payment.js` | 12 | `invoiceBalance`, `auditService`, `saas/tenantWebhook` |
| `routes/public.js` | 14 | `apkBuilderService`, `invoicePdfService`, `registrationFormService`, `digitalSignature/digitalSignatureService` |
| `routes/publicHub.js` | 5 | `chatService` |
| `routes/publicPki.js` | 6 | `digitalSignature/digitalSignatureService`, `digitalSignature/localPkiManager` |
| `routes/publicRegistration.js` | 3 | `adminNotificationService`, `userNotificationService`, `googleOAuthService`, `quotaGuardService`, `registrationFormService` |
| `routes/publicStatus.js` | 1 |  |
| `routes/publicTools.js` | 2 |  |
| `routes/publicVerifyPdf.js` | 3 | `digitalSignature/digitalSignatureService`, `digitalSignature/localPkiManager`, `digitalSignature/pdfVerifierService` |
| `routes/publicVoucher.js` | 9 | `voucherSalesService`, `saas/tenantWebhook` |
| `routes/quickPay.js` | 7 | `saas/tenantStorage`, `invoiceBalance` |
| `routes/registrationForm.js` | 0 | `registrationFormService` |
| `routes/saasPublic.js` | 14 | `tenantContext`, `tenantProvisioningService`, `saas/platformAuthService`, `saas/platformRateLimit`, `pgPool`, `saas/platformSettingsService` +2 |
| `routes/saasTenantSso.js` | 2 | `auditService`, `saas/platformAuthService`, `pgPool` |
| `routes/speedtest.js` | 5 |  |
| `routes/sqliteImportWizardRouter.js` | 5 | `saasSqliteImporterService` |
| `routes/staticIcons.js` | 3 |  |
| `routes/superadmin.js` | 1 | `saas/superadminService`, `saas/superadminInsightsService`, `saas/systemHealthService` |
| `routes/superadminAuth.js` | 5 | `saas/platformAuthService`, `saas/platformRateLimit`, `saas/superadminTeamService`, `saas/superadminRbac` |
| `routes/superadmin/_shared.js` | 0 | `tenantContext`, `saas/platformAuthService` |
| `routes/superadmin/business.js` | 18 | `saas/superadminService`, `saas/saasBillingService`, `saas/couponService`, `saas/platformSettingsService`, `saas/platformNotifier`, `quotaGuardService` +4 |
| `routes/superadmin/settings.js` | 7 | `saas/platformSettingsService`, `saas/platformNotifier`, `saas/platformMailer` |
| `routes/superadmin/support.js` | 11 | `saas/supportService`, `saas/broadcastService`, `saas/platformNotifier`, `saas/superadminTeamService`, `saas/platformMailer` |
| `routes/superadmin/system.js` | 22 | `saas/systemHealthService`, `saas/dbBackupService`, `saas/appUpdateService`, `saas/platformSettingsService`, `saas/superadminTeamService`, `saas/superadminRbac` +2 |
| `routes/superadmin/tenants.js` | 19 | `saas/superadminService`, `saas/superadminInsightsService`, `saas/saasBillingService`, `saas/platformAuthService`, `tenantProvisioningService`, `quotaGuardService` +6 |
| `routes/technicianAuth.js` | 9 | `dbService`, `auditService`, `email/otp`, `authHistoryService`, `email/settings`, `fcmDeviceService` |
| `routes/technicianCableNetwork.js` | 14 | `dbConnection` |
| `routes/technicianDashboard.js` | 60 | `dbConnection`, `saas/tenantStorage`, `userNotificationService`, `coverageAreaService`, `adminNotificationService`, `database` +6 |
| `routes/technicianFnms.js` | 3 | `dbConnection`, `fnmsCableService`, `fnmsSpliceService`, `fnmsOutageService` |
| `routes/technicianTroubleReport.js` | 4 |  |
| `routes/testTroubleReport.js` | 4 |  |
| `routes/troubleReport.js` | 9 | `modem`, `adminNotificationService`, `userNotificationService` |
| `routes/versionCheck.js` | 2 |  |

### C. File `services/` (ekspor utama)

| File | Ekspor |
|---|---|
| `services/accessPointService.js` | `(instance AccessPointService)` |
| `services/acslite/acsUrl.js` | `track`, `overview`, `move`, `dismiss`, `read` |
| `services/acslite/alerts.js` | `settings`, `save`, `send`, `check`, `deliver`, `technicianGroup`, `deps` |
| `services/acslite/audit.js` | `log`, `list`, `redact` |
| `services/acslite/auth.js` | `PERMS`, `can`, `requirePerm`, `actorFromReq` |
| `services/acslite/cache.js` | `store`, `rememberSsid`, `rememberPassword`, `passwords` |
| `services/acslite/client.js` | `informInterval`, `acsTarget`, `acsRead`, `acsMove`, `action`, `health`, `devices`, `device` |
| `services/acslite/config.js` | `settings`, `getConfig`, `candidate`, `save`, `useStore` |
| `services/acslite/customer.js` | `ready`, `devicesFor`, `portalData`, `requestCode`, `control`, `reveal`, `keep`, `reset` +1 |
| `services/acslite/customerAudit.js` | `run`, `connect`, `disconnect`, `list`, `exportRows`, `summary`, `detail`, `sourceState` +1 |
| `services/acslite/mapping.js` | `searchCustomers`, `link`, `unlink`, `historyOf`, `preview`, `apply`, `list`, `summary` +4 |
| `services/acslite/schema.js` | `ensureSchema`, `STATEMENTS` |
| `services/acslite/summon.js` | `summon` |
| `services/acslite/sync.js` | `sync`, `start`, `restart`, `last`, `nextDelayMin`, `state` |
| `services/acslite/vault.js` | `ready`, `seal`, `open` |
| `services/adminCustomerCheck.js` | `deps`, `check`, `formatCard`, `formatList`, `variants` |
| `services/adminNotificationService.js` | `(instance AdminNotificationService)` |
| `services/agentService.js` | `updateProfile`, `changePassword` |
| `services/aiChain.js` | `complete`, `plan`, `callers`, `state`, `DEFAULT_MODELS` |
| `services/aiDiagnosis.js` | `buildHistory`, `createLimiter`, `deps`, `diagnose`, `conclude`, `needsNetworkCheck`, `upstreamNotice`, `analyzeMainDefaultRoutes` +2 |
| `services/aiEscalation.js` | `deps`, `extract`, `eligible`, `createTicket`, `createWifiTicket`, `finalize`, `reset` |
| `services/apSnmpMonitorService.js` | `pollSingleAp`, `pollAllAps`, `getHistory`, `resetPeaks`, `startSampler`, `stopSampler`, `ensureTables` |
| `services/apkBuilderService.js` | `(instance ApkBuilderService)` |
| `services/auditService.js` | `getDb`, `setDbForTesting`, `setCacheInvalidator`, `setAnomalyHook`, `formatJakartaTimestamp`, `redactText`, `redactDeep`, `safeJsonSerialize` +8 |
| `services/authHistoryService.js` | `(instance AuthHistoryService)` |
| `services/authSecurityService.js` | `authSecurityService`, `CANONICAL_EVENTS`, `WHITELIST_CATEGORIES` |
| `services/autoFileBackupService.js` | `(instance AutoFileBackupService)` |
| `services/backupDrEngine.js` | `(instance BackupDrEngine)` |
| `services/backupSchedulerService.js` | `(instance BackupSchedulerService)` |
| `services/backupService.js` | `performBackupForTelegram`, `initBackupCron` |
| `services/billingDayShift.js` | `afterRestore` |
| `services/botAutoReply.js` | `TYPES`, `normalize`, `cleanText`, `validate`, `findReply`, `match`, `hasKeyword` |
| `services/chatService.js` | `(instance ChatService)` |
| `services/collectorService.js` | `authenticateCollector` |
| `services/coverageAreaService.js` | `(instance CoverageAreaService)` |
| `services/customerAuthService.js` | `maskIdentifier`, `logCustomerAuthEvent`, `withTimeout`, `isTransientSqliteBusy`, `findCustomerForAuth`, `saveSession`, `createCustomerRateLimiter`, `customerLoginRateLimit` +2 |
| `services/customerConnections.js` | `list`, `usernames`, `add`, `remove`, `apply`, `syncStatus`, `setConnector` |
| `services/customerModemInfo.js` | `ACS_COLUMNS`, `loadModemInfo`, `normalizeMac`, `normalizeSn` |
| `services/customerSelfCommands.js` | `deps`, `kindOf`, `isCommand`, `reply`, `findCustomer` |
| `services/customerSummaryService.js` | `loadSummary`, `renderPdf`, `renderXlsx`, `fileBase`, `maskNik` |
| `services/database.js` | `(db)` |
| `services/dbConnection.js` | `openDatabase`, `isPostgres`, `isBillingDbPath`, `billingDbPath`, `OPEN_READONLY`, `OPEN_READWRITE`, `OPEN_CREATE`, `OPEN_URI` +3 |
| `services/dbService.js` | `getDb`, `dbGet`, `dbAll`, `dbRun`, `dbTransaction`, `query` |
| `services/digitalSignature/asn1Utils.js` | `OIDS`, `asn1ToDerBuffer`, `derBufferToAsn1`, `derBufferToAsn1Raw`, `makeOidNode`, `readOid`, `makeNullNode`, `makeAlgorithmIdentifier` +8 |
| `services/digitalSignature/cadesEngine.js` | `extractIdentityFromPkcs12`, `buildPadesCmsSignature`, `verifyDetachedCmsSignature` |
| `services/digitalSignature/digitalSignatureService.js` | `STORAGE_ROOT`, `ORIGINALS_DIR`, `SIGNED_DIR`, `ensureReady`, `appendAuditLog`, `getTrustedCaPems`, `getDefaultProvider`, `getDefaultSignerCertificate` +20 |
| `services/digitalSignature/localPkiManager.js` | `resolvePublicPkiBaseUrl`, `generateAndPersistLocalPkiHierarchy`, `loadLocalPkiHierarchy`, `isCertificateManagedByLocalPki`, `generateFreshLocalPkiLtvBundle`, `refreshCachedCrlsSync`, `getPublicCrlDer`, `handlePublicOcspRequest` +2 |
| `services/digitalSignature/pdfIncrementalEngine.js` | `formatPdfDate`, `stripTrailingWhitespace`, `inspectAndValidatePdf`, `signPdfIncrementally`, `appendDssLtvRevision`, `appendDocumentTimestampRevision` |
| `services/digitalSignature/pdfVerifierService.js` | `extractRawPdfSignatures`, `extractDssMaterial`, `verifyPdfSignatures`, `trimDerPaddingZeros` |
| `services/digitalSignature/psreProviderRegistry.js` | `CERT_STORAGE_DIR`, `generateLocalTestingPkcs12`, `LocalPkcs12Provider`, `ExternalPsreRestProvider`, `createProviderAdapter`, `storeEncryptedPkcs12`, `getSecretOrEnv` |
| `services/digitalSignature/revocationService.js` | `buildOcspRequest`, `parseAndVerifyOcspResponse`, `parseAndVerifyCrl`, `completeCertificateChainViaAia`, `checkCertificateRevocation`, `validateCertificateChain`, `collectCompleteLtvMaterial` |
| `services/digitalSignature/tsaClient.js` | `buildTimeStampReq`, `verifyTimeStampToken`, `requestTrustedTimestamp` |
| `services/digitalSignature/visualStampRenderer.js` | `DEFAULT_VERIFY_URL`, `buildOfficialVectorStampStream`, `drawOfficialStampOnPdfKit` |
| `services/disasterRecoveryService.js` | `(instance DisasterRecoveryService)` |
| `services/email/otp.js` | `issue`, `emailCode`, `verify`, `getVerified`, `listVerified`, `setVerified`, `removeVerified`, `available` +1 |
| `services/email/sender.js` | `send`, `testConnection`, `recent`, `configured`, `mask`, `setTransportFactory` |
| `services/email/settings.js` | `get`, `save`, `recordTest`, `password`, `publicView`, `isEmail`, `PORTALS`, `DEFAULTS` |
| `services/email/templates.js` | `DEFAULTS`, `LABELS`, `render` |
| `services/envFileService.js` | `DEFAULT_ENV_PATH`, `ALLOWED_PAYMENT_ENV_KEYS`, `readEnvFile`, `updatePaymentEnvVars`, `backupEnvFile` |
| `services/faceVerifyService.js` | `analyze`, `enroll`, `remove`, `descriptorsOf`, `createChallenge`, `verify`, `ensureSchema`, `MATCH_FRONT` |
| `services/fcmDeviceService.js` | `(instance FCMDeviceService)` |
| `services/fcmService.js` | `(instance FCMService)` |
| `services/fiberTraceService.js` | `traceCoreForward`, `traceCoreBackward`, `traceCustomer` |
| `services/financeAnalytics.js` | `(instance FinanceAnalyticsService)` |
| `services/financeService.js` | `(instance FinanceService)` |
| `services/fnmsCableService.js` | `CABLE_CATEGORIES`, `CABLE_STATUSES`, `CABLE_TYPES`, `NODE_TYPES`, `ensureTables`, `listCables`, `getCableWithSegments`, `createCable` +7 |
| `services/fnmsCoreService.js` | `CORE_STATUSES`, `TIA598_COLORS`, `colorForIndex`, `ensureTables`, `ensureCoresForCable`, `syncAllCableCores`, `listCoresByCable`, `getCoreStatsByCable` +2 |
| `services/fnmsGisExportService.js` | `DEFAULT_EXPORT_LAYERS`, `exportLayersToGeoJson`, `geoJsonToKml`, `exportLayersToKmzBuffer`, `generateInfraQrDataUrl` |
| `services/fnmsOutageService.js` | `OUTAGE_TYPES`, `SEVERITIES`, `ensureTables`, `analyzeImpact`, `createOutage`, `listOutages`, `getOutageDetail`, `resolveOutage` |
| `services/fnmsSpliceService.js` | `SPLICE_TYPES`, `TERMINATION_TARGETS`, `CLOSURE_TYPES`, `CLOSURE_STATUSES`, `ensureTables`, `listClosures`, `createClosure`, `updateClosure` +4 |
| `services/fnmsSplitterService.js` | `SPLITTER_RATIOS`, `parseRatioPorts`, `ensureTables`, `listSplitters`, `getSplitterWithPorts`, `createSplitter`, `deleteSplitter`, `assignSplitterPort` +3 |
| `services/geminiAi.js` | `(instance AiService)` |
| `services/gis/billingSource.js` | `syncFromBilling`, `ALL_LAYERS`, `LAYER_MAP`, `BILLING_DB` |
| `services/gis/conflictService.js` | `listConflicts`, `getConflict`, `resolveConflict`, `DECISIONS` |
| `services/gis/db.js` | `openGisDb`, `getGisDb`, `resolvePath`, `DEFAULT_PATH` |
| `services/gis/earthService.js` | `buildNetworkLinkKml`, `buildDataKml`, `MAX_FEATURES` |
| `services/gis/exportService.js` | `exportFeatures`, `collect` |
| `services/gis/formats/common.js` | `LAYER_BY_FOLDER`, `FOLDER_BY_LAYER`, `RESERVED`, `layerFromName`, `splitAttributes`, `safeProps`, `xmlEsc` |
| `services/gis/formats/csv.js` | `parse`, `build`, `preview`, `parseRows`, `detectMapping`, `representativeFromFeature` |
| `services/gis/formats/geojson.js` | `parse`, `build` |
| `services/gis/formats/index.js` | `detectFormat`, `parseBuffer`, `CONTENT_TYPE`, `EXTENSION_OF`, `geojson`, `kml`, `kmz`, `csv` |
| `services/gis/formats/kml.js` | `parse`, `build` |
| `services/gis/formats/kmz.js` | `parse`, `build`, `LIMITS` |
| `services/gis/geometry.js` | `TYPES`, `MAX_COORDS`, `validateGeometry`, `lengthOf`, `bboxOf`, `representativePoint`, `haversine` |
| `services/gis/importService.js` | `analyze`, `createPreview`, `applyBatch`, `cancelBatch`, `MAX_FILE_BYTES`, `MAX_FEATURES` |
| `services/gis/jobHandlers.js` | `handlers` |
| `services/gis/mapPage.js` | `renderMapPage`, `googleKey`, `safeJson`, `cspHeader`, `KEY_RE` |
| `services/gis/navigation.js` | `navLinks` |
| `services/gis/outbox.js` | `notifyBillingChange`, `DEBOUNCE_SECONDS` |
| `services/gis/permissions.js` | `PERMISSIONS`, `ROLE_DEFAULTS`, `identityOf`, `effective`, `can`, `setOverride` |
| `services/gis/queueService.js` | `JobQueue`, `PermanentJobError`, `backoffSeconds`, `BASE_BACKOFF_SECONDS`, `MAX_BACKOFF_SECONDS`, `LOCK_TIMEOUT_SECONDS` |
| `services/gis/repository.js` | `GisRepository`, `GisError`, `contentHash` |
| `services/gis/schema.js` | `SCHEMA_VERSION`, `STATEMENTS`, `DEFAULT_LAYERS` |
| `services/gis/tokenService.js` | `createToken`, `verifyToken`, `listTokens`, `revokeToken`, `TOKEN_RE`, `DEFAULT_LAYERS`, `ALLOWED_LAYERS` |
| `services/gis/worker.js` | `GisWorker` |
| `services/googleDriveService.js` | `(instance GoogleDriveService)` |
| `services/googleOAuthService.js` | `(instance GoogleOAuthService)` |
| `services/healthCheckService.js` | `SERVICE_REGISTRY`, `recordWorkerHeartbeat`, `recordCronRun`, `runSingleHealthCheck`, `runAllHealthChecks`, `getLatestHealthSnapshot`, `startPeriodicHealthChecks`, `stopPeriodicHealthChecks` |
| `services/hiosoSnmpService.js` | `parseHiosoOnuTable`, `buildEponOnus`, `collectEponCells` |
| `services/hiosoTelnetService.js` | `enrichOfflineOnus`, `pushOnuNames`, `rebootOnu`, `sanitizeHiosoOnuName`, `parseHiosoOnuInfoOutput`, `parseEponIndex`, `stripTelnetIac`, `HiosoTelnetClient` |
| `services/inventoryService.js` | `(instance InventoryService)` |
| `services/invoiceBalance.js` | `OPEN_STATUSES`, `arrearsNoteEnabled`, `remaining`, `hideArrears`, `openInvoices`, `payable` |
| `services/invoicePdfService.js` | `build`, `send`, `verify`, `totals`, `statusOf` |
| `services/isolirPortal.js` | `promo`, `validatePromo`, `savePromo`, `publicHost`, `PAYMENT_HOSTS`, `ALLOW`, `validateReminder`, `applyReminder` +15 |
| `services/isolirQris.js` | `qrisFor` |
| `services/isolirStage.js` | `setupRouter`, `run`, `enable`, `disable`, `clear`, `status`, `start`, `blockProfile` +2 |
| `services/isolirViews.js` | `record`, `list` |
| `services/logDatabaseService.js` | `LOG_TABLES`, `isLogsDbAttached`, `migrateLogTablesToLogsDb`, `getLogDbStats` |
| `services/mapCenterService.js` | `resolveMapCenter`, `getCachedMapCenter`, `clearMapCenterCache`, `isPlaceholderJakarta`, `FALLBACK` |
| `services/megadataMigrationService.js` | `DEFAULT_KODE_MITRA`, `MEGADATA_COLUMNS`, `CONNECTION_OPTIONS`, `SERVICE_TYPE_OPTIONS`, `BILLING_GROUP_OPTIONS`, `EXPORT_DIR`, `ensureTables`, `getInitialMegadataPackageId` +10 |
| `services/metroMonitor.js` | `SETTING_KEY`, `DEFAULTS`, `config`, `saveConfig`, `deps`, `runtime`, `tick`, `probeOnce` +8 |
| `services/mikrotikBackupService.js` | `(instance MikrotikBackupService)` |
| `services/mikrotikLive.js` | `deps`, `parse`, `handles`, `reply`, `logoutDate` |
| `services/mikrotikMirrorService.js` | `(instance MikrotikMirrorService)` |
| `services/mikrotikProvisioningQueue.js` | `ensureQueueSchema`, `enqueueAndExecuteCreatePPPoE`, `processDueJobs`, `startProvisioningWorker`, `getQueueSummary`, `listJobs`, `retryJobNow`, `retryAllPendingJobs` |
| `services/mikrotikSnmpMonitorService.js` | `classifyInterface`, `getInterfaceRoles`, `setInterfaceRole`, `ensureTables`, `getActiveRouters`, `pollRouterSnmp`, `recordRouterSample`, `getPeaksMap` +4 |
| `services/mikrotikSync.js` | `scanPppoe`, `fixMismatches`, `createMissing`, `disableIllegal` |
| `services/modem.js` | `...api`, `api`, `commands`, `PESAN`, `setSock`, `balas`, `handleAddWAN`, `addCustomerTag` +1 |
| `services/modemProxyService.js` | `DEFAULT_ALLOWED_CIDRS`, `BLOCKED_SERVICE_PORTS`, `validateModemTarget`, `resolveAdminActor`, `createModemSession`, `getAuthorizedSession`, `checkSessionRateLimit`, `storeModemCookies` +8 |
| `services/modemRewriteEngine.js` | `buildProxyPrefixes`, `rewriteModemUrl`, `rewriteModemHtml`, `rewriteModemCss`, `rewriteFrameBustingJs`, `buildClientRuntimeScript` |
| `services/monitoringService.js` | `ALL_MONITORING_PERMISSIONS`, `ALL_ROLES`, `clearMonitoringCache`, `resolveDateRange`, `getDashboardOverview`, `queryActivityLogs`, `getActivityLogById`, `querySystemLogs` +20 |
| `services/noc/adapters/mikrotikAdapter.js` | `ALLOWLIST_COMMANDS`, `pollRouter`, `executeAllowlistedCommand` |
| `services/noc/adapters/pppoeMonitoringAdapter.js` | `searchCustomersForNoc`, `getCustomerOperationalDetail` |
| `services/noc/adapters/upstreamMonitoringAdapter.js` | `parseTargetIps`, `pollTarget` |
| `services/noc/adapters/zteC300Adapter.js` | `ALLOWLIST_OLT_COMMANDS`, `pollOlt`, `getOltHierarchyWithCustomers`, `executeAllowlistedOltCommand` |
| `services/noc/nocAccountService.js` | `getSummaryStats`, `listAccounts`, `getAccountDetail`, `createAccount`, `updateAccount`, `setAccountStatus`, `resetAccountPassword`, `getPermissionsAndAdminAccessMatrix` +2 |
| `services/noc/nocAlertIncidentService.js` | `INCIDENT_CATEGORIES`, `INCIDENT_PRIORITIES`, `INCIDENT_STATUSES`, `triggerAlert`, `resolveAlertsByDedupKey`, `updateAlertStatus`, `createIncident`, `updateIncident` +3 |
| `services/noc/nocCommandService.js` | `requestDeviceCommand`, `decideApproval`, `listCommands` |
| `services/noc/nocCryptoService.js` | `encryptSecret`, `decryptSecret`, `redactSafeParams` |
| `services/noc/nocMonitoringWorker.js` | `syncExistingDevicesToNoc`, `pollSingleDevice`, `pollSingleUpstreamTarget`, `saveDevicePollResult`, `runPollCycle`, `startBackgroundWorker`, `stopBackgroundWorker`, `getWorkerState` +1 |
| `services/noc/nocOperationsService.js` | `getDashboardSummary`, `getMonitoringOverview`, `getTopologyData`, `addTopologyNode`, `addTopologyConnection`, `getNocReports` |
| `services/noc/nocPermissionService.js` | `resolveExplicitIdentity`, `getEffectivePermissionsForIdentity`, `hasPermission`, `logNocAudit` |
| `services/ocrService.js` | `(ocrServiceInstance)` |
| `services/oltMonitoringService.js` | `(instance OltMonitoringService)` |
| `services/oltNmsService.js` | `(instance OltNmsService)` |
| `services/oltNocService.js` | `DEFAULT_THRESHOLDS`, `getVendorCapabilities`, `getThresholds`, `saveThresholds`, `ensureTables`, `probeTcpReachable`, `computePonHealth`, `diagnoseOnu` +5 |
| `services/oltOnuStateService.js` | `ensureTables`, `processPoll`, `recordPollSuccess`, `recordPollFailure`, `_internal` |
| `services/oltService.js` | `(instance OltService)` |
| `services/oltTrafficStatsService.js` | `ensureTables`, `recordBatch`, `getPeaksSnapshot`, `getTrafficHistory`, `pruneOldHistory`, `startBackgroundSampler`, `_internal` |
| `services/paddleOcrWorker.js` |  |
| `services/paymentProof.js` | `deps`, `imageOf`, `isProof`, `handle`, `readProof`, `jidOf`, `targets`, `GROUP_RE` +1 |
| `services/paymentSource.js` | `sourceOf`, `PORTAL`, `adoptProof` |
| `services/pdfReportService.js` | `(instance PdfReportService)` |
| `services/pdfSignService.js` | `signPdfBufferAsync`, `isAlreadySigned`, `hasPadesSignature`, `isSigningEnabled` |
| `services/pgPool.js` | `detached`, `getPool`, `getOwnerPool`, `getMetadata`, `reloadMetadata`, `query`, `transaction`, `dbGet` +8 |
| `services/pg/legacySqliteShim.js` | `LegacyDatabase`, `getLegacyDb` |
| `services/pg/schemaMetadata.js` | `SchemaMetadata`, `SCHEMAS` |
| `services/pg/sqlTranslator.js` | `translate`, `splitStatements`, `normalizeParams`, `SqlTranslateError`, `_internal` |
| `services/pppoeDisconnectPushService.js` | `buildTechnicianDisconnectBuckets`, `notifyAssignedTechniciansOnDisconnect` |
| `services/pppoeDowntime.js` | `deps`, `parseUptime`, `parseRouterTime`, `wib`, `fromWib`, `ensureSchema`, `reconcile`, `monthly` +11 |
| `services/pppoeOffline.js` | `deps`, `isCommand`, `filterOf`, `parseLogout`, `build`, `split`, `reply` |
| `services/pushService.js` | `sendConditionalPush`, `sendPushToCustomer`, `notifyAdmins` |
| `services/quotaGuardService.js` | `assertCanAdd`, `assertFeature`, `hasFeature`, `requireFeature`, `featureGate`, `getEntitlements`, `usage`, `summary` +5 |
| `services/registrationDraftService.js` | `DRAFT_UPLOAD_DIR`, `draftUploadDir`, `ALLOWED_UPLOAD_FIELDS`, `encryptPayload`, `decryptPayload`, `getOwnerContext`, `getActiveDraft`, `getOwnedDraftRow` +11 |
| `services/registrationFormService.js` | `getRegistrationForm`, `generateOnRegistration`, `listVersions`, `loadFormData`, `resolveCustomerId`, `buildRegNumber`, `computeDataHash`, `renderPdfBuffer` +8 |
| `services/registrationValidationService.js` | `isTruthyFlag`, `validateStep1`, `validateStep2`, `validateStep3`, `validateStep4`, `validateRegistrationStep` |
| `services/saasSqliteImporterService.js` | `uploadMiddleware`, `analyzeUpload`, `startExecute`, `getJob`, `listJobs`, `cancelJob`, `sweepExpired`, `sweepOrphanDirs` +7 |
| `services/saas/appUpdateService.js` | `info`, `checkRemote`, `list`, `get`, `runUpdate`, `processManager`, `isRunning` |
| `services/saas/broadcastService.js` | `list`, `create`, `cancel`, `kick`, `resumePending`, `DELAY_MS` |
| `services/saas/couponService.js` | `CouponError`, `CODE_RE`, `normalizeCode`, `discountFor`, `validate`, `reserve`, `attachInvoice`, `releaseForClosedInvoices` +5 |
| `services/saas/customDomainService.js` | `list`, `add`, `verify`, `remove`, `instructions`, `normalizeDomain`, `txtName`, `DomainError` +1 |
| `services/saas/dbBackupService.js` | `BACKUP_DIR`, `list`, `get`, `filePath`, `runBackup`, `remove`, `applyRetention`, `tick` +3 |
| `services/saas/domainOpsService.js` | `list`, `getDomain`, `check`, `approve`, `revoke`, `nginxSnippet` |
| `services/saas/onboardingService.js` | `status`, `update`, `dashboardMiddleware`, `STEPS` |
| `services/saas/platformAuthService.js` | `issueToken`, `consumeToken`, `findLoginCandidates`, `authenticateAcrossWorkspaces`, `requestPasswordReset`, `peekResetToken`, `resetPassword`, `passwordProblem` +5 |
| `services/saas/platformMailer.js` | `send`, `configured`, `reloadConfig`, `_setTransportFactory` |
| `services/saas/platformNotifier.js` | `PROVIDERS`, `waConfig`, `sendWhatsApp`, `sendEmail`, `notifyOwner` |
| `services/saas/platformPolicy.js` | `graceDays`, `trialDays`, `ppnPercent` |
| `services/saas/platformRateLimit.js` | `rateLimit`, `hit`, `_reset` |
| `services/saas/platformSettingsService.js` | `getAll`, `getSecret`, `set`, `setSecret`, `clearSecret`, `midtransConfig`, `getSync`, `invalidateSync` +3 |
| `services/saas/saasBillingService.js` | `listPlans`, `createCheckoutInvoice`, `listInvoices`, `getInvoice`, `submitManualProof`, `markPaid`, `rejectProof`, `cancelInvoice` +6 |
| `services/saas/saasCrypto.js` | `encryptSecret`, `decryptSecret`, `isEncryptedPayload`, `resetKeyCache` |
| `services/saas/saasWorkerOrchestrator.js` | `status`, `registerJob`, `start`, `stop`, `tick`, `forEachTenant`, `runForTenant`, `listRunnableTenants` +6 |
| `services/saas/safeBoot.js` | `isSafeBoot`, `skip`, `nullMailTransport`, `skippedList` |
| `services/saas/setupMode.js` | `shouldEnterSetup`, `runPendingMigrations`, `hasPgConnection`, `legacySqlitePresent` |
| `services/saas/setupServer.js` | `start`, `setupPort` |
| `services/saas/setupWizard.js` | `SetupError`, `APP_ROLE`, `STEP_DEFS`, `envFilePath`, `parseDbInput`, `parsePlatformInput`, `inspectDatabase`, `buildUrl` +4 |
| `services/saas/sqliteImport/relationRegistry.js` | `COLUMNS`, `SKIP_TABLES`, `KEEP`, `CLEAR`, `NODE_MAP`, `ROLE_MAP`, `ENTITY_MAP`, `TIERS` +3 |
| `services/saas/superadminInsightsService.js` | `kpis`, `actionCenter`, `listWorkspaces`, `waLink`, `waNumber` |
| `services/saas/superadminRbac.js` | `ROLES`, `RULES`, `can`, `requiredPermission`, `isAllowed`, `normalizeRole` |
| `services/saas/superadminService.js` | `overview`, `systemStatus`, `listTenants`, `getTenant`, `tenantDetail`, `ownerAdmin`, `setPlan`, `buildCustomQuota` +12 |
| `services/saas/superadminTeamService.js` | `getAccount`, `touch`, `list`, `create`, `update`, `invalidate`, `newTotpSecret`, `verifyCode` +3 |
| `services/saas/supportService.js` | `TYPES`, `CATEGORIES`, `PRIORITIES`, `STATUSES`, `activeAnnouncements`, `invalidateAnnouncements`, `listAnnouncements`, `saveAnnouncement` +9 |
| `services/saas/systemHealthService.js` | `snapshot`, `host`, `database`, `workers`, `retentionCandidates`, `runRetention`, `flushAppCache` |
| `services/saas/tenantModuleScope.js` | `sessionSummary`, `exportFor`, `instanceExports`, `routingSocket`, `bindSocketEvents`, `sessionDirFor`, `hasSession`, `startAll` +6 |
| `services/saas/tenantSeeders.js` | `skipWithoutTenant`, `seedTenant`, `seedAllTenants` |
| `services/saas/tenantSettingsStore.js` | `ensureLoaded`, `getCached`, `invalidate`, `applySettings`, `flush`, `importAll`, `maskForFrontend`, `isSecretPath` +5 |
| `services/saas/tenantStorage.js` | `PROJECT_ROOT`, `tenantsRoot`, `tenantIdFor`, `storageRoot`, `resolvePath`, `ensureDir`, `relativeToRoot`, `staticUploads` |
| `services/saas/tenantWebhook.js` | `paymentWebhookPath`, `voucherWebhookPath`, `resolveTenantFromParam`, `findTenant` |
| `services/saas/waTenantGuard.js` | `assertMaySend`, `resolveDefaultTenantId`, `_reset` |
| `services/saas/workspaceExportService.js` | `writeExport`, `exportableTables`, `toCsv`, `SECRET_COL_RE` |
| `services/scanGuard.js` | `createScanGuard`, `readConfig`, `isTrapPath` |
| `services/sessionStore.js` | `createSessionStore` |
| `services/subscriberVoucher.js` | `PROFILE_KEY`, `profileName`, `status`, `generate`, `sync`, `start`, `VoucherError` |
| `services/tenantContext.js` | `runWithTenant`, `runAsPlatform`, `runOutsideTenant`, `getCurrentTenant`, `getCurrentTenantId`, `isPlatformContext`, `requireTenantId`, `UUID_RE` |
| `services/tenantProvisioningService.js` | `provisionTenant`, `validateRegistration`, `validateSlug`, `isSlugAvailable`, `workspaceUrl`, `audit`, `ProvisioningError` |
| `services/unknownSender.js` | `deps`, `classify`, `handle`, `reset`, `GROUP_RE` |
| `services/upstreamAlert.js` | `deps`, `TAG`, `SEEN`, `DEFAULTS`, `config`, `save`, `validate`, `detect` +11 |
| `services/usageService.js` | `(instance UsageService)` |
| `services/userManagementService.js` | `MANAGED_ROLES`, `ADMIN_PERMISSION_KEYS`, `ValidationError`, `getCoverageAreas`, `getLinkableAccounts`, `listUsers`, `getUserByRoleAndId`, `createUser` +5 |
| `services/userNotificationService.js` | `(instance UserNotificationService)` |
| `services/verificationHistory.js` | `verifiersByInvoice`, `manualApprovals`, `buildApprovedList`, `withFallbackProof`, `VERIFIER_SQL` |
| `services/voucherSalesService.js` | `PAGE_SIZE`, `ensureSchema`, `normalizePhone`, `routerSeconds`, `sync`, `safeSync`, `backfill`, `getByPurchase` +8 |
| `services/waEventLog.js` | `log`, `query`, `stats`, `init`, `prune`, `redact`, `describeContent`, `describeOutgoing` +6 |
| `services/waInboundHealth.js` | `CIPHERTEXT_STUB`, `cfg`, `classify`, `record`, `shouldHeal`, `markHeal`, `snapshot`, `reset` |
| `services/waLogBuffer.js` |  |
| `services/whatsappOutboundQueue.js` |  |
| `services/wireguardHubService.js` | `generateKeyPair`, `buildBranchScript`, `buildClientConf`, `getNetmapPairsForRouter`, `translateToVirtualIp`, `ensureTable`, `getHubConfig`, `saveHubConfig` +6 |
| `services/zteService.js` | `(instance ZteService)` |

### D. Worker latar (`startTenantWorker` di app.js)

| Nama | Sumber | Interval (ms) | Baris |
|---|---|---|---|
| `mikrotikProvisioningQueue` | `services/mikrotikProvisioningQueue` | - | 72 |
| `nocMonitoringWorker` | `services/noc/nocMonitoringWorker` | 60000 | 567 |
| `acsliteSync` | `services/acslite/sync` | - | 605 |
| `subscriberVoucher` | `services/subscriberVoucher` | - | 606 |
| `scheduledTasks` | `config/scheduledTasks` | - | 1377 |
| `pppoeMonitor` | `(blok inline di app.js)` | - | 1403 |
| `monitoringService` | `services/monitoringService` | - | 1417 |
| `usageService` | `services/usageService` | - | 1420 |
| `intervalManager` | `config/intervalManager` | - | 1429 |
| `mikrotikMirrorService` | `services/mikrotikMirrorService` | - | 1438 |
| `isolirPortal` | `services/isolirPortal` | - | 1519 |
| `isolirStage` | `services/isolirStage` | - | 1520 |
| `upstreamAlert` | `services/upstreamAlert` | - | 1521 |
| `metroMonitor` | `services/metroMonitor` | - | 1522 |
| `pppoeDowntime` | `services/pppoeDowntime` | - | 1523 |
| `oltTrafficStats` | `services/oltTrafficStatsService` | - | 1528 |
| `mikrotikSnmpMonitor` | `services/mikrotikSnmpMonitorService` | 60000 | 1529 |
| `apSnmpMonitor` | `services/apSnmpMonitorService` | 60000 | 1530 |

### E. Job cron per-tenant (orkestrator `registerJob`)

| Job | Ekspresi cron | File |
|---|---|---|
| `monthly_invoice_generation` | `0 8 ${day(s)} * *` | `config/scheduler.js` |
| `voucher_cleanup` | `0 */6 * * *` | `config/scheduler.js` |
| `monthly_summary` | `59 23 ${day(s)} * *` | `config/scheduler.js` |
| `monthly_reset` | `1 0 ${day(s)} * *` | `config/scheduler.js` |
| `service_suspension` | `atTime(s.get('auto_suspension_time', '10:00'))` | `config/scheduler.js` |
| `service_restoration` | `atTime(s.get('auto_restoration_time', '11:00'))` | `config/scheduler.js` |
| `payment_reminders` | `atTime(s.get('billing_reminders_time', '09:00'))` | `config/scheduler.js` |
| `broadcast_granular` | `0 * * * *` | `config/scheduler.js` |
| `sqlite_import_cleanup` | `*/15 * * * *` | `config/scheduler.js` |
| `mikrotik_backup` | `(dinamis dari settings tenant)` | `services/mikrotikBackupService.js` |

### F. File dengan timer sendiri (`setInterval` / `cron.schedule`)

| File | setInterval | cron.schedule |
|---|---|---|
| `services/apSnmpMonitorService.js` | 1 | 0 |
| `services/authSecurityService.js` | 1 | 0 |
| `services/backupService.js` | 0 | 1 |
| `services/digitalSignature/localPkiManager.js` | 1 | 0 |
| `services/healthCheckService.js` | 1 | 0 |
| `services/metroMonitor.js` | 1 | 0 |
| `services/mikrotikBackupService.js` | 0 | 1 |
| `services/mikrotikMirrorService.js` | 1 | 0 |
| `services/mikrotikProvisioningQueue.js` | 1 | 0 |
| `services/mikrotikSnmpMonitorService.js` | 1 | 0 |
| `services/modemProxyService.js` | 1 | 0 |
| `services/noc/nocMonitoringWorker.js` | 1 | 0 |
| `services/oltTrafficStatsService.js` | 2 | 0 |
| `services/pppoeDowntime.js` | 1 | 0 |
| `services/saas/dbBackupService.js` | 1 | 0 |
| `services/saas/saasWorkerOrchestrator.js` | 4 | 1 |
| `services/subscriberVoucher.js` | 1 | 0 |
| `services/upstreamAlert.js` | 1 | 0 |
| `services/usageService.js` | 1 | 0 |
| `services/waEventLog.js` | 1 | 0 |
| `services/whatsappOutboundQueue.js` | 1 | 0 |
| `config/cache.js` | 1 | 0 |
| `config/cacheManager.js` | 1 | 0 |
| `config/connection-monitor.js` | 2 | 0 |
| `config/mikrotik.js` | 1 | 0 |
| `config/pppoe-monitor.js` | 1 | 0 |
| `config/scheduler.js` | 0 | 9 |
| `config/telegramBot.js` | 1 | 0 |
| `config/whatsapp.js` | 1 | 0 |

### G. Migrasi `migrations/postgres/`

| File | Judul | Tabel baru |
|---|---|---|
| `001_extensions_and_schemas.sql` | 001 — Extension & schema dasar | - |
| `002_saas_platform_tables.sql` | 002 — Tabel platform SaaS + fungsi bantu tenant/RLS + fungsi trigger bersama | 9 |
| `003_public_billing_and_crm.sql` | Schema public: billing, pelanggan, keuangan, agen/kolektor/kasir, voucher, CMS | - |
| `004_public_network_noc_fnms.sql` | Schema public: jaringan, MikroTik, OLT, NOC, FNMS/ODP, ACS, monitoring | - |
| `005_public_ops_hris_tte_wa_fcm.sql` | Schema public: operasional, HRIS, TTE, WhatsApp, FCM, backup, keamanan + FK & trigger lintas modul | - |
| `006_gis_schema_and_gist_index.sql` | Schema gis (dari mediatech_gis.sqlite) + GiST bbox index pengganti R-Tree | - |
| `007_logs_schema_and_indexes.sql` | Schema logs (dari logs.db). logs.downtime_logs tidak dibuat: tabel live ada di public (audit §1.3) | - |
| `008_row_level_security_policies.sql` | 008 — Row-Level Security | - |
| `009_app_role_grants.sql` | 009 — Hak akses role runtime aplikasi | - |
| `010_runtime_columns_and_type_alignment.sql` | 010_runtime_columns_and_type_alignment.sql | - |
| `011_saas_commercial.sql` | 011 — Tabel pendukung SaaS komersial (Phase 6). Hanya MENAMBAH objek; tidak mengubah/menghapus data. | 2 |
| `012_tenant_singleton_keys.sql` | 012 — Tabel konfigurasi singleton (CHECK id = 1) menjadi satu baris PER TENANT (Phase 7). | - |
| `013_wib_naive_column_format.sql` | 013 — Format keluaran technician_sessions.expires_at mengikuti konvensi WIB-naif (Phase 7, keputusan audit §12.4). | - |
| `014_superadmin_control_plane.sql` | 014 — Control plane superadmin: RBAC + 2FA superadmin, kupon promo, pengumuman & broadcast, tiket bantuan B2B, | 9 |
| `015_plan_feature_defaults.sql` | 015 — Fitur premium baru yang kini digerbang (mikrotik_snmp, auto_wireguard, whatsapp_ai) diset AKTIF pada paket yang sudah ada | - |
| `016_saas_invoice_tax.sql` | 016 — PPN opsional pada invoice langganan SaaS (Pengaturan Platform → Kebijakan Trial & Billing). | - |
| `017_tenant_migration_jobs.sql` | 017 — Riwayat job "Migrasi dari SQLite (billing.db)" per workspace. | 1 |

### H. Direktori view

| Direktori | File .ejs |
|---|---|
| `views/admin` | 190 |
| `views/agent` | 15 |
| `views/cashier` | 10 |
| `views/collector` | 10 |
| `views/customer` | 42 |
| `views/employee` | 2 |
| `views/layouts` | 0 |
| `views/locales` | 0 |
| `views/noc` | 1 |
| `views/partials` | 13 |
| `views/payment` | 0 |
| `views/platform` | 42 |
| `views/public` | 22 |
| `views/technician` | 26 |
<!-- AUTO-GENERATED-END -->
