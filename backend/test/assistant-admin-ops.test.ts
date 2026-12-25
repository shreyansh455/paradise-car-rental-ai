/**
 * Phase 3 integration tests for new admin proposal actions routed through existing business services:
 * - REVIEW_DOCUMENT (LOW risk, allows voice_confirm)
 * - APPROVE_BOOKING / REJECT_BOOKING (HIGH risk, requires ui_tap, reuses transition())
 * - APPROVE_REFUND / REJECT_REFUND (CRITICAL risk, ADMIN only per D-037, requires ui_tap, reuses refunds/service.ts)
 * - VOID_SERVICE / VOID_EXPENSE (HIGH risk, ADMIN only, preserves immutable rows)
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { client, otpLogin, staffLogin, startHarness, type Harness } from './helpers.ts';
import { saveProposal } from '../src/modules/staff/assistant-actions.ts';

process.env.DEMO_PAYMENTS = 'true';

let h: Harness;
let api: ReturnType<typeof client>;
let admin: { token: string; userId: string };
let reviewer: { token: string; userId: string };
let refundViewer: { token: string; userId: string };
let cust: { phone: string; token: string; userId: string };

function futureIso(daysAhead: number, hour = 10): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  d.setUTCHours(hour - 5, 30, 0, 0);
  return d.toISOString();
}

async function uploadDocs(token: string) {
  const png = new Blob(
    [Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex')],
    { type: 'image/png' },
  );
  for (const type of ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK']) {
    const form = new FormData();
    form.append('type', type);
    form.append('file', png, `${type.toLowerCase()}.png`);
    const res = await api.upload('/v1/me/documents', form, { token });
    assert.equal(res.status, 201);
  }
}

before(async () => {
  h = await startHarness();
  api = client(h.base);
  admin = await staffLogin(h, 'ADMIN');
  reviewer = await staffLogin(h, 'STAFF', ['bookings:review', 'documents:view']);
  refundViewer = await staffLogin(h, 'STAFF', ['payments:refund', 'bookings:review']);
  cust = await otpLogin(h, '9827099301');
  await uploadDocs(cust.token);
});

after(async () => {
  if (h) await h.close();
});

describe('Phase 3 Admin Ops Proposal Actions', () => {
  test('enforces RBAC: non-ADMIN cannot propose refund approval or void entries', async () => {
    await assert.rejects(
      () =>
        saveProposal(
          h.db.pool,
          { userId: refundViewer.userId, role: 'STAFF', permissions: ['payments:refund', 'bookings:review'] } as never,
          'Approve refund',
          [{ kind: 'APPROVE_REFUND', refundRequestId: '00000000-0000-0000-0000-000000000001', reference: 'PCR1', amountPaise: 50000 }],
        ),
      (err: unknown) => Boolean(err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === 'ADMIN_ONLY'),
    );

    await assert.rejects(
      () =>
        saveProposal(
          h.db.pool,
          { userId: reviewer.userId, role: 'STAFF', permissions: ['bookings:review', 'documents:view'] } as never,
          'Void service',
          [{ kind: 'VOID_SERVICE', serviceId: '00000000-0000-0000-0000-000000000002', car: 'Swift', reason: 'Duplicate entry' }],
        ),
      (err: unknown) => Boolean(err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === 'ADMIN_ONLY'),
    );
  });

  test('executes REVIEW_DOCUMENT, APPROVE_BOOKING, and APPROVE_REFUND through existing services', async () => {
    // Create a booking in IN_REVIEW
    const q = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt: futureIso(12), dropAt: futureIso(13) }, { token: cust.token });
    assert.equal(q.status, 201);
    const bRes = await api.post(
      '/v1/bookings',
      { quoteId: q.body.id, customer: { name: 'Ops User', phone: cust.phone, address: 'Sector 6, Bhilai CG', emergencyContact: '9827099302' }, acceptTerms: true, clientRequestId: 'phase3-ops-bk-1' },
      { token: cust.token },
    );
    assert.equal(bRes.status, 201);
    const bookingId = bRes.body.id as string;
    const reference = bRes.body.reference as string;

    // 1. REVIEW_DOCUMENT (LOW risk)
    const docRow = (await h.db.pool.query<{ id: string; status: string }>(`SELECT id, status FROM documents WHERE user_id = $1 AND type = 'DL_FRONT' LIMIT 1`, [cust.userId])).rows[0]!;
    const docProp = await saveProposal(
      h.db.pool,
      { userId: reviewer.userId, role: 'STAFF', permissions: ['bookings:review', 'documents:view'] } as never,
      'Approve DL front',
      [{ kind: 'REVIEW_DOCUMENT', documentId: docRow.id, docLabel: 'DL Front', decision: 'APPROVE', fromStatus: docRow.status }],
    );
    assert.equal(docProp.riskTier, 'LOW');
    const docDone = await api.post(`/v1/staff/assistant/proposals/${docProp.id}/confirm`, { language: 'en', approvalChannel: 'voice_confirm' }, { token: reviewer.token });
    assert.equal(docDone.body.intent, 'EXECUTED', JSON.stringify(docDone.body));

    // 2. APPROVE_BOOKING (HIGH risk -> voice_confirm refused, ui_tap succeeds)
    const approveProp = await saveProposal(
      h.db.pool,
      { userId: reviewer.userId, role: 'STAFF', permissions: ['bookings:review', 'documents:view'] } as never,
      `Approve booking ${reference}`,
      [{ kind: 'APPROVE_BOOKING', bookingId, reference }],
    );
    assert.equal(approveProp.riskTier, 'HIGH');
    const voiceBlocked = await api.post(`/v1/staff/assistant/proposals/${approveProp.id}/confirm`, { language: 'hinglish', approvalChannel: 'voice_confirm' }, { token: reviewer.token });
    assert.equal(voiceBlocked.body.intent, 'PROPOSAL');
    const tapApproved = await api.post(`/v1/staff/assistant/proposals/${approveProp.id}/confirm`, { language: 'hinglish', approvalChannel: 'ui_tap' }, { token: reviewer.token });
    assert.equal(tapApproved.body.intent, 'EXECUTED', JSON.stringify(tapApproved.body));

    const bAfter = (await h.db.pool.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId])).rows[0]!;
    assert.equal(bAfter.status, 'APPROVED');

    // 3. Pay + cancel -> create refund request -> APPROVE_REFUND via ADMIN proposal (CRITICAL, ui_tap required)
    assert.equal((await api.post(`/v1/bookings/${bookingId}/demo-payment`, { method: 'upi', outcome: 'SUCCESS' }, { token: cust.token })).status, 200);
    assert.equal((await api.post(`/v1/bookings/${bookingId}/cancel`, { reason: 'Change of travel plan' }, { token: cust.token })).status, 200);
    const rfList = await api.get('/v1/staff/refund-requests?status=PENDING', { token: admin.token });
    assert.equal(rfList.body.items.length, 1);
    const rf = rfList.body.items[0];

    const rfProp = await saveProposal(
      h.db.pool,
      { userId: admin.userId, role: 'ADMIN', permissions: ['payments:refund'] } as never,
      `Approve refund ${reference}`,
      [{ kind: 'APPROVE_REFUND', refundRequestId: rf.id, reference, amountPaise: 50000, note: 'Approved via assistant' }],
    );
    assert.equal(rfProp.riskTier, 'CRITICAL');
    const rfVoiceBlocked = await api.post(`/v1/staff/assistant/proposals/${rfProp.id}/confirm`, { language: 'en', approvalChannel: 'voice_confirm' }, { token: admin.token });
    assert.equal(rfVoiceBlocked.body.intent, 'PROPOSAL');
    const rfTapOk = await api.post(`/v1/staff/assistant/proposals/${rfProp.id}/confirm`, { language: 'en', approvalChannel: 'ui_tap' }, { token: admin.token });
    assert.equal(rfTapOk.body.intent, 'EXECUTED', JSON.stringify(rfTapOk.body));

    const rfAfter = (await h.db.pool.query<{ status: string }>(`SELECT status FROM refund_requests WHERE id = $1`, [rf.id])).rows[0]!;
    assert.equal(rfAfter.status, 'APPROVED');
  });

  test('executes VOID_SERVICE and VOID_EXPENSE keeping immutable rows', async () => {
    const unitId = (await h.db.pool.query<{ id: string }>(`SELECT id FROM vehicle_units WHERE vehicle_id = 'swift-01' LIMIT 1`)).rows[0]!.id;
    const svc = await api.post(`/v1/staff/units/${unitId}/services`, { serviceType: 'ROUTINE', odometerKm: 10000, costPaise: 250000, servicedOn: '2026-11-20' }, { token: admin.token });
    assert.equal(svc.status, 201);
    const exp = await api.post(`/v1/staff/units/${unitId}/expenses`, { category: 'CLEANING', amountPaise: 50000, spentOn: '2026-11-20' }, { token: admin.token });
    assert.equal(exp.status, 201);

    const voidProp = await saveProposal(
      h.db.pool,
      { userId: admin.userId, role: 'ADMIN', permissions: ['vehicles:manage'] } as never,
      'Void duplicate service and expense',
      [
        { kind: 'VOID_SERVICE', serviceId: svc.body.serviceId, car: 'Swift', reason: 'Entered twice by mistake' },
        { kind: 'VOID_EXPENSE', expenseId: exp.body.expenseId, car: 'Swift', reason: 'Duplicate receipt' },
      ],
    );
    assert.equal(voidProp.riskTier, 'HIGH');
    const done = await api.post(`/v1/staff/assistant/proposals/${voidProp.id}/confirm`, { language: 'en', approvalChannel: 'ui_tap' }, { token: admin.token });
    assert.equal(done.body.intent, 'EXECUTED', JSON.stringify(done.body));

    const sRow = (await h.db.pool.query<{ voided_at: Date | null }>(`SELECT voided_at FROM unit_services WHERE id = $1`, [svc.body.serviceId])).rows[0]!;
    const eRow = (await h.db.pool.query<{ voided_at: Date | null }>(`SELECT voided_at FROM vehicle_expenses WHERE id = $1`, [exp.body.expenseId])).rows[0]!;
    assert.ok(sRow.voided_at);
    assert.ok(eRow.voided_at);
  });

  test('parses Hinglish booking and refund commands into HIGH/CRITICAL proposals', async () => {
    const q = await api.post('/v1/quotes', { vehicleId: 'baleno-01', pickupCity: 'DURG', pickupAt: futureIso(18), dropAt: futureIso(19) }, { token: cust.token });
    assert.equal(q.status, 201);
    const bRes = await api.post(
      '/v1/bookings',
      { quoteId: q.body.id, customer: { name: 'Hinglish User', phone: cust.phone, address: 'Station Road, Durg CG', emergencyContact: '9827099305' }, acceptTerms: true, clientRequestId: 'phase4-hl-bk-1' },
      { token: cust.token },
    );
    assert.equal(bRes.status, 201);
    const ref = bRes.body.reference as string;

    const askApprove = await api.post('/v1/staff/assistant', { message: `Booking ${ref} ko approve kar do`, channel: 'voice' }, { token: admin.token });
    assert.equal(askApprove.status, 200);
    assert.equal(askApprove.body.intent, 'PROPOSAL');
    assert.equal(askApprove.body.proposal.riskTier, 'HIGH');
    assert.equal(askApprove.body.proposal.requiresUiTap, true);

    const voiceNo = await api.post('/v1/staff/assistant', { message: 'haan', channel: 'voice' }, { token: admin.token });
    assert.equal(voiceNo.body.intent, 'PROPOSAL');

    const tapYes = await api.post(`/v1/staff/assistant/proposals/${askApprove.body.proposal.id}/confirm`, { language: 'hinglish', approvalChannel: 'ui_tap' }, { token: admin.token });
    assert.equal(tapYes.body.intent, 'EXECUTED');

    assert.equal((await api.post(`/v1/bookings/${bRes.body.id}/demo-payment`, { method: 'upi', outcome: 'SUCCESS' }, { token: cust.token })).status, 200);
    assert.equal((await api.post(`/v1/bookings/${bRes.body.id}/cancel`, { reason: 'Changed trip plan' }, { token: cust.token })).status, 200);

    const staffAskRf = await api.post('/v1/staff/assistant', { message: `${ref} ka refund ₹400 approve karo`, channel: 'web' }, { token: refundViewer.token });
    assert.equal(staffAskRf.body.intent, 'WRITE_REFUSED');

    const adminAskRf = await api.post('/v1/staff/assistant', { message: `${ref} ka refund ₹400 approve karo`, channel: 'web' }, { token: admin.token });
    assert.equal(adminAskRf.body.intent, 'PROPOSAL');
    assert.equal(adminAskRf.body.proposal.riskTier, 'CRITICAL');
    assert.equal(adminAskRf.body.proposal.requiresUiTap, true);
    assert.match(adminAskRf.body.proposal.actions[0].after, /400/);
  });
});
