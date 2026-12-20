#!/usr/bin/env node
'use strict';

/**
 * Generator peta konteks AI (npm run ai:map).
 *
 * Memindai kode aktual lalu menulis ulang blok `AUTO-GENERATED` di docs/ai-context/:
 *   - 04-workers-and-auto-index.md : mount rute app.js, file routes/, services/, worker & job cron, migrasi, view
 *   - 02-database-schema-index.md  : inventaris tabel per schema (tenant-scoped vs platform-global)
 *
 * Aturan:
 *   - Tanpa dependency eksternal, hanya membaca file (tidak menyentuh DB / jaringan / .env).
 *   - Idempotent: tidak ada timestamp; dijalankan dua kali menghasilkan file identik.
 *   - Hanya mengganti teks di antara penanda; bagian tulisan tangan tidak disentuh.
 *
 * Pemakaian:
 *   node scripts/update-ai-map.js           tulis ulang blok otomatis
 *   node scripts/update-ai-map.js --check   hanya verifikasi (exit 1 bila blok basi atau ada rujukan path/tabel yang tidak ada)
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs', 'ai-context');
const CHECK = process.argv.includes('--check');

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const read = (p) => fs.readFileSync(p, 'utf8');
const exists = (p) => fs.existsSync(p);
const esc = (s) => String(s).replace(/\|/g, '\\|');

function walk(dir, { exts = ['.js'], skip = [] } = {}) {
    const out = [];
    if (!exists(dir)) return out;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
            if (e.name === 'node_modules' || skip.includes(e.name)) continue;
            out.push(...walk(full, { exts, skip }));
        } else if (exts.includes(path.extname(e.name))) out.push(full);
    }
    return out.sort();
}

// ---------------------------------------------------------------------------------------------------------
// 1. Mount rute di app.js
// ---------------------------------------------------------------------------------------------------------
// Peta identifier -> file untuk `const X = require('./dir/file')` di app.js (juga `.prop`, dan `{ prop: X }`).
function requireMap(src, dirs) {
    const map = {};
    const d = dirs.join('|');
    const plain = new RegExp(`(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*require\\('\\./((?:${d})/[^']+)'\\)`, 'g');
    for (const m of src.matchAll(plain)) map[m[1]] = m[2].replace(/\.js$/, '');
    const renamed = new RegExp(`(?:const|let|var)\\s+\\{[^}]*?\\b[A-Za-z_$][\\w$]*\\s*:\\s*([A-Za-z_$][\\w$]*)[^}]*\\}\\s*=\\s*require\\('\\./((?:${d})/[^']+)'\\)`, 'g');
    for (const m of src.matchAll(renamed)) map[m[1]] = m[2].replace(/\.js$/, '');
    return map;
}

function scanMounts() {
    const src = read(path.join(ROOT, 'app.js'));
    const lines = src.split(/\r?\n/);
    const routeMap = requireMap(src, ['routes']);
    const anyMap = requireMap(src, ['routes', 'middleware', 'services', 'config', 'utils']);

    const GUARDS = ['noCache', 'blockTechnicianAccess', 'adminAuth', 'blockNocFromAdmin', 'blockAdminAccess'];
    const INLINE_REQ = /require\('\.\/((?:routes|middleware|services|config|utils)\/[^']+)'\)/g;
    const rows = [];
    lines.forEach((line, i) => {
        const t = line.trim();
        if (!t.startsWith('app.use(') || t.startsWith('//')) return;
        if (/staticUploads|express\.static/.test(t)) return; // file statis: bukan rute aplikasi
        const inner = t.slice('app.use('.length);
        let mountPath = '(global)';
        const pm = inner.match(/^(\[[^\]]*\]|'[^']*'|"[^"]*"|`[^`]*`)/);
        if (pm) mountPath = pm[1].replace(/['"`\[\]]/g, '').replace(/\s*,\s*/g, ', ');
        const guards = GUARDS.filter((g) => new RegExp(`\\b${g}\\b`).test(inner));
        const files = [];
        for (const m of inner.matchAll(INLINE_REQ)) {
            const f = m[1].replace(/\.js$/, '');
            if (mountPath === '(global)' || f.startsWith('routes/')) files.push(f);
        }
        for (const m of inner.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
            const id = m[1];
            if (GUARDS.includes(id)) continue;
            const f = mountPath === '(global)' ? anyMap[id] : routeMap[id];
            if (f && !files.includes(f)) files.push(f);
        }
        if (!files.length) {
            const rest = pm ? inner.slice(pm[0].length).replace(/^\s*,\s*/, '') : inner;
            if (/^(async\s*)?\(/.test(rest) || /^(async\s+)?function/.test(rest)) files.push('(handler inline)');
            else if (mountPath === '(global)') {
                const first = (rest.match(/^([A-Za-z_$][\w$.]*)/) || [])[1];
                if (first) files.push(first);
            }
        }
        rows.push({ line: i + 1, mountPath, guards, files });
    });
    return rows;
}

// ---------------------------------------------------------------------------------------------------------
// 2. File route, service, ekspor
// ---------------------------------------------------------------------------------------------------------
function scanRoutes() {
    return walk(path.join(ROOT, 'routes')).map((f) => {
        const s = read(f);
        const handlers = (s.match(/\b(?:router|app)\.(?:get|post|put|patch|delete|all)\(/g) || []).length;
        const svc = [...new Set([...s.matchAll(/require\('\.\.\/(?:\.\.\/)?services\/([A-Za-z0-9_/]+)'\)/g)].map((m) => m[1]))];
        return { file: rel(f), handlers, services: svc };
    });
}

// Ambil isi `{ ... }` yang seimbang mulai dari indeks kurung buka.
function balanced(src, openIdx) {
    let depth = 0;
    let q = null;
    for (let i = openIdx; i < src.length; i++) {
        const c = src[i];
        if (q) {
            if (c === '\\') i++;
            else if (c === q) q = null;
            continue;
        }
        if (c === "'" || c === '"' || c === '`') q = c;
        else if (c === '/' && src[i + 1] === '/') i = src.indexOf('\n', i) < 0 ? src.length : src.indexOf('\n', i);
        else if (c === '{' || c === '(' || c === '[') depth++;
        else if (c === '}' || c === ')' || c === ']') {
            depth--;
            if (depth === 0) return src.slice(openIdx + 1, i);
        }
    }
    return '';
}

function topLevelPieces(body) {
    const pieces = [];
    let depth = 0;
    let q = null;
    let cur = '';
    for (let i = 0; i < body.length; i++) {
        const c = body[i];
        if (q) {
            cur += c;
            if (c === '\\') { cur += body[++i] || ''; } else if (c === q) q = null;
            continue;
        }
        if (c === '/' && body[i + 1] === '/') { const e = body.indexOf('\n', i); i = e < 0 ? body.length : e; continue; }
        if (c === "'" || c === '"' || c === '`') { q = c; cur += c; continue; }
        if (c === '{' || c === '(' || c === '[') depth++;
        if (c === '}' || c === ')' || c === ']') depth--;
        if (c === ',' && depth === 0) { pieces.push(cur); cur = ''; continue; }
        cur += c;
    }
    if (cur.trim()) pieces.push(cur);
    return pieces;
}

function exportNames(src) {
    const names = new Set();
    const mm = src.match(/module\.exports\s*=\s*\{/);
    if (mm) {
        const body = balanced(src, mm.index + mm[0].length - 1);
        for (const piece of topLevelPieces(body)) {
            const t = piece.trim();
            if (!t) continue;
            const m = t.match(/^(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*(?::|\(|$)/);
            if (m) names.add(m[1]);
            else {
                const sp = t.match(/^\.\.\.([\w$.]+)/);
                if (sp) names.add(`...${sp[1]}`);
            }
        }
    }
    for (const m of src.matchAll(/^(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/gm)) names.add(m[1]);
    if (!names.size) {
        const inst = src.match(/module\.exports\s*=\s*new\s+([A-Za-z_$][\w$]*)/);
        if (inst) return [`(instance ${inst[1]})`];
        const cls = src.match(/module\.exports\s*=\s*([A-Za-z_$][\w$]*)\s*;?\s*$/m);
        if (cls) return [`(${cls[1]})`];
    }
    return [...names];
}

function scanServices() {
    const dir = path.join(ROOT, 'services');
    return walk(dir).map((f) => {
        const names = exportNames(read(f));
        return { file: rel(f), exports: names };
    });
}

// ---------------------------------------------------------------------------------------------------------
// 3. Worker & job terjadwal
// ---------------------------------------------------------------------------------------------------------
function scanWorkers() {
    const src = read(path.join(ROOT, 'app.js'));
    const anyMap = requireMap(src, ['routes', 'middleware', 'services', 'config', 'utils']);
    const workers = [];
    src.split(/\r?\n/).forEach((line, i) => {
        const m = line.match(/startTenantWorker\(\s*'([^']+)'\s*,\s*(.*)$/);
        if (!m) return;
        let f = (m[2].match(/require\('\.\/([^']+)'\)/) || [])[1];
        if (!f) {
            const ident = (m[2].match(/\(\)\s*=>\s*([A-Za-z_$][\w$]*)\./) || [])[1];
            if (ident && anyMap[ident]) f = anyMap[ident];
        }
        const interval = (m[2].match(/\((\d{4,})\)/) || [])[1];
        workers.push({ name: m[1], line: i + 1, source: f ? f.replace(/\.js$/, '') : '(blok inline di app.js)', intervalMs: interval || '' });
    });
    return workers;
}

function scanCronJobs() {
    const jobs = [];
    const sched = read(path.join(ROOT, 'config', 'scheduler.js'));
    const start = sched.indexOf('initTenantJobs() {');
    if (start >= 0) {
        const end = sched.indexOf('orchestrator.registerJob(job)', start);
        const seg = sched.slice(start, end > 0 ? end : start + 6000);
        for (const line of seg.split(/\r?\n/)) {
            const m = line.match(/\{\s*name:\s*'([^']+)',\s*cron:\s*(?:\([^)]*\))\s*=>\s*(.+?)(?:,\s*(?:enabled|run):.*|,\s*)?$/);
            if (m) jobs.push({ name: m[1], cron: m[2].replace(/,\s*$/, '').trim().replace(/^[`']|[`']$/g, '').slice(0, 80), file: 'config/scheduler.js' });
        }
    }
    for (const f of ['services/backupSchedulerService.js', 'services/mikrotikBackupService.js']) {
        const s = read(path.join(ROOT, f));
        for (const m of s.matchAll(/registerJob\(\{\s*name:\s*'([^']+)'/g)) jobs.push({ name: m[1], cron: '(dinamis dari settings tenant)', file: f });
    }
    return jobs;
}

function scanTimers() {
    const out = [];
    for (const f of [...walk(path.join(ROOT, 'services')), ...walk(path.join(ROOT, 'config')), ...walk(path.join(ROOT, 'workers'))]) {
        const s = read(f);
        const si = (s.match(/\bsetInterval\(/g) || []).length;
        const cr = (s.match(/\bcron\.schedule\(/g) || []).length;
        if (si || cr) out.push({ file: rel(f), setInterval: si, cron: cr });
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------
// 4. Migrasi & tabel
// ---------------------------------------------------------------------------------------------------------
function scanMigrations() {
    const dir = path.join(ROOT, 'migrations', 'postgres');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const manifestPath = path.join(dir, 'schema-manifest.json');
    const manifest = exists(manifestPath) ? JSON.parse(read(manifestPath)) : { tables: [] };
    const tables = new Map(); // "schema.table" -> { tenant, source }
    for (const t of manifest.tables) tables.set(t.table, { tenant: !!t.tenant, source: 'schema-manifest.json' });

    const info = files.map((f) => {
        const s = read(path.join(dir, f));
        const first = (s.split(/\r?\n/)[0] || '').replace(/^--\s*/, '').trim();
        const created = [];
        const re = /CREATE TABLE (?:IF NOT EXISTS )?((?:[a-z_]+\.)?[a-z_][a-z0-9_]*)\s*\(/gi;
        let m;
        while ((m = re.exec(s))) {
            const name = m[1].includes('.') ? m[1] : `public.${m[1]}`;
            // ambil badan CREATE TABLE sampai ");" untuk mendeteksi kolom tenant_id
            const end = s.indexOf('\n);', m.index);
            const body = s.slice(m.index, end > 0 ? end : m.index + 2000);
            created.push(name);
            if (!tables.has(name)) tables.set(name, { tenant: /\btenant_id\b/.test(body), source: f });
        }
        return { file: f, title: first, created };
    });
    return { info, tables, manifestCounts: manifest.counts || {} };
}

// Kelompok domain untuk tabel schema public (aturan pertama yang cocok menang). Tabel baru yang tidak cocok
// otomatis masuk "Lainnya" sehingga tidak pernah hilang dari inventaris.
const DOMAIN_RULES = [
    ['SaaS platform (control plane, bukan data ISP)', /^(saas_|tenants$|tenant_|user_sessions$)/],
    ['Akun, auth & keamanan', /^(admins$|users$|security_|oauth_login_logs$|user_oauth_accounts$|verified_emails$|email_|technician_sessions$)/],
    ['Pelanggan, PSB & instalasi', /^(customers$|customer_|registration_|service_requests$|installation_|technician_psb_|megadata_)/],
    ['Billing, invoice & keuangan', /^(invoices$|invoice_|payments$|payment_|transactions$|monthly_summary$|expenses$|other_incomes$|finance_|wallet_ledger$|gold_|package_mutations$|packages$|products$)/],
    ['Voucher & hotspot', /^(voucher_|subscriber_vouchers$|hotspot_)/],
    ['Kolektor, kasir & agen', /^(collector|cashiers$|agent)/],
    ['MikroTik, PPPoE & isolir', /^(routers$|mikrotik_|pppoe_|wireguard_|downtime_logs$|isolir_|network_segments$|metro_sources$)/],
    ['OLT, ONU & ACS (TR-069)', /^(olt|onu_|acs_|acsl_)/],
    ['NOC & monitoring', /^(noc_|monitor|service_health_checks$|device_metrics_history$)/],
    ['Access point', /^(access_points$|ap_)/],
    ['Jaringan fiber (FNMS)', /^(fo_|odp|poles$|cable_|coverage_areas$)/],
    ['WhatsApp, Telegram, FCM & bot', /^(wa_|whatsapp_|chatbot_|live_chats$|bot_|telegram_|fcm_|push_templates$|schedules$)/],
    ['Teknisi, HRIS & inventaris', /^(attendance|employee_|hris_|technician|inventory_|payrolls$)/],
    ['Tanda tangan digital (TTE)', /^digital_signature_/],
    ['APK builder & backup', /^(apk_|backup_|recovery_jobs$|provisioning_tokens$)/],
];

function domainOf(schema, table) {
    if (schema !== 'public') return `Schema ${schema}`;
    for (const [label, re] of DOMAIN_RULES) if (re.test(table)) return label;
    return 'Lainnya (pengaturan, migrasi, dll.)';
}

function groupTables(tables) {
    const groups = new Map();
    for (const [name, meta] of [...tables.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        const [schema, table] = name.split('.');
        const key = domainOf(schema, table);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ name, table, schema, tenant: meta.tenant });
    }
    return new Map([...groups.entries()].sort((a, b) => {
        const ra = a[0].startsWith('Schema') ? 1 : a[0].startsWith('Lainnya') ? 2 : 0;
        const rb = b[0].startsWith('Schema') ? 1 : b[0].startsWith('Lainnya') ? 2 : 0;
        return ra - rb || a[0].localeCompare(b[0]);
    }));
}

// ---------------------------------------------------------------------------------------------------------
// 5. View
// ---------------------------------------------------------------------------------------------------------
function scanViews() {
    const dir = path.join(ROOT, 'views');
    const out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const n = walk(path.join(dir, e.name), { exts: ['.ejs'] }).length;
        out.push({ dir: `views/${e.name}`, files: n });
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------------------------------------
function renderIndex() {
    const mounts = scanMounts();
    const routes = scanRoutes();
    const services = scanServices();
    const workers = scanWorkers();
    const cronJobs = scanCronJobs();
    const timers = scanTimers();
    const mig = scanMigrations();
    const views = scanViews();

    const L = [];
    const p = (s = '') => L.push(s);

    p('> Dibuat otomatis oleh `npm run ai:map` (scripts/update-ai-map.js). **Jangan edit manual** — perubahan di antara penanda akan ditimpa.');
    p();
    p(`Ringkasan: ${mounts.length} mount \`app.use\` · ${routes.length} file routes/ · ${services.length} file services/ · ${workers.length} worker \`startTenantWorker\` · ${cronJobs.length} job cron orkestrator · ${mig.info.length} file migrasi · ${mig.tables.size} tabel.`);
    p();

    p('### A. Mount rute di `app.js` (urutan = urutan eksekusi)');
    p();
    p('| Baris | Path | Guard | File |');
    p('|---|---|---|---|');
    for (const r of mounts) p(`| ${r.line} | \`${esc(r.mountPath)}\` | ${r.guards.join(', ') || '-'} | ${r.files.map((f) => `\`${f}\``).join(', ') || '-'} |`);
    p();

    p('### B. File `routes/` (jumlah handler HTTP · service yang di-require)');
    p();
    p('| File | Handler | Service |');
    p('|---|---|---|');
    for (const r of routes) p(`| \`${r.file}\` | ${r.handlers} | ${r.services.slice(0, 6).map((s) => `\`${s}\``).join(', ')}${r.services.length > 6 ? ` +${r.services.length - 6}` : ''} |`);
    p();

    p('### C. File `services/` (ekspor utama)');
    p();
    p('| File | Ekspor |');
    p('|---|---|');
    for (const s of services) {
        const shown = s.exports.slice(0, 8).map((n) => `\`${n}\``).join(', ');
        p(`| \`${s.file}\` | ${shown}${s.exports.length > 8 ? ` +${s.exports.length - 8}` : ''} |`);
    }
    p();

    p('### D. Worker latar (`startTenantWorker` di app.js)');
    p();
    p('| Nama | Sumber | Interval (ms) | Baris |');
    p('|---|---|---|---|');
    for (const w of workers) p(`| \`${w.name}\` | ${w.source ? `\`${w.source}\`` : '-'} | ${w.intervalMs || '-'} | ${w.line} |`);
    p();

    p('### E. Job cron per-tenant (orkestrator `registerJob`)');
    p();
    p('| Job | Ekspresi cron | File |');
    p('|---|---|---|');
    for (const j of cronJobs) p(`| \`${j.name}\` | \`${esc(j.cron)}\` | \`${j.file}\` |`);
    p();

    p('### F. File dengan timer sendiri (`setInterval` / `cron.schedule`)');
    p();
    p('| File | setInterval | cron.schedule |');
    p('|---|---|---|');
    for (const t of timers) p(`| \`${t.file}\` | ${t.setInterval} | ${t.cron} |`);
    p();

    p('### G. Migrasi `migrations/postgres/`');
    p();
    p('| File | Judul | Tabel baru |');
    p('|---|---|---|');
    for (const m of mig.info) p(`| \`${m.file}\` | ${esc(m.title)} | ${m.created.length ? m.created.length : '-'} |`);
    p();

    p('### H. Direktori view');
    p();
    p('| Direktori | File .ejs |');
    p('|---|---|');
    for (const v of views) p(`| \`${v.dir}\` | ${v.files} |`);

    return L.join('\n');
}

function renderTables() {
    const mig = scanMigrations();
    const groups = groupTables(mig.tables);
    const bySchema = {};
    let tenantCount = 0;
    let globalCount = 0;
    const globals = [];
    for (const [name, meta] of mig.tables) {
        const s = name.split('.')[0];
        bySchema[s] = (bySchema[s] || 0) + 1;
        if (meta.tenant) tenantCount++;
        else { globalCount++; globals.push(name); }
    }
    const L = [];
    const p = (s = '') => L.push(s);
    p('> Dibuat otomatis oleh `npm run ai:map` dari `migrations/postgres/schema-manifest.json` + `CREATE TABLE` di file `.sql`. **Jangan edit manual.**');
    p();
    p(`Total **${mig.tables.size}** tabel: ${Object.keys(bySchema).sort().map((s) => `\`${s}\` ${bySchema[s]}`).join(' · ')}. Tenant-scoped (punya \`tenant_id\` + RLS): **${tenantCount}**. Tanpa kolom \`tenant_id\`: **${globalCount}**.`);
    p();
    p('Tanpa kolom `tenant_id` (platform-global / infrastruktur): ' + globals.sort().map((g) => `\`${g}\``).join(', ') + '.');
    p();
    p('Penanda: `*` = tabel tanpa kolom `tenant_id`. Pengelompokan domain memakai aturan awalan nama di `DOMAIN_RULES` (scripts/update-ai-map.js); tabel baru yang tak cocok masuk "Lainnya".');
    p();
    p('| Domain | Jumlah | Tabel (public tanpa awalan schema) |');
    p('|---|---|---|');
    for (const [key, list] of groups) {
        const names = list.map((t) => `${t.schema === 'public' ? '' : `${t.schema}.`}${t.table}${t.tenant ? '' : '*'}`);
        p(`| ${key} | ${list.length} | ${names.map((n) => `\`${n}\``).join(', ')} |`);
    }
    return L.join('\n');
}

// ---------------------------------------------------------------------------------------------------------
// Tulis ke penanda
// ---------------------------------------------------------------------------------------------------------
const START = '<!-- AUTO-GENERATED-START -->';
const END = '<!-- AUTO-GENERATED-END -->';

function inject(file, content) {
    const full = path.join(DOCS, file);
    if (!exists(full)) throw new Error(`Dokumen ${rel(full)} belum ada`);
    const cur = read(full);
    const a = cur.indexOf(START);
    const b = cur.indexOf(END);
    if (a < 0 || b < 0 || b < a) throw new Error(`Penanda AUTO-GENERATED tidak ditemukan/rusak di ${rel(full)}`);
    const next = `${cur.slice(0, a + START.length)}\n${content}\n${cur.slice(b)}`;
    return { full, cur, next };
}

// ---------------------------------------------------------------------------------------------------------
// Verifikasi rujukan (anti-halusinasi): path & tabel yang disebut di docs harus benar-benar ada
// ---------------------------------------------------------------------------------------------------------
function verifyReferences() {
    const problems = [];
    const tables = scanMigrations().tables;
    const tableNames = new Set([...tables.keys()].map((n) => n.replace(/^public\./, '')));
    const docs = ['../../CLAUDE.md', '../../AGENTS.md', ...fs.readdirSync(DOCS).filter((f) => f.endsWith('.md'))];
    const pathRe = /`((?:app\.js|package\.json|(?:routes|services|config|middleware|migrations|scripts|views|public|utils|workers|tests|docs|controllers)\/[A-Za-z0-9_./\-*]+))`/g;
    for (const d of docs) {
        const full = path.resolve(DOCS, d);
        if (!exists(full)) continue;
        // blok otomatis dilewati; isinya dibuat dari kode sehingga selalu valid
        const txt = read(full).replace(new RegExp(`${START}[\\s\\S]*?${END}`), '');
        for (const m of txt.matchAll(pathRe)) {
            let ref = m[1].replace(/[.,;:)]+$/, '');
            if (ref.includes('*') || ref.includes('<')) continue; // pola/glob
            if (!exists(path.join(ROOT, ref))) problems.push(`${path.basename(full)}: path tidak ada -> ${ref}`);
        }
        for (const m of txt.matchAll(/`tbl:([a-z_.]+)`/g)) {
            if (!tableNames.has(m[1]) && !tableNames.has(m[1].replace(/^(gis|logs)\./, '$1.'))) problems.push(`${path.basename(full)}: tabel tidak ada -> ${m[1]}`);
        }
    }
    return problems;
}

function main() {
    const t0 = Date.now();
    const jobs = [
        inject('04-workers-and-auto-index.md', renderIndex()),
        inject('02-database-schema-index.md', renderTables()),
    ];
    let stale = 0;
    for (const j of jobs) {
        if (j.cur !== j.next) {
            stale++;
            if (!CHECK) fs.writeFileSync(j.full, j.next);
        }
    }
    const problems = verifyReferences();
    const ms = Date.now() - t0;
    if (CHECK) {
        if (stale) console.error(`[ai:map] ${stale} dokumen basi — jalankan: npm run ai:map`);
        problems.forEach((x) => console.error(`[ai:map] ${x}`));
        if (!stale && !problems.length) console.log(`[ai:map] OK (${ms} ms): blok otomatis mutakhir, semua rujukan valid`);
        process.exit(stale || problems.length ? 1 : 0);
    }
    console.log(`[ai:map] ${stale ? `${stale} dokumen diperbarui` : 'tidak ada perubahan'} (${ms} ms)`);
    if (problems.length) {
        problems.forEach((x) => console.warn(`[ai:map] PERINGATAN ${x}`));
        console.warn(`[ai:map] ${problems.length} rujukan tidak valid di dokumen tulisan tangan — perbaiki.`);
    }
}

main();
