'use strict';

/**
 * Registry relasi untuk impor SQLite → workspace PostgreSQL (wizard "Migrasi dari SQLite").
 *
 * Skema PostgreSQL hanya mendeklarasikan sebagian relasi sebagai FOREIGN KEY (dibaca otomatis dari pg_constraint).
 * Kolom `*_id` lain yang menyimpan id baris tabel lain didaftarkan di sini secara EKSPLISIT, karena id lama dari
 * billing.db pasti bentrok dengan id tenant lain dan harus dipetakan ke id baru. Kebijakan per kolom:
 *
 *   'tabel'                     → referensi ke public.<tabel>.id (dipetakan ulang)
 *   { poly: 'kolom_tipe', map } → referensi polimorfik: tabel ditentukan nilai kolom_tipe (case-insensitive)
 *   { poly: 'kolom_tipe', tableName: true } → nilai kolom_tipe adalah nama tabel itu sendiri
 *   { resolve: (baris) => 'tabel' }   → tabel ditentukan isi baris (kasus khusus kode lama)
 *   KEEP                        → bukan id baris (nomor port, id eksternal, kode) — disalin apa adanya
 *   CLEAR                       → menunjuk baris lain tapi tabelnya tidak bisa dipastikan (log/audit) → NULL
 *
 * Kolom `*_id` bertipe angka/teks yang TIDAK terdaftar di sini dan tidak punya FK dianggap "belum terklasifikasi":
 * analisis menandainya dan eksekusi dikunci bila kolom itu berisi data (lebih baik berhenti daripada menebak).
 */

const KEEP = 'keep';
const CLEAR = 'clear';

// Tabel FNMS: tipe node → tabel (sama dengan services/fnmsCableService.js resolveNodeCoord)
const NODE_MAP = {
    METRO: 'metro_sources',
    ROUTER: 'routers',
    OLT: 'olts',
    ODC: 'odps',
    ODP: 'odps',
    POLE: 'poles',
    CLOSURE: 'fo_closures',
    CUSTOMER: 'customers',
    SPLITTER: 'fo_splitters',
    SPLITTER_PORT: 'fo_splitter_ports',
    CABLE: 'fo_cables',
    CORE: 'fo_cores',
};

// Peran akun / entitas generik → tabel
const ROLE_MAP = {
    admin: 'admins',
    super_admin: 'admins',
    superadmin: 'admins',
    owner: 'admins',
    customer: 'customers',
    pelanggan: 'customers',
    technician: 'technicians',
    teknisi: 'technicians',
    collector: 'collectors',
    kolektor: 'collectors',
    cashier: 'cashiers',
    kasir: 'cashiers',
    agent: 'agents',
    agen: 'agents',
    user: 'users',
    employee: 'users',
    karyawan: 'users',
    noc: 'noc_accounts',
};

const ENTITY_MAP = {
    ...ROLE_MAP,
    invoice: 'invoices',
    payment: 'payments',
    package: 'packages',
    router: 'routers',
    olt: 'olts',
    odp: 'odps',
    expense: 'expenses',
    income: 'other_incomes',
    other_income: 'other_incomes',
    transaction: 'transactions',
    voucher_purchase: 'voucher_purchases',
    installation_job: 'installation_jobs',
    inventory_item: 'inventory_items',
};

const poly = (col, map) => ({ poly: col, map });

const COLUMNS = {
    // --- ACS / pelanggan
    'acs_audit_log.customer_id': 'customers',
    'acs_audit_log.device_id': KEEP, // id perangkat GenieACS (teks)
    'acsl_audit.customer_id': 'customers',
    'acsl_audit_history.customer_id': 'customers',
    'acsl_link.customer_id': 'customers',
    'onu_devices.genieacs_id': KEEP,

    // --- Agen & voucher (package_id voucher = kunci profil hotspot, bukan tabel packages)
    'agent_voucher_sales.package_id': KEEP,
    'agent_transactions.reference_id': KEEP,
    'voucher_issued.package_id': KEEP,
    'voucher_online_settings.package_id': KEEP,
    'voucher_transactions.package_id': KEEP,
    'voucher_purchases.invoice_id': KEEP, // berisi invoice_number (teks), bukan id
    'payment_gateway_transactions.order_id': KEEP,

    // --- HRIS
    'attendance_face_checks.attendance_id': 'attendances',
    'attendances.user_id': 'users',
    'payrolls.user_id': 'users',
    'schedules.user_id': 'users',
    'employee_faces.technician_id': 'technicians',

    // --- Kolektor / keuangan
    'collector_monthly_summary.collector_id': 'collectors',
    'collector_payment_requests.admin_id': 'admins',
    'collector_payments.admin_id': 'admins',
    'collector_remittances.collector_id': 'collectors',
    'collector_remittances.expense_id': 'expenses',
    'finance_account_snapshots.admin_id': 'admins',
    'invoices.collector_id': 'collectors',
    'payments.collector_id': 'collectors',
    'transactions.admin_id': 'admins',
    'transactions.collector_id': 'collectors',
    'transactions.customer_id': 'customers',
    'transactions.expense_id': 'expenses',
    'transactions.payment_id': 'payments',
    // Kode lama (financeService.recordTransaction) menyalin payment_id ke income_id; pemasukan lain memakai other_incomes.id
    'transactions.income_id': {
        resolve: (row) =>
            row.payment_id !== null && row.payment_id !== undefined && String(row.payment_id) === String(row.income_id) ? 'payments' : 'other_incomes',
    },
    'wallet_ledger.admin_id': 'admins',
    'wallet_ledger.reference_id': poly('reference_type', ENTITY_MAP),

    // --- Pelanggan
    'customers.coverage_area_id': 'coverage_areas',
    'customers.odp_id': 'odps',
    'customers.olt_id': 'olts',
    'customers.approved_by_admin_id': 'admins',
    'customers.created_by_technician_id': 'technicians',
    'customers.onu_id': KEEP, // nomor ONU di port PON
    'customers.pon_id': KEEP, // nomor port PON
    'customers.google_id': KEEP,
    'customer_connections.customer_id': 'customers',
    'customer_connections.router_id': 'routers',
    'customer_docs.telegram_file_id': KEEP,
    'customer_registration_drafts.pending_customer_id': 'customers',
    'customer_registration_drafts.submitted_customer_id': 'customers',
    'isolir_page_views.customer_id': 'customers',
    'isolir_stage.customer_id': 'customers',
    'pppoe_downtime_monthly.customer_id': 'customers',
    'registration_form_archive.customer_id': 'customers',
    'registration_signatures.admin_id': 'admins',
    'registration_signatures.customer_id': 'customers',
    'subscriber_vouchers.customer_id': 'customers',
    'subscriber_vouchers.router_id': 'routers',
    'technician_psb_submissions.coverage_area_id': 'coverage_areas',
    'technician_psb_submissions.customer_id': 'customers',
    'technician_psb_submissions.odp_id': 'odps',
    'technician_psb_submissions.olt_id': 'olts',
    'technician_psb_submissions.package_id': 'packages',
    'technician_psb_submissions.router_id': 'routers',
    'technician_psb_submissions.technician_id': 'technicians',
    'installation_jobs.created_by_admin_id': 'admins',
    'installation_job_status_history.changed_by_id': poly('changed_by_type', ROLE_MAP),
    'technicians.whatsapp_group_id': KEEP,

    // --- TTE
    'digital_signature_documents.customer_id': 'customers',
    'digital_signature_documents.invoice_id': 'invoices',
    'digital_signature_documents.registration_archive_id': 'registration_form_archive',
    'digital_signature_documents.created_by_id': 'admins',
    'digital_signature_audit_logs.document_id': 'digital_signature_documents',
    'digital_signature_audit_logs.certificate_id': 'digital_signature_certificates',
    'digital_signature_audit_logs.actor_id': CLEAR,
    'digital_signature_records.certificate_id': 'digital_signature_certificates',
    'digital_signature_records.actor_admin_id': 'admins',
    'digital_signature_timestamps.record_id': 'digital_signature_records',
    'digital_signature_validations.document_id': 'digital_signature_documents',
    'digital_signature_providers.api_client_id': KEEP,

    // --- FCM
    'fcm_devices.user_id': poly('role', ROLE_MAP),
    'fcm_devices.firebase_project_id': KEEP,
    'fcm_devices.installation_id': KEEP,
    'fcm_notification_logs.user_id': poly('role', ROLE_MAP),
    'fcm_notification_logs.batch_id': KEEP,
    'fcm_notification_logs.firebase_message_id': KEEP,
    'fcm_notification_logs.notification_id': KEEP,
    'fcm_notification_batches.batch_id': KEEP,
    'fcm_notification_batches.target_user_id': poly('target_role', ROLE_MAP),
    'fcm_audit_logs.actor_id': CLEAR,
    'fcm_audit_logs.target_device_id': 'fcm_devices',
    'fcm_audit_logs.target_user_id': poly('target_role', ROLE_MAP),

    // --- FNMS fiber
    'fo_closures.pole_id': 'poles',
    'fo_cable_segments.from_node_id': poly('from_node_type', NODE_MAP),
    'fo_cable_segments.to_node_id': poly('to_node_type', NODE_MAP),
    'fo_cables.start_node_id': poly('start_node_type', NODE_MAP),
    'fo_cables.end_node_id': poly('end_node_type', NODE_MAP),
    'fo_cables.legacy_connection_id': 'odp_connections',
    'fo_cores.assignment_id': poly('assignment_type', NODE_MAP),
    'fo_customer_links.customer_id': 'customers',
    'fo_customer_links.odp_id': 'odps',
    'fo_customer_links.olt_id': 'olts',
    'fo_customer_links.odc_id': 'odps',
    'fo_customer_links.pop_metro_id': 'metro_sources',
    'fo_outages.noc_incident_id': 'noc_incidents',
    'fo_outage_impacts.entity_id': poly('entity_type', NODE_MAP),
    'fo_splices.technician_id': 'technicians',
    'fo_splices.termination_target_id': poly('termination_target_type', NODE_MAP),
    'fo_splitters.parent_id': poly('parent_type', NODE_MAP),
    'fo_splitter_ports.customer_id': 'customers',

    // --- Jaringan / ODP / OLT / AP
    'odps.coverage_area_id': 'coverage_areas',
    'odps.host_customer_id': 'customers',
    'odps.parent_odp_id': 'odps',
    'odp_connections.from_router_id': 'routers',
    'odp_connections.to_router_id': 'routers',
    'odp_connections.from_metro_id': 'metro_sources',
    'odp_connections.to_metro_id': 'metro_sources',
    'olt_alarm_events.olt_id': 'olts',
    'olt_onu_state.olt_id': 'olts',
    'olt_poll_status.olt_id': 'olts',
    'olt_pon_events.olt_id': 'olts',
    'olt_pon_traffic_peaks.olt_id': 'olts',
    'olt_onus.customer_id': 'customers',
    'olt_onus.onu_id': KEEP, // indeks ONU di OLT
    'ap_snmp_peaks.ap_id': 'access_points',
    'mikrotik_interface_peaks.router_id': 'routers',
    'wireguard_peers.router_id': 'routers',
    'wireguard_peers.hub_router_id': 'routers',
    'wireguard_peers.hub_peer_ros_id': KEEP, // id .id RouterOS
    'monitoring_archives.first_id': KEEP,
    'monitoring_archives.last_id': KEEP,

    // --- NOC
    'noc_account_permissions.noc_account_id': 'noc_accounts',
    'noc_admin_permissions.admin_id': 'admins',
    'noc_incident_customers.customer_id': 'customers',
    'noc_incident_customers.incident_id': 'noc_incidents',
    'noc_incident_comments.incident_id': 'noc_incidents',
    'noc_incident_devices.device_id': 'noc_devices',
    'noc_incident_devices.incident_id': 'noc_incidents',
    'noc_incidents.area_id': 'coverage_areas',
    'noc_incidents.assigned_technician_id': 'technicians',
    'noc_network_targets.router_id': 'routers',
    'noc_alerts.area_id': 'coverage_areas',
    'noc_alerts.device_id': 'noc_devices',
    'noc_alerts.incident_id': 'noc_incidents',
    'noc_alerts.rule_id': 'noc_alert_rules',
    'noc_alerts.target_id': 'noc_network_targets',
    'noc_audit_logs.device_id': 'noc_devices',
    'noc_device_credentials.device_id': 'noc_devices',
    'noc_device_status.device_id': 'noc_devices',
    'noc_devices.area_id': 'coverage_areas',
    'noc_devices.external_ref_id': { poly: 'external_ref_table', tableName: true },
    'noc_interface_metrics.device_id': 'noc_devices',
    'noc_maintenances.area_id': 'coverage_areas',
    'noc_maintenances.device_id': 'noc_devices',
    'noc_topology_connections.child_node_id': 'noc_topology_nodes',
    'noc_topology_connections.parent_node_id': 'noc_topology_nodes',
    'noc_topology_nodes.area_id': 'coverage_areas',
    'noc_topology_nodes.device_id': 'noc_devices',
    'noc_topology_nodes.external_ref_id': { poly: 'external_ref_table', tableName: true },

    // --- Inventaris
    'inventory_items.category_id': 'inventory_categories',
    'inventory_items.current_holder_id': poly('current_holder_type', ROLE_MAP),
    'inventory_mutations.new_holder_id': poly('new_holder_type', ROLE_MAP),
    'inventory_mutations.previous_holder_id': poly('previous_holder_type', ROLE_MAP),
    'inventory_logs.reference_id': poly('reference_type', ENTITY_MAP),

    // --- Akun & keamanan
    'telegram_users.telegram_user_id': KEEP, // id akun Telegram
    'telegram_users.linked_user_id': poly('linked_role', ROLE_MAP),
    'user_oauth_accounts.user_id': poly('role_type', ROLE_MAP),
    'user_oauth_accounts.entity_id': poly('role_type', ROLE_MAP),
    'user_oauth_accounts.provider_user_id': KEEP,
    'oauth_login_logs.user_id': CLEAR,
    'verified_emails.account_id': poly('role', ROLE_MAP),
    'security_ip_whitelist_history.whitelist_id': 'security_ip_whitelist',
    'security_ip_whitelist_history.actor_id': CLEAR,
    'audit_logs_legacy.record_id': CLEAR,
};

/**
 * Tabel billing.db yang sengaja TIDAK diimpor (dan tidak dihapus saat clean_replace).
 * Alasan: kredensial sesi/OTP sementara, antrean yang akan dieksekusi worker (mis. provisioning ke router),
 * cache yang dibangun ulang otomatis, atau artefak server lama (backup, build APK, migrasi skema SQLite).
 */
const SKIP_TABLES = {
    technician_sessions: 'sesi login sementara',
    telegram_sessions: 'sesi login sementara',
    email_otps: 'kode OTP sementara',
    provisioning_tokens: 'token provisioning sementara',
    security_lockouts: 'status keamanan sementara',
    security_rate_counters: 'status keamanan sementara',
    security_used_captcha_tokens: 'token captcha sementara',
    security_auth_events: 'log login server lama',
    mikrotik_provisioning_jobs: 'antrean provisioning — akan dieksekusi ulang ke router',
    noc_device_commands: 'antrean perintah perangkat — akan dieksekusi ulang',
    noc_worker_state: 'status worker server lama',
    monitoring_runtime_flags: 'status worker server lama',
    service_health_checks: 'status kesehatan server lama',
    wa_outbound_messages: 'antrean pesan WhatsApp — akan terkirim ulang',
    wa_outbound_attempts: 'antrean pesan WhatsApp',
    wa_broadcast_batches: 'antrean broadcast WhatsApp',
    wa_session_events: 'log sesi WhatsApp server lama',
    wa_event_log: 'log sesi WhatsApp server lama',
    hotspot_users_cache: 'cache — dibangun ulang dari MikroTik',
    mikrotik_users_cache: 'cache — dibangun ulang dari MikroTik',
    backup_audit_logs: 'artefak backup server lama',
    backup_drive_configs: 'konfigurasi backup server lama',
    backup_file_records: 'artefak backup server lama',
    backup_jobs: 'artefak backup server lama',
    backup_manifests: 'artefak backup server lama',
    recovery_jobs: 'artefak backup server lama',
    apk_build_artifacts: 'artefak build APK server lama',
    apk_build_audit_logs: 'artefak build APK server lama',
    apk_build_configs: 'konfigurasi build APK server lama',
    apk_build_jobs: 'artefak build APK server lama',
    apk_firebase_configs_history: 'konfigurasi build APK server lama',
    megadata_migration_config: 'migrasi lama',
    megadata_migration_history: 'migrasi lama',
    migrations: 'versi skema SQLite',
    app_settings: 'pengaturan server lama (pengaturan ISP dibawa lewat settings.json)',
};

/**
 * Kelompok tampilan progres (Tier 1–5). Urutan INSERT sebenarnya ditentukan graf FK; tier hanya label UI.
 * Tabel yang tidak terdaftar masuk tier berdasarkan kata kunci namanya.
 */
const TIERS = [
    { n: 1, label: 'Master data', hint: 'Paket, router, area, OLT, AP, akun petugas' },
    { n: 2, label: 'Infrastruktur & perangkat', hint: 'ODP, tiang, kabel FO, ONU, WireGuard, inventaris' },
    { n: 3, label: 'Pelanggan', hint: 'Pelanggan & voucher' },
    { n: 4, label: 'Relasi pelanggan & tagihan', hint: 'Invoice, jalur kabel, tugas instalasi' },
    { n: 5, label: 'Pembayaran, keuangan & HRIS', hint: 'Pembayaran, transaksi, setoran, absensi' },
];
const TIER_OF = {
    1: ['coverage_areas', 'routers', 'packages', 'olts', 'olt_devices', 'access_points', 'finance_accounts', 'inventory_categories',
        'collectors', 'technicians', 'cashiers', 'agents', 'users', 'admins', 'noc_accounts', 'bot_auto_replies', 'whatsapp_templates',
        'push_templates', 'products', 'web_settings', 'metro_sources', 'email_settings', 'hris_settings', 'noc_permissions',
        'noc_role_permissions', 'monitoring_alert_rules', 'noc_alert_rules', 'digital_signature_providers', 'digital_signature_certificates'],
    2: ['poles', 'odps', 'odp_connections', 'odp_splicing', 'network_segments', 'onu_devices', 'olt_onus', 'olt_port_aliases',
        'wireguard_peers', 'inventory_items', 'noc_devices', 'noc_network_targets', 'noc_topology_nodes', 'noc_topology_connections'],
    3: ['customers', 'voucher_customers', 'voucher_pricing', 'voucher_online_settings', 'voucher_generation_settings'],
    4: ['invoices', 'package_mutations', 'installation_jobs', 'installation_job_status_history', 'cable_routes', 'customer_docs',
        'customer_connections', 'collector_assignments', 'collector_coverage_areas', 'technician_coverage_areas', 'service_requests'],
};
function tierOf(table) {
    for (const [n, list] of Object.entries(TIER_OF)) if (list.includes(table)) return Number(n);
    if (/^(fo_|olt_|onu_|noc_|acsl?_|mikrotik_|odp|cable_|network_|device_|ap_)/.test(table)) return 2;
    if (/^(customer_|registration_|isolir_|pppoe_|subscriber_|technician_psb|live_chats|chatbot)/.test(table)) return 4;
    if (/(payment|transaction|remittance|expense|income|wallet|ledger|payroll|attendance|schedule|inventory_|voucher_|agent_|collector_|finance_|monthly)/.test(table)) return 5;
    return 4;
}

/** Cari kebijakan kolom: string tabel / objek poly / KEEP / CLEAR / undefined (belum terklasifikasi). */
function policyFor(table, column) {
    return COLUMNS[`${table}.${column}`];
}

/** Tabel tujuan untuk satu nilai polimorfik, atau null bila tipe tidak dikenal. */
function resolvePoly(policy, typeValue, row) {
    if (typeof policy.resolve === 'function') return policy.resolve(row || {}) || null;
    if (typeValue === null || typeValue === undefined) return null;
    const raw = String(typeValue).trim();
    if (!raw) return null;
    if (policy.tableName) return /^[a-z_][a-z0-9_]*$/.test(raw) ? raw : null;
    const map = policy.map || {};
    return map[raw] || map[raw.toUpperCase()] || map[raw.toLowerCase()] || null;
}

module.exports = { COLUMNS, SKIP_TABLES, KEEP, CLEAR, NODE_MAP, ROLE_MAP, ENTITY_MAP, TIERS, tierOf, policyFor, resolvePoly };
