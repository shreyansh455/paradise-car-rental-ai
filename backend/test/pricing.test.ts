import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculatePrice, rentalDaysFor } from '../src/modules/pricing/engine.ts';
import { settingsSchema } from '../src/lib/settings.ts';
import { cancellationPreview } from '../src/modules/bookings/service.ts';

const settings = settingsSchema.parse({});
const vehicle = { basePricePaise: 220000, minPricePaise: null, maxPricePaise: null, securityDepositPaise: 200000 };
const off = { active: false, multiplierBp: 10000, note: 'off' };
// Wednesday 2 Dec 2026, 10:00 IST
const wed = new Date('2026-12-02T10:00:00+05:30');
const now = new Date('2026-11-25T10:00:00+05:30'); // 7 days ahead: neither early-bird nor last-minute

test('rental days round up per 24 hours, minimum one', () => {
  assert.equal(rentalDaysFor(wed, new Date(wed.getTime() + 5 * 3_600_000)), 1);
  assert.equal(rentalDaysFor(wed, new Date(wed.getTime() + 24 * 3_600_000)), 1);
  assert.equal(rentalDaysFor(wed, new Date(wed.getTime() + 25 * 3_600_000)), 2);
});

test('weekday trip: base price plus 18% GST and deposit, no adjustments', () => {
  const p = calculatePrice({ vehicle, pickupAt: wed, dropAt: new Date(wed.getTime() + 86_400_000), now, settings, events: [], demand: off });
  assert.equal(p.rentalPaise, 220000);
  assert.equal(p.gstPaise, 39600);
  assert.equal(p.totalPaise, 259600);
  assert.equal(p.payablePaise, 459600);
  assert.deepEqual(p.factors, []);
});

test('weekend days (Fri–Sun, Indian time) carry the weekend multiplier only on those days', () => {
  const fri = new Date('2026-12-04T10:00:00+05:30');
  const p = calculatePrice({ vehicle, pickupAt: new Date('2026-12-03T10:00:00+05:30'), dropAt: new Date(fri.getTime() + 86_400_000), now, settings, events: [], demand: off });
  assert.equal(p.rentalDays, 2);
  assert.deepEqual(p.days.map((d) => d.pricePaise), [220000, 242000]);
  assert.equal(p.factors[0]!.code, 'WEEKEND');
  assert.match(p.factors[0]!.scope, /1 of 2 days \(Fri\)/);
});

test('late-night pickup is classified by the Indian date, not UTC', () => {
  // 23:30 IST Thursday is 18:00 UTC Thursday; 00:30 IST Friday is 19:00 UTC Thursday.
  const fridayIst = new Date('2026-12-04T00:30:00+05:30');
  const p = calculatePrice({ vehicle, pickupAt: fridayIst, dropAt: new Date(fridayIst.getTime() + 86_400_000), now, settings, events: [], demand: off });
  assert.equal(p.days[0]!.date, '2026-12-04');
  assert.equal(p.factors[0]!.code, 'WEEKEND');
});

test('early-bird and 3+ day discounts combine, and every factor is explained', () => {
  const early = new Date('2026-11-01T10:00:00+05:30');
  const p = calculatePrice({ vehicle, pickupAt: wed, dropAt: new Date(wed.getTime() + 3 * 86_400_000), now: early, settings, events: [], demand: off });
  const codes = p.factors.map((f) => f.code);
  assert.ok(codes.includes('LEAD_TIME_EARLY'));
  assert.ok(codes.includes('DURATION'));
  // Wed, Thu at 0.95*0.95; Fri also weekend 1.10
  assert.equal(p.days[0]!.pricePaise, Math.round((220000 * 9025) / 10000));
  assert.equal(p.adjustmentsPaise, p.rentalPaise - p.baseSubtotalPaise);
});

test('festival events apply on their dates, strongest one wins, and prices never exceed the ceiling', () => {
  const events = [
    { name: 'Diwali week', startsOn: '2026-12-02', endsOn: '2026-12-02', multiplierBp: 13000 },
    { name: 'Small fair', startsOn: '2026-12-02', endsOn: '2026-12-02', multiplierBp: 10500 },
  ];
  const lastMinuteNow = new Date(wed.getTime() - 3_600_000);
  const demand = { active: true, multiplierBp: 15000, note: 'test' }; // will be capped at demandMaxBp 1.20
  const p = calculatePrice({ vehicle, pickupAt: wed, dropAt: new Date(wed.getTime() + 86_400_000), now: lastMinuteNow, settings, events, demand });
  const ceiling = Math.round((220000 * settings.pricing.defaultCeilingBp) / 10000);
  assert.equal(p.days[0]!.pricePaise, ceiling);
  assert.ok(p.factors.some((f) => f.code === 'EVENT' && f.label === 'Diwali week'));
  assert.ok(!p.factors.some((f) => f.label === 'Small fair'));
  assert.ok(p.factors.some((f) => f.code === 'CEILING'));
  assert.ok(p.factors.some((f) => f.code === 'DEMAND' && f.percent === 20));
});

test('admin floor is respected for deep discounts', () => {
  const v = { ...vehicle, minPricePaise: 210000 };
  const early = new Date('2026-10-01T10:00:00+05:30');
  const p = calculatePrice({ vehicle: v, pickupAt: wed, dropAt: new Date(wed.getTime() + 8 * 86_400_000), now: early, settings, events: [], demand: off });
  assert.ok(p.days.every((d) => d.pricePaise >= 210000));
  assert.ok(p.factors.some((f) => f.code === 'FLOOR'));
});

test('cancellation preview follows the configured policy', () => {
  const base = { pickup_at: new Date('2026-12-10T10:00:00+05:30'), rental_paise: 200000, gst_paise: 36000, deposit_paise: 300000 };
  const paid = 536000;
  assert.deepEqual(cancellationPreview({ ...base, status: 'IN_REVIEW' }, 0, settings), { refundPaise: 0, chargedPaise: 0, policy: 'Nothing has been charged yet, so cancelling is free.' });
  const early = cancellationPreview({ ...base, status: 'CONFIRMED' }, paid, settings, new Date('2026-12-08T10:00:00+05:30'))!;
  assert.equal(early.refundPaise, paid);
  const late = cancellationPreview({ ...base, status: 'CONFIRMED' }, paid, settings, new Date('2026-12-10T00:00:00+05:30'))!;
  assert.equal(late.refundPaise, 300000 + 118000);
  assert.equal(late.chargedPaise, paid - 418000);
  assert.equal(cancellationPreview({ ...base, status: 'CONFIRMED' }, paid, settings, new Date('2026-12-10T11:00:00+05:30')), null);
  assert.equal(cancellationPreview({ ...base, status: 'ON_RENT' }, paid, settings), null);
});
