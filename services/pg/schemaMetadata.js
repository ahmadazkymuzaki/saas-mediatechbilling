'use strict';

/**
 * Metadata skema PostgreSQL (dibaca dari katalog) untuk translator & shim:
 *  - apakah tabel punya kolom `id` (untuk RETURNING id → lastID)
 *  - apakah tabel tenant-scoped (punya kolom tenant_id)
 *  - daftar PK/UNIQUE (untuk INSERT OR REPLACE → ON CONFLICT)
 *  - format keluaran kolom timestamptz (COMMENT 'fmt:iso|date|minute|space')
 */

const SCHEMAS = ['public', 'gis', 'logs']; // urutan = search_path

class SchemaMetadata {
    constructor() {
        this.tables = new Map(); // nama → info (schema pertama di search_path menang)
        this.columnFormats = new Map(); // `${relid}:${attnum}` → fmt
        this.loadedAt = null;
    }

    async load(client) {
        const cols = await client.query(`
            SELECT ns.nspname AS schema, c.relname AS table, c.oid::int AS relid, a.attname AS column, a.attnum::int AS attnum,
                   format_type(a.atttypid, a.atttypmod) AS type, col_description(c.oid, a.attnum) AS comment
            FROM pg_attribute a
            JOIN pg_class c ON c.oid = a.attrelid
            JOIN pg_namespace ns ON ns.oid = c.relnamespace
            WHERE ns.nspname = ANY($1) AND c.relkind IN ('r','p') AND a.attnum > 0 AND NOT a.attisdropped
            ORDER BY c.relname, a.attnum`, [SCHEMAS]);
        const uniq = await client.query(`
            SELECT ns.nspname AS schema, tc.relname AS table, ix.indisprimary AS primary,
                   array_agg(a.attname::text ORDER BY k.ord) AS cols
            FROM pg_index ix
            JOIN pg_class tc ON tc.oid = ix.indrelid
            JOIN pg_namespace ns ON ns.oid = tc.relnamespace
            CROSS JOIN LATERAL unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
            JOIN pg_attribute a ON a.attrelid = tc.oid AND a.attnum = k.attnum
            WHERE ns.nspname = ANY($1) AND ix.indisunique AND ix.indpred IS NULL AND ix.indexprs IS NULL
            GROUP BY ns.nspname, tc.relname, ix.indexrelid, ix.indisprimary`, [SCHEMAS]);

        const bySchemaTable = new Map();
        for (const r of cols.rows) {
            const key = `${r.schema}.${r.table}`;
            if (!bySchemaTable.has(key)) {
                bySchemaTable.set(key, { schema: r.schema, name: r.table, relid: r.relid, columns: [], types: {}, formats: {}, uniques: [], hasId: false, tenantScoped: false });
            }
            const t = bySchemaTable.get(key);
            t.columns.push(r.column);
            t.types[r.column] = r.type;
            if (r.column === 'id') t.hasId = true;
            if (r.column === 'tenant_id') t.tenantScoped = true;
            const fm = r.comment && String(r.comment).match(/fmt:(iso|date|minute|space)/);
            if (fm) {
                this.columnFormats.set(`${r.relid}:${r.attnum}`, fm[1]);
                t.formats[r.column] = fm[1];
            }
        }
        for (const u of uniq.rows) {
            const t = bySchemaTable.get(`${u.schema}.${u.table}`);
            if (!t) continue;
            const entry = { primary: u.primary, cols: u.cols };
            if (u.primary) t.uniques.unshift(entry);
            else t.uniques.push(entry);
        }
        const tables = new Map();
        for (const schema of SCHEMAS) {
            for (const t of bySchemaTable.values()) {
                if (t.schema === schema && !tables.has(t.name)) tables.set(t.name, t);
            }
        }
        this.tables = tables;
        this.loadedAt = new Date();
        return this;
    }

    getTable(name) {
        if (!name) return null;
        return this.tables.get(String(name).replace(/^(public|gis|logs)\./i, '').toLowerCase()) || null;
    }

    /**
     * Pilih target ON CONFLICT untuk INSERT OR REPLACE: PK/UNIQUE pertama yang semua kolomnya
     * (selain tenant_id, yang terisi default) ada di daftar kolom INSERT.
     */
    pickConflictTarget(tableName, insertCols) {
        const t = this.getTable(tableName);
        if (!t) return null;
        const cols = new Set(insertCols.map((c) => c.toLowerCase()));
        for (const u of t.uniques) {
            const needed = u.cols.filter((c) => c !== 'tenant_id');
            if (needed.length && needed.every((c) => cols.has(c))) return u.cols;
        }
        return null;
    }

    columnFormat(relid, attnum) {
        return this.columnFormats.get(`${relid}:${attnum}`) || null;
    }
}

module.exports = { SchemaMetadata, SCHEMAS };
