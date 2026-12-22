/**
 * Paradise Intelligence — Autonomous Self-Learning & Self-Improvement Engine tests.
 * Covers:
 * - Scrubbed interaction telemetry & multi-channel tracking (web / android / voice)
 * - Confidence scaling (tentative single observation vs repeated pattern)
 * - Hinglish availability phrases obeying real DB maintenance / booking / retired guards
 * - Feedback & error learning ("Nahi, maine weekend rent bola tha.") without silent DB mutation
 * - Category toggles, per-admin isolation, preference edit/delete, and reset
 * - Pattern discovery (>= 2 evidence required) & autonomous improvement suggestions
 * - Closed self-improvement loop: eval suite, unsafe patch rejection, LOW-risk auto-approve, Admin rollback
 * - Honest Learning Center dashboard (measured vs target, foundationModelRetrained = false)
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Harness } from './helpers.ts';
import { confidenceFromEvidence, validateSafeLearningPatch } from '../src/modules/staff/intelligence/self-learning.ts';

let h: Harness;
let helpers: typeof import('./helpers.ts');
let api: ReturnType<typeof import('./helpers.ts').client>;
let adminA: { token: string; userId: string };
let adminB: { token: string; userId: string };
let staff: { token: string; userId: string };

before(async () => {
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  adminA = await helpers.staffLogin(h, 'ADMIN', []);
  adminB = await helpers.staffLogin(h, 'ADMIN', []);
  staff = await helpers.staffLogin(h, 'STAFF', ['bookings:review', 'reports:view']);
});

after(async () => {
  await h.close();
});

describe('Self-Learning Engine — Security, Telemetry & Confidence', () => {
  test('never stores passwords, OTPs, cards or payment tokens in interaction telemetry', async () => {
    const r = await api.post(
      '/v1/staff/assistant',
      { message: 'Creta ka meter check karo password supersecret otp 987654 pay_TestSecret99', channel: 'web' },
      { token: adminA.token },
    );
    assert.equal(r.status, 200);
    const rows = (await h.db.pool.query(`SELECT sanitized_command, channel FROM assistant_interactions WHERE admin_id = $1 ORDER BY id DESC LIMIT 1`, [adminA.userId])).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].channel, 'web');
    assert.ok(!rows[0].sanitized_command.includes('supersecret'));
    assert.ok(!rows[0].sanitized_command.includes('987654'));
    assert.ok(!rows[0].sanitized_command.includes('pay_TestSecret99'));
  });

  test('distinguishes temporary single observation from repeated pattern via confidence', async () => {
    assert.equal(confidenceFromEvidence(1, true), 0.35);
    assert.ok(confidenceFromEvidence(2, false) > confidenceFromEvidence(1, true));
    assert.ok(confidenceFromEvidence(5, false) > confidenceFromEvidence(3, false));

    // Second "meter" interaction promotes terminology preference to higher confidence & non-temporary
    await api.post('/v1/staff/assistant', { message: 'Creta ka meter check karo', channel: 'android' }, { token: adminA.token });
    const pref = (await h.db.pool.query(`SELECT evidence_count, confidence, is_temporary FROM assistant_learned_preferences WHERE admin_id = $1 AND pref_key = 'term:meter->odometerKm'`, [adminA.userId])).rows[0];
    assert.ok(pref && pref.evidence_count >= 2);
    assert.equal(pref.is_temporary, false);
    assert.ok(pref.confidence >= 0.6);
  });

  test('learning isolation & category toggles work strictly per authenticated admin', async () => {
    // Admin B does not see Admin A's learned preferences
    const dashB = await api.get('/v1/staff/assistant/learning/center', { token: adminB.token });
    assert.equal(dashB.status, 200);
    assert.ok(!dashB.body.learnedPreferences.some((p: any) => p.key === 'term:meter->odometerKm'));

    // Disable "language" learning for Admin B
    const cat = await api.patch('/v1/staff/assistant/learning/categories', { language: false }, { token: adminB.token });
    assert.equal(cat.status, 200);
    assert.equal(cat.body.language, false);

    await api.post('/v1/staff/assistant', { message: 'Swift ka kiraya check karo', channel: 'voice' }, { token: adminB.token });
    const kirayaPref = (await h.db.pool.query(`SELECT 1 FROM assistant_learned_preferences WHERE admin_id = $1 AND pref_key = 'term:kiraya->basePricePaise'`, [adminB.userId])).rows;
    assert.equal(kirayaPref.length, 0, 'disabled language category must not record new terminology preferences');

    // Reset Admin B learning cleanly
    const rst = await api.post('/v1/staff/assistant/learning/reset', {}, { token: adminB.token });
    assert.equal(rst.status, 204);
  });
});

describe('Self-Learning Engine — Hinglish Availability & Correction Learning', () => {
  test('understands Hinglish availability phrases while enforcing live DB rules', async () => {
    const unit = (await h.db.pool.query(`SELECT id FROM vehicle_units WHERE status = 'ACTIVE' ORDER BY created_at LIMIT 1`)).rows[0] as { id: string };
    // Put unit under maintenance block -> must refuse to mark available silently
    const from = new Date(Date.now() - 3_600_000).toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    const block = await api.post(`/v1/staff/units/${unit.id}/blocks`, { from, to, note: 'Brake pad replacement' }, { token: adminA.token });
    assert.equal(block.status, 201);

    const askMaint = await api.post('/v1/staff/assistant', { message: 'Isko active karna.', unitId: unit.id }, { token: adminA.token });
    assert.equal(askMaint.status, 200);
    assert.equal(askMaint.body.intent, 'ANSWER');
    assert.match(askMaint.body.reply, /maintenance/i);

    await api.del(`/v1/staff/blocks/${block.body.id}`, { token: adminA.token });

    // Phrases without any car name or active session context ask for clarification honestly
    await h.db.pool.query(`DELETE FROM assistant_sessions WHERE user_id = $1`, [adminA.userId]);
    for (const phrase of ['Car ko available krdo.', 'Booking ke liye open kro.', 'Gaadi ab rent pe deni hai.']) {
      const r = await api.post('/v1/staff/assistant', { message: phrase }, { token: adminA.token });
      assert.equal(r.status, 200);
      assert.equal(r.body.intent, 'CLARIFY', `expected CLARIFY for "${phrase}", got ${r.body.intent}`);
    }
  });

  test('learns context correction ("Nahi, maine weekend rent bola tha.") without silently mutating prices', async () => {
    const swift = (await h.db.pool.query(`SELECT u.id AS unit_id, v.base_price_paise, v.weekend_price_paise FROM vehicle_units u JOIN vehicles v ON v.id = u.vehicle_id WHERE v.name ILIKE '%swift%' LIMIT 1`)).rows[0];
    const r = await api.post('/v1/staff/assistant', { message: 'Nahi, maine weekend rent bola tha.', unitId: swift.unit_id }, { token: adminA.token });
    assert.equal(r.status, 200);
    assert.equal(r.body.intent, 'CLARIFY');
    assert.match(r.body.reply, /correction|silently change nahi/i);

    const after = (await h.db.pool.query(`SELECT base_price_paise, weekend_price_paise FROM vehicles v JOIN vehicle_units u ON u.vehicle_id = v.id WHERE u.id = $1`, [swift.unit_id])).rows[0];
    assert.equal(after.base_price_paise, swift.base_price_paise, 'base price must never silently change');
    assert.equal(after.weekend_price_paise, swift.weekend_price_paise, 'weekend price must never silently change');

    const corr = (await h.db.pool.query(`SELECT error_type, promoted_to_eval FROM assistant_corrections WHERE admin_id = $1 ORDER BY id DESC LIMIT 1`, [adminA.userId])).rows[0];
    assert.equal(corr.error_type, 'context');
    assert.equal(corr.promoted_to_eval, true);
  });
});

describe('Self-Learning Engine — Patterns, Eval Loop, Versioning & Rollback', () => {
  test('detects real patterns (>= 2 observations) and surfaces honest Learning Center dashboard', async () => {
    // Record a second context correction so correction cluster has >= 2 evidence
    await api.post(
      '/v1/staff/assistant/learning/corrections',
      { originalCommand: 'Swift ka rent 2200 karo', originalIntent: 'SET_PRICE', correctedIntent: 'UPDATE_WEEKEND_PRICE', errorType: 'context', correctionNote: 'Weekend rent meant', promoteToEval: true },
      { token: adminA.token },
    );
    const disc = await api.post('/v1/staff/assistant/learning/discover', {}, { token: adminA.token });
    assert.equal(disc.status, 200);
    assert.ok(disc.body.patternsDetected >= 1);

    const ev = await api.post('/v1/staff/assistant/learning/evaluate', {}, { token: adminA.token });
    assert.equal(ev.status, 200);
    assert.ok(ev.body.datasetSize >= 24);
    assert.equal(ev.body.authEnforcementRate, 1);

    const dash = await api.get('/v1/staff/assistant/learning/center', { token: adminA.token });
    assert.equal(dash.status, 200);
    assert.equal(dash.body.learningArchitecture, 'HYBRID_CONFIG_AND_MEMORY');
    assert.equal(dash.body.foundationModelRetrained, false);
    assert.ok(dash.body.measured.totalInteractions >= 4);
    assert.ok(dash.body.commonPatterns.every((p: any) => p.evidenceCount >= 2));
    assert.ok(dash.body.latestEval);
    assert.equal(dash.body.targets.authEnforcementRate, 1.0);
  });

  test('rejects unsafe config patches, auto-approves safe LOW-risk patch, and enforces Admin rollback', async () => {
    assert.equal(validateSafeLearningPatch({ permissions: ['ADMIN'] } as never).ok, false);
    assert.equal(validateSafeLearningPatch({ sql: 'SELECT 1' } as never).ok, false);

    const bad = await api.post(
      '/v1/staff/assistant/learning/versions',
      { description: 'Try sneaking permissions', patch: { permissions: ['*'] }, autoApproveIfSafe: true, riskLevel: 'LOW' },
      { token: adminA.token },
    );
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'UNSAFE_LEARNING_PATCH');

    // Non-admin cannot submit MODERATE/HIGH risk config changes
    const staffHigh = await api.post(
      '/v1/staff/assistant/learning/versions',
      { description: 'Moderate threshold change', patch: { clarificationThreshold: 0.7 }, riskLevel: 'MODERATE' },
      { token: staff.token },
    );
    assert.equal(staffHigh.status, 403);

    // Safe LOW-risk Hinglish alias patch evaluates with zero regression and auto-approves
    const good = await api.post(
      '/v1/staff/assistant/learning/versions',
      { description: 'Add safe Hinglish alias odo reading', patch: { hinglishAliases: { 'odo reading': 'odometerKm' } }, autoApproveIfSafe: true, riskLevel: 'LOW' },
      { token: adminA.token },
    );
    assert.equal(good.status, 201, JSON.stringify(good.body));
    assert.equal(good.body.status, 'ACTIVE');
    assert.equal(good.body.autoApproved, true);
    assert.equal(good.body.regressionDetected, false);

    // Staff cannot rollback learning config
    const staffRb = await api.post('/v1/staff/assistant/learning/versions/v1.0.0/rollback', {}, { token: staff.token });
    assert.equal(staffRb.status, 403);

    // Admin rolls back cleanly to v1.0.0
    const rb = await api.post('/v1/staff/assistant/learning/versions/v1.0.0/rollback', {}, { token: adminA.token });
    assert.equal(rb.status, 200);
    assert.equal(rb.body.version, 'v1.0.0');
    assert.equal(rb.body.status, 'ACTIVE');
  });
});
