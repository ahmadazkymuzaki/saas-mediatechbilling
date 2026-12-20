// Tanggal jatuh tempo dan periode tagihan bulanan. Memakai tanggal lokal server: toISOString()
// mengubah ke UTC, sehingga di WIB tanggalnya mundur sehari.
const pad = (n) => String(n).padStart(2, '0');
const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** month berbasis 0 seperti Date. */
function billingPeriod(year, month, billingDay) {
    const first = new Date(year, month, 1);
    const day = Math.min(Math.max(parseInt(billingDay, 10) || 15, 1), 28);
    return {
        start: localDate(first),
        end: localDate(new Date(year, month + 1, 0)),
        dueDate: localDate(new Date(year, month, day)),
        note: `Tagihan bulanan ${first.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}`,
        // Tagihan lama bertanggal 1 tersimpan di hari terakhir bulan sebelumnya; dikenali lewat catatannya
        // supaya periode yang sama tidak ditagih dua kali.
        legacyDate: localDate(new Date(year, month, 0)),
    };
}

/**
 * Waktu sekarang sebagai WIB-naif 'YYYY-MM-DD HH:MM:SS' — konvensi yang sama dengan datetime('now', '+7 hours')
 * di SQL. Dipakai untuk kolom berkonvensi WIB (mis. invoices.payment_date) agar tidak bercampur dengan ISO-UTC.
 * Tidak bergantung pada zona waktu server.
 */
const nowWibSql = (now = Date.now()) => new Date(now + 7 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');

module.exports = { billingPeriod, localDate, nowWibSql };
