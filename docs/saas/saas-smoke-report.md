# Smoke Test Modul — Mode SaaS (PostgreSQL)

Dibuat oleh `node scripts/saas/smoke-modules.js` · 2026-12-20T09:33:19.628Z · DB `billing_saas_smoke` · tenant `mediatech` (480 pelanggan, 3658 invoice, 5 OLT)

Boot penuh `app.js` dengan `SAAS_SAFE_BOOT=1` (tanpa worker/WA/Telegram/FCM/email) dan penjaga jaringan (koneksi keluar non-loopback diblokir). Akun uji sementara dibuat di DB smoke lalu dihapus.

**Hasil: LULUS** — 185/185 pemeriksaan OK · error PostgreSQL berat: 0 · lainnya: 0 · file sensitif berubah: 0

## Halaman

| Portal | Halaman | URL | Status | Catatan |
|---|---|---|---|---|
| admin | Login admin | `POST login` | ✅ 200 |  |
| technician | Login technician | `POST login` | ✅ 302 |  |
| collector | Login collector | `POST login` | ✅ 200 |  |
| cashier | Login cashier | `POST login` | ✅ 200 |  |
| agent | Login agent | `POST login` | ✅ 302 |  |
| admin | Dashboard Admin | `/admin/dashboard` | ✅ 200 |  |
| admin | menu | `/admin/billing/customers` | ✅ 200 |  |
| admin | menu | `/admin/voucher/customers` | ✅ 200 |  |
| admin | menu | `/admin/billing/customers/register` | ✅ 200 |  |
| admin | menu | `/admin/billing/customers/registration-history` | ✅ 200 |  |
| admin | menu | `/admin/billing/customers/approval` | ✅ 200 |  |
| admin | menu | `/admin/billing/service-suspension` | ✅ 200 |  |
| admin | menu | `/admin/finance/compensations` | ✅ 200 |  |
| admin | menu | `/admin/layanan/packages` | ✅ 200 |  |
| admin | menu | `/admin/layanan/coverage` | ✅ 200 |  |
| admin | menu | `/admin/mutasi` | ✅ 200 |  |
| admin | menu | `/admin/billing/dashboard` | ✅ 200 |  |
| admin | menu | `/admin/billing/invoices` | ✅ 200 |  |
| admin | menu | `/admin/billing/auto-invoice` | ✅ 200 |  |
| admin | menu | `/admin/billing/invoices/manual-create` | ✅ 200 |  |
| admin | menu | `/admin/billing/invoice-list` | ✅ 200 |  |
| admin | menu | `/admin/billing/invoices-by-type` | ✅ 200 |  |
| admin | menu | `/admin/billing/confirmations` | ✅ 200 |  |
| admin | menu | `/admin/billing/gateway-payments` | ✅ 200 |  |
| admin | menu | `/admin/billing/payment-settings` | ✅ 200 |  |
| admin | menu | `/admin/billing/settings` | ✅ 200 |  |
| admin | menu | `/admin/isolir-portal` | ✅ 200 |  |
| admin | menu | `/admin/finance/` | ✅ 200 |  |
| admin | menu | `/admin/finance/cashflow` | ✅ 200 |  |
| admin | menu | `/admin/finance/gold` | ✅ 200 |  |
| admin | menu | `/admin/finance/collector-verifications` | ✅ 200 |  |
| admin | menu | `/admin/finance/invoices` | ✅ 200 |  |
| admin | menu | `/admin/finance/collector-reports` | ✅ 200 |  |
| admin | menu | `/admin/finance/expenses` | ✅ 200 |  |
| admin | menu | `/admin/finance/other-incomes` | ✅ 200 |  |
| admin | menu | `/admin/finance/transactions` | ✅ 200 |  |
| admin | menu | `/admin/finance/payment-habits` | ✅ 200 |  |
| admin | menu | `/admin/finance/cash-book` | ✅ 200 |  |
| admin | menu | `/admin/voucher` | ✅ 200 |  |
| admin | menu | `/admin/voucher/packages` | ✅ 200 |  |
| admin | menu | `/admin/voucher/transactions` | ✅ 200 |  |
| admin | menu | `/admin/voucher/issued` | ✅ 200 |  |
| admin | menu | `/admin/voucher/issued?status=active` | ✅ 200 |  |
| admin | menu | `/admin/voucher/issued?status=expired` | ✅ 200 |  |
| admin | menu | `/admin/voucher/report` | ✅ 200 |  |
| admin | menu | `/admin/mikrotik/hotspot-profiles` | ✅ 200 |  |
| admin | menu | `/admin/hotspot` | ✅ 200 |  |
| admin | menu | `/admin/mikrotik/dashboard` | ✅ 200 |  |
| admin | menu | `/admin/routers` | ✅ 200 |  |
| admin | menu | `/admin/mikrotik` | ✅ 200 |  |
| admin | menu | `/admin/network/traffic` | ✅ 200 |  |
| admin | menu | `/admin/mikrotik/profiles` | ✅ 200 |  |
| admin | menu | `/admin/network/pppoe-downtime` | ✅ 200 |  |
| admin | menu | `/admin/mikrotik/backup` | ✅ 200 |  |
| admin | menu | `/admin/billing/mapping-new` | ✅ 200 |  |
| admin | menu | `/admin/cable-network/analytics` | ✅ 200 |  |
| admin | menu | `/admin/cable-network/odp-connections` | ✅ 200 |  |
| admin | menu | `/admin/cable-network/fo-cables` | ✅ 200 |  |
| admin | menu | `/admin/cable-network/fo-splicing` | ✅ 200 |  |
| admin | menu | `/admin/cable-network/odp` | ✅ 200 |  |
| admin | menu | `/admin/cable-network/fo-splitters` | ✅ 200 |  |
| admin | menu | `/admin/cable-network/cables` | ✅ 200 |  |
| admin | menu | `/admin/cable-network/customer-locations` | ✅ 200 |  |
| admin | menu | `/admin/billing/poles` | ✅ 200 |  |
| admin | menu | `/admin/network/ap` | ✅ 200 |  |
| admin | menu | `/admin/cable-network/fo-trace` | ✅ 200 |  |
| admin | menu | `/admin/cable-network/fo-outages` | ✅ 200 |  |
| admin | menu | `/admin/gis` | ✅ 200 |  |
| admin | menu | `/admin/network/olt/dashboard` | ✅ 200 |  |
| admin | menu | `/admin/network/olt` | ✅ 200 |  |
| admin | menu | `/admin/network/olt/all-onus` | ✅ 200 |  |
| admin | menu | `/admin/network/unconfigured` | ✅ 200 |  |
| admin | menu | `/admin/acslite` | ✅ 200 |  |
| admin | menu | `/admin/acslite/audit` | ✅ 200 |  |
| admin | menu | `/admin/modem-proxy` | ✅ 200 |  |
| admin | menu | `/admin/technicians` | ✅ 200 |  |
| admin | menu | `/admin/installations` | ✅ 200 |  |
| admin | menu | `/admin/technicians/activities` | ✅ 200 |  |
| admin | menu | `/admin/collectors` | ✅ 200 |  |
| admin | menu | `/admin/collectors/reminders` | ✅ 200 |  |
| admin | menu | `/admin/billing/collector-reports` | ✅ 200 |  |
| admin | menu | `/admin/billing/collector-remittance` | ✅ 200 |  |
| admin | menu | `/admin/cashiers` | ✅ 200 |  |
| admin | menu | `/admin/trouble` | ✅ 200 |  |
| admin | menu | `/admin/inventory` | ✅ 200 |  |
| admin | menu | `/admin/billing/whatsapp-settings` | ✅ 200 |  |
| admin | menu | `/admin/whatsapp/billing-broadcast` | ✅ 200 |  |
| admin | menu | `/admin/network/whatsapp-settings` | ✅ 200 |  |
| admin | menu | `/admin/network/whatsapp-chats` | ✅ 200 |  |
| admin | menu | `/admin/bot-replies` | ✅ 200 |  |
| admin | menu | `/admin/settings/whatsapp-help` | ✅ 200 |  |
| admin | menu | `/admin/push` | ✅ 200 |  |
| admin | menu | `/admin/push/templates` | ✅ 200 |  |
| admin | menu | `/admin/broadcast` | ✅ 200 |  |
| admin | menu | `/admin/hris/attendances` | ✅ 200 |  |
| admin | menu | `/admin/hris/schedules` | ✅ 200 |  |
| admin | menu | `/admin/hris/payrolls` | ✅ 200 |  |
| admin | menu | `/admin/hris/settings` | ✅ 200 |  |
| admin | menu | `/admin/cms` | ✅ 200 |  |
| admin | menu | `/admin/cms/products` | ✅ 200 |  |
| admin | menu | `/admin/file-manager` | ✅ 200 |  |
| admin | menu | `/admin/subscription` | ✅ 200 |  |
| admin | menu | `/admin/platform-support` | ✅ 200 |  |
| admin | menu | `/admin/users` | ✅ 200 |  |
| admin | menu | `/admin/agents` | ✅ 200 |  |
| admin | menu | `/admin/agent-registrations` | ✅ 200 |  |
| admin | menu | `/admin/voucher-pricing` | ✅ 200 |  |
| admin | menu | `/admin/monitoring-center` | ✅ 200 |  |
| admin | menu | `/admin/monitoring-center/activities` | ✅ 200 |  |
| admin | menu | `/admin/monitoring-center/system-logs` | ✅ 200 |  |
| admin | menu | `/admin/monitoring-center/security-events` | ✅ 200 |  |
| admin | menu | `/admin/monitoring` | ✅ 200 |  |
| admin | menu | `/admin/auth-history` | ✅ 200 |  |
| admin | menu | `/admin/noc-accounts` | ✅ 200 |  |
| admin | menu | `/admin/security/admins` | ✅ 200 |  |
| admin | menu | `/admin/oauth-management` | ✅ 200 |  |
| admin | menu | `/admin/settings` | ✅ 200 |  |
| admin | menu | `/admin/email` | ✅ 200 |  |
| admin | menu | `/admin/security` | ✅ 200 |  |
| admin | menu | `/admin/digital-signature` | ✅ 200 |  |
| admin | menu | `/admin/digital-signature/verify` | ✅ 200 |  |
| admin | menu | `/admin/settings/digital-signature` | ✅ 200 |  |
| admin | menu | `/admin/monitoring-center/fcm` | ✅ 200 |  |
| admin | menu | `/admin/apk-builder` | ✅ 200 |  |
| admin | menu | `/admin/notifications` | ✅ 200 |  |
| admin | menu | `/admin/setup-2fa` | ✅ 200 |  |
| admin | Pelanggan | `/admin/billing/customers` | ✅ 200 |  |
| admin | Invoice | `/admin/billing/invoices` | ✅ 200 |  |
| admin | Kasir (admin) | `/admin/cashiers` | ✅ 200 |  |
| admin | Kolektor (admin) | `/admin/collectors` | ✅ 200 |  |
| admin | Teknisi (admin) | `/admin/technicians` | ✅ 200 |  |
| admin | Agen (admin) | `/admin/agents` | ✅ 200 |  |
| admin | Dashboard Server MikroTik | `/admin/mikrotik` | ✅ 200 |  |
| admin | Router MikroTik | `/admin/routers` | ✅ 200 |  |
| admin | Dashboard OLT | `/admin/network/olt` | ✅ 200 |  |
| admin | All ONUs | `/admin/network/olt/all-onus` | ✅ 200 |  |
| admin | Access Point SNMP | `/admin/network/ap` | ✅ 200 |  |
| admin | GIS | `/admin/gis` | ✅ 200 |  |
| admin | FNMS / Jaringan Kabel | `/admin/cable-network` | ✅ 200 |  |
| admin | Pengaturan | `/admin/settings` | ✅ 200 |  |
| admin | TTE / Tanda Tangan Digital | `/admin/digital-signature` | ✅ 200 |  |
| admin | Langganan SaaS | `/admin/subscription` | ✅ 200 |  |
| noc | Dashboard OLT NOC | `/noc/dashboard` | ✅ 200 |  |
| technician | Dashboard Teknisi | `/technician/dashboard` | ✅ 200 |  |
| technician | menu | `/technician/notifications` | ✅ 200 |  |
| technician | menu | `/technician/settings` | ✅ 200 |  |
| technician | menu | `/technician/installations` | ✅ 200 |  |
| technician | menu | `/technician/troubletickets` | ✅ 200 |  |
| technician | menu | `/technician/mobile/customers` | ✅ 200 |  |
| technician | menu | `/technician/registration` | ✅ 200 |  |
| technician | menu | `/technician/registrations` | ✅ 200 |  |
| technician | menu | `/technician/monitoring` | ✅ 200 |  |
| technician | menu | `/technician/olt/all-onus` | ✅ 200 |  |
| technician | menu | `/technician/monitoring/pppoe` | ✅ 200 |  |
| technician | menu | `/technician/network/unconfigured` | ✅ 200 |  |
| technician | menu | `/technician/modem-viewer` | ✅ 200 |  |
| technician | menu | `/technician/mobile/mapping` | ✅ 200 |  |
| technician | menu | `/technician/odp` | ✅ 200 |  |
| technician | menu | `/technician/installations?status=scheduled` | ✅ 200 |  |
| technician | menu | `/technician/installations?status=in_progress` | ✅ 200 |  |
| technician | menu | `/technician/installations?status=completed` | ✅ 200 |  |
| collector | Dashboard Kolektor | `/collector/dashboard` | ✅ 200 |  |
| collector | menu | `/collector/notifications` | ✅ 200 |  |
| collector | menu | `/collector/profile` | ✅ 200 |  |
| collector | menu | `/collector/payment` | ✅ 200 |  |
| collector | menu | `/collector/remittance` | ✅ 200 |  |
| collector | menu | `/collector/customers` | ✅ 200 |  |
| collector | menu | `/collector/payments` | ✅ 200 |  |
| cashier | Dashboard Kasir | `/cashier/dashboard` | ✅ 200 |  |
| cashier | menu | `/cashier/payment` | ✅ 200 |  |
| cashier | menu | `/cashier/history` | ✅ 200 |  |
| cashier | menu | `/cashier/voucher` | ✅ 200 |  |
| cashier | menu | `/cashier/profile` | ✅ 200 |  |
| agent | Dashboard Agen | `/agent/dashboard` | ✅ 200 |  |
| agent | menu | `/agent/vouchers` | ✅ 200 |  |
| agent | menu | `/agent/voucher-history` | ✅ 200 |  |
| agent | menu | `/agent/payments` | ✅ 200 |  |
| agent | menu | `/agent/payment-history` | ✅ 200 |  |
| agent | menu | `/agent/balance` | ✅ 200 |  |
| agent | menu | `/agent/transactions` | ✅ 200 |  |
| agent | menu | `/agent/notifications` | ✅ 200 |  |
| agent | menu | `/agent/profile` | ✅ 200 |  |
| agent | menu | `/agent/change-password` | ✅ 200 |  |
| public | Halaman publik ISP | `/` | ✅ 200 |  |
| public | Login pelanggan (OTP) | `/customer/login` | ✅ 200 |  |

## Error PostgreSQL di log

Tidak ada.

## Koneksi keluar yang diblokir penjaga jaringan

Percobaan modul menghubungi perangkat/layanan (alamat sudah tersanitasi, tidak ada paket keluar):
- `tcp 192.0.2.1:8877` ×2
- `tcp 192.168.80.1:8877` ×3
- `tcp 192.0.2.2:8876` ×2
- `tcp tripay.co.id:443` ×1

## File yang tidak boleh berubah

- `settings.json`: tidak berubah
- `data/billing.db`: tidak berubah
- `data/logs.db`: tidak berubah
- `data/mediatech_gis.sqlite`: tidak berubah
- `.env`: tidak berubah
