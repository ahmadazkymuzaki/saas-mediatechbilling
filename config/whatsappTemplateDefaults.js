'use strict';

/**
 * Template notifikasi WhatsApp bawaan (tanpa efek samping: aman di-require dari mana saja, termasuk di dalam
 * transaksi provisioning tenant SaaS; satu-satunya bacaan adalah company_header bila opts.companyHeader kosong). Dipakai WhatsAppNotificationManager sebagai default sebelum override DB/JSON.
 */
/**
 * @param {object} [opts]
 * @param {string} [opts.companyHeader] nama perusahaan untuk 4 template ber-header; default company_header dari
 *        settings konteks aktif (perilaku lama: dibaca saat template dibuat).
 */
function defaultTemplates(opts = {}) {
    const companyHeader = opts.companyHeader !== undefined
        ? opts.companyHeader
        : require('./message-templates').getCompanyHeader();
    return {
        invoice_created: {
            title: 'Tagihan Baru',
            template: `📋 *TAGIHAN BARU*

Halo {customer_name},

Tagihan bulanan Anda telah dibuat:

📄 *No. Invoice:* {invoice_number}
💰 *Jumlah:* Rp {amount}
📅 *Jatuh Tempo:* {due_date}
📦 *Paket:* {package_name} ({package_speed})
📝 *Catatan:* {notes}

🚀 *Bayar Instan (QRIS/ShopeePay):*
{payment_link}

Silakan lakukan pembayaran sebelum tanggal jatuh tempo untuk menghindari denda keterlambatan.

Terima kasih atas kepercayaan Anda.`,
            enabled: true
        },
        due_date_reminder: {
            title: 'Peringatan Jatuh Tempo',
            template: `⚠️ *PERINGATAN JATUH TEMPO*

Halo {customer_name},

Tagihan Anda akan jatuh tempo dalam {days_remaining} hari:

📄 *No. Invoice:* {invoice_number}
💰 *Jumlah:* Rp {amount}
📅 *Jatuh Tempo:* {due_date}
📦 *Paket:* {package_name} ({package_speed})

🚀 *Bayar Instan (QRIS/ShopeePay):*
{payment_link}

Silakan lakukan pembayaran segera untuk menghindari denda keterlambatan.

Terima kasih.`,
            enabled: true
        },
        payment_received: {
            title: 'Pembayaran Diterima',
            template: `✅ *PEMBAYARAN DITERIMA*

Halo {customer_name},

Terima kasih! Pembayaran Anda telah kami terima:

📄 *No. Invoice:* {invoice_number}
💰 *Jumlah:* Rp {amount}
💳 *Metode Pembayaran:* {payment_method}
📅 *Tanggal Pembayaran:* {payment_date}
🔢 *No. Referensi:* {reference_number}

Layanan internet Anda akan tetap aktif. Terima kasih atas kepercayaan Anda.`,
            enabled: true
        },
        service_disruption: {
            title: 'Gangguan Layanan',
            template: `🚨 *GANGGUAN LAYANAN*

Halo Pelanggan Setia,

Kami informasikan bahwa sedang terjadi gangguan pada jaringan internet:

📡 *Jenis Gangguan:* {disruption_type}
📍 *Area Terdampak:* {affected_area}
⏰ *Perkiraan Selesai:* {estimated_resolution}
📞 *Hotline:* {support_phone}

Kami sedang bekerja untuk mengatasi masalah ini secepat mungkin. Mohon maaf atas ketidaknyamanannya.

Terima kasih atas pengertian Anda.`,
            enabled: true
        },
        service_announcement: {
            title: 'Pengumuman Layanan',
            template: `📢 *PENGUMUMAN LAYANAN*

Halo Pelanggan Setia,

{announcement_content}

Terima kasih atas perhatian Anda.`,
            enabled: true
        },

        service_suspension: {
            title: 'Service Suspension',
            template: `⚠️ *LAYANAN INTERNET DINONAKTIFKAN*

Halo {customer_name},

Layanan internet Anda telah dinonaktifkan karena:
📋 *Alasan:* {reason}

🚀 *Bayar Instan (Buka Blokir):*
{payment_link}

💡 *Cara Mengaktifkan Kembali:*
1. Lakukan pembayaran tagihan yang tertunggak
2. Layanan akan aktif otomatis setelah pembayaran dikonfirmasi

📞 *Butuh Bantuan?*
Hubungi kami di: {contact_whatsapp}

*${companyHeader}*
Terima kasih atas perhatian Anda.`,
            enabled: true
        },

        service_restoration: {
            title: 'Service Restoration',
            template: `✅ *LAYANAN INTERNET DIAKTIFKAN*

Halo {customer_name},

Selamat! Layanan internet Anda telah diaktifkan kembali.

📋 *Informasi:*
• Status: AKTIF ✅
• Paket: {package_name}
• Kecepatan: {package_speed}

Terima kasih telah melakukan pembayaran tepat waktu.

*${companyHeader}*
Info: {contact_whatsapp}`,
            enabled: true
        },
        welcome_message: {
            title: 'Welcome Message',
            template: `👋 *SELAMAT DATANG*

Halo {customer_name},

Selamat datang di layanan internet kami!

📦 *Paket:* {package_name} ({package_speed})
📞 *Support:* {support_phone}

📱 *Untuk menggunakan layanan WhatsApp:*
Ketik: REG {customer_name}

Terima kasih telah memilih layanan kami.`,
            enabled: true
        },
        installation_job_assigned: {
            title: 'Tugas Instalasi Baru',
            template: `🔧 *TUGAS INSTALASI BARU*

Halo {technician_name},

Anda telah ditugaskan untuk instalasi baru:

📋 *Detail Job:*
• No. Job: {job_number}
• Pelanggan: {customer_name}
• Telepon: {customer_phone}
• Alamat: {customer_address}

📦 *Paket Internet:*
• Nama: {package_name}
• Harga: Rp {package_price}

📅 *Jadwal Instalasi:*
• Tanggal: {installation_date}
• Waktu: {installation_time}

📝 *Catatan:* {notes}
🛠️ *Peralatan:* {equipment_needed}

📍 *Lokasi:* {customer_address}

*Status:* Ditugaskan
*Prioritas:* {priority}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📱 *MENU KONFIRMASI:*

1️⃣ *KONFIRMASI PENERIMAAN*
Balas dengan: *TERIMA* atau *OK*

2️⃣ *MULAI INSTALASI*
Balas dengan: *MULAI* atau *START*

3️⃣ *SELESAI INSTALASI*
Balas dengan: *SELESAI* atau *DONE*

4️⃣ *BUTUH BANTUAN*
Balas dengan: *BANTU* atau *HELP*

5️⃣ *LAPOR MASALAH*
Balas dengan: *MASALAH* atau *ISSUE*

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

💡 *HELPER RESPONS CEPAT:*
• *TERIMA* - Konfirmasi menerima tugas
• *MULAI* - Mulai proses instalasi
• *SELESAI* - Tandai instalasi selesai
• *BANTU* - Minta bantuan teknis
• *MASALAH* - Laporkan kendala

📞 *Support:* {contact_whatsapp}

Silakan konfirmasi penerimaan tugas ini dengan balasan *TERIMA*.

*${companyHeader}*`,
            enabled: true
        },
        installation_status_update: {
            title: 'Update Status Instalasi',
            template: `🔄 *UPDATE STATUS INSTALASI*

Halo {technician_name},

Status instalasi telah diperbarui:

📋 *Detail Job:*
• No. Job: {job_number}
• Pelanggan: {customer_name}
• Status Baru: {new_status}
• Waktu Update: {update_time}

📝 *Catatan:* {notes}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📱 *MENU KONFIRMASI:*

1️⃣ *KONFIRMASI UPDATE*`,
            enabled: true
        },
        collector_payment_received: {
            title: 'Setoran Kolektor (Admin)',
            template: `🔔 *SETORAN KOLEKTOR BARU*\n\nKolektor: *{collector_name}*\nPelanggan: *{customer_name}*\nJumlah: *Rp {amount}*\nMetode: *{payment_method}*\n\nSilakan cek dashboard admin untuk verifikasi.`,
            enabled: true
        },
        installation_completed: {
            title: 'Instalasi Selesai',
            template: `✅ *INSTALASI SELESAI*

Halo {technician_name},

Selamat! Instalasi telah berhasil diselesaikan:

📋 *Detail Job:*
• No. Job: {job_number}
• Pelanggan: {customer_name}
• Status: SELESAI ✅
• Waktu Selesai: {completion_time}

📝 *Catatan Penyelesaian:* {completion_notes}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📱 *MENU KONFIRMASI:*

1️⃣ *KONFIRMASI SELESAI*
Balas dengan: *KONFIRM* atau *OK*

2️⃣ *LAPOR TAMBAHAN*
Balas dengan: *LAPOR* atau *REPORT*

3️⃣ *BUTUH BANTUAN*
Balas dengan: *BANTU* atau *HELP*

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

💡💡 *HELPER RESPONS CEPAT:*
• *KONFIRM* - Konfirmasi penyelesaian
• *LAPOR* - Laporkan detail tambahan
• *BANTU* - Minta bantuan teknis

*${companyHeader}*`,
            enabled: true
        }, // <--- PASTIKAN ADA KOMA DI SINI

        // ==========================================
        // TARUH KODENYA DI SINI
        // ==========================================
        collector_payment_notification: {
            title: 'Notifikasi Setoran Kolektor',
            template: `🔔 *SETORAN KOLEKTOR BARU*

Halo Admin,

Telah diterima input pembayaran baru dari lapangan:

👷‍♂️ *Kolektor:* {collector_name}
👥 *Pelanggan:* {customer_name}
📄 *No. Invoice:* {invoice_number}
💰 *Nominal:* Rp {amount}
💳 *Metode:* {payment_method}
📅 *Waktu:* {payment_time}
📝 *Catatan:* {notes}

Silakan cek dashboard untuk detail lebih lanjut.`,
            enabled: true
        },

        admin_service_suspension: {
            title: 'Admin: Service Suspension',
            template: `🔔 *NOTIFIKASI ADMIN: ISOLIR*

Telah dilakukan isolir layanan:

👤 *Pelanggan:* {customer_name}
🆔 *Username:* {username}
📞 *Phone:* {customer_phone}
📋 *Alasan:* {reason}
⏰ *Waktu:* {time}

Sistem Billing MediaTech`,
            enabled: true
        },

        admin_service_restoration: {
            title: 'Admin: Service Restoration',
            template: `✅ *NOTIFIKASI ADMIN: RESTORE*

Layanan pelanggan telah diaktifkan kembali:

👤 *Pelanggan:* {customer_name}
🆔 *Username:* {username}
📋 *Alasan:* {reason}
⏰ *Waktu:* {time}

Sistem Billing MediaTech`,
            enabled: true
        },
        technician_customer_registration: {
            title: 'Registrasi Pelanggan Baru (Teknisi)',
            template: `🔔 *NOTIFIKASI REGISTRASI PSB* 🔔

Halo Admin, ada pendaftaran pelanggan baru dari teknisi di lapangan:

━━━━━━━━━━━━━━━━━━━━━
👷‍♂️ *TEKNISI:* {technician_name}
👤 *PELANGGAN:* {customer_name}
📞 *NO. WHATSAPP:* {customer_phone}
📍 *ALAMAT:* {customer_address}
📦 *PAKET:* {package_name}
🔌 *ODP:* {odp_name}
━━━━━━━━━━━━━━━━━━━━━

Silakan cek dashboard admin untuk melakukan verifikasi dan aktivasi layanan.

*MediaTech Digital*`,
            enabled: true
        },
        collector_payment_approved: {
            title: 'Setoran Kolektor Disetujui (Notif Pelanggan)',
            template: `*PEMBAYARAN DISETUJUI*

Halo {customer_name},

Tagihan #{invoice_number} senilai Rp {amount} telah diverifikasi dan disetujui.
{compensation_info}

Terima kasih atas pembayaran Anda.`,
            enabled: true
        }
    };
}

module.exports = { defaultTemplates };
