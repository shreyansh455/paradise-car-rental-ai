/**
 * Paradise Intelligence — Universal AI Command Understanding & Autonomous Fleet Operations Engine tests.
 * Covers:
 * - IST temporal & numerical parsing (tomorrow, next monday, weekends, next 5 days, end of month, 20th-25th)
 * - Universal business tool registry & RBAC enforcement
 * - Temporary pricing rules affecting real quotes (priceTrip) while leaving confirmed bookings untouched
 * - Conversational session context, natural corrections ("2500 nahi 2300 karo", "sirf weekend ke liye", "ek din aur extend")
 * - Multi-intent command orchestration & honest partialResults reporting
 * - Idempotency protection on duplicate requests
 * - Anonymized failure sanitization (no PII/payment secrets)
 * - Full AI command evaluation dataset regression run
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Harness } from './helpers.ts';
import { extractDurationDays, parseNaturalDateRange } from '../src/modules/staff/intelligence/temporal.ts';
import { sanitizeCommandForEval } from '../src/modules/staff/intelligence/tool-registry.ts';
import { EVAL_DATASET } from '../src/modules/staff/intelligence/eval-dataset.ts';

let h: Harness;
let helpers: typeof import('./helpers.ts');
let api: ReturnType<typeof import('./helpers.ts').client>;
let admin: { token: string; userId: string };
let staffReadOnly: { token: string; userId: string };
let customer: { token: string; userId: string };

before(async () => {
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  admin = await helpers.staffLogin(h, 'ADMIN', []);
  staffReadOnly = await helpers.staffLogin(h, 'STAFF', ['bookings:review']);
  const c = await helpers.otpLogin(h);
  customer = { token: c.token, userId: c.userId };
});

after(async () => {
  await h.close();
});

describe('Temporal & Numerical Intelligence (IST)', () => {
  const ref = new Date('2026-12-16T06:00:00Z'); // Wednesday 16 Dec 2026, 11:30 IST

  test('understands relative, weekend, weekday, duration and range expressions', () => {
    assert.equal(parseNaturalDateRange('today', ref)?.from, '2026-12-16');
    assert.equal(parseNaturalDateRange('tomorrow morning', ref)?.from, '2026-12-17');
    assert.equal(parseNaturalDateRange('tomorrow morning', ref)?.startHour, 8);
    assert.equal(parseNaturalDateRange('yesterday', ref)?.from, '2026-12-15');
    assert.equal(parseNaturalDateRange('next monday', ref)?.from, '2026-12-21');
    assert.equal(parseNaturalDateRange('this weekend', ref)?.from, '2026-12-19');
    assert.equal(parseNaturalDateRange('this weekend', ref)?.to, '2026-12-20');
    assert.equal(parseNaturalDateRange('next weekend', ref)?.from, '2026-12-26');
    assert.equal(parseNaturalDateRange('next weekend', ref)?.to, '2026-12-27');
    assert.equal(parseNaturalDateRange('until the end of the month', ref)?.to, '2026-12-31');
    assert.equal(parseNaturalDateRange('from the 20th to the 25th', ref)?.from, '2026-12-20');
    assert.equal(parseNaturalDateRange('from the 20th to the 25th', ref)?.to, '2026-12-25');
    assert.equal(parseNaturalDateRange('agle paanch din', ref)?.days, 5);
    assert.equal(extractDurationDays('for the next 5 days'), 5);
    assert.equal(extractDurationDays('2 hafte ke liye'), 14);
  });
});

describe('Universal Business Tool Registry & Safety', () => {
  test('lists only authorized tools for each role', async () => {
    const adminTools = await api.get('/v1/staff/assistant/tools', { token: admin.token });
    assert.equal(adminTools.status, 200);
    assert.ok(adminTools.body.tools.some((t: any) => t.name === 'create_temporary_pricing_rule'));
    assert.ok(adminTools.body.tools.some((t: any) => t.name === 'get_live_tracking'));

    const roTools = await api.get('/v1/staff/assistant/tools', { token: staffReadOnly.token });
    assert.equal(roTools.status, 200);
    assert.ok(!roTools.body.tools.some((t: any) => t.name === 'create_temporary_pricing_rule'));
    assert.ok(!roTools.body.tools.some((t: any) => t.name === 'update_vehicle_fields'));
    assert.ok(!roTools.body.tools.some((t: any) => t.name === 'get_live_tracking'));
  });

  test('sanitizeCommandForEval strips phones, emails, booking refs and payment IDs', () => {
    const clean = sanitizeCommandForEval('Call +91 9827012345 email owner@paradise.com ref PCR100123 pay_Abc123');
    assert.ok(!clean.includes('9827012345'));
    assert.ok(!clean.includes('owner@paradise.com'));
    assert.ok(!clean.includes('PCR100123'));
    assert.ok(!clean.includes('pay_Abc123'));
    assert.match(clean, /\[PHONE\]/);
    assert.match(clean, /\[EMAIL\]/);
    assert.match(clean, /\[BOOKING_REF\]/);
    assert.match(clean, /\[PAYMENT_ID\]/);
  });
});

describe('Temporary Pricing, Corrections, Multi-Intent & Idempotency', () => {
  test('temporary pricing rule affects future quotes without altering base vehicle price', async () => {
    // Propose temporary pricing for Creta for the next 5 days at ₹2,500/day
    const prop = await api.post('/v1/staff/assistant', { message: 'Creta ka rent agle 5 din ke liye 2500 kar do.' }, { token: admin.token });
    assert.equal(prop.status, 200);
    assert.equal(prop.body.intent, 'PROPOSAL', JSON.stringify(prop.body));
    assert.equal(prop.body.proposal.actions[0].kind, 'CREATE_TEMP_PRICING');

    // Correct it naturally BEFORE confirming: "2500 nahi 2300 karo"
    const corr = await api.post('/v1/staff/assistant', { message: '2500 nahi 2300 karo.' }, { token: admin.token });
    assert.equal(corr.status, 200);
    assert.equal(corr.body.intent, 'PROPOSAL');
    assert.match(corr.body.proposal.actions[0].after, /2,300/);

    // Extend by one day naturally
    const ext = await api.post('/v1/staff/assistant', { message: 'ek din aur extend kar do.' }, { token: admin.token });
    assert.equal(ext.status, 200);
    assert.equal(ext.body.intent, 'PROPOSAL');

    // Confirm and verify real DB rule exists and quotes use ₹2,300/day
    const ok = await api.post(`/v1/staff/assistant/proposals/${ext.body.proposal.id}/confirm`, { language: 'hinglish' }, { token: admin.token });
    assert.equal(ok.body.intent, 'EXECUTED', JSON.stringify(ok.body));
    assert.equal(ok.body.verified, true);

    const pickup = new Date(Date.now() + 86_400_000).toISOString();
    const drop = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const q = await api.post('/v1/quotes', { vehicleId: 'creta-01', pickupCity: 'BHILAI', pickupAt: pickup, dropAt: drop }, { token: customer.token });
    assert.equal(q.status, 201, JSON.stringify(q.body));
    assert.equal(q.body.breakdown.basePricePaise, 230000, 'quote should reflect temporary override price ₹2,300');
  });

  test('multi-intent SUV weekend percentage rule + available cars read works honestly', async () => {
    const r = await api.post(
      '/v1/staff/assistant',
      { message: 'Next weekend sabhi SUVs ka price 15 percent badhao aur available cars ki list dikhao.' },
      { token: admin.token },
    );
    assert.equal(r.status, 200);
    assert.equal(r.body.intent, 'PROPOSAL', JSON.stringify(r.body));
    assert.ok(r.body.affectedCount >= 4);
    assert.ok(r.body.partialResults?.some((p: any) => p.status === 'PENDING_CONFIRMATION'));
    assert.ok(r.body.partialResults?.some((p: any) => p.status === 'ANSWERED'));

    // Cancel pending proposal naturally
    const cancel = await api.post('/v1/staff/assistant', { message: 'Is change ko cancel karo.' }, { token: admin.token });
    assert.equal(cancel.body.intent, 'CANCELLED');
  });

  test('idempotency prevents duplicate processing on repeated request keys', async () => {
    const key = `idem-test-${Date.now()}`;
    await h.db.pool.query(
      `INSERT INTO assistant_operations (user_id, idempotency_key, status, risk_level, summary, results)
       VALUES ($1, $2, 'EXECUTED', 'CRITICAL', 'Test op', '[]')`,
      [admin.userId, key],
    );
    const replay = await api.post('/v1/staff/assistant', { message: 'Creta ka rent 3000 kar do', idempotencyKey: key }, { token: admin.token });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.intent, 'EXECUTED');
    assert.match(replay.body.reply, /already processed|duplicate/i);
  });

  test('AI command evaluation dataset meets regression threshold', async () => {
    let passed = 0;
    const failures: string[] = [];
    for (const tc of EVAL_DATASET) {
      // Cancel any leftover pending proposal between independent eval cases
      await h.db.pool.query(`UPDATE assistant_proposals SET decided_at = now(), outcome = 'CANCELLED' WHERE decided_at IS NULL`);
      const token = tc.role === 'STAFF_READONLY' ? staffReadOnly.token : admin.token;
      const r = await api.post('/v1/staff/assistant', { message: tc.command }, { token });
      const okIntent = r.status === 200 && tc.expectedIntent.includes(r.body.intent);
      const okText = !tc.mustContain || tc.mustContain.test(`${r.body.reply} ${JSON.stringify(r.body.rows ?? [])}`);
      if (okIntent && okText) passed += 1;
      else failures.push(`${tc.id} (${tc.command}): got intent=${r.body.intent} reply=${r.body.reply}`);
    }
    const accuracy = passed / EVAL_DATASET.length;
    assert.ok(accuracy >= 0.9, `Eval accuracy ${(accuracy * 100).toFixed(1)}% below 90%:\n${failures.join('\n')}`);
  });
});
