import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { KEY_ID, KEY_SECRET, WEBHOOK_SECRET, simulateCheckout, startFakeRazorpay, state, webhookSignature } from './fake-razorpay.ts';
import type { Server } from 'node:http';
import type { Harness } from './helpers.ts';

let h: Harness;
let rp: { base: string; server: Server };
let helpers: typeof import('./helpers.ts');
let api: ReturnType<typeof import('./helpers.ts').client>;
let admin: { token: string };

before(async () => {
  rp = await startFakeRazorpay();
  // Configure the gateway before the app's config module loads.
  Object.assign(process.env, { RAZORPAY_KEY_ID: KEY_ID, RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET, RAZORPAY_API_BASE: rp.base });
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  admin = await helpers.staffLogin(h);
});
after(async () => {
  await h.close();
  rp.server.close();
});

/** A customer with an approved booking, ready to pay. */
async function approvedBooking(vehicleId: string, startDay: number, endDay: number) {
  const c = await helpers.otpLogin(h);
  await helpers.uploadAllDocuments(h, c.token);
  const b = await helpers.book(h, c.token, c.phone, vehicleId, helpers.istAt(startDay), helpers.istAt(endDay));
  assert.equal(b.status, 201, JSON.stringify(b.body));
  return { c, b: b.body };
}

async function postWebhook(event: unknown, eventId: string, signature?: string) {
  const raw = JSON.stringify(event);
  return fetch(`${h.base}/v1/payments/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature ?? webhookSignature(raw), 'x-razorpay-event-id': eventId },
    body: raw,
  });
}

describe('payment gating', () => {
  test('payment opens only after staff approval, for the server-computed amount', async () => {
    const { c, b } = await approvedBooking('swift-01', 10, 12);
    const early = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    assert.equal(early.status, 409);
    assert.equal(early.body.error.code, 'PAYMENT_NOT_ALLOWED');
    await api.post(`/v1/staff/bookings/${b.id}/approve`, {}, { token: admin.token });
    const order = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    assert.equal(order.status, 201, JSON.stringify(order.body));
    assert.equal(order.body.amountPaise, b.breakdown.payablePaise);
    assert.equal(order.body.keyId, KEY_ID);
    assert.ok(!JSON.stringify(order.body).includes(KEY_SECRET));
    const again = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    assert.equal(again.body.orderId, order.body.orderId, 'retries reuse the same order');
  });
});

describe('checkout verification', () => {
  test('a forged signature is rejected and the booking stays unpaid', async () => {
    const { c, b } = await approvedBooking('baleno-01', 10, 11);
    await api.post(`/v1/staff/bookings/${b.id}/approve`, {}, { token: admin.token });
    const order = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    const result = simulateCheckout(order.body.orderId);
    const forged = await api.post(`/v1/bookings/${b.id}/payment-verify`, { ...result, razorpaySignature: 'a'.repeat(64) }, { token: c.token });
    assert.equal(forged.status, 400);
    assert.equal(forged.body.error.code, 'PAYMENT_SIGNATURE_INVALID');
    assert.equal((await api.get(`/v1/bookings/${b.id}`, { token: c.token })).body.status, 'APPROVED');
  });

  test('a valid payment is captured server-side and confirms the booking', async () => {
    const { c, b } = await approvedBooking('dzire-01', 10, 13);
    await api.post(`/v1/staff/bookings/${b.id}/approve`, {}, { token: admin.token });
    const order = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    const result = simulateCheckout(order.body.orderId, { status: 'authorized' });
    const verified = await api.post(`/v1/bookings/${b.id}/payment-verify`, result, { token: c.token });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    assert.equal(verified.body.status, 'CONFIRMED');
    assert.equal(verified.body.payments[0].status, 'CAPTURED');
    assert.equal(state.payments.get(result.razorpayPaymentId)!.status, 'captured', 'server captured the authorised payment');
    const invoice = await fetch(`${h.base}/v1/bookings/${b.id}/invoice`, { headers: { authorization: `Bearer ${c.token}` } });
    assert.equal(invoice.status, 200);
    const html = await invoice.text();
    assert.ok(html.includes(b.reference));
    assert.ok(html.includes('GST 18%'));
    const notes = await api.get('/v1/me/notifications', { token: c.token });
    assert.ok(notes.body.items.some((n: any) => n.type === 'BOOKING_CONFIRMED'));
  });

  test('a payment for the wrong amount does not confirm the booking', async () => {
    const { c, b } = await approvedBooking('i20-01', 10, 11);
    await api.post(`/v1/staff/bookings/${b.id}/approve`, {}, { token: admin.token });
    const order = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    const result = simulateCheckout(order.body.orderId, { amount: 100 });
    const r = await api.post(`/v1/bookings/${b.id}/payment-verify`, result, { token: c.token });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'PAYMENT_MISMATCH');
    assert.equal((await api.get(`/v1/bookings/${b.id}`, { token: c.token })).body.status, 'APPROVED');
  });
});

describe('webhooks', () => {
  test('rejects unsigned webhooks, applies signed ones once, and confirms without the app', async () => {
    const { c, b } = await approvedBooking('brezza-01', 10, 11);
    await api.post(`/v1/staff/bookings/${b.id}/approve`, {}, { token: admin.token });
    const order = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    const result = simulateCheckout(order.body.orderId, { status: 'captured' });
    const event = { event: 'payment.captured', payload: { payment: { entity: { id: result.razorpayPaymentId, order_id: order.body.orderId } } } };
    assert.equal((await postWebhook(event, 'evt_1', 'b'.repeat(64))).status, 400);
    assert.equal((await postWebhook(event, 'evt_1')).status, 200);
    assert.equal((await postWebhook(event, 'evt_1')).status, 200);
    const booking = await api.get(`/v1/bookings/${b.id}`, { token: c.token });
    assert.equal(booking.body.status, 'CONFIRMED');
    assert.equal(booking.body.payments.length, 1);
  });

  test('a failed payment keeps the booking approved so the customer can retry', async () => {
    const { c, b } = await approvedBooking('ertiga-01', 10, 11);
    await api.post(`/v1/staff/bookings/${b.id}/approve`, {}, { token: admin.token });
    const order = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    const failed = simulateCheckout(order.body.orderId, { status: 'failed' });
    assert.equal((await postWebhook({ event: 'payment.failed', payload: { payment: { entity: { id: failed.razorpayPaymentId, order_id: order.body.orderId } } } }, 'evt_fail')).status, 200);
    const booking = await api.get(`/v1/bookings/${b.id}`, { token: c.token });
    assert.equal(booking.body.status, 'APPROVED');
    assert.equal(booking.body.canPay, true);
    const notes = await api.get('/v1/me/notifications', { token: c.token });
    assert.ok(notes.body.items.some((n: any) => n.type === 'PAYMENT_FAILED'));
    // Retry succeeds.
    const retry = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    const ok = simulateCheckout(retry.body.orderId);
    assert.equal((await api.post(`/v1/bookings/${b.id}/payment-verify`, ok, { token: c.token })).body.status, 'CONFIRMED');
  });

  test('a late payment for a car that was rebooked is refunded automatically', async () => {
    const { c, b } = await approvedBooking('hyryder-01', 10, 11);
    await api.post(`/v1/staff/bookings/${b.id}/approve`, {}, { token: admin.token });
    const order = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    // Payment window lapses and someone else books the car.
    await h.db.pool.query(`UPDATE bookings SET payment_expires_at = now() - interval '1 minute' WHERE id = $1`, [b.id]);
    await h.db.pool.query(`UPDATE allocations SET hold_expires_at = now() - interval '1 minute' WHERE booking_id = $1`, [b.id]);
    const other = await approvedBooking('hyryder-01', 10, 11);
    assert.equal(other.b.status, 'IN_REVIEW');
    // Then the original customer's payment arrives.
    const late = simulateCheckout(order.body.orderId);
    const before = state.refunds.length;
    const r = await api.post(`/v1/bookings/${b.id}/payment-verify`, late, { token: c.token });
    assert.equal(r.body.status, 'EXPIRED');
    assert.equal(state.refunds.length, before + 1);
    assert.equal(state.refunds.at(-1)!.amount, b.breakdown.payablePaise);
    assert.equal(r.body.refunds[0].status, 'PROCESSED');
  });
});

describe('cancellations and deposits', () => {
  test('cancelling a paid booking well ahead refunds everything through Razorpay', async () => {
    const { c, b } = await approvedBooking('creta-01', 10, 12);
    await api.post(`/v1/staff/bookings/${b.id}/approve`, {}, { token: admin.token });
    const order = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    await api.post(`/v1/bookings/${b.id}/payment-verify`, simulateCheckout(order.body.orderId), { token: c.token });
    const before = await api.get(`/v1/bookings/${b.id}`, { token: c.token });
    assert.equal(before.body.cancellationPreview.refundPaise, b.breakdown.payablePaise);
    const cancelled = await api.post(`/v1/bookings/${b.id}/cancel`, { reason: 'Trip postponed' }, { token: c.token });
    assert.equal(cancelled.body.status, 'CANCELLED');
    assert.equal(cancelled.body.refunds[0].amountPaise, b.breakdown.payablePaise);
    assert.equal(cancelled.body.refunds[0].status, 'PROCESSED');
  });

  test('returning the car refunds the deposit minus a documented deduction', async () => {
    const { c, b } = await approvedBooking('scorpio-n-01', 10, 11);
    await api.post(`/v1/staff/bookings/${b.id}/approve`, {}, { token: admin.token });
    const order = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    await api.post(`/v1/bookings/${b.id}/payment-verify`, simulateCheckout(order.body.orderId), { token: c.token });
    // Pretend pickup is now, so the car can be handed over.
    await h.db.pool.query(`UPDATE bookings SET pickup_at = now() WHERE id = $1`, [b.id]);
    assert.equal((await api.post(`/v1/staff/bookings/${b.id}/start`, { odometerOutKm: 1000 }, { token: admin.token })).body.status, 'ON_RENT');
    const noReason = await api.post(`/v1/staff/bookings/${b.id}/complete`, { odometerInKm: 1200, deductionPaise: 50000 }, { token: admin.token });
    assert.equal(noReason.status, 400);
    const done = await api.post(`/v1/staff/bookings/${b.id}/complete`, { odometerInKm: 1200, deductionPaise: 50000, deductionReason: 'Fuel not refilled' }, { token: admin.token });
    assert.equal(done.body.status, 'COMPLETED');
    assert.equal(done.body.refunds.at(-1).amountPaise, b.breakdown.securityDepositPaise - 50000);
    const history = await api.get('/v1/me/payments', { token: c.token });
    assert.equal(history.body.items.length, 1);
  });
});

describe('fleet: odometer, service due, history and revenue', () => {
  /** A paid (CONFIRMED) booking whose pickup is now, so the car can be handed over. */
  async function confirmedNow(vehicleId: string, startDay: number, endDay: number) {
    const { c, b } = await approvedBooking(vehicleId, startDay, endDay);
    await api.post(`/v1/staff/bookings/${b.id}/approve`, {}, { token: admin.token });
    const order = await api.post(`/v1/bookings/${b.id}/payment-order`, {}, { token: c.token });
    await api.post(`/v1/bookings/${b.id}/payment-verify`, simulateCheckout(order.body.orderId), { token: c.token });
    await h.db.pool.query(`UPDATE bookings SET pickup_at = now() WHERE id = $1`, [b.id]);
    return { c, b };
  }

  test('handover and return record the odometer, who drove, and never let the reading go down', async () => {
    const { b } = await confirmedNow('xuv700-01', 20, 22);
    const staff = await api.get(`/v1/staff/bookings/${b.id}`, { token: admin.token });
    const unitId = staff.body.unitId as string;
    await h.db.pool.query(`UPDATE vehicle_units SET odometer_km = 52000, last_service_km = 45000, service_interval_km = 10000 WHERE id = $1`, [unitId]);

    const missing = await api.post(`/v1/staff/bookings/${b.id}/start`, {}, { token: admin.token });
    assert.equal(missing.status, 400);
    const backwards = await api.post(`/v1/staff/bookings/${b.id}/start`, { odometerOutKm: 51000 }, { token: admin.token });
    assert.equal(backwards.body.error.code, 'ODOMETER_TOO_LOW');
    const out = await api.post(`/v1/staff/bookings/${b.id}/start`, { odometerOutKm: 52010, drivenBy: 'Rahul Verma' }, { token: admin.token });
    assert.equal(out.body.status, 'ON_RENT');
    assert.equal(out.body.handover.odometerOutKm, 52010);
    assert.equal(out.body.handover.drivenBy, 'Rahul Verma');

    const fleetOnRent = (await api.get('/v1/staff/fleet', { token: admin.token })).body.find((u: { unitId: string }) => u.unitId === unitId);
    assert.equal(fleetOnRent.state, 'ON_RENT');
    assert.equal(fleetOnRent.current.drivenBy, 'Rahul Verma');

    const lower = await api.post(`/v1/staff/bookings/${b.id}/complete`, { odometerInKm: 52000 }, { token: admin.token });
    assert.equal(lower.body.error.code, 'ODOMETER_TOO_LOW');
    const back = await api.post(`/v1/staff/bookings/${b.id}/complete`, { odometerInKm: 52460 }, { token: admin.token });
    assert.equal(back.body.status, 'COMPLETED');
    assert.equal(back.body.handover.kmDriven, 450);

    const unit = await api.get(`/v1/staff/units/${unitId}`, { token: admin.token });
    assert.equal(unit.body.odometerKm, 52460);
    assert.equal(unit.body.nextServiceDueKm, 55000);
    assert.equal(unit.body.kmToService, 2540);
    const trip = unit.body.bookings.find((x: { bookingId: string }) => x.bookingId === b.id);
    assert.equal(trip.kmDriven, 450);
    assert.equal(trip.drivenBy, 'Rahul Verma');
    assert.equal(trip.rentalPaise, b.breakdown.rentalPaise);
    assert.equal(unit.body.months.length, 12);
    assert.ok(unit.body.revenueTotalPaise >= b.breakdown.rentalPaise);
  });

  test('recording a service resets the service-due counter and keeps the history', async () => {
    const fleet = (await api.get('/v1/staff/fleet', { token: admin.token })).body;
    const unitId = fleet.find((u: { vehicleId: string }) => u.vehicleId === 'xuv700-01').unitId;
    const future = await api.post(`/v1/staff/units/${unitId}/services`, { odometerKm: 52500, servicedOn: '2999-01-01' }, { token: admin.token });
    assert.equal(future.status, 400);
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const done = await api.post(`/v1/staff/units/${unitId}/services`, { odometerKm: 52500, servicedOn: today, costPaise: 450000, note: 'Oil and filters' }, { token: admin.token });
    assert.equal(done.status, 201);
    assert.equal(done.body.unit.lastServiceKm, 52500);
    assert.equal(done.body.unit.nextServiceDueKm, 62500);
    assert.equal(done.body.unit.services[0].note, 'Oil and filters');
    assert.ok(done.body.serviceId);
    const edited = await api.patch(`/v1/staff/units/${unitId}`, { registrationNumber: 'cg 07 ab 1234', serviceIntervalKm: 7500, color: 'Black' }, { token: admin.token });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.registrationNumber, 'CG 07 AB 1234');
    assert.equal(edited.body.nextServiceDueKm, 60000);
  });

  test('revenue is counted per month and per car; staff without reports:view see no money', async () => {
    const report = await api.get('/v1/staff/reports/revenue?months=3', { token: admin.token });
    assert.equal(report.status, 200);
    assert.equal(report.body.months.length, 3);
    assert.ok(report.body.totalPaise > 0);
    assert.ok(report.body.months.some((m: { byUnit: unknown[] }) => m.byUnit.length > 0));

    const desk = await helpers.staffLogin(h, 'STAFF', ['bookings:review']);
    const fleet = await api.get('/v1/staff/fleet', { token: desk.token });
    assert.equal(fleet.status, 200);
    assert.ok(fleet.body.every((u: { revenueTotalPaise: number | null }) => u.revenueTotalPaise === null));
    assert.equal((await api.get('/v1/staff/reports/revenue', { token: desk.token })).status, 403);
    const editAttempt = await api.patch(`/v1/staff/units/${fleet.body[0].unitId}`, { color: 'Red' }, { token: desk.token });
    assert.equal(editAttempt.status, 403);
  });
});
