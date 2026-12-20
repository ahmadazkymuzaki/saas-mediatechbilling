'use strict';

/**
 * Translator dialek SQLite → PostgreSQL untuk query legacy.
 *
 * Prinsip:
 *  - String literal, identifier ber-quote, dan komentar di-*mask* lebih dulu sehingga
 *    isinya tidak pernah diubah oleh aturan translasi.
 *  - Placeholder `?` / `?NNN` / `$name` / `:name` / `@name` diubah ke `$1..$n` setelah semua
 *    rewrite selesai, sehingga urutan parameter tetap benar walau argumen fungsi ditukar.
 *  - Query yang sudah native PostgreSQL (memakai `$1` dan tanpa `?`) dilewatkan tanpa perubahan.
 *  - Konstruksi yang tidak dapat diterjemahkan dengan aman melempar SqlTranslateError
 *    (lebih baik gagal jelas daripada salah diam-diam).
 *
 * Konvensi waktu (keputusan D2): kolom DATETIME → TIMESTAMPTZ, sesi PostgreSQL TimeZone = UTC.
 * Nilai lama tanpa zona waktu diperlakukan sebagai UTC (sama seperti SQLite CURRENT_TIMESTAMP),
 * dan modifier 'localtime' = +7 jam (WIB, tanpa DST).
 */

class SqlTranslateError extends Error {
    constructor(message, sql) {
        super(message);
        this.name = 'SqlTranslateError';
        this.sql = sql;
    }
}

const LOCAL_TZ_OFFSET = "interval '7 hours'"; // WIB (UTC+7), Indonesia tidak memakai DST

const MASK_L = '\u0002'; // literal / identifier / komentar
const MASK_P = '\u0001'; // placeholder

// ---------------------------------------------------------------------------
// 1. Masking
// ---------------------------------------------------------------------------

function mask(sql, params) {
    const literals = []; // { kind: 'str'|'dq'|'ident'|'comment', text }
    const placeholders = []; // { index } index ke params asal
    const named = params && !Array.isArray(params) && typeof params === 'object';
    let out = '';
    let seq = 0;
    let i = 0;
    const n = sql.length;

    const pushLit = (kind, text) => {
        literals.push({ kind, text });
        out += `${MASK_L}${literals.length - 1}${MASK_L}`;
    };
    const pushParam = (index) => {
        placeholders.push({ index });
        out += `${MASK_P}${placeholders.length - 1}${MASK_P}`;
    };

    while (i < n) {
        const ch = sql[i];
        const next = sql[i + 1];
        if (ch === "'") {
            let j = i + 1;
            while (j < n) {
                if (sql[j] === "'" && sql[j + 1] === "'") { j += 2; continue; }
                if (sql[j] === "'") break;
                j++;
            }
            if (j >= n) throw new SqlTranslateError('String literal tidak ditutup', sql);
            pushLit('str', sql.slice(i, j + 1));
            i = j + 1;
        } else if (ch === '"' || ch === '`') {
            const close = ch;
            let j = i + 1;
            while (j < n) {
                if (sql[j] === close && sql[j + 1] === close) { j += 2; continue; }
                if (sql[j] === close) break;
                j++;
            }
            if (j >= n) throw new SqlTranslateError('Identifier ber-quote tidak ditutup', sql);
            const inner = sql.slice(i + 1, j).split(close + close).join(close);
            pushLit(ch === '"' ? 'dq' : 'ident', inner);
            i = j + 1;
        } else if (ch === '-' && next === '-') {
            let j = sql.indexOf('\n', i);
            if (j === -1) j = n;
            pushLit('comment', sql.slice(i, j));
            i = j;
        } else if (ch === '/' && next === '*') {
            let j = sql.indexOf('*/', i + 2);
            j = j === -1 ? n : j + 2;
            pushLit('comment', sql.slice(i, j));
            i = j;
        } else if (ch === '?') {
            let j = i + 1;
            while (j < n && /[0-9]/.test(sql[j])) j++;
            if (j > i + 1) {
                pushParam(Number(sql.slice(i + 1, j)) - 1);
            } else {
                pushParam(seq++);
            }
            i = j;
        } else if (named && (ch === '$' || ch === ':' || ch === '@') && /[A-Za-z_]/.test(next || '') && sql[i - 1] !== ':') {
            let j = i + 1;
            while (j < n && /[A-Za-z0-9_]/.test(sql[j])) j++;
            const key = sql.slice(i, j);
            pushParam(key);
            i = j;
        } else {
            out += ch;
            i++;
        }
    }
    return { text: out, literals, placeholders };
}

function unmask(text, ctx) {
    let res = text.replace(new RegExp(`${MASK_L}(\\d+)${MASK_L}`, 'g'), (_, k) => {
        const lit = ctx.literals[Number(k)];
        if (lit.kind === 'str' || lit.kind === 'comment' || lit.kind === 'raw') return lit.text;
        if (lit.kind === 'dqstr') return `'${lit.text.replace(/'/g, "''")}'`;
        return `"${lit.text.replace(/"/g, '""')}"`; // dq / ident → identifier PostgreSQL
    });
    // Penomoran placeholder sesuai urutan akhir.
    const order = [];
    const seen = new Map();
    res = res.replace(new RegExp(`${MASK_P}(\\d+)${MASK_P}`, 'g'), (_, k) => {
        const key = ctx.placeholders[Number(k)].index;
        if (!seen.has(key)) {
            order.push(key);
            seen.set(key, order.length);
        }
        return `$${seen.get(key)}`;
    });
    return { sql: res, order };
}

function litValue(ctx, expr) {
    const m = String(expr).trim().match(new RegExp(`^${MASK_L}(\\d+)${MASK_L}$`));
    if (!m) return null;
    const lit = ctx.literals[Number(m[1])];
    if (lit.kind === 'str') return lit.text.slice(1, -1).replace(/''/g, "'");
    if (lit.kind === 'dq' || lit.kind === 'dqstr') return lit.text;
    return null;
}

function addRaw(ctx, text) {
    ctx.literals.push({ kind: 'raw', text });
    return `${MASK_L}${ctx.literals.length - 1}${MASK_L}`;
}

// ---------------------------------------------------------------------------
// 2. Utilitas parsing pada teks ter-mask
// ---------------------------------------------------------------------------

function findClose(text, openIdx) {
    let depth = 0;
    for (let i = openIdx; i < text.length; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')') {
            depth--;
            if (depth === 0) return i;
        }
    }
    return -1;
}

function splitArgs(inner) {
    const args = [];
    let depth = 0;
    let cur = '';
    for (const ch of inner) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (ch === ',' && depth === 0) {
            args.push(cur);
            cur = '';
        } else cur += ch;
    }
    if (cur.trim() !== '' || args.length) args.push(cur);
    return args.map((a) => a.trim());
}

/**
 * Rewrite pemanggilan fungsi: rewriter(nameLower, args) → string pengganti atau null (biarkan).
 * Argumen ditransformasi rekursif lebih dulu (inner-first).
 */
function rewriteCalls(text, names, rewriter) {
    const re = new RegExp(`\\b(${names.join('|')})\\s*\\(`, 'gi');
    let out = '';
    let pos = 0;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
        // Jangan sentuh "x.date(" atau nama kolom bertitik
        if (m.index > 0 && /[A-Za-z0-9_.$]/.test(text[m.index - 1])) continue;
        const open = m.index + m[0].length - 1;
        const close = findClose(text, open);
        if (close === -1) break;
        const inner = text.slice(open + 1, close);
        const args = splitArgs(inner).map((a) => rewriteCalls(a, names, rewriter));
        const replacement = rewriter(m[1].toLowerCase(), args);
        if (replacement == null) {
            out += text.slice(pos, open + 1) + args.join(', ') + ')';
        } else {
            out += text.slice(pos, m.index) + replacement;
        }
        pos = close + 1;
        re.lastIndex = close + 1;
    }
    return out + text.slice(pos);
}

// ---------------------------------------------------------------------------
// 3. Fungsi tanggal SQLite
// ---------------------------------------------------------------------------

const UNIT_RE = /^\s*([+-]?\s*\d+(?:\.\d+)?)\s*(second|minute|hour|day|month|year)s?\s*$/i;

function dateBase(ctx, arg, mods) {
    const v = litValue(ctx, arg);
    if (mods.some((m) => (litValue(ctx, m) || '').toLowerCase() === 'unixepoch')) {
        return `to_timestamp(${arg})`;
    }
    if (v !== null && v.toLowerCase() === 'now') return 'now()';
    return `(${arg})::timestamptz`;
}

function applyModifiers(ctx, expr, mods, sql) {
    let e = expr;
    for (const m of mods) {
        const v = litValue(ctx, m);
        if (v === null) {
            // Modifier dinamis, mis. '-' || ? || ' days'
            e = `(${e} + (${m})::interval)`;
            continue;
        }
        const lv = v.trim().toLowerCase();
        if (UNIT_RE.test(v)) {
            e = `(${e} + interval '${v.replace(/\s+/g, ' ').trim()}')`;
        } else if (lv === 'start of month') e = `date_trunc('month', ${e})`;
        else if (lv === 'start of day') e = `date_trunc('day', ${e})`;
        else if (lv === 'start of year') e = `date_trunc('year', ${e})`;
        else if (lv === 'localtime') e = `(${e} + ${LOCAL_TZ_OFFSET})`;
        else if (lv === 'utc') e = `(${e} - ${LOCAL_TZ_OFFSET})`;
        else if (lv === 'unixepoch') { /* sudah ditangani di dateBase */ }
        else throw new SqlTranslateError(`Modifier tanggal SQLite tidak didukung: '${v}'`, sql);
    }
    return e;
}

const STRFTIME_MAP = { Y: 'YYYY', m: 'MM', d: 'DD', H: 'HH24', M: 'MI', S: 'SS', j: 'DDD', W: 'WW', f: 'SS.MS', '%': '%' };

function strftimeToChar(fmt, expr, sql) {
    if (fmt === '%s') return `(EXTRACT(EPOCH FROM ${expr})::bigint)`;
    if (fmt === '%w') return `((EXTRACT(DOW FROM ${expr})::int)::text)`;
    let out = '';
    let literal = '';
    const flush = () => {
        if (literal) {
            out += /^[-: /.,]+$/.test(literal) ? literal : `"${literal}"`;
            literal = '';
        }
    };
    for (let i = 0; i < fmt.length; i++) {
        if (fmt[i] === '%') {
            const code = fmt[i + 1];
            if (!STRFTIME_MAP[code]) throw new SqlTranslateError(`Format strftime tidak didukung: %${code}`, sql);
            flush();
            out += STRFTIME_MAP[code];
            i++;
        } else literal += fmt[i];
    }
    flush();
    return `to_char(${expr}, '${out}')`;
}

// ---------------------------------------------------------------------------
// 4. PRAGMA & sqlite_master
// ---------------------------------------------------------------------------

const SCHEMAS_SQL = "('public','logs','gis')";

function sqliteMasterSubquery() {
    // id = padanan rowid sqlite_master (urutan tidak bermakna di PostgreSQL)
    return `(SELECT row_number() OVER () AS id, m.* FROM (SELECT 'table'::text AS type, c.relname::text AS name, c.relname::text AS tbl_name, 0 AS rootpage, NULL::text AS sql
  FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
  WHERE c.relkind IN ('r','p') AND ns.nspname IN ${SCHEMAS_SQL}
UNION ALL
SELECT 'index'::text, i.indexname::text, i.tablename::text, 0, i.indexdef::text
  FROM pg_indexes i WHERE i.schemaname IN ${SCHEMAS_SQL}
UNION ALL
SELECT 'trigger'::text, t.tgname::text, c.relname::text, 0, NULL::text
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
  WHERE NOT t.tgisinternal AND ns.nspname IN ${SCHEMAS_SQL}) m)`;
}

function pragmaTableInfo(table) {
    const [schema, name] = table.includes('.') ? table.split('.') : [null, table];
    const sch = schema ? `'${schema === 'logs_db' ? 'logs' : schema}'` : 'NULL';
    const t = name.replace(/'/g, "''");
    return `SELECT (a.attnum - 1)::int AS cid, a.attname::text AS name,
  upper(format_type(a.atttypid, a.atttypmod))::text AS type,
  (CASE WHEN a.attnotnull THEN 1 ELSE 0 END)::int AS notnull,
  pg_get_expr(d.adbin, d.adrelid)::text AS dflt_value,
  COALESCE((SELECT array_position(con.conkey, a.attnum) FROM pg_constraint con
            WHERE con.conrelid = c.oid AND con.contype = 'p'), 0)::int AS pk
FROM pg_attribute a
JOIN pg_class c ON c.oid = a.attrelid
JOIN pg_namespace ns ON ns.oid = c.relnamespace
LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE c.relname = '${t}' AND a.attnum > 0 AND NOT a.attisdropped
  AND ns.nspname = COALESCE(${sch}, (SELECT n2.nspname FROM pg_class c2 JOIN pg_namespace n2 ON n2.oid = c2.relnamespace
       WHERE c2.relname = '${t}' AND n2.nspname IN ${SCHEMAS_SQL}
       ORDER BY array_position(ARRAY['public','gis','logs'], n2.nspname::text) LIMIT 1))
ORDER BY a.attnum`;
}

function pragmaIndexList(table) {
    const name = table.split('.').pop().replace(/'/g, "''");
    return `SELECT (row_number() OVER () - 1)::int AS seq, ic.relname::text AS name,
  (CASE WHEN ix.indisunique THEN 1 ELSE 0 END)::int AS "unique",
  (CASE WHEN ix.indisprimary THEN 'pk' ELSE 'c' END)::text AS origin, 0 AS partial
FROM pg_index ix JOIN pg_class ic ON ic.oid = ix.indexrelid JOIN pg_class tc ON tc.oid = ix.indrelid
WHERE tc.relname = '${name}'`;
}

function translatePragma(text, ctx, sql) {
    const m = text.match(/^\s*PRAGMA\s+(?:(\w+)\.)?(\w+)\s*(?:\(\s*([^)]*?)\s*\)|=\s*(.+?))?\s*;?\s*$/i);
    if (!m) throw new SqlTranslateError('PRAGMA tidak dikenali', sql);
    const name = m[2].toLowerCase();
    let arg = m[3] || '';
    const lv = litValue(ctx, arg);
    if (lv !== null) arg = lv;
    if (/^\u0002\d+\u0002$/.test(arg)) arg = ctx.literals[Number(arg.slice(1, -1))].text;
    if (m[1] && m[1] !== 'main') arg = `${m[1]}.${arg}`;
    if (name === 'table_info' || name === 'table_xinfo') return { sql: pragmaTableInfo(arg) };
    if (name === 'index_list') return { sql: pragmaIndexList(arg) };
    if (name === 'foreign_key_list') {
        return { sql: 'SELECT NULL::int AS id, NULL::int AS seq, NULL::text AS "table", NULL::text AS "from", NULL::text AS "to" WHERE false' };
    }
    // PRAGMA yang hasilnya dibaca kode (health check, deteksi logs_db, ukuran DB) → padanan PostgreSQL.
    const isSet = m[4] !== undefined;
    if (!isSet && (name === 'quick_check' || name === 'integrity_check')) {
        // PostgreSQL tidak punya pemeriksaan halaman setara; koneksi + katalog yang terbaca dianggap sehat.
        return { sql: `SELECT CASE WHEN count(*) > 0 THEN 'ok' ELSE 'no tables' END AS ${name} FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ${SCHEMAS_SQL} AND c.relkind = 'r'` };
    }
    if (!isSet && name === 'journal_mode') return { sql: "SELECT 'wal' AS journal_mode" };
    if (!isSet && name === 'page_size') return { sql: "SELECT current_setting('block_size')::int AS page_size" };
    if (!isSet && name === 'page_count') return { sql: "SELECT (pg_database_size(current_database()) / current_setting('block_size')::int)::bigint AS page_count" };
    if (!isSet && name === 'freelist_count') return { sql: 'SELECT 0 AS freelist_count' };
    if (name === 'database_list') {
        // schema logs = database ter-ATTACH "logs_db" di SQLite; prefix logs_db. diterjemahkan ke logs.
        return { sql: "SELECT 0 AS seq, 'main' AS name, '' AS file UNION ALL SELECT 2, 'logs_db', ''" };
    }
    // PRAGMA pengaturan koneksi SQLite (journal_mode=, foreign_keys, busy_timeout, ...): tidak relevan di PostgreSQL.
    return { sql: null, skipped: `PRAGMA ${name}` };
}

// ---------------------------------------------------------------------------
// 5. Translasi utama
// ---------------------------------------------------------------------------

const DATE_FUNCS = ['datetime', 'date', 'time', 'julianday', 'strftime', 'ifnull', 'group_concat', 'instr', 'round', 'max', 'min', 'iif',
    'substr', 'substring', 'length', 'lower', 'upper', 'trim', 'printf'];
// SQLite memperlakukan argumen fungsi string secara dinamis (substr(tanggal,1,7), length(123));
// PostgreSQL butuh TEXT eksplisit. CAST(teks AS TEXT) tidak berbiaya.
const asText = (e, ctx) => {
    const col = ctx && resolveColumn(ctx, e);
    if (col && col.type === 'timestamp with time zone') return `to_char(${e} AT TIME ZONE 'UTC', '${TEXT_FORMATS[col.format] || TEXT_FORMATS.space}')`;
    return `CAST(${e} AS TEXT)`;
};
// Representasi teks kolom timestamptz = string asli SQLite (lihat konvensi fmt di schemaMetadata).
const TEXT_FORMATS = {
    space: 'YYYY-MM-DD HH24:MI:SS',
    iso: 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"',
    minute: 'YYYY-MM-DD"T"HH24:MI',
    date: 'YYYY-MM-DD',
};
const NOT_ALIAS = new Set(['WHERE', 'ON', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'FULL', 'CROSS', 'JOIN', 'GROUP', 'ORDER', 'LIMIT', 'HAVING', 'UNION', 'SET', 'USING', 'NATURAL', 'VALUES', 'OFFSET', 'WINDOW', 'RETURNING']);

/** Tabel yang dirujuk statement (FROM/JOIN/UPDATE/INTO) beserta alias-nya; dihitung sekali per translate. */
function queryTables(ctx) {
    if (ctx.tablesCache) return ctx.tablesCache;
    const map = new Map(); // alias(lowercase) → table meta
    const list = [];
    if (ctx.meta) {
        const re = /\b(?:FROM|JOIN|UPDATE|INTO)\s+([A-Za-z_][\w.]*)(?:\s+(?:AS\s+)?([A-Za-z_]\w*))?/gi;
        let m;
        while ((m = re.exec(ctx.text))) {
            const t = ctx.meta.getTable(m[1]);
            if (!t) continue;
            list.push(t);
            map.set(m[1].replace(/^\w+\./, '').toLowerCase(), t);
            if (m[2] && !NOT_ALIAS.has(m[2].toUpperCase())) map.set(m[2].toLowerCase(), t);
        }
    }
    ctx.tablesCache = { map, list };
    return ctx.tablesCache;
}

/** Tipe & format kolom untuk ekspresi `kolom` / `alias.kolom`; null bila tidak pasti. */
function resolveColumn(ctx, expr) {
    const m = String(expr).trim().match(/^(?:([A-Za-z_]\w*)\.)?([A-Za-z_]\w*)$/);
    if (!m || !ctx.meta || !ctx.meta.getTable) return null;
    const { map, list } = queryTables(ctx);
    const col = m[2].toLowerCase();
    const candidates = m[1] ? [map.get(m[1].toLowerCase())].filter(Boolean) : list.filter((t) => t.types && t.types[col]);
    const found = candidates.filter((t) => t.types && t.types[col]);
    if (!found.length) return null;
    const type = found[0].types[col];
    const format = found[0].formats ? found[0].formats[col] : undefined;
    if (found.some((t) => t.types[col] !== type || (t.formats && t.formats[col]) !== format)) return null;
    return { type, format };
}

const LIKE_LEFT_KEYWORDS = new Set(['NOT', 'AND', 'OR', 'WHERE', 'ON', 'WHEN', 'THEN', 'ELSE', 'CASE', 'HAVING', 'SELECT', 'NULL', 'IS', 'ESCAPE']);

function rewriteFunctions(text, ctx, sql) {
    return rewriteCalls(text, DATE_FUNCS, (name, args) => {
        switch (name) {
            case 'datetime': {
                if (!args.length) return null;
                return applyModifiers(ctx, dateBase(ctx, args[0], args.slice(1)), args.slice(1), sql);
            }
            case 'date': {
                if (!args.length) return null;
                return `(${applyModifiers(ctx, dateBase(ctx, args[0], args.slice(1)), args.slice(1), sql)})::date`;
            }
            case 'time': {
                if (!args.length) return null;
                return `to_char(${applyModifiers(ctx, dateBase(ctx, args[0], args.slice(1)), args.slice(1), sql)}, 'HH24:MI:SS')`;
            }
            case 'julianday': {
                const e = applyModifiers(ctx, dateBase(ctx, args[0], args.slice(1)), args.slice(1), sql);
                return `(EXTRACT(EPOCH FROM ${e}) / 86400.0 + 2440587.5)`;
            }
            case 'strftime': {
                const fmt = litValue(ctx, args[0]);
                if (fmt === null) throw new SqlTranslateError('strftime dengan format dinamis tidak didukung', sql);
                const e = applyModifiers(ctx, dateBase(ctx, args[1] !== undefined ? args[1] : addRaw(ctx, "'now'"), args.slice(2)), args.slice(2), sql);
                return strftimeToChar(fmt, e, sql);
            }
            case 'ifnull':
                return `COALESCE(${args.join(', ')})`;
            case 'group_concat': {
                let first = args[0];
                let distinct = '';
                const dm = first.match(/^DISTINCT\s+([\s\S]+)$/i);
                if (dm) { distinct = 'DISTINCT '; first = dm[1]; }
                const sep = args[1] !== undefined ? args[1] : addRaw(ctx, "','");
                return `string_agg(${distinct}CAST(${first} AS TEXT), ${sep})`;
            }
            case 'instr':
                return args.length === 2 ? `strpos(${asText(args[0], ctx)}, ${asText(args[1], ctx)})` : null;
            case 'substr':
            case 'substring':
                // substring(x FROM n) (sintaks SQL standar) tidak punya koma → biarkan
                return args.length >= 2 && args.length <= 3 ? `substr(${[asText(args[0], ctx), ...args.slice(1)].join(', ')})` : null;
            case 'length':
            case 'lower':
            case 'upper':
                return args.length === 1 ? `${name}(${asText(args[0], ctx)})` : null;
            case 'trim':
                return args.length >= 1 && args.length <= 2 && !/\b(LEADING|TRAILING|BOTH|FROM)\b/i.test(args[0]) ? `trim(${[asText(args[0], ctx), ...args.slice(1)].join(', ')})` : null;
            case 'round':
                return args.length === 2 ? `round(CAST(${args[0]} AS NUMERIC), ${args[1]})` : null;
            case 'max':
                return args.length >= 2 ? `GREATEST(${args.join(', ')})` : null;
            case 'min':
                return args.length >= 2 ? `LEAST(${args.join(', ')})` : null;
            case 'iif':
                return args.length === 3 ? `(CASE WHEN ${args[0]} THEN ${args[1]} ELSE ${args[2]} END)` : null;
            case 'printf': {
                // Pola yang dipakai kode: printf('%0Nd', x) → lpad, printf('%d'|'%s', x) → teks. Format lain: error jelas.
                const fmt = litValue(ctx, args[0]);
                if (args.length !== 2 || fmt === null) throw new SqlTranslateError('printf hanya didukung untuk satu argumen dengan format literal', sql);
                const pad = String(fmt).match(/^%0(\d+)d$/);
                if (pad) return `lpad(CAST(CAST(${args[1]} AS BIGINT) AS TEXT), ${Number(pad[1])}, '0')`;
                if (fmt === '%d') return `CAST(CAST(${args[1]} AS BIGINT) AS TEXT)`;
                if (fmt === '%s') return `CAST(${args[1]} AS TEXT)`;
                throw new SqlTranslateError(`printf format '${fmt}' tidak didukung`, sql);
            }
            default:
                return null;
        }
    });
}

/**
 * SQLite mempertahankan huruf besar-kecil alias (`AS totalCount` → row.totalCount); PostgreSQL melipat
 * identifier tanpa kutip menjadi huruf kecil (row.totalcount). Alias campuran huruf besar-kecil dan alias
 * ber-kutip tunggal (`AS 'total'`) dikutip ganda, termasuk setiap rujukan dengan ejaan yang sama
 * (ORDER BY totalCount, sub.totalCount). Skema tidak punya nama campuran sehingga aman.
 */
function preserveAliasCase(text, ctx) {
    text = text.replace(new RegExp(`\\bAS(\\s+)${MASK_L}(\\d+)${MASK_L}`, 'gi'), (all, sp, k) => {
        const lit = ctx.literals[Number(k)];
        if (!lit || lit.kind !== 'str') return all;
        return `AS${sp}${addRaw(ctx, `"${lit.text.slice(1, -1).replace(/''/g, "'").replace(/"/g, '""')}"`)}`;
    });
    const names = new Set();
    text.replace(/\bAS\s+([A-Za-z_]\w*)\b(?!\s*\()/gi, (all, id) => {
        if (/[a-z]/.test(id) && /[A-Z]/.test(id)) names.add(id);
        return all;
    });
    if (!names.size) return text;
    const re = new RegExp(`(^|[^\\w$"])(${[...names].join('|')})\\b(?!\\s*\\()`, 'g');
    return text.replace(re, (all, pre, id) => `${pre}"${id}"`);
}

/** Ubah "teks" ber-double-quote menjadi string literal bila jelas dipakai sebagai nilai (perilaku longgar SQLite). */
function fixDoubleQuotedStrings(text, ctx) {
    // IN ("a", "b") → seluruh elemen dq adalah nilai
    text.replace(new RegExp(`\\bIN\\s*\\(((?:\\s*${MASK_L}\\d+${MASK_L}\\s*,?)+)\\)`, 'gi'), (all, inner) => {
        for (const mm of inner.matchAll(new RegExp(`${MASK_L}(\\d+)${MASK_L}`, 'g'))) {
            const lit = ctx.literals[Number(mm[1])];
            if (lit.kind === 'dq') lit.kind = 'dqstr';
        }
        return all;
    });
    return text.replace(new RegExp(`((?:=|!=|<>|<=|>=|<|>|\\bI?LIKE|\\bTHEN|\\bELSE|\\bWHEN|\\bIN\\s*\\(|,)\\s*)${MASK_L}(\\d+)${MASK_L}`, 'gi'), (all, pre, k) => {
        const lit = ctx.literals[Number(k)];
        if (lit.kind !== 'dq') return all;
        // Pada konteks "," hanya ubah bila isi jelas bukan identifier (ada spasi/karakter non-identifier)
        if (pre.trim() === ',' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(lit.text)) return all;
        lit.kind = 'dqstr';
        return all;
    });
}

function translateDdl(text) {
    let t = text;
    t = t.replace(/\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/gi, 'BIGSERIAL PRIMARY KEY');
    t = t.replace(/\bINTEGER\s+PRIMARY\s+KEY\b/gi, 'BIGSERIAL PRIMARY KEY');
    t = t.replace(/\bAUTOINCREMENT\b/gi, '');
    t = t.replace(/\bDATETIME\b/gi, 'TIMESTAMPTZ');
    t = t.replace(/\bBLOB\b/gi, 'BYTEA');
    t = t.replace(/\bBOOLEAN\b/gi, 'SMALLINT');
    t = t.replace(/\bREAL\b/gi, 'DOUBLE PRECISION');
    t = t.replace(/\bWITHOUT\s+ROWID\b/gi, '');
    t = t.replace(/\bADD\s+COLUMN\s+(?!IF\s+NOT\s+EXISTS)/gi, 'ADD COLUMN IF NOT EXISTS ');
    return t;
}

function tableFromInsert(text, ctx) {
    const m = text.match(new RegExp(`^\\s*INSERT\\s+INTO\\s+((?:[A-Za-z_][\\w]*\\.)?(?:[A-Za-z_][\\w]*|${MASK_L}\\d+${MASK_L}))`, 'i'));
    if (!m) return null;
    let name = m[1];
    name = name.replace(new RegExp(`${MASK_L}(\\d+)${MASK_L}`), (_, k) => ctx.literals[Number(k)].text);
    return name.replace(/^(main|logs_db|logs|gis|public)\./i, '').toLowerCase();
}

function insertColumns(text, ctx) {
    const m = text.match(/^\s*INSERT\s+INTO\s+\S+\s*\(/i);
    if (!m) return null;
    const open = m[0].length - 1;
    const close = findClose(text, open);
    if (close === -1) return null;
    return splitArgs(text.slice(open + 1, close)).map((c) => {
        const lv = c.match(new RegExp(`^${MASK_L}(\\d+)${MASK_L}$`));
        return (lv ? ctx.literals[Number(lv[1])].text : c).toLowerCase();
    });
}

/** Sisipkan klausa sebelum RETURNING / ';' akhir. */
function appendClause(text, clause) {
    const r = text.match(/\bRETURNING\b[\s\S]*$/i);
    const base = r ? text.slice(0, r.index) : text.replace(/;\s*$/, '');
    const tail = r ? ' ' + r[0] : '';
    return `${base.replace(/\s+$/, '')} ${clause}${tail}`;
}

/**
 * @param {string} sql
 * @param {Array|Object} params
 * @param {Object} [opts]
 * @param {Object} [opts.metadata]  provider metadata tabel (schemaMetadata)
 * @param {boolean} [opts.returningId]  tambahkan RETURNING id pada INSERT bila tabel punya kolom id
 * @returns {{ sql: string|null, params: Array, skipped?: string, native?: boolean, isInsert?: boolean, table?: string|null, returningId?: boolean }}
 */
function translate(sql, params = [], opts = {}) {
    if (typeof sql !== 'string') throw new SqlTranslateError('SQL harus berupa string', String(sql));
    // Komentar pembuka (file .sql legacy: "-- tabel FCM\nCREATE TABLE ...") tidak boleh menyembunyikan jenis statement
    sql = stripLeadingComments(sql);
    if (!sql) return { sql: null, params: [], skipped: 'komentar/kosong' };
    const meta = opts.metadata || null;
    const ctx = mask(sql, params);
    ctx.meta = meta;
    let text = ctx.text;

    const hasQ = ctx.placeholders.length > 0;
    if (!hasQ && /\$\d+/.test(text) && !opts.forceTranslate) {
        return { sql, params: normalizeParams(Array.isArray(params) ? params : []), native: true };
    }

    const head = text.trim().toUpperCase();

    // Statement khusus SQLite tanpa padanan → di-skip (no-op)
    if (/^PRAGMA\b/.test(head)) {
        const p = translatePragma(text, ctx, sql);
        if (p.sql === null) return { sql: null, params: [], skipped: p.skipped };
        return { sql: p.sql, params: [] };
    }
    if (/^(ATTACH|DETACH)\b/.test(head)) return { sql: null, params: [], skipped: 'ATTACH/DETACH' };
    if (/^CREATE\s+(TEMP\s+|TEMPORARY\s+)?TRIGGER\b/.test(head)) return { sql: null, params: [], skipped: 'CREATE TRIGGER (dikelola migrasi PostgreSQL)' };
    if (/^DROP\s+TRIGGER\b/.test(head)) return { sql: null, params: [], skipped: 'DROP TRIGGER (dikelola migrasi PostgreSQL)' };
    if (/^(VACUUM|REINDEX)\b/.test(head)) return { sql: null, params: [], skipped: head.split(/\s+/)[0] };
    if (/^CREATE\s+VIRTUAL\s+TABLE\b/.test(head)) return { sql: null, params: [], skipped: 'CREATE VIRTUAL TABLE' };

    text = fixDoubleQuotedStrings(text, ctx);

    // Transaksi
    text = text.replace(/^\s*BEGIN\s+(IMMEDIATE|EXCLUSIVE|DEFERRED)(\s+TRANSACTION)?/i, 'BEGIN');
    text = text.replace(/^\s*END(\s+TRANSACTION)?\s*;?\s*$/i, 'COMMIT');

    // DDL
    if (/^(CREATE|ALTER)\b/.test(head)) text = translateDdl(text);
    if (/^CREATE\s+(UNIQUE\s+)?INDEX\b/.test(head)) {
        text = text.replace(/^(\s*CREATE\s+(?:UNIQUE\s+)?INDEX\s+)(?!IF\s+NOT\s+EXISTS)/i, '$1IF NOT EXISTS ');
    }

    // Prefix database
    text = text.replace(/\blogs_db\./gi, 'logs.');
    text = text.replace(/\bmain\.(?=[A-Za-z_])/gi, '');

    // rowid implisit SQLite = kolom id (INTEGER PRIMARY KEY) pada skema hasil migrasi
    text = text.replace(/(^|[^\w$."])rowid\b/gi, '$1id');
    // dbstat (ukuran per tabel) → ukuran relasi PostgreSQL
    text = text.replace(/\bFROM\s+dbstat\b/gi, () => `FROM ${addRaw(ctx, `(SELECT c.relname::text AS name, pg_total_relation_size(c.oid) AS pgsize FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ${SCHEMAS_SQL} AND c.relkind = 'r') AS dbstat`)}`);

    // sqlite_master
    text = text.replace(/\b(?:logs\.)?sqlite_(?:master|schema)\b/gi, () => addRaw(ctx, `${sqliteMasterSubquery()} AS sqlite_master`));

    // Operator & kolasi
    text = text.replace(/==/g, '=');
    text = text.replace(/\s+COLLATE\s+NOCASE\b/gi, '');
    // LIKE di SQLite bekerja pada nilai apa pun (join_date LIKE '2026-12-%'); di PostgreSQL operand kiri
    // harus TEXT. Kolom polos dibungkus CAST(... AS TEXT) — tanpa biaya untuk kolom TEXT.
    text = text.replace(/(^|[^\w.$])([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)(\s+)((?:NOT\s+)?LIKE)\b/gi, (all, pre, ident, sp, op) =>
        LIKE_LEFT_KEYWORDS.has(ident.toUpperCase()) ? all : `${pre}${asText(ident, ctx)}${sp}${op}`);
    text = text.replace(/\bNOT\s+LIKE\b/gi, 'NOT ILIKE');
    text = text.replace(/(^|[^A-Za-z0-9_])LIKE\b/gi, (all, pre) => (/NOT\s*$/i.test(pre) ? all : `${pre}ILIKE`));
    text = text.replace(/\bAS\s+REAL\b/gi, 'AS DOUBLE PRECISION');
    // Perbandingan dengan string kosong (stale_since = '') pada kolom non-teks: SQLite membandingkan apa saja,
    // PostgreSQL gagal mem-parse '' sebagai timestamp/angka. Hanya dalam konteks kondisi (bukan SET a = '').
    text = text.replace(new RegExp(`(\\b(?:WHERE|AND|OR|ON|WHEN|NOT|HAVING)\\s+|\\(\\s*)([A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)?)(\\s*(?:=|!=|<>)\\s*)(${MASK_L}(\\d+)${MASK_L})`, 'gi'),
        (all, pre, ident, op, lit, k) => (ctx.literals[Number(k)].text === "''" && !LIKE_LEFT_KEYWORDS.has(ident.toUpperCase()) ? `${pre}${asText(ident, ctx)}${op}${lit}` : all));

    // Fungsi
    text = rewriteFunctions(text, ctx, sql);

    text = preserveAliasCase(text, ctx);

    // INSERT OR IGNORE / REPLACE
    let isInsert = /^\s*(INSERT|REPLACE)\b/i.test(text);
    let conflictMode = null;
    text = text.replace(/^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i, () => { conflictMode = 'ignore'; return 'INSERT INTO'; });
    text = text.replace(/^\s*(?:INSERT\s+OR\s+REPLACE|REPLACE)\s+INTO\b/i, () => { conflictMode = 'replace'; return 'INSERT INTO'; });
    if (/^\s*INSERT\s+OR\s+(ROLLBACK|ABORT|FAIL)\s+INTO\b/i.test(text)) {
        text = text.replace(/^\s*INSERT\s+OR\s+\w+\s+INTO\b/i, 'INSERT INTO');
    }

    const table = isInsert ? tableFromInsert(text, ctx) : null;
    const tmeta = table && meta ? meta.getTable(table) : null;

    if (conflictMode === 'ignore') {
        text = appendClause(text, 'ON CONFLICT DO NOTHING');
    } else if (conflictMode === 'replace') {
        const cols = insertColumns(text, ctx);
        if (!cols) throw new SqlTranslateError('INSERT OR REPLACE tanpa daftar kolom tidak didukung', sql);
        if (!tmeta) throw new SqlTranslateError(`INSERT OR REPLACE: metadata tabel '${table}' tidak tersedia`, sql);
        const target = meta.pickConflictTarget(table, cols);
        if (!target) throw new SqlTranslateError(`INSERT OR REPLACE: tidak ada PK/UNIQUE '${table}' yang tercakup kolom (${cols.join(',')})`, sql);
        const updates = cols.filter((c) => !target.includes(c) && c !== 'tenant_id');
        const clause = updates.length
            ? `ON CONFLICT (${target.join(', ')}) DO UPDATE SET ${updates.map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`).join(', ')}`
            : `ON CONFLICT (${target.join(', ')}) DO NOTHING`;
        text = appendClause(text, clause);
    }

    // ON CONFLICT(kolom) pada tabel tenant → sertakan tenant_id
    if (isInsert && tmeta && tmeta.tenantScoped) {
        text = text.replace(/\bON\s+CONFLICT\s*\(([^)]*)\)/i, (all, colsRaw) => {
            const cols = colsRaw.split(',').map((c) => c.trim().replace(new RegExp(`^${MASK_L}(\\d+)${MASK_L}$`), (_, k) => ctx.literals[Number(k)].text).toLowerCase());
            if (cols.includes('tenant_id')) return all;
            return `ON CONFLICT (tenant_id, ${colsRaw.trim()})`;
        });
    }

    let returningId = false;
    if (isInsert && opts.returningId && tmeta && tmeta.hasId && !/\bRETURNING\b/i.test(text)) {
        text = appendClause(text, 'RETURNING id');
        returningId = true;
    }

    const { sql: finalSql, order } = unmask(text, ctx);
    let finalParams;
    if (Array.isArray(params)) {
        finalParams = order.map((k) => params[k]);
    } else if (params && typeof params === 'object') {
        finalParams = order.map((k) => {
            if (typeof k === 'number') return undefined;
            if (k in params) return params[k];
            const bare = k.slice(1);
            return params[bare];
        });
    } else {
        finalParams = [];
    }
    return { sql: finalSql, params: normalizeParams(finalParams), isInsert, table, returningId };
}

function stripLeadingComments(sql) {
    let s = sql;
    for (;;) {
        const t = s.replace(/^\s+/, '');
        if (t.startsWith('--')) {
            const nl = t.indexOf('\n');
            s = nl === -1 ? '' : t.slice(nl + 1);
        } else if (t.startsWith('/*')) {
            const end = t.indexOf('*/');
            s = end === -1 ? '' : t.slice(end + 2);
        } else {
            return t;
        }
    }
}

function quoteIdent(name) {
    return /^[a-z_][a-z0-9_]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

/** Samakan perilaku binding node-sqlite3: undefined → null, boolean → 1/0. */
function normalizeParams(params) {
    return params.map((p) => {
        if (p === undefined) return null;
        if (p === true) return 1;
        if (p === false) return 0;
        return p;
    });
}

/** Pecah string multi-statement (untuk db.exec) dengan menghormati literal & komentar. */
function splitStatements(sql) {
    const ctx = mask(sql, []);
    const parts = [];
    let cur = '';
    let depthBeginEnd = 0;
    const tokens = ctx.text.split(/(;)/);
    for (const tok of tokens) {
        if (tok === ';' && depthBeginEnd === 0) {
            if (cur.trim()) parts.push(cur);
            cur = '';
            continue;
        }
        // Body trigger SQLite (BEGIN ... END) mengandung ';'
        if (/\bCREATE\s+(TEMP\s+)?TRIGGER\b/i.test(cur + tok) && /\bBEGIN\b/i.test(tok)) depthBeginEnd++;
        if (depthBeginEnd > 0 && /\bEND\s*$/i.test(tok.trim())) depthBeginEnd = 0;
        cur += tok;
    }
    if (cur.trim()) parts.push(cur);
    return parts.map((p) => unmaskRaw(p, ctx).trim()).filter(Boolean);
}

function unmaskRaw(text, ctx) {
    return text
        .replace(new RegExp(`${MASK_L}(\\d+)${MASK_L}`, 'g'), (_, k) => {
            const lit = ctx.literals[Number(k)];
            if (lit.kind === 'str' || lit.kind === 'comment') return lit.text;
            if (lit.kind === 'ident') return '`' + lit.text + '`';
            return `"${lit.text.replace(/"/g, '""')}"`;
        })
        .replace(new RegExp(`${MASK_P}(\\d+)${MASK_P}`, 'g'), '?');
}

module.exports = { translate, splitStatements, normalizeParams, SqlTranslateError, _internal: { mask, strftimeToChar } };
