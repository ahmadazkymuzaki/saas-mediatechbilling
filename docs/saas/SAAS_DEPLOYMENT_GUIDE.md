# Panduan Deploy MediaTech Billing — Mode SaaS Multi-ISP

Panduan ini untuk menjalankan aplikasi dengan `DB_ENGINE=postgres`: banyak ISP (tenant) dalam satu instalasi, data dipisah oleh `tenant_id` dan Row-Level Security PostgreSQL. Mode lama (`DB_ENGINE=sqlite`) tetap berjalan seperti sebelumnya, dan tidak ada yang berubah selama variabel itu tidak diganti.

Rincian teknis migrasi ada di [`pg-saas-audit.md`](pg-saas-audit.md).

---

## 1. Gambaran arsitektur

| Host | Melayani |
|---|---|
| `domain.com` (host platform = `SAAS_BASE_DOMAIN`) | Landing, harga, registrasi ISP baru, login terpadu, `/superadmin`, webhook pembayaran platform |
| `<slug>.domain.com` | Workspace satu ISP: admin, portal pelanggan/teknisi/kolektor/kasir/agen, Mini-CMS publik, webhook gateway tenant |
| Domain kustom ISP (mis. `billing.ispku.id`) | Sama dengan subdomain workspace; aktif setelah verifikasi TXT |

Cara isolasi tenant bekerja:

- **Penentuan tenant:** `middleware/tenantResolver` menentukan tenant dari header `Host`.
- **Konteks per request:** setiap query berjalan di dalam konteks tenant (`AsyncLocalStorage` → `SET LOCAL app.current_tenant_id`).
- **Role database aplikasi:** `mediatech_app` tidak punya `SUPERUSER` maupun `BYPASSRLS`, jadi policy RLS benar-benar ditegakkan. Query tanpa konteks tenant menghasilkan 0 baris dan INSERT-nya ditolak.
- **Role owner** (`DATABASE_URL`) hanya dipakai untuk migrasi, impor, dan skrip operator.
- **Sesi** disimpan di `public.user_sessions` (connect-pg-simple). Cookie bersifat host-only, sehingga login di satu workspace tidak berlaku di workspace lain.

### Batasan penting: satu instance aplikasi

Worker lama (monitor PPPoE, sampler SNMP OLT/MikroTik/AP, isolir, antrean provisioning MikroTik, NOC poller) menyimpan state di memori. Di mode SaaS, worker-worker ini hanya berjalan untuk **tenant default** (`DEFAULT_TENANT_SLUG`). Job terjadwal per tenant (invoice, pengingat, backup) dijalankan oleh orkestrator untuk setiap tenant aktif.

Karena itu, **jalankan tepat satu instance `app.js`**. Jangan pakai mode cluster PM2 atau beberapa replika: worker akan berjalan ganda dan WhatsApp akan bentrok.

---

## 2. Prasyarat

| Komponen | Versi |
|---|---|
| Node.js | ≥ 20.9 (lihat `engines` di `package.json`) |
| PostgreSQL | 16 atau lebih baru (dikembangkan & diuji di 18; migrasi hanya memakai fitur ≤ 13 + `gen_random_uuid`) |
| Nginx | ≥ 1.18, dengan modul `http_ssl` |
| Certbot | dengan plugin DNS penyedia domain Anda (untuk sertifikat wildcard) |
| RAM | minimal 4 GB untuk app + PostgreSQL di satu server (ratusan pelanggan per tenant, belasan tenant) |

DNS yang dibutuhkan:

```
A     domain.com        → IP server
A     *.domain.com      → IP server        (wildcard: semua workspace)
```

---

## 3. Variabel lingkungan wajib

Salin `.env.example` menjadi `.env`, lalu isi variabel di bawah ini. Jangan pernah meng-commit `.env`.

| Variabel | Isi |
|---|---|
| `DB_ENGINE` | `postgres` |
| `DATABASE_URL` | Role owner/superuser (migrasi & impor) |
| `APP_DATABASE_URL` | Role `mediatech_app` (runtime, tunduk RLS) |
| `SAAS_BASE_DOMAIN` | `domain.com`, tanpa `www` dan tanpa skema |
| `DEFAULT_TENANT_SLUG` | Slug tenant hasil migrasi data lama, mis. `mediatech` |
| `SAAS_MASTER_KEY` | Kunci AES-256-GCM untuk secret tenant. **Wajib, dan jangan pernah diganti** setelah ada data: secret lama tidak akan bisa didekripsi |
| `PG_FALLBACK_TENANT_SLUG` | **Kosongkan** di produksi multi-tenant |
| `SAAS_DEV_TENANT_SELECTOR` | `false` di produksi |
| `SAAS_FORCE_HTTPS` | `true` bila di belakang TLS |
| `SAAS_SMTP_*` | SMTP platform (reset password admin ISP) |
| `TENANT_STORAGE_ROOT` | Folder upload per tenant di volume persisten |
| `TRUSTED_PROXY_IPS` | Alamat Nginx bila **bukan** loopback (mis. Docker: `172.16.0.0/12`) |

Untuk membuat `SAAS_MASTER_KEY`:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Simpan `SAAS_MASTER_KEY` di password manager tim, terpisah dari backup database. Backup database tanpa kunci ini tidak bisa membuka secret tenant (kredensial gateway, token bot, password MikroTik).

Secret sesi/JWT dibuat otomatis di `data/.security-secrets.json`. Folder `data/` harus persisten.

Variabel diagnostik `SAAS_SAFE_BOOT`, `SAAS_SAFE_BOOT_PORT`, dan `PG_LOG_QUERY_ERRORS` **tidak boleh** aktif di produksi.

---

## 4. Opsi A — Docker Compose

`docker-compose.yml` menjalankan tiga service:

| Service | Fungsi |
|---|---|
| `postgres` | PostgreSQL 16. Role `mediatech_app` dibuat oleh `docker/postgres/init/01-app-role.sh` saat volume pertama kali dibuat |
| `migrate` | Sekali jalan: `db:migrate` lalu `db:seed-saas` |
| `app` | Aplikasi (`Dockerfile.saas`), port hanya di-bind ke `127.0.0.1` |

Langkah:

1. Isi `.env`, termasuk bagian *Docker Compose*: `PG_SUPERUSER_PASSWORD`, `APP_DB_PASSWORD`, `POSTGRES_DB`, `APP_HOST_PORT`.
2. Pastikan `settings.json` ada di folder proyek dan `server_port` bernilai **4555** (port di dalam container).
3. Jalankan compose:

   ```powershell
   docker compose up -d --build
   ```

4. Pantau migrasi dan aplikasi:

   ```powershell
   docker compose logs -f migrate app
   ```

5. Buat akun superadmin:

   ```powershell
   docker compose exec -it app node scripts/saas/create-superadmin.js --email ops@contoh.id --name "Tim Ops"
   ```

   Password diminta secara interaktif dan tidak tampil di layar. Untuk otomasi, isi lewat variabel `SUPERADMIN_PASSWORD`.

Catatan:

- Image tidak berisi `.env`, `data/`, `settings.json`, `storage/`, sesi WhatsApp, maupun backup (`Dockerfile.saas.dockerignore`). Semuanya di-mount sebagai volume.
- Untuk upgrade versi, jalankan `docker compose up -d --build`. Service `migrate` menerapkan migrasi baru sebelum `app` dinyalakan ulang.
- Compose ini **belum dijalankan di lingkungan pengembangan** (Docker tidak tersedia saat ditulis). Uji dulu di server staging.

---

## 5. Opsi B — Server langsung (tanpa Docker)

### 5.0 Cara tercepat: wizard instalasi web (`/setup`)

Syarat: PostgreSQL 13+ sudah terpasang dan Anda punya user superuser (mis. `postgres`).

1. `npm ci --omit=dev`, lalu jalankan `npm start` **tanpa** mengisi `DATABASE_URL`/`APP_DATABASE_URL` (biarkan kosong atau tetap `CHANGE_ME`).
2. Console mencetak alamat wizard dan **token setup**, misalnya `[SETUP] Token  : 3f9c…`. Di PM2, lihat dengan `pm2 logs`.
3. Buka `http://<ip-server>:<port>/setup`, masukkan token, lalu isi:
   - koneksi PostgreSQL superuser; database dibuat otomatis bila belum ada;
   - domain dasar platform;
   - akun superadmin pertama;
   - opsional: workspace ISP pertama, yang langsung dijadikan `DEFAULT_TENANT_SLUG`.
4. Wizard membuat role `mediatech_app` (password acak, tanpa SUPERUSER/BYPASSRLS), menjalankan semua migrasi, mengisi paket default, membuat superadmin & workspace, lalu menulis `.env`. `.env` lama dicadangkan sebagai `.env.bak-setup-<waktu>`.
5. Klik **Jalankan aplikasi**: aplikasi penuh langsung berjalan di proses yang sama, tanpa restart. Simpan salinan `SAAS_MASTER_KEY` dari `.env` di tempat aman.

Catatan keamanan dan perilaku:
- Wizard hanya muncul selama koneksi PostgreSQL belum diisi. Server SQLite lama (`data/billing.db`) tidak diarahkan ke wizard.
- Token salah 10x mengunci wizard 15 menit.
- Wizard tidak pernah menghapus database, tabel, atau data.
- Bila role `mediatech_app` sudah ada di server PostgreSQL, wizard meminta password lamanya. Password baru hanya dibuat bila Anda mencentangnya.
- Variabel terkait: `SAAS_SETUP=off|force` dan `SAAS_SETUP_ENV_FILE`.

**Migrasi otomatis:** pada mode SaaS, setiap `npm start` menjalankan migrasi PostgreSQL yang tertunda sebelum melayani request (`PG_AUTO_MIGRATE=false` untuk mematikan). Bila migrasi gagal, server tidak dijalankan dan data tidak diubah.

### 5.1 Cara manual (CLI)

1. **Buat database:**

   ```sql
   CREATE DATABASE billing_saas;
   ```

2. **Siapkan role dan skema:**

   ```powershell
   npm ci --omit=dev
   ```

   ```powershell
   npm run db:create-app-role
   ```

   Perintah ini membuat role `mediatech_app` dengan password acak, lalu menambahkan `APP_DATABASE_URL` ke `.env`. Password tidak pernah dicetak.

   ```powershell
   npm run db:migrate
   ```

   ```powershell
   npm run db:seed-saas
   ```

   ```powershell
   npm run saas:create-superadmin -- --email ops@contoh.id --name "Tim Ops"
   ```

3. **Jalankan aplikasi** di bawah supervisor (systemd atau PM2 mode `fork`, **satu** instance):

   ```ini
   # /etc/systemd/system/mediatech-billing.service
   [Unit]
   Description=MediaTech Billing SaaS
   After=network.target postgresql.service

   [Service]
   WorkingDirectory=/opt/mediatech-billing
   ExecStart=/usr/bin/node app.js
   Restart=always
   RestartSec=5
   User=mediatech
   Environment=NODE_ENV=production

   [Install]
   WantedBy=multi-user.target
   ```

---

## 6. Migrasi data ISP lama (SQLite → PostgreSQL)

Ikuti prosedur cutover di `pg-saas-audit.md` §12.5. Ringkasnya:

1. **Gladi bersih di DB smoke terisolasi.** Langkah ini tidak menyentuh DB utama:

   ```powershell
   npm run saas:smoke-db
   ```

   ```powershell
   npm run saas:smoke
   ```

   - `saas:smoke-db` membuat `<db>_smoke` dengan urutan cutover yang sama: migrate → seed → impor SQLite → impor settings. Setelah itu, semua alamat perangkat (router, OLT, AP, ONU, ACS, NOC) diganti alamat dokumentasi yang tidak bisa dirutekan.
   - `saas:smoke` mem-boot `app.js` penuh dengan `SAAS_SAFE_BOOT=1`: tanpa worker, WhatsApp, Telegram, FCM, maupun email, dan koneksi keluar non-loopback diblokir. Skrip lalu membuka semua halaman modul tiap portal dan menulis `docs/saas/saas-smoke-report.md`.

2. **Hari-H:**
   - Hentikan aplikasi lama.
   - Salin `data/billing.db`, `data/logs.db`, dan `data/mediatech_gis.sqlite` dari produksi ke folder baru.
   - **Jangan menjalankan test** terhadap salinan itu, karena test mode SQLite menulis ke `data/*.db`.
3. **Impor:**

   ```powershell
   npm run db:import-sqlite -- --tenant mediatech --domain billing.ispku.id
   ```

   Skrip mencetak tabel verifikasi 245 tabel dan berhenti dengan exit code ≠ 0 bila ada selisih tanpa alasan.

4. **Settings, upload, dan fidelitas:**

   ```powershell
   npm run db:import-settings -- --tenant mediatech
   ```

   ```powershell
   npm run db:copy-uploads -- --tenant mediatech
   ```

   ```powershell
   npm run db:import-sqlite -- --verify-only
   ```

5. **Verifikasi setting ISP** (semua nilai settings.json + secret managed/.env harus identik di tenant, dibandingkan via hash):

   ```powershell
   node scripts/pg/verify-tenant-settings.js --tenant mediatech
   ```

6. **Rampingkan konfigurasi server** — setelah langkah 4–5 lolos, di server produksi:
   - salin `settings.json`, `.env`, `data/.managed-secrets.json` ke folder cadangan di luar web root;
   - `settings.json` cukup berisi key platform: `server_port`, `server_host`, `server_protocol`, `app_version`, `version_name`, `version_date`, `version_notes`, `build_number`, `google_vision_key_path`;
   - `.env` cukup berisi variabel platform (database, `SAAS_*`, `DEFAULT_TENANT_SLUG`, `APP_URL`, `GOOGLE_CLIENT_*`, `VAPID_*`); hapus kredensial ISP (TRIPAY/MIDTRANS/XENDIT, MIKROTIK/GENIEACS, TELEGRAM, GEMINI, WABLAS, BILLING_API_TOKEN, ZTE_PROVISIONING_KEY, PDF_SIGN_P12_PASSPHRASE);
   - `data/.managed-secrets.json` → `{}`. `data/.security-secrets.json` (session/JWT/webhook) **jangan diubah**.

   Di mode SaaS, kode di luar konteks workspace hanya membaca key platform dan tidak memakai kredensial ISP dari `.env` sebagai cadangan (`config/secretManager.js` → `saasPlatformScope`, `utils/legacyEnv.js`). Merampingkan file tidak wajib untuk keamanan, tapi menghilangkan salinan secret ISP yang tidak terpakai.

7. **Pindah mode:** `npm start` otomatis berjalan sebagai SaaS (PostgreSQL) bila `DATABASE_URL` dan `APP_DATABASE_URL` terisi dan `DB_ENGINE` kosong (`config/dbEngineDefault.js`). Hapus baris `DB_ENGINE=sqlite` dari `.env` (bila ada), nyalakan aplikasi — log boot mencetak `[DB] Mode database: SaaS (PostgreSQL)` — lalu uji login admin di `mediatech.domain.com`.

> ⚠️ **Server yang belum cutover:** bila `.env`-nya sudah berisi `DATABASE_URL` + `APP_DATABASE_URL` (mis. saat persiapan langkah 1–6), tambahkan `DB_ENGINE=sqlite` **sebelum** memasang update ini, agar `npm start` tidak pindah ke PostgreSQL sebelum waktunya. Tanpa kedua variabel itu, server tetap SQLite. `npm run start:sqlite` memaksa mode lama tanpa mengubah `.env`.

Rollback: set `DB_ENGINE=sqlite` (atau `npm run start:sqlite`), `settings.json`/`.env`/`.managed-secrets.json` dari cadangan langkah 6, dan salinan `data/*.db` dari langkah 2.

---

## 7. Nginx — wildcard subdomain, platform, dan domain kustom

Aplikasi mendengarkan di `127.0.0.1:4555` (atau `server_port` di `settings.json`). Nginx meneruskan header `Host` **tanpa diubah**, karena tenant ditentukan dari header itu.

```nginx
# /etc/nginx/conf.d/mediatech-saas.conf
map $http_upgrade $connection_upgrade { default upgrade; '' close; }

upstream mediatech_app {
    server 127.0.0.1:4555;
    keepalive 32;
}

# HTTP → HTTPS (tetap izinkan tantangan ACME HTTP-01 untuk domain kustom)
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    location /.well-known/acme-challenge/ { root /var/www/letsencrypt; }
    location / { return 301 https://$host$request_uri; }
}

# Platform + semua workspace (sertifikat wildcard)
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name domain.com *.domain.com;

    ssl_certificate     /etc/letsencrypt/live/domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/domain.com/privkey.pem;
    include /etc/nginx/snippets/mediatech-proxy.conf;
}

# Domain kustom ISP (satu blok per domain terverifikasi, sertifikat HTTP-01)
server {
    listen 443 ssl http2;
    server_name billing.ispku.id;
    ssl_certificate     /etc/letsencrypt/live/billing.ispku.id/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/billing.ispku.id/privkey.pem;
    include /etc/nginx/snippets/mediatech-proxy.conf;
}
```

```nginx
# /etc/nginx/snippets/mediatech-proxy.conf
client_max_body_size 25m;           # upload KTP, foto rumah, bukti transfer, PDF
ssl_protocols TLSv1.2 TLSv1.3;
ssl_session_cache shared:SSL:20m;
add_header Strict-Transport-Security "max-age=31536000" always;

location / {
    proxy_pass http://mediatech_app;
    proxy_http_version 1.1;
    proxy_set_header Host              $host;              # WAJIB: penentu tenant
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade           $http_upgrade;      # proxy modem (WebSocket)
    proxy_set_header Connection        $connection_upgrade;
    proxy_read_timeout 300s;                               # ekspor & sinkron OLT yang lama
}
```

Catatan:

- Aplikasi hanya mempercayai `X-Forwarded-*` dari loopback, ditambah `TRUSTED_PROXY_IPS`. Bila Nginx berada di mesin atau container lain, isi variabel itu. Jangan isi dengan `0.0.0.0/0`.
- Host yang tidak dikenal (bukan platform, bukan subdomain terdaftar, bukan domain kustom terverifikasi) dijawab `404 WORKSPACE_NOT_FOUND`.

---

## 8. SSL Let's Encrypt

### 8.1 Wildcard `*.domain.com` (DNS-01)

Sertifikat wildcard hanya bisa didapat lewat tantangan DNS-01. Contoh dengan Cloudflare:

```powershell
certbot certonly --dns-cloudflare --dns-cloudflare-credentials /root/.secrets/cloudflare.ini -d domain.com -d "*.domain.com"
```

Sesuaikan plugin dengan penyedia DNS Anda. Perpanjangan otomatis lewat timer `certbot renew`; tambahkan `--deploy-hook "systemctl reload nginx"`.

### 8.2 Domain kustom ISP

1. Di **Admin → Langganan → Custom domain** (paket Enterprise), ISP menambahkan domain lalu memasang dua record DNS:

   ```
   CNAME  billing.ispku.id                    → <slug>.domain.com
   TXT    _mediatech-verify.billing.ispku.id  → <token dari panel>
   ```

2. ISP menekan **Verifikasi**. Domain baru dipakai resolver setelah TXT cocok. Fitur ini hanya tersedia untuk paket yang memilikinya.
3. Operator menerbitkan sertifikat dengan HTTP-01. Blok port 80 di atas sudah melayani folder ACME:

   ```powershell
   certbot certonly --webroot -w /var/www/letsencrypt -d billing.ispku.id
   ```

4. Tambahkan blok `server` untuk domain itu (lihat §7), lalu reload Nginx.

Untuk banyak domain kustom, pertimbangkan reverse proxy dengan *on-demand TLS* (mis. Caddy) di depan aplikasi. Batasi ke domain yang `verified_at`-nya terisi di `public.tenant_domains`.

---

## 9. Tuning PostgreSQL

Nilai awal untuk server 8 GB RAM yang dipakai bersama aplikasi. Compose memakai nilai untuk ±4 GB.

| Parameter | 4 GB | 8 GB | Alasan |
|---|---|---|---|
| `shared_buffers` | 512MB | 2GB | ±25% RAM |
| `effective_cache_size` | 1536MB | 5GB | ±60–70% RAM |
| `work_mem` | 8MB | 16MB | Laporan/rekap memakai sort & hash; dikali koneksi aktif |
| `maintenance_work_mem` | 128MB | 512MB | VACUUM/CREATE INDEX |
| `max_connections` | 200 | 200 | Lihat rumus pool di bawah |
| `random_page_cost` | 1.1 | 1.1 | SSD/NVMe |
| `wal_compression` | on | on | |
| `checkpoint_completion_target` | 0.9 | 0.9 | |
| `log_min_duration_statement` | 1000 | 500 | Temukan query lambat |
| `idle_in_transaction_session_timeout` | 5min | 5min | Lindungi dari transaksi menggantung |

**Pool koneksi.** `PG_POOL_MAX` (default 20) adalah jumlah koneksi per proses aplikasi. Pastikan `PG_POOL_MAX` ditambah koneksi skrip/operator (±10) tetap jauh di bawah `max_connections`. Bila tenant sangat banyak, pasang PgBouncer mode **session**. Mode transaction tidak cocok: konteks tenant memakai `SET LOCAL` di dalam transaksi, dan kode lama memakai transaksi manual.

**Autovacuum.** Tabel log bervolume tinggi (`logs.system_logs`, `logs.activity_logs`, riwayat trafik SNMP/OLT, `public.user_sessions`) butuh autovacuum yang lebih agresif:

```sql
ALTER TABLE logs.system_logs SET (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE public.user_sessions SET (autovacuum_vacuum_scale_factor = 0.05);
```

**Indeks.** Setiap tabel tenant punya indeks yang diawali `tenant_id` (migrasi 003–008), dan GIS memakai indeks GiST. Setelah impor besar, jalankan `ANALYZE;`.

**Pemantauan.** Aktifkan `pg_stat_statements`:

```sql
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
```

Tinjau query termahal secara berkala.

---

## 10. Backup & pemulihan

| Data | Cara |
|---|---|
| Database | `pg_dump -Fc` harian dan simpan di luar server. Untuk PITR, aktifkan WAL archiving (pgBackRest / WAL-G) |
| `SAAS_MASTER_KEY` | Password manager tim, terpisah dari backup DB |
| `TENANT_STORAGE_ROOT` | Rsync/rclone harian (KTP, foto, bukti transfer, PDF bertanda tangan) |
| `data/` | `.security-secrets.json`, keystore TTE, sesi WhatsApp |
| `settings.json` | Key platform (port, versi) |

Contoh backup:

```powershell
pg_dump -Fc -U postgres -d billing_saas -f billing_saas_YYYYMMDD.dump
```

Uji pemulihan ke database terpisah setiap bulan:

```powershell
pg_restore -U postgres -d billing_saas_restore billing_saas_YYYYMMDD.dump
```

Fitur backup bawaan di menu admin berjalan per tenant. Fitur itu bukan pengganti backup tingkat database.

---

## 11. Checklist keamanan produksi

- [ ] `APP_DATABASE_URL` memakai `mediatech_app`. Saat boot, log tidak menampilkan peringatan `[PG-POOL] … SUPERUSER/BYPASSRLS`.
- [ ] PostgreSQL tidak terbuka ke internet (bind `localhost` / jaringan privat, `pg_hba.conf` ketat).
- [ ] `PG_FALLBACK_TENANT_SLUG` kosong, `SAAS_DEV_TENANT_SELECTOR=false`, `SAAS_MAIL_DEV_LOG=false`, `SAAS_SAFE_BOOT` kosong.
- [ ] `SAAS_MASTER_KEY` terisi, terdokumentasi, dan tidak pernah diganti.
- [ ] Port aplikasi hanya bisa dijangkau dari Nginx (bind `127.0.0.1` / firewall).
- [ ] `TRUSTED_PROXY_IPS` hanya berisi alamat proxy Anda sendiri.
- [ ] Sertifikat TLS berlaku untuk `domain.com` dan `*.domain.com`; perpanjangan otomatis sudah diuji.
- [ ] Akun superadmin memakai password kuat; jumlah akunnya minimal.
- [ ] Pembaruan kode hanya oleh operator platform. Rute `/admin/update` dan `/admin/billing/system` sudah dikunci untuk workspace ISP.

---

## 12. Verifikasi setelah deploy

1. Suite test SaaS, dijalankan terhadap DB **non-produksi**:

   ```powershell
   npm run test:saas
   ```

   Suite ini mencakup:
   - audit SQL statis;
   - skema & RLS;
   - isolasi multi-tenant lewat HTTP;
   - onboarding komersial end-to-end;
   - impor SQLite;
   - settings, WhatsApp, worker, dan storage per tenant.

2. Validasi semua SQL statis terhadap PostgreSQL:

   ```powershell
   npm run db:validate-sql
   ```

3. Smoke test semua modul terhadap salinan data (§6):

   ```powershell
   npm run saas:smoke
   ```

4. Pemeriksaan manual:
   - registrasi ISP uji di `domain.com/register`;
   - login di subdomainnya;
   - Mini-CMS publik tampil;
   - invoice langganan terbit di **Admin → Langganan**.

## 13. Pemecahan masalah

| Gejala | Penyebab umum |
|---|---|
| `404 WORKSPACE_NOT_FOUND` | Header `Host` tidak diteruskan Nginx, slug salah, atau domain kustom belum terverifikasi |
| Semua daftar kosong, INSERT gagal `row-level security` | Query berjalan tanpa konteks tenant, misalnya skrip yang dijalankan tanpa `runWithTenant` |
| IP klien di log selalu IP proxy | `TRUSTED_PROXY_IPS` belum diisi untuk Nginx non-loopback |
| Secret gateway tidak bisa dibuka | `SAAS_MASTER_KEY` berbeda dari saat secret disimpan |
| `remaining connection slots are reserved` | `PG_POOL_MAX` × proses melebihi `max_connections` |
| Worker berjalan dua kali / WhatsApp bentrok | Lebih dari satu instance aplikasi (lihat §1) |
