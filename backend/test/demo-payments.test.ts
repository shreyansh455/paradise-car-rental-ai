/**
 * TEMPORARY test checkout (D-027): development only, no money moves, stored as provider 'DEMO'.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Harness } from './helpers.ts';

let h: Harness;
let helpers: typeof import('./helpers.ts');
let api: ReturnType<typeof import('./helpers.ts').client>;
let admin: { token: string };

before(async () => {
  // Switch the test checkout on before the app's config module loads (no Razorpay keys in this process).
  Object.assign(process.env, { DEMO_PAYMENTS: 'true' });
  delete process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_SECRET;
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  admin = await helpers.staffLogin(h);
});
after(async () => {
  await h.close();
});

async function approvedBooking(vehicleId: string, startDay: number, endDay: number) {
  const c = await helpers.otpLogin(h);
  await helpers.uploadAllDocuments(h, c.token);
  const b = await helpers.book(h, c.token, c.phone, vehicleId, helpers.istAt(startDay), helpers.istAt(endDay));
  assert.equal(b.status, 201, JSON.stringify(b.body));
  return { c, b: b.body };
}

describe('test checkout (DEMO_PAYMENTS)', () => {
  test('is announced in the config, and only opens after approval', async () => {
    const cfg = await api.get('/v1/config');
    assert.equal(cfg.body.demoPayments, true);
    assert.equal(cfg.body.paymentsEnabled, false);
    const { c, b } = await approvedBooking('swift-01', 10, 12);
    const early = await api.post(`/v1/bookings/${b.id}/demo-payment`, { method: 'upi' }, { token: c.token });
    assert.equal(early.status, 409);
    assert.equal(early.body.error.code, 'PAYMENT_NOT_ALLOWED');
  });

  test('a failed test payment leaves the booking unpaid; a successful one confirms it, labelled as a test', async () => {
    const { c, b } = await approvedBooking('baleno-01', 10, 11);
    await api.post(`/v1/staff/bookings/${b.id}/approve`, {}, { token: admin.token });
    const approved = await api.get(`/v1/bookings/${b.id}`, { token: c.token });
    assert.equal(approved.body.canPay, true);

    const fail = await api.post(`/v1/bookings/${b.id}/demo-payment`, { method: 'card', outcome: 'FAILURE' }, { token: c.token });
    assert.equal(fail.status, 200, JSON.stringify(fail.body));
    assert.equal(fail.body.status, 'APPROVED');

    const ok = await api.post(`/v1/bookings/${b.id}/demo-payment`, { method: 'upi' }, { token: c.token });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.status, 'CONFIRMED');
    const captured = ok.body.payments.find((p: { status: string }) => p.status === 'CAPTURED');
    assert.equal(captured.method, 'Test payment (UPI) · no money received');
    assert.equal(captured.amountPaise, b.breakdown.payablePaise);
    const row = await h.db.pool.query(`SELECT provider FROM payments WHERE booking_id = $1 AND status = 'CAPTURED'`, [b.id]);
    assert.equal(row.rows[0].provider, 'DEMO');
    const invoice = await fetch(`${h.base}/v1/bookings/${b.id}/invoice`, { headers: { authorization: `Bearer ${c.token}` } });
    assert.ok((await invoice.text()).includes('TEST payment (UPI), no money received'));

    // Paying twice is refused (booking already confirmed).
    assert.equal((await api.post(`/v1/bookings/${b.id}/demo-payment`, { method: 'upi' }, { token: c.token })).status, 409);
  });

  test('another customer cannot pay for the booking, and an approved refund of a test payment settles at once', async () => {
    const { c, b } = await approvedBooking('dzire-01', 12, 14);
    await api.post(`/v1/staff/bookings/${b.id}/approve`, {}, { token: admin.token });
    const other = await helpers.otpLogin(h);
    assert.equal((await api.post(`/v1/bookings/${b.id}/demo-payment`, { method: 'upi' }, { token: other.token })).status, 404);
    assert.equal((await api.post(`/v1/bookings/${b.id}/demo-payment`, { method: 'paypal' }, { token: c.token })).status, 400);
    assert.equal((await api.post(`/v1/bookings/${b.id}/demo-payment`, { method: 'netbanking' }, { token: c.token })).body.status, 'CONFIRMED');
    const cancel = await api.post(`/v1/staff/bookings/${b.id}/cancel`, { reason: 'Test cancellation' }, { token: admin.token });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    await helpers.approveRefunds(h, admin.token, b.id);
    const refunds = await h.db.pool.query(`SELECT status, provider_refund_id FROM refunds WHERE booking_id = $1`, [b.id]);
    assert.ok(refunds.rows.length > 0);
    assert.ok(refunds.rows.every((r: { status: string; provider_refund_id: string }) => r.status === 'PROCESSED' && r.provider_refund_id.startsWith('demo_rfnd_')));
  });
});
