# Uji Lokal Mode SaaS (PostgreSQL penuh)

`npm run saas:local` menjalankan `app.js` asli dengan PostgreSQL, tanpa SQLite. Semua nilai yang berbeda dari `.env` hanya berlaku untuk proses ini; `.env` tidak diubah.

| Yang dipakai | Nilai |
|---|---|
| Database | `billing_saas_smoke`: salinan data ISP mediatech, alamat perangkat diganti alamat palsu yang tak bisa dirutekan |
| Host | `SAAS_BASE_DOMAIN=localhost`, port 3003 |
| Integrasi | Worker latar, WhatsApp, Telegram, FCM, email **mati**. Koneksi ke MikroTik/OLT/GenieACS/payment gateway **diblokir** |

DB dev `billing_saas` tidak dipakai untuk uji interaktif karena berisi IP perangkat produksi asli.

## 1. Sekali saja: buat DB smoke

Jalankan lagi kapan pun ingin data segar dari `data/*.db`:

```powershell
npm run saas:smoke-db
```

## 2. Nyalakan server

```powershell
npm run saas:local
```

Tunggu baris `Server berhasil berjalan pada port 3003`. Untuk berhenti, tekan Ctrl+C.

## 3. Login platform SaaS (superadmin)

Buat akun superadmin di DB smoke. Password diminta tanpa tampil di layar:

```powershell
node scripts/saas/local-pg.js superadmin --email ops@contoh.id --name "Tim Ops"
```

Lalu buka http://localhost:3003/superadmin.

## 4. Login ISP

| Cara | Langkah |
|---|---|
| ISP hasil impor (mediatech) | Buka http://mediatech.localhost:3003/admin/login, login dengan username & password admin yang sama seperti di aplikasi lama |
| Lupa password admin mediatech | `node scripts/saas/local-pg.js isp-password --tenant mediatech --username <username>` (hanya mengubah DB smoke) |
| Daftar ISP baru (alur komersial) | http://localhost:3003/register → otomatis masuk ke `http://<slug>.localhost:3003/admin/dashboard` |
| Login terpadu | http://localhost:3003/login dengan email/username admin ISP → diarahkan ke workspace-nya |

Chrome, Edge, dan Firefox me-resolve `*.localhost` ke 127.0.0.1, jadi file `hosts` tidak perlu diubah.

Portal lain di workspace yang sama:
- `/technician/login`
- `/collector/login`
- `/cashier/login`
- `/agent/login`
- `/customer/login`
- `/noc`

## Yang tidak bisa diuji dengan cara ini

- **Integrasi perangkat dan pesan.** Status MikroTik/OLT/ONU live, kirim WhatsApp/Telegram, push FCM, email, dan pembayaran gateway sungguhan semuanya diblokir dengan sengaja. Halamannya tetap terbuka, tetapi data live akan kosong atau error koneksi.
- **Job terjadwal.** Generate invoice otomatis, isolir, dan pengingat tidak berjalan karena worker mati. Jalankan manual dari menu admin bila perlu.

## Catatan `.env`

`SAAS_BASE_DOMAIN` di `.env` saat ini berisi `localhost:8855`. Untuk mode SaaS nilainya harus **hostname tanpa port**, misalnya `localhost` atau `domain.com`. Resolver membandingkan hostname tanpa port, jadi subdomain ISP tidak akan pernah cocok bila port ikut ditulis.

Launcher di atas sudah memakai `localhost`. Perbaiki nilai di `.env` sebelum menjalankan mode SaaS tanpa launcher.
