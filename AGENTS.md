# AGENTS.md — MediaTech Digital Billing (SaaS Multi-ISP)

Peta konteks cepat untuk agen AI (Codex, Cursor, Copilot, dll.; isi sama dengan `CLAUDE.md` — ubah keduanya bersamaan). Bahasa kerja: **Indonesia** (laporan, komentar commit/PR). Kode & identifier: ikuti gaya project.
Konteks mendalam ada di `docs/ai-context/` (lihat "Kapan membaca apa"). Jangan menebak path/tabel/fungsi — cek dengan grep atau indeks otomatis.

## 1. Project Snapshot
- **Produk:** billing ISP / RT-RW Net multi-tenant (SaaS) oleh MediaTech Digital; pelanggan, tagihan, pembayaran, jaringan, teknisi, otomasi.
- **Stack:** Node.js + Express 5 + EJS (SSR), entry `app.js`; frontend di `views/` dan `public/`. Peran Claude: senior engineer + arsitek + keamanan + UI/UX.
- **Database:** PostgreSQL via `pg.Pool` (`services/pgPool.js`); schema `public` (bisnis + platform SaaS), `gis` (peta, indeks GiST), `logs` (riwayat besar). Migrasi di `migrations/postgres/`.
- **Multi-ISP:** setiap tabel bisnis punya `tenant_id` + Row Level Security; satu proses melayani banyak workspace (subdomain / domain kustom).
- **Mode lama (SQLite single-tenant)** masih ada sebagai fallback kompatibilitas; kode baru **hanya** menargetkan PostgreSQL/SaaS.

## 2. Golden Rules (jangan dilanggar)
1. **Semua query lewat `services/dbService.js`** (`dbGet/dbAll/dbRun/dbTransaction`) di dalam konteks tenant (`services/tenantContext.js`, AsyncLocalStorage; tenant diset oleh `middleware/tenantResolver.js`). Tanpa konteks = fail-closed (0 baris). Dilarang membypass RLS kecuali `runAsPlatform()` di area `/superadmin`, orkestrator worker, dan resolver. Jangan menambah pemakaian `services/database.js` / `services/dbConnection.js` (shim lama) atau `sqlite3`.
2. **Routing dua mode host.** Host platform (domain root): `/` = landing SaaS, `/pricing`, `/register`, `/login`, `/superadmin` (rute baru wajib `registerPlatformRoute`). Host workspace tenant: `/` = Mini-CMS `routes/public.js`, lalu `/admin`, `/noc`, `/technician`, `/collector`, `/cashier`, `/agent`, `/customer`. Sesi dipaku ke tenant (`middleware/tenantSessionGuard.js`).
3. **SQL PostgreSQL murni:** placeholder `$1..$n` (translator `services/pg/sqlTranslator.js` hanya untuk kode lama), `ON CONFLICT`, `GROUP BY` ketat, `DISTINCT ON`, keunikan komposit `UNIQUE (tenant_id, ...)`. Tanpa `datetime('now')`, `INSERT OR REPLACE`, `PRAGMA` (dijaga `tests/saas/static-sql-audit.test.js`).
4. **Settings & secret per tenant** lewat `config/settingsManager.js` (tabel `tenant_settings`, secret AES-256-GCM, kunci `SAAS_MASTER_KEY`). File upload per tenant lewat `services/saas/tenantStorage.js` → `storage/tenants/<tenant_id>/` (selalu kirim `req`; callback multer di luar AsyncLocalStorage). Jangan menaruh setting ISP di `.env`/`settings.json`.
5. **Batas keamanan tenant vs superadmin:** update aplikasi, `pg_dump`, kesehatan server, paket/kupon/invoice platform hanya di `/superadmin`. Rute tenant yang menyentuh sumber daya bersama harus lewat `middleware/saasPlatformOperationGuard.js`. Kuota/fitur paket: `services/quotaGuardService.js` (`assertCanAdd`, `requireFeature`).
6. **STABILITY FIRST. DATA SAFETY FIRST.** Billing production tidak boleh dikorbankan demi tampilan lebih modern.

## 3. Peta Portal & Sesi (mount di `app.js`)
| Portal | Prefix | Penanda sesi | Guard / file |
|---|---|---|---|
| Superadmin | `/superadmin` | `superadminId` (+2FA `superadminPending`) | `requireSuperadmin` di `routes/superadminAuth.js`, RBAC `services/saas/superadminRbac.js` |
| Admin ISP | `/admin` | `isAdmin`, `adminId`, `adminRole` | `adminAuth` di `routes/adminAuth.js` + `blockTechnicianAccess` |
| NOC | `/noc` | `isNoc`, `nocId` | `middleware/nocAuth.js` (`requireNocAuth`, `requireNocPermission`) |
| Teknisi | `/technician` | `technicianSessionId` | `technicianAuth` di `routes/technicianAuth.js` |
| Kolektor | `/collector` | `collectorToken` | `collectorAuth` di `routes/collectorAuth.js` |
| Kasir | `/cashier` | `cashierToken` | `cashierAuth` di `routes/cashierAuth.js` |
| Agen | `/agent` | `agentId` | `routes/agentAuth.js`, `routes/agent.js` |
| Pelanggan | `/customer` | `customer_username` | `routes/customerPortal.js`, `routes/customerAuthGoogle.js` |

Urutan middleware global: `tenantResolver` → helmet/CSP → session → `tenantSessionGuard` → `platformHostGate` → `tenantStatusGate` → `quotaGuardService.featureGate` → `saasPlatformBridge` → `csrfOriginGuard`. Rincian: `docs/ai-context/01-tenancy-auth-and-routing.md`.

## 4. Checklist Fitur/Endpoint Baru
1. Cari implementasi serupa dulu (indeks `docs/ai-context/04-workers-and-auto-index.md`); perluas, jangan duplikasi.
2. Rute: pasang guard portal yang benar; di host platform daftarkan `registerPlatformRoute`; fitur premium → tambah ke `FEATURE_ROUTES` / `requireFeature`.
3. Data: query lewat `services/dbService.js`; kolom/tabel baru lewat file migrasi baru (`tenant_id`, `UNIQUE (tenant_id, ...)`, RLS); jangan percaya `tenant_id` dari input pengguna.
4. Kuota: sebelum INSERT pelanggan/router/OLT/AP/admin panggil `assertCanAdd`.
5. Secret/kredensial: simpan lewat `settingsManager` (terenkripsi), tidak pernah di log, respons, atau `views/`.
6. Upload/file: `services/saas/tenantStorage.js`; validasi tipe & ukuran; jangan menulis ke path global.
7. Worker/cron: job orkestrator (bukan `setInterval` liar); aman diulang; lewati saat `SAAS_SAFE_BOOT`.
8. UI: pakai komponen/CSS yang sudah ada; uji lebar 375px, 768px, 1366px; jangan menambah radius besar atau gaya generik.
9. Tes: tambah/ubah test di `tests/saas/` bila menyentuh tenancy, RLS, auth, atau pembayaran.
10. Selesai: `npm run test:saas`, `npm run ai:map`, laporan Indonesia (temuan, file diubah, dampak, hasil uji, sisa risiko).

## 5. Aturan Kerja (ringkasan aturan project)
- **Prosedur:** Inspect → Analyze → Plan → Implement → Validate → Review → Report. Pekerjaan berdampak besar: minta persetujuan dulu.
- **Prinsip:** pelajari implementasi existing; perbaiki, jangan rewrite; jangan membangun ulang fitur yang ada; jangan hapus fitur tanpa izin; tanpa dummy pengganti integrasi nyata; tidak keluar dari scope; hindari duplikasi, dependency baru yang tak perlu.
- **Database:** produksi = data kritis. Tidak pernah reset DB; tidak ada migrasi destruktif tanpa persetujuan; periksa relasi sebelum ubah skema; migrasi idempoten & kompatibel data lama (pola di `docs/ai-context/02-database-schema-index.md`). File migrasi yang sudah diterapkan **tidak boleh diubah** — buat file baru.
- **Keamanan:** tanpa secret di source (pakai env/settings terenkripsi); validasi input di backend; auth + otorisasi tiap endpoint; cegah SQLi, XSS, CSRF (`csrfOriginGuard`), IDOR (selalu scoping `tenant_id`/pemilik), privilege escalation; rate limit; jangan ubah konfigurasi keamanan produksi tanpa alasan jelas.
- **Integrasi existing wajib kompatibel:** MikroTik RouterAPI/SNMP, PPPoE, Hotspot, IP statis, OLT ZTE/HiOSO/HSGQ, ACS Lite/TR-069, WhatsApp (Baileys), Telegram, FCM, payment gateway (Tripay/Midtrans/Xendit), worker & cron. Jangan ganti mekanismenya tanpa audit + persetujuan.
- **UI/UX:** modern, bersih, konsisten, responsif (desktop/tablet/HP), state loading/kosong/error/sukses jelas, komponen reusable, radius kecil (6–8px), tanpa gaya "template AI". Dashboard Admin/Customer/Collector satu identitas visual.
- **Kode:** ikuti pola project; pisahkan logika bisnis dari presentasi; error handling & logging aman (tanpa membocorkan secret); hindari `any`; build/test dijalankan setelah perubahan.
- **Git:** cek `git status` dulu; jangan hapus perubahan lokal; tanpa force push / ubah histori tanpa izin; push SaaS hanya ke remote `saas` (`main`), bukan `origin`; commit/push hanya bila diminta.
- **Laporan akhir** (Indonesia): temuan, perbaikan, file diubah, dampak, hasil uji, risiko/sisa. Jangan klaim berhasil sebelum diverifikasi.

## 6. Quick Command Cheat Sheet
| Tujuan | Perintah |
|---|---|
| Jalankan server (produksi/dev) | `npm start` / `npm run dev` (port dari `.env`; mode SaaS bila `DATABASE_URL`+`APP_DATABASE_URL` terisi) |
| Uji lokal SaaS ke DB `_smoke` terisolasi | `npm run saas:smoke-db` lalu `npm run saas:local` |
| Migrasi skema / status | `npm run db:migrate` / `npm run db:migrate:status` (owner `DATABASE_URL`; otomatis saat boot kecuali `PG_AUTO_MIGRATE=false`) |
| Buat role runtime aplikasi | `npm run db:create-app-role` |
| Seed data SaaS (paket, tenant default) | `npm run db:seed-saas` |
| Buat akun superadmin | `npm run saas:create-superadmin` |
| Validasi SQL / smoke PG | `npm run db:validate-sql` / `npm run db:smoke-pg` |
| Test SaaS (butuh DB `_smoke`) | `npm run test:saas` (atau `node --test tests/saas/<file>.test.js`) |
| Perbarui peta AI | `npm run ai:map` · cek basi/rujukan rusak: `npm run ai:map:check` |
| Instalasi pertama via web | buka host server → wizard `/setup` (token tampil di console) |

Dilarang menguji terhadap DB produksi: tes/seed hanya ke DB berakhiran `_smoke`.

## 7. Fast Feature-to-File Jump Table
Format: Domain · Route masuk · Service/config inti · Direktori view. (Indeks lengkap: `docs/ai-context/04-workers-and-auto-index.md`.)

| Domain | Entry Route | Core Service(s) | Views Dir |
|---|---|---|---|
| SaaS Public & Onboarding | `routes/saasPublic.js` (`/`, `/pricing`, `/register`, `/login`) | `services/saas/onboardingService.js`, `platformAuthService.js`, `services/tenantProvisioningService.js` | `views/platform/portal` |
| Superadmin (control plane) | `routes/superadmin.js`, `routes/superadminAuth.js`, `routes/superadmin/` | `services/saas/superadminService.js`, `superadminRbac.js`, `systemHealthService.js`, `appUpdateService.js` | `views/platform/superadmin` |
| Tenant Admin Auth & Users | `routes/adminAuth.js`, `routes/adminUsers.js` (`/admin/login`, `/admin/users`) | `middleware/authGuard.js`, `middleware/tenantSessionGuard.js`, `services/quotaGuardService.js` | `views/admin/users`, `views/admin/security` |
| Langganan & kuota tenant | `routes/adminSubscription.js` (`/admin/subscription`) | `services/saas/saasBillingService.js`, `couponService.js`, `customDomainService.js` | `views/admin/saas` |
| Customers & PSB | `routes/adminBilling.js`, `routes/publicRegistration.js`, `routes/adminInstallationJobs.js`, `routes/customerPortal.js` | `services/customerSummaryService.js`, `customerConnections.js`, `customerAuthService.js` | `views/admin/customers`, `views/customer` |
| Invoices & Billing | `routes/adminBilling.js` (`/admin/billing`), `routes/adminFinance.js` | `config/billing.js`, `services/invoiceBalance.js`, `invoicePdfService.js` | `views/admin/billing`, `views/admin/finance` |
| Payment Gateways | `routes/payment.js` (`/payment/webhook/...`), `routes/quickPay.js` | `config/paymentGateway.js`, `config/payment-gateways.js`, `services/saas/tenantWebhook.js` | `views/public` |
| Kasir / Kolektor / Agen / Voucher | `routes/cashierDashboard.js`, `routes/collectorDashboard.js`, `routes/agent.js`, `routes/publicVoucher.js`, `routes/adminVoucherSales.js` | `services/collectorService.js`, `agentService.js`, `voucherSalesService.js` | `views/cashier`, `views/collector`, `views/agent`, `views/admin/voucher` |
| MikroTik & WireGuard Hub | `routes/adminMikrotik.js`, `routes/admin/routers.js` (`/admin/routers`) | `config/mikrotik.js`, `services/wireguardHubService.js`, `mikrotikSync.js`, `mikrotikProvisioningQueue.js` | `views/admin/mikrotik`, `views/admin/routers` |
| MikroTik SNMP Dashboard | `routes/adminMikrotik.js` | `services/mikrotikSnmpMonitorService.js` | `views/admin/mikrotik` |
| OLT NOC & Multi-Vendor (HiOSO/ZTE/HSGQ) | `routes/adminOlt.js` (`/admin/network`) | `services/hiosoSnmpService.js`, `hiosoTelnetService.js`, `zteService.js`, `oltService.js`, `oltNocService.js` | `views/admin/network` |
| Access Point SNMP | `routes/adminAccessPoint.js` (`/admin/network/ap`) | `services/apSnmpMonitorService.js`, `accessPointService.js` | `views/admin/network` |
| NOC portal | `routes/noc.js` (`/noc`) | `middleware/nocAuth.js`, `services/noc/nocMonitoringWorker.js`, `services/noc/adapters/mikrotikAdapter.js` | `views/noc`, `views/admin/noc` |
| ACS Lite (TR-069) | `routes/adminAcsLite.js` (`/admin/acslite/...`) | `services/acslite/client.js`, `sync.js`, `mapping.js` | `views/admin/acslite` |
| GIS & FNMS Fiber | `routes/adminGis.js`, `routes/gisApi.js`, `routes/adminCableNetwork.js` (`/admin/cable-network`) | `services/gis/db.js`, `services/fnmsCableService.js`, `fnmsCoreService.js` | `views/admin/cable-network` |
| WhatsApp & Telegram Bot | `routes/adminWhatsAppChats.js`, `routes/adminWhatsAppBroadcast.js` | `config/whatsapp.js`, `config/telegramBot.js`, `services/saas/tenantModuleScope.js`, `waTenantGuard.js` | `views/admin/whatsapp` |
| FCM & APK Builder | `routes/fcmClientRoutes.js` (`/api/fcm`), `routes/adminFcmManagement.js`, `routes/adminApkBuilder.js` | `services/fcmService.js`, `fcmDeviceService.js`, `apkBuilderService.js` | `views/admin/push` |
| HRIS & Inventory | `routes/adminHris.js`, `routes/adminInventory.js`, `routes/employee.js` | `services/inventoryService.js`, `services/faceVerifyService.js` | `views/admin/hris`, `views/admin/inventory`, `views/employee` |
| Digital Signature (TTE/PAdES) | `routes/adminDigitalSignature.js`, `routes/publicPki.js`, `routes/publicVerifyPdf.js` | `services/pdfSignService.js`, `services/digitalSignature/digitalSignatureService.js` | `views/admin/digital-signature` |
| Teknisi & gangguan | `routes/technicianDashboard.js`, `routes/adminTechnicians.js`, `routes/troubleReport.js` | `routes/technicianAuth.js`, `config/troubleReport.js` | `views/technician` |
| Mini-CMS tenant (`/`) | `routes/public.js`, `routes/adminCMS.js` | `config/corporateWebsite.js`, `config/seoLanding.js` | `views/public`, `views/admin/cms` |
| Migrasi SQLite → workspace | `routes/adminSqliteMigration.js` (`/admin/settings/migrate-sqlite`), `routes/superadmin/tenants.js` (`/superadmin/tenants/:id/import-sqlite`), `routes/sqliteImportWizardRouter.js` | `services/saasSqliteImporterService.js`, `services/saas/sqliteImport/relationRegistry.js`, worker `scripts/saas/sqlite-workspace-import-worker.js` | `views/partials/saas`, `views/admin/saas` |

## 8. Kapan membaca apa (`docs/ai-context/`)
- `01-tenancy-auth-and-routing.md` — sebelum menyentuh `app.js`, middleware, login/sesi 8 portal, `tenantContext`, kuota, settings terenkripsi, storage tenant, batas tenant vs superadmin.
- `02-database-schema-index.md` — sebelum menulis query/migrasi, bekerja dengan RLS, `tenant_id`, schema `gis`/`logs`; berisi inventaris 264 tabel (otomatis).
- `03-network-noc-and-integrations.md` — sebelum menyentuh OLT/ONU, MikroTik, AP, NOC, ACS, WA/Telegram, payment gateway, TTE, GIS.
- `04-workers-and-auto-index.md` — sebelum menambah worker/cron, atau untuk mencari rute/service/tabel (indeks otomatis).

## 9. Fakta yang sering salah diasumsikan
- Gateway terintegrasi hanya **Tripay, Midtrans, Xendit** (tidak ada Duitku). HiOSO: SNMP + Telnet (halaman web OLT hanya cadangan, ada deteksi "Too many connection").
- Portal selain 8 login: `/employee` (absensi). Worker legacy (`startTenantWorker`) hanya melayani tenant default; job lintas-tenant = orkestrator `services/saas/saasWorkerOrchestrator.js`.
- Zona waktu: DB UTC (`timestamptz`), tampilan/cron WIB. Jangan cetak nilai `.env`, kunci, token di jawaban atau dokumen.

## 10. Variabel Lingkungan Penting (nama saja, nilai tidak boleh dicetak)
`DATABASE_URL` (owner, migrasi), `APP_DATABASE_URL` (role runtime), `PG_AUTO_MIGRATE`, `SAAS_BASE_DOMAIN`, `SAAS_MASTER_KEY`, `DEFAULT_TENANT_SLUG`, `TENANT_STORAGE_ROOT`, `SAAS_SAFE_BOOT`, `SAAS_SETUP`, `SAAS_WORKER_CONCURRENCY`, `TRUSTED_PROXY_IPS`, `PG_FALLBACK_TENANT_SLUG` (hanya masa transisi). Contoh lengkap tanpa nilai nyata: `.env.example`.

## 11. Jebakan Teknis yang Sudah Pernah Terjadi
- Timestamp dari `pgPool` kembali sebagai **string** (`'YYYY-MM-DD HH:MM:SS'`, UTC) agar kode lama tetap jalan; `int8`/`numeric` menjadi `Number`. Jangan `new Date(str)` tanpa menyadari zona waktu; tampilkan WIB (+7).
- IP klien: pakai `req.clientIp` (`utils/ipSecurityUtils.js`), bukan `req.ip` / `X-Forwarded-For` mentah.
- Halaman baru di host platform tanpa `registerPlatformRoute` = "workspace tidak ditemukan"; rute tenant baru tanpa guard portal = terbuka.
- Callback multer & timer berjalan di luar AsyncLocalStorage: tenant hilang → query kosong. Bungkus `runWithTenant` atau kirim `req`.
- Cache modul global (Map, singleton, token) tanpa key `tenantId` = kebocoran lintas-tenant. WhatsApp memakai salinan modul per tenant (`services/saas/tenantModuleScope.js`).
- Walk SNMP parsial lalu menimpa data menjatuhkan ONU/AP dari dashboard; selesaikan walk atau pertahankan data lama.
- `services/zteService.js` memuat nilai fallback kunci provisioning tertanam: jangan ditiru atau disalin; pindahkan ke settings terenkripsi bila menyentuhnya.
- EJS menjalankan kode di server: jangan izinkan tenant mengedit template bersama (`views/public/themes`); editor tema ditutup di mode SaaS.
- Tes platform-wide hanya ke DB `_smoke` (`npm run saas:smoke-db`); jangan jalankan terhadap DB produksi.

## 12. Definisi Selesai
- Perubahan terukur, di dalam scope, tanpa regresi modul lain; fitur existing utuh.
- `npm run test:saas` hijau untuk area terkait; UI dicek di 375/768/1366px bila menyentuh tampilan.
- `npm run ai:map` dijalankan dan dokumen `docs/ai-context/` diperbarui bila ada route/service/tabel baru.
- Tidak ada secret di diff (`git diff` dipindai); migrasi baru bersifat additive dan idempoten.
- Laporan akhir menyebut apa yang diverifikasi dan apa yang **tidak** (jangan klaim lebih).

## 13. Aturan Pemeliharaan (wajib)
Setiap kali Anda menambah route baru, service baru, atau tabel migrasi baru, jalankan `npm run ai:map` dan perbarui baris terkait di `docs/ai-context/` sebelum menyelesaikan tugas.
