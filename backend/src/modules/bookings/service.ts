import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { one, query, pgCode, PG_EXCLUSION_VIOLATION, type Db } from '../../db/pool.ts';
import { conflict } from '../../lib/errors.ts';
import { audit } from '../../lib/audit.ts';
import type { AuthContext } from '../../lib/http.ts';
import type { Settings } from '../../lib/settings.ts';
import { blockedRange, type Trip } from './trip.ts';
import { extendCouponReservation, redeemCouponForBooking, releaseCouponForBooking } from '../coupons/service.ts';
import type { BookingChannel, BookingStatus, CancellationPreview, PriceBreakdown } from '../../../../shared/api-types.ts';

export interface BookingRow {
  id: string;
  reference: string;
  user_id: string;
  vehicle_id: string;
  unit_id: string;
  pickup_city: string;
  pickup_at: Date;
  drop_at: Date;
  channel: BookingChannel;
  status: BookingStatus;
  quote_id: string | null;
  rental_days: number;
  rental_paise: number;
  gst_paise: number;
  deposit_paise: number;
  total_paise: number;
  gst_rate_bp: number;
  breakdown: PriceBreakdown;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  customer_address: string;
  emergency_contact: string;
  review_expires_at: Date | null;
  payment_expires_at: Date | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  rejection_reason: string | null;
  cancelled_at: Date | null;
  cancellation_reason: string | null;
  deposit_status: string;
  client_request_id: string | null;
  reminders_sent: string[];
  notes: string | null;
  odometer_out_km: number | null;
  odometer_in_km: number | null;
  driven_by: string | null;
  handed_over_at: Date | null;
  handed_over_by: string | null;
  fuel_level_out?: 'EMPTY' | 'QUARTER' | 'HALF' | 'THREE_QUARTER' | 'FULL' | null;
  handover_checklist?: Record<string, boolean> | null;
  handover_notes?: string | null;
  returned_at: Date | null;
  returned_by: string | null;
  created_at: Date;
  coupon_id?: string | null;
  coupon_code?: string | null;
  discount_paise?: number;
  original_rental_paise?: number | null;
}

export type Actor = Pick<AuthContext, 'userId' | 'role'> | null;

/** Allowed status changes. Anything else is rejected, whoever asks. */
const TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  IN_REVIEW: ['APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  APPROVED: ['CONFIRMED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  CONFIRMED: ['ON_RENT', 'CANCELLED'],
  ON_RENT: ['COMPLETED'],
  // A payment that lands just after the window closed can still confirm, if the car is still free.
  EXPIRED: ['CONFIRMED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
};

const ALLOCATION_FOR: Record<BookingStatus, 'HELD' | 'CONFIRMED' | 'ACTIVE' | 'RELEASED'> = {
  IN_REVIEW: 'HELD',
  APPROVED: 'HELD',
  CONFIRMED: 'CONFIRMED',
  ON_RENT: 'ACTIVE',
  COMPLETED: 'RELEASED',
  REJECTED: 'RELEASED',
  CANCELLED: 'RELEASED',
  EXPIRED: 'RELEASED',
};

export const ACTIVE_STATUSES: BookingStatus[] = ['IN_REVIEW', 'APPROVED', 'CONFIRMED', 'ON_RENT'];

export async function lockBooking(db: Db, id: string): Promise<BookingRow | undefined> {
  return one<BookingRow>(db, 'SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [id]);
}

/**
 * Moves expired holds out of the way: bookings whose review or payment window has lapsed become EXPIRED
 * and their cars are released. Runs from the scheduled job and before every new hold on a vehicle,
 * so a stale hold never blocks a customer. Returns the bookings it expired (for notifications).
 */
export async function expireLapsedBookings(db: Db, opts: { vehicleId?: string; limit?: number } = {}): Promise<BookingRow[]> {
  const params: unknown[] = [opts.limit ?? 200];
  let filter = '';
  if (opts.vehicleId) {
    params.push(opts.vehicleId);
    filter = 'AND vehicle_id = $2';
  }
  const lapsed = await query<BookingRow>(
    db,
    `SELECT * FROM bookings
      WHERE ((status = 'IN_REVIEW' AND review_expires_at <= now()) OR (status = 'APPROVED' AND payment_expires_at <= now())) ${filter}
      ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED`,
    params,
  );
  for (const b of lapsed) {
    const note = b.status === 'IN_REVIEW' ? 'Request was not reviewed in time; the car has been released.' : 'Payment was not completed in time; the car has been released.';
    await transition(db, b, 'EXPIRED', null, note);
    b.status = 'EXPIRED';
  }
  return lapsed;
}

/**
 * Changes a booking's status and keeps its inventory allocation in step, in the caller's transaction.
 * Uses a compare-and-set on the current status so two staff members cannot act on the same booking at once.
 */
export async function transition(db: Db, booking: BookingRow, to: BookingStatus, actor: Actor, note: string | null, extra: Record<string, unknown> = {}, ip?: string): Promise<BookingRow> {
  if (!TRANSITIONS[booking.status].includes(to)) {
    throw conflict('INVALID_STATUS', `This booking is ${booking.status.toLowerCase().replace('_', ' ')} and cannot move to ${to.toLowerCase().replace('_', ' ')}.`);
  }
  const sets = ['status = $3', 'updated_at = now()'];
  const params: unknown[] = [booking.id, booking.status, to];
  for (const [col, val] of Object.entries(extra)) {
    if (!/^[a-z_]+$/.test(col)) throw new Error('bad column');
    params.push(val);
    sets.push(`${col} = $${params.length}`);
  }
  const updated = await one<BookingRow>(db, `UPDATE bookings SET ${sets.join(', ')} WHERE id = $1 AND status = $2 RETURNING *`, params);
  if (!updated) throw conflict('STATE_CHANGED', 'This booking was just updated by someone else. Refresh and try again.');

  const allocStatus = ALLOCATION_FOR[to];
  const holdUntil = to === 'IN_REVIEW' ? updated.review_expires_at : to === 'APPROVED' ? updated.payment_expires_at : null;
  try {
    await db.query('SAVEPOINT alloc_update');
    await db.query(`UPDATE allocations SET status = $2, hold_expires_at = $3, updated_at = now() WHERE booking_id = $1`, [booking.id, allocStatus, holdUntil]);
    await db.query('RELEASE SAVEPOINT alloc_update');
  } catch (err) {
    await db.query('ROLLBACK TO SAVEPOINT alloc_update');
    if (pgCode(err) === PG_EXCLUSION_VIOLATION) throw conflict('NOT_AVAILABLE', 'The car is no longer free for these dates.');
    throw err;
  }

  await db.query(`INSERT INTO booking_events (booking_id, from_status, to_status, actor_id, note) VALUES ($1, $2, $3, $4, $5)`, [booking.id, booking.status, to, actor?.userId ?? null, note]);
  // Keep coupon reservation lifecycle strictly aligned with booking/payment state.
  if (to === 'APPROVED') await extendCouponReservation(db, booking.id, updated.payment_expires_at);
  else if (to === 'CONFIRMED') await redeemCouponForBooking(db, booking.id);
  else if (to === 'CANCELLED' || to === 'REJECTED' || to === 'EXPIRED') await releaseCouponForBooking(db, booking.id, note ?? `Booking ${to.toLowerCase()}`);
  await audit(db, { actor, action: `booking.${to.toLowerCase()}`, entityType: 'booking', entityId: booking.id, before: { status: booking.status }, after: { status: to, allocation: allocStatus, ...extra }, ip });
  return updated;
}

export interface CreateHoldInput {
  userId: string;
  vehicleId: string;
  pickupCity: string;
  trip: Trip;
  settings: Settings;
  status: 'IN_REVIEW' | 'APPROVED' | 'CONFIRMED';
  channel: BookingChannel;
  breakdown: PriceBreakdown;
  quoteId: string | null;
  customer: { name: string; phone: string; email: string | null; address: string; emergencyContact: string };
  reviewExpiresAt: Date | null;
  paymentExpiresAt: Date | null;
  actor: Actor;
  clientRequestId: string | null;
  note?: string | null;
  ip?: string;
}

/**
 * Creates a booking and reserves a physical car for it, atomically.
 * Tries each active unit of the vehicle; the database's exclusion constraint rejects any unit that
 * already has an overlapping live allocation, so concurrent requests can never double-book.
 */
export async function createBookingWithHold(db: pg.PoolClient, input: CreateHoldInput): Promise<{ booking: BookingRow; expired: BookingRow[] }> {
  const expired = await expireLapsedBookings(db, { vehicleId: input.vehicleId });
  const units = await query<{ id: string }>(
    db,
    `SELECT u.id FROM vehicle_units u WHERE u.vehicle_id = $1 AND u.status = 'ACTIVE'
      ORDER BY (SELECT count(*) FROM allocations a WHERE a.unit_id = u.id AND a.status <> 'RELEASED'), u.created_at`,
    [input.vehicleId],
  );
  const [from, to] = blockedRange(input.trip, input.settings);
  const bookingId = randomUUID();
  const allocStatus = ALLOCATION_FOR[input.status];
  const holdUntil = input.status === 'IN_REVIEW' ? input.reviewExpiresAt : input.status === 'APPROVED' ? input.paymentExpiresAt : null;

  let unitId: string | null = null;
  for (const u of units) {
    await db.query('SAVEPOINT try_unit');
    try {
      await db.query(
        `INSERT INTO allocations (unit_id, booking_id, kind, status, period, hold_expires_at, created_by)
         VALUES ($1, $2, 'BOOKING', $3, tstzrange($4, $5, '[)'), $6, $7)`,
        [u.id, bookingId, allocStatus, from, to, holdUntil, input.actor?.userId ?? null],
      );
      await db.query('RELEASE SAVEPOINT try_unit');
      unitId = u.id;
      break;
    } catch (err) {
      await db.query('ROLLBACK TO SAVEPOINT try_unit');
      if (pgCode(err) !== PG_EXCLUSION_VIOLATION) throw err;
    }
  }
  if (!unitId) throw conflict('NOT_AVAILABLE', 'Sorry, this car was just booked for those dates. Try different dates or another car.');

  const ref = await one<{ n: number }>(db, `SELECT nextval('booking_reference_seq')::int AS n`);
  const b = input.breakdown;
  const booking = (await one<BookingRow>(
    db,
    `INSERT INTO bookings (id, reference, user_id, vehicle_id, unit_id, pickup_city, pickup_at, drop_at, channel, status, quote_id,
        rental_days, rental_paise, gst_paise, deposit_paise, total_paise, gst_rate_bp, breakdown,
        customer_name, customer_phone, customer_email, customer_address, emergency_contact,
        review_expires_at, payment_expires_at, created_by, client_request_id, notes, deposit_status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29) RETURNING *`,
    [
      bookingId, `PCR${ref!.n}`, input.userId, input.vehicleId, unitId, input.pickupCity, input.trip.pickupAt, input.trip.dropAt, input.channel, input.status, input.quoteId,
      b.rentalDays, b.rentalPaise, b.gstPaise, b.securityDepositPaise, b.payablePaise, b.gstRateBasisPoints, JSON.stringify(b),
      input.customer.name, input.customer.phone, input.customer.email, input.customer.address, input.customer.emergencyContact,
      input.reviewExpiresAt, input.paymentExpiresAt, input.actor?.userId ?? null, input.clientRequestId, input.note ?? null,
      input.status === 'CONFIRMED' ? 'HELD' : 'NONE',
    ],
  ))!;

  await db.query(`INSERT INTO booking_events (booking_id, from_status, to_status, actor_id, note) VALUES ($1, NULL, $2, $3, $4)`, [bookingId, input.status, input.actor?.userId ?? null, input.note ?? null]);
  await audit(db, {
    actor: input.actor,
    action: 'booking.created',
    entityType: 'booking',
    entityId: bookingId,
    after: { reference: booking.reference, status: input.status, channel: input.channel, unitId, period: [from.toISOString(), to.toISOString()], allocation: allocStatus, payablePaise: b.payablePaise },
    ip: input.ip,
  });
  return { booking, expired };
}

/** Sum of captured payments minus refunds already issued for a booking. */
export async function netPaid(db: Db, bookingId: string): Promise<number> {
  const r = await one<{ paid: number; refunded: number }>(
    db,
    `SELECT COALESCE((SELECT sum(amount_paise) FROM payments WHERE booking_id = $1 AND status = 'CAPTURED'), 0)::int AS paid,
            COALESCE((SELECT sum(amount_paise) FROM refunds WHERE booking_id = $1 AND status <> 'FAILED'), 0)::int AS refunded`,
    [bookingId],
  );
  return (r?.paid ?? 0) - (r?.refunded ?? 0);
}

/** What a customer gets back if they cancel now. Pure, so it is easy to test and to show before confirming. */
export function cancellationPreview(b: Pick<BookingRow, 'status' | 'pickup_at' | 'rental_paise' | 'gst_paise' | 'deposit_paise'>, paidPaise: number, settings: Settings, now = new Date()): CancellationPreview | null {
  if (b.status === 'IN_REVIEW' || b.status === 'APPROVED') {
    return { refundPaise: 0, chargedPaise: 0, policy: 'Nothing has been charged yet, so cancelling is free.' };
  }
  if (b.status !== 'CONFIRMED' || b.pickup_at.getTime() <= now.getTime()) return null;
  const hoursLeft = (b.pickup_at.getTime() - now.getTime()) / 3_600_000;
  let refund: number;
  let policy: string;
  if (hoursLeft >= settings.freeCancellationHours) {
    refund = paidPaise;
    policy = `Full refund: more than ${settings.freeCancellationHours} hours before pickup.`;
  } else {
    const rentalPart = Math.round(((b.rental_paise + b.gst_paise) * settings.lateCancellationRefundPct) / 100);
    refund = Math.min(paidPaise, b.deposit_paise + rentalPart);
    policy = `Within ${settings.freeCancellationHours} hours of pickup: ${settings.lateCancellationRefundPct}% of the rental and GST plus the full deposit is refunded.`;
  }
  return { refundPaise: Math.max(0, refund), chargedPaise: Math.max(0, paidPaise - refund), policy };
}

/**
 * Records refunds (PENDING) against a booking's captured payments, newest first.
 * The provider call happens after commit (see payments/refunds.ts) so a slow gateway never holds a lock.
 */
export type RefundPurpose = 'DEPOSIT' | 'CANCELLATION' | 'ADJUSTMENT';

/**
 * Every refund waits for an admin (D-037): this records a request with a suggested amount, capped at what is still
 * refundable on the booking. Returns null when nothing was paid (or everything is already refunded). The money moves
 * only when an admin approves the request (staff routes: /refund-requests/:id/approve), which calls queueRefund.
 */
export async function requestRefund(db: Db, bookingId: string, suggestedPaise: number, reason: string, actor: Actor, purpose: RefundPurpose): Promise<{ id: string; suggestedPaise: number } | null> {
  const existing = await one<{ id: string; suggested_paise: number }>(
    db,
    `SELECT id, suggested_paise FROM refund_requests WHERE booking_id = $1 AND purpose = $2 AND status = 'PENDING' ORDER BY created_at DESC LIMIT 1`,
    [bookingId, purpose],
  );
  if (existing) return { id: existing.id, suggestedPaise: existing.suggested_paise };
  const refundable = await netPaid(db, bookingId);
  if (refundable <= 0) return null;
  const suggested = Math.max(0, Math.min(Math.round(suggestedPaise), refundable));
  const r = await one<{ id: string }>(
    db,
    `INSERT INTO refund_requests (booking_id, purpose, suggested_paise, reason, requested_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [bookingId, purpose, suggested, reason, actor?.userId ?? null],
  );
  await audit(db, { actor, action: 'refund.requested', entityType: 'booking', entityId: bookingId, after: { requestId: r!.id, suggestedPaise: suggested, refundablePaise: refundable, purpose, reason } });
  return { id: r!.id, suggestedPaise: suggested };
}

export async function queueRefund(db: Db, bookingId: string, amountPaise: number, reason: string, actor: Actor, purpose: RefundPurpose, requestId: string | null = null): Promise<string[]> {
  if (amountPaise <= 0) return [];
  const payments = await query<{ id: string; amount_paise: number; refunded: number }>(
    db,
    `SELECT p.id, p.amount_paise, COALESCE((SELECT sum(r.amount_paise) FROM refunds r WHERE r.payment_id = p.id AND r.status <> 'FAILED'), 0)::int AS refunded
       FROM payments p WHERE p.booking_id = $1 AND p.status = 'CAPTURED' ORDER BY p.captured_at DESC`,
    [bookingId],
  );
  const ids: string[] = [];
  let remaining = amountPaise;
  for (const p of payments) {
    const available = p.amount_paise - p.refunded;
    if (available <= 0 || remaining <= 0) continue;
    const amount = Math.min(available, remaining);
    const r = await one<{ id: string }>(
      db,
      `INSERT INTO refunds (payment_id, booking_id, amount_paise, reason, status, created_by, purpose, request_id) VALUES ($1, $2, $3, $4, 'PENDING', $5, $6, $7) RETURNING id`,
      [p.id, bookingId, amount, reason, actor?.userId ?? null, purpose, requestId],
    );
    await audit(db, { actor, action: 'refund.queued', entityType: 'booking', entityId: bookingId, after: { refundId: r!.id, amountPaise: amount, reason } });
    ids.push(r!.id);
    remaining -= amount;
  }
  return ids;
}
