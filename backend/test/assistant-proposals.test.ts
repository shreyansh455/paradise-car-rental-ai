/**
 * Phase 2 integration tests for hardened assistant_proposals lifecycle:
 * - risk_tier, payload_hash, requires_ui_tap metadata
 * - GET /v1/staff/assistant/proposals & /:id (user isolation)
 * - voice_confirm blocked on HIGH/CRITICAL while leaving proposal PENDING
 * - ui_tap succeeds and records approved_by, approved_at, approval_channel, and immutable events
 * - LOW risk proposal allows voice_confirm
 * - payload_hash tamper protection
 * - double-confirm prevention
 * - expiry handling & EXPIRED event
 * - append-only trigger on assistant_proposal_events
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { client, staffLogin, startHarness, type Harness } from './helpers.ts';
import { executeProposalDetailed, saveProposal } from '../src/modules/staff/assistant-actions.ts';

let h: Harness;
let api: ReturnType<typeof client>;
let adminA: { token: string; userId: string };
let staffB: { token: string; userId: string };
let swiftUnitId: string;
let swiftInterval: number;
let swiftPrice: number;

before(async () => {
  h = await startHarness();
  api = client(h.base);
  adminA = await staffLogin(h, 'ADMIN');
  staffB = await staffLogin(h, 'STAFF', ['bookings:review', 'vehicles:manage']);

  const v = await h.db.pool.query<{ base_price_paise: number }>(`SELECT base_price_paise FROM vehicles WHERE id = 'swift-01'`);
  swiftPrice = Number(v.rows[0]!.base_price_paise);
  const u = await h.db.pool.query<{ id: string; service_interval_km: number }>(`SELECT id, service_interval_km FROM vehicle_units WHERE vehicle_id = 'swift-01' LIMIT 1`);
  swiftUnitId = u.rows[0]!.id;
  swiftInterval = Number(u.rows[0]!.service_interval_km);
});

after(async () => {
  if (h) await h.close();
});

describe('Assistant Proposal Hardening (Phase 2, migration 024)', () => {
  test('blocks voice_confirm on CRITICAL proposal, keeps it PENDING, then applies on ui_tap', async () => {
    const targetPaise = swiftPrice + 10_000;
    const proposal = await saveProposal(
      h.db.pool,
      { userId: adminA.userId, role: 'ADMIN', permissions: ['vehicles:manage', 'pricing:manage'] } as never,
      'Swift ka rent 100 badha do',
      [{ kind: 'SET_PRICE', vehicleId: 'swift-01', car: 'Swift', fromPaise: swiftPrice, toPaise: targetPaise }],
    );

    assert.equal(proposal.riskTier, 'CRITICAL');
    assert.equal(proposal.requiresUiTap, true);
    assert.equal(typeof proposal.payloadHash, 'string');
    assert.equal(proposal.payloadHash!.length, 64);

    // Staff B cannot read Admin A's proposal
    const forbiddenGet = await api.get(`/v1/staff/assistant/proposals/${proposal.id}`, { token: staffB.token });
    assert.equal(forbiddenGet.status, 404);

    // List endpoint returns the pending proposal for Admin A
    const listRes = await api.get('/v1/staff/assistant/proposals?status=PENDING&riskTier=CRITICAL', { token: adminA.token });
    assert.equal(listRes.status, 200);
    assert.ok(listRes.body.items.some((i: { id: string }) => i.id === proposal.id));

    // Voice confirmation MUST be refused and proposal MUST remain PENDING
    const voiceRes = await api.post(
      `/v1/staff/assistant/proposals/${proposal.id}/confirm`,
      { language: 'hinglish', approvalChannel: 'voice_confirm' },
      { token: adminA.token },
    );
    assert.equal(voiceRes.status, 200);
    assert.equal(voiceRes.body.intent, 'PROPOSAL');
    assert.match(voiceRes.body.reply, /Confirm button/i);

    const stillPending = await api.get(`/v1/staff/assistant/proposals/${proposal.id}`, { token: adminA.token });
    assert.equal(stillPending.status, 200);
    assert.equal(stillPending.body.status, 'PENDING');
    assert.equal(stillPending.body.approvedAt, null);

    // UI tap confirmation succeeds and writes approval metadata + immutable events
    const tapRes = await api.post(
      `/v1/staff/assistant/proposals/${proposal.id}/confirm`,
      { language: 'hinglish', approvalChannel: 'ui_tap' },
      { token: adminA.token },
    );
    assert.equal(tapRes.status, 200);
    assert.equal(tapRes.body.intent, 'EXECUTED');

    const afterGet = await api.get(`/v1/staff/assistant/proposals/${proposal.id}`, { token: adminA.token });
    assert.equal(afterGet.body.status, 'EXECUTED');
    assert.equal(afterGet.body.approvedBy, adminA.userId);
    assert.equal(afterGet.body.approvalChannel, 'ui_tap');
    assert.ok(afterGet.body.approvedAt);
    const eventTypes = afterGet.body.events.map((e: { eventType: string }) => e.eventType);
    assert.deepEqual(eventTypes, ['CREATED', 'CONFIRMED']);

    // Double-confirm is refused cleanly
    const dupRes = await api.post(
      `/v1/staff/assistant/proposals/${proposal.id}/confirm`,
      { language: 'en', approvalChannel: 'ui_tap' },
      { token: adminA.token },
    );
    assert.equal(dupRes.status, 200);
    assert.equal(dupRes.body.intent, 'CANCELLED');
    assert.match(dupRes.body.reply, /already confirmed/i);

    // Append-only trigger blocks UPDATE and DELETE on assistant_proposal_events
    await assert.rejects(() => h.db.pool.query(`UPDATE assistant_proposal_events SET event_type = 'FAILED' WHERE proposal_id = $1`, [proposal.id]));
    await assert.rejects(() => h.db.pool.query(`DELETE FROM assistant_proposal_events WHERE proposal_id = $1`, [proposal.id]));

    swiftPrice = targetPaise;
  });

  test('allows voice_confirm for LOW risk proposal', async () => {
    const newInterval = swiftInterval + 500;
    const p = await saveProposal(
      h.db.pool,
      { userId: adminA.userId, role: 'ADMIN', permissions: ['vehicles:manage'] } as never,
      'Swift service interval 500 badhao',
      [{ kind: 'SET_SERVICE_INTERVAL', unitId: swiftUnitId, car: 'Swift', fromKm: swiftInterval, toKm: newInterval }],
    );
    assert.equal(p.riskTier, 'LOW');
    assert.equal(p.requiresUiTap, false);

    const exec = await executeProposalDetailed(
      { userId: adminA.userId, role: 'ADMIN', permissions: ['vehicles:manage'] } as never,
      p.id,
      '127.0.0.1',
      { approvalChannel: 'voice_confirm' },
    );
    assert.equal(exec.verified, true);
    const detail = await api.get(`/v1/staff/assistant/proposals/${p.id}`, { token: adminA.token });
    assert.equal(detail.body.approvalChannel, 'voice_confirm');
    swiftInterval = newInterval;
  });

  test('rejects tampered payload_hash and expired proposals', async () => {
    const pTamper = await saveProposal(
      h.db.pool,
      { userId: adminA.userId, role: 'ADMIN', permissions: ['vehicles:manage'] } as never,
      'Tamper test',
      [{ kind: 'SET_SERVICE_INTERVAL', unitId: swiftUnitId, car: 'Swift', fromKm: swiftInterval, toKm: swiftInterval + 100 }],
    );
    await h.db.pool.query(
      `UPDATE assistant_proposals SET actions = jsonb_set(actions, '{0,toKm}', to_jsonb($2::int)) WHERE id = $1`,
      [pTamper.id, swiftInterval + 99999],
    );
    await assert.rejects(
      () => executeProposalDetailed({ userId: adminA.userId, role: 'ADMIN', permissions: ['vehicles:manage'] } as never, pTamper.id, '127.0.0.1', { approvalChannel: 'ui_tap' }),
      (err: unknown) => Boolean(err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === 'PAYLOAD_HASH_MISMATCH'),
    );

    const pExp = await saveProposal(
      h.db.pool,
      { userId: adminA.userId, role: 'ADMIN', permissions: ['vehicles:manage'] } as never,
      'Expiry test',
      [{ kind: 'SET_SERVICE_INTERVAL', unitId: swiftUnitId, car: 'Swift', fromKm: swiftInterval, toKm: swiftInterval + 100 }],
    );
    await h.db.pool.query(`UPDATE assistant_proposals SET expires_at = now() - interval '1 minute' WHERE id = $1`, [pExp.id]);
    await assert.rejects(
      () => executeProposalDetailed({ userId: adminA.userId, role: 'ADMIN', permissions: ['vehicles:manage'] } as never, pExp.id, '127.0.0.1', { approvalChannel: 'ui_tap' }),
      (err: unknown) => Boolean(err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === 'EXPIRED'),
    );
    const detail = await api.get(`/v1/staff/assistant/proposals/${pExp.id}`, { token: adminA.token });
    assert.equal(detail.body.status, 'FAILED');
    assert.ok(detail.body.events.some((e: { eventType: string }) => e.eventType === 'EXPIRED'));
  });

  test('records STALE_ABORTED on CHANGED_SINCE and REJECTED on explicit cancel', async () => {
    const pStale = await saveProposal(
      h.db.pool,
      { userId: adminA.userId, role: 'ADMIN', permissions: ['vehicles:manage'] } as never,
      'Stale test',
      [{ kind: 'SET_SERVICE_INTERVAL', unitId: swiftUnitId, car: 'Swift', fromKm: swiftInterval - 123, toKm: swiftInterval + 200 }],
    );
    await assert.rejects(
      () => executeProposalDetailed({ userId: adminA.userId, role: 'ADMIN', permissions: ['vehicles:manage'] } as never, pStale.id, '127.0.0.1', { approvalChannel: 'ui_tap' }),
      (err: unknown) => Boolean(err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === 'CHANGED_SINCE'),
    );
    const staleDetail = await api.get(`/v1/staff/assistant/proposals/${pStale.id}`, { token: adminA.token });
    assert.equal(staleDetail.body.status, 'FAILED');
    assert.ok(staleDetail.body.events.some((e: { eventType: string }) => e.eventType === 'STALE_ABORTED'));

    const pRej = await saveProposal(
      h.db.pool,
      { userId: adminA.userId, role: 'ADMIN', permissions: ['vehicles:manage'] } as never,
      'Reject test',
      [{ kind: 'SET_SERVICE_INTERVAL', unitId: swiftUnitId, car: 'Swift', fromKm: swiftInterval, toKm: swiftInterval + 300 }],
    );
    const cancelRes = await api.post(`/v1/staff/assistant/proposals/${pRej.id}/cancel`, { correctionText: 'Not needed' }, { token: adminA.token });
    assert.equal(cancelRes.status, 204);
    const rejDetail = await api.get(`/v1/staff/assistant/proposals/${pRej.id}`, { token: adminA.token });
    assert.equal(rejDetail.body.status, 'CANCELLED');
    assert.ok(rejDetail.body.events.some((e: { eventType: string }) => e.eventType === 'REJECTED'));
  });
});
