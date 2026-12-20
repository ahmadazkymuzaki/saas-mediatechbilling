'use strict';

/**
 * Broadcast pesan dari platform ke owner ISP (WA gateway platform / email).
 * Antrean di DB (saas_broadcasts + saas_broadcast_recipients), dikirim berurutan dengan jeda anti-spam
 * (default 4 detik/penerima, maks 1 broadcast berjalan). Proses berhenti aman bila server restart:
 * penerima "queued" dilanjutkan saat resumePending() dipanggil pada boot.
 */
const logger = require('../../config/logger');
const { runAsPlatform } = require('../tenantContext');
const notifier = require('./platformNotifier');

const DELAY_MS = Math.max(1000, Number(process.env.SAAS_BROADCAST_DELAY_MS || 4000));
const MAX_RECIPIENTS = 2000;
let running = null;

function pg() {
    return require('../pgPool');
}

function httpError(message, status = 422) {
    return Object.assign(new Error(message), { status });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function list() {
    const r = await runAsPlatform(() =>
        pg().query(
            `SELECT b.*, s.name AS created_by_name FROM public.saas_broadcasts b
               LEFT JOIN public.saas_superadmins s ON s.id = b.created_by ORDER BY b.created_at DESC LIMIT 50`
        )
    );
    return r.rows;
}

/** Buat antrean broadcast + daftar penerima, lalu mulai pengiriman di latar. */
async function create({ channel, subject, message, audience }, { actorId }) {
    if (!['whatsapp', 'email'].includes(channel)) throw httpError('Kanal tidak dikenal');
    const text = String(message || '').trim().slice(0, 3000);
    if (text.length < 5) throw httpError('Isi pesan minimal 5 karakter');
    const subj = String(subject || '').trim().slice(0, 140);
    if (channel === 'email' && !subj) throw httpError('Subjek email wajib diisi');
    const aud = ['all', 'active', 'trial'].includes(audience) ? audience : 'active';
    if (channel === 'whatsapp' && !(await notifier.waConfig())) throw httpError('Gateway WA platform belum diatur (Pengaturan → Notifikasi)', 409);
    if (channel === 'email' && !require('./platformMailer').configured()) throw httpError('SMTP platform belum diatur (Pengaturan → Notifikasi)', 409);
    const busy = await runAsPlatform(() => pg().query("SELECT count(*)::int AS n FROM public.saas_broadcasts WHERE status IN ('queued', 'sending')"));
    if (busy.rows[0].n > 0) throw httpError('Masih ada broadcast yang berjalan. Tunggu sampai selesai.', 409);

    const id = await runAsPlatform(() =>
        pg().transaction(async (tx) => {
            const statusFilter = aud === 'active' ? "t.status = 'active'" : aud === 'trial' ? "t.status = 'trial'" : "t.status IN ('trial', 'active', 'expired')";
            const target = channel === 'email' ? 't.owner_email' : 't.owner_phone';
            const tenants = await tx.query(
                `SELECT t.id, ${target} AS target FROM public.tenants t
                  WHERE ${statusFilter} AND NOT t.is_default AND COALESCE(${target}, '') <> '' ORDER BY t.created_at LIMIT ${MAX_RECIPIENTS}`
            );
            const b = await tx.query(
                `INSERT INTO public.saas_broadcasts (channel, subject, message, audience, total, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
                [channel, subj || null, text, aud, tenants.rows.length, actorId || null]
            );
            const bid = b.rows[0].id;
            // Satu penerima per tujuan unik (owner yang sama untuk beberapa workspace tidak menerima dobel)
            const seen = new Set();
            for (const t of tenants.rows) {
                const key = String(t.target).trim().toLowerCase();
                if (seen.has(key)) continue;
                seen.add(key);
                await tx.query('INSERT INTO public.saas_broadcast_recipients (broadcast_id, tenant_id, target) VALUES ($1, $2, $3)', [bid, t.id, t.target]);
            }
            await tx.query('UPDATE public.saas_broadcasts SET total = $2 WHERE id = $1', [bid, seen.size]);
            return Number(bid);
        })
    );
    kick();
    return id;
}

async function cancel(id) {
    const r = await runAsPlatform(() =>
        pg().query("UPDATE public.saas_broadcasts SET status = 'cancelled', finished_at = now() WHERE id = $1 AND status IN ('queued', 'sending') RETURNING id", [id])
    );
    if (!r.rows[0]) throw httpError('Broadcast tidak sedang berjalan', 409);
}

async function processOne() {
    const next = await runAsPlatform(() =>
        pg().query("SELECT * FROM public.saas_broadcasts WHERE status IN ('queued', 'sending') ORDER BY created_at LIMIT 1")
    );
    const b = next.rows[0];
    if (!b) return false;
    await runAsPlatform(() => pg().query("UPDATE public.saas_broadcasts SET status = 'sending', started_at = COALESCE(started_at, now()) WHERE id = $1", [b.id]));
    const waCfg = b.channel === 'whatsapp' ? await notifier.waConfig() : null;
    for (;;) {
        const st = await runAsPlatform(() => pg().query('SELECT status FROM public.saas_broadcasts WHERE id = $1', [b.id]));
        if (!st.rows[0] || st.rows[0].status === 'cancelled') return true;
        const rec = await runAsPlatform(() =>
            pg().query("SELECT * FROM public.saas_broadcast_recipients WHERE broadcast_id = $1 AND status = 'queued' ORDER BY id LIMIT 1", [b.id])
        );
        const r = rec.rows[0];
        if (!r) break;
        let out;
        try {
            out = b.channel === 'whatsapp'
                ? await notifier.sendWhatsApp(r.target, b.message, { config: waCfg })
                : await notifier.sendEmail(r.target, b.subject, b.message);
        } catch (err) {
            out = { sent: false, error: err.message };
        }
        await runAsPlatform(() =>
            pg().transaction(async (tx) => {
                await tx.query(
                    "UPDATE public.saas_broadcast_recipients SET status = $2, error = $3, sent_at = CASE WHEN $2 = 'sent' THEN now() END WHERE id = $1",
                    [r.id, out.sent ? 'sent' : 'failed', out.sent ? null : String(out.error || out.reason || 'gagal').slice(0, 300)]
                );
                await tx.query(
                    `UPDATE public.saas_broadcasts SET sent = sent + $2, failed = failed + $3, last_error = COALESCE($4, last_error) WHERE id = $1`,
                    [b.id, out.sent ? 1 : 0, out.sent ? 0 : 1, out.sent ? null : String(out.error || out.reason || 'gagal').slice(0, 300)]
                );
            })
        );
        await sleep(DELAY_MS);
    }
    await runAsPlatform(() =>
        pg().query(
            "UPDATE public.saas_broadcasts SET status = CASE WHEN sent = 0 AND failed > 0 THEN 'failed' ELSE 'done' END, finished_at = now() WHERE id = $1 AND status = 'sending'",
            [b.id]
        )
    );
    return true;
}

/** Mulai pemroses antrean (satu instance per proses). */
function kick() {
    if (running) return running;
    running = (async () => {
        try {
            while (await processOne()) { /* lanjut ke broadcast berikutnya */ }
        } catch (err) {
            logger.error(`[SAAS-BROADCAST] Pemroses berhenti: ${err.message}`);
        } finally {
            running = null;
        }
    })();
    return running;
}

/** Dipanggil saat boot: lanjutkan broadcast yang terhenti karena restart. */
function resumePending() {
    setTimeout(() => kick(), 15000).unref();
}

module.exports = { list, create, cancel, kick, resumePending, DELAY_MS };
