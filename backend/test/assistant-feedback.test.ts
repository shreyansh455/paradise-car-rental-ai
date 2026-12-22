/**
 * Tests for the real-usage assistant feedback loop (assistant_feedback):
 * - confirm writes outcome='confirmed'
 * - "Galat hai" reject writes outcome='rejected' with optional user_correction_text
 * - stale / expired proposal writes outcome='expired' (outside rolled-back tx)
 * - phone numbers, emails, booking IDs (PCR...), and real customer names are scrubbed before storage & export
 * - GET /v1/staff/assistant/feedback/export is strictly ADMIN-only (STAFF gets 403 ADMIN_ONLY)
 * - scripts/export_feedback_to_eval.py writes reviewed=false JSONL with zero PII
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Harness } from './helpers.ts';
import { applySttCorrections } from '../src/modules/staff/intelligence/stt-vocabulary.ts';

const execFileAsync = promisify(execFile);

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
  staff = await helpers.staffLogin(h, 'STAFF', ['bookings:review', 'vehicles:manage']);
  // Insert a synthetic customer name to verify name scrubbing
  await h.db.pool.query(
    `INSERT INTO users (name, phone, email, role) VALUES ('Rohan Sharma', '+919876501234', 'rohan@example.in', 'CUSTOMER') ON CONFLICT (phone) DO NOTHING`,
  );
});

after(async () => {
  await h.close();
});

describe('Assistant feedback loop (AIDATA-03)', () => {
  test('confirm, reject ("Galat hai" + correction), and expiry all write assistant_feedback rows', async () => {
    // 1. Confirm
    const p1 = await api.post('/v1/staff/assistant', { message: 'Swift ka deposit 3000 kar do.' }, { token: admin.token });
    assert.equal(p1.body.intent, 'PROPOSAL');
    const c1 = await api.post(`/v1/staff/assistant/proposals/${p1.body.proposal.id}/confirm`, { language: 'hinglish' }, { token: admin.token });
    assert.equal(c1.body.intent, 'EXECUTED');
    const r1 = (await h.db.pool.query(`SELECT outcome FROM assistant_feedback WHERE pending_action_id = $1`, [p1.body.proposal.id])).rows[0];
    assert.equal(r1.outcome, 'confirmed');

    // 2. Reject with PII inside utterance & correctionText
    const p2 = await api.post(
      '/v1/staff/assistant',
      { message: 'Creta ka rent 2600 kar do Rohan Sharma +91 9876501234 rohan@example.in PCR123456' },
      { token: admin.token },
    );
    assert.equal(p2.body.intent, 'PROPOSAL');
    const rej = await api.post(
      `/v1/staff/assistant/proposals/${p2.body.proposal.id}/cancel`,
      { correctionText: 'Weekend rent tha Rohan Sharma 9876501234' },
      { token: admin.token },
    );
    assert.equal(rej.status, 204);
    const r2 = (await h.db.pool.query(`SELECT outcome, utterance, user_correction_text FROM assistant_feedback WHERE pending_action_id = $1`, [p2.body.proposal.id])).rows[0];
    assert.equal(r2.outcome, 'rejected');
    for (const bad of ['Rohan', 'Sharma', '9876501234', 'rohan@example.in', 'PCR123456']) {
      assert.ok(!r2.utterance.includes(bad), `utterance leaked ${bad}: ${r2.utterance}`);
      assert.ok(!(r2.user_correction_text ?? '').includes(bad), `correction leaked ${bad}: ${r2.user_correction_text}`);
    }

    // 3. Expired proposal (force expires_at into the past and attempt confirm)
    const p3 = await api.post('/v1/staff/assistant', { message: 'Baleno ka deposit 2500 kar do.' }, { token: admin.token });
    assert.equal(p3.body.intent, 'PROPOSAL');
    await h.db.pool.query(`UPDATE assistant_proposals SET expires_at = now() - interval '1 minute' WHERE id = $1`, [p3.body.proposal.id]);
    const exp = await api.post(`/v1/staff/assistant/proposals/${p3.body.proposal.id}/confirm`, { language: 'hinglish' }, { token: admin.token });
    assert.equal(exp.body.intent, 'CANCELLED');
    const r3 = (await h.db.pool.query(`SELECT outcome FROM assistant_feedback WHERE pending_action_id = $1`, [p3.body.proposal.id])).rows[0];
    assert.equal(r3?.outcome, 'expired');
  });

  test('export endpoint is ADMIN-only and export_feedback_to_eval.py outputs reviewed=false JSONL', async () => {
    const denied = await api.get('/v1/staff/assistant/feedback/export', { token: staff.token });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, 'ADMIN_ONLY');

    const ok = await api.get('/v1/staff/assistant/feedback/export', { token: admin.token });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.items.length >= 1);
    assert.ok(ok.body.items.every((i: any) => i.outcome === 'rejected' || i.userCorrectionText));

    const tmpOut = path.join(os.tmpdir(), `paradise-fb-export-${Date.now()}.jsonl`);
    try {
      await execFileAsync('python3', ['../assistant-data/scripts/export_feedback_to_eval.py', '--api-url', h.base, '--token', admin.token, '--output', tmpOut]);
      const lines = fs.readFileSync(tmpOut, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.ok(lines.length >= 1);
      assert.ok(lines.every((l) => l.source === 'feedback' && l.reviewed === false));
      assert.ok(!fs.readFileSync(tmpOut, 'utf8').includes('9876501234'));
      assert.ok(!fs.readFileSync(tmpOut, 'utf8').includes('rohan@example.in'));
    } finally {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    }
  });

  test('STT vocabulary endpoint serves DB hotwords and fixes Hinglish voice mistakes', async () => {
    const r = await api.get('/v1/staff/assistant/stt-vocabulary', { token: admin.token });
    assert.equal(r.status, 200);
    assert.ok(r.body.hotwords.includes('Swift'));
    assert.ok(r.body.hotwords.includes('Bhilai'));
    assert.ok(r.body.hotwords.includes('Rajnandgaon'));
    assert.equal(applySttCorrections('swif ka rent dhai hazaar aur kreta ka price das pratishat bada do'), 'Swift ka rent 2500 aur Creta ka price 10% badha do');
    // Voice channel auto-applies post-correction before parsing
    const voice = await api.post('/v1/staff/assistant', { message: 'swif ka rent dhai hazaar kar do', channel: 'voice' }, { token: admin.token });
    assert.equal(voice.status, 200);
    assert.equal(voice.body.intent, 'PROPOSAL', JSON.stringify(voice.body));
    assert.match(voice.body.proposal.actions[0].after, /2,500/);
  });
});
