import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { book, client, customer, fakeJpeg, istAt, nextPhone, otpLogin, staffLogin, startHarness, uploadAllDocuments, type Harness } from './helpers.ts';

let h: Harness;
let api: ReturnType<typeof client>;
let admin: { token: string };

before(async () => {
  h = await startHarness();
  api = client(h.base);
  admin = await staffLogin(h);
});
after(async () => h.close());

async function readyCustomer() {
  const c = await otpLogin(h);
  await uploadAllDocuments(h, c.token);
  return c;
}

describe('catalogue', () => {
  test('lists the seeded fleet with filters, sorting and pagination', async () => {
    const all = await api.get('/v1/vehicles?limit=50');
    assert.equal(all.status, 200);
    assert.equal(all.body.items.length, 14);
    const suvs = await api.get('/v1/vehicles?category=SUV&seatsMin=7&sort=price_asc');
    assert.ok(suvs.body.items.length > 0);
    assert.ok(suvs.body.items.every((v: any) => v.category === 'SUV' && v.seats >= 7));
    const prices = suvs.body.items.map((v: any) => v.basePricePaise);
    assert.deepEqual(prices, [...prices].sort((a: number, b: number) => a - b));
    const page1 = await api.get('/v1/vehicles?limit=5');
    const page2 = await api.get(`/v1/vehicles?limit=5&cursor=${page1.body.nextCursor}`);
    assert.equal(page2.body.items.length, 5);
    assert.notEqual(page1.body.items[0].id, page2.body.items[0].id);
    const search = await api.get('/v1/vehicles?q=scorpio');
    assert.equal(search.body.items.length, 2);
  });

  test('home feed: featured cars and offers generated from live pricing rules', async () => {
    const home = await api.get('/v1/home');
    assert.deepEqual(home.body.featured.map((v: any) => v.id).sort(), ['scorpio-n-01', 'xuv700-01']);
    assert.ok(home.body.offers.some((o: any) => o.id === 'early-bird'));
    assert.deepEqual(home.body.popular, []);
  });

  test('quotes validate trip rules', async () => {
    const tooSoon = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt: new Date(Date.now() + 30 * 60_000).toISOString(), dropAt: istAt(3) });
    assert.equal(tooSoon.status, 400);
    assert.equal(tooSoon.body.error.code, 'PICKUP_TOO_SOON');
    const badCity = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'MUMBAI', pickupAt: istAt(3), dropAt: istAt(4) });
    assert.equal(badCity.body.error.code, 'INVALID_CITY');
    const ok = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'DURG', pickupAt: istAt(3), dropAt: istAt(5) });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.available, true);
    assert.equal(ok.body.breakdown.rentalDays, 2);
    assert.equal(ok.body.breakdown.payablePaise, ok.body.breakdown.rentalPaise + ok.body.breakdown.gstPaise + 200000);
  });
});

describe('documents', () => {
  test('rejects files that are not images regardless of the declared type', async () => {
    const c = await otpLogin(h);
    const form = new FormData();
    form.append('type', 'DL_FRONT');
    form.append('file', new Blob([Buffer.from('%PDF-1.7 not an image at all....')], { type: 'image/jpeg' }), 'x.jpg');
    const r = await api.upload('/v1/me/documents', form, { token: c.token });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'UNSUPPORTED_FILE');
  });

  test('stores files encrypted; only staff with permission can read them, and views are audited', async () => {
    const c = await readyCustomer();
    const docs = await api.get('/v1/me/documents', { token: c.token });
    assert.equal(docs.body.documents.length, 4);
    const row = await h.db.one<{ id: string; storage_key: string }>(h.db.pool, `SELECT id, storage_key FROM documents WHERE user_id = $1 AND type = 'DL_FRONT' AND status = 'PENDING'`, [c.userId]);
    const { readFile } = await import('node:fs/promises');
    const path = await import('node:path');
    const onDisk = await readFile(path.resolve(process.env.DOCUMENT_STORAGE_DIR!, row!.storage_key.slice(0, 2), `${row!.storage_key}.bin`));
    assert.notDeepEqual(onDisk.subarray(0, 3), Buffer.from([0xff, 0xd8, 0xff]), 'file on disk must be encrypted');

    assert.equal((await api.get(`/v1/staff/documents/${row!.id}/file`, { token: c.token })).status, 403);
    const limited = await staffLogin(h, 'STAFF', ['bookings:review']);
    assert.equal((await api.get(`/v1/staff/documents/${row!.id}/file`, { token: limited.token })).status, 403);
    const res = await fetch(`${h.base}/v1/staff/documents/${row!.id}/file`, { headers: { authorization: `Bearer ${admin.token}` } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store, private');
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(bytes, Buffer.from(await fakeJpeg().arrayBuffer()));
    const audited = await h.db.one(h.db.pool, `SELECT 1 FROM audit_log WHERE action = 'document.viewed' AND entity_id = $1`, [row!.id]);
    assert.ok(audited);
  });
});

describe('booking requests and inventory', () => {
  test('booking requires uploaded documents', async () => {
    const c = await otpLogin(h);
    const r = await book(h, c.token, c.phone, 'baleno-01', istAt(10), istAt(12));
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'DOCUMENTS_MISSING');
  });

  test('a request holds the car; an overlapping request from someone else is refused', async () => {
    const a = await readyCustomer();
    const b = await readyCustomer();
    const first = await book(h, a.token, a.phone, 'dzire-01', istAt(6), istAt(8));
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.status, 'IN_REVIEW');
    assert.ok(first.body.reviewExpiresAt);
    assert.match(first.body.reference, /^PCR\d+$/);
    const clash = await book(h, b.token, b.phone, 'dzire-01', istAt(7), istAt(9));
    assert.equal(clash.status, 409);
    assert.equal(clash.body.error.code, 'NOT_AVAILABLE');
    // Turnaround buffer: drop-off at 10:00 blocks until 12:00.
    const back2back = await book(h, b.token, b.phone, 'dzire-01', istAt(8, 11), istAt(9, 11));
    assert.equal(back2back.status, 409);
    const later = await book(h, b.token, b.phone, 'dzire-01', istAt(8, 13), istAt(9, 13));
    assert.equal(later.status, 201);
    const cal = await api.get(`/v1/vehicles/dzire-01/availability?from=${istAt(6).slice(0, 10)}&days=3`);
    assert.deepEqual(cal.body.map((d: any) => d.status), ['partial', 'booked', 'partial']);
  });

  test('30 simultaneous requests for the same car and dates create exactly one booking', async () => {
    const customers = [];
    for (let i = 0; i < 30; i++) customers.push(await readyCustomer()); // sign-ups in sequence; the race below is what matters
    const quotes = await Promise.all(customers.map((c) => api.post('/v1/quotes', { vehicleId: 'creta-01', pickupCity: 'BHILAI', pickupAt: istAt(20), dropAt: istAt(22) }, { token: c.token })));
    const results = await Promise.all(
      customers.map((c, i) => api.post('/v1/bookings', { quoteId: quotes[i]!.body.id, customer: customer(c.phone), acceptTerms: true, clientRequestId: crypto.randomUUID() }, { token: c.token })),
    );
    const statuses = results.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 201).length, 1, `statuses: ${statuses.join(',')}`);
    assert.equal(statuses.filter((s) => s === 409).length, 29);
    const live = await h.db.one<{ n: number }>(h.db.pool, `SELECT count(*)::int AS n FROM allocations a JOIN vehicle_units u ON u.id = a.unit_id WHERE u.vehicle_id = 'creta-01' AND a.status <> 'RELEASED'`);
    assert.equal(live!.n, 1);
  });

  test('retrying with the same clientRequestId never creates a second booking', async () => {
    const c = await readyCustomer();
    const q = await api.post('/v1/quotes', { vehicleId: 'i20-01', pickupCity: 'BHILAI', pickupAt: istAt(15), dropAt: istAt(16) }, { token: c.token });
    const body = { quoteId: q.body.id, customer: customer(c.phone), acceptTerms: true, clientRequestId: crypto.randomUUID() };
    const r1 = await api.post('/v1/bookings', body, { token: c.token });
    const r2 = await api.post('/v1/bookings', body, { token: c.token });
    assert.equal(r1.status, 201);
    assert.equal(r2.status, 200);
    assert.equal(r1.body.id, r2.body.id);
  });

  test('a second unit of the same model takes the next customer', async () => {
    const units = await api.post('/v1/staff/vehicles/brezza-01/units', { registrationNumber: 'CG 07 AB 1234' }, { token: admin.token });
    assert.equal(units.status, 201);
    const a = await readyCustomer();
    const b = await readyCustomer();
    const c = await readyCustomer();
    assert.equal((await book(h, a.token, a.phone, 'brezza-01', istAt(30), istAt(31))).status, 201);
    assert.equal((await book(h, b.token, b.phone, 'brezza-01', istAt(30), istAt(31))).status, 201);
    assert.equal((await book(h, c.token, c.phone, 'brezza-01', istAt(30), istAt(31))).status, 409);
  });

  test('customers only see their own bookings', async () => {
    const a = await readyCustomer();
    const b = await otpLogin(h);
    const booking = await book(h, a.token, a.phone, 'ertiga-01', istAt(40), istAt(41));
    assert.equal((await api.get(`/v1/bookings/${booking.body.id}`, { token: b.token })).status, 404);
    assert.equal((await api.post(`/v1/bookings/${booking.body.id}/cancel`, { reason: 'not mine' }, { token: b.token })).status, 404);
  });
});

describe('staff review workflow', () => {
  test('approval opens the payment window and verifies documents; rejection releases the car', async () => {
    const a = await readyCustomer();
    const r = await book(h, a.token, a.phone, 'hyryder-01', istAt(12), istAt(13));
    const approve = await api.post(`/v1/staff/bookings/${r.body.id}/approve`, {}, { token: admin.token });
    assert.equal(approve.status, 200, JSON.stringify(approve.body));
    assert.equal(approve.body.status, 'APPROVED');
    assert.ok(approve.body.paymentExpiresAt);
    assert.ok(approve.body.documents.every((d: any) => d.status === 'VERIFIED'));
    // Approving twice is refused (compare-and-set on status).
    assert.equal((await api.post(`/v1/staff/bookings/${r.body.id}/approve`, {}, { token: admin.token })).status, 409);
    // Payments are not configured in this test run, so the app must not offer payment.
    const mine = await api.get(`/v1/bookings/${r.body.id}`, { token: a.token });
    assert.equal(mine.body.canPay, false);
    const order = await api.post(`/v1/bookings/${r.body.id}/payment-order`, {}, { token: a.token });
    assert.equal(order.status, 503);

    const b = await readyCustomer();
    const r2 = await book(h, b.token, b.phone, 'innova-01', istAt(12), istAt(13));
    const reject = await api.post(`/v1/staff/bookings/${r2.body.id}/reject`, { reason: 'Licence photo is blurry', rejectDocuments: ['DL_FRONT'] }, { token: admin.token });
    assert.equal(reject.body.status, 'REJECTED');
    const docs = await api.get('/v1/me/documents', { token: b.token });
    assert.equal(docs.body.documents.find((d: any) => d.type === 'DL_FRONT').status, 'REJECTED');
    // Car is free again, but this customer must re-upload the rejected document first.
    assert.equal((await book(h, b.token, b.phone, 'innova-01', istAt(12), istAt(13))).body.error.code, 'DOCUMENTS_MISSING');
    const c = await readyCustomer();
    assert.equal((await book(h, c.token, c.phone, 'innova-01', istAt(12), istAt(13))).status, 201);
    // The customer was notified.
    const notes = await api.get('/v1/me/notifications', { token: b.token });
    assert.ok(notes.body.items.some((n: any) => n.type === 'BOOKING_REJECTED'));
  });

  test('a hold whose review window lapsed expires and frees the car for the next customer', async () => {
    const a = await readyCustomer();
    const r = await book(h, a.token, a.phone, 'alcazar-01', istAt(14), istAt(15));
    await h.db.pool.query(`UPDATE bookings SET review_expires_at = now() - interval '1 minute' WHERE id = $1`, [r.body.id]);
    await h.db.pool.query(`UPDATE allocations SET hold_expires_at = now() - interval '1 minute' WHERE booking_id = $1`, [r.body.id]);
    // Another customer books immediately, before any job runs: the stale hold is cleared inline.
    const b = await readyCustomer();
    assert.equal((await book(h, b.token, b.phone, 'alcazar-01', istAt(14), istAt(15))).status, 201);
    const old = await api.get(`/v1/bookings/${r.body.id}`, { token: a.token });
    assert.equal(old.body.status, 'EXPIRED');
    assert.equal((await api.post(`/v1/staff/bookings/${r.body.id}/approve`, {}, { token: admin.token })).status, 409);
  });

  test('the scheduled job expires lapsed payment windows', async () => {
    const a = await readyCustomer();
    const r = await book(h, a.token, a.phone, 'thar-roxx-01', istAt(16), istAt(17));
    await api.post(`/v1/staff/bookings/${r.body.id}/approve`, {}, { token: admin.token });
    await h.db.pool.query(`UPDATE bookings SET payment_expires_at = now() - interval '1 minute' WHERE id = $1`, [r.body.id]);
    const { runJobsOnce } = await import('../src/jobs.ts');
    await runJobsOnce();
    const after = await api.get(`/v1/bookings/${r.body.id}`, { token: a.token });
    assert.equal(after.body.status, 'EXPIRED');
    const alloc = await h.db.one<{ status: string }>(h.db.pool, 'SELECT status FROM allocations WHERE booking_id = $1', [r.body.id]);
    assert.equal(alloc!.status, 'RELEASED');
  });

  test('cancelling before payment is free and releases the car', async () => {
    const a = await readyCustomer();
    const r = await book(h, a.token, a.phone, 'scorpio-s11-01', istAt(18), istAt(19));
    assert.equal(r.body.canCancel, true);
    assert.equal(r.body.cancellationPreview.refundPaise, 0);
    const c = await api.post(`/v1/bookings/${r.body.id}/cancel`, { reason: 'Plans changed' }, { token: a.token });
    assert.equal(c.body.status, 'CANCELLED');
    const b = await readyCustomer();
    assert.equal((await book(h, b.token, b.phone, 'scorpio-s11-01', istAt(18), istAt(19))).status, 201);
  });

  test('walk-in bookings use the same availability rules and record counter payments', async () => {
    const phone = nextPhone();
    const walkIn = await api.post(
      '/v1/staff/bookings',
      { vehicleId: 'swift-01', pickupCity: 'DURG', pickupAt: istAt(25), dropAt: istAt(27), channel: 'WALK_IN', customer: customer(phone), offlinePayment: { method: 'UPI', reference: 'UPI-REF-1' } },
      { token: admin.token },
    );
    assert.equal(walkIn.status, 201, JSON.stringify(walkIn.body));
    assert.equal(walkIn.body.status, 'CONFIRMED');
    assert.equal(walkIn.body.channel, 'WALK_IN');
    assert.equal(walkIn.body.payments[0].status, 'CAPTURED');
    // An app customer cannot take the same car now.
    const a = await readyCustomer();
    assert.equal((await book(h, a.token, a.phone, 'swift-01', istAt(26), istAt(28))).status, 409);
    // Nor can a phone booking.
    const phoneBooking = await api.post('/v1/staff/bookings', { vehicleId: 'swift-01', pickupCity: 'DURG', pickupAt: istAt(26), dropAt: istAt(27), channel: 'PHONE', customer: customer(nextPhone()) }, { token: admin.token });
    assert.equal(phoneBooking.status, 409);
    // Every change is in the audit log.
    const log = await api.get(`/v1/staff/audit?entityType=booking&entityId=${walkIn.body.id}`, { token: admin.token });
    assert.deepEqual(log.body.map((e: any) => e.action), ['booking.created', 'payment.offline_recorded']);
  });

  test('maintenance blocks cannot overlap bookings, and block bookings themselves', async () => {
    const unit = await h.db.one<{ id: string }>(h.db.pool, `SELECT id FROM vehicle_units WHERE vehicle_id = 'swift-01' LIMIT 1`);
    const clash = await api.post(`/v1/staff/units/${unit!.id}/blocks`, { from: istAt(25), to: istAt(26), note: 'Service' }, { token: admin.token });
    assert.equal(clash.status, 409);
    const ok = await api.post(`/v1/staff/units/${unit!.id}/blocks`, { from: istAt(50), to: istAt(52), note: 'Service' }, { token: admin.token });
    assert.equal(ok.status, 201);
    const a = await readyCustomer();
    assert.equal((await book(h, a.token, a.phone, 'swift-01', istAt(51), istAt(53))).status, 409);
    assert.equal((await api.del(`/v1/staff/blocks/${ok.body.id}`, undefined, { token: admin.token })).status, 204);
    assert.equal((await book(h, a.token, a.phone, 'swift-01', istAt(51), istAt(53))).status, 201);
  });

  test('the database itself rejects overlapping live allocations, whatever the code path', async () => {
    const unit = await h.db.one<{ id: string }>(h.db.pool, `SELECT id FROM vehicle_units WHERE vehicle_id = 'baleno-01' LIMIT 1`);
    await h.db.pool.query(`INSERT INTO allocations (unit_id, kind, status, period) VALUES ($1, 'MAINTENANCE', 'CONFIRMED', tstzrange(now() + interval '60 days', now() + interval '61 days'))`, [unit!.id]);
    await assert.rejects(
      h.db.pool.query(`INSERT INTO allocations (unit_id, kind, status, period) VALUES ($1, 'MAINTENANCE', 'CONFIRMED', tstzrange(now() + interval '60 days 12 hours', now() + interval '62 days'))`, [unit!.id]),
      (err: any) => err.code === '23P01',
    );
  });
});
