import { pool, query, tx } from './db/pool.ts';
import { log } from './lib/logger.ts';
import { formatIst } from './lib/format.ts';
import { emitRealtime } from './lib/realtime.ts';
import { expireLapsedBookings, type BookingRow } from './modules/bookings/service.ts';
import { processRefunds } from './modules/payments/service.ts';
import { notify, notifyStaff } from './modules/notifications/service.ts';

const JOB_LOCK = 727275;

/** One pass of scheduled work. Guarded by an advisory lock so only one API instance runs it at a time. */
export async function runJobsOnce(): Promise<void> {
  const client = await pool.connect();
  let locked = false;
  try {
    locked = (await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [JOB_LOCK])).rows[0]!.ok;
    if (!locked) return;

    // 1. Release cars whose review or payment window has lapsed.
    const expired = await tx((db) => expireLapsedBookings(db));
    for (const b of expired) {
      emitRealtime('booking:updated', { bookingId: b.id, reference: b.reference, status: 'EXPIRED', cityCode: b.pickup_city, vehicleId: b.vehicle_id, unitId: b.unit_id }, { userId: b.user_id, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
      emitRealtime('inventory:updated', { vehicleId: b.vehicle_id, unitId: b.unit_id, cityCode: b.pickup_city }, { rooms: ['staff:fleet', 'staff:bookings'] });
      const wasReview = b.review_expires_at && (!b.payment_expires_at || b.payment_expires_at > new Date());
      await notify(b.user_id, {
        type: 'BOOKING_EXPIRED',
        title: 'Booking request expired',
        body: wasReview ? `We could not review ${b.reference} in time, so the car was released. Please book again or contact support.` : `Payment for ${b.reference} was not completed in time, so the car was released.`,
        link: `/booking/${b.id}`,
      });
      if (wasReview) await notifyStaff('bookings:review', { type: 'STAFF_REVIEW_MISSED', title: 'Review window missed', body: `${b.reference} expired before review.`, link: `/staff/booking/${b.id}` });
    }

    // 2. Pickup reminders 24 hours and 2 hours before.
    for (const [tag, hours] of [['24h', 24], ['2h', 2]] as const) {
      const due = await query<BookingRow>(
        pool,
        `UPDATE bookings SET reminders_sent = array_append(reminders_sent, $1)
          WHERE status = 'CONFIRMED' AND NOT ($1 = ANY(reminders_sent))
            AND pickup_at > now() AND pickup_at <= now() + make_interval(hours => $2)
          RETURNING *`,
        [tag, hours],
      );
      for (const b of due) {
        await notify(b.user_id, { type: 'PICKUP_REMINDER', title: hours === 24 ? 'Pickup tomorrow' : 'Pickup soon', body: `${b.reference}: pickup at ${formatIst(b.pickup_at)}. Bring your original driving licence.`, link: `/booking/${b.id}` });
      }
    }

    // 3. Retry refunds the payment provider has not accepted yet.
    await processRefunds();

    // 4. Housekeeping.
    await pool.query(`DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'`);
    await pool.query(`DELETE FROM otp_challenges WHERE created_at < now() - interval '1 day'`);
    await pool.query(`DELETE FROM sessions WHERE expires_at < now() - interval '7 days'`);
  } catch (err) {
    log.error('scheduled job failed', { err });
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock($1)', [JOB_LOCK]).catch(() => undefined);
    client.release();
  }
}

export function startJobs(intervalMs = 60_000): () => void {
  const timer = setInterval(() => void runJobsOnce(), intervalMs);
  timer.unref();
  void runJobsOnce();
  return () => clearInterval(timer);
}
