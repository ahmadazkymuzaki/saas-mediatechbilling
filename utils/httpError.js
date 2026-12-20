'use strict';

/**
 * Error dengan status HTTP untuk lapisan service. Dipakai agar UPDATE/DELETE yang tidak mengenai baris apa pun
 * (ID tidak ada, atau milik tenant lain sehingga tersaring RLS) dijawab 404 — bukan "berhasil" palsu.
 */
function httpError(status, message, code) {
    return Object.assign(new Error(message), { status, code: code || (status === 404 ? 'NOT_FOUND' : 'HTTP_ERROR') });
}

/** Lempar 404 bila hasil dbRun tidak mengubah baris. */
function assertChanged(result, what) {
    if (!result || !result.changes) throw httpError(404, `${what} tidak ditemukan`);
    return result;
}

/** Status HTTP untuk error service: status eksplisit (404, 402 kuota, 400 validasi) atau 500. */
function statusOf(err) {
    const s = Number(err && err.status);
    return s >= 400 && s < 600 ? s : 500;
}

module.exports = { httpError, assertChanged, statusOf };
