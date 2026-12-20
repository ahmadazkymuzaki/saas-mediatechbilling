# Audit & Blueprint — Migrasi SQLite → PostgreSQL & Transformasi Multi-ISP SaaS

**Proyek:** MediaTech Digital Billing (v2.1.1) · **Tanggal audit:** 2026-12-19 · **Phase:** 1 (Deep Audit & Blueprint)
**Metode:** pembacaan *read-only* tiga file SQLite (`sqlite_master` + `PRAGMA`) dan pemindaian statis kode runtime.
Tidak ada data, skema, atau kode aplikasi yang diubah pada phase ini.

Lampiran yang dihasilkan otomatis:

- [Lampiran A — Inventaris 245 tabel (PK, UNIQUE, FK, baris, klasifikasi, catatan PG)](pg-saas-audit-appendix-tables.md)
- [Lampiran B — Lokasi setiap syntax SQLite per `file:baris`](pg-saas-audit-appendix-sql-hits.md)

---

## 0. Ringkasan Eksekutif

| Item | Hasil |
|---|---|
| Koneksi `DATABASE_URL` | **OK** — PostgreSQL 18.3 (Windows x64) di `localhost:5432`, database `billing_saas`, **kosong** (0 tabel, hanya schema `public`) |
| Driver Node | `pg` dan `connect-pg-simple` **belum terpasang**; `sqlite3@5.1.7` masih dependency runtime |
| Tabel riil | **245** (public 212 · logs 16 · gis 17) — bukan 249; lihat §1.1 |
| Total baris | billing.db 91.586 · logs.db 644.056 · gis 2.160 → **±737.800 baris** (salinan produksi 2026-12-19 21:01, service di-stop) |
| Kode runtime | 403 file JS, **±183.700 LOC** |
| Call site query | `db.get/all/run/each/exec` 1.237 (121 file) + `dbGet/dbAll/dbRun` 1.623 (134 file) + `dbTransaction` 57 |
| File `require('sqlite3')` runtime | **41** (+ `database/migrate.js` = 42, sesuai brief) |
| DDL runtime | `CREATE TABLE IF NOT EXISTS` 163× di 43 file · `ALTER TABLE` 106× di 14 file · `CREATE INDEX` 103× |
| Integritas data | ✅ **Selesai** — salinan ulang dari produksi (service di-stop) lolos `PRAGMA integrity_check` di ketiga DB; 6 baris yatim FK (§1.2) |

**Kesimpulan:** Phase 2 bisa dimulai (PostgreSQL siap) dan blocker data korup sudah teratasi. Skala pekerjaan Phase 2–8 setara rewrite lapisan data seluruh aplikasi (±2.900 call site + 163 DDL runtime) dan harus dikerjakan bertahap dengan persetujuan per phase sesuai `CLAUDE.md`.

---

## 1. Temuan Kritis (berbeda dari asumsi brief)

### 1.1 Jumlah & nama tabel tidak persis 249

| Database | Brief | Aktual | Selisih |
|---|---:|---:|---|
| `data/billing.db` | 213 | **212** | Tidak ada di DB: `acs_customer_link`, `acs_device_cache`, `acs_device_event`, `acs_task_log`, `noc_user_permissions`. Ada di DB tapi tidak di brief: `attendance_face_checks`, `downtime_logs`, `employee_faces`, `isolir_stage` |
| `data/logs.db` | 16 | 16 | sama |
| `data/mediatech_gis.sqlite` | 20 | **17 riil** | 20 = 17 tabel + 3 shadow table R-Tree internal (`gis_feature_rtree_node/_parent/_rowid`) yang **tidak** dimigrasi |
| **Total** | 249 | **245** | |

Tabel yang disebut brief tetapi tidak ada (mis. `acs_*`, `noc_user_permissions`) perlu dicek apakah dibuat lazily oleh kode (DDL runtime) — jika ya, tetap dibuat di migrasi PG walau baris = 0. Verifikasi Phase 8 harus memakai daftar aktual ini, bukan angka 249.

### 1.2 ✅ `data/billing.db` korup pada salinan pertama — SELESAI dengan salinan ulang

**Status (2026-12-19 21:01):** file diunduh ulang dari produksi setelah service di-stop. Hasil pemeriksaan ulang:

| DB | `integrity_check` | Tabel tak terbaca | Pelanggaran FK |
|---|---|---|---|
| `billing.db` | ok | 0 | 6 |
| `logs.db` | ok | 0 | 0 |
| `mediatech_gis.sqlite` | ok | 0 | 0 |

Skema identik dengan salinan pertama (tidak ada tabel/kolom berubah); hanya jumlah baris yang bertambah sedikit karena data lebih baru.

**Baris yatim (FK menunjuk parent yang sudah tidak ada)** — PostgreSQL akan menolak bila FK aktif saat import:
- `installation_job_status_history` id 1, 2 → `job_id` 1, 2 (tabel `installation_jobs` kosong)
- `technician_activities` id 1–4 → `technician_id = 4` (teknisi id 4 sudah dihapus; data 2026-03-12)

Penanganan usulan: tetap diimpor (data historis), FK dibuat `NOT VALID` lalu divalidasi setelah keputusan pembersihan — **tidak ada data yang dihapus tanpa persetujuan.**

Catatan historis temuan salinan pertama:

```
PRAGMA quick_check (billing.db):
  Freelist: 2nd reference to page 1995
  Tree 126 page 1997: btreeInitPage() returns error code 11   → whatsapp_templates
  Tree 180 page 2956 cell 0: 2nd reference to page 1997       → noc_device_status
  Tree 268 page 268: Rowid 207/200 out of order                → acsl_net
logs.db: ok · mediatech_gis.sqlite: ok
```

- `SELECT * FROM whatsapp_templates` gagal (`SQLITE_CORRUPT`); `COUNT(*)` & `SELECT id` masih jalan lewat index (19 baris).
- `noc_device_status` dan `acsl_net` bisa dibaca tetapi struktur b-tree tidak konsisten → risiko baris hilang/duplikat.
- Tidak ada proses aplikasi yang sedang berjalan pada salinan ini (dicek), jadi korupsi ada di file itu sendiri, kemungkinan karena salinan diambil saat server live sedang menulis (file `-wal` 4,3 MB ikut tersalin).

**Tindakan yang diambil:** salinan baru diunduh dari produksi setelah service di-stop (lihat status di atas).

### 1.3 Nama tabel ganda `downtime_logs`

`downtime_logs` ada di **billing.db (4.215 baris, live)** dan di **logs.db (0 baris)**. SQLite me-resolve nama tanpa prefix ke `main` dulu, sehingga yang dipakai aplikasi adalah versi billing.db. Dengan `search_path = public, gis, logs`, PostgreSQL akan berperilaku sama hanya jika tabel ditempatkan di `public`. Keputusan: **`downtime_logs` → `public`**; versi `logs` (kosong) tidak dibuat ulang, dan `services/logDatabaseService.js` (yang memindahkan tabel ke logs_db) dipensiunkan.

### 1.4 Data yang melanggar tipe kolom (PostgreSQL akan menolak)

SQLite memakai *type affinity* longgar; PostgreSQL strict. Ditemukan 7 kolom numerik berisi teks (dicek ulang pada salinan bersih):

| Kolom | Isi teks | Penanganan |
|---|---|---|
| `customers.odp_id` (INTEGER) | `''` ×184 | `'' → NULL` saat import |
| `customers.onu_index` (INTEGER) | `'0/2:12'` dll ×405 | **Ubah tipe kolom ke TEXT** (data riil format PON) |
| `transactions.admin_id` (INTEGER) | `'muzaki'`, `'ngizatun'` ×25 | Ubah ke TEXT, atau kolom baru `admin_username` |
| `cable_routes.odp_attenuation/house_attenuation` (DECIMAL) | `''` ×180 | `'' → NULL` |
| `odps.input_attenuation` (REAL) | `''` ×55 | `'' → NULL` |
| `technician_psb_submissions.odp_id` | ×3 | `'' → NULL` |

Kolom tanggal: campuran empat format — `YYYY-MM-DD HH:MM:SS` (60.672), ISO `…T…Z` (4.782), `YYYY-MM-DD` (4.118), `YYYY-MM-DDTHH:MM` (202). (String `'undefined'` yang terlihat di salinan pertama berasal dari halaman korup dan tidak ada di salinan bersih.) Script import wajib punya normalizer per kolom, bukan `INSERT … SELECT *` mentah.

### 1.5 Masalah dialek yang tidak ada di brief tetapi berdampak besar

| Masalah | Skala | Dampak di PG | Rencana |
|---|---|---|---|
| `LIKE` case-insensitive di SQLite, case-sensitive di PG | 185 baris / 43 file | Pencarian pelanggan/username tiba-tiba tidak ketemu | Translator mengubah `LIKE` → `ILIKE` di luar string literal |
| `COUNT(*)`/`SUM` BIGINT & NUMERIC dikembalikan `pg` sebagai **string** | Seluruh dashboard & laporan | `'5' + 1 = '51'`, `=== 0` gagal | `pg.types.setTypeParser` INT8→Number, NUMERIC→Number (aman untuk nominal Rupiah) |
| Kolom tanggal: SQLite → string, PG `timestamptz` → objek `Date` | 452 kolom tanggal, banyak view EJS memakai `.substring()`/`split(' ')` | Tampilan & perbandingan string tanggal rusak | **Fase awal: simpan sebagai `TEXT` berformat sama** (kompatibel 100%); konversi ke `timestamptz` bertahap per modul. Lihat §4 Keputusan D2 |
| Bare column + `GROUP BY` / `MAX()` semantik SQLite | 109 baris / 36 file | `column must appear in GROUP BY` | Review manual per query (`DISTINCT ON`, agregat) |
| `lastID` / `this.changes` | 167 + 130 pemakaian | Tidak ada di `pg` | Shim: `RETURNING id` otomatis + `rowCount` |
| Tabel PK teks tanpa `id` (31 tabel) + composite PK (12 tabel) | `INSERT … RETURNING id` akan error | Shim membaca metadata PK, `RETURNING` hanya bila ada kolom `id` |
| `BEGIN IMMEDIATE` + single-connection | 10 baris / 8 file + mutex `dbTransaction` | Dengan pool, query di luar transaksi bisa lari ke koneksi lain | Transaksi memakai client khusus via `AsyncLocalStorage` |
| `db.serialize()` / `db.prepare()` | 10 + 59 | Tidak ada di `pg` | Shim: serialize = antrean promise, prepare = closure |
| 22 trigger SQLite (`updated_at`, `odp used_ports`) | billing.db | Hilang bila tidak diport | Port ke fungsi PL/pgSQL |
| `random()` di 48 baris (perlu dicek mana yang SQL) | — | PG `random()` mengembalikan 0..1, SQLite integer | Review |

---

## 2. Inventaris Database

Detail lengkap per tabel ada di **Lampiran A**. Ringkasan:

### 2.1 Schema `public` (billing.db, 212 tabel)
- 102 foreign key, 236 index, 22 trigger.
- Tabel terbesar: `backup_file_records` 42.607, `wa_event_log` 9.363, `downtime_logs` 4.215, `invoices` 3.658, `customer_usage` 3.569, `transactions` 3.222, `payments` 2.861, `expenses` 2.452, `collector_payments` 2.188.
- **PK non-`id`** (wajib jadi `(tenant_id, <kunci>)`): `acsl_*` (sn), `ap_snmp_peaks`, `employee_faces`, `gold_prices_multi`, `hotspot_users_cache`, `isolir_page_views`, `isolir_stage`, `mikrotik_users_cache`, `monitoring_alert_rules`, `monitoring_runtime_flags`, `noc_device_status`, `noc_permissions`, `olt_poll_status`, `pppoe_downtime_meta`, `pppoe_downtime_state`, `push_templates`, `security_rate_counters`, `security_used_captcha_tokens`, `service_health_checks`, `subscriber_vouchers`, `wa_broadcast_batches`, `wa_outbound_messages`, `whatsapp_templates`.
- **Composite PK** (tambahkan `tenant_id` di depan): `acsl_wifi`, `collector_coverage_areas`, `mikrotik_interface_peaks`, `noc_account_permissions`, `noc_admin_permissions`, `noc_incident_customers`, `noc_incident_devices`, `noc_role_permissions`, `olt_onu_state`, `olt_pon_traffic_peaks` *(PK aktual `(olt_id, port_name, period_date)`, bukan `(olt_id, pon_port)` seperti brief)*, `pppoe_downtime_monthly`, `verified_emails`.

### 2.2 Schema `logs` (logs.db, 16 tabel, 642.987 baris)
Terbesar: `monitor_logs` 260.946, `service_health_history` 196.164, `noc_monitoring_snapshots` 134.264. Tanpa FK/trigger. Semua PK `id INTEGER`. Rekomendasi: index `(tenant_id, created_at)` + retensi berkala; partisi per bulan dipertimbangkan setelah stabil.

### 2.3 Schema `gis` (17 tabel, 2.160 baris)
`gis_feature_rtree` (VIRTUAL rtree, 498 baris) → tabel biasa `(id, tenant_id, min_lng, max_lng, min_lat, max_lat)` + GiST index `box(point(min_lng,min_lat), point(max_lng,max_lat))`; query bbox di `services/gis/repository.js` diubah ke operator `&&`. `gis_meta` (schema_version) = platform-global.

### 2.4 Klasifikasi tenant

| Klasifikasi | Tabel |
|---|---|
| **platform-global** (tanpa `tenant_id`, tanpa RLS) | Tabel SaaS baru (`saas_plans`, `tenants`, `tenant_domains`, `saas_superadmins`, `saas_invoices`, `saas_payment_logs`, `saas_audit_logs`, `user_sessions`, `schema_migrations`), `noc_permissions` (katalog), `security_rate_counters`, `security_used_captcha_tokens`, `gis.gis_meta`. `public.migrations` lama tidak dipakai lagi. |
| **tenant-scoped** (`tenant_id UUID NOT NULL` + RLS) | Semua tabel lainnya (± 240), termasuk seluruh `logs.*` dan `gis.*`. |

---

## 3. Pemetaan Kode

### 3.1 Lapisan akses data saat ini
| Modul | Peran | Catatan migrasi |
|---|---|---|
| `services/database.js` | Singleton `sqlite3.Database` + `ATTACH logs.db AS logs_db` + PRAGMA WAL | Diganti shim kompatibel callback (`get/all/run/each/exec/serialize/prepare`) di atas `pg.Pool` |
| `services/dbService.js` | Promise wrapper `dbGet/dbAll/dbRun` + `dbTransaction` dengan mutex global | Ganti mutex dengan client-per-transaksi + `SAVEPOINT` nested |
| `services/gis/db.js` | `GisDb` per path, antrean transaksi, migrasi DDL GIS | Pakai pool yang sama, `search_path` menyertakan `gis` |
| `services/logDatabaseService.js` | Memindahkan tabel log ke `logs_db` saat start | Dipensiunkan (logs schema dibuat oleh migrasi PG) |
| 41 file dengan `new sqlite3.Database(...)` sendiri (79 instansiasi) | Koneksi liar, sebagian ke `billing.db`, sebagian ke DB lain | Daftar lengkap di Lampiran B §`new-sqlite3-Database` |

### 3.2 Skala konversi syntax (detail di Lampiran B)

| Pola | File | Baris |
|---|---:|---:|
| `require('sqlite3')` | 41 | 50 |
| `new sqlite3.Database` | 38 | 79 |
| `PRAGMA` | 27 | 65 |
| `sqlite_master` | 10 | 14 |
| `ATTACH DATABASE` | 1 | 1 |
| `INSERT OR IGNORE` | 19 | 29 |
| `INSERT OR REPLACE` / `REPLACE INTO` | 15 | 31 |
| `datetime(` | 59 | 329 |
| `strftime(` | 16 | 87 |
| `julianday(` | 1 | 6 |
| `date('now'…)` | 13 | 50 |
| `logs_db.` | 12 | 32 |
| `AUTOINCREMENT` | 35 | 105 |
| `GROUP BY` (review strict) | 36 | 109 |
| `GROUP_CONCAT` / `IFNULL` | 8 | 13 |
| `COLLATE NOCASE` | 4 | 6 |
| `BEGIN IMMEDIATE/EXCLUSIVE` | 8 | 10 |
| `LIKE` (case) | 43 | 185 |

Dua strategi saling melengkapi:
1. **Translator runtime** (state-machine, tidak menyentuh string literal/komentar) untuk pola mekanis: `?`→`$n`, `LIKE`→`ILIKE`, `IFNULL`→`COALESCE`, `GROUP_CONCAT`→`string_agg`, `logs_db.`→`logs.`, `INSERT OR IGNORE`→`ON CONFLICT DO NOTHING`. Ini menjaga aplikasi tetap jalan selama refactor.
2. **Konversi kode sumber** untuk yang tidak bisa diterjemahkan otomatis secara aman: `INSERT OR REPLACE` (butuh target konflik per tabel), `datetime/strftime/julianday` dengan modifier dinamis, `PRAGMA table_info`/`sqlite_master`, `GROUP BY` bare column, DDL runtime (dipindah ke `migrations/postgres/`). Test statis Phase 8 memastikan 0 sisa.

### 3.3 State global yang harus menjadi per-tenant

| Komponen | Bentuk sekarang | Target |
|---|---|---|
| `config/settingsManager.js` | `settings.json` di disk, cache in-process; **158 file** pemanggil, **671** panggilan `getSetting` sinkron | `Map<tenantId, settings>` di-warm saat resolve tenant; tetap sinkron; persist ke `tenant_settings`; secret AES-256-GCM (`SAAS_MASTER_KEY`) |
| `config/payment-gateways.js` (+ `services/envFileService.js`) | Membaca/menulis kredensial Tripay/Midtrans/Xendit/Duitku ke **file `.env`** | Per-tenant di `tenant_settings`; webhook `/payment/webhook/:tenantSlug/:gateway` + fallback default tenant |
| `config/whatsapp.js` (Baileys) | `global.whatsappStatus` (37×), `global.whatsappSocket` (25×), `global.getWhatsAppSocket` (14×), sesi di `whatsapp-session/` | `WhatsAppTenantManager` `Map<tenantId, instance>`, sesi `storage/tenants/<id>/whatsapp-session/` |
| `config/telegramBot.js` | Satu bot, token dari `.env` | Per-tenant token |
| `express-session` (`app.js:138`) | MemoryStore, cookie `admin_session` | `connect-pg-simple` → `public.user_sessions`, `session.tenantId` wajib |
| Upload | `private_uploads/` (65 MB), `public/uploads/` (156 KB) | `storage/tenants/<id>/uploads/…` + validasi `middleware/uploadAuth.js` |
| Backup/DR | `backupService`, `backupDrEngine`, `disasterRecoveryService` mengcopy file SQLite | Tenant: logical export; Superadmin: `pg_dump` |

### 3.4 Background workers & scheduler

Ditemukan di kode (bandingkan dengan daftar brief):

| Worker | Lokasi | Start di |
|---|---|---|
| Invoice/billing scheduler | `config/scheduler.js` (9 job cron), `config/scheduledTasks.js` | app.js |
| `mikrotikProvisioningQueue` | `services/mikrotikProvisioningQueue.js` | app.js:23 |
| `mikrotikBackupService` | `services/mikrotikBackupService.js` | app.js:22 |
| PPPoE monitor | `config/pppoe-monitor.js`, `config/connection-monitor.js` | app.js |
| `monitoringService`, `usageService` | `services/` | app.js:1294, 1297 |
| `intervalManager` | `config/intervalManager.js` | — |
| `mikrotikMirrorService` | `services/` | app.js:1315 |
| `nocMonitoringWorker` | `services/noc/nocMonitoringWorker.js` | — |
| ACS Lite sync | `services/acslite/sync.js` | app.js:510 |
| `subscriberVoucher` | `services/` | app.js:511 |
| `registrationDraftService` | `services/` (cron `15 * * * *`) | app.js:1367 |
| `isolirStage`, `upstreamAlert`, `metroMonitor`, `pppoeDowntime` | `services/` | app.js:1397–1400 |
| `oltTrafficStatsService`, `mikrotikSnmpMonitorService`, `apSnmpMonitorService` | `services/` (sampler 60 s) | app.js:1405–1407 |
| Tambahan yang tidak ada di brief | `whatsappOutboundQueue`, `waEventLog`, `backupService`, `backupSchedulerService`, `healthCheckService`, `authSecurityService`, `cacheManager`, `localPkiManager`, `modemProxyService`, `adminSync` (inline di `app.js:56`) | |

Semua akan dibungkus `saasWorkerOrchestrator` → iterasi tenant `status IN ('trial','active')` dalam `runWithTenant`, concurrency terbatas, circuit-breaker per tenant. Worker yang membuka socket per perangkat (SNMP/Telnet/RouterOS) tidak berubah protokolnya — hanya sumber daftar perangkat yang ter-scope tenant.

---

## 4. Keputusan Arsitektur (usulan)

| # | Keputusan | Alasan |
|---|---|---|
| D1 | 1 database PG, schema `public`/`logs`/`gis`, `search_path = public, gis, logs` | Nama tabel tanpa prefix tetap valid, sesuai brief |
| D2 | **✅ DIPUTUSKAN 2026-12-19: `TIMESTAMPTZ`** (lihat §7.2). Usulan awal di bawah ini tidak dipakai. ~~Kolom tanggal awalnya `TEXT`~~ dengan format identik SQLite; `datetime('now')` (UTC di SQLite) → `to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')` dan `datetime('now','+7 hours')` (227 pemakaian) → `to_char(now() AT TIME ZONE 'Asia/Jakarta', …)` agar nilai yang tersimpan identik dengan perilaku sekarang; migrasi ke `timestamptz` per modul setelah stabil | Menghindari regresi tampilan & perbandingan string di ratusan view/route. *Alternatif:* langsung `timestamptz` + type parser yang mengembalikan string — lebih “benar” tetapi semua `datetime('now','+7 hours')` harus diaudit dulu. **Perlu persetujuan Anda.** |
| D3 | Flag 0/1 tetap `SMALLINT` (bukan `BOOLEAN`) | Kode JS & SQL memakai `= 1` / `=== 1`; 18 kolom `BOOLEAN` SQLite sebenarnya berisi 0/1 |
| D4 | `tenant_id UUID NOT NULL DEFAULT current_setting('app.current_tenant_id')::uuid` | INSERT lama yang tidak menyebut `tenant_id` otomatis benar; RLS sebagai lapis kedua |
| D5 | RLS `ENABLE` + `FORCE`, aplikasi login sebagai role non-owner tanpa `BYPASSRLS`; `app.bypass_rls` hanya di `runAsPlatform` | Superuser `postgres` selalu bypass RLS → **aplikasi tidak boleh pakai user `postgres`** (saat ini `DATABASE_URL` memakai `postgres`) |
| D6 | Setiap query meminjam client, `SET LOCAL app.current_tenant_id` dalam transaksi pendek | Mencegah kebocoran setting antar request pada pool |
| D7 | `INT8`→Number, `NUMERIC`→Number via `pg.types` | Kompatibel perilaku SQLite |
| D8 | Tenant pertama `mediatech` (`DEFAULT_TENANT_SLUG`) menerima seluruh data lama; host tanpa tenant di dev → default tenant agar portal ISP lama tetap jalan | Stability first |

---

## 5. Rencana Phase 2–8 & Estimasi

| Phase | Isi | Ukuran kerja | Bisa dimulai? |
|---|---|---|---|
| 2 | `tenantContext`, `pgPool`, shim `database.js`/`dbService.js`/`GisDb`, translator SQL, migrasi `001–008` (245 tabel + 22 trigger + RLS) | Besar | Ya, setelah keputusan D2 & D5 |
| 3 | Refactor 42 file koneksi liar + ±1.000 baris syntax + pindahkan 163 DDL runtime + session PG | Sangat besar | Setelah Phase 2 hijau |
| 4 | settingsManager per-tenant, payment gateway, WA/Telegram manager, storage, backup, orchestrator worker | Besar | Setelah Phase 3 |
| 5 | `tenantResolver`, auth guard 7 portal, `quotaGuardService` | Sedang | |
| 6 | Landing, pricing, register + provisioning, login terpadu, `/admin/subscription`, panel superadmin | Besar (UI baru) | |
| 7 | `scripts/pg/migrate-sqlite-to-pg.js` + normalizer data + verifikasi 245 tabel | Sedang | Ya (data bersih tersedia), setelah Phase 2–3 |
| 8 | 4 suite test + smoke test semua modul | Sedang | |

Ini adalah pekerjaan multi-sesi. Setiap phase akan diakhiri laporan + bukti test sebelum lanjut, sesuai `CLAUDE.md` §8.

---

## 6. Risiko

1. **Konsistensi salinan data** (§1.2) — salinan saat ini bersih; import final produksi harus memakai salinan baru yang diambil dengan cara yang sama (service di-stop atau `.backup`), lalu dicek `integrity_check` sebelum import.
2. **Regresi senyap tipe data** (string vs Number vs Date) — mitigasi D2/D7 + smoke test semua halaman.
3. **RLS tidak efektif bila koneksi memakai superuser** — wajib role aplikasi terpisah (D5).
4. **Worker yang berjalan di luar konteks tenant** akan gagal insert (`tenant_id` NULL) — itu disengaja (fail-closed), tetapi harus dibungkus semua sebelum go-live.
5. **Integrasi perangkat** (RouterOS, SNMP, Telnet OLT, GenieACS, Baileys) tidak diubah protokolnya; risiko ada pada sumber konfigurasi per tenant.
6. `acslite/` punya salinan duplikat `acslite/acs-ubuntu/` dengan server sendiri — perlu konfirmasi apakah ikut dimigrasi atau tetap proses terpisah.

---

## 7. Status Phase 2 — PostgreSQL Core Engine (2026-12-19)

### 7.1 Yang dibangun

| Komponen | File | Keterangan |
|---|---|---|
| Konteks tenant | `services/tenantContext.js` | `runWithTenant`, `runAsPlatform`, `getCurrentTenant(Id)`, `requireTenantId` (AsyncLocalStorage) |
| Pool PostgreSQL | `services/pgPool.js` | `query` (native `$n`), `transaction` (client per transaksi + `SAVEPOINT`, tanpa mutex global), `dbGet/dbAll/dbRun/dbExec` (gaya SQLite), `SET app.current_tenant_id` per query, type parser, error bergaya SQLite, emulasi `BEGIN…COMMIT` manual |
| Translator SQL | `services/pg/sqlTranslator.js` | State-machine *mask* literal/komentar; `?`→`$n`, `LIKE`→`ILIKE`, `datetime/date/time/strftime/julianday` + modifier (termasuk dinamis), `INSERT OR IGNORE/REPLACE`, `ON CONFLICT` + `tenant_id`, `RETURNING id`, `logs_db.`, `IFNULL`, `GROUP_CONCAT`, `PRAGMA table_info`, `sqlite_master`, DDL |
| Metadata skema | `services/pg/schemaMetadata.js` | PK/UNIQUE, `hasId`, `tenantScoped`, format kolom waktu dari katalog |
| Shim callback | `services/pg/legacySqliteShim.js` | Tiruan `sqlite3.Database` (`get/all/run/each/exec/serialize/prepare`) |
| Saklar engine | `services/database.js`, `services/dbService.js`, `services/gis/db.js`, `services/gis/repository.js` | `DB_ENGINE=postgres` → implementasi PG; **default tetap SQLite** sampai Phase 3–8 tervalidasi |
| Generator DDL | `scripts/pg/generate-schema-from-sqlite.js` | Membaca SQLite read-only + profil data → `003`–`007` + `schema-manifest.json` + `docs/saas/pg-schema-generation-report.md` |
| Migrasi | `migrations/postgres/001`–`009` | 244 tabel aplikasi + 10 tabel platform = **254 tabel**, 283 index, 62 CHECK, 101 FK, 22 trigger (PL/pgSQL), RLS, grant |
| Runner migrasi | `scripts/pg/migrate.js` | Checksum per file, advisory lock, transaksi per file |
| Role aplikasi | `scripts/pg/create-app-role.js` | `mediatech_app` NOSUPERUSER NOBYPASSRLS, password acak → `APP_DATABASE_URL` di `.env` |

npm: `db:migrate`, `db:migrate:status`, `db:generate-schema`, `db:create-app-role`, `test:saas`.

### 7.2 Konvensi `TIMESTAMPTZ` (keputusan D2)

- Kolom `DATETIME/TIMESTAMP/DATE` **dan** 120 kolom TEXT bernama tanggal yang seluruh isinya tanggal valid → `TIMESTAMPTZ` (`DATE` murni → `DATE`).
- Sesi PostgreSQL `TimeZone=UTC`. Nilai lama tanpa zona diimpor apa adanya sebagai UTC, dan `pgPool` mengembalikan string dengan **format yang sama seperti SQLite** (`YYYY-MM-DD HH:MM:SS`; kolom yang dominan ISO/`date`/`datetime-local` diberi `COMMENT 'fmt:iso|date|minute'`). Hasilnya: string masuk = string keluar, tampilan EJS tidak berubah.
- `datetime('now','+7 hours')` → `now() + interval '7 hours'` (konsisten dengan nilai yang sudah tersimpan).
- **Catatan semantik yang harus dibereskan di Phase 3/7:** 4 kolom berformat campuran (`invoices.payment_date`, `customer_usage.last_updated`, `customers.join_date`, `technician_sessions.expires_at`) berisi campuran nilai WIB-naif dan UTC-ISO. Normalisasi per kolom dilakukan di script import setelah penulisnya di kode dipastikan.

### 7.3 Hasil uji (nyata di PostgreSQL 18.3)

`npm run test:saas` → **37/37 lulus** (22 unit translator + 15 integrasi):
skema 254 tabel sesuai manifest · RLS ENABLE+FORCE+policy di semua tabel ber-`tenant_id` · role runtime bukan superuser/BYPASSRLS · composite UNIQUE lintas tenant · error duplikat bergaya SQLite · isolasi SELECT/UPDATE/DELETE/INSERT-spoof antar tenant · fail-closed tanpa konteks · `runAsPlatform` · `INSERT OR REPLACE` per tenant · rollback & SAVEPOINT · format timestamp · shim callback · DDL runtime dilewati · bbox GiST · trigger `updated_at` & `odps.used_ports`.

Regresi mode SQLite (default): `tests/billing` 46/48 subtest lulus; 2 file (`period.test.js`, `verification-history.test.js`) seluruh subtest-nya lulus tetapi proses tidak keluar karena cron Invoice Scheduler tetap hidup (perilaku lama, tidak terkait perubahan — jalur SQLite tidak berubah tanpa `DB_ENGINE=postgres`).

### 7.4 Masih terbuka (masuk Phase 3)

1. DDL runtime kode lama di mode PG **dilewati** (`PG_ALLOW_RUNTIME_DDL=false`). Tabel yang hanya dibuat oleh kode tetapi tidak ada di produksi (mis. `acs_customer_link`, `acs_device_cache`, `acs_device_event`, `acs_task_log`, `noc_user_permissions`) harus ditambahkan sebagai migrasi baru `010_*`.
2. FK `voucher_purchases.payment_transaction_id (TEXT) → payment_gateway_transactions.id` tidak dibuat (tipe berbeda).
3. 41 file koneksi `new sqlite3.Database` masih aktif; mode `DB_ENGINE=postgres` baru aman setelah semuanya dialihkan.
4. Kolom TEXT di tabel kosong yang bernama tanggal diasumsikan berisi tanggal (`TIMESTAMPTZ`); perlu dikonfirmasi lewat refactor penulisnya.
5. `transactions.admin_id` kini TEXT (berisi username); `customers.onu_index` kini TEXT (format PON `0/2:12`).

## 8. Status Phase 3 — Refactor Akses Data & Kompatibilitas SQL (2026-12-19)

### 8.1 Status butir terbuka Phase 2
| # | Butir | Status |
|---|---|---|
| 1 | Tabel "hanya dibuat kode" (`acs_*`, `noc_user_permissions`) | Ternyata **tidak dibuat di mana pun**. Kode hanya mereferensikan dalam `try/catch`, dan SQLite produksi juga gagal. Ini bug lama, bukan objek yang hilang. Satu-satunya objek runtime yang benar-benar hilang: kolom lazy `cable_routes.coordinates`, `odps.uplink_coordinates`. Keduanya dibuat di migrasi `010`. |
| 2 | FK `voucher_purchases.payment_transaction_id` | ✅ Migrasi `010`: tipe → BIGINT (data produksi seluruhnya NULL) + FK + indeks. |
| 3 | 41 file `new sqlite3.Database` | ✅ Seluruhnya dialihkan ke `services/dbConnection.js`. Runtime kini hanya memuat `sqlite3` di file itu. |
| 4 | Kolom TEXT bernama tanggal pada tabel kosong | Dipantau validator statis. Tidak ada error tipe tanggal yang tersisa. |
| 5 | `transactions.admin_id` TEXT | Join ke `admins.id` memakai `CAST(a.id AS TEXT) = t.admin_id`, valid di kedua engine. |

### 8.2 Yang dibangun / diubah
- **`services/dbConnection.js`**: pengganti `new sqlite3.Database(file, mode, cb)`.
  - Mode SQLite: koneksi SQLite asli, identik dengan sebelumnya (diverifikasi `instanceof sqlite3.Database`; konstanta `OPEN_*` sama).
  - Mode PostgreSQL: file `billing.db` dipetakan ke shim pg.
  - File SQLite lain (backup sementara, restore staging) melempar `SQLITE_NOT_AVAILABLE`. Padanan PostgreSQL-nya adalah backup logis di Phase 4.
- **Codemod 41 file**: `require('sqlite3')` dihapus, diganti `dbConnection.openDatabase(...)` dan `dbConnection.OPEN_*`. Line ending dipertahankan.
- **Translator (`services/pg/sqlTranslator.js`)**:
  - **Alias & identifier**
    - Alias campuran huruf besar-kecil (`AS totalCount`) dan alias berkutip tunggal dikutip ganda, termasuk rujukannya, sehingga `row.totalCount` tetap terbaca. Tanpa ini PostgreSQL melipatnya jadi `totalcount`; pola ini dipakai di ratusan query.
    - `rowid` diganti `id`.
  - **Fungsi teks & tanggal**
    - `substr`, `substring`, `length`, `lower`, `upper`, `trim`, `instr`, operand kiri `LIKE`, dan perbandingan `= ''` di kondisi kini menerima nilai non-teks.
    - Kolom `timestamptz` diformat ulang lewat `to_char` sesuai `fmt` aslinya (ISO `T…Z` / spasi / tanggal), jadi hasilnya sama dengan string SQLite.
  - **PRAGMA & katalog**: `quick_check`, `integrity_check`, `journal_mode`, `page_size`, `page_count`, dan `database_list` kini punya padanan PostgreSQL, sehingga health check dan deteksi `logs_db` tetap jalan. `dbstat` diganti ukuran relasi PostgreSQL.
  - **Statement**: komentar pembuka (`-- …`) di file `.sql` legacy dibuang lebih dulu. Sebelumnya komentar ini menyembunyikan DDL dari guard sehingga `AUTOINCREMENT` lolos ke PostgreSQL.
- **`services/pgPool.js`**:
  - Setiap statement legacy di dalam transaksi kini dibungkus `SAVEPOINT`. SQLite hanya membatalkan statement yang gagal, sedangkan PostgreSQL membatalkan seluruh transaksi (25P02); kode lama mengandalkan perilaku SQLite. Bisa dimatikan dengan `PG_LEGACY_STATEMENT_SAVEPOINT=false`.
  - DDL runtime yang dilewati kini ditandai `missing` bila objeknya belum ada di skema, dan dicatat sebagai error.
- **`services/sessionStore.js`** + `app.js`:
  - `DB_ENGINE=postgres` → `connect-pg-simple` (`public.user_sessions`, pool aplikasi, tanpa DDL).
  - SQLite → tetap MemoryStore.
- **Migrasi `010_runtime_columns_and_type_alignment.sql`**: kolom lazy, `technician_psb_submissions.onu_index` → TEXT, FK voucher, `digital_signature_certificates.not_before/not_after` → TIMESTAMPTZ (`fmt:iso`). Idempoten.
- **Perbaikan SQL portabel (valid di SQLite dan PostgreSQL)** di 15 file:
  - `GROUP BY` longgar diganti dengan PK tabel join, `MAX()`, atau subquery deterministik.
  - `SUM(boolean)` diganti `CASE`.
  - Kolom upsert dikualifikasi.
  - `CAST(? AS TEXT) IS NULL`.
  - `HAVING` memakai agregat, bukan alias.
- **Alat**:
  - `npm run db:validate-sql`: semua SQL statis di-PREPARE di PostgreSQL dalam transaksi yang di-ROLLBACK, dicek silang ke SQLite produksi, lalu menulis `docs/saas/pg-sql-validation-report.md`.
  - `npm run db:smoke-pg`: smoke lapisan data dengan tenant sementara, tanpa server, worker, atau perangkat.

### 8.3 Hasil uji
| Uji | Hasil |
|---|---|
| `npm run test:saas` (translator + skema/RLS) | **41/41 lulus** |
| `npm run db:validate-sql` | 2.882 statement: **2.752 OK di PostgreSQL, 0 error khusus PG**.<br>34 juga gagal di SQLite produksi: bug lama / artefak stub.<br>3 artefak ekstraksi diverifikasi manual (allowlist).<br>93 template dinamis tidak bisa di-stub dan harus tercakup uji runtime. |
| `npm run db:smoke-pg` | **23/23 PASS**: `BillingManager.initDatabase`, 6 migrasi startup legacy, insert dengan `lastID`, 15 method baca. 223 DDL runtime dilewati, **0 objek hilang**. Tenant uji dibersihkan (tenants = 0). |
| Regresi `tests/billing/*.test.js` (mode SQLite) | **46/46 lulus**. Dua file yang dulu tidak exit lulus dengan `--test-force-exit` (cron Invoice Scheduler membuat event loop tetap hidup). |
| Muat 54 modul hasil refactor (mode SQLite) | 54/54. `openDatabase` mengembalikan `sqlite3.Database`; probe membaca 480 pelanggan. |
| Prepare SQL yang diubah ke SQLite produksi | 864 OK. 14 gagal, semuanya di baris yang tidak diubah (bug lama). |

### 8.4 Bug lama yang ditemukan (gagal juga di SQLite, tidak diubah — perlu keputusan)
- Tabel tidak ada: `system_settings` (adminBilling:355), `splicing_plans` (adminCableNetwork:2346–2380), `settings` (adminHotspot:1161, simpan pengaturan voucher online), `noc_user_permissions` (adminFcmManagement:49).
- Kolom tidak ada:
  - `customers.serial_number`, `customers.ktp_photo`
  - `payment_gateway_transactions.payment_method`, `invoices.billing_month`
  - `cable_routes.from_odp_id`, `installation_jobs.customer_id`, `collector_payments.amount`
  - `expense_date`, `noc_accounts.full_name`, `routers.host`, `olt_onus.updated_at`, `olt_onus.phase_state`
  - `login_history.login_time`, `attendances.technician_id`, `payrolls.technician_id`, `users.phone`
- Daftar lengkap ada di `docs/saas/pg-sql-validation-report.md` bagian *preexisting*.

### 8.5 Masih terbuka
1. **Boot penuh aplikasi pada `DB_ENGINE=postgres` belum dijalankan.** `settings.json` lokal menunjuk MikroTik/GenieACS/OLT produksi, dan startup langsung menjalankan sampler SNMP, redirect isolir ke router, serta cron broadcast. Butuh persetujuan atau konfigurasi perangkat dummy sebelum boot.
2. 93 SQL template dinamis belum tervalidasi statis. Cakupannya lewat uji runtime per modul (Phase 8) setelah data diimpor (Phase 7).
3. Backup/DR dan restore berbasis file SQLite (`adminSetting`, `backupDrEngine`, `disasterRecoveryService`) di mode PostgreSQL melempar `SQLITE_NOT_AVAILABLE`. Padanan `pg_dump`/logical export menyusul di Phase 4.
4. `services/gis/db.js` (GisDb SQLite `:memory:` untuk uji) dan `services/database.js` (cabang SQLite) dihapus saat cutover final. Setelah itu `sqlite3` hanya tersisa di skrip impor.

## 9. Status Phase 4: Isolasi Settings, Storage, Worker & Integrasi per Tenant (2026-12-19)

Prinsip: **mode lama (SQLite) tidak berubah perilakunya.** Mode SaaS aktif saat `DB_ENGINE=postgres` *dan* ada konteks tenant. Tanpa konteks tenant, kode memakai jalur lama: `settings.json`, folder upload lama, dan cron global.

### 9.1 Settings per tenant
- **Penyimpanan.** Tabel `public.tenant_settings`, satu baris per key top-level.
  - Secret disimpan di baris `secret:<path>` dengan `is_encrypted=true`.
  - Enkripsi AES-256-GCM dengan kunci turunan HKDF dari `SAAS_MASTER_KEY`. AAD = `tenantId:key`, sehingga ciphertext tidak bisa dipindah ke tenant atau key lain.
  - Modul: `services/saas/saasCrypto.js`, `services/saas/tenantSettingsStore.js`.
- **Integrasi.**
  - `config/settingsManager.js`: `getSetting` tetap sinkron dan membaca snapshot cache tenant. `updateSetting`, `readRawSettings`, `writeRawSettings`, dan `ensureTenantSettings` ikut menyesuaikan.
  - `config/secretManager.js` di mode tenant tidak pernah menyentuh `.env` atau `data/.managed-secrets.json`.
- **Key platform.** `server_port`, versi aplikasi, dan sejenisnya tetap diambil dari `settings.json` server dan tidak bisa diubah per tenant.
- **Writer `settings.json` langsung yang dialihkan:**
  - `routes/adminSetting.js` (5 titik)
  - `config/whatsapp.js` (4)
  - `config/pppoe-notifications.js` (4)
  - `config/adminControl.js`
  - `config/payment-gateways.js`
- **Payment gateway per tenant.**
  - Kredensial yang di mode lama ada di `.env` global disimpan terenkripsi di `tenant_settings.payment_gateway.<provider>`.
  - `PaymentGatewayManager` menyimpan state per tenant dan inisialisasi ulang otomatis saat settings tenant berubah.
- **Default tenant baru.** `config/tenantSettingsDefaults.js` diturunkan dari `settings.example.json`, tidak pernah dari `settings.json` produksi. Secret dan placeholder dikosongkan, dan integrasi otomatis dimatikan.
- **Impor ISP existing ke tenant default:** `npm run db:import-settings -- --tenant mediatech [--dry-run] [--replace]`. Dry-run: 145 key, 13 secret, 0 baris ditulis.

### 9.2 Storage per tenant
- **Layout.** `services/saas/tenantStorage.js` menempatkan file di `<TENANT_STORAGE_ROOT>/<tenantId>/{private_uploads,public/uploads,data/attendance_photos,tmp/backups}`. URL `/uploads/...` dan path di DB tidak berubah.
- **Serving di `app.js`.**
  - 22 mount `express.static` diganti `staticUploads()` (per tenant).
  - Guard `/public/uploads` mencegah fallthrough ke `public/uploads` instalasi lama.
- **Codemod.** 22 file diubah; semua titik `req` diverifikasi berada di scope lewat AST.
- **Catatan multer.** Callback `destination`/`filename` multer **kehilangan konteks AsyncLocalStorage** (sudah diverifikasi). Path di sana selalu diambil dari `req.tenant`. **`tenantResolver` (Phase 5) WAJIB mengisi `req.tenant`.**
- **Salin upload lama ke tenant:** `npm run db:copy-uploads -- --tenant mediatech [--dry-run]`. Skrip hanya menyalin, tidak pernah menghapus atau menimpa.
- `storage/tenants/` sudah masuk `.gitignore`.

### 9.3 Worker & cron per tenant
- **Orchestrator** (`services/saas/saasWorkerOrchestrator.js`).
  - Satu ticker per menit (Asia/Jakarta). Untuk setiap tenant `trial`/`active`, settings dimuat lalu job dievaluasi memakai jadwal tenant itu.
  - Job dijalankan dalam `runWithTenant`. Error tiap tenant terisolasi, dan job yang sama tidak tumpang tindih per tenant.
- **Job yang dialihkan ke orchestrator:**
  - `InvoiceScheduler`: 8 job (generate invoice, voucher cleanup, summary, reset, isolir, restore, reminder, broadcast).
  - `mikrotikBackupService`.
- **Worker polling perangkat** (19 titik di `app.js`). Di mode SaaS dijalankan lewat `startTenantWorker` **khusus tenant default**, karena state-nya global di memori. Tidak pernah berjalan tanpa konteks tenant.
- **Koneksi MikroTik default** (`config/mikrotik.js`) kini per tenant. Sebelumnya satu variabel global berisiko dipakai lintas tenant.

### 9.4 Webhook, WhatsApp & Telegram
- **Webhook per tenant.**
  - Rute: `/payment/webhook/<slug|id>/<midtrans|xendit|tripay>` dan `/voucher/payment-webhook/<slug|id>`.
  - Verifikasi signature memakai kredensial tenant itu.
  - `callback_url` Tripay dan `webhookUrl` di UI admin otomatis memuat slug tenant.
- **WhatsApp per tenant** (`services/saas/tenantModuleScope.js`).
  - Setiap tenant mendapat *salinan* modul `config/whatsapp.js`, `services/whatsappOutboundQueue.js`, dan `services/waLogBuffer.js`, dikompilasi ulang dari file yang sama. Akibatnya socket Baileys, timer reconnect, antrean kirim, cache, dan buffer log terisolasi tanpa menulis ulang ±7.000 baris.
  - `require()` dari modul lain mendapat *facade* yang meneruskan panggilan ke salinan milik tenant aktif, atau ke tenant default bila tidak ada konteks.
  - `global.whatsappStatus`, `global.whatsappSocket`, dan `global.getWhatsAppSocket` di-resolve per tenant. Penggunanya ada di 14 file, dan tidak satu pun perlu diubah.
  - Modul yang menyimpan socket lewat `setSock()` (sendMessage, pppoe-monitor, notifikasi, command handler) menerima *socket perute*. Pengiriman diteruskan ke socket tenant aktif; tenant yang belum terhubung ditolak dengan `WA_NOT_CONNECTED` dan tidak pernah lewat nomor tenant lain.
  - Event Baileys diproses dalam konteks tenant pemilik socket.
  - Guard `waTenantGuard` tetap aktif sebagai lapis kedua.
  - Sesi disimpan di `storage/tenants/<id>/whatsapp-session`. Setting `whatsapp_session_path` milik tenant diabaikan agar tidak bisa menunjuk folder server.
  - Startup hanya menyambungkan tenant aktif yang sudah punya `creds.json`. Tenant lain membuat QR saat admin menekan "Hubungkan".
  - `connection-monitor` memeriksa sesi setiap tenant.
  - Cutover tenant default tanpa scan ulang: `npm run db:copy-uploads -- --tenant mediatech --with-whatsapp-session`, dijalankan setelah aplikasi lama dihentikan.
- **Telegram per tenant.**
  - Satu instance bot per tenant (token di settings tenant), dan update diproses dalam konteks tenant.
  - `startAll()` melewati token yang dipakai dua tenant, karena polling ganda memicu conflict 409.
- **Mode lama (SQLite).** Semua export tetap objek asli. Ini diverifikasi di proses terpisah: tidak ada facade, dan accessor global tidak dipasang.

### 9.5 Temuan
| Temuan | Status |
|---|---|
| Koneksi RouterOS "default" global bisa dipakai lintas tenant | Diperbaiki (per tenant) |
| Ekspor backup PPPoE ke `tmp/backups` dengan nama berbasis tanggal: tenant A bisa terkirim ke Telegram tenant B | Diperbaiki (folder per tenant) |
| `/public/uploads` melayani upload instalasi lama ke domain mana pun | Diperbaiki (guard 404 di mode tenant) |
| Callback multer kehilangan konteks tenant | Ditangani (`req.tenant`) |
| Cron `voucherCleanupReq` memanggil `POST /voucher/cleanup-expired` yang tidak ada (selalu 404) | Bug lama, tidak diubah; tidak didaftarkan di mode SaaS |
| `tests/network/map-quality.test.js`: `listUnplaced` menelan error tabel hilang sehingga cek tidak ditandai `unavailable` | Bug lama (`utils/mapLayers.js`, commit `dc2bb47`), di luar lingkup |

### 9.6 Masih terbuka (butuh keputusan)
1. **WhatsApp/Telegram per tenant sudah dibangun (§9.4), tetapi belum diuji dengan nomor WA dan bot sungguhan.** Uji ini butuh boot penuh mode SaaS dan nomor uji per tenant. Selain itu, `restart()` bot Telegram dari halaman settings belum memeriksa token ganda antar tenant.
2. **Konversi penuh worker polling perangkat ke per tenant** (state per tenant, bukan global): pppoe-monitor, SNMP sampler, NOC, mirror, dan lainnya.
3. **Backup/DR mode PostgreSQL** (`pg_dump` / ekspor per tenant). `autoFileBackupService` dan `backupService` masih berbasis file instalasi lama.
4. **Endpoint platform** `POST /system/update` (git reset + pm2 reload) harus khusus superadmin di mode SaaS (Phase 7).

---

## 10. Status Phase 5: Tenant Resolver, Pengikatan Sesi/JWT & Quota Guard (2026-12-20)

Semua komponen di bawah hanya aktif di `DB_ENGINE=postgres`. Di mode SQLite semuanya no-op.

### 10.1 Tenant resolver (`middleware/tenantResolver.js`)
- Dipasang tepat setelah `clientIpMiddleware`, yaitu sebelum body parser dan sesi.
- Urutan penentuan tenant:
  1. Subdomain `{slug}.SAAS_BASE_DOMAIN`. Slug sistem (`www`, `api`, `admin`, `superadmin`, `app`, `mail`, `billing`, `static`, `cdn`) dianggap host platform.
  2. Custom domain di `tenant_domains` yang sudah **terverifikasi**.
  3. Selector development: `/w/<slug>` (disimpan ke cookie `mt_workspace` lalu redirect), header `X-Tenant-Slug`, atau cookie `mt_workspace`. Hanya aktif bila `NODE_ENV != production`, atau secara eksplisit lewat `SAAS_DEV_TENANT_SELECTOR`.
  4. `PG_FALLBACK_TENANT_SLUG`, khusus untuk host tak dikenal (mode transisi, misalnya akses lewat IP).
- Hasilnya `req.tenant` (termasuk `effectiveStatus`) dan `res.locals.tenant`. Sisa rantai middleware berjalan di dalam `runWithTenant`.
- Subdomain atau domain yang tidak terdaftar menghasilkan 404 `WORKSPACE_NOT_FOUND`.
- Status efektif: tenant `trial` yang sudah lewat `trial_ends_at`, atau tenant `active` yang sudah lewat `current_period_end` + `SAAS_GRACE_DAYS` (default 3), dianggap `expired`.
- **Gate host platform:** di host platform hanya rute platform yang dilayani, yaitu aset statis, webhook pembayaran ber-slug, health, PKI, dan rute yang didaftarkan lewat `registerPlatformRoute()` (dipakai Phase 6). Rute ISP mendapat 404.
- **Gate status langganan:** untuk tenant `suspended`, `expired`, atau `cancelled`:
  - Portal pelanggan, teknisi, kolektor, kasir, dan agen menampilkan halaman pemberitahuan (403).
  - `/admin` dan `/noc` diarahkan ke `/admin/subscription`; permintaan JSON mendapat 402 `TENANT_SUSPENDED`.
  - Webhook pembayaran, login/logout admin, dan `/admin/subscription` tetap bisa diakses.

### 10.2 Pengikatan sesi & JWT ke tenant
Ketujuh portal menyimpan status login di sesi Express dan/atau JWT portal, dengan cara berbeda-beda di sekitar 20 tempat. Karena itu pengikatan dibuat terpusat, bukan ditambal per portal.
- `middleware/tenantSessionGuard.js`:
  - `bindStore()` membungkus `store.generate` milik express-session, sehingga setiap sesi baru maupun hasil `regenerate()` langsung bertanda `session.tenantId`.
  - Pada setiap request, `session.tenantId` wajib sama dengan `req.tenant.id`. Sesi milik workspace lain atau yang tidak bertanda dibuang dan diganti sesi kosong.
  - Guard ini sekaligus menjadi titik masuk ulang konteks AsyncLocalStorage. Body parser dan store sesi memanggil `next()` dari callback stream/DB yang bisa kehilangan konteks; ini sudah diverifikasi lewat test POST JSON.
- `utils/securityConfig.js`:
  - `signPortalJwt` menambahkan klaim `tid` (tenant penerbit). Klaim ini tidak bisa ditimpa oleh payload.
  - `verifyPortalJwt` menolak token dengan `tid` yang berbeda dari tenant aktif.
  - **Celah yang ditutup:** jalur Bearer JWT dan cookie `admin_token` di `adminAuth` langsung memberi `isAdmin` tanpa memeriksa database. Sebelum perbaikan ini, token yang diterbitkan tenant A berlaku sebagai admin di tenant B.

### 10.3 Quota guard (`services/quotaGuardService.js`)
- **Sumber batas:** paket `saas_plans`, yang bisa ditimpa oleh `tenants.custom_quota`.
  - NULL berarti tanpa batas.
  - Tenant default (`is_default`) tanpa paket: tanpa batas dan semua fitur aktif.
  - Tenant lain tanpa paket: fail-closed (kuota 0, fitur premium tertutup).
- **`assertCanAdd(resource)`** dipasang di semua titik pembuatan data:
  - Pelanggan: `billing.createCustomer`, registrasi publik, registrasi oleh teknisi, registrasi via Telegram/WA.
  - Router: `routerController.addRouter`, serta `wireguardHubService.provisionBranchRouter` (dicek sebelum konfigurasi hub dibuat).
  - OLT: `oltService.createOlt`, OLT HiOSO.
  - AP: `accessPointService.createAP`.
  - Admin: `userManagementService.createUser`, `adminSecurity`.
  - Error yang dilempar berisi pesan "Kuota paket … tercapai" dan sampai ke UI lewat blok `catch` yang sudah ada.
- **Fitur premium** (`featureGate`, berbasis prefix path):
  - `gis_fnms`: `/admin/cable-network`, `/gis`, `/api/gis`, `/technician/fnms`.
  - `noc_olt`: `/noc` dan monitoring NOC OLT. Manajemen OLT dasar tetap tersedia mengikuti kuota.
  - `digital_signature`: `/admin/digital-signature`.
  - `whatsapp_bot`: broadcast WA, `connectToWhatsApp` tenant, dan startup WA.
- **Batasan:** pemeriksaan "hitung lalu insert" tidak atomik, jadi dua penambahan bersamaan di batas kuota bisa sama-sama lolos. Ini batas komersial, bukan batas keamanan.

### 10.4 Lainnya
- **`/admin/subscription`** (`routes/adminSubscription.js`, `views/admin/saas/subscription.ejs`): menampilkan paket, status, periode, meter pemakaian kuota, dan fitur premium. Halaman ini tetap terbuka saat tenant suspended. Pembayaran perpanjangan ditambahkan di Phase 6.
- **`npm run db:seed-saas`**: seed paket Starter, Pro/Growth, dan Enterprise sesuai brief, dengan harga tahunan hemat 20%.
  - Idempoten: paket yang sudah ada tidak ditimpa kecuali dengan `--update`.
  - Mendukung `--dry-run`.
- **Orchestrator worker** (`listRunnableTenants`) memakai status efektif yang sama, sehingga tenant trial yang kedaluwarsa tidak lagi menjalankan job.
- **Pengujian:** `tests/saas/tenant-resolver.test.js` berisi 15 test (resolver, custom domain, gate platform/status, sesi lintas tenant, selector dev, JWT, kuota, fitur, WA, halaman langganan).

### 10.5 Masih terbuka
1. **Akses lewat `localhost` di mode SaaS:** `localhost` kini adalah host platform, jadi portal ISP dibuka lewat `<slug>.localhost:<port>` atau `/w/<slug>`. Untuk produksi tenant default (MediaTech), daftarkan domain lamanya di `tenant_domains` (verified) atau gunakan subdomain.
2. **Tenant default `mediatech`:** harus dibuat dengan `is_default = true` saat import data (Phase 7), agar tidak terkena kuota.
3. **Belum diuji dengan boot penuh aplikasi** dan browser sungguhan. Yang sudah diuji: rantai middleware yang sama dalam aplikasi Express uji (MemoryStore). Di produksi dipakai store PostgreSQL dengan mekanisme `generate` yang sama.

## 11. Status Phase 6: Platform Komersial SaaS (2026-12-20)

Semua halaman platform hanya aktif di **host platform** (`SAAS_BASE_DOMAIN` / `www.`) dalam mode `DB_ENGINE=postgres`.
Di host workspace, router platform melewatkan request (`next('router')`) sehingga `routes/public.js` milik ISP tetap melayani `/`.
Mode SQLite tidak memasang satu pun rute baru.

### 11.1 Skema (`migrations/postgres/011_saas_commercial.sql`)
- `admins.email` (+ indeks unik per tenant `lower(email)`), `saas_auth_tokens` (hanya **hash sha256** token; purpose `sso` / `password_reset` / `impersonation`; sekali pakai, kedaluwarsa), `saas_platform_settings` (RLS `platform_only`), RLS `saas_plans` (baca publik, tulis hanya platform).

### 11.2 Halaman publik (`routes/saasPublic.js`, `views/platform/portal/*`, `public/platform/css/saas-platform.css`, `public/platform/js/saas-platform.js`)
| Rute | Isi |
|---|---|
| `GET /` | Landing: navbar sticky, hero + preview interaktif (Billing/NOC OLT/MikroTik/GIS, berlabel "Contoh tampilan"), bento fitur, 3 langkah, harga live dari `saas_plans`, FAQ, footer |
| `GET /pricing` | Toggle Bulanan/Tahunan (Hemat 20%), kartu paket dinamis, matriks perbandingan lengkap |
| `GET/POST /register`, `GET /api/saas/check-slug` | Cek subdomain langsung + pratinjau URL; provisioning atomik (`services/tenantProvisioningService.js`) → token SSO → dashboard workspace dengan onboarding wizard |
| `GET/POST /login`, `/login/choose` | Login terpadu email/username (+ subdomain opsional); >1 workspace → pemilih (pilihan di sesi platform, 5 menit, sekali pakai) |
| `/forgot-password`, `/reset-password` | Respons selalu generik; satu tautan per workspace; token 30 menit sekali pakai; link dibangun dari konfigurasi (bukan header Host) |
| `POST /saas/payment/webhook/midtrans` | Webhook Midtrans **platform** (tanda tangan sha512 + nominal dicek; pembayaran idempoten) |

CSP: halaman platform tanpa script inline (aman untuk CSP ketat di `/`). Tema terang/gelap mengikuti preferensi sistem, disimpan di `localStorage`.

### 11.3 SSO ke workspace (`routes/saasTenantSso.js` di `/admin/sso`)
Token wajib milik workspace host yang dibuka. Kunci sesi meniru `POST /admin/login` (termasuk 2FA → `/admin/verify-2fa`).
Impersonasi superadmin: sesi ditandai `impersonatedBy`, **tanpa** cookie `admin_token` persisten, tercatat di `saas_audit_logs` dan log aktivitas workspace.
`/admin/sso` dan `/admin/verify-2fa` ditambahkan ke daftar yang lolos `tenantStatusGate` (pemilik workspace kedaluwarsa tetap bisa masuk untuk membayar).

### 11.4 Langganan (`/admin/subscription`, `services/saas/saasBillingService.js`, `customDomainService.js`, `onboardingService.js`)
- Pilih paket + siklus → invoice `SAAS-YYYYMM-XXXXXX` (invoice terbuka yang sama dipakai ulang; pending lain dibatalkan).
- Transfer manual: unggah bukti (JPG/PNG/WEBP/PDF ≤5 MB, **dicek magic bytes**) ke `storage/tenants/<id>/private_uploads/saas-proofs` → `waiting_approval`.
- Midtrans platform (kredensial milik platform, server key terenkripsi AES-256-GCM) bila diaktifkan superadmin.
- `markPaid` satu transaksi + `FOR UPDATE`: idempoten. Periode: saat uji coba → mulai setelah trial; perpanjangan paket sama → disambung; upgrade/downgrade → mulai saat bayar (**tanpa prorata**).
- Invoice PDF (pdfkit), riwayat invoice, custom domain (CNAME ke `<slug>.<base>` + TXT `_mediatech-verify.<domain>`; hanya paket dengan fitur `custom_domain`; maks 3).
- Mutasi hanya oleh role `super_admin` workspace. Menu sidebar "Langganan & Kuota SaaS" + chip status di topbar (uji coba, H-7 jatuh tempo, tidak aktif).
- Onboarding wizard di dashboard: Profil ISP → MikroTik/WireGuard → Paket → OLT/Pelanggan (dihitung dari data nyata; bisa disembunyikan).

### 11.5 Superadmin (`/superadmin`, `routes/superadminAuth.js`, `routes/superadmin.js`, `views/platform/superadmin/*`)
- Akun di `saas_superadmins` (bcrypt 12), dibuat lewat `npm run saas:create-superadmin -- --email <email> --name "<nama>"` (password dari prompt tersembunyi / `SUPERADMIN_PASSWORD`). Sesi idle 2 jam (`SAAS_SUPERADMIN_IDLE_MS`), rate limit login.
- Ringkasan: total/aktif/trial/ditangguhkan/berakhir, MRR & ARR, total pelanggan semua ISP, grafik workspace baru & pendapatan 12 bulan (SVG, tooltip + tabel data), pool PG & status worker.
- Workspace: daftar + filter/cari, detail kuota & pemakaian, tambah ISP manual, ganti paket, kuota khusus, perpanjang, suspend/unsuspend, tautan reset password pemilik, login sebagai admin (audit).
- Paket: CRUD `saas_plans` (nonaktifkan, bukan hapus). Invoice: setujui/tolak bukti transfer, lihat bukti (CSP sandbox), PDF. Pengaturan: rekening bank, Midtrans platform, jatuh tempo, kontak bantuan.

### 11.6 Perbaikan yang ikut dikerjakan
- **Settings tenant dimuat di resolver** sebelum request diteruskan (`ensureTenantSettingsLoaded`). Sebelumnya request pertama tiap workspace di proses baru membaca settings kosong (hanya key platform) — celah Phase 5.
- `platformMailer`: isi email (berisi tautan reset) hanya ditulis ke log bila `SAAS_MAIL_DEV_LOG=true` dan bukan production.
- `config/whatsappTemplateDefaults.js`: template default WA dipisah dari singleton agar provisioning tidak memicu `init()` di dalam transaksi tenant baru.
- `config/paymentGateway.js`: ekspor tambahan `MidtransGateway` (non-breaking).

### 11.7 Verifikasi
- `tests/saas/platform-commercial.test.js` 12 test (registrasi → SSO, token lintas workspace ditolak, login terpadu + pemilih, reset password, checkout + bukti palsu ditolak + PDF + isolasi invoice, superadmin approve idempoten/suspend/impersonasi + audit, CRUD paket & pengaturan, webhook Midtrans palsu/nominal salah ditolak, custom domain, onboarding, rute platform tidak bocor).
- `npm run test:saas` 107/107 (0 skip). Regresi SQLite 411/412 (gagal yang sama sejak sebelum migrasi: `tests/network/map-quality.test.js`). `db:smoke-pg` 23/23. `db:validate-sql` 0 error.

### 11.8 Masih terbuka
1. Belum ada uji boot aplikasi penuh (settings.json mesin ini menunjuk perangkat produksi).
2. Rate limit platform & cache kuota/resolver per proses — pada multi-instance perlu Redis/invalidasi bersama.
3. Superadmin belum memakai 2FA; disarankan sebelum produksi.
4. `config/billing.js` saat dimuat di luar konteks tenant mencoba seed `web_settings` → ditolak RLS (log `[PG-LEGACY] ... web_settings`); tidak merusak data, perlu dibersihkan di Phase 7.
5. Singleton `whatsapp-notifications` masih dibagi antar tenant (template ter-cache dengan header tenant pertama) — perlu dipindah ke `tenantModuleScope`.
6. Tidak ada prorata upgrade/downgrade; turun paket tidak menghapus data yang melebihi kuota (hanya mencegah penambahan).

## 12. Status Phase 7: Impor Data SQLite → PostgreSQL (2026-12-20)

### 12.1 Skrip impor (`scripts/pg/migrate-sqlite-to-pg.js`, `npm run db:import-sqlite`)
Satu-satunya file yang memakai `sqlite3` setelah cutover. Seluruh impor berjalan dalam **satu transaksi**: gagal di mana pun berarti ROLLBACK, tidak ada data setengah jadi.

| Tahap | Perilaku |
|---|---|
| Sumber | `VACUUM INTO` ke folder sementara (snapshot konsisten termasuk isi `-wal`) + `PRAGMA quick_check`. File sumber tidak diubah. |
| Tenant | `mediatech` (atau `--tenant`) dibuat `status=active`, `is_default=true`, tanpa paket (= tanpa batas). `--domain` mendaftarkan domain lama sebagai custom domain terverifikasi. |
| Pemetaan | Kolom dicocokkan ke katalog PostgreSQL (bukan manifest). Struktur dicek dulu: tabel/kolom hilang atau kolom wajib tanpa default membatalkan impor sebelum menulis. |
| Normalisasi | Per tipe target: `''`→NULL di kolom angka/tanggal, `true/false`→1/0, karakter NUL dibuang, `DATE` dipotong ke tanggal. Nilai yang tidak aman (teks di kolom angka, tanggal tak dikenal, JSON rusak, pecahan di bilangan bulat, angka >2^53) **tidak ditebak**: impor dibatalkan dan dilaporkan per kolom + id, tanpa isi nilai. |
| Penulisan | INSERT batch dengan `session_replication_role=replica` (trigger `updated_at`/`used_ports` tidak menimpa data historis). Butuh koneksi superuser (`DATABASE_URL`). |
| Pengaman | Tenant harus kosong (atau `--replace`, yang hanya menghapus baris tenant itu). Rentang id sumber dicek tidak bentrok dengan tenant lain (sequence id dipakai bersama), jadi impor ISP lama harus dilakukan sebelum tenant lain mendaftar. Tabel global: `ON CONFLICT DO NOTHING`; tabel global tanpa kunci unik yang sudah berisi tidak diimpor ulang. |
| FK yatim | Dicek ulang setelah impor. Constraint dengan baris yatim diubah ke `NOT VALID`: data tidak dihapus, data baru tetap dicek, dan `pg_dump`/`pg_restore` tidak gagal. |
| Sequence | Dinaikkan ke `max(id)`, tidak pernah diturunkan (tidak disentuh saat `--dry-run`). |
| Verifikasi | Per tabel: jumlah baris, jumlah nilai non-NULL tiap kolom, `SUM` tiap kolom angka (sumber setelah normalisasi vs PostgreSQL). Laporan: `docs/saas/pg-import-verification.md`. |
| `--dry-run` | Semua tahap di atas termasuk verifikasi, lalu ROLLBACK. |
| `--verify-only` | Membaca sampel 200 baris pertama + 200 terakhir per tabel **lewat jalur aplikasi** (`pgPool.dbAll`, role aplikasi, RLS, translator, format timestamp) dan membandingkan per kolom dengan SQLite. Laporan: `docs/saas/pg-import-fidelity.md`. Exit code 2 bila ada nilai berbeda. |

### 12.2 Hasil pada salinan produksi (DB dev lokal)
- **245 tabel sumber** → 244 diimpor + `logs.downtime_logs` dilewati (kosong, audit §1.3). **244/244 tabel lolos verifikasi**. 737.829 baris sumber; durasi ±65 detik.
- Normalisasi: `customers.odp_id` 184, `cable_routes.odp/house_attenuation` 180+180, `odps.input_attenuation` 55, `technician_psb_submissions.odp_id` 3 (`''`→NULL). Tidak ada nilai yang ditolak.
- FK yatim: 6 baris (`installation_job_status_history` 2, `technician_activities` 4), sama dengan audit §1.2. Dipertahankan; 2 constraint menjadi `NOT VALID`.
- Fidelitas baca aplikasi: 24.288 baris / 301.502 nilai, **0 nilai berbeda, 0 baris tidak terbaca**. Kolom waktu campuran: 2 dikonversi ke WIB-naif dan cocok dengan nilai harapan (`invoices.payment_date`, `technician_sessions.expires_at`); 2 hanya berbeda notasi (§12.4).

### 12.3 Bug yang ditemukan setelah data asli masuk, dan diperbaiki
1. **Tabel konfigurasi singleton** (`email_settings`, `backup_drive_configs`, `megadata_migration_config`, `noc_worker_state`; `CHECK (id = 1)`) ber-PK `(id)`. Upsert dari translator (`ON CONFLICT (tenant_id, id)`) gagal untuk **semua** tenant di mode PostgreSQL, jadi simpan pengaturan email, Google Drive backup, dan Megadata selalu gagal; hanya satu tenant yang bisa punya baris. Migrasi `012_tenant_singleton_keys.sql` mengubah PK menjadi `(tenant_id, id)`, tanpa mengubah data.
2. **Validator SQL tidak menangkap bug di atas** karena `PREPARE` hanya mem-parse. `scripts/pg/validate-sql.js` kini menjalankan `EXPLAIN EXECUTE` (planning, tanpa eksekusi) untuk statement `ON CONFLICT`. Hasil: 4 regresi terdeteksi, lalu 0 setelah migrasi 012. Satu temuan lain (`routes/adminCableNetwork.js:1501`) juga gagal di SQLite: bug lama.
3. **`updateWebSettings` memakai `WHERE id = 1`**: di PostgreSQL baris tenant baru punya id dari sequence bersama, jadi simpan CMS website tidak mengubah apa pun untuk tenant selain `mediatech`. Kini memakai baris milik tenant aktif (`MIN(id)`, identik di SQLite).
4. **Seed `web_settings` di `config/billing.js`** berjalan saat modul dimuat di luar konteks tenant dan ditolak RLS (log `[PG-LEGACY] … web_settings`). Kini dilewati di mode PostgreSQL; baris dibuat oleh provisioning/impor.
5. **Update kode & restart server dari workspace** (`/admin/update/*`, `/admin/billing/system/*`: git reset, `npm ci`, upload ZIP, `pm2 restart`, dengan `repo_path` dari settings tenant) diblokir di mode SaaS oleh `middleware/saasPlatformOperationGuard.js` (403). Menu "System Update" disembunyikan di workspace. Mode SQLite tidak berubah (audit §9.6 #4).
6. **Kebocoran test**: `purgeTenants` (helper test) melewati `ON DELETE RESTRICT` dengan mode replica, sehingga log event WA asinkron bisa tertinggal untuk tenant yang sudah dihapus (10 baris di DB dev; dihapus). Kini baris tenant dikunci `FOR UPDATE` lebih dulu. Test Phase 6 kini memakai folder storage sementara.

### 12.4 ✅ DIPUTUSKAN 2026-12-20: kolom waktu berformat campuran → konvensi WIB-naif
Awalnya diimpor apa adanya. Penulisnya di kode memakai konvensi berbeda:

| Kolom | Isi | Penulis |
|---|---|---|
| `invoices.payment_date` | 2.151 WIB-naif, 1.187 ISO-UTC | `datetime('now','+7 hours')` (WIB), `CURRENT_TIMESTAMP` (UTC-naif), `updateInvoiceStatus` → `new Date().toISOString()` (UTC) |
| `technician_sessions.expires_at` (fmt:iso) | 95 ISO-UTC, 13 naif | campuran |
| `customer_usage.last_updated` | 3.156 naif, 413 ISO-UTC | campuran |
| `customers.join_date` | 457 naif, 23 tanggal saja | tidak berdampak (tanggal) |

Dampak bila dibiarkan: di PostgreSQL aplikasi menerima notasi seragam per kolom, sehingga 1.187 invoice ISO-UTC tampil 7 jam lebih awal lewat `new Date(payment_date)`, dan 78 di antaranya tampil dengan tanggal mundur sehari. Baris baru dari `updateInvoiceStatus` juga akan begitu.

**Keputusan user: opsi (a), konversi ke WIB.** Audit per kolom menentukan arah konversi berdasarkan pembaca dan pembanding di kode, bukan mayoritas format:

| Kolom | Konvensi menurut kode | Tindakan |
|---|---|---|
| `invoices.payment_date` | WIB-naif (`datetime('now','+7 hours')`, laporan harian WIB) | Impor: ISO-UTC → WIB-naif ×1.187. Penulis disamakan: `updateInvoiceStatus`, pembayaran parsial/kolektor, saldo dompet (`config/billing.js`), konfirmasi transfer manual (`routes/adminFinance.js`), kasir (`routes/cashierDashboard.js`, hanya kolom invoice), dan `CURRENT_TIMESTAMP` (UTC-naif) di `services/financeService.js` → `datetime('now','+7 hours')`. Helper `nowWibSql()` di `utils/billingPeriod.js`. |
| `technician_sessions.expires_at` | WIB-naif (semua penulis & cek `expires_at > datetime('now','+7 hours')`) | Impor: ISO-UTC lama → WIB-naif ×95. Migrasi `013` menghapus `fmt:iso`, sehingga aplikasi tidak lagi menerima akhiran `Z` pada nilai WIB. Jumlah sesi aktif tetap sama dengan SQLite (7). |
| `customer_usage.last_updated` | **UTC** (`CURRENT_TIMESTAMP` lama, `toISOString()` baru, dibaca `normalizeUtcIso` di `routes/adminTraffic.js`) | **Tidak dikonversi.** Kolom ini sudah konsisten UTC; konversi justru akan merusak 413 baris. |
| `customers.join_date` | tanggal | Tidak perlu. |

Verifikasi menyeluruh (bukan sampel): 1.187/1.187 invoice ISO kini dibaca aplikasi sebagai jam WIB yang benar, termasuk 78 yang sebelumnya bergeser tanggal. Dampak di mode SQLite: invoice yang dilunasi lewat jalur di atas kini tersimpan `YYYY-MM-DD HH:MM:SS` (WIB), sama seperti mayoritas baris. Riwayat lama di file SQLite tidak diubah. Di luar cakupan: `payments.payment_date` dan `collector_payments` (bukan kolom campuran).

### 12.5 Prosedur cutover produksi (ringkas)
1. Hentikan service lama dan salin `data/billing.db`, `logs.db`, `mediatech_gis.sqlite` (beserta `-wal`) ke server baru. **Jangan menjalankan test suite terhadap salinan ini**: banyak test SQLite membuka `data/*.db` asli dan menulisinya (terbukti mengubah `odps.updated_at`, `olt_pon_traffic_peaks`, `system_logs` di salinan dev).
2. `npm run db:migrate`, lalu `npm run db:seed-saas`.
3. `npm run db:import-sqlite -- --dry-run`, lalu `npm run db:import-sqlite -- --domain <domain-lama>`.
4. `npm run db:import-sqlite -- --verify-only` (harus 0 nilai berbeda).
5. `npm run db:import-settings -- --tenant mediatech`, lalu `npm run db:copy-uploads -- --tenant mediatech --with-whatsapp-session`.
6. Set `DEFAULT_TENANT_SLUG=mediatech`, `DB_ENGINE=postgres`, dan pastikan aplikasi memakai `APP_DATABASE_URL` (role non-superuser).

### 12.6 Verifikasi
- `tests/saas/sqlite-import.test.js` (7): normalisasi per tipe, konversi WIB (`zonedToWib`, `nowWibSql`), dry-run tanpa jejak, nilai buruk = batal total + laporan tanpa isi data, impor + normalisasi + baris yatim + FK `NOT VALID`, tolak jalan ulang tanpa `--replace` / `--replace` tidak menyentuh tenant lain, fidelitas jalur aplikasi.
- `tests/saas/phase7-fixes.test.js` (5): `updateInvoiceStatus` menulis WIB-naif, PK singleton per tenant, email settings dua tenant, `config/billing` dimuat tanpa error RLS + `updateWebSettings` per tenant (terbukti gagal pada kode lama), guard operasi platform.
- `npm run test:saas` **120/120** (0 skip). Regresi SQLite 411/412 (gagal lama `map-quality`). `db:smoke-pg` 23/23. `db:validate-sql` 0 error.

### 12.7 Masih terbuka
1. Generator skema (`db:generate-schema`) bila dijalankan ulang akan memberi `technician_sessions.expires_at` kembali `fmt:iso`; migrasi 013 harus tetap diterapkan setelahnya.
2. Boot aplikasi penuh pada data hasil impor belum dijalankan (`settings.json` menunjuk perangkat produksi). Ini butuh persetujuan atau perangkat dummy, dan masuk smoke test Phase 8.
3. `db:import-settings` / `db:copy-uploads` belum dijalankan di DB dev (settings berisi secret produksi; dijalankan saat cutover).
4. Impor ISP lama **kedua** ke SaaS tidak didukung (id bentrok, karena sequence bersama); butuh remap id bila suatu saat diperlukan.
5. APK builder (`gradle`) berjalan di server bersama per tenant; isolasi sumber daya belum ada.

## 13. Status Phase 8: Test Suite, Smoke Semua Modul & Paket Deploy (2026-12-20)

### 13.1 Keputusan user
- **Audit SQLite pragmatis**: tidak ada pemakaian driver `sqlite3` di luar adapter (`services/dbConnection.js`), seluruh SQL statis lolos validator PG, dan jumlah sintaks khas SQLite per file **dikunci di baseline** (`tests/saas/fixtures/sqlite-syntax-baseline.json`, 104 file) yang tidak boleh naik. Sintaks itu tetap ada karena mode SQLite masih menjadi mode produksi sampai cutover; translator mengubahnya saat runtime PG.
- **Smoke terisolasi**: DB terpisah `billing_saas_smoke`, alamat perangkat diganti alamat dokumentasi yang tak bisa dirutekan, dan flag baru `SAAS_SAFE_BOOT` mematikan WA/Telegram/FCM/email/worker.

### 13.2 Yang dibangun
| Berkas | Fungsi |
|---|---|
| `tests/saas/static-sql-audit.test.js` | 5 test: driver hanya di adapter, modul `sqlite3` tidak dimuat di mode PG, baseline tidak naik, validator 0 error (2983 statement), pola brief diterjemahkan tanpa sisa SQLite |
| `tests/saas/multi-tenant-isolation.test.js` | `app.js` asli, tenant `zz-isp-alpha`/`zz-isp-beta` dengan username `admin`, nomor invoice, ODP, SN ONU, dan telepon yang sama; daftar & API tidak bocor; 13 akses ID asing → 403/404; form edit/hapus router tidak mengubah baris beta; kuota pelanggan/router/OLT/AP |
| `tests/saas/commercial-onboarding-e2e.test.js` | Landing → harga → cek slug → daftar → SSO dashboard → login terpadu → Mini-CMS → checkout upgrade → webhook Midtrans bertanda tangan → tenant aktif & kuota naik → superadmin |
| `scripts/saas/create-smoke-db.js` (`npm run saas:smoke-db`) | Membuat `<db>_smoke` (TEMPLATE bila DB sumber idle; selain itu urutan cutover lengkap), impor settings, sanitasi 443 alamat perangkat |
| `scripts/saas/safe-boot.js`, `services/saas/safeBoot.js` | Boot penuh tanpa integrasi keluar + penjaga jaringan (`net`/`dgram`) yang memblokir tujuan non-loopback |
| `scripts/saas/smoke-modules.js` (`npm run saas:smoke`) | Login 5 portal dengan akun sementara, membuka halaman wajib + seluruh tautan sidebar, menghitung error PG per SQLSTATE, memeriksa sidik jari `settings.json`/`data/*.db`/`.env`, menulis `docs/saas/saas-smoke-report.md` |
| `services/saas/tenantSeeders.js` | Seeder data bawaan per tenant (provider TTE, konfigurasi portal APK), dijalankan saat boot dan setelah provisioning |
| `utils/httpError.js` | `httpError`, `assertChanged` (0 baris berubah → 404), `statusOf` |
| `docker-compose.yml`, `Dockerfile.saas`, `Dockerfile.saas.dockerignore`, `docker/postgres/init/01-app-role.sh` | PostgreSQL 16 + migrate + app (Dockerfile lama tidak diubah) |
| `docs/saas/SAAS_DEPLOYMENT_GUIDE.md` | Nginx wildcard, Let's Encrypt (DNS-01 wildcard, HTTP-01 domain kustom), tuning PG, backup, checklist keamanan |

### 13.3 Bug yang ditemukan & diperbaiki
1. **Boot PG: RLS 42501** pada `whatsapp_templates`, `digital_signature_providers`, `backup_drive_configs`, `apk_build_configs`, `digital_signature_certificates`: seeder global berjalan tanpa konteks tenant. Seeder itu kini dilewati tanpa tenant dan dijalankan per tenant. Memo `ensureReady` TTE dibuat per tenant.
2. **Timeout koneksi palsu saat boot**: event loop terblokir oleh `require` ±15 detik. `pgPool.acquireClient()` sekarang mencoba ulang sekali.
3. **Hapus invoice milik tenant lain menjawab 200 sukses** (tidak ada baris berubah karena RLS, tetapi UI menganggap berhasil). Sekarang 404: `financeService`, `adminBilling`, `adminFinance`, dan update/delete OLT & AP (`assertChanged`).
4. **`printf()` tidak ada di PostgreSQL**: membuat INSERT pengajuan PSB teknisi gagal. Translator kini mendukung `printf('%0Nd'|'%d'|'%s', x)`; format lain ditolak dengan error jelas.
5. **Bug lama yang juga ada di SQLite** (selama ini tertelan diam-diam):
   - `healthCheckService` membaca `routers.host`; kolom yang benar adalah `ip_address`. Akibat perbaikan ini, pemeriksaan kesehatan kini benar-benar mem-probe API router dari tabel `routers`.
   - `nocAccountService` membaca `login_history.login_time`; kolom yang benar adalah `created_at`.

6. **Login terpadu / daftar ISP macet di browser** ("Memeriksa…", `net::ERR_ABORTED`). CSP `form-action 'self'` juga ditegakkan browser pada redirect 303 dari host platform ke `<slug>.<base>`, yang beda origin. Server sudah sukses, tetapi browser membatalkan perpindahan halaman. Test HTTP Node tidak menegakkan CSP, jadi tidak tertangkap. Mode SaaS kini menambahkan `<base>:*` dan `*.<base>:*` ke `form-action` (`middleware/securityHeaders.js`); mode SQLite tidak berubah.
7. **Kebocoran tiket gangguan antar-tenant.** `config/troubleReport.js` memakai satu file global `logs/trouble_reports.json`, sehingga workspace baru melihat 5 tiket mediatech di dashboard. Mode SaaS kini memakai file per tenant `<TENANT_STORAGE_ROOT>/<tenantId>/logs/trouble_reports.json`. Tanpa konteks tenant, file tidak dibaca maupun ditulis. `financeAnalytics` membaca lewat modul yang sama, dan `db:copy-uploads` ikut menyalin file tiket saat cutover.
8. **Test `sqlite-import` bergantung pada urutan suite paralel.** Test membandingkan jumlah pelanggan seluruh DB, padahal suite lain sedang membuat/menghapus data `zz-*`. Sekarang hanya menghitung tenant non-`zz-*`.

9. **Template WhatsApp bocor antar-tenant.** `config/whatsapp-notifications.js` adalah satu instance untuk seluruh proses: edit template ISP A ikut dipakai pesan ISP B, dan cadangannya ditulis ke `data/whatsapp-templates.json` global. `templates` kini getter/setter per tenant:
   - mode SaaS memakai id tenant aktif sebagai kunci; mode SQLite memakai kunci tetap `'_'`, jadi perilakunya identik;
   - cache tiap tenant dimuat saat boot (`tenantSeeders`) dan sebelum halaman/simpan template;
   - `updateTemplates` memuat dulu dari DB, agar simpan pertama tidak menimpa template kustom dengan default;
   - file cadangan JSON hanya dipakai di mode SQLite.
   Test: `tests/saas/whatsapp-template-isolation.test.js`. Pemanggil `setSock(global.whatsappSocket)` di `adminTroubleReport` kini memakai socket perute di mode SaaS.

### 13.4 Hasil verifikasi
- `npm run test:saas`: **140/140** (3 putaran berturut-turut). Satu putaran sebelumnya gagal di 2 asersi "0 error PG" dan tidak bisa direproduksi.
- SQLite (non-saas): **411/412**. Satu-satunya kegagalan adalah `map-quality` yang memang sudah ada sebelumnya.
- `db:validate-sql`: 2983 statement, **0 error**. `db:smoke-pg`: **23/23**.
- Smoke modul (`docs/saas/saas-smoke-report.md`): **186/186** halaman OK, 0 error PG, file sensitif tidak berubah. 3 tujuan diblokir penjaga jaringan: 2 alamat perangkat tersanitasi dan `tripay.co.id`.
- Skema: 249 tabel ber-RLS + FORCE, 7 tabel platform tanpa RLS. Impor: 245 tabel sumber → 244 diimpor (1 duplikat kosong dilewati), 737.831 → 737.831 baris, 244/244 lolos verifikasi fidelitas.

### 13.5 Sisa risiko
1. `docker-compose.yml` belum pernah dijalankan (Docker tidak tersedia di mesin dev). YAML sudah diparse dan dicek, tetapi uji di staging tetap wajib.
2. Scheduler CRL `localPki` bersifat global dan dimulai di konteks tenant pertama.
3. Worker lama ber-state memori hanya berjalan untuk tenant default; aplikasi wajib satu instance.
4. Test SQLite non-saas menulis ke `data/*.db`. Jangan jalankan test terhadap salinan produksi untuk cutover.
5. ~~Modul bersama lain yang menyimpan state di memori tanpa kunci tenant~~ → diaudit di 13.6.

### 13.6 Audit state bersama lintas tenant (2026-12-20)
Cakupan: 38 kelas singleton dan sekitar 207 variabel tingkat modul di `config/`, `services/`, `routes/`, `utils/`, plus penulisan file global di rute. Kriterianya: state di memori, file, atau jadwal yang dipakai semua tenant dalam satu proses tanpa kunci tenant.

**Diperbaiki** (mode SQLite tidak berubah):

| # | Tingkat | Temuan | Perbaikan |
|---|---|---|---|
| 1 | KRITIS | Backup DR "file pelanggan" membaca `private_uploads/…` (KTP, bukti bayar) di root project, yang di mode SaaS adalah file tenant default, lalu mengunggahnya ke Google Drive tenant pemanggil. Restore file juga menulis ke root project. | Sumber dan tujuan restore memakai `tenantStorage.storageRoot()` (tanpa tenant → ditolak). |
| 2 | TINGGI | Backup/restore database Backup DR memakai SQLite (`VACUUM INTO`). Di mode SaaS ini gagal atau menimpa file SQLite lama. | Mode SaaS: backup tipe `database` dan restore `database_only`/`full_dr` ditolak dengan pesan jelas. Snapshot gabungan hanya berisi file tenant. Database dicadangkan operator (pg_dump). |
| 3 | TINGGI | Antrean worker Backup DR dan APK builder menjalankan semua job di konteks ALS tenant yang memulai worker. | Tenant dicatat saat enqueue, lalu setiap job dibungkus `runWithTenant`. |
| 4 | TINGGI | `backupSchedulerService` punya satu set CronJob per proses: tenant terakhir yang menyimpan menimpa jadwal semua tenant (`stopAll`). | Mode SaaS mendaftarkan job ke `saasWorkerOrchestrator` dengan cron dari settings tiap tenant. Ringkasan jadwal dihitung per tenant. |
| 5 | TINGGI | Rute yang menyentuh file server bersama bisa dipakai admin ISP: unduh/restore `data/billing.db` & `logs.db`, viewer dan penghapus `logs/*.log`, upload `fcm/service-account.json` (re-init Firebase semua tenant), CMS editor `views/public/themes/*.ejs` (EJS = eksekusi kode server). | Ditambahkan ke `middleware/saasPlatformOperationGuard` (403 `PLATFORM_OPERATION`). Guard dipasang sebelum router `/admin/settings`, `/admin/billing`, dan CMS editor. |
| 6 | SEDANG | `activeJobProgress` Backup DR terlihat oleh tenant lain lewat dashboard. | `progressForCurrentTenant()`. |
| 7 | SEDANG | Map berkunci nomor/chat id/username: wizard registrasi WA/Telegram, sesi invoice manual WA/Telegram, OTP teknisi, deduplikasi `unknownSender`, `messageBatcher`, cooldown push PPPoE. | Helper `utils/tenantKey.js` (`<tenantId>|kunci` di mode SaaS, kunci asli di SQLite). |

**Aman / sudah per tenant**: `whatsapp.js`, antrean outbound WA dan log buffer (salinan modul per tenant); koneksi MikroTik default (`defaultConnStates` per tenant); multi-router, SNMP, dan OLT (berkunci id perangkat unik global); `acslite` (`customer.id`); `faceVerifyService` (`technicianId`); `modemProxyService` (token sesi acak); `email/otp` (role+accountId); `aiChain` (provider:model, bukan data tenant); `geminiAi`, `googleOAuth`, `email/sender` (baca settings per panggilan); `googleDriveService` (cache berkunci folder tenant); `mikrotikBackupService` (orkestrator); cache resolver, settings, dan kuota (berkunci tenant).

**Masih terbuka**: `fs.watchFile(settings.json)` di `config/mikrotik.js` hanya mereset koneksi mode file (aman). Scheduler CRL `localPki` (13.5 #2). Worker lama ber-state memori tetap hanya untuk tenant default (13.5 #3).

Test: `tests/saas/shared-state-isolation.test.js` (9 test). Smoke: `/admin/cms/editor` kini tercatat sebagai "dikunci platform (diharapkan)".
