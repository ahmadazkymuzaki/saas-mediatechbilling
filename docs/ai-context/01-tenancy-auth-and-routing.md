# 01 — Tenancy, Auth & Routing

Baca dokumen ini sebelum menyentuh: `app.js`, middleware, rute login, query yang memakai `tenant_id`, quota/fitur paket, settings per workspace, upload file.
Semua fakta di sini diverifikasi dari kode; kalau kode berubah, ubah dokumen ini (indeks mount rute lengkap ada di `04-workers-and-auto-index.md`).

## 1. Dua jenis host

| Host | Penanda di `req` | Yang dilayani |
|---|---|---|
| **Platform** (`SAAS_BASE_DOMAIN` polos, `www`, `api`, `admin`, … = slug terpesan) | `req.isPlatformHost = true`, `req.tenant` kosong | `/` (landing SaaS), `/pricing`, `/register`, `/login`, `/forgot-password`, `/reset-password`, `/api/saas`, `/superadmin`, `/saas/payment/webhook`, `/health` |
| **Workspace tenant** (`{slug}.{SAAS_BASE_DOMAIN}` atau custom domain terverifikasi di `tenant_domains`) | `req.tenant = { id, slug, name, status, effectiveStatus, … }` | `/` = Mini-CMS ISP (`routes/public.js`), `/admin`, `/noc`, `/technician`, `/collector`, `/cashier`, `/agent`, `/customer`, dst. |

- Penentuan host: `middleware/tenantResolver.js` → `tenantResolver`. Urutan: subdomain → custom domain → (hanya dev) `/w/:slug`, header `X-Tenant-Slug`, cookie `mt_workspace` → `PG_FALLBACK_TENANT_SLUG` (mode transisi/akses via IP).
- Rute milik platform didaftarkan lewat `registerPlatformRoute()` (daftar awal di `routes/saasPublic.js`, `/superadmin` di `routes/superadminAuth.js`). `platformHostGate` menolak path lain di host platform dengan halaman "workspace tidak ditemukan". Karena itu **halaman baru di host platform wajib didaftarkan** lewat `registerPlatformRoute`, kalau tidak 404 di sana.
- `routes/saasPublic.js` memanggil `next('router')` bila `req.tenant` ada atau host bukan platform, sehingga `/` milik tenant tidak tertimpa landing SaaS. Ada test yang menjaganya (`tests/saas/platform-commercial.test.js`).
- Tenant `suspended`/`expired`/`cancelled`: `tenantStatusGate` menutup portal; `/admin` dialihkan ke `/admin/subscription`; path yang selalu boleh: webhook pembayaran, `/admin/login`, `/admin/logout`, `/admin/sso`, `/admin/verify-2fa`, `/admin/subscription`, `/public/pki/`.

## 2. Alur hidup satu request (urutan di `app.js`)

```
clientIpMiddleware                      utils/ipSecurityUtils (req.clientIp; jangan pakai req.ip / X-Forwarded-For langsung)
 └ tenantResolver                       middleware/tenantResolver — set req.tenant | req.isPlatformHost, lalu
                                        melanjutkan rantai di dalam runWithTenant(req.tenant)  [AsyncLocalStorage]
 └ helmet + securityHeadersMiddleware   middleware/securityHeaders (CSP; path "strict script" = /, /privacy, /terms, …)
 └ express.json / urlencoded (rawBody)  rawBody dipakai verifikasi webhook
 └ session (store = public.user_sessions via connect-pg-simple, cookie `admin_session`)
 └ tenantSessionGuard                   sesi wajib bertanda tenantId yang sama dgn req.tenant.id; kalau beda sesi dibuang
 └ platformHostGate → tenantStatusGate
 └ quotaGuardService.featureGate        fitur premium per paket (GIS/FNMS, NOC OLT, TTE, WA broadcast, APK, custom domain)
 └ saasPlatformBridge                   mode pemeliharaan platform, banner pengumuman, bar impersonasi, last-active
 └ i18n, passport, scanGuard, requestContextMiddleware
 └ csrfOriginGuard                      cek Origin/Referer untuk non-GET (bukan token CSRF); webhook/Bearer dikecualikan
 └ routes/saasPublic  +  /superadmin    (hanya bila DB_ENGINE=postgres)
 └ static/uploads per tenant            services/saas/tenantStorage.staticUploads
 └ … portal & modul (lihat indeks mount di 04)
```

Konteks DB: `services/pgPool.js` → `applyContext()` memanggil `set_config('app.current_tenant_id', <uuid>, …)` dan `set_config('app.bypass_rls', 'on'|'off', …)` dari `services/tenantContext.js` untuk **setiap** query (di dalam transaksi bersifat lokal-transaksi). Policy RLS memakai fungsi `public.app_current_tenant_id()` dan `public.app_bypass_rls()` (migrasi 002/008).

API `services/tenantContext.js`: `runWithTenant(tenant, fn)`, `runAsPlatform(fn)`, `runOutsideTenant(fn)`, `getCurrentTenant()`, `getCurrentTenantId()`, `isPlatformContext()`, `requireTenantId()`.

- **Tanpa konteks tenant & bukan platform → fail-closed**: SELECT 0 baris, INSERT ke tabel tenant gagal (tenant_id NULL).
- `runAsPlatform` = `bypass_rls=on` (lihat semua tenant). Hanya untuk: `/superadmin`, migrasi/import, orkestrator worker, resolver tenant, `quotaGuardService.getEntitlements()` (baca paket tenant), `platformAuthService`.
- **Callback multer berjalan di luar AsyncLocalStorage** → kirim `req` ke `tenantStorage` (tenant diambil dari `req.tenant`).
- Worker/cron/bot WA harus dibungkus `runWithTenant`. Orkestrator melakukannya otomatis (lihat `04`).

## 3. Akses database

| Modul | Peran |
|---|---|
| `services/dbService.js` | **Fasad resmi** untuk kode baru: `dbGet`, `dbAll`, `dbRun`, `dbTransaction(cb)`, `query`. Di mode postgres = `pgPool`. |
| `services/pgPool.js` | `pg.Pool` runtime (`APP_DATABASE_URL`, role `mediatech_app`, NOSUPERUSER NOBYPASSRLS); transaksi bersarang → SAVEPOINT; `getOwnerPool()` hanya untuk migrasi |
| `services/pg/sqlTranslator.js` | Mengubah SQL legacy (`?`, `datetime('now')`, dll.) ke PG; SQL native (`$1`, tanpa `?`) lolos tanpa diubah |
| `services/database.js`, `services/dbConnection.js` | Shim kompatibel sqlite3 di atas `pgPool` (`services/pg/legacySqliteShim.js`) untuk kode lama. **Jangan tambah pemakaian baru.** |

Aturan: jangan `require('sqlite3')`, jangan menyentuh `data/billing.db` di mode SaaS (`tests/saas/no-sqlite-in-saas.test.js`). Jumlah sintaks SQLite per file tidak boleh bertambah dari baseline (`tests/saas/static-sql-audit.test.js`) → tulis SQL native PostgreSQL.

## 4. Delapan portal login

| Portal | Mount & login | Penanda sesi | Guard |
|---|---|---|---|
| Superadmin | `/superadmin/login` (+`/login/2fa`) — `routes/superadminAuth.js`, `routes/superadmin.js`, `routes/superadmin/*` | `superadminId`, `superadminEmail`, `superadminName`, `superadminSeenAt` | `requireSuperadmin` + RBAC `services/saas/superadminRbac.js` (`super_owner`, `billing_finance`, `support_ops`), 2FA TOTP, idle timeout `SAAS_SUPERADMIN_IDLE_MS` |
| Admin ISP | `/admin/login` — `routes/adminAuth.js` | `isAdmin`, `adminId`, `adminUser`, `adminRole` (+ `isApiToken` untuk Bearer) | `adminAuth` (`routes/adminAuth.js`) + `blockTechnicianAccess` |
| NOC | `/noc` — `routes/noc.js` | `isNoc`, `nocId`, `nocUser` | `requireNocAuth`, `requireNocPermission` (`middleware/nocAuth.js`); `blockNocFromAdmin` menutup `/admin` bagi NOC |
| Teknisi | `/technician/login` — `routes/technicianAuth.js` | `technicianSessionId` | `technicianAuth` |
| Kolektor | `/collector/login` — `routes/collectorAuth.js` | `collectorToken` | `collectorAuth` |
| Kasir | `/cashier/login` — `routes/cashierAuth.js` | `cashierToken` | `cashierAuth` |
| Agen | `/agent/login` — `routes/agentAuth.js` | `agentId` | cek `req.session.agentId` di `routes/agent.js` |
| Pelanggan | `/customer` — `routes/customerPortal.js` (+ `routes/customerAuthGoogle.js`) | `customer_username`, `customer_phone` | cek sesi di `routes/customerPortal.js` |

Tambahan: `/employee` (absensi karyawan, memakai `technicianAuth`). `authGate(role)` (`middleware/authGuard.js`) = rate limit + captcha pada form login portal. Login admin dua langkah memakai `tempAdminId`/`tempAuthRole` sampai `/admin/verify-2fa`.

Login terpadu di host platform (`/login`, `services/saas/platformAuthService.js`): mencari workspace dari email/username, lalu SSO satu-kali ke `{slug}.domain/admin/sso?token=…` (`routes/saasTenantSso.js`). Token SSO/reset/impersonasi disimpan sebagai **hash** di `public.saas_auth_tokens`, sekali pakai (reset password berlaku 30 menit).

Semua sesi memakai store yang sama (`public.user_sessions`) dan **dipaku ke tenant** oleh `tenantSessionGuard` → login tenant A tidak berlaku di tenant B.

## 5. Kuota & fitur paket — `services/quotaGuardService.js`

- Batas dari `saas_plans` (`max_customers`, `max_routers`, `max_olts`, `max_aps`, `max_admins`, `features` JSONB), ditimpa `tenants.custom_quota`. `NULL` = tanpa batas. Tenant `is_default` tanpa paket = tanpa batas; tenant lain tanpa paket = fail-closed.
- Pakai: `assertCanAdd(resource)` sebelum INSERT pelanggan/router/OLT/AP/admin (melempar `QuotaExceededError`), `requireFeature('gis_fnms')` / `assertFeature` / `hasFeature`, `getEntitlements()`, `summary()`, `invalidate()`.
- `FEATURE_ROUTES` memetakan prefix URL ke fitur premium; `featureGate` (global di app.js) menutupnya otomatis. Fitur: `whatsapp_bot`, `noc_olt`, `gis_fnms`, `digital_signature`, `custom_domain`, build APK (default mati).
- Cek "hitung lalu insert" tidak atomik — kuota adalah batas komersial, bukan batas keamanan.

## 6. Settings & secret per tenant

- `config/settingsManager.js` (`getSetting`, `getSettingsWithCache`, `updateSetting`, …) tetap **sinkron**. Di mode postgres ia membaca cache dari `services/saas/tenantSettingsStore.js` (tabel `public.tenant_settings`, RLS). Cache dimuat `ensureLoaded()` oleh resolver tenant/orkestrator, disegarkan tiap `TENANT_SETTINGS_TTL_MS`.
- Secret: satu baris `secret:<dotted.path>` dengan `is_encrypted=true`, AES-256-GCM (`services/saas/saasCrypto.js`, AAD = tenantId + key, kunci `SAAS_MASTER_KEY`). Kehilangan kunci = secret tak terbaca.
- `config/tenantMode.js`: `isPostgres()` dan `activeTenantId()`; `config/dbEngineDefault.js`: kosong + `DATABASE_URL`&`APP_DATABASE_URL` terisi → postgres.
- `settings.json` / `.env` kini hanya konfigurasi **server/platform**; jangan menaruh setting per-ISP di sana. Pengaturan platform (branding, kontak dukungan) ada di `services/saas/platformSettingsService.js` (`saas_platform_settings`).
- Boundary: `runOutsideTenant()` untuk membaca konfigurasi server dari dalam request tenant.

## 7. Storage file per tenant — `services/saas/tenantStorage.js`

Layout `storage/tenants/<tenantId>/{private_uploads,public/uploads}/…` (root dapat diubah `TENANT_STORAGE_ROOT`); URL `/uploads/...` tidak berubah, `staticUploads()` mengikat folder ke tenant request. Tanpa tenant (mode lama) memakai `private_uploads/` & `public/uploads/` di root proyek. API: `storageRoot(req)`, `resolvePath`, `ensureDir`, `relativeToRoot`, `staticUploads`.

## 8. Boundary Tenant vs Superadmin

Hanya `/superadmin` (konteks platform) yang boleh: update aplikasi (`services/saas/appUpdateService.js`), `pg_dump` (`services/saas/dbBackupService.js`), kesehatan server/worker (`services/saas/systemHealthService.js`), kelola paket/kupon/invoice platform, impersonasi.

Di sisi tenant, `middleware/saasPlatformOperationGuard.js` (dipasang di app.js, `PATHS`) menutup operasi yang menyentuh server bersama: `/admin/update/*`, `/admin/billing/system/*`, backup/restore/info database file lama dan log server di `/admin/settings/*`, upload kredensial FCM (`/admin/settings/upload-fcm-json`), editor tema CMS (`/admin/cms/editor`), dan flush cache in-memory bersama. Fitur baru yang mengubah/membaca sumber daya **bersama** (file server, cache global, proses, kredensial satu-proyek) wajib ditambahkan ke daftar itu atau dipindah ke `/superadmin`. Ekspor data workspace sendiri: `services/saas/workspaceExportService.js` (`/admin/workspace-export`).

## 9. Migrasi SQLite (billing.db) ke workspace
- Wizard 2 langkah: analisis dry-run → eksekusi. Pintu masuk: `/admin/settings/migrate-sqlite` (hanya `adminRole = super_admin`, kuota berlaku) dan `/superadmin/tenants/:id/import-sqlite` (RBAC `tenants.manage`, boleh override kuota → `tenants.custom_quota` + audit `tenant.quota_override_import`).
- `sqlite3` HANYA dimuat di proses anak `scripts/saas/sqlite-workspace-import-worker.js` (fork dari `services/saasSqliteImporterService.js`); proses utama tetap bebas sqlite3.
- Worker memakai `APP_DATABASE_URL` (RLS aktif, `app.current_tenant_id` = tenant tujuan; role SUPERUSER/BYPASSRLS ditolak), satu transaksi, `pg_advisory_xact_lock` per tenant.
- id SQLite tidak pernah disalin: id baru dialokasikan dari sequence (`nextval`) sebelum INSERT, lalu FK terdeklarasi + kolom `*_id` implisit dipetakan lewat `services/saas/sqliteImport/relationRegistry.js`. **Kolom referensi baru tanpa FK wajib didaftarkan di registry** (dijaga `tests/saas/sqlite-workspace-import.test.js`); kolom tak terdaftar berisi data mengunci impor.
- File sementara: `storage/tmp-migrations/<job_uuid>/`, dihapus saat selesai/gagal/batal atau > 2 jam (job orkestrator `sqlite_import_cleanup`). Riwayat: tabel `tenant_migration_jobs` (migrasi 017).

