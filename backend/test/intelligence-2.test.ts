/**
 * Paradise Intelligence 2.0 tests:
 * - Dynamic Application Capability Registry (honest integration readiness)
 * - 10-category Universal Change Request Classifier
 * - Runtime configuration update via assistant proposal -> confirm -> verified in DB -> alert threshold respected
 * - Development Change Request workflow (no fake code edits, real affected files, HIGH-risk Admin RBAC)
 * - Undo shortcut keeping immutable vehicle_field_changes history
 * - Hinglish-first language selector persistence per admin (hinglish / en / hi)
 * - Protected learning store with PII scrubbing, correction endpoint, and 70/20/10 eval dataset target
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Harness } from './helpers.ts';
import { classifyRequest } from '../src/modules/staff/intelligence/capabilities.ts';
import { EVAL_DATASET } from '../src/modules/staff/intelligence/eval-dataset.ts';

let h: Harness;
let helpers: typeof import('./helpers.ts');
let api: ReturnType<typeof import('./helpers.ts').client>;
let admin: { token: string; userId: string };
let staff: { token: string; userId: string };

before(async () => {
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  admin = await helpers.staffLogin(h, 'ADMIN', []);
  staff = await helpers.staffLogin(h, 'STAFF', ['bookings:review']);
});

after(async () => {
  await h.close();
});

describe('Paradise Intelligence 2.0 — Capabilities & Classifier', () => {
  test('capability registry reports real modules and truthful external provider status', async () => {
    const r = await api.get('/v1/staff/assistant/capabilities', { token: admin.token });
    assert.equal(r.status, 200);
    const caps = r.body.capabilities as Array<{ id: string; supportStatus: string; note?: string; apiRoutes: string[] }>;
    assert.ok(caps.length >= 12);
    assert.equal(caps.find((c) => c.id === 'vehicle_profiles')?.supportStatus, 'live');
    assert.equal(caps.find((c) => c.id === 'ai_assistant')?.supportStatus, 'live');
    const notif = caps.find((c) => c.id === 'notifications');
    assert.ok(notif?.note && /WhatsApp: provider not integrated yet/i.test(notif.note));

    const askWa = await api.post('/v1/staff/assistant', { message: 'WhatsApp integration connected hai?' }, { token: admin.token });
    assert.equal(askWa.status, 200);
    assert.match(askWa.body.reply, /connect nahi hai/i);
  });

  test('10-category universal classifier maps all business and engineering request types', () => {
    assert.equal(classifyRequest('Sabhi cars ki current odometer readings dikhao.'), 'INFORMATION_REQUEST');
    assert.equal(classifyRequest('Creta ka rent 2500 kar do.'), 'DATABASE_UPDATE');
    assert.equal(classifyRequest('Swift ko kal se servicing mein daal do.'), 'FLEET_OPERATION');
    assert.equal(classifyRequest('Insurance expire hone se 15 din pehle alert bhejna.'), 'CONFIGURATION_CHANGE');
    assert.equal(classifyRequest('App mein ek naya feature add karna hai.'), 'NEW_FEATURE_REQUEST');
    assert.equal(classifyRequest('Homepage ko aur premium look do.'), 'UI_UX_CHANGE');
    assert.equal(classifyRequest('App mein notification nahi aa rha, check kro.'), 'BUG_FIX');
    assert.equal(classifyRequest('Jab tak documents approve na ho tab tak payment option enable mat karna.'), 'WORKFLOW_MODIFICATION');
    assert.equal(classifyRequest('Booking confirmation ke baad customer ko WhatsApp notification bhejna hai.'), 'INTEGRATION_REQUEST');
    assert.equal(classifyRequest('Is feature ko Android aur website dono mein add kro.'), 'MULTI_STEP_DEV_TASK');
  });
});

describe('Paradise Intelligence 2.0 — Runtime Config, Dev Change Requests & Undo', () => {
  test('runtime config update ("Insurance expire hone se 15 din pehle alert bhejna.") updates DB setting and alert engine', async () => {
    // Pick one active unit and set its insurance expiry to 20 days from today (so 15-day window excludes it, 30-day includes it)
    const unit = (await h.db.pool.query(`SELECT id FROM vehicle_units WHERE status = 'ACTIVE' ORDER BY created_at LIMIT 1`)).rows[0] as { id: string };
    const in20Days = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    await h.db.pool.query(`UPDATE vehicle_units SET insurance_expiry_date = $2 WHERE id = $1`, [unit.id, in20Days]);

    // Staff without pricing:manage cannot change alert settings
    const denied = await api.post('/v1/staff/assistant', { message: 'Insurance expire hone se 15 din pehle alert bhejna.' }, { token: staff.token });
    assert.equal(denied.status, 200);
    assert.equal(denied.body.intent, 'WRITE_REFUSED');

    // Before change (default 30d), 20-day expiry appears in alerts
    const beforeAlerts = await api.get('/v1/staff/fleet/alerts?kind=INSURANCE', { token: admin.token });
    assert.equal(beforeAlerts.status, 200);
    assert.ok(beforeAlerts.body.items.some((a: any) => a.unitId === unit.id && a.alerts.some((x: any) => x.kind === 'INSURANCE')));

    // Admin requests 15 days -> proposal -> confirm -> verified
    const prop = await api.post('/v1/staff/assistant', { message: 'Insurance expire hone se 15 din pehle alert bhejna.' }, { token: admin.token });
    assert.equal(prop.status, 200);
    assert.equal(prop.body.intent, 'PROPOSAL', JSON.stringify(prop.body));
    assert.equal(prop.body.requestCategory, 'CONFIGURATION_CHANGE');
    assert.equal(prop.body.proposal.actions[0].kind, 'UPDATE_SETTING');

    const ok = await api.post(`/v1/staff/assistant/proposals/${prop.body.proposal.id}/confirm`, { language: 'hinglish' }, { token: admin.token });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.intent, 'EXECUTED', JSON.stringify(ok.body));
    assert.equal(ok.body.verified, true);

    const row = (await h.db.pool.query(`SELECT value FROM settings WHERE key = 'alerts'`)).rows[0] as { value: { insuranceAlertDays: number } };
    assert.equal(row.value.insuranceAlertDays, 15);

    // After change (15d), 20-day expiry no longer triggers SOON alert
    const afterAlerts = await api.get('/v1/staff/fleet/alerts?kind=INSURANCE', { token: admin.token });
    assert.equal(afterAlerts.status, 200);
    assert.ok(!afterAlerts.body.items.some((a: any) => a.unitId === unit.id && a.alerts.some((x: any) => x.kind === 'INSURANCE')));

    // Reset back to 30 days
    const reset = await api.post('/v1/staff/assistant', { message: 'Insurance expire hone se 30 din pehle alert bhejna.' }, { token: admin.token });
    await api.post(`/v1/staff/assistant/proposals/${reset.body.proposal.id}/confirm`, { language: 'hinglish' }, { token: admin.token });
  });

  test('dev/UI/workflow/integration requests queue real plans without claiming code edits; HIGH risk requires Admin', async () => {
    const prompts = [
      ['Dashboard pe monthly revenue ka graph add karo.', 'UI_UX_CHANGE'],
      ['Booking confirmation ke baad customer ko WhatsApp notification bhejna hai.', 'INTEGRATION_REQUEST'],
      ['Jab tak documents approve na ho tab tak payment option enable mat karna.', 'WORKFLOW_MODIFICATION'],
      ['Is feature ko Android aur website dono mein add kro.', 'MULTI_STEP_DEV_TASK'],
    ] as const;

    for (const [msg, cat] of prompts) {
      const r = await api.post('/v1/staff/assistant', { message: msg }, { token: admin.token });
      assert.equal(r.status, 200);
      assert.equal(r.body.requestCategory, cat, `${msg}: got ${r.body.requestCategory}`);
      assert.ok(r.body.changeRequest, `${msg}: expected changeRequest`);
      assert.equal(r.body.changeRequest.status, 'AWAITING_APPROVAL');
      assert.ok(r.body.changeRequest.affectedFiles.length > 0);
      assert.match(r.body.reply, /code modify nahi hua|not modified yet/i);
    }

    // Staff creates a HIGH-risk auth/role change request -> cannot approve it themselves
    const high = await api.post('/v1/staff/assistant/change-requests', { command: 'Admin role permissions security auth badal do', category: 'WORKFLOW_MODIFICATION' }, { token: staff.token });
    assert.equal(high.status, 201);
    assert.equal(high.body.riskLevel, 'HIGH');
    const staffApprove = await api.post(`/v1/staff/assistant/change-requests/${high.body.id}/decide`, { decision: 'approve' }, { token: staff.token });
    assert.equal(staffApprove.status, 403);
    assert.equal(staffApprove.body.error.code, 'ADMIN_ONLY');

    // Admin can approve, and rollback transitions status honestly
    const adminApprove = await api.post(`/v1/staff/assistant/change-requests/${high.body.id}/decide`, { decision: 'approve', note: 'Reviewed' }, { token: admin.token });
    assert.equal(adminApprove.status, 200);
    assert.equal(adminApprove.body.status, 'APPROVED');
    const rolledBack = await api.post(`/v1/staff/assistant/change-requests/${high.body.id}/decide`, { decision: 'rollback' }, { token: admin.token });
    assert.equal(rolledBack.status, 200);
    assert.equal(rolledBack.body.status, 'ROLLED_BACK');
  });

  test('undo shortcut reverses latest vehicle field change while preserving immutable audit history', async () => {
    const unit = (await h.db.pool.query(`SELECT id, color, version FROM vehicle_units WHERE status = 'ACTIVE' ORDER BY created_at LIMIT 1`)).rows[0] as { id: string; color: string | null; version: number };
    const origColor = unit.color ?? 'White';
    const upd = await api.patch(
      `/v1/staff/units/${unit.id}/fields`,
      { updates: { color: 'Emerald Test Green' }, reason: 'Testing undo shortcut', expectedVersion: unit.version },
      { token: admin.token },
    );
    assert.equal(upd.status, 200, JSON.stringify(upd.body));
    const beforeCount = Number((await h.db.pool.query(`SELECT count(*)::int AS n FROM vehicle_field_changes WHERE unit_id = $1`, [unit.id])).rows[0].n);

    // Ensure no pending proposal blocks undo shortcut
    await h.db.pool.query(`UPDATE assistant_proposals SET decided_at = now(), outcome = 'CANCELLED' WHERE decided_at IS NULL`);
    const undone = await api.post('/v1/staff/assistant', { message: 'Jo change kiya tha usko undo kro.' }, { token: admin.token });
    assert.equal(undone.status, 200);
    assert.equal(undone.body.intent, 'EXECUTED', JSON.stringify(undone.body));
    assert.equal(undone.body.verified, true);

    const afterUnit = (await h.db.pool.query(`SELECT color FROM vehicle_units WHERE id = $1`, [unit.id])).rows[0] as { color: string | null };
    assert.equal(afterUnit.color ?? 'White', origColor);
    const afterCount = Number((await h.db.pool.query(`SELECT count(*)::int AS n FROM vehicle_field_changes WHERE unit_id = $1`, [unit.id])).rows[0].n);
    assert.ok(afterCount > beforeCount, 'immutable audit trail must append the undo row instead of deleting history');
  });
});

describe('Paradise Intelligence 2.0 — Hinglish Default, Learning Store & 70/20/10 Eval', () => {
  test('language selector defaults to hinglish and persists en / hi per admin', async () => {
    const def = await api.get('/v1/staff/assistant/preferences', { token: admin.token });
    assert.equal(def.status, 200);
    assert.equal(def.body.preferredLanguage, 'hinglish');

    const toEn = await api.patch('/v1/staff/assistant/preferences', { preferredLanguage: 'en' }, { token: admin.token });
    assert.equal(toEn.body.preferredLanguage, 'en');
    const otherStaff = await api.get('/v1/staff/assistant/preferences', { token: staff.token });
    assert.equal(otherStaff.body.preferredLanguage, 'hinglish', 'preferences must stay isolated per admin');

    const backHi = await api.patch('/v1/staff/assistant/preferences', { preferredLanguage: 'hi' }, { token: admin.token });
    assert.equal(backHi.body.preferredLanguage, 'hi');
    // Restore default hinglish
    await api.patch('/v1/staff/assistant/preferences', { preferredLanguage: 'hinglish' }, { token: admin.token });
  });

  test('learning store scrubs PII and supports admin corrections', async () => {
    await api.post('/v1/staff/assistant', { message: 'Call +91 9827099999 email secret@example.com Swift ka rent check karo' }, { token: admin.token });
    const stats = await api.get('/v1/staff/assistant/learning', { token: admin.token });
    assert.equal(stats.status, 200);
    assert.ok(stats.body.total >= 1);
    const latest = stats.body.recent[0];
    assert.ok(!latest.sanitizedCommand.includes('9827099999'), 'phone must be scrubbed');
    assert.ok(!latest.sanitizedCommand.includes('secret@example.com'), 'email must be scrubbed');

    const corr = await api.post(`/v1/staff/assistant/learning/${latest.id}/correct`, { correction: 'Price inquiry', expectedCategory: 'INFORMATION_REQUEST' }, { token: admin.token });
    assert.equal(corr.status, 204);
    const afterStats = await api.get('/v1/staff/assistant/learning', { token: admin.token });
    const updated = afterStats.body.recent.find((x: any) => x.id === latest.id);
    assert.equal(updated.userCorrection, 'Price inquiry');
  });

  test('eval dataset meets exact 70% Hinglish / 20% English / 10% Hindi target and >=90% classifier accuracy', () => {
    const counts = { hinglish: 0, en: 0, hi: 0 };
    let catOk = 0;
    const catFails: string[] = [];
    for (const tc of EVAL_DATASET) {
      counts[tc.language] += 1;
      if (tc.expectedRequestCategory) {
        const got = classifyRequest(tc.command);
        if (got === tc.expectedRequestCategory) catOk += 1;
        else catFails.push(`${tc.id}: expected ${tc.expectedRequestCategory}, got ${got}`);
      }
    }
    const n = EVAL_DATASET.length;
    assert.equal(counts.hinglish / n, 0.7, `expected 70% hinglish, got ${counts.hinglish}/${n}`);
    assert.equal(counts.en / n, 0.2, `expected 20% en, got ${counts.en}/${n}`);
    assert.equal(counts.hi / n, 0.1, `expected 10% hi, got ${counts.hi}/${n}`);
    assert.equal(catFails.length, 0, `Classifier mismatches:\n${catFails.join('\n')}`);
    assert.ok(catOk >= n * 0.9);
  });
});
