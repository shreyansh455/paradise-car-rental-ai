import { Router } from 'express';
import { z } from 'zod';
import { one, pool, query, tx } from '../../db/pool.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { clientIp, parse, requireAuth } from '../../lib/http.ts';
import { consume } from '../../lib/rate-limit.ts';
import { getSettings } from '../../lib/settings.ts';
import { formatIst, normalizePhone } from '../../lib/format.ts';
import { emitRealtime } from '../../lib/realtime.ts';
import { validateTrip } from './trip.ts';
import { cancellationPreview, createBookingWithHold, lockBooking, netPaid, requestRefund, transition, type BookingRow } from './service.ts';
import { toBookings } from './view.ts';
import { assertDocumentsReady } from '../documents/service.ts';
import { announceRefundRequest, notify, notifyStaff } from '../notifications/service.ts';
import { createOrder, payDemo, verifyCheckout } from '../payments/service.ts';
import { reserveCouponForBooking } from '../coupons/service.ts';
import { renderInvoice } from './invoice.ts';
import type { Booking, DocumentType, Paginated, PriceBreakdown } from '../../../../shared/api-types.ts';

/** Unpaid booking requests (in review or approved) one customer may have open at once. */
const MAX_OPEN_UNPAID = 2;

export const bookingsRouter = Router();

export const customerSchema = z
  .object({
    name: z.string().trim().min(2, 'Enter the driver’s full name.').max(80),
    phone: z.string().trim().min(10).max(16),
    email: z.email('Enter a valid email address.').max(254).nullish(),
    address: z.string().trim().min(10, 'Enter the full address.').max(300),
    emergencyContact: z.string().trim().min(10).max(16),
  })
  .transform((c, ctx) => {
    let phone = '';
    let emergency = '';
    try {
      phone = normalizePhone(c.phone, 'customer.phone');
    } catch {
      ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Enter a valid 10-digit mobile number.' });
    }
    try {
      emergency = normalizePhone(c.emergencyContact, 'customer.emergencyContact');
    } catch {
      ctx.addIssue({ code: 'custom', path: ['emergencyContact'], message: 'Enter a valid 10-digit mobile number.' });
    }
    if (phone && phone === emergency) ctx.addIssue({ code: 'custom', path: ['emergencyContact'], message: 'Use a different number from the driver’s.' });
    return { name: c.name, phone, email: c.email?.toLowerCase() ?? null, address: c.address, emergencyContact: emergency };
  });

const idParam = z.uuid('Booking not found.');

async function loadOwn(userId: string, id: string): Promise<BookingRow> {
  const b = await one<BookingRow>(pool, 'SELECT * FROM bookings WHERE id = $1 AND user_id = $2', [id, userId]);
  if (!b) throw notFound('Booking');
  return b;
}

// POST /v1/bookings  (submit a request; holds the car while staff review documents)
bookingsRouter.post('/', async (req, res) => {
  const auth = requireAuth(req);
  const body = parse(
    z.object({
      quoteId: z.uuid('Your price has expired. Check the price again.'),
      customer: customerSchema,
      acceptTerms: z.literal(true, 'Please accept the rental terms.'),
      clientRequestId: z.string().min(8).max(64),
    }),
    req.body,
  );
  await consume(`booking:create:${auth.userId}`, 15, 3600, 'Too many booking requests. Please try again later.');
  const settings = await getSettings();

  const existing = await one<BookingRow>(pool, 'SELECT * FROM bookings WHERE user_id = $1 AND client_request_id = $2', [auth.userId, body.clientRequestId]);
  if (existing) {
    res.status(200).json((await toBookings(pool, [existing], settings))[0]);
    return;
  }

  const quote = await one<{ id: string; user_id: string | null; vehicle_id: string; pickup_city: string; pickup_at: Date; drop_at: Date; breakdown: PriceBreakdown; expires_at: Date }>(
    pool,
    'SELECT * FROM price_quotes WHERE id = $1',
    [body.quoteId],
  );
  if (!quote || quote.expires_at.getTime() <= Date.now() || (quote.user_id && quote.user_id !== auth.userId)) {
    throw conflict('QUOTE_EXPIRED', 'Your price has expired. Check the price again to continue.');
  }
  const required: DocumentType[] = settings.requireAadhaar ? ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK'] : ['DL_FRONT', 'DL_BACK'];
  await assertDocumentsReady(pool, auth.userId, required);
  const trip = await validateTrip(pool, { vehicleId: quote.vehicle_id, pickupCity: quote.pickup_city, pickupAt: quote.pickup_at.toISOString(), dropAt: quote.drop_at.toISOString() }, settings);

  const now = Date.now();
  const reviewExpiresAt = new Date(Math.min(now + settings.reviewWindowMinutes * 60_000, trip.pickupAt.getTime()));
  const { booking, expired } = await tx(async (client) => {
    // Each request holds a car for staff review: at most MAX_OPEN_UNPAID unpaid ones per customer, so nobody can tie up
    // the fleet. Counted under a per-customer lock, so parallel requests (two tabs, a script) cannot all slip past it.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`booking-create:${auth.userId}`]);
    const open = await one<{ n: number }>(client, `SELECT count(*)::int AS n FROM bookings WHERE user_id = $1 AND status IN ('IN_REVIEW', 'APPROVED')`, [auth.userId]);
    if ((open?.n ?? 0) >= MAX_OPEN_UNPAID) throw conflict('TOO_MANY_OPEN', `You already have ${MAX_OPEN_UNPAID} booking requests waiting for approval or payment. Complete or cancel one first.`);
    const result = await createBookingWithHold(client, {
      userId: auth.userId,
      vehicleId: quote.vehicle_id,
      pickupCity: quote.pickup_city,
      trip,
      settings,
      status: 'IN_REVIEW',
      channel: 'APP',
      breakdown: quote.breakdown,
      quoteId: quote.id,
      customer: body.customer,
      reviewExpiresAt,
      paymentExpiresAt: null,
      actor: auth,
      clientRequestId: body.clientRequestId,
      ip: clientIp(req),
    });
    // Concurrency-safe coupon reservation inside the booking transaction (re-validates limits under advisory lock).
    if (quote.breakdown.coupon?.code) {
      const veh = await one<{ id: string; category: string }>(client, `SELECT id, category FROM vehicles WHERE id = $1`, [quote.vehicle_id]);
      const reserved = await reserveCouponForBooking(client, {
        code: quote.breakdown.coupon.code,
        bookingId: result.booking.id,
        userId: auth.userId,
        vehicle: veh!,
        cityCode: quote.pickup_city,
        breakdown: quote.breakdown,
        reservedUntil: reviewExpiresAt,
      });
      await client.query(
        `UPDATE bookings
            SET coupon_id = $2, coupon_code = $3, discount_paise = $4, original_rental_paise = $5,
                rental_paise = $6, gst_paise = $7, total_paise = $8, breakdown = $9
          WHERE id = $1`,
        [
          result.booking.id,
          reserved.couponId,
          reserved.couponCode,
          reserved.discountPaise,
          reserved.originalRentalPaise,
          reserved.breakdown.rentalPaise,
          reserved.breakdown.gstPaise,
          reserved.breakdown.payablePaise,
          JSON.stringify(reserved.breakdown),
        ],
      );
      result.booking.coupon_id = reserved.couponId;
      result.booking.coupon_code = reserved.couponCode;
      result.booking.discount_paise = reserved.discountPaise;
      result.booking.original_rental_paise = reserved.originalRentalPaise;
      result.booking.rental_paise = reserved.breakdown.rentalPaise;
      result.booking.gst_paise = reserved.breakdown.gstPaise;
      result.booking.total_paise = reserved.breakdown.payablePaise;
      result.booking.breakdown = reserved.breakdown;
    }
    // Fill in missing profile details so the next booking is quicker.
    await client.query(
      `UPDATE users SET name = COALESCE(name, $2), address = COALESCE(address, $3), emergency_contact = COALESCE(emergency_contact, $4), updated_at = now() WHERE id = $1`,
      [auth.userId, body.customer.name, body.customer.address, body.customer.emergencyContact],
    );
    return result;
  });

  emitRealtime('booking:created', { bookingId: booking.id, reference: booking.reference, status: booking.status, cityCode: booking.pickup_city, vehicleId: booking.vehicle_id, unitId: booking.unit_id }, { userId: auth.userId, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
  emitRealtime('inventory:updated', { vehicleId: booking.vehicle_id, unitId: booking.unit_id, cityCode: booking.pickup_city }, { rooms: ['staff:fleet', 'staff:bookings'] });
  await notify(auth.userId, {
    type: 'BOOKING_SUBMITTED',
    title: 'Request received',
    body: `We are checking your documents for ${booking.reference}. Expect an answer by ${formatIst(reviewExpiresAt)}.`,
    link: `/booking/${booking.id}`,
  });
  await notifyStaff('bookings:review', { type: 'STAFF_REVIEW_NEEDED', title: 'New booking to review', body: `${booking.reference}: ${booking.customer_name}, pickup ${formatIst(booking.pickup_at)}.`, link: `/staff/booking/${booking.id}` });
  for (const e of expired) {
    emitRealtime('booking:updated', { bookingId: e.id, reference: e.reference, status: 'EXPIRED', cityCode: e.pickup_city, vehicleId: e.vehicle_id, unitId: e.unit_id }, { userId: e.user_id, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
    emitRealtime('inventory:updated', { vehicleId: e.vehicle_id, unitId: e.unit_id, cityCode: e.pickup_city }, { rooms: ['staff:fleet', 'staff:bookings'] });
    await notify(e.user_id, { type: 'BOOKING_EXPIRED', title: 'Booking request expired', body: `${e.reference} has expired and the car was released.`, link: `/booking/${e.id}` });
  }

  res.status(201).json((await toBookings(pool, [booking], settings))[0]);
});

// GET /v1/bookings?scope=upcoming|past|cancelled|all
bookingsRouter.get('/', async (req, res) => {
  const auth = requireAuth(req);
  const q = parse(z.object({ scope: z.enum(['upcoming', 'past', 'cancelled', 'all']).default('all'), limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.string().max(20).optional() }), req.query);
  const filter = {
    upcoming: `status IN ('IN_REVIEW','APPROVED','CONFIRMED','ON_RENT')`,
    past: `status = 'COMPLETED'`,
    cancelled: `status IN ('CANCELLED','REJECTED','EXPIRED')`,
    all: 'TRUE',
  }[q.scope];
  const order = q.scope === 'upcoming' ? 'pickup_at ASC' : 'created_at DESC';
  const offset = q.cursor ? Number.parseInt(Buffer.from(q.cursor, 'base64url').toString(), 10) || 0 : 0;
  const rows = await query<BookingRow>(pool, `SELECT * FROM bookings WHERE user_id = $1 AND ${filter} ORDER BY ${order} LIMIT $2 OFFSET $3`, [auth.userId, q.limit + 1, offset]);
  const items = await toBookings(pool, rows.slice(0, q.limit), await getSettings());
  res.json({ items, nextCursor: rows.length > q.limit ? Buffer.from(String(offset + q.limit)).toString('base64url') : null } satisfies Paginated<Booking>);
});

// GET /v1/bookings/:id
bookingsRouter.get('/:id', async (req, res) => {
  const auth = requireAuth(req);
  const b = await loadOwn(auth.userId, parse(idParam, req.params.id));
  res.json((await toBookings(pool, [b], await getSettings()))[0]);
});

// POST /v1/bookings/:id/cancel
bookingsRouter.post('/:id/cancel', async (req, res) => {
  const auth = requireAuth(req);
  const id = parse(idParam, req.params.id);
  const body = parse(z.object({ reason: z.string().trim().min(3, 'Tell us briefly why you are cancelling.').max(300) }), req.body);
  const settings = await getSettings();
  let request: { id: string; suggestedPaise: number } | null = null;
  const updated = await tx(async (db) => {
    const b = await lockBooking(db, id);
    if (!b || b.user_id !== auth.userId) throw notFound('Booking');
    const preview = cancellationPreview(b, await netPaid(db, b.id), settings);
    if (!preview) throw conflict('CANNOT_CANCEL', 'This booking can no longer be cancelled. Please contact support.');
    const next = await transition(db, b, 'CANCELLED', auth, body.reason, { cancelled_at: new Date(), cancelled_by: auth.userId, cancellation_reason: body.reason, deposit_status: preview.refundPaise > 0 ? 'REFUNDED' : b.deposit_status }, clientIp(req));
    // The refund waits for an admin to approve it and set the amount (D-037); the policy amount is the suggestion.
    request = await requestRefund(db, b.id, preview.refundPaise, `Customer cancellation: ${body.reason}`, auth, 'CANCELLATION');
    return next;
  });
  const req2 = request as { id: string; suggestedPaise: number } | null;
  emitRealtime('booking:cancelled', { bookingId: updated.id, reference: updated.reference, status: updated.status, cityCode: updated.pickup_city, vehicleId: updated.vehicle_id, unitId: updated.unit_id }, { userId: auth.userId, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
  emitRealtime('inventory:updated', { vehicleId: updated.vehicle_id, unitId: updated.unit_id, cityCode: updated.pickup_city }, { rooms: ['staff:fleet', 'staff:bookings'] });
  await notify(auth.userId, {
    type: 'BOOKING_CANCELLED',
    title: 'Booking cancelled',
    body: `${updated.reference} is cancelled.${req2 ? ' Your refund is being reviewed by Paradise; we will tell you as soon as it is approved.' : ''}`,
    link: `/booking/${updated.id}`,
  });
  if (req2) await announceRefundRequest(updated, req2.suggestedPaise, 'Customer cancelled');
  res.json((await toBookings(pool, [updated], settings))[0]);
});

// POST /v1/bookings/:id/payment-order  (only after staff approval)
bookingsRouter.post('/:id/payment-order', async (req, res) => {
  const auth = requireAuth(req);
  await consume(`payorder:${auth.userId}`, 20, 3600);
  res.status(201).json(await createOrder(parse(idParam, req.params.id), auth.userId));
});

// POST /v1/bookings/:id/payment-verify
bookingsRouter.post('/:id/payment-verify', async (req, res) => {
  const auth = requireAuth(req);
  const id = parse(idParam, req.params.id);
  const body = parse(
    z.object({ razorpayOrderId: z.string().regex(/^order_\w+$/), razorpayPaymentId: z.string().regex(/^pay_\w+$/), razorpaySignature: z.string().regex(/^[a-f0-9]{64}$/) }),
    req.body,
  );
  const result = await verifyCheckout(auth.userId, body.razorpayOrderId, body.razorpayPaymentId, body.razorpaySignature);
  if (result.bookingId !== id) throw badRequest('PAYMENT_MISMATCH', 'This payment belongs to a different booking.');
  const b = await loadOwn(auth.userId, id);
  res.json((await toBookings(pool, [b], await getSettings()))[0]);
});

// POST /v1/bookings/:id/demo-payment  (TEMPORARY test checkout, development only: no money moves; D-027)
bookingsRouter.post('/:id/demo-payment', async (req, res) => {
  const auth = requireAuth(req);
  const id = parse(idParam, req.params.id);
  const body = parse(z.object({ method: z.enum(['upi', 'card', 'netbanking']), outcome: z.enum(['SUCCESS', 'FAILURE']).default('SUCCESS') }), req.body);
  await consume(`payorder:${auth.userId}`, 20, 3600);
  await payDemo(auth.userId, id, body.method, body.outcome, clientIp(req));
  const b = await loadOwn(auth.userId, id);
  res.json((await toBookings(pool, [b], await getSettings()))[0]);
});

// GET /v1/bookings/:id/invoice  (HTML receipt/invoice the app turns into a PDF)
bookingsRouter.get('/:id/invoice', async (req, res) => {
  const auth = requireAuth(req);
  const b = await loadOwn(auth.userId, parse(idParam, req.params.id));
  const payments = await query<{ amount_paise: number; method: string | null; provider: string; provider_payment_id: string | null; captured_at: Date }>(
    pool,
    `SELECT amount_paise, method, provider, provider_payment_id, captured_at FROM payments WHERE booking_id = $1 AND status = 'CAPTURED' ORDER BY captured_at`,
    [b.id],
  );
  if (!payments.length) throw conflict('NO_INVOICE', 'An invoice is available once the booking is paid.');
  const refunds = await query<{ amount_paise: number; status: string; reason: string; created_at: Date }>(pool, `SELECT amount_paise, status, reason, created_at FROM refunds WHERE booking_id = $1 AND status <> 'FAILED' ORDER BY created_at`, [b.id]);
  const vehicle = await one<{ name: string; brand: string }>(pool, 'SELECT name, brand FROM vehicles WHERE id = $1', [b.vehicle_id]);
  res.set('Cache-Control', 'no-store').type('html').send(renderInvoice(b, vehicle!, payments, refunds));
});
