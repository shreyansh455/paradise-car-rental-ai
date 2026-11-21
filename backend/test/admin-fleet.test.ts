/**
 * Fleet finance, km tracking, record protection, service management, analytics and the admin assistant (D-023).
 * Every number asserted here is derived from bookings the test itself creates on the real database.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as helpers from './helpers.ts';
import { detectLanguage, parseCommand } from '../src/modules/staff/assistant.ts';

let h: helpers.Harness;
let api: ReturnType<typeof helpers.client>;
let admin: { token: string; userId: string };

before(async () => {
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  admin = await helpers.staffLogin(h);
});
after(async () => {
  await h.close();
});

const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** A walk-in booking (paid at the counter unless `paid` is false), moved to "pickup now" so it can be handed over. */
async function walkIn(vehicleId: string, startDay: number, endDay: number, paid = true) {
  const r = await api.post(
    '/v1/staff/bookings',
    {
      vehicleId,
      pickupCity: 'BHILAI',
      pickupAt: helpers.istAt(startDay),
      dropAt: helpers.istAt(endDay),
      channel: 'WALK_IN',
      customer: helpers.customer(helpers.nextPhone()),
      ...(paid ? { offlinePayment: { method: 'UPI', reference: `UPI-${Math.random().toString(36).slice(2, 10)}` } } : {}),
    },
    { token: admin.token },
  );
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await h.db.pool.query(`UPDATE bookings SET pickup_at = now() WHERE id = $1`, [r.body.id]);
  return r.body as { id: string; unitId: string; status: string; breakdown: { rentalPaise: number; rentalDays: number } };
}

const unitOf = async (vehicleId: string) => (await api.get('/v1/staff/fleet', { token: admin.token })).body.find((u: { vehicleId: string }) => u.vehicleId === vehicleId);

describe('booking km tracking and condition photos', () => {
  test('pickup and return record readings, times and photos; distance = return − pickup; every reading is kept', async () => {
    const b = await walkIn('i20-01', 3, 5);
    const photo = new FormData();
    photo.append('stage', 'PICKUP');
    photo.append('file', helpers.fakeJpeg(), 'front.jpg');
    const up = await api.upload(`/v1/staff/bookings/${b.id}/photos`, photo, { token: admin.token });
    assert.equal(up.status, 201, JSON.stringify(up.body));
    const bad = new FormData();
    bad.append('stage', 'PICKUP');
    bad.append('file', new Blob(['not an image at all, just text']), 'x.jpg');
    assert.equal((await api.upload(`/v1/staff/bookings/${b.id}/photos`, bad, { token: admin.token })).body.error.code, 'UNSUPPORTED_FILE');

    const handedAt = new Date(Date.now() - 30 * 60_000).toISOString();
    const out = await api.post(`/v1/staff/bookings/${b.id}/start`, { odometerOutKm: 20000, drivenBy: 'Vikram Sahu', handedOverAt: handedAt }, { token: admin.token });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(Date.parse(out.body.handover.handedOverAt), Date.parse(handedAt));
    assert.equal(out.body.handover.handedOverBy, 'Test Staff');
    const future = await api.post(`/v1/staff/bookings/${b.id}/complete`, { odometerInKm: 20100, returnedAt: new Date(Date.now() + 86_400_000).toISOString() }, { token: admin.token });
    assert.equal(future.status, 400, 'a return time in the future is refused');

    const ret = new FormData();
    ret.append('stage', 'RETURN');
    ret.append('file', helpers.fakeJpeg(), 'back.jpg');
    assert.equal((await api.upload(`/v1/staff/bookings/${b.id}/photos`, ret, { token: admin.token })).status, 201);

    // 5,000 km in a day is not believable: it needs an explicit confirmation.
    const odd = await api.post(`/v1/staff/bookings/${b.id}/complete`, { odometerInKm: 25000 }, { token: admin.token });
    assert.equal(odd.status, 409);
    assert.equal(odd.body.error.code, 'ODOMETER_UNUSUAL');
    const done = await api.post(`/v1/staff/bookings/${b.id}/complete`, { odometerInKm: 20412 }, { token: admin.token });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.handover.kmDriven, 412);
    assert.equal(done.body.handover.photos.length, 2);
    assert.deepEqual(done.body.handover.photos.map((p: { stage: string }) => p.stage).sort(), ['PICKUP', 'RETURN']);
    assert.deepEqual(done.body.handover.readings.map((r: { kind: string; readingKm: number }) => [r.kind, r.readingKm]), [['RETURN', 20412], ['PICKUP', 20000]]);

    const file = await fetch(`${h.base}${done.body.handover.photos[0].filePath}`, { headers: { authorization: `Bearer ${admin.token}` } });
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'image/jpeg');
    const c = await helpers.otpLogin(h);
    assert.equal((await fetch(`${h.base}${done.body.handover.photos[0].filePath}`, { headers: { authorization: `Bearer ${c.token}` } })).status, 403);
  });

  test('a big jump since the last reading at pickup needs confirmation', async () => {
    const b = await walkIn('i20-01', 8, 9);
    const jump = await api.post(`/v1/staff/bookings/${b.id}/start`, { odometerOutKm: 30000 }, { token: admin.token });
    assert.equal(jump.body.error.code, 'ODOMETER_UNUSUAL');
    const ok = await api.post(`/v1/staff/bookings/${b.id}/start`, { odometerOutKm: 30000, confirmUnusual: true }, { token: admin.token });
    assert.equal(ok.status, 200);
    const reading = (await h.db.pool.query(`SELECT reason FROM odometer_readings WHERE booking_id = $1 AND kind = 'PICKUP'`, [b.id])).rows[0];
    assert.match(reading.reason, /confirmed/);
    await api.post(`/v1/staff/bookings/${b.id}/complete`, { odometerInKm: 30150 }, { token: admin.token });
  });

  test('corrections need an admin, a reason and a confirmation; the old value stays in history', async () => {
    const b = await walkIn('baleno-01', 3, 4);
    await api.post(`/v1/staff/bookings/${b.id}/start`, { odometerOutKm: 41000 }, { token: admin.token });
    await api.post(`/v1/staff/bookings/${b.id}/complete`, { odometerInKm: 41300 }, { token: admin.token });

    const desk = await helpers.staffLogin(h, 'STAFF', ['bookings:review', 'bookings:manage', 'vehicles:manage']);
    const notAdmin = await api.post(`/v1/staff/bookings/${b.id}/odometer-correction`, { reading: 'RETURN', km: 41250, reason: 'Typo at the counter', confirm: true }, { token: desk.token });
    assert.equal(notAdmin.status, 403);
    const unconfirmed = await api.post(`/v1/staff/bookings/${b.id}/odometer-correction`, { reading: 'RETURN', km: 41250, reason: 'Typo at the counter' }, { token: admin.token });
    assert.equal(unconfirmed.status, 400);
    const backwards = await api.post(`/v1/staff/bookings/${b.id}/odometer-correction`, { reading: 'RETURN', km: 40000, reason: 'Wrong on purpose here', confirm: true }, { token: admin.token });
    assert.equal(backwards.body.error.code, 'ODOMETER_ORDER', 'a correction can never make the distance negative');
    const fixed = await api.post(`/v1/staff/bookings/${b.id}/odometer-correction`, { reading: 'RETURN', km: 41250, reason: 'Typo at the counter', confirm: true }, { token: admin.token });
    assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
    assert.equal(fixed.body.handover.kmDriven, 250);
    const corr = fixed.body.handover.readings.find((r: { kind: string }) => r.kind === 'CORRECTION');
    assert.equal(corr.previousKm, 41300);
    assert.equal(corr.readingKm, 41250);
    assert.equal((await unitOf('baleno-01')).odometerKm, 41250, 'the car follows a correction of its latest reading');
    const audited = await h.db.pool.query(`SELECT before, after FROM audit_log WHERE action = 'booking.odometer_corrected' AND entity_id = $1`, [b.id]);
    assert.equal(audited.rows[0].before.odometer_in_km, 41300);

    // The car's own odometer: lowering it needs an admin and a reason.
    const unitId = b.unitId;
    const noReason = await api.patch(`/v1/staff/units/${unitId}`, { odometerKm: 41200 }, { token: admin.token });
    assert.equal(noReason.body.error.code, 'REASON_REQUIRED');
    const staffLower = await api.patch(`/v1/staff/units/${unitId}`, { odometerKm: 41200, odometerReason: 'Meter replaced at the dealer' }, { token: desk.token });
    assert.equal(staffLower.status, 403);
    const adminLower = await api.patch(`/v1/staff/units/${unitId}`, { odometerKm: 41200, odometerReason: 'Meter replaced at the dealer' }, { token: admin.token });
    assert.equal(adminLower.status, 200);
    assert.equal(adminLower.body.odometer[0].kind, 'CORRECTION');
    assert.equal(adminLower.body.odometer[0].previousKm, 41250);
  });

  test('completed bookings, odometer history and the audit log cannot be edited or deleted, even directly in the database', async () => {
    const done = (await h.db.pool.query(`SELECT id FROM bookings WHERE status = 'COMPLETED' LIMIT 1`)).rows[0];
    await assert.rejects(h.db.pool.query(`UPDATE bookings SET rental_paise = 1 WHERE id = $1`, [done.id]), /cannot be changed/);
    await assert.rejects(h.db.pool.query(`UPDATE bookings SET odometer_in_km = odometer_in_km + 1 WHERE id = $1`, [done.id]), /cannot be changed/);
    await assert.rejects(h.db.pool.query(`DELETE FROM bookings WHERE id = $1`, [done.id]), /permanent/);
    await assert.rejects(h.db.pool.query(`UPDATE odometer_readings SET reading_km = 1`), /permanent/);
    await assert.rejects(h.db.pool.query(`DELETE FROM odometer_readings`), /permanent/);
    await assert.rejects(h.db.pool.query(`DELETE FROM audit_log`), /permanent/);
    // Harmless bookkeeping on a completed booking still works.
    await h.db.pool.query(`UPDATE bookings SET notes = 'checked', updated_at = now() WHERE id = $1`, [done.id]);
  });
});

describe('revenue, expenses and profit', () => {
  let unitId: string;
  let paid: Awaited<ReturnType<typeof walkIn>>;
  let cancelled: Awaited<ReturnType<typeof walkIn>>;

  before(async () => {
    paid = await walkIn('dzire-01', 3, 5);
    unitId = paid.unitId;
    await api.post(`/v1/staff/bookings/${paid.id}/start`, { odometerOutKm: 10000 }, { token: admin.token });
    await api.post(`/v1/staff/bookings/${paid.id}/complete`, { odometerInKm: 10300 }, { token: admin.token });
    // Unpaid (APPROVED, waiting for payment): earns nothing.
    await walkIn('dzire-01', 10, 11, false);
    // Paid, then cancelled by Paradise with a full refund: earns nothing, shows up as a refund.
    cancelled = await walkIn('dzire-01', 14, 16);
    const cx = await api.post(`/v1/staff/bookings/${cancelled.id}/cancel`, { reason: 'Car needed for repairs', refund: 'FULL' }, { token: admin.token });
    assert.equal(cx.body.status, 'CANCELLED');
    const s = await api.post(`/v1/staff/units/${unitId}/services`, { serviceType: 'REPAIR', odometerKm: 10310, servicedOn: todayIst(), costPaise: 300000, additionalCostPaise: 50000, partsReplaced: 'Brake pads', serviceCentre: 'Sahu Motors, Bhilai' }, { token: admin.token });
    assert.equal(s.status, 201, JSON.stringify(s.body));
    const e = await api.post(`/v1/staff/units/${unitId}/expenses`, { category: 'INSURANCE', amountPaise: 1200000, spentOn: todayIst(), vendor: 'ICICI Lombard' }, { token: admin.token });
    assert.equal(e.status, 201, JSON.stringify(e.body));
  });

  test('earned revenue counts only paid bookings, excludes deposits and GST, and subtracts refunds; net = revenue − expenses', async () => {
    const r = await api.get(`/v1/staff/analytics?from=${todayIst()}&to=${todayIst()}&unitId=${unitId}`, { token: admin.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const t = r.body.totals;
    assert.equal(t.rentalRevenuePaise, paid.breakdown.rentalPaise, 'deposit refund does not reduce revenue; the unpaid and cancelled bookings add nothing');
    assert.equal(t.grossRentalPaise, paid.breakdown.rentalPaise + cancelled.breakdown.rentalPaise);
    assert.equal(t.refundsPaise, cancelled.breakdown.rentalPaise);
    assert.equal(t.bookings, 1);
    assert.equal(t.rentalDays, paid.breakdown.rentalDays);
    assert.equal(t.kmDriven, 300);
    assert.equal(t.repairsPaise, 350000);
    assert.equal(t.otherExpensesPaise, 1200000);
    assert.equal(t.totalExpensesPaise, 1550000);
    assert.equal(t.netEarningsPaise, paid.breakdown.rentalPaise - 1550000);
    assert.ok(t.utilization >= 0 && t.utilization <= 1);
    assert.equal(r.body.series.length, 1);
    assert.equal(r.body.series[0].revenuePaise, t.rentalRevenuePaise);
    assert.equal(r.body.series[0].expensesPaise, 1550000);
    const row = r.body.byUnit.find((u: { unitId: string }) => u.unitId === unitId);
    assert.equal(row.maintenanceCostPerKmPaise, Math.round(350000 / 300));
    assert.ok(r.body.expensesByCategory.some((c: { category: string; amountPaise: number }) => c.category === 'INSURANCE' && c.amountPaise === 1200000));
  });

  test('the car profile shows lifetime totals that match', async () => {
    const u = (await api.get(`/v1/staff/units/${unitId}`, { token: admin.token })).body;
    assert.equal(u.revenueTotalPaise, paid.breakdown.rentalPaise);
    assert.equal(u.expensesTotalPaise, 1550000);
    assert.equal(u.netEarningsPaise, paid.breakdown.rentalPaise - 1550000);
    assert.equal(u.completedBookings, 1);
    assert.equal(u.totalKmDriven, 300);
    assert.equal(u.services[0].partsReplaced, 'Brake pads');
    assert.equal(u.expenses[0].vendor, 'ICICI Lombard');
    const cancelledRow = u.bookings.find((b: { bookingId: string }) => b.bookingId === cancelled.id);
    assert.equal(cancelledRow.earnedPaise, 0);
    const month = u.months[0];
    assert.equal(month.netPaise, month.revenuePaise - month.expensesPaise);
  });

  test('day, week, month and year views and the branch filter agree', async () => {
    const today = todayIst();
    const totals: number[] = [];
    for (const g of ['day', 'week', 'month', 'year']) {
      const r = await api.get(`/v1/staff/analytics?from=${today.slice(0, 4)}-01-01&to=${today}&granularity=${g}&unitId=${unitId}`, { token: admin.token });
      assert.equal(r.status, 200, `${g}: ${JSON.stringify(r.body)}`);
      totals.push(r.body.series.reduce((a: number, p: { revenuePaise: number }) => a + p.revenuePaise, 0));
      assert.equal(totals.at(-1), r.body.totals.rentalRevenuePaise, `${g} series adds up to the total`);
    }
    assert.equal(new Set(totals).size, 1);
    await api.patch(`/v1/staff/units/${unitId}`, { homeCity: 'DURG' }, { token: admin.token });
    const durg = await api.get(`/v1/staff/analytics?from=${today}&to=${today}&city=DURG`, { token: admin.token });
    assert.equal(durg.body.totals.rentalRevenuePaise, paid.breakdown.rentalPaise);
    const bhilai = await api.get(`/v1/staff/analytics?from=${today}&to=${today}&city=BHILAI`, { token: admin.token });
    assert.ok(!bhilai.body.byUnit.some((u: { unitId: string }) => u.unitId === unitId));
    const tooLong = await api.get(`/v1/staff/analytics?from=${Number(today.slice(0, 4)) - 2}-01-01&to=${today}&granularity=day`, { token: admin.token });
    assert.equal(tooLong.body.error.code, 'TOO_MANY_POINTS');
  });

  test('voiding an expense (admin only) removes it from the totals but keeps the record', async () => {
    const u = (await api.get(`/v1/staff/units/${unitId}`, { token: admin.token })).body;
    const expenseId = u.expenses[0].id;
    const desk = await helpers.staffLogin(h, 'STAFF', ['vehicles:manage', 'reports:view', 'bookings:review']);
    assert.equal((await api.post(`/v1/staff/expenses/${expenseId}/void`, { reason: 'Entered twice' }, { token: desk.token })).status, 403);
    const v = await api.post(`/v1/staff/expenses/${expenseId}/void`, { reason: 'Entered twice' }, { token: admin.token });
    assert.equal(v.status, 200);
    assert.equal(v.body.expensesTotalPaise, 350000);
    assert.equal(v.body.expenses[0].voided, true);
    assert.equal((await h.db.pool.query(`SELECT count(*)::int AS n FROM vehicle_expenses WHERE id = $1`, [expenseId])).rows[0].n, 1);
  });

  test('staff without reports:view see no money anywhere', async () => {
    const desk = await helpers.staffLogin(h, 'STAFF', ['bookings:review']);
    assert.equal((await api.get(`/v1/staff/analytics?from=${todayIst()}&to=${todayIst()}`, { token: desk.token })).status, 403);
    const unit = (await api.get(`/v1/staff/units/${unitId}`, { token: desk.token })).body;
    assert.equal(unit.revenueTotalPaise, null);
    assert.equal(unit.netEarningsPaise, null);
    assert.deepEqual(unit.expenses, []);
    const ans = await api.post('/v1/staff/assistant', { message: "Show today's revenue" }, { token: desk.token });
    assert.equal(ans.status, 200);
    assert.ok(!/₹/.test(ans.body.reply), 'the assistant does not reveal money either');
  });
});

describe('service management', () => {
  test('service records set the next due km and date; alerts, receipts, void and maintenance blocks work', async () => {
    const unit = await unitOf('swift-01');
    await api.patch(`/v1/staff/units/${unit.unitId}`, { odometerKm: 30000 }, { token: admin.token });
    const s = await api.post(
      `/v1/staff/units/${unit.unitId}/services`,
      { serviceType: 'ROUTINE', odometerKm: 30000, servicedOn: todayIst(), costPaise: 400000, nextDueKm: 30500, nextDueOn: '2099-01-01', serviceCentre: 'Maruti Arena Durg' },
      { token: admin.token },
    );
    assert.equal(s.status, 201, JSON.stringify(s.body));
    assert.equal(s.body.unit.nextServiceDueKm, 30500);
    assert.equal(s.body.unit.serviceAlert, 'DUE_SOON');
    const badNext = await api.post(`/v1/staff/units/${unit.unitId}/services`, { odometerKm: 30000, servicedOn: todayIst(), nextDueKm: 29000 }, { token: admin.token });
    assert.equal(badNext.body.error.code, 'INVALID_NEXT_DUE');

    const pdf = new FormData();
    pdf.append('file', new Blob([Buffer.from('%PDF-1.4\n% test invoice\n')], { type: 'application/pdf' }), 'invoice.pdf');
    const up = await api.upload(`/v1/staff/services/${s.body.serviceId}/receipt`, pdf, { token: admin.token });
    assert.equal(up.status, 201, JSON.stringify(up.body));
    const got = await fetch(`${h.base}${up.body.receiptPath}`, { headers: { authorization: `Bearer ${admin.token}` } });
    assert.equal(got.headers.get('content-type'), 'application/pdf');
    assert.equal((await api.upload(`/v1/staff/services/${s.body.serviceId}/receipt`, pdf, { token: admin.token })).body.error.code, 'RECEIPT_EXISTS');

    await h.db.pool.query(`UPDATE vehicle_units SET odometer_km = 30600 WHERE id = $1`, [unit.unitId]);
    const overview = (await api.get('/v1/staff/services', { token: admin.token })).body;
    assert.ok(overview.overdue.some((u: { unitId: string }) => u.unitId === unit.unitId));
    assert.ok(overview.recent.some((r: { id: string; unitName: string }) => r.id === s.body.serviceId && r.unitName));

    const voided = await api.post(`/v1/staff/services/${s.body.serviceId}/void`, { reason: 'Wrong car selected' }, { token: admin.token });
    assert.equal(voided.status, 200);
    assert.equal(voided.body.lastServiceKm, null, 'with no valid service left, the due counter falls back to the interval');

    // Under maintenance: the car is blocked and cannot be booked for that period.
    const block = await api.post(`/v1/staff/units/${unit.unitId}/blocks`, { from: new Date(Date.now() - 60_000).toISOString(), to: new Date(Date.now() + 4 * 86_400_000).toISOString(), note: 'Clutch work' }, { token: admin.token });
    assert.equal(block.status, 201);
    assert.equal((await unitOf('swift-01')).state, 'MAINTENANCE');
    const blocked = await api.post(
      '/v1/staff/bookings',
      { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt: helpers.istAt(1), dropAt: helpers.istAt(2), channel: 'WALK_IN', customer: helpers.customer(helpers.nextPhone()) },
      { token: admin.token },
    );
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, 'NOT_AVAILABLE');
    const detail = (await api.get(`/v1/staff/units/${unit.unitId}`, { token: admin.token })).body;
    assert.equal(detail.maintenance.length, 1);
    assert.equal((await api.del(`/v1/staff/blocks/${detail.maintenance[0].id}`, undefined, { token: admin.token })).status, 204);
    assert.notEqual((await unitOf('swift-01')).state, 'MAINTENANCE');
  });
});

describe('admin assistant', () => {
  const units = [
    { unitId: 'u1', name: 'Scorpio N Z8 (Manual)', brand: 'Mahindra', registrationNumber: 'CG 07 AB 1234' },
    { unitId: 'u2', name: 'Swift VXI (Manual)', brand: 'Maruti Suzuki', registrationNumber: null },
  ];

  test('understands the example commands in English, Hindi and Hinglish', () => {
    const cases: [string, string, string][] = [
      ["Show today's revenue.", 'REVENUE', 'en'],
      ['Kaunsi car sabse zyada profit de rahi hai?', 'MOST_PROFITABLE', 'hinglish'],
      ['Show vehicles due for servicing.', 'SERVICE_DUE', 'en'],
      ['Is car ka total maintenance cost batao.', 'CAR_MAINTENANCE_COST', 'hinglish'],
      ['Show bookings with highest kilometres driven.', 'TOP_KM_BOOKINGS', 'en'],
      ['आज की कमाई बताओ', 'REVENUE', 'hi'],
      ['कौनसी कार सबसे ज़्यादा मुनाफा दे रही है?', 'MOST_PROFITABLE', 'hi'],
      ['Swift ka kharcha kitna hua?', 'CAR_MAINTENANCE_COST', 'hinglish'],
      ['CG07AB1234 ka status batao', 'CAR_SUMMARY', 'hinglish'],
      ['Which cars are available?', 'AVAILABLE_CARS', 'en'],
      ['Cancel booking PCR100004', 'WRITE_REFUSED', 'en'],
      ['booking cancel kar do', 'WRITE_REFUSED', 'hinglish'],
    ];
    for (const [msg, intent, lang] of cases) {
      const p = parseCommand(msg, units, 'u1');
      assert.equal(p.intent, intent, msg);
      assert.equal(p.lang, lang, msg);
    }
    assert.deepEqual(parseCommand('Is car ka total maintenance cost batao', units, 'u1').unitIds, ['u1']);
    assert.deepEqual(parseCommand('Swift ka kharcha kitna hua?', units).unitIds, ['u2']);
    assert.equal(parseCommand('revenue last month', units).period, 'last_month');
    assert.equal(detectLanguage('Show me the most profitable car'), 'en');
  });

  test('answers come from the database and match the analytics figures exactly', async () => {
    const today = todayIst();
    const a = (await api.get(`/v1/staff/analytics?from=${today}&to=${today}`, { token: admin.token })).body;
    const r = await api.post('/v1/staff/assistant', { message: "Show today's revenue" }, { token: admin.token });
    assert.equal(r.status, 200);
    assert.equal(r.body.intent, 'REVENUE');
    const { formatRupees } = await import('../src/lib/format.ts');
    assert.ok(r.body.reply.includes(formatRupees(a.totals.rentalRevenuePaise)), r.body.reply);
    assert.ok(r.body.reply.includes(formatRupees(a.totals.netEarningsPaise)), r.body.reply);
    assert.ok(r.body.speech.length > 0);

    const hi = await api.post('/v1/staff/assistant', { message: 'आज की कमाई बताओ' }, { token: admin.token });
    assert.equal(hi.body.language, 'hi');
    assert.ok(hi.body.reply.includes(formatRupees(a.totals.rentalRevenuePaise)));

    const top = await api.post('/v1/staff/assistant', { message: 'Kaunsi car sabse zyada profit de rahi hai?' }, { token: admin.token });
    assert.equal(top.body.intent, 'MOST_PROFITABLE');
    assert.equal(top.body.language, 'hinglish');
    assert.ok(top.body.rows.length >= 1);

    const dzire = await unitOf('dzire-01');
    const cost = await api.post('/v1/staff/assistant', { message: 'Is car ka total maintenance cost batao', unitId: dzire.unitId }, { token: admin.token });
    assert.equal(cost.body.intent, 'CAR_MAINTENANCE_COST');
    assert.ok(cost.body.reply.includes(formatRupees(350000)), cost.body.reply);

    const km = await api.post('/v1/staff/assistant', { message: 'Show bookings with highest kilometres driven.' }, { token: admin.token });
    assert.equal(km.body.intent, 'TOP_KM_BOOKINGS');
    assert.match(km.body.rows[0].value, /km$/);

    const before = (await h.db.pool.query(`SELECT count(*)::int AS n FROM audit_log`)).rows[0].n;
    const write = await api.post('/v1/staff/assistant', { message: 'Delete all expenses of this car', unitId: dzire.unitId }, { token: admin.token });
    assert.equal(write.body.intent, 'WRITE_REFUSED');
    assert.equal((await h.db.pool.query(`SELECT count(*)::int AS n FROM audit_log`)).rows[0].n, before, 'nothing changed');
  });
});
