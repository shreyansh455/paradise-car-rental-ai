/**
 * Integration tests for:
 * 1. Protected original-quality document viewing, download (?download=1) and per-document review (APPROVE/REJECT/REUPLOAD)
 * 2. Removal of the fixed 3-hour vehicle handover restriction while preserving document, status, payment & audit rules
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { client, otpLogin, staffLogin, startHarness, type Harness } from './helpers.ts';

process.env.DEMO_PAYMENTS = 'true';

let h: Harness;
let api: ReturnType<typeof client>;
let admin: { token: string; userId: string };
let limitedStaff: { token: string; userId: string };
let customer: { phone: string; token: string; userId: string };
const SAMPLE_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

function futureIso(daysAhead: number, hour = 10): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  d.setUTCHours(hour - 5, 30, 0, 0);
  return d.toISOString();
}

async function uploadDocs(token: string) {
  const uploaded: Record<string, { id: string; filePath: string }> = {};
  for (const type of ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK']) {
    const form = new FormData();
    form.append('type', type);
    form.append('file', new Blob([SAMPLE_PNG], { type: 'image/png' }), `${type.toLowerCase()}.png`);
    const r = await api.upload('/v1/me/documents', form, { token });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    uploaded[type] = r.body;
  }
  return uploaded;
}

before(async () => {
  h = await startHarness();
  api = client(h.base);
  admin = await staffLogin(h, 'ADMIN');
  limitedStaff = await staffLogin(h, 'STAFF', ['bookings:review']); // lacks documents:view & bookings:manage
  customer = await otpLogin(h, '9827022211');
  await uploadDocs(customer.token);
});

after(async () => {
  await h.close();
});

describe('Document Verification Viewer & Review API', () => {
  test('enforces auth, preserves original bytes on download, validates rejection reason, and supports re-upload flag', async () => {
    const q = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt: futureIso(4), dropAt: futureIso(6) }, { token: customer.token });
    assert.equal(q.status, 201);
    const b = await api.post(
      '/v1/bookings',
      {
        quoteId: q.body.id,
        customer: { name: 'Doc Tester', phone: customer.phone, address: 'Sector 4, Bhilai CG', emergencyContact: '9827098765' },
        acceptTerms: true,
        clientRequestId: 'doc-viewer-test-1',
      },
      { token: customer.token },
    );
    assert.equal(b.status, 201);

    const detail = await api.get(`/v1/staff/bookings/${b.body.id}`, { token: admin.token });
    assert.equal(detail.status, 200);
    const dlFront = detail.body.documents.find((d: any) => d.type === 'DL_FRONT');
    assert.ok(dlFront);

    // Unauthorized access blocked
    assert.equal((await api.get(dlFront.filePath, { token: customer.token })).status, 403);
    assert.equal((await api.get(dlFront.filePath, { token: limitedStaff.token })).status, 403);

    // Download returns exact original bytes with attachment & no-store headers
    const dlRes = await fetch(`${h.base}${dlFront.filePath}?download=1`, { headers: { Authorization: `Bearer ${admin.token}` } });
    assert.equal(dlRes.status, 200);
    assert.match(dlRes.headers.get('content-disposition') ?? '', /^attachment; filename="dl_front-/);
    assert.match(dlRes.headers.get('cache-control') ?? '', /no-store/);
    const bytes = Buffer.from(await dlRes.arrayBuffer());
    assert.deepEqual(bytes, SAMPLE_PNG);

    // Reject without reason fails 400
    assert.equal((await api.post(`/v1/staff/documents/${dlFront.id}/review`, { action: 'REJECT' }, { token: admin.token })).status, 400);

    // Reject with reason succeeds
    const rej = await api.post(`/v1/staff/documents/${dlFront.id}/review`, { action: 'REJECT', reason: 'Corner is cut off' }, { token: admin.token });
    assert.equal(rej.status, 200);
    assert.equal(rej.body.status, 'REJECTED');
    assert.equal(rej.body.rejectionReason, 'Corner is cut off');

    // Re-upload request succeeds
    const reup = await api.post(`/v1/staff/documents/${dlFront.id}/review`, { action: 'REUPLOAD', reason: 'Glare on licence number' }, { token: admin.token });
    assert.equal(reup.status, 200);
    assert.equal(reup.body.status, 'REJECTED');
    assert.match(reup.body.rejectionReason, /^REUPLOAD_REQUIRED:/);

    // Approve restores VERIFIED
    const appr = await api.post(`/v1/staff/documents/${dlFront.id}/review`, { action: 'APPROVE' }, { token: admin.token });
    assert.equal(appr.status, 200);
    assert.equal(appr.body.status, 'VERIFIED');
    assert.equal(appr.body.rejectionReason, null);
  });
});

describe('Flexible Vehicle Handover (No 3-Hour Restriction)', () => {
  test('allows early handover 72h ahead with fuel/checklist/notes, preserves scheduledPickupAt, and enforces status/doc/auth rules', async () => {
    const pickupScheduled = futureIso(3); // 72 hours in the future — previously blocked by TOO_EARLY!
    const q = await api.post('/v1/quotes', { vehicleId: 'creta-01', pickupCity: 'BHILAI', pickupAt: pickupScheduled, dropAt: futureIso(5) }, { token: customer.token });
    assert.equal(q.status, 201);
    const b = await api.post(
      '/v1/bookings',
      {
        quoteId: q.body.id,
        customer: { name: 'Early Driver', phone: customer.phone, address: 'Sector 2, Bhilai CG', emergencyContact: '9827098765' },
        acceptTerms: true,
        clientRequestId: 'flex-handover-test-1',
      },
      { token: customer.token },
    );
    assert.equal(b.status, 201);

    // Unapproved booking cannot be handed over
    assert.equal((await api.post(`/v1/staff/bookings/${b.body.id}/start`, { odometerOutKm: 10000 }, { token: admin.token })).status, 409);

    // Approve -> unpaid booking cannot be handed over
    assert.equal((await api.post(`/v1/staff/bookings/${b.body.id}/approve`, {}, { token: admin.token })).status, 200);
    assert.equal((await api.post(`/v1/staff/bookings/${b.body.id}/start`, { odometerOutKm: 10000 }, { token: admin.token })).status, 409);

    // Pay via demo checkout -> CONFIRMED
    const paid = await api.post(`/v1/bookings/${b.body.id}/demo-payment`, { method: 'upi', outcome: 'SUCCESS' }, { token: customer.token });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.status, 'CONFIRMED');

    // Unauthorized staff/customer cannot hand over
    assert.equal((await api.post(`/v1/staff/bookings/${b.body.id}/start`, { odometerOutKm: 10000 }, { token: customer.token })).status, 403);
    assert.equal((await api.post(`/v1/staff/bookings/${b.body.id}/start`, { odometerOutKm: 10000 }, { token: limitedStaff.token })).status, 403);

    // If a required document is rejected/unverified, handover is blocked
    const docs = (await api.get(`/v1/staff/bookings/${b.body.id}`, { token: admin.token })).body.documents;
    const dlBack = docs.find((d: any) => d.type === 'DL_BACK');
    await api.post(`/v1/staff/documents/${dlBack.id}/review`, { action: 'REJECT', reason: 'Unreadable expiry date' }, { token: admin.token });
    const blockedDoc = await api.post(`/v1/staff/bookings/${b.body.id}/start`, { odometerOutKm: 10000 }, { token: admin.token });
    assert.equal(blockedDoc.status, 409);
    assert.equal(blockedDoc.body.error.code, 'DOCUMENTS_NOT_VERIFIED');

    // Re-approve document -> early handover 72 hours ahead SUCCEEDS immediately!
    await api.post(`/v1/staff/documents/${dlBack.id}/review`, { action: 'APPROVE' }, { token: admin.token });
    const started = await api.post(
      `/v1/staff/bookings/${b.body.id}/start`,
      {
        odometerOutKm: 12345,
        drivenBy: 'Early Driver',
        fuelLevelOut: 'THREE_QUARTER',
        handoverChecklist: { spareTyre: true, jackAndTools: true, rcCopy: true, insuranceCopy: true, noNewDamage: true },
        handoverNotes: 'Customer requested early pickup before highway trip',
      },
      { token: admin.token },
    );
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.status, 'ON_RENT');
    assert.equal(started.body.handover.handoverStatus, 'COMPLETED');
    assert.equal(started.body.handover.scheduledPickupAt, new Date(pickupScheduled).toISOString());
    assert.ok(started.body.handover.actualHandoverAt);
    assert.notEqual(started.body.handover.actualHandoverAt, started.body.handover.scheduledPickupAt);
    assert.equal(started.body.handover.fuelLevelOut, 'THREE_QUARTER');
    assert.equal(started.body.handover.handoverChecklist.spareTyre, true);
    assert.equal(started.body.handover.handoverNotes, 'Customer requested early pickup before highway trip');
    assert.match(started.body.timeline[started.body.timeline.length - 1].note, /Early handover/i);
  });
});
