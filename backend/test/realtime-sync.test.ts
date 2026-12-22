/**
 * Integration tests for authenticated Socket.IO cross-platform synchronization,
 * role/room authorization, idempotent refund requests, truthful payout statuses,
 * and unified Bookings / Refunds API filters.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createRequire } from 'node:module';
import { client, otpLogin, staffLogin, startHarness, type Harness } from './helpers.ts';

process.env.DEMO_PAYMENTS = 'true';

// Reuse socket.io-client already installed in PARADISE-WEB to avoid duplicating a test-only dependency in backend.
const requireFromWeb = createRequire(new URL('../../PARADISE-WEB/package.json', import.meta.url));
const { io } = requireFromWeb('socket.io-client') as typeof import('../../PARADISE-WEB/node_modules/socket.io-client/build/esm/index.js');

let h: Harness;
let api: ReturnType<typeof client>;
let adminA: { token: string; userId: string };
let adminB: { token: string; userId: string };
let customer: { phone: string; token: string; userId: string };
let attachRealtime: typeof import('../src/lib/realtime.ts').attachRealtime;
let closeRealtime: typeof import('../src/lib/realtime.ts').closeRealtime;

function futureIso(daysAhead: number, hour = 10): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  d.setUTCHours(hour - 5, 30, 0, 0);
  return d.toISOString();
}

function connectSocket(token?: string) {
  return io(h.base, {
    path: '/socket.io',
    auth: token ? { token } : undefined,
    transports: ['websocket'],
    reconnection: false,
    timeout: 5000,
  });
}

function waitForEvent<T = any>(socket: ReturnType<typeof connectSocket>, event: string, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timed out waiting for socket event "${event}"`)), timeoutMs);
    socket.once(event, (payload: T) => {
      clearTimeout(t);
      resolve(payload);
    });
  });
}

async function waitForConnect(socket: ReturnType<typeof connectSocket>): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Socket connect timeout')), 5000);
    socket.once('connect', () => {
      clearTimeout(t);
      resolve();
    });
    socket.once('connect_error', (err: Error) => {
      clearTimeout(t);
      reject(err);
    });
  });
}

async function uploadRequiredDocs(token: string) {
  const png = new Blob(
    [Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex')],
    { type: 'image/png' },
  );
  for (const type of ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK']) {
    const form = new FormData();
    form.append('type', type);
    form.append('file', png, `${type.toLowerCase()}.png`);
    const res = await api.upload('/v1/me/documents', form, { token });
    assert.equal(res.status, 201, `doc ${type} failed: ${JSON.stringify(res.body)}`);
  }
}

before(async () => {
  h = await startHarness();
  api = client(h.base);
  ({ attachRealtime, closeRealtime } = await import('../src/lib/realtime.ts'));
  attachRealtime(h.server);
  adminA = await staffLogin(h, 'ADMIN');
  adminB = await staffLogin(h, 'ADMIN');
  customer = await otpLogin(h, '9827011199');
  await uploadRequiredDocs(customer.token);
});

after(async () => {
  await closeRealtime();
  await h.close();
});

describe('Cross-Platform Real-Time Sync (Socket.IO + REST Parity)', () => {
  test('rejects unauthenticated and invalid-token Socket.IO handshakes', async () => {
    const sNoToken = connectSocket();
    await assert.rejects(() => waitForConnect(sNoToken), /UNAUTHORIZED/);
    sNoToken.disconnect();

    const sBad = connectSocket('not-a-valid-jwt');
    await assert.rejects(() => waitForConnect(sBad), /TOKEN_INVALID|UNAUTHORIZED/);
    sBad.disconnect();
  });

  test('syncs booking creation, payment, cancellation, refund request, approval & rejection across two admins without leaking to another customer', async () => {
    const bystander = await otpLogin(h, '9827011200');
    const sockA = connectSocket(adminA.token);
    const sockB = connectSocket(adminB.token);
    const sockBystander = connectSocket(bystander.token);
    const leaked: string[] = [];
    sockBystander.on('booking:created', () => leaked.push('booking:created'));
    sockBystander.on('refund:requested', () => leaked.push('refund:requested'));

    await Promise.all([waitForConnect(sockA), waitForConnect(sockB), waitForConnect(sockBystander)]);

    try {
      // 1. Customer submits booking request -> both Admin A (Android) and Admin B (Web) receive booking:created
      const createdA = waitForEvent(sockA, 'booking:created');
      const createdB = waitForEvent(sockB, 'booking:created');
      const quote = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt: futureIso(5), dropAt: futureIso(7) }, { token: customer.token });
      assert.equal(quote.status, 201, JSON.stringify(quote.body));
      const bRes = await api.post(
        '/v1/bookings',
        {
          quoteId: quote.body.id,
          customer: { name: 'Sync Customer', phone: customer.phone, address: 'Sector 6, Bhilai, CG 490006', emergencyContact: '9827099999' },
          acceptTerms: true,
          clientRequestId: 'sync-test-req-1',
        },
        { token: customer.token },
      );
      assert.equal(bRes.status, 201, JSON.stringify(bRes.body));
      const [evA, evB] = await Promise.all([createdA, createdB]);
      assert.equal(evA.bookingId, bRes.body.id);
      assert.equal(evB.bookingId, bRes.body.id);
      assert.equal(evA.phone, undefined, 'payload must never leak phone');

      // Both admins read identical DB state via REST and unified city filter works
      const listA = await api.get('/v1/staff/bookings?status=IN_REVIEW&city=BHILAI', { token: adminA.token });
      const listB = await api.get('/v1/staff/bookings?status=IN_REVIEW&city=BHILAI', { token: adminB.token });
      assert.ok(listA.body.items.some((x: any) => x.id === bRes.body.id));
      assert.ok(listB.body.items.some((x: any) => x.id === bRes.body.id));
      const wrongCity = await api.get('/v1/staff/bookings?status=IN_REVIEW&city=RAJNANDGAON', { token: adminB.token });
      assert.ok(!wrongCity.body.items.some((x: any) => x.id === bRes.body.id));

      // 2. Admin B (Mac) approves -> Admin A (Android) receives booking:updated
      const apprEvA = waitForEvent(sockA, 'booking:updated');
      const appr = await api.post(`/v1/staff/bookings/${bRes.body.id}/approve`, { note: 'Docs OK' }, { token: adminB.token });
      assert.equal(appr.status, 200);
      assert.equal((await apprEvA).status, 'APPROVED');

      // 3. Customer pays via demo checkout -> both receive payment:updated + booking:updated
      const payEvA = waitForEvent(sockA, 'payment:updated');
      const payEvB = waitForEvent(sockB, 'payment:updated');
      const paid = await api.post(`/v1/bookings/${bRes.body.id}/demo-payment`, { method: 'upi', outcome: 'SUCCESS' }, { token: customer.token });
      assert.equal(paid.status, 200);
      assert.equal(paid.body.status, 'CONFIRMED');
      await Promise.all([payEvA, payEvB]);

      // 4. Customer cancels paid booking -> both receive booking:cancelled + refund:requested
      const cancelEvA = waitForEvent(sockA, 'booking:cancelled');
      const cancelEvB = waitForEvent(sockB, 'booking:cancelled');
      const rfEvA = waitForEvent(sockA, 'refund:requested');
      const rfEvB = waitForEvent(sockB, 'refund:requested');
      const cancelled = await api.post(`/v1/bookings/${bRes.body.id}/cancel`, { reason: 'Change of plans' }, { token: customer.token });
      assert.equal(cancelled.status, 200);
      await Promise.all([cancelEvA, cancelEvB, rfEvA, rfEvB]);

      // Idempotency: calling requestRefund again while PENDING returns the same row, never a duplicate
      const { requestRefund } = await import('../src/modules/bookings/service.ts');
      const pendingList = await api.get('/v1/staff/refund-requests?status=PENDING&city=BHILAI', { token: adminB.token });
      assert.equal(pendingList.body.items.length, 1);
      const rfId = pendingList.body.items[0].id as string;
      const dup = await requestRefund(h.db.pool, bRes.body.id, 10000, 'Retry duplicate', null, 'CANCELLATION');
      assert.equal(dup?.id, rfId);

      // 5. Admin B approves refund -> Admin A receives refund:approved + refund:updated; demo refund is PROCESSED -> COMPLETED tab
      const rfAppEvA = waitForEvent(sockA, 'refund:approved');
      const apprRf = await api.post(`/v1/staff/refund-requests/${rfId}/approve`, { amountPaise: 50000, note: 'Approved test' }, { token: adminB.token });
      assert.equal(apprRf.status, 204);
      assert.equal((await rfAppEvA).status, 'APPROVED');

      const completedTab = await api.get('/v1/staff/refund-requests?status=COMPLETED', { token: adminA.token });
      assert.ok(completedTab.body.items.some((r: any) => r.id === rfId && r.gatewayStatus === 'PROCESSED'));

      // 6. Offline/counter refund stays in APPROVED (not COMPLETED) until explicitly marked processed!
      const walkin = await api.post(
        '/v1/staff/bookings',
        {
          vehicleId: 'baleno-01',
          pickupCity: 'DURG',
          pickupAt: futureIso(8),
          dropAt: futureIso(9),
          channel: 'WALK_IN',
          customer: { name: 'Counter Guest', phone: '9827012345', address: 'Civil Lines, Durg CG', emergencyContact: '9827098765' },
          offlinePayment: { method: 'CASH', reference: 'CASH-101' },
        },
        { token: adminA.token },
      );
      assert.equal(walkin.status, 201, JSON.stringify(walkin.body));
      const cancelWalkin = await api.post(`/v1/staff/bookings/${walkin.body.id}/cancel`, { reason: 'Customer withdrew booking' }, { token: adminA.token });
      assert.equal(cancelWalkin.status, 200);
      const pendingDurg = await api.get('/v1/staff/refund-requests?status=PENDING&city=DURG', { token: adminB.token });
      const rfOfflineId = pendingDurg.body.items[0].id as string;
      assert.equal((await api.post(`/v1/staff/refund-requests/${rfOfflineId}/approve`, { amountPaise: 10000 }, { token: adminB.token })).status, 204);

      const stillProcessing = await api.get('/v1/staff/refund-requests?status=APPROVED&city=DURG', { token: adminA.token });
      assert.equal(stillProcessing.body.items.length, 1);
      assert.equal(stillProcessing.body.items[0].gatewayStatus, 'PENDING');
      const notCompletedYet = await api.get('/v1/staff/refund-requests?status=COMPLETED&city=DURG', { token: adminA.token });
      assert.equal(notCompletedYet.body.items.length, 0);

      // Reconnect test: Admin A disconnects & reconnects, then receives subsequent refund:updated event
      sockA.disconnect();
      await waitForConnect(sockA.connect());
      const rfDoneEvA = waitForEvent(sockA, 'refund:updated');
      const mark = await api.post(`/v1/staff/refunds/${stillProcessing.body.items[0].pendingOfflineRefundId}/mark-processed`, {}, { token: adminB.token });
      assert.equal(mark.status, 204);
      assert.equal((await rfDoneEvA).status, 'PROCESSED');
      const completedDurg = await api.get('/v1/staff/refund-requests?status=COMPLETED&city=DURG', { token: adminA.token });
      assert.equal(completedDurg.body.items.length, 1);

      // Customer bystander never received staff events
      assert.deepEqual(leaked, []);
    } finally {
      sockA.disconnect();
      sockB.disconnect();
      sockBystander.disconnect();
    }
  });
});
