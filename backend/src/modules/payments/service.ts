import { randomUUID } from 'node:crypto';
import { one, pool, query, tx, type Db } from '../../db/pool.ts';
import { config } from '../../config.ts';
import { badRequest, conflict, notFound, AppError } from '../../lib/errors.ts';
import { audit } from '../../lib/audit.ts';
import { log } from '../../lib/logger.ts';
import { formatRupees } from '../../lib/format.ts';
import { emitRealtime } from '../../lib/realtime.ts';
import { razorpay, verifyCheckoutSignature, type RazorpayPayment } from '../../integrations/razorpay.ts';
import { lockBooking, requestRefund, transition, type Actor, type BookingRow } from '../bookings/service.ts';
import { announceRefundRequest, notify } from '../notifications/service.ts';
import type { PaymentOrder } from '../../../../shared/api-types.ts';

interface PaymentRow {
  id: string;
  booking_id: string;
  user_id: string;
  provider: 'RAZORPAY' | 'OFFLINE' | 'DEMO';
  provider_order_id: string | null;
  provider_payment_id: string | null;
  amount_paise: number;
  status: 'CREATED' | 'AUTHORIZED' | 'CAPTURED' | 'FAILED';
}

/** Creates (or reuses) a Razorpay order for an approved booking. Only the server decides the amount. */
export async function createOrder(bookingId: string, userId: string): Promise<PaymentOrder> {
  if (!config.paymentsEnabled) throw new AppError(503, 'PAYMENTS_NOT_CONFIGURED', 'Online payments are not available yet. Please contact support to pay.');
  const booking = await one<BookingRow>(pool, 'SELECT * FROM bookings WHERE id = $1 AND user_id = $2', [bookingId, userId]);
  if (!booking) throw notFound('Booking');
  if (booking.status !== 'APPROVED') {
    throw conflict('PAYMENT_NOT_ALLOWED', booking.status === 'IN_REVIEW' ? 'Payment opens once our team approves your documents.' : 'This booking cannot be paid for.');
  }
  if (!booking.payment_expires_at || booking.payment_expires_at.getTime() <= Date.now()) throw conflict('PAYMENT_WINDOW_CLOSED', 'The payment window for this booking has closed.');

  const existing = await one<PaymentRow>(
    pool,
    `SELECT * FROM payments WHERE booking_id = $1 AND provider = 'RAZORPAY' AND status = 'CREATED' AND amount_paise = $2 AND created_at > now() - interval '2 hours' ORDER BY created_at DESC LIMIT 1`,
    [booking.id, booking.total_paise],
  );
  let orderId = existing?.provider_order_id;
  if (!orderId) {
    const order = await razorpay.createOrder(booking.total_paise, booking.reference, { booking_id: booking.id, reference: booking.reference });
    if (order.amount !== booking.total_paise) throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'Payment amount mismatch. Please try again.');
    await pool.query(`INSERT INTO payments (booking_id, user_id, provider, provider_order_id, amount_paise, status) VALUES ($1, $2, 'RAZORPAY', $3, $4, 'CREATED')`, [booking.id, userId, order.id, booking.total_paise]);
    orderId = order.id;
  }
  return {
    provider: 'RAZORPAY',
    keyId: config.RAZORPAY_KEY_ID!,
    orderId,
    amountPaise: booking.total_paise,
    currency: 'INR',
    bookingReference: booking.reference,
    prefill: { name: booking.customer_name, email: booking.customer_email, contact: booking.customer_phone },
  };
}

/**
 * Called by the app after Razorpay Checkout returns. The signature proves the response came from Razorpay,
 * and the payment is then fetched from Razorpay directly: the client's word alone never confirms a booking.
 */
export async function verifyCheckout(userId: string, orderId: string, paymentId: string, signature: string): Promise<{ bookingId: string; status: string }> {
  const payment = await one<PaymentRow>(pool, `SELECT * FROM payments WHERE provider_order_id = $1 AND user_id = $2`, [orderId, userId]);
  if (!payment) throw notFound('Payment');
  if (!verifyCheckoutSignature(orderId, paymentId, signature)) {
    log.warn('payment signature mismatch', { paymentRowId: payment.id });
    throw badRequest('PAYMENT_SIGNATURE_INVALID', 'We could not verify this payment. If money was deducted, it will be confirmed or refunded automatically.');
  }
  const remote = await settleWithProvider(paymentId, payment);
  const result = await applyProviderPayment(remote);
  return { bookingId: payment.booking_id, status: result };
}

/** Fetches the payment from Razorpay and captures it if it is only authorised. */
async function settleWithProvider(paymentId: string, payment: PaymentRow): Promise<RazorpayPayment> {
  let remote = await razorpay.fetchPayment(paymentId);
  if (remote.order_id !== payment.provider_order_id || remote.amount !== payment.amount_paise || remote.currency !== 'INR') {
    log.error('razorpay payment does not match order', { paymentRowId: payment.id });
    throw badRequest('PAYMENT_MISMATCH', 'This payment does not match your booking. Please contact support.');
  }
  if (remote.status === 'authorized') remote = await razorpay.capturePayment(paymentId, payment.amount_paise);
  return remote;
}

/**
 * Applies a provider payment state to our records. Idempotent: webhooks and app verification may both arrive.
 * Returns the resulting booking status.
 */
export async function applyProviderPayment(remote: RazorpayPayment): Promise<string> {
  const followUps: Array<() => Promise<void>> = [];
  const status = await tx(async (db) => {
    const payment = await one<PaymentRow>(db, `SELECT * FROM payments WHERE provider_order_id = $1 FOR UPDATE`, [remote.order_id]);
    if (!payment) throw notFound('Payment');
    const booking = (await lockBooking(db, payment.booking_id))!;

    if (remote.status === 'failed') {
      if (payment.status === 'CREATED') {
        await db.query(`UPDATE payments SET status = 'FAILED', provider_payment_id = COALESCE(provider_payment_id, $2), failure_reason = $3, method = $4, updated_at = now() WHERE id = $1`, [payment.id, remote.id, remote.error_description ?? 'Payment failed', remote.method]);
        await audit(db, { action: 'payment.failed', entityType: 'booking', entityId: booking.id, after: { paymentId: payment.id } });
        followUps.push(async () => {
          emitRealtime('payment:updated', { bookingId: booking.id, reference: booking.reference, status: 'FAILED' }, { userId: booking.user_id, rooms: ['staff:bookings', 'staff:admin'] });
          await notify(booking.user_id, { type: 'PAYMENT_FAILED', title: 'Payment did not go through', body: `No money was taken for ${booking.reference}. You can try again before the payment window closes.`, link: `/booking/${booking.id}` });
        });
      }
      return booking.status;
    }
    // Only a captured payment confirms a booking; one already refunded at Razorpay is left for manual review.
    if (remote.status === 'refunded') log.warn('payment already refunded at the provider; not applied', { bookingId: booking.id });
    if (remote.status !== 'captured') return booking.status;
    if (payment.status === 'CAPTURED') return booking.status; // already applied

    await db.query(`UPDATE payments SET status = 'CAPTURED', provider_payment_id = $2, method = $3, captured_at = now(), updated_at = now() WHERE id = $1`, [payment.id, remote.id, remote.method]);
    await audit(db, { action: 'payment.captured', entityType: 'booking', entityId: booking.id, after: { paymentId: payment.id, amountPaise: payment.amount_paise } });
    return confirmAfterPayment(db, booking, payment.amount_paise, followUps);
  });
  for (const f of followUps) await f();
  return status;
}

/** Confirms the booking for a captured payment, or refunds it if the booking can no longer be honoured. */
async function confirmAfterPayment(db: Db, booking: BookingRow, amountPaise: number, followUps: Array<() => Promise<void>>): Promise<string> {
  if (booking.status === 'APPROVED' || booking.status === 'EXPIRED') {
    await db.query('SAVEPOINT confirm_booking');
    try {
      const confirmed = await transition(db, booking, 'CONFIRMED', null, 'Payment received.', { deposit_status: 'HELD' });
      await db.query('RELEASE SAVEPOINT confirm_booking');
      followUps.push(async () => {
        emitRealtime('payment:updated', { bookingId: confirmed.id, reference: confirmed.reference, status: 'CAPTURED' }, { userId: confirmed.user_id, rooms: ['staff:bookings', 'staff:admin'] });
        emitRealtime('booking:updated', { bookingId: confirmed.id, reference: confirmed.reference, status: 'CONFIRMED', cityCode: confirmed.pickup_city, vehicleId: confirmed.vehicle_id, unitId: confirmed.unit_id }, { userId: confirmed.user_id, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
        emitRealtime('inventory:updated', { vehicleId: confirmed.vehicle_id, unitId: confirmed.unit_id, cityCode: confirmed.pickup_city }, { rooms: ['staff:fleet', 'staff:bookings'] });
        await notify(confirmed.user_id, { type: 'BOOKING_CONFIRMED', title: 'Booking confirmed', body: `${confirmed.reference} is confirmed. We received ${formatRupees(amountPaise)}.`, link: `/booking/${confirmed.id}` });
      });
      return 'CONFIRMED';
    } catch (err) {
      await db.query('ROLLBACK TO SAVEPOINT confirm_booking');
      if (!(err instanceof AppError) || err.code !== 'NOT_AVAILABLE') throw err;
      // The payment arrived after the window closed and the car was booked by someone else.
    }
  }
  // Even money taken by mistake is refunded only with an admin's approval (owner's choice, D-037); the full payment is
  // the suggestion.
  const what = booking.status === 'CONFIRMED' ? 'Duplicate payment' : 'Booking could not be confirmed';
  const request = await requestRefund(db, booking.id, amountPaise, what, null, 'ADJUSTMENT');
  followUps.push(async () => {
    await notify(booking.user_id, {
      type: 'REFUND_REVIEW',
      title: 'We will refund your payment',
      body: `${what === 'Duplicate payment' ? `We received an extra payment for ${booking.reference}` : `We could not confirm ${booking.reference}`}, so ${formatRupees(amountPaise)} will be refunded to your original payment method once Paradise approves it.`,
      link: `/booking/${booking.id}`,
    });
    if (request) await announceRefundRequest(booking, request.suggestedPaise, what);
  });
  return booking.status;
}

/** Sends queued refunds to Razorpay. Safe to call repeatedly; also retried by the scheduled job. */
export async function processRefunds(ids?: string[]): Promise<void> {
  const rows = await query<{ id: string; amount_paise: number; provider: string; provider_payment_id: string | null; booking_id: string; reason: string }>(
    pool,
    `SELECT r.id, r.amount_paise, p.provider, p.provider_payment_id, r.booking_id, r.reason FROM refunds r JOIN payments p ON p.id = r.payment_id
      WHERE r.status = 'PENDING' AND r.provider_refund_id IS NULL ${ids ? 'AND r.id = ANY($1)' : ''} ORDER BY r.created_at LIMIT 50`,
    ids ? [ids] : [],
  );
  for (const r of rows) {
    if (r.provider === 'OFFLINE' || !r.provider_payment_id) continue; // settled by staff at the counter
    if (r.provider === 'DEMO') {
      // Test payment: no money was taken, so the refund is settled at once.
      await pool.query(`UPDATE refunds SET provider_refund_id = $2, status = 'PROCESSED', updated_at = now() WHERE id = $1`, [r.id, `demo_rfnd_${r.id.slice(0, 8)}`]);
      emitRealtime('refund:updated', { id: r.id, bookingId: r.booking_id, status: 'PROCESSED' }, { rooms: ['staff:refunds', 'staff:admin'] });
      continue;
    }
    if (!config.paymentsEnabled) continue;
    try {
      const refund = await razorpay.refund(r.provider_payment_id, r.amount_paise, { refund_id: r.id, reason: r.reason.slice(0, 200) });
      const nextStatus = refund.status === 'processed' ? 'PROCESSED' : 'PENDING';
      await pool.query(`UPDATE refunds SET provider_refund_id = $2, status = $3, updated_at = now() WHERE id = $1`, [r.id, refund.id, nextStatus]);
      emitRealtime('refund:updated', { id: r.id, bookingId: r.booking_id, status: nextStatus }, { rooms: ['staff:refunds', 'staff:admin'] });
    } catch (err) {
      await pool.query(`UPDATE refunds SET failure_reason = $2, updated_at = now() WHERE id = $1`, [r.id, (err as Error).message.slice(0, 200)]);
      log.error('refund request failed; will retry', { refundId: r.id });
    }
  }
}

/** Razorpay webhook events. Each event id is processed at most once. */
export async function handleWebhook(eventId: string, body: { event: string; payload: Record<string, { entity: Record<string, unknown> }> }): Promise<void> {
  const fresh = await one(pool, `INSERT INTO webhook_events (id, provider, event) VALUES ($1, 'RAZORPAY', $2) ON CONFLICT (id) DO NOTHING RETURNING id`, [eventId, body.event]);
  if (!fresh) return;
  try {
    if (body.event === 'payment.captured' || body.event === 'payment.failed' || body.event === 'order.paid') {
      const p = body.payload.payment?.entity as unknown as RazorpayPayment | undefined;
      if (p?.order_id) {
        const known = await one(pool, 'SELECT 1 FROM payments WHERE provider_order_id = $1', [p.order_id]);
        if (known) {
          // Re-read from Razorpay rather than trusting the webhook body alone.
          const remote = await razorpay.fetchPayment(p.id);
          await applyProviderPayment(remote);
        }
      }
    } else if (body.event === 'refund.processed' || body.event === 'refund.failed') {
      const r = body.payload.refund?.entity as { id: string; notes?: { refund_id?: string } } | undefined;
      if (r) {
        const nextStatus = body.event === 'refund.processed' ? 'PROCESSED' : 'FAILED';
        const refundNoteId = typeof r.notes?.refund_id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.notes.refund_id)
          ? r.notes.refund_id
          : null;
        const updated = await one<{ id: string; booking_id: string }>(
          pool,
          refundNoteId
            ? `UPDATE refunds SET status = $1, provider_refund_id = COALESCE(provider_refund_id, $2), updated_at = now() WHERE provider_refund_id = $2 OR id = $3::uuid RETURNING id, booking_id`
            : `UPDATE refunds SET status = $1, provider_refund_id = COALESCE(provider_refund_id, $2), updated_at = now() WHERE provider_refund_id = $2 RETURNING id, booking_id`,
          refundNoteId ? [nextStatus, r.id, refundNoteId] : [nextStatus, r.id],
        );
        if (updated) emitRealtime('refund:updated', { id: updated.id, bookingId: updated.booking_id, status: nextStatus }, { rooms: ['staff:refunds', 'staff:admin'] });
      }
    }
    await pool.query('UPDATE webhook_events SET processed_at = now() WHERE id = $1', [eventId]);
  } catch (err) {
    // Remove the marker so Razorpay's retry is processed.
    await pool.query('DELETE FROM webhook_events WHERE id = $1', [eventId]);
    throw err;
  }
}

/** Records cash/UPI/card/bank transfer collected at the counter by staff. */
export async function recordOfflinePayment(db: Db, booking: BookingRow, method: string, reference: string, actor: Actor): Promise<void> {
  await db.query(
    `INSERT INTO payments (booking_id, user_id, provider, amount_paise, status, method, offline_reference, recorded_by, captured_at) VALUES ($1, $2, 'OFFLINE', $3, 'CAPTURED', $4, $5, $6, now())`,
    [booking.id, booking.user_id, booking.total_paise, method, reference, actor?.userId ?? null],
  );
  await audit(db, { actor, action: 'payment.offline_recorded', entityType: 'booking', entityId: booking.id, after: { amountPaise: booking.total_paise, method, reference } });
}

export type DemoMethod = 'upi' | 'card' | 'netbanking';

/**
 * TEMPORARY test checkout (D-027), only while DEMO_PAYMENTS=true in development and no Razorpay keys are set.
 * No money moves. The payment is stored with provider 'DEMO' so it is never mistaken for a real one, and it goes
 * through exactly the same confirmation path as a captured Razorpay payment (or the failure path).
 */
export async function payDemo(userId: string, bookingId: string, method: DemoMethod, outcome: 'SUCCESS' | 'FAILURE', ip: string | null): Promise<void> {
  if (!config.demoPayments) throw notFound('Test payment');
  const followUps: Array<() => Promise<void>> = [];
  await tx(async (db) => {
    const owned = await one<{ id: string }>(db, 'SELECT id FROM bookings WHERE id = $1 AND user_id = $2', [bookingId, userId]);
    if (!owned) throw notFound('Booking');
    const booking = (await lockBooking(db, bookingId))!;
    if (booking.status !== 'APPROVED') throw conflict('PAYMENT_NOT_ALLOWED', booking.status === 'IN_REVIEW' ? 'Payment opens once our team approves your documents.' : 'This booking cannot be paid for.');
    if (!booking.payment_expires_at || booking.payment_expires_at.getTime() <= Date.now()) throw conflict('PAYMENT_WINDOW_CLOSED', 'The payment window for this booking has closed.');
    const ref = `demo_${randomUUID().replaceAll('-', '').slice(0, 14)}`;
    const actor = { userId, role: 'CUSTOMER' as const };
    if (outcome === 'FAILURE') {
      await db.query(`INSERT INTO payments (booking_id, user_id, provider, provider_payment_id, amount_paise, status, method, failure_reason) VALUES ($1, $2, 'DEMO', $3, $4, 'FAILED', $5, 'Test payment failed (simulated)')`, [booking.id, userId, ref, booking.total_paise, method]);
      await audit(db, { actor, action: 'payment.demo_failed', entityType: 'booking', entityId: booking.id, after: { method, ref }, ip });
      followUps.push(() => notify(booking.user_id, { type: 'PAYMENT_FAILED', title: 'Test payment did not go through', body: `No money was taken for ${booking.reference}. You can try again before the payment window closes.`, link: `/booking/${booking.id}` }));
      return;
    }
    await db.query(`INSERT INTO payments (booking_id, user_id, provider, provider_payment_id, amount_paise, status, method, captured_at) VALUES ($1, $2, 'DEMO', $3, $4, 'CAPTURED', $5, now())`, [booking.id, userId, ref, booking.total_paise, method]);
    await audit(db, { actor, action: 'payment.demo_captured', entityType: 'booking', entityId: booking.id, after: { method, ref, amountPaise: booking.total_paise, note: 'test payment, no money received' }, ip });
    await confirmAfterPayment(db, booking, booking.total_paise, followUps);
  });
  for (const f of followUps) await f();
}
