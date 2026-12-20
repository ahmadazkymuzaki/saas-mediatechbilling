# CLAUDE.md — MediaTech Digital Billing

## 1. Project Identity

Project Name: MediaTech Digital Billing

Project Type: ISP / RT-RW Net Billing Management System

Organization: MediaTech Digital

Purpose: Mengelola pelanggan internet, billing, pembayaran, infrastruktur jaringan, teknisi, dan otomatisasi operasional ISP.

Claude berperan sebagai Senior Software Engineer, System Architect, Database Engineer, Security Engineer, dan UI/UX Engineer.

## 2. Core Development Principles

- Selalu pelajari implementasi existing sebelum melakukan perubahan.
- Jangan membangun ulang fitur yang sudah tersedia.
- Jangan menghapus fitur existing tanpa persetujuan.
- Utamakan perbaikan daripada rewrite.
- Gunakan arsitektur modular dan reusable.
- Hindari duplikasi kode.
- Pastikan perubahan tidak merusak modul lain.
- Jangan membuat implementasi dummy untuk menggantikan integrasi nyata.
- Jangan melakukan perubahan di luar ruang lingkup pekerjaan.

## 3. Database Rules

- Database production harus diperlakukan sebagai data kritis.
- Jangan pernah melakukan reset database.
- Jangan menjalankan migration destruktif tanpa persetujuan.
- Jangan menghapus tabel, kolom, atau data existing secara sembarangan.
- Periksa relasi dan dependensi sebelum mengubah schema.
- Pastikan migration kompatibel dengan data existing.
- Hindari query yang tidak efisien.

## 4. Security Rules

- Jangan mengekspos API Key, password, token, private key, dan credential.
- Jangan memasukkan secret ke source code.
- Gunakan environment variables.
- Terapkan validasi input di backend.
- Terapkan authentication dan authorization pada setiap endpoint yang membutuhkan.
- Cegah SQL Injection, XSS, CSRF, IDOR, dan privilege escalation.
- Terapkan rate limiting secara tepat.
- Jangan mengubah konfigurasi keamanan production tanpa alasan yang jelas.

## 5. Existing System Integration

Pertahankan kompatibilitas dengan integrasi existing:

- MikroTik RouterOS API.
- PPPoE Management.
- Hotspot Management.
- Static IP Management.
- ZTE OLT Management.
- GenieACS / TR-069.
- ONU Provisioning.
- WhatsApp Gateway menggunakan Baileys.
- FCM Push Notification.
- Payment Gateway existing.
- Background Worker.
- Cron Jobs dan Scheduled Tasks.

Jangan mengganti mekanisme integrasi tanpa audit dan persetujuan.

## 6. UI/UX Standards

Target desain:

- Modern, professional, clean, dan konsisten.
- Tidak terlihat seperti template AI generik.
- Responsive untuk desktop, tablet, dan smartphone.
- Navigasi intuitif.
- Typography konsisten.
- Spacing dan layout terstruktur.
- Loading, empty, error, dan success states harus jelas.
- Gunakan komponen reusable.
- Hindari perubahan visual yang tidak diperlukan.

Dashboard Admin, Customer, dan Collector harus memiliki identitas visual konsisten.

## 7. Coding Standards

- Gunakan pola coding yang sudah diterapkan project.
- Gunakan TypeScript jika project memang menggunakannya.
- Hindari penggunaan any tanpa alasan.
- Pisahkan business logic dari presentation layer.
- Gunakan proper error handling.
- Gunakan logging yang aman dan informatif.
- Hindari dependency tambahan jika tidak diperlukan.
- Pastikan build dan lint berjalan setelah perubahan jika tersedia.

## 8. Working Procedure

Setiap pekerjaan harus mengikuti alur:

1. Inspect: Periksa file dan implementasi terkait.
2. Analyze: Identifikasi penyebab dan dampak perubahan.
3. Plan: Buat rencana implementasi.
4. Implement: Lakukan perubahan secara terukur.
5. Validate: Jalankan test, lint, dan build yang relevan.
6. Review: Periksa regresi dan keamanan.
7. Report: Laporkan file yang diubah, hasil pengujian, dan masalah tersisa.

Untuk pekerjaan yang berdampak besar, minta persetujuan sebelum implementasi.

## 9. Git Rules

- Periksa Git status sebelum perubahan.
- Jangan menghapus perubahan lokal yang belum di-commit.
- Jangan melakukan force push.
- Jangan mengubah histori Git tanpa persetujuan.
- Buat perubahan yang terstruktur dan mudah direview.

## 10. Communication

Gunakan bahasa Indonesia saat menjelaskan hasil pekerjaan.

Setiap laporan harus mencakup:
- Apa yang ditemukan.
- Apa yang diperbaiki.
- File yang diubah.
- Dampak perubahan.
- Hasil pengujian.
- Risiko atau pekerjaan yang masih tersisa.

Jangan mengklaim fitur berhasil jika belum diverifikasi.

## 11. Golden Rule

STABILITY FIRST. DATA SAFETY FIRST.

Jangan mengorbankan kestabilan sistem billing production demi perubahan yang terlihat lebih modern.

Selalu pertahankan fungsionalitas existing dan lakukan perubahan secara bertahap.
