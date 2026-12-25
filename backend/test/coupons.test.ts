/**
 * Smart Coupon & Discount Management tests covering:
 * - ALL / VEHICLES / CATEGORIES / city eligibility
 * - Expired, inactive, paused, max discount cap, min booking amount, no double-discounting
 * - Refundable deposit exclusion from discount
 * - Total & per-customer usage limits + simultaneous concurrent checkouts (advisory lock)
 * - Booking cancellation releases reservation; payment capture redeems; edit/archive leaves history immutable
 * - Refunds computed against actual discounted paid amount
 * - Analytics distinguishing redeemed vs applied/released/failed
 * - Hinglish voice & text commands via Paradise Intelligence (create, confirm/verify, list, toggle, update)
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Harness } from './helpers.ts';

let h: Harness;
let helpers: typeof import('./helpers.ts');
let api: ReturnType<typeof import('./helpers.ts').client>;
let admin: { token: string; userId: string };
let cust1: { token: string; userId: string; phone: string };
let cust2: { token: string; userId: string; phone: string };

const futureRange = (startDays: number, endDays: number) => ({
  pickupAt: new Date(Date.now() + startDays * 86_400_000).toISOString(),
  dropAt: new Date(Date.now() + endDays * 86_400_000).toISOString(),
});

async function uploadFourDocs(token: string) {
  // Minimal valid 1x1 PNG bytes
  const png = Buffer.from(
    '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8ffff3f0005fe02fea73581840000000049454e44ae426082',
    'hex',
  );
  for (const type of ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK']) {
    const fd = new FormData();
    fd.append('type', type);
    fd.append('file', new Blob([png], { type: 'image/png' }), `${type.toLowerCase()}.png`);
    const res = await fetch(`${h.base}/v1/me/documents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    });
    assert.equal(res.status, 201, `doc ${type} failed: ${res.status}`);
  }
}

const custDetails = (phone: string, name: string) => ({
  name,
  phone: phone.replace('+91', ''),
  email: null,
  address: 'Civil Lines, Bhilai, CG 490001',
  emergencyContact: '9827009999',
});

before(async () => {
  process.env.DEMO_PAYMENTS = 'true';
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  admin = await helpers.staffLogin(h, 'ADMIN', []);
  cust1 = await helpers.otpLogin(h, '9827011101');
  cust2 = await helpers.otpLogin(h, '9827011102');
  await uploadFourDocs(cust1.token);
  await uploadFourDocs(cust2.token);
});

after(async () => {
  await h.close();
});

describe('Smart Coupon Engine — Eligibility, Caps & Pricing Consistency', () => {
  test('ALL-cars percentage coupon discounts rental ONLY (never refundable deposit), honors cap & prevents double-discounting', async () => {
    const c = await api.post(
      '/v1/staff/coupons',
      {
        code: 'TEST10CAP',
        name: '10% off capped ₹500',
        discountType: 'PERCENTAGE',
        discountValue: 10,
        maxDiscountPaise: 50000, // ₹500 cap
        minBookingPaise: 200000,
        scope: 'ALL',
        maxTotalRedemptions: 50,
        maxUsesPerCustomer: 2,
      },
      { token: admin.token },
    );
    assert.equal(c.status, 201, JSON.stringify(c.body));

    const { pickupAt, dropAt } = futureRange(3, 5); // 2 days Creta (~₹9,000 rental -> 10% = ₹900 capped to ₹500)
    const baseQuote = await api.post('/v1/quotes', { vehicleId: 'creta-01', pickupCity: 'BHILAI', pickupAt, dropAt }, { token: cust1.token });
    assert.equal(baseQuote.status, 201);
    const couponQuote = await api.post('/v1/quotes', { vehicleId: 'creta-01', pickupCity: 'BHILAI', pickupAt, dropAt, couponCode: 'TEST10CAP' }, { token: cust1.token });
    assert.equal(couponQuote.status, 201, JSON.stringify(couponQuote.body));

    const base = baseQuote.body.breakdown;
    const disc = couponQuote.body.breakdown;
    assert.equal(disc.coupon.discountPaise, 50000, 'should be capped at ₹500');
    assert.equal(disc.rentalPaise, base.rentalPaise - 50000);
    assert.equal(disc.securityDepositPaise, base.securityDepositPaise, 'deposit must never be discounted');

    // Re-applying coupon to an already discounted breakdown must NOT discount twice
    const { validateAndApplyCoupon } = await import('../src/modules/coupons/service.ts');
    const doubleCheck = await validateAndApplyCoupon(h.db.pool, {
      code: 'TEST10CAP',
      userId: cust1.userId,
      vehicle: { id: 'creta-01', category: 'SUV' },
      cityCode: 'BHILAI',
      breakdown: disc,
      logEvent: false,
    });
    assert.equal(doubleCheck.breakdown.rentalPaise, disc.rentalPaise, 'must not apply discount twice');
  });

  test('VEHICLES, CATEGORIES, city, expired, paused, inactive & min-booking rules all enforced', async () => {
    const { pickupAt, dropAt } = futureRange(4, 5);
    // Vehicle-specific (only Creta)
    await api.post('/v1/staff/coupons', { code: 'ONLYCRETA', name: 'Creta only', discountType: 'FIXED', discountValue: 30000, scope: 'VEHICLES', applicableVehicleIds: ['creta-01'], maxTotalRedemptions: 10 }, { token: admin.token });
    const badVeh = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt, dropAt, couponCode: 'ONLYCRETA' }, { token: cust1.token });
    assert.equal(badVeh.status, 400);
    assert.equal(badVeh.body.error.code, 'COUPON_VEHICLE_INELIGIBLE');
    const okVeh = await api.post('/v1/quotes', { vehicleId: 'creta-01', pickupCity: 'BHILAI', pickupAt, dropAt, couponCode: 'ONLYCRETA' }, { token: cust1.token });
    assert.equal(okVeh.status, 201);

    // Category-specific (SUV only) + city-specific (DURG only)
    await api.post('/v1/staff/coupons', { code: 'DURGSUV', name: 'Durg SUV', discountType: 'PERCENTAGE', discountValue: 10, scope: 'CATEGORIES', applicableCategories: ['SUV'], applicableCities: ['DURG'], maxTotalRedemptions: 10 }, { token: admin.token });
    const badCat = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'DURG', pickupAt, dropAt, couponCode: 'DURGSUV' }, { token: cust1.token });
    assert.equal(badCat.body.error.code, 'COUPON_CATEGORY_INELIGIBLE');
    const badCity = await api.post('/v1/quotes', { vehicleId: 'creta-01', pickupCity: 'BHILAI', pickupAt, dropAt, couponCode: 'DURGSUV' }, { token: cust1.token });
    assert.equal(badCity.body.error.code, 'COUPON_CITY_INELIGIBLE');

    // Expired coupon
    await api.post('/v1/staff/coupons', { code: 'OLDEXP', name: 'Expired', discountType: 'FIXED', discountValue: 20000, scope: 'ALL', expiresAt: new Date(Date.now() - 86_400_000).toISOString(), maxTotalRedemptions: 10 }, { token: admin.token });
    const expQ = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt, dropAt, couponCode: 'OLDEXP' }, { token: cust1.token });
    assert.equal(expQ.body.error.code, 'COUPON_EXPIRED');

    // Paused / Inactive coupon
    const paused = await api.post('/v1/staff/coupons', { code: 'PAUSEME', name: 'Pause test', discountType: 'FIXED', discountValue: 20000, scope: 'ALL', status: 'PAUSED', maxTotalRedemptions: 10 }, { token: admin.token });
    const pQ = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt, dropAt, couponCode: 'PAUSEME' }, { token: cust1.token });
    assert.equal(pQ.body.error.code, 'COUPON_PAUSED');
    await api.post(`/v1/staff/coupons/${paused.body.id}/status`, { status: 'INACTIVE' }, { token: admin.token });
    const iQ = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt, dropAt, couponCode: 'PAUSEME' }, { token: admin.token });
    assert.equal(iQ.body.error.code, 'COUPON_INACTIVE');

    // Minimum booking amount
    await api.post('/v1/staff/coupons', { code: 'HIGHMIN', name: 'Min ₹50k', discountType: 'FIXED', discountValue: 50000, minBookingPaise: 5_000_000, scope: 'ALL', maxTotalRedemptions: 10 }, { token: admin.token });
    const mQ = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt, dropAt, couponCode: 'HIGHMIN' }, { token: cust1.token });
    assert.equal(mQ.body.error.code, 'COUPON_MIN_AMOUNT');
  });
});

describe('Smart Coupon Engine — Concurrency, Lifecycle, Refunds & Analytics', () => {
  test('simultaneous checkout attempts never exceed max_total_redemptions=1; cancel releases; confirm redeems; archive preserves history', async () => {
    const cp = await api.post(
      '/v1/staff/coupons',
      { code: 'ONLYONE', name: 'Single redemption', discountType: 'FIXED', discountValue: 50000, scope: 'ALL', maxTotalRedemptions: 1, maxUsesPerCustomer: 1 },
      { token: admin.token },
    );
    assert.equal(cp.status, 201);

    // Two different cars & customers apply the SAME 1-use coupon simultaneously
    const r1 = futureRange(6, 7);
    const r2 = futureRange(8, 9);
    const q1 = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', ...r1, couponCode: 'ONLYONE' }, { token: cust1.token });
    const q2 = await api.post('/v1/quotes', { vehicleId: 'baleno-01', pickupCity: 'BHILAI', ...r2, couponCode: 'ONLYONE' }, { token: cust2.token });
    assert.equal(q1.status, 201);
    assert.equal(q2.status, 201);

    const [b1, b2] = await Promise.all([
      api.post('/v1/bookings', { quoteId: q1.body.id, customer: custDetails(cust1.phone, 'Customer One'), acceptTerms: true, clientRequestId: `race-1-${Date.now()}` }, { token: cust1.token }),
      api.post('/v1/bookings', { quoteId: q2.body.id, customer: custDetails(cust2.phone, 'Customer Two'), acceptTerms: true, clientRequestId: `race-2-${Date.now()}` }, { token: cust2.token }),
    ]);
    const statuses = [b1.status, b2.status].sort();
    assert.deepEqual(statuses, [201, 400], `expected exactly 1 success and 1 limit refusal: ${JSON.stringify({ b1: b1.body, b2: b2.body })}`);

    const winner = b1.status === 201 ? { b: b1.body, token: cust1.token, q: q1.body } : { b: b2.body, token: cust2.token, q: q2.body };
    const loser = b1.status === 201 ? { token: cust2.token, q: q2.body } : { token: cust1.token, q: q1.body };

    // Cancel winner -> reservation released -> loser can now reserve!
    const cancelled = await api.post(`/v1/bookings/${winner.b.id}/cancel`, { reason: 'Changed plan' }, { token: winner.token });
    assert.equal(cancelled.status, 200);

    const retry = await api.post('/v1/bookings', { quoteId: loser.q.id, customer: custDetails(cust2.phone, 'Customer Retry'), acceptTerms: true, clientRequestId: `race-retry-${Date.now()}` }, { token: loser.token });
    assert.equal(retry.status, 201, JSON.stringify(retry.body));

    // Approve -> demo pay -> coupon moves to REDEEMED; cancel paid booking -> refund suggestion equals actual paid amount!
    const appr = await api.post(`/v1/staff/bookings/${retry.body.id}/approve`, { note: 'Verified' }, { token: admin.token });
    assert.equal(appr.status, 200);
    const paid = await api.post(`/v1/bookings/${retry.body.id}/demo-payment`, { method: 'upi', outcome: 'SUCCESS' }, { token: loser.token });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.status, 'CONFIRMED');

    const redRow = (await h.db.pool.query(`SELECT status, discount_paise, final_payable_paise FROM coupon_redemptions WHERE booking_id = $1`, [retry.body.id])).rows[0];
    assert.equal(redRow.status, 'REDEEMED');
    assert.equal(redRow.discount_paise, 50000);

    // Archive coupon -> historical booking retains original coupon snapshot untouched!
    const arch = await api.del(`/v1/staff/coupons/${cp.body.id}`, undefined, { token: admin.token });
    assert.equal(arch.status, 204);
    const bHist = (await h.db.pool.query(`SELECT coupon_code, discount_paise FROM bookings WHERE id = $1`, [retry.body.id])).rows[0];
    assert.equal(bHist.coupon_code, 'ONLYONE');
    assert.equal(bHist.discount_paise, 50000);

    // Refund on cancelled paid booking uses actual paid amount (never pre-discount price)
    const cancelPaid = await api.post(`/v1/bookings/${retry.body.id}/cancel`, { reason: 'Trip postponed' }, { token: loser.token });
    assert.equal(cancelPaid.status, 200);
    const rfReq = (await h.db.pool.query(`SELECT suggested_paise FROM refund_requests WHERE booking_id = $1`, [retry.body.id])).rows[0];
    assert.equal(rfReq.suggested_paise, redRow.final_payable_paise);

    // Analytics separates redeemed vs applied vs released vs failed
    const analytics = await api.get('/v1/staff/coupons/analytics', { token: admin.token });
    assert.equal(analytics.status, 200);
    assert.ok(analytics.body.failedAttemptCount >= 4);
    assert.ok(analytics.body.appliedCheckoutCount >= 2);
  });
});

describe('Paradise Intelligence — Hinglish Voice & Text Coupon Control', () => {
  test('creates, verifies, lists, updates and toggles coupons through confirmation flow', async () => {
    const tapConfirm = (id: string) =>
      api.post(`/v1/staff/assistant/proposals/${id}/confirm`, { language: 'hinglish', approvalChannel: 'ui_tap' }, { token: admin.token });

    // 1. All cars 10% coupon with auto-generated code (CRITICAL: voice "Haan" cannot bypass UI tap)
    const prop1 = await api.post('/v1/staff/assistant', { message: 'Saari cars mein 10 percent ka coupon bana do.' }, { token: admin.token });
    assert.equal(prop1.status, 200);
    assert.equal(prop1.body.intent, 'PROPOSAL', JSON.stringify(prop1.body));
    const voiceBlocked = await api.post('/v1/staff/assistant', { message: 'Haan' }, { token: admin.token });
    assert.equal(voiceBlocked.body.intent, 'PROPOSAL', JSON.stringify(voiceBlocked.body));
    const ok1 = await tapConfirm(prop1.body.proposal.id);
    assert.equal(ok1.body.intent, 'EXECUTED', JSON.stringify(ok1.body));
    assert.equal(ok1.body.verified, true);
    assert.match(ok1.body.reply, /activate ho gaya hai/i);

    // 2. Named fixed coupon PARADISE500
    const prop2 = await api.post('/v1/staff/assistant', { message: 'Ek coupon banao PARADISE500 naam se, 500 rupaye off.' }, { token: admin.token });
    assert.equal(prop2.body.intent, 'PROPOSAL');
    assert.match(prop2.body.reply, /PARADISE500/);
    const ok2 = await tapConfirm(prop2.body.proposal.id);
    assert.equal(ok2.body.intent, 'EXECUTED');

    // 3. List active coupons
    const listed = await api.post('/v1/staff/assistant', { message: 'Saare active coupons dikhao.' }, { token: admin.token });
    assert.equal(listed.body.intent, 'ANSWER');
    assert.match(listed.body.reply, /PARADISE500/);

    // 4. Max uses per customer & max discount cap
    const lim = await api.post('/v1/staff/assistant', { message: 'Ek customer maximum 2 baar coupon use kar sake.' }, { token: admin.token });
    assert.equal(lim.body.intent, 'PROPOSAL');
    await tapConfirm(lim.body.proposal.id);

    const cap = await api.post('/v1/staff/assistant', { message: 'Coupon ki maximum discount limit 1000 rupaye rakho.' }, { token: admin.token });
    assert.equal(cap.body.intent, 'PROPOSAL');
    await tapConfirm(cap.body.proposal.id);

    // 5. Deactivate & reactivate PARADISE500
    const off = await api.post('/v1/staff/assistant', { message: 'PARADISE500 ko band kar do.' }, { token: admin.token });
    assert.equal(off.body.intent, 'PROPOSAL');
    await tapConfirm(off.body.proposal.id);
    const rowOff = (await h.db.pool.query(`SELECT status, max_uses_per_customer, max_discount_paise FROM coupons WHERE code = 'PARADISE500'`)).rows[0];
    assert.equal(rowOff.status, 'INACTIVE');
    assert.equal(rowOff.max_uses_per_customer, 2);
    assert.equal(rowOff.max_discount_paise, 100000);

    const on = await api.post('/v1/staff/assistant', { message: 'Is coupon ko dobara activate karo.' }, { token: admin.token });
    assert.equal(on.body.intent, 'PROPOSAL');
    await tapConfirm(on.body.proposal.id);
    const rowOn = (await h.db.pool.query(`SELECT status FROM coupons WHERE code = 'PARADISE500'`)).rows[0];
    assert.equal(rowOn.status, 'ACTIVE');

    // 6. Specific cars coupon (Creta & Scorpio)
    const spec = await api.post('/v1/staff/assistant', { message: 'Sirf Creta aur Scorpio pe 15 percent discount lagao.' }, { token: admin.token });
    assert.equal(spec.body.intent, 'PROPOSAL');
    assert.match(spec.body.reply, /Creta/i);
    assert.match(spec.body.reply, /Scorpio/i);
    await tapConfirm(spec.body.proposal.id);
  });
});

describe('Smart Coupon Discovery & One-Tap Apply', () => {
  test('ranks multiple eligible offers by highest savings, hides expired/inactive/exhausted, reports ineligible reasons & keeps event log clean', async () => {
    const start = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const end = new Date(Date.now() + 4 * 86_400_000).toISOString();

    // Seed clean discovery coupons (isolated codes)
    const mk = async (body: Record<string, unknown>) => {
      const r = await api.post('/v1/staff/coupons', { unlimitedUses: true, status: 'ACTIVE', scope: 'ALL', ...body }, { token: admin.token });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return r.body;
    };
    await mk({ code: 'DISC_LOW', name: 'Flat ₹200 Off', discountType: 'FIXED', discountValue: 20_000 });
    await mk({ code: 'DISC_BEST', name: 'Flat ₹900 Off', discountType: 'FIXED', discountValue: 90_000 });
    await mk({ code: 'DISC_MIN', name: 'High Min Spend', discountType: 'FIXED', discountValue: 150_000, minBookingPaise: 50_000_000 });
    await mk({ code: 'DISC_DURG', name: 'Durg Only', discountType: 'FIXED', discountValue: 50_000, applicableCities: ['DURG'] });
    await mk({ code: 'DISC_SUV', name: 'SUV Only', discountType: 'PERCENTAGE', discountValue: 20, scope: 'CATEGORIES', applicableCategories: ['SUV'] });
    await mk({ code: 'DISC_OFF', name: 'Inactive Offer', discountType: 'FIXED', discountValue: 100_000, status: 'INACTIVE' });
    await mk({ code: 'DISC_PAUSE', name: 'Paused Offer', discountType: 'FIXED', discountValue: 100_000, status: 'PAUSED' });
    await mk({ code: 'DISC_EXP', name: 'Expired Offer', discountType: 'FIXED', discountValue: 100_000, startsAt: '2025-01-01T00:00:00Z', expiresAt: '2025-01-02T00:00:00Z' });

    const eventsBefore = (await h.db.pool.query(`SELECT count(*)::int AS n FROM coupon_events`)).rows[0].n;

    // Discover for a hatchback (swift-01) in BHILAI
    const disc = await api.post('/v1/coupons/discover', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt: start, dropAt: end }, { token: cust1.token });
    assert.equal(disc.status, 200, JSON.stringify(disc.body));
    assert.equal(disc.body.stackingAllowed, false);

    // Event log must NOT be polluted by discovery previews
    const eventsAfter = (await h.db.pool.query(`SELECT count(*)::int AS n FROM coupon_events`)).rows[0].n;
    assert.equal(eventsAfter, eventsBefore);

    const eligCodes = disc.body.eligible.map((c: { code: string }) => c.code);
    const ineligCodes = disc.body.ineligible.map((c: { code: string }) => c.code);
    const allShown = [...eligCodes, ...ineligCodes];

    // Hidden completely: inactive, paused, expired
    for (const hidden of ['DISC_OFF', 'DISC_PAUSE', 'DISC_EXP']) {
      assert.ok(!allShown.includes(hidden), `${hidden} must be hidden from customers`);
    }

    // Best coupon ranked #1 with exact savings vs runner-up
    assert.equal(disc.body.bestCouponCode, 'DISC_BEST');
    const best = disc.body.eligible[0];
    assert.equal(best.recommended, true);
    assert.equal(best.estimatedSavingsPaise, 90_000);
    assert.ok(best.savingsVsNextBestPaise > 0);
    assert.ok(eligCodes.includes('DISC_LOW'));

    // Ineligible reasons returned clearly for car/city/min amount
    assert.ok(ineligCodes.includes('DISC_MIN'));
    assert.match(disc.body.ineligible.find((c: { code: string }) => c.code === 'DISC_MIN').ineligibleReason, /more in rental|Minimum/i);
    assert.ok(ineligCodes.includes('DISC_DURG'));
    assert.ok(ineligCodes.includes('DISC_SUV'));

    // One-tap apply matches discovery quote EXACTLY (Web + Android share this endpoint)
    const applied = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt: start, dropAt: end, couponCode: best.code }, { token: cust1.token });
    assert.equal(applied.status, 201, JSON.stringify(applied.body));
    assert.equal(applied.body.breakdown.coupon.discountPaise, best.estimatedSavingsPaise);
    assert.equal(applied.body.breakdown.payablePaise, best.finalPayablePaise);

    // Changing city to DURG dynamically unlocks DISC_DURG!
    const discDurg = await api.post('/v1/coupons/discover', { vehicleId: 'swift-01', pickupCity: 'DURG', pickupAt: start, dropAt: end }, { token: cust1.token });
    assert.equal(discDurg.status, 200);
    assert.ok(discDurg.body.eligible.some((c: { code: string }) => c.code === 'DISC_DURG'));

    // Applying DISC_DURG in BHILAI fails with clear backend reason
    const badCity = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt: start, dropAt: end, couponCode: 'DISC_DURG' }, { token: cust1.token });
    assert.equal(badCity.status, 400);
    assert.equal(badCity.body.error.code, 'COUPON_CITY_INELIGIBLE');
  });
});
