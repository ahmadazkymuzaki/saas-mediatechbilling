# Lampiran B — Lokasi Syntax SQLite di Kode Runtime

> Dihasilkan otomatis (2026-12-19) dari 403 file JS runtime di `app.js`, `olt.js`, `config`, `controllers`, `middleware`, `routes`, `services`, `utils`, `workers`, `acslite` (tanpa `node_modules`, tanpa `scripts/`, `tests/`, `scratch*`).
> Format: `file:baris[,baris…]`.

| Pola | File | Baris |
|---|---:|---:|
| sqlite3-require | 41 | 50 |
| new-sqlite3-Database | 38 | 79 |
| PRAGMA | 27 | 65 |
| sqlite_master | 10 | 14 |
| ATTACH DATABASE | 1 | 1 |
| INSERT OR IGNORE | 19 | 29 |
| INSERT OR REPLACE / REPLACE INTO | 15 | 31 |
| datetime( | 59 | 329 |
| strftime( | 16 | 87 |
| julianday( | 1 | 6 |
| date('now'…) | 13 | 50 |
| logs_db. | 12 | 32 |
| AUTOINCREMENT | 35 | 105 |
| GROUP BY (review strict) | 36 | 109 |
| GROUP_CONCAT / IFNULL | 8 | 13 |
| COLLATE NOCASE | 4 | 6 |
| BEGIN IMMEDIATE/EXCLUSIVE | 8 | 10 |
| LIKE (case-sensitive di PG) | 43 | 185 |

## sqlite3-require — 41 file, 50 baris

- `config/agentAdminCommands.js:327,472`
- `config/agentManager.js:1`
- `config/billing.js:5`
- `config/mikrotik.js:3116`
- `config/pppoe-notifications.js:121`
- `config/sendMessage.js:173`
- `config/telegramAuth.js:6`
- `config/whatsapp-collector-commands.js:2`
- `config/whatsapp-commands.js:331`
- `config/whatsapp-message-handler.js:1`
- `config/whatsapp.js:178`
- `routes/adminCableNetwork.js:3`
- `routes/adminCashiers.js:8`
- `routes/adminCollectors.js:8`
- `routes/adminFnmsCables.js:8`
- `routes/adminFnmsGis.js:7`
- `routes/adminFnmsOutages.js:7`
- `routes/adminFnmsSplicing.js:7`
- `routes/adminFnmsSplitters.js:7`
- `routes/adminFnmsTrace.js:7`
- `routes/adminHotspot.js:17,870,930,1010,1112`
- `routes/adminInstallationJobs.js:4`
- `routes/adminMapLayers.js:14`
- `routes/adminMappingNew.js:12`
- `routes/adminSetting.js:1041,1148`
- `routes/adminVoucherPricing.js:3`
- `routes/agent.js:225,329,575`
- `routes/cashierDashboard.js:8`
- `routes/collectorDashboard.js:8`
- `routes/customerBilling.js:1107`
- `routes/technicianAuth.js:3`
- `routes/technicianCableNetwork.js:3`
- `routes/technicianDashboard.js:3,2578`
- `routes/technicianFnms.js:7`
- `services/auditService.js:3`
- `services/backupDrEngine.js:19`
- `services/chatService.js:1`
- `services/database.js:1`
- `services/disasterRecoveryService.js:23`
- `services/gis/billingSource.js:7`
- `services/gis/db.js:7`

## new-sqlite3-Database — 38 file, 79 baris

- `config/agentAdminCommands.js:328,473,496`
- `config/mikrotik.js:3117`
- `config/pppoe-notifications.js:125`
- `config/sendMessage.js:177`
- `config/telegramAuth.js:20`
- `config/whatsapp-collector-commands.js:45,94,168`
- `config/whatsapp-commands.js:335`
- `config/whatsapp-message-handler.js:10`
- `config/whatsapp.js:180`
- `routes/adminCableNetwork.js:62`
- `routes/adminCashiers.js:14`
- `routes/adminCollectors.js:49,100,166,263,346,423`
- `routes/adminFnmsCables.js:19`
- `routes/adminFnmsGis.js:15`
- `routes/adminFnmsOutages.js:18`
- `routes/adminFnmsSplicing.js:18`
- `routes/adminFnmsSplitters.js:18`
- `routes/adminFnmsTrace.js:18`
- `routes/adminHotspot.js:18,871,931,1011,1113`
- `routes/adminInstallationJobs.js:13`
- `routes/adminMapLayers.js:27,111`
- `routes/adminMappingNew.js:188,472,566,591,651,689`
- `routes/adminSetting.js:1059,1204,1232,1233`
- `routes/adminVoucherPricing.js:10,50,73,112,155`
- `routes/agent.js:226,330,576`
- `routes/cashierDashboard.js:49`
- `routes/collectorDashboard.js:66,292,359,491,660,742,785,846,955,1115,1231,1327`
- `routes/customerBilling.js:1108`
- `routes/technicianCableNetwork.js:15`
- `routes/technicianDashboard.js:1346,2580`
- `routes/technicianFnms.js:18`
- `services/auditService.js:39`
- `services/backupDrEngine.js:190,561`
- `services/chatService.js:2`
- `services/database.js:23`
- `services/disasterRecoveryService.js:445`
- `services/gis/billingSource.js:28`
- `services/gis/db.js:28`

## PRAGMA — 27 file, 65 baris

- `apps/acslite/acs-ubuntu/engine/store.js:28,29,30`
- `apps/acslite/acs-ubuntu/panel/cwmpauth.js:49,50`
- `apps/acslite/acs-ubuntu/panel/server.js:57,58,65`
- `apps/acslite/engine/store.js:28,29,30`
- `apps/acslite/panel/cwmpauth.js:49,50`
- `apps/acslite/panel/server.js:57,58,65`
- `config/backupManager.js:33`
- `config/billing.js:144,1228`
- `routes/adminCableNetwork.js:135,154,233,821`
- `routes/adminSetting.js:511,1065,1211,1290,1298,2660`
- `services/accessPointService.js:10`
- `services/apSnmpMonitorService.js:126`
- `services/auditService.js:40,41`
- `services/backupDrEngine.js:205,206,569,602,631,805`
- `services/backupService.js:56,57`
- `services/database.js:41,45,49,60,63`
- `services/disasterRecoveryService.js:452,455,669`
- `services/fcmDeviceService.js:1884,1885`
- `services/fnmsCableService.js:36`
- `services/gis/db.js:63,64`
- `services/healthCheckService.js:121,122`
- `services/inventoryService.js:63`
- `services/logDatabaseService.js:57,149,151,152`
- `services/oltService.js:40`
- `services/pppoeDowntime.js:54`
- `services/wireguardHubService.js:61`
- `utils/mapLayers.js:20`

## sqlite_master — 10 file, 14 baris

- `routes/adminBilling.js:757`
- `routes/adminSetting.js:1252`
- `routes/publicVoucher.js:44`
- `services/backupDrEngine.js:579,1072`
- `services/disasterRecoveryService.js:458`
- `services/fiberTraceService.js:18`
- `services/fnmsCableService.js:30`
- `services/fnmsOutageService.js:31`
- `services/fnmsSplitterService.js:221`
- `services/logDatabaseService.js:91,104,126,175`

## ATTACH DATABASE — 1 file, 1 baris

- `services/database.js:53`

## INSERT OR IGNORE — 19 file, 29 baris

- `controllers/hrisController.js:223`
- `routes/adminHotspot.js:65,118`
- `services/digitalSignature/digitalSignatureService.js:134`
- `services/fnmsCoreService.js:96`
- `services/fnmsOutageService.js:195`
- `services/fnmsSplitterService.js:116`
- `services/gis/db.js:68`
- `services/gis/repository.js:208`
- `services/googleOAuthService.js:674,1135`
- `services/invoicePdfService.js:106`
- `services/isolirStage.js:112`
- `services/logDatabaseService.js:7,114`
- `services/noc/nocAlertIncidentService.js:240,243`
- `services/noc/nocMonitoringWorker.js:110,134`
- `services/noc/nocOperationsService.js:244`
- `services/oltOnuStateService.js:224`
- `services/registrationFormService.js:388`
- `services/userManagementService.js:762,820,869,1061,1117`
- `services/voucherSalesService.js:108,159`

## INSERT OR REPLACE / REPLACE INTO — 15 file, 31 baris

- `apps/acslite/acs-ubuntu/engine/store.js:138`
- `apps/acslite/acs-ubuntu/panel/cwmpauth.js:150,157,175,198`
- `apps/acslite/acs-ubuntu/panel/server.js:93,610,808,1288`
- `apps/acslite/engine/store.js:138`
- `apps/acslite/panel/cwmpauth.js:150,157,175,198`
- `apps/acslite/panel/server.js:93,610,808,1288`
- `config/billing.js:4360,5121`
- `config/telegramAuth.js:176`
- `config/whatsapp-notifications.js:1322`
- `routes/adminHotspot.js:960,1033,1120,1165`
- `routes/adminSetting.js:1350`
- `services/authSecurityService.js:1199`
- `services/email/otp.js:152`
- `services/email/settings.js:40`
- `services/pppoeDowntime.js:287`

## datetime( — 59 file, 329 baris

- `app.js:67`
- `config/agentManager.js:27,28,36,49,65,78,95,109,120,255,325,521,533,643,649,657,761,769,1040,1058,1102,1110,1176,1177,1350`
- `config/billing.js:232,233,247,264,283,321,331,351,352,362,363,374,375,392,393,407,408,432,433,449,450,468,484,485,496,508,520,533,544,556,557,565,577,578,592,601,614,615,627,639,656,657,752,928,1131,1132,1185,1282,1289,1296,1303,1339,1526,2535,3366,3655,3669,3682,3789,3858,4017,4029,4057,4062,4363,4693,4702,4718,4833,5288,5289,5676,6005,6603,6611`
- `config/telegramAuth.js:167,172,216,288`
- `config/telegramBot.js:221,256`
- `config/telegramRegistration.js:382,401,477`
- `config/troubleReport.js:9,286,479,624,698`
- `config/whatsapp-collector-commands.js:216`
- `config/whatsappRegistration.js:378,391,402`
- `routes/admin/botReplies.js:56`
- `routes/adminAuth.js:453,484`
- `routes/adminBilling.js:1471,1695,4802,7562,8737,10413,10430`
- `routes/adminCashiers.js:71,97,100,120`
- `routes/adminDigitalSignature.js:550`
- `routes/adminFinance.js:951,1284,1296`
- `routes/adminHotspot.js:33,34,946,947,962,1020,1021,1035,1122`
- `routes/adminMonitoring.js:61`
- `routes/adminOlt.js:1164`
- `routes/adminPushBroadcast.js:334,338`
- `routes/adminSecurity.js:379,408`
- `routes/cashierDashboard.js:316,329,527,559`
- `routes/collectorDashboard.js:801,882,1027,1335`
- `routes/publicRegistration.js:117,119`
- `routes/publicVoucher.js:598,1086,1088,1143,1144,1211,1313,1406,1425`
- `routes/technicianAuth.js:168,172,192,199,842`
- `routes/technicianCableNetwork.js:464,552`
- `routes/technicianDashboard.js:3765,4240`
- `services/acslite/mapping.js:32`
- `services/acslite/schema.js:20,29,39`
- `services/agentService.js:14,50`
- `services/apSnmpMonitorService.js:774`
- `services/authHistoryService.js:32`
- `services/digitalSignature/digitalSignatureService.js:317,405,571,713,1177`
- `services/faceVerifyService.js:91,98,118`
- `services/fcmDeviceService.js:1217,1226,1881,1953,1957`
- `services/financeService.js:314,1059,1192,2001,2016,2024,2084,2085,2111,2207,2213,2217,2388,2407,2410`
- `services/gis/conflictService.js:46`
- `services/gis/exportService.js:26`
- `services/gis/importService.js:142,149`
- `services/gis/jobHandlers.js:20,21,22`
- `services/gis/permissions.js:43`
- `services/gis/queueService.js:35,50,51,56,65,67,76,83`
- `services/gis/repository.js:155,158,198`
- `services/gis/schema.js:26,27,44,45,60,61,69,83,84,97,98,112,117,133,149,167,180,190,207,217,231`
- `services/gis/tokenService.js:40,51`
- `services/googleOAuthService.js:1039,1042`
- `services/inventoryService.js:57,58,190,234,258`
- `services/invoicePdfService.js:34`
- `services/mikrotikProvisioningQueue.js:39,40,60,117,135,136,151,165,235,236,242,323`
- `services/mikrotikSnmpMonitorService.js:493`
- `services/noc/nocAccountService.js:53`
- `services/noc/nocMonitoringWorker.js:403`
- `services/noc/nocOperationsService.js:130,267,276,283,294,303`
- `services/oltService.js:719,722`
- `services/subscriberVoucher.js:28`
- `services/userManagementService.js:191,616,689,722,757,814,865,869,875,912,985,1022,1055,1110,1159,1197,1243,1296,1299,1302,1305,1311,1314`
- `services/userNotificationService.js:116,144`
- `services/voucherSalesService.js:16,19,110,115,138,150,151,171,448,458,459,460`
- `services/whatsappOutboundQueue.js:328,330`

## strftime( — 16 file, 87 baris

- `config/billing.js:913,2932,2934,2936,2945,2949,3058,3060,3062,3189,3191,3193,4197,4213,4833`
- `config/scheduler.js:394,397`
- `config/whatsapp-collector-commands.js:98,99`
- `routes/adminBilling.js:1925,2534,3912,5882,5890,5911,10578`
- `routes/adminDashboard.js:53,54,56,57,126,127,129,130,269,272,275,280,283,286,289`
- `routes/adminMutasi.js:69,73`
- `routes/adminPushBroadcast.js:27,40,53,66`
- `routes/adminWhatsAppBroadcast.js:92`
- `routes/cashierDashboard.js:202,203,395,396,446,447`
- `routes/collectorDashboard.js:678,691,704`
- `services/financeAnalytics.js:243,246,273,319`
- `services/financeService.js:1261,1265,1305,1307,1309,1468,1472,1644,1648,1880,1884,1893,1924,1935`
- `services/noc/nocAlertIncidentService.js:91`
- `services/noc/nocOperationsService.js:125,131,290,291`
- `services/voucherSalesService.js:350,355,357,393,399`
- `utils/financeHelper.js:28,36`

## julianday( — 1 file, 6 baris

- `services/financeAnalytics.js:25,29,34,94,95,96`

## date('now'…) — 13 file, 50 baris

- `config/billing.js:1825,1974,2074,2125,2174,2258,2321,2866,2867,2938,2940,3064,3066,3195,3197,4120,4181,5370,6423`
- `config/scheduler.js:397,401,404`
- `config/telegramRegistration.js:477`
- `config/whatsappRegistration.js:402`
- `routes/adminBilling.js:5883,5915`
- `routes/adminCollectors.js:61,123,178`
- `routes/adminDashboard.js:51,124,337`
- `routes/adminPushBroadcast.js:39,52,65`
- `routes/adminWhatsAppBroadcast.js:97,99,101`
- `services/authHistoryService.js:159`
- `services/financeAnalytics.js:238,240,268,327`
- `services/financeService.js:1311,1313,1875,1877,1909`
- `services/voucherSalesService.js:349,379`

## logs_db. — 12 file, 32 baris

- `config/agentManager.js:113`
- `config/billing.js:499,560,1181`
- `routes/adminSetting.js:511`
- `services/apSnmpMonitorService.js:7,128`
- `services/backupDrEngine.js:805`
- `services/backupService.js:57`
- `services/database.js:60,63`
- `services/logDatabaseService.js:7,43,45,53,104,114,118,152,175,178`
- `services/mikrotikSnmpMonitorService.js:126,139,143`
- `services/oltNocService.js:212,223,224`
- `services/oltOnuStateService.js:53,66,67`
- `services/oltTrafficStatsService.js:62,72`

## AUTOINCREMENT — 35 file, 105 baris

- `apps/acslite/acs-ubuntu/engine/store.js:34`
- `apps/acslite/acs-ubuntu/panel/cwmpauth.js:54`
- `apps/acslite/acs-ubuntu/panel/server.js:62`
- `apps/acslite/engine/store.js:34`
- `apps/acslite/panel/cwmpauth.js:54`
- `apps/acslite/panel/server.js:62`
- `config/agentManager.js:18,33,42,55,73,86,103,114`
- `config/billing.js:224,237,251,269,303,328,340,367,380,398,419,440,458,475,489,500,512,524,537,548,561,569,585,596,606,643,651,741,923,1124,1182,5281`
- `routes/adminBilling.js:1303,1527`
- `routes/adminCableNetwork.js:87,107,160`
- `routes/adminHotspot.js:24,937,1017`
- `services/acslite/schema.js:24,33,77,90,96`
- `services/apSnmpMonitorService.js:136`
- `services/customerConnections.js:14`
- `services/email/otp.js:15`
- `services/email/sender.js:14`
- `services/faceVerifyService.js:94`
- `services/fnmsCableService.js:83,110`
- `services/fnmsCoreService.js:62`
- `services/fnmsOutageService.js:39,65`
- `services/fnmsSpliceService.js:32,48`
- `services/fnmsSplitterService.js:34,55,70`
- `services/gis/schema.js:11,39,52,65,75,90,102,123,137,154,172,185,196,212,222`
- `services/invoicePdfService.js:31`
- `services/megadataMigrationService.js:115`
- `services/mikrotikProvisioningQueue.js:27`
- `services/mikrotikSnmpMonitorService.js:127`
- `services/oltNocService.js:186,213`
- `services/oltOnuStateService.js:54,70`
- `services/oltTrafficStatsService.js:63`
- `services/registrationDraftService.js:105`
- `services/registrationFormService.js:61,75`
- `services/waEventLog.js:23`
- `services/whatsappOutboundQueue.js:159,182`
- `services/wireguardHubService.js:46`

## GROUP BY (review strict) — 36 file, 109 baris

- `apps/acslite/acs-ubuntu/engine/store.js:160`
- `apps/acslite/engine/store.js:160`
- `config/agentAdminCommands.js:337`
- `config/agentWhatsAppCommands.js:521,589`
- `config/billing.js:2984,6053,6113,6425,6498`
- `config/telegramBot.js:258`
- `controllers/hrisController.js:123`
- `routes/adminBilling.js:407,823,1335,1347,2539,5916,5949,8007,9653,9691,10583`
- `routes/adminCableNetwork.js:427,764,1560,1721`
- `routes/adminCollectors.js:62`
- `routes/adminInstallationJobs.js:95`
- `routes/adminOlt.js:284,388`
- `routes/collectorDashboard.js:172,186`
- `routes/publicVoucher.js:302`
- `routes/technicianCableNetwork.js:35,186,278`
- `routes/technicianDashboard.js:171,1502,3325`
- `services/acslite/customerAudit.js:258`
- `services/authSecurityService.js:2246,2257,2270`
- `services/fcmDeviceService.js:1198,1218,1227,1895`
- `services/financeAnalytics.js:40,248,274`
- `services/financeService.js:436,473,548,573,594,596,979,1341,1403,1529,1704,1885,1894,1932,1942,2052`
- `services/fnmsCableService.js:197`
- `services/fnmsCoreService.js:117`
- `services/fnmsSpliceService.js:107`
- `services/gis/queueService.js:88`
- `services/gis/repository.js:106`
- `services/mikrotikSnmpMonitorService.js:607,609`
- `services/monitoringService.js:248,255,262,270,278,285,296,307,742,1277,1300,1322,1342`
- `services/noc/nocAlertIncidentService.js:397`
- `services/noc/nocOperationsService.js:131,269,277,284,304`
- `services/oltNocService.js:720,723`
- `services/oltTrafficStatsService.js:252`
- `services/userManagementService.js:145,154,495`
- `services/voucherSalesService.js:256,394,396,398,403`
- `services/whatsappOutboundQueue.js:608,659`
- `utils/mapQuality.js:67,76,111`

## GROUP_CONCAT / IFNULL — 8 file, 13 baris

- `apps/acslite/acs-ubuntu/panel/cwmpauth.js:82`
- `apps/acslite/panel/cwmpauth.js:82`
- `config/agentManager.js:618,643,649`
- `routes/adminBilling.js:1017`
- `routes/adminTechnicians.js:25`
- `routes/technicianAuth.js:187`
- `services/financeService.js:1937,1938`
- `utils/mapQuality.js:65,74,110`

## COLLATE NOCASE — 4 file, 6 baris

- `apps/acslite/acs-ubuntu/panel/server.js:59`
- `apps/acslite/panel/server.js:59`
- `services/acslite/customerAudit.js:217,234,289`
- `services/customerConnections.js:15`

## BEGIN IMMEDIATE/EXCLUSIVE — 8 file, 10 baris

- `apps/acslite/acs-ubuntu/engine/store.js:46`
- `apps/acslite/acs-ubuntu/panel/server.js:71`
- `apps/acslite/engine/store.js:46`
- `apps/acslite/panel/server.js:71`
- `routes/cashierDashboard.js:289`
- `services/backupDrEngine.js:180,208`
- `services/dbService.js:116`
- `services/gis/db.js:44,47`

## LIKE (case-sensitive di PG) — 43 file, 185 baris

- `config/billing.js:1848,2038,2275,2276,2281,2282,2338,2339,2344,2345,2925,4742,4794,4795,4796,4797,4798,4799,4800,4801,4802,4803,6063,6141`
- `config/telegramManualInvoice.js:197`
- `config/whatsapp-collector-commands.js:110,113`
- `config/whatsapp.js:3742`
- `config/whatsappManualInvoice.js:190`
- `middleware/uploadAuth.js:79,80,81`
- `routes/adminBilling.js:1017,6011,6063,6476,6477`
- `routes/adminCableNetwork.js:2315`
- `routes/adminFcmManagement.js:340,342,344,346,348`
- `routes/adminFinance.js:1046`
- `routes/adminInstallationJobs.js:35,241`
- `routes/adminOlt.js:804,938`
- `routes/adminPushBroadcast.js:83`
- `routes/adminWhatsAppBroadcast.js:110,113,190`
- `routes/agent.js:585,593`
- `routes/apiDiagnostics.js:46`
- `routes/cashierDashboard.js:171,172`
- `routes/technicianCableNetwork.js:277,321,799`
- `routes/technicianDashboard.js:1454,1955,1978,2025,2048,2431,2443,4165`
- `services/acslite/customerAudit.js:224`
- `services/acslite/mapping.js:114,180`
- `services/authHistoryService.js:109,145`
- `services/authSecurityService.js:2344,2348`
- `services/backupDrEngine.js:580`
- `services/digitalSignature/digitalSignatureService.js:1207,1220`
- `services/fcmDeviceService.js:1325,1326,1327,1328,1329,1330,1538,1539,1540,1541,1542,1543`
- `services/financeService.js:106,220,260,509,842,844,847,852,899,901,904,921,965,966,967,970,1146,1358,1546,1712`
- `services/fnmsCableService.js:154,188`
- `services/fnmsSplitterService.js:229`
- `services/googleOAuthService.js:1224,1269`
- `services/inventoryService.js:93`
- `services/logDatabaseService.js:175`
- `services/mikrotikLive.js:51,52`
- `services/mikrotikMirrorService.js:204,214,255,265`
- `services/monitoringService.js:228,233,448,476,485,595,604,700,709,958,980`
- `services/noc/adapters/pppoeMonitoringAdapter.js:28,29,30,31,32,33,34,35,36,120`
- `services/noc/nocAccountService.js:82`
- `services/noc/nocAlertIncidentService.js:175`
- `services/oltNocService.js:653,677`
- `services/oltService.js:759,760,761,762,763,764,765,766,767,904,905,906,907,908,909,910,911,922,923,924,934,940,947,988,1032,1034`
- `services/voucherSalesService.js:212,217`
- `services/waEventLog.js:113`
- `utils/mapLayers.js:877,878,890,899,906,913,920,927`

