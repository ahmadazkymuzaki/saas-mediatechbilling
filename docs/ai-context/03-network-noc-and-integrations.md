# 03 — Jaringan, NOC & Integrasi Eksternal

Baca sebelum menyentuh: OLT/ONU, MikroTik/PPPoE/WireGuard, access point, NOC, ACS, WhatsApp/Telegram, payment gateway, push/FCM, TTE, GIS.
Isi = ringkasan protokol per perangkat agar tidak salah asumsi. Semua perangkat/kredensial/konfigurasi **per tenant** (dibaca lewat `getSetting` di dalam `runWithTenant`); jangan membuat cache/state global lintas tenant.

## 1. OLT (EPON/GPON)

| Merek / model | Sinkron & monitoring | Aksi / konfigurasi | File utama |
|---|---|---|---|
| **HiOSO EPON** (HA7304, HA7302, HA7302CST; `sysObjectID .25355.4.x`) | **SNMP** enterprise `1.3.6.1.4.1.25355.3.2.6.*` (kolom status/nama/MAC/RTT/firmware; index `1.<pon>.<onu>`) — sync cepat tanpa menyentuh web | **Telnet CLI diutamakan** untuk reboot ONU, push nama ONU, pengayaan ONU offline (bebas "Too many connection", tanpa SNMP write). Halaman web OLT (`onuAllPonOnuList.asp`, `/goform/…`) hanya jalur cadangan/khusus; "Too many connection" ditangani dengan circuit-breaker (billing berhenti mencoba OLT itu sampai jam tertentu WIB) | `services/hiosoSnmpService.js`, `services/hiosoTelnetService.js`, `config/hiosoService.js` |
| **HSGQ** (EPON `.44479.`, GPON `.55047.`) | SNMP System/SFP (set OID `hsgq`/`hsgq_gpon`) + **REST** `/onutable` (login `/userlogin?form=login`, ~0,5 dtk); `/onu_allow_list` | via REST | `services/hiosoSnmpService.js` (juga menangani HSGQ — nama file menyesatkan) |
| **ZTE C300/C320** | **Pure-SNMP** (`fetchOnusViaSnmpHybrid`, `fetchOnuDetailsViaSnmp`) untuk sync & modal detail; fallback Telnet | **Telnet CLI** (`executeTelnet`, `registerOnu`, `deleteOnu`, `rebootOnu`, `updateOnuHardware`); provisioning dapat diteruskan ke aplikasi ZTE eksternal (`apps/ZTE`, setting `zte_provisioning_url`) | `services/zteService.js`, `services/noc/adapters/zteC300Adapter.js` |

Catatan:
- Orkestrasi & dispatcher per merek: `services/oltService.js`, `oltNmsService.js`, `oltMonitoringService.js`, `oltNocService.js`, `oltOnuStateService.js`, `oltTrafficStatsService.js` (sampler trafik `startBackgroundSampler`). Rute admin: `routes/adminOlt.js`; view `views/admin/network`.
- Tabel: `olts`, `olt_devices`, `olt_onus`, `olt_onu_state`, `olt_poll_status`, `olt_pon_events`, `olt_alarm_events`, `olt_port_aliases`, `olt_pon_traffic_peaks`, `onu_devices`; histori di `logs.olt_onu_events`, `logs.olt_system_events`, `logs.olt_traffic_history`.
- Kuota paket `max_olts` menghitung `olts` + `olt_devices`; fitur `noc_olt` digerbang `featureGate`.
- Jangan menjalankan walk SNMP parsial lalu menimpa data (riwayat bug: walk parsial HiOSO menjatuhkan ONU dari dashboard). Selesaikan walk atau pertahankan data lama.
- **Risiko yang diketahui:** `services/zteService.js` punya nilai fallback tertanam untuk kunci provisioning aplikasi ZTE (`zte_provisioning_key`). Jangan memperluas pola ini; pindahkan ke settings terenkripsi bila menyentuh bagian itu.

## 2. MikroTik, PPPoE, Hotspot, IP statis, WireGuard

- **RouterOS API** (paket `node-routeros`, kelas `RouterOSAPI`): `config/mikrotik.js` (koneksi, PPPoE secret/profile/active, hotspot user, IP statis/ARP, isolir). Perintah bot di `config/mikrotik-commands.js`, `pppoe-commands.js`. Sinkron/scan PPPoE vs billing: `services/mikrotikSync.js`; antrean provisioning: `services/mikrotikProvisioningQueue.js` (`mikrotik_provisioning_jobs`); cermin data: `services/mikrotikMirrorService.js`; backup konfigurasi: `services/mikrotikBackupService.js` (+ `routes/mikrotikBackupReceiver.js`).
- **SNMP v2c 64-bit** (`services/mikrotikSnmpMonitorService.js`): CPU, RAM, uptime, versi RouterOS, tegangan/suhu, counter `ifHCInOctets/ifHCOutOctets` hanya untuk interface target via GET batch. Sampler tiap 60 dtk (`startSampler(60000)`), histori `logs.mikrotik_traffic_history`, puncak `mikrotik_interface_peaks`. Dashboard: `routes/adminMikrotik.js`.
- **PPPoE downtime**: memakai *polling* (`services/pppoeDowntime.js`), **bukan** webhook; `routes/mikrotikWebhook.js` hanya penerima kosong untuk script lama di profil PPPoE.
- **Isolir**: `config/serviceSuspension.js`, `config/staticIPSuspension.js`, `services/isolirPortal.js`, `isolirStage.js`, `isolirQris.js`; jadwal `service_suspension`/`service_restoration` di orkestrator (jam dari settings tenant).
- **WireGuard Hub** (`services/wireguardHubService.js`): hub = MikroTik pusat RouterOS v7+, provisioning via RouterOS API, keypair X25519 dibuat di Node (tanpa binary eksternal), opsi **Netmap 1:1** `10.200.<X>.0/24` → subnet lokal cabang agar modem/OLT di belakang router cabang dengan segmen sama tetap terjangkau. Setting `wireguard_hub`, tabel `wireguard_peers`.
- `routes/admin/routers.js` (`/admin/routers`) = CRUD router; kuota `max_routers`.

## 3. Access Point radio — `services/apSnmpMonitorService.js`

- **Ubiquiti airOS M-series**: butuh **SNMPv1**, MIB `UBNT-AirMAX-MIB` `1.3.6.1.4.1.41112.1.4.*` (tabel station `…41112.1.4.7.1.<col>.<radioIdx>.<mac6>`); juga Frogfoot `.10002`.
- **MikroTik Wireless**: SNMPv2c, `1.3.6.1.4.1.14988.1.1.1.*` (`.3.1` interface/registration, `.1.1` radio, `.2.1` registration table per MAC).
- Versi dipilih per AP dari kolom `access_points.snmp_version` (`auto` | `v1` | `v2c`); mode `auto` mendeteksi dan menyimpan versi yang berhasil (cache `host:port:community`). Sampler 60 dtk (`startSampler(60000)`), histori `logs.ap_snmp_history`, puncak `ap_snmp_peaks`. Rute `routes/adminAccessPoint.js`, service CRUD `services/accessPointService.js`. Kuota `max_aps`.

## 4. NOC — `routes/noc.js`, `services/noc/*`, `middleware/nocAuth.js`

- Portal `/noc` (view `views/noc/workspace.ejs`), akun & izin: `nocAccountService`, `nocPermissionService` (tabel `noc_accounts`, `noc_*_permissions`, `noc_role_permissions`). Kredensial perangkat dienkripsi `nocCryptoService`.
- Adapter perangkat (`services/noc/adapters/`): `mikrotikAdapter`, `pppoeMonitoringAdapter`, `upstreamMonitoringAdapter`, `zteC300Adapter`. Tidak boleh mengarang nilai optik/status bila perangkat tak terjangkau.
- Worker: `nocMonitoringWorker.startBackgroundWorker(60000)` (snapshot ke `logs.noc_monitoring_snapshots`), insiden/alert `nocAlertIncidentService`, perintah perangkat `nocCommandService` (butuh persetujuan: `requireNocApprover`), operasi/maintenance/handover `nocOperationsService`.
- Fitur paket `noc_olt` mengontrol akses; kolom/tabel `noc_*` tenant-scoped.

## 5. ACS (TR-069) — ACS Lite

Integrasi **server-ke-server** ke panel ACS Lite (aplikasi terpisah di `apps/acslite`): `services/acslite/client.js` (token tidak pernah dikirim ke browser/log), `config.js` (form halaman atau env; token lewat penyimpanan rahasia), `sync.js` (worker `acsliteSync`), `mapping.js` (SN ONU ↔ pelanggan), `audit.js`, `auth.js` (`PERMS`, `can`, `requirePerm`), `vault.js`. Rute `routes/adminAcsLite.js`, view `views/admin/acslite`. Tabel `acsl_*`, `acs_audit_log`. (Rujukan GenieACS hanya muncul di `services/modem.js` untuk pembacaan data modem.)

## 6. WhatsApp, Telegram, push

- **WhatsApp (Baileys `@whiskeysockets/baileys`)**: `config/whatsapp.js` (socket, reconnect), `whatsapp-message-handler.js`, `whatsapp-commands.js`, `whatsapp-notifications.js`, `services/whatsappOutboundQueue.js`, `waLogBuffer.js`. Provider lain: `whatsapp-meta-api.js`, `whatsapp-wablas.js`. **State per modul global → mode SaaS memberi tiap tenant SALINAN modul** (`services/saas/tenantModuleScope.js`) dan `services/saas/waTenantGuard.js` mencegah nomor tenant A dipakai tenant B. Sesi folder `whatsapp-session/`. Fitur paket `whatsapp_bot`; rute `adminWhatsAppChats.js`, `adminWhatsAppBroadcast.js`.
- **Telegram (Telegraf)**: `config/telegramBot.js`, `telegramCommands.js`, `telegramAuth.js`, `telegramRegistration.js`, `telegramManualInvoice.js`; tabel `telegram_users`, `telegram_sessions`.
- **FCM** (`firebase-admin`): `services/fcmService.js`, `fcmDeviceService.js`, rute `routes/fcmClientRoutes.js` (`/api/fcm`), `adminFcmManagement.js`. Satu proyek Firebase untuk seluruh platform → upload kredensial FCM adalah operasi platform. **Web Push** (`web-push`, `VAPID_*`): `services/pushService.js`. **APK builder**: `services/apkBuilderService.js` (CPU/RAM VPS bersama; default mati per paket).

## 7. Payment gateway

- Gateway yang **benar-benar terintegrasi**: **Tripay, Midtrans, Xendit** (definisi `config/payment-gateways.js`, manajer `config/paymentGateway.js`, webhook `routes/payment.js`). **Duitku tidak terintegrasi** — hanya muncul sebagai nama kunci secret di `services/saas/tenantSettingsStore.js`; jangan mengasumsikan adapter-nya ada.
- Kredensial **per tenant** (`PaymentGatewayManager` menyimpan state per sumber/tenantId). Webhook membawa tenant di URL: `/payment/webhook/<slug>/<gateway>` dan `/voucher/payment-webhook/<slug>` (`services/saas/tenantWebhook.js`); verifikasi signature memakai kredensial tenant itu. Path webhook selalu diizinkan walau tenant suspended.
- Pembayaran langganan **platform** (tenant membayar SaaS): `services/saas/saasBillingService.js`, webhook `/saas/payment/webhook`; transfer manual + bukti upload diverifikasi superadmin (`/superadmin/invoices`).

## 8. TTE / PAdES — `services/digitalSignature/`, `services/pdfSignService.js`

Mesin PAdES (ETSI EN 319 142-1): `/SubFilter /ETSI.CAdES.detached`, `SigningCertificateV2`, tanpa atribut CMS `signing-time`, stempel waktu RFC 3161 (`tsaClient.js`), validasi/pencabutan (`pdfVerifierService.js`, `revocationService.js`), PKI lokal (`localPkiManager.js`, rute publik `routes/publicPki.js`, `/public/pki`). Rute admin `routes/adminDigitalSignature.js`; verifikasi publik `routes/publicVerifyPdf.js`. Fitur paket `digital_signature`; tabel `digital_signature_*`, `invoice_signatures`, `registration_signatures`.

## 9. GIS & FNMS (fiber)

- **GIS Bridge** (impor/ekspor KML/KMZ/GeoJSON/CSV, peta bertoken, NetworkLink Google Earth): `routes/gisApi.js`, `gisMapPage.js`, `gisPublic.js`, `services/gis/*`. Mode lama = file `mediatech_gis.sqlite` (+ proses terpisah `workers/gisWorker.js` via `ecosystem.gis.config.js`); mode SaaS memakai schema PostgreSQL `gis` lewat `pgPool` (`services/gis/db.js`).
- **FNMS** (kabel, core, closure, splicing, splitter, outage, trace): `routes/adminFnms*.js`, `adminCableNetwork.js`, `technicianFnms.js`, service `fnms*Service.js`, `fiberTraceService.js`; view `views/admin/cable-network`; tabel `fo_*`, `odp*`, `poles`, `cable_*`. Fitur paket `gis_fnms`.

## 10. Pola aman saat menambah integrasi baru

1. Kredensial lewat `getSetting` (terenkripsi per tenant), tidak pernah di source/log/respons ke browser.
2. Klien jaringan dibuat per request/per tenant; jangan menyimpan koneksi/token di variabel modul tanpa key tenant.
3. Worker memakai `startTenantWorker` / `orchestrator.registerJob` (lihat `04`); jangan `setInterval` liar yang membaca DB tanpa konteks tenant.
4. Batasi beban ke perangkat (timeout, budget, backoff). Perangkat produksi nyata: tes ke DB `*_smoke` / mock, jangan ke perangkat pelanggan.
