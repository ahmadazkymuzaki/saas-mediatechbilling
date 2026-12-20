'use strict';

// Helper bersama test SaaS (bukan file test: tidak cocok dengan glob *.test.js).

/** Hapus tenant uji beserta seluruh barisnya di setiap tabel bertenant (koneksi owner). */
async function purgeTenants(client, ids) {
    await client.query('BEGIN');
    try {
        // Kunci baris tenant dulu: INSERT asinkron (mis. log event WA) yang masih berjalan menunggu kunci ini dan
        // gagal FK setelah tenant terhapus — tanpa ini baris bisa lolos di sela DELETE (replica melewati RESTRICT).
        await client.query('SELECT id FROM public.tenants WHERE id = ANY($1::uuid[]) FOR UPDATE', [ids]);
        await client.query("SET LOCAL session_replication_role = 'replica'"); // lewati FK antar tabel saat bersih-bersih
        const tables = await client.query(`SELECT c.table_schema, c.table_name FROM information_schema.columns c
            JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
            WHERE c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'
              AND c.table_schema IN ('public','gis','logs') AND c.table_name <> 'tenants'`);
        for (const r of tables.rows) {
            await client.query(`DELETE FROM "${r.table_schema}"."${r.table_name}" WHERE tenant_id = ANY($1::uuid[])`, [ids]);
        }
        await client.query('DELETE FROM public.tenants WHERE id = ANY($1::uuid[])', [ids]);
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    }
}

module.exports = { purgeTenants };
