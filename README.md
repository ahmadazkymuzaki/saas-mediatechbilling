# MediaTech Billing — Platform SaaS Billing & NOC untuk ISP / RT-RW Net

MediaTech Billing adalah aplikasi manajemen ISP yang berjalan sebagai **SaaS multi-ISP** di atas **PostgreSQL**. Satu server melayani banyak ISP. Setiap ISP mendapat *workspace* sendiri di subdomain (`<slug>.domain-anda.com`), dan data tiap workspace dipisahkan di tingkat database dengan Row-Level Security.

Cakupannya seluruh siklus operasional ISP:
- pendaftaran pelanggan dan tagihan otomatis;
- pembayaran (transfer, kolektor, payment gateway) dan isolir otomatis;
- MikroTik (PPPoE/Hotspot/Static), OLT & ONU (ZTE, HSGQ, HIOSO), GenieACS/TR-069;
- peta fiber (GIS), WhatsApp bot dengan AI, aplikasi teknisi dan kolektor, keuangan, serta HRIS.

---

## Daftar isi

1. [Arsitektur singkat](#arsitektur-singkat)
2. [Tampilan aplikasi](#tampilan-aplikasi)
3. [Fitur](#fitur)
4. [Persyaratan sistem](#persyaratan-sistem)
5. [Instalasi](#instalasi)
   - [A. Wizard web `/setup` (disarankan)](#a-wizard-web-setup-disarankan)
   - [B. Docker Compose](#b-docker-compose)
   - [C. Manual lewat CLI](#c-manual-lewat-cli)
6. [Domain, Nginx & SSL](#domain-nginx--ssl)
7. [Setelah instalasi: langkah pertama](#setelah-instalasi-langkah-pertama)
8. [Konfigurasi `.env`](#konfigurasi-env)
9. [Perintah npm](#perintah-npm)
10. [Update aplikasi](#update-aplikasi)
11. [Backup & pemulihan](#backup--pemulihan)
12. [Pengujian](#pengujian)
13. [Struktur folder](#struktur-folder)
14. [Keamanan](#keamanan)
15. [Pemecahan masalah](#pemecahan-masalah)
16. [Dokumentasi lanjutan](#dokumentasi-lanjutan)

---

## Arsitektur singkat

```
                         ┌─────────────────────── 1 proses Node.js (app.js) ───────────────────────┐
 domain-anda.com ──────► │ Portal platform: landing, harga, /register, /login terpadu, /superadmin  │
 isp-a.domain-anda.com ► │ Workspace ISP A: /admin /customer /technician /collector /cashier /agent │ ──► PostgreSQL
 isp-b.domain-anda.com ► │ Workspace ISP B: …         (tenant dipilih dari Host, RLS per tenant)    │     (RLS)
 billing.isp-c.co.id ──► │ Custom domain ISP C                                                      │
                         └──────────────────────────────────────────────────────────────────────────┘
```

**Database**
- Dua role PostgreSQL:
  - role owner, hanya untuk migrasi skema;
  - role runtime `mediatech_app` (tanpa SUPERUSER/BYPASSRLS), sehingga policy RLS selalu berlaku.
- Skema dikelola file `migrations/postgres/NNN_*.sql`. Migrasi yang tertunda dijalankan otomatis setiap `npm start`.

**Konfigurasi**
- Pengaturan tiap ISP (MikroTik, OLT, WhatsApp, payment gateway, AI, dll.) disimpan per workspace di tabel `tenant_settings`; secret dienkripsi AES-256-GCM.
- `.env` hanya berisi pengaturan platform/server.

**File**
- File upload dipisah per workspace di `storage/tenants/<id>/`.

**Worker latar** (PPPoE monitor, SNMP, isolir, WhatsApp)
- Worker per tenant berjalan untuk semua workspace aktif.
- Worker lama yang belum multi-tenant berjalan untuk workspace `DEFAULT_TENANT_SLUG`.

---

## Tampilan aplikasi

Screenshot di bawah diambil langsung dari aplikasi yang berjalan (bukan mockup) pada database uji terisolasi. Data pelanggan, tagihan, dan nama pada workspace demo adalah **data fiktif**; kontak pemilik pada daftar workspace disamarkan.

### Halaman publik platform

| Landing page | Harga & kuota |
|---|---|
| ![Landing page platform](docs/screenshots/landing.png) | ![Halaman harga dan kuota paket](docs/screenshots/pricing.png) |

### Panel Superadmin (`/superadmin`)

| Ringkasan platform | Workspace ISP |
|---|---|
| ![Ringkasan platform superadmin](docs/screenshots/superadmin-ringkasan.png) | ![Daftar workspace ISP](docs/screenshots/superadmin-workspace-isp.png) |
| **Paket langganan** | **Kesehatan server & worker** |
| ![Paket langganan dan kuota](docs/screenshots/superadmin-paket.png) | ![Kesehatan server dan worker](docs/screenshots/superadmin-kesehatan-server.png) |

### Workspace ISP (`<slug>.domain/admin`)

| Dashboard utama | Database pelanggan |
|---|---|
| ![Dashboard utama workspace ISP](docs/screenshots/admin-dashboard.png) | ![Database pelanggan](docs/screenshots/admin-pelanggan.png) |
| **Overview billing** | **Semua invoice** |
| ![Overview billing](docs/screenshots/admin-billing.png) | ![Daftar semua invoice](docs/screenshots/admin-invoice.png) |

---

## Fitur

### Platform SaaS (pengelola platform — `/superadmin`)

**Ringkasan & Tenant**
- KPI: MRR/ARR, workspace per status, churn risk, konversi trial.
- Action Center dan strip kesehatan server.
- Daftar workspace dengan kuota.
- Impersonasi admin ISP (wajib alasan, tercatat di audit).
- Perpanjang, suspend, reset password, override kuota & fitur, ekspor data, hapus workspace trial.
- Custom domain dengan cek DNS/SSL, dan daftar slug cadangan.

**Bisnis & Monetisasi**
- Paket langganan & add-on: batas pelanggan/router/OLT/AP/admin dan fitur per paket.
- Kupon promo.
- Invoice platform: bukti transfer, pengingat, invoice manual, PPN, ekspor CSV.
- Pembayaran: Midtrans. Tripay & Xendit baru sampai simpan kredensial dan uji koneksi.

**Dukungan & Komunikasi**
- Pengumuman (banner di semua workspace).
- Broadcast WhatsApp/email.
- Tiket bantuan dari ISP (menu "Bantuan Platform").

**Sistem & Keamanan**
- Kesehatan server, PostgreSQL & worker.
- Backup `pg_dump` terjadwal dengan retensi.
- Mode pemeliharaan dan update aplikasi dari web.
- Tim superadmin dengan peran (RBAC) dan 2FA TOTP.
- Audit log.
- Pengaturan branding, pembayaran, notifikasi, dan kebijakan.

Pendaftaran ISP dilakukan mandiri di `/register` (trial, lalu bayar langganan) atau dibuat langsung oleh superadmin.

### Workspace ISP (`<slug>.domain/admin`)

- **Pelanggan & layanan**
  - Pendaftaran pelanggan (wizard, OCR KTP, tanda tangan formulir) dan paket layanan.
  - Area cakupan, voucher Hotspot, Static IP.
  - Mutasi paket, pemasangan baru.
- **Billing & keuangan**
  - Invoice bulanan otomatis, PPN, dompet/deposit pelanggan, pembayaran parsial.
  - Isolir & buka isolir otomatis di MikroTik, portal isolir.
  - Payment gateway milik ISP, konfirmasi transfer manual, kolektor & kasir.
  - Buku kas, pengeluaran, komisi, inventori, laporan & ekspor Excel/PDF.
- **Jaringan & NOC**
  - Multi-router MikroTik (API & REST v7) untuk PPPoE, Hotspot, Static IP, dan traffic.
  - SNMP MikroTik & access point.
  - Auto WireGuard hub.
  - OLT (ZTE, HSGQ, HIOSO; SNMP/Telnet) untuk status ONU, redaman, deteksi LOS/dying-gasp.
  - Monitoring center & alert.
- **Perangkat pelanggan**
  - GenieACS / TR-069 & ACS Lite untuk info modem, ganti WiFi, dan restart.
  - Modem viewer proxy.
- **GIS / FNMS**
  - Peta jaringan fiber: ODP/ODC, kabel, splitter, splicing, trace redaman, gangguan.
  - Ekspor KML/Google Earth.
- **Komunikasi**
  - WhatsApp gateway (Baileys) per workspace: notifikasi tagihan, broadcast, bot perintah admin/teknisi/kolektor.
  - Bot AI untuk pelanggan.
  - Telegram, email (SMTP/OTP), push notification (FCM & Web Push).
- **Operasional & staf**
  - Tiket gangguan, job teknisi, HRIS (absensi foto & geofence, jadwal, payroll).
  - Agent penjualan voucher, tanda tangan digital PDF.
  - APK builder aplikasi pelanggan, CMS website ISP.
- **Keamanan**
  - 2FA admin, riwayat login, rate limit & Cloudflare Turnstile, Scan Guard, audit aktivitas.

### Portal per peran

| Peran | URL (di host workspace) |
|---|---|
| Admin ISP | `/admin/login` (atau login terpadu di `domain-anda.com/login`) |
| Pelanggan | `/customer/login` |
| Teknisi | `/technician/login` |
| Kolektor | `/collector/login` |
| Kasir | `/cashier/login` |
| Agent | `/agent/login` |

### Teknologi

| Lapisan | Teknologi |
|---|---|
| Backend | Node.js ≥ 20.9, Express 5, EJS |
| Database | PostgreSQL ≥ 13 (disarankan 16) dengan Row-Level Security, schema `public`/`gis`/`logs` |
| Integrasi jaringan | MikroTik RouterOS API & REST, SNMP, Telnet (OLT), GenieACS / TR-069 |
| Pesan | Baileys (WhatsApp), Telegraf (Telegram), Nodemailer, Firebase Cloud Messaging, Web Push |
| AI | Gemini / Claude / OpenAI, dengan kunci per workspace |

---

## Persyaratan sistem

| Komponen | Minimum | Disarankan |
|---|---|---|
| OS | Linux (Ubuntu 22.04/24.04, Debian 12) atau Windows | Ubuntu 24.04 LTS |
| Node.js | 20.9 | 22 LTS |
| PostgreSQL | 13 | 16 |
| RAM | 2 GB | 4 GB+ (tergantung jumlah ISP & perangkat) |
| Disk | 10 GB | SSD 40 GB+ (upload, backup) |
| Lainnya | Git, Nginx (produksi), Python 3 (opsional, OCR KTP) | |

Untuk produksi multi-ISP diperlukan **domain** dengan DNS wildcard `*.domain-anda.com` yang mengarah ke server.

---

## Instalasi

### A. Wizard web `/setup` (disarankan)

Wizard menyiapkan database, role, migrasi, akun superadmin pertama, dan `.env` lewat browser.

1. **Pasang PostgreSQL** dan pastikan Anda punya user superuser (mis. `postgres`):

   ```bash
   sudo apt install -y postgresql
   sudo -u postgres psql -c "ALTER USER postgres PASSWORD 'password-kuat-anda';"
   ```

2. **Ambil kode & pasang dependensi:**

   ```bash
   git clone https://github.com/ahmadazkymuzaki/saas-mediatechbilling.git
   cd saas-mediatechbilling
   npm ci --omit=dev
   ```

3. **Jalankan aplikasi** tanpa mengisi `DATABASE_URL`/`APP_DATABASE_URL`. Jangan salin `.env.example` dulu, atau biarkan nilainya `CHANGE_ME`:

   ```bash
   npm start
   ```

   Console menampilkan alamat wizard dan **token setup**:

   ```
   [SETUP] Wizard instalasi aktif — aplikasi belum terhubung ke PostgreSQL.
   [SETUP] Buka   : http://<alamat-server>:4555/setup
   [SETUP] Token  : 3f9c0e…
   ```

4. **Buka `http://<ip-server>:4555/setup`**, masukkan token, lalu isi:
   1. **Koneksi PostgreSQL**: host, port, user superuser, password, nama database. Database dibuat otomatis bila belum ada.
   2. **Data platform**:
      - domain dasar (mis. `billing.domain-anda.com`, atau `localhost` untuk uji);
      - akun **superadmin** pertama;
      - opsional: **workspace ISP pertama** (ISP Anda sendiri), yang langsung dijadikan workspace default.
   3. **Instal**. Wizard membuat role `mediatech_app` (password acak), menjalankan semua migrasi, mengisi paket default, membuat akun, lalu menulis `.env`.
5. Klik **Jalankan aplikasi**. Aplikasi penuh langsung berjalan di port yang sama (tanpa restart), dan wizard terkunci.
6. **Simpan salinan `SAAS_MASTER_KEY`** dari `.env` di tempat aman. Tanpa kunci ini, secret semua workspace tidak bisa dibaca.

Catatan wizard:
- Token salah 10 kali → wizard terkunci 15 menit.
- Wizard tidak pernah menghapus database atau data. Database yang sudah ada dipakai ulang dan hanya diberi migrasi yang tertunda.
- Bila role `mediatech_app` sudah ada di server PostgreSQL, wizard meminta password lamanya dan tidak menggantinya diam-diam.
- Port diambil dari `settings.json` (`server_port`), atau 4555 bila file itu belum ada.

Untuk produksi, jalankan aplikasi di bawah supervisor. Gunakan **satu instance** (bukan cluster):

```bash
npm i -g pm2
pm2 start app.js --name mediatech-billing
pm2 save && pm2 startup
pm2 logs mediatech-billing     # token setup juga terlihat di sini
```

### B. Docker Compose

Berisi PostgreSQL 16, satu kali migrasi + seed paket, lalu aplikasi.

```bash
cp .env.example .env
# isi: SAAS_MASTER_KEY, PG_SUPERUSER_PASSWORD, APP_DB_PASSWORD, SAAS_BASE_DOMAIN
docker compose up -d --build
docker compose exec app npm run saas:create-superadmin -- --email ops@domain-anda.com --name "Tim Ops"
```

Aplikasi hanya di-bind ke `127.0.0.1:${APP_HOST_PORT:-4555}`; pasang Nginx di depannya.

### C. Manual lewat CLI

```bash
npm ci --omit=dev
cp .env.example .env              # isi DATABASE_URL (superuser), SAAS_BASE_DOMAIN, SAAS_MASTER_KEY
sudo -u postgres createdb billing_saas
npm run db:create-app-role        # membuat role mediatech_app + menulis APP_DATABASE_URL ke .env
npm run db:migrate                # skema & RLS
npm run db:seed-saas              # paket Starter / Pro / Enterprise
npm run saas:create-superadmin -- --email ops@domain-anda.com --name "Tim Ops"
npm start
```

Panduan lengkap (systemd, tuning PostgreSQL, checklist produksi): [docs/saas/SAAS_DEPLOYMENT_GUIDE.md](docs/saas/SAAS_DEPLOYMENT_GUIDE.md).

---

## Domain, Nginx & SSL

1. **DNS:** `A domain-anda.com → IP server` dan `A *.domain-anda.com → IP server`.
2. **Nginx:** satu server block untuk `domain-anda.com` dan `*.domain-anda.com` yang mem-proxy ke `127.0.0.1:4555`. Teruskan header `Host`, `X-Forwarded-For`, dan `X-Forwarded-Proto`, serta aktifkan WebSocket.
3. **SSL:**
   - sertifikat wildcard Let's Encrypt (DNS-01) untuk `*.domain-anda.com`;
   - sertifikat HTTP-01 per custom domain ISP.
4. Di `.env`: `SAAS_BASE_DOMAIN=domain-anda.com` dan `SAAS_FORCE_HTTPS=true`.

Contoh konfigurasi Nginx lengkap ada di bagian 7–8 [panduan deploy](docs/saas/SAAS_DEPLOYMENT_GUIDE.md). Untuk uji lokal tanpa domain, gunakan `SAAS_BASE_DOMAIN=localhost`; workspace dapat diakses di `http://<slug>.localhost:<port>`.

---

## Setelah instalasi: langkah pertama

1. **Masuk superadmin** di `https://domain-anda.com/superadmin/login`, lalu buka **Akun → aktifkan 2FA**.
2. **Pengaturan Platform:**
   - branding;
   - rekening bank / Midtrans untuk tagihan langganan ISP;
   - SMTP & WhatsApp notifier;
   - kebijakan trial, masa tenggang, dan PPN.
3. **Paket & kupon:** sesuaikan harga dan kuota paket Starter / Pro / Enterprise.
4. **Workspace ISP:** buat dari **Workspace ISP → Tambah**, atau biarkan ISP mendaftar sendiri di `/register`.
5. **Konfigurasi di tiap workspace** (`https://<slug>.domain-anda.com/admin`) oleh admin ISP:
   - router MikroTik, OLT, GenieACS/ACS;
   - scan QR WhatsApp;
   - payment gateway ISP, paket layanan pelanggan, template pesan;
   - akun teknisi, kolektor, dan kasir.

---

## Konfigurasi `.env`

`.env` hanya untuk pengaturan **platform/server**. Daftar lengkap beserta penjelasannya ada di [`.env.example`](.env.example).

| Variabel | Wajib | Keterangan |
|---|---|---|
| `DATABASE_URL` | ✔ | Koneksi role owner/superuser, hanya untuk migrasi |
| `APP_DATABASE_URL` | ✔ | Koneksi role runtime `mediatech_app` (tanpa SUPERUSER/BYPASSRLS) |
| `SAAS_BASE_DOMAIN` | ✔ | Domain utama platform; workspace di `<slug>.<domain>` |
| `SAAS_MASTER_KEY` | ✔ | Kunci enkripsi secret tenant (64 hex). Jangan hilang atau diganti |
| `DEFAULT_TENANT_SLUG` | | Workspace yang menjalankan worker latar lama (PPPoE monitor, WhatsApp bot, dll.) |
| `PG_AUTO_MIGRATE` | | `true` (bawaan): migrasi tertunda dijalankan setiap `npm start` |
| `SAAS_FORCE_HTTPS`, `SAAS_PUBLIC_PORT` | | Pembentukan URL workspace di belakang proxy |
| `SAAS_SMTP_*` | | Email platform (reset password admin ISP) |
| `TENANT_STORAGE_ROOT` | | Lokasi file upload per tenant (default `storage/tenants`) |
| `TURNSTILE_*`, `TRUSTED_PROXY_IPS`, `SCAN_GUARD_*` | | Keamanan untuk semua workspace |

Yang **tidak** ditaruh di `.env`:
- Kredensial milik ISP (MikroTik, Telegram, Gemini, payment gateway ISP, Google login, ACS, dll.) diatur per workspace di panel `/admin`. Di mode SaaS, nilai semacam ini di `.env` sengaja diabaikan supaya tidak bocor ke ISP lain.
- Secret sesi/JWT dibuat otomatis.

**File settings JSON**
- `settings.json` (tidak di-commit) hanya menyimpan kunci platform seperti `server_port`.
- `settings.example.json` **tetap diperlukan**: isinya menjadi template pengaturan awal setiap workspace baru (`config/tenantSettingsDefaults.js`). Placeholder dan secret di dalamnya otomatis dikosongkan.

---

## Perintah npm

| Perintah | Fungsi |
|---|---|
| `npm start` | Menjalankan aplikasi. Bila belum ada koneksi PostgreSQL, membuka wizard `/setup` |
| `npm run dev` | Mode development (nodemon) |
| `npm run db:migrate` | Menerapkan migrasi PostgreSQL yang tertunda |
| `npm run db:migrate:status` | Status tiap file migrasi (applied / pending / changed) |
| `npm run db:create-app-role` | Membuat/memperbarui role runtime `mediatech_app` dan `APP_DATABASE_URL` |
| `npm run db:seed-saas` | Mengisi paket langganan default (idempoten) |
| `npm run saas:create-superadmin -- --email … --name "…"` | Membuat akun superadmin dari terminal |
| `npm run db:import-sqlite` | Mengimpor database SQLite versi lama ke workspace PostgreSQL |
| `npm run db:import-settings`, `db:copy-uploads` | Memindahkan `settings.json` & file upload versi lama ke workspace |
| `npm run test:saas` | Test otomatis mode SaaS |
| `npm run saas:smoke-db`, `saas:smoke`, `saas:local` | DB salinan untuk uji, smoke test semua halaman, dan server uji lokal aman |

---

## Update aplikasi

**Dari web** (disarankan): `/superadmin → Backup & Update`.
- Cek commit baru, lalu jalankan update dengan konfirmasi berlapis.
- Langkahnya: backup → `git pull` → `npm install` (bila dependensi berubah) → migrasi → restart.
- Butuh working tree yang bersih dan supervisor (PM2/systemd) untuk restart otomatis.

**Manual:**

```bash
git pull
npm ci --omit=dev
pm2 restart mediatech-billing     # migrasi baru diterapkan otomatis saat start
```

Bila migrasi gagal, aplikasi tidak dijalankan dan data tidak diubah. Cek dengan `npm run db:migrate:status`.

---

## Backup & pemulihan

- **Database:** `/superadmin → Backup & Update` membuat `pg_dump` (manual atau terjadwal, dengan retensi) dan menyediakan tombol unduh. Restore sengaja hanya lewat CLI; perintahnya ditampilkan di halaman tersebut.
- **File:** backup folder `storage/tenants/` (upload per workspace) dan `whatsapp-session/`.
- **Kunci:** simpan `.env`, terutama `SAAS_MASTER_KEY`, di tempat aman yang terpisah dari backup database.
- **Per ISP:** admin ISP dapat mengekspor data workspace-nya (JSON/CSV) dari panel admin.

---

## Pengujian

```bash
npm run test:saas
```

- Test SaaS menyalakan `app.js` asli dalam *safe-boot*: tanpa worker, WhatsApp, atau email, dan koneksi keluar ke perangkat diblokir.
- Test yang membuat data platform memakai database ber-akhiran `_smoke`, bukan database utama.
- Test lain per modul ada di `tests/<modul>/`, dijalankan dengan `node --test tests/<modul>/`.

---

## Struktur folder

| Folder | Isi |
|---|---|
| `app.js`, `config/`, `routes/`, `services/`, `middleware/`, `controllers/`, `utils/`, `workers/` | Kode aplikasi |
| `services/saas/`, `routes/superadmin/` | Inti SaaS: tenant, paket, invoice, superadmin, wizard setup, backup, update |
| `views/platform/` | Portal platform (`portal/`), panel `superadmin/`, wizard `setup.ejs` |
| `views/admin`, `customer`, `technician`, `collector`, … | Tampilan workspace ISP |
| `public/platform/` | CSS/JS portal SaaS & superadmin; sisanya di `public/` dipakai workspace |
| `migrations/postgres/` | Migrasi skema PostgreSQL (dijalankan berurutan, tercatat dengan checksum) |
| `scripts/pg/`, `scripts/saas/` | Alat database & SaaS (`npm run db:*`, `saas:*`) |
| `scripts/runtime/` | Dipanggil aplikasi saat berjalan (worker OCR, sinkron modem) |
| `scripts/checks/`, `deploy/`, `tools/`, `migrations/`, `manual-tests/` | Pemeriksaan, deploy, utilitas, migrasi data lama, uji manual |
| `tests/` | Test otomatis (`node --test`) |
| `docker/`, `docker-compose.yml`, `Dockerfile.saas` | Deploy dengan Docker |
| `docs/` | Dokumentasi per kelompok (`saas`, `security`, `modules`, `operations`, `gis`, `database`, …) |
| `storage/`, `logs/`, `whatsapp-session/`, `settings.json`, `.env` | Data runtime: tidak di-commit, wajib di-backup |

Subproyek terpisah (manajer OLT ZTE, panel ACS Lite) tidak lagi disimpan di repositori ini. Aplikasi utama terhubung ke ACS Lite lewat HTTP bila workspace mengaktifkannya.

---

## Keamanan

- **Isolasi tenant:**
  - RLS PostgreSQL pada semua tabel tenant;
  - role runtime tanpa BYPASSRLS;
  - tenant ditentukan dari Host;
  - sesi terikat ke workspace;
  - file upload terpisah per tenant.
- **Secret:** secret ISP dienkripsi AES-256-GCM (HKDF per keperluan, AAD per tenant). `.env`, `settings.json`, sesi WhatsApp, dan data runtime tidak pernah di-commit.
- **Batas workspace:** fitur tingkat server tertutup bagi workspace ISP (update aplikasi, cache global, `pg_dump`, metrik host). File manager terkunci ke folder tenant.
- **Akses superadmin:** peran RBAC, 2FA TOTP, audit log untuk setiap aksi sensitif (impersonasi wajib alasan).
- **Lapisan web:** CSRF/Origin guard, CSP, rate limit, Cloudflare Turnstile, Scan Guard.

Detail: [docs/security/](docs/security/) dan [docs/saas/pg-saas-audit.md](docs/saas/pg-saas-audit.md).

---

## Pemecahan masalah

| Gejala | Penyebab & solusi |
|---|---|
| Halaman `/setup` muncul padahal sudah terpasang | `DATABASE_URL`/`APP_DATABASE_URL` di `.env` kosong atau masih `CHANGE_ME`. Isi lagi, atau set `SAAS_SETUP=off` |
| Token setup tidak ketemu | Lihat output `npm start` / `pm2 logs`. Token baru dibuat setiap restart selama instalasi belum selesai |
| `[DB-MIGRATE] Migrasi PostgreSQL gagal` dan server berhenti | Jalankan `npm run db:migrate:status`, perbaiki penyebabnya (hak akses, file migrasi berubah), lalu start ulang. Data tidak diubah |
| Workspace `<slug>.domain` tidak bisa dibuka | Pastikan DNS wildcard dan Nginx `server_name *.domain` benar, `SAAS_BASE_DOMAIN` sesuai, dan header `Host` diteruskan proxy |
| Worker (PPPoE/WhatsApp bot) tidak jalan | Pastikan `DEFAULT_TENANT_SLUG` diisi dengan workspace yang aktif |
| Error "SAAS_MASTER_KEY belum di-set / dekripsi gagal" | Kunci hilang atau berbeda dari yang dipakai saat data disimpan. Pulihkan kunci lama dari backup |
| WhatsApp workspace putus | Panel admin ISP → WhatsApp → scan ulang QR |

---

## Dokumentasi lanjutan

- [Panduan deploy SaaS](docs/saas/SAAS_DEPLOYMENT_GUIDE.md): Docker, server langsung, Nginx, SSL, tuning, checklist produksi
- [Uji lokal mode SaaS](docs/saas/SAAS_LOCAL_TESTING.md)
- [Audit migrasi PostgreSQL & multi-tenant](docs/saas/pg-saas-audit.md)
- [Alur kerja bisnis](docs/modules/WORKFLOWS.md) · [Peran & hak akses](docs/modules/ROLES.md) · [Fitur AI](docs/modules/AI_FEATURES.md) · [NOC](docs/modules/NOC_GUIDE.md)
- [GIS / FNMS](docs/gis/) · [Keamanan](docs/security/) · [Operasional & backup](docs/operations/) · [Changelog](docs/changelog/)

---

## Lisensi

Dirilis di bawah [Lisensi MIT](LICENSE).
