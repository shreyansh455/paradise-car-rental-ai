/**
 * Integration tests for /v1/staff/badges + real-time live notification badge counts:
 * - Accurate server-side aggregate counts (bookings IN_REVIEW, refunds PENDING)
 * - Strictly RBAC-gated visibility for Customer, limited Staff, and Admin
 * - Real-time cross-session sync across two Admin sockets (Website + Android)
 * - Booking creation (Web & Android), approval, rejection, cancellation, refund submission & decision
 * - Background expiry transition (`expireLapsedBookings`) decrements pendingBookings & broadcasts updates
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createRequire } from 'node:module';
import { client, otpLogin, staffLogin, startHarness, type Harness } from './helpers.ts';

process.env.DEMO_PAYMENTS = 'true';

const requireFromWeb = createRequire(new URL('../../PARADISE-WEB/package.json', import.meta.url));
const { io } = requireFromWeb('socket.io-client') as typeof import('../../PARADISE-WEB/node_modules/socket.io-client/build/esm/index.js');

let h: Harness;
let api: ReturnType<typeof client>;
let adminWeb: { token: string; userId: string };
let adminAndroid: { token: string; userId: string };
let staffBookingsOnly: { token: string; userId: string };
let staffRefundsOnly: { token: string; userId: string };
let staffNoPerms: { token: string; userId: string };
let webCustomer: { phone: string; token: string; userId: string };
let androidCustomer: { phone: string; token: string; userId: string };
let attachRealtime: typeof import('../src/lib/realtime.ts').attachRealtime;
let closeRealtime: typeof import('../src/lib/realtime.ts').closeRealtime;

function futureIso(daysAhead: number, hour = 10): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  d.setUTCHours(hour - 5, 30, 0, 0);
  return d.toISOString();
}

function connectSocket(token: string) {
  return io(h.base, {
    path: '/socket.io',
    auth: { token },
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
    socket.once('connect', () => { clearTimeout(t); resolve(); });
    socket.once('connect_error', (err: Error) => { clearTimeout(t); reject(err); });
  });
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
  ({ attachRealtime, closeRealtime } = await import('../src/lib/realtime.ts'));
  attachRealtime(h.server);
  adminWeb = await staffLogin(h, 'ADMIN');
  adminAndroid = await staffLogin(h, 'ADMIN');
  staffBookingsOnly = await staffLogin(h, 'STAFF', ['bookings:review', 'documents:view']);
  staffRefundsOnly = await staffLogin(h, 'STAFF', ['payments:refund']);
  staffNoPerms = await staffLogin(h, 'STAFF', ['vehicles:manage']);
  webCustomer = await otpLogin(h, '9827012201');
  androidCustomer = await otpLogin(h, '9827012202');
  await uploadDocs(webCustomer.token);
  await uploadDocs(androidCustomer.token);
});

after(async () => {
  await closeRealtime?.();
  if (h) await h.close();
});

describe('Admin Live Notification Badges (/v1/staff/badges + Realtime)', () => {
  test('enforces strict RBAC for customers and staff roles', async () => {
    const custRes = await api.get('/v1/staff/badges', { token: webCustomer.token });
    assert.equal(custRes.status, 403);

    const noPermRes = await api.get('/v1/staff/badges', { token: staffNoPerms.token });
    assert.equal(noPermRes.status, 200);
    assert.equal(noPermRes.body.pendingBookings, null);
    assert.equal(noPermRes.body.pendingRefunds, null);

    const bkOnlyRes = await api.get('/v1/staff/badges', { token: staffBookingsOnly.token });
    assert.equal(bkOnlyRes.status, 200);
    assert.equal(typeof bkOnlyRes.body.pendingBookings, 'number');
    assert.equal(bkOnlyRes.body.pendingRefunds, null);

    const rfOnlyRes = await api.get('/v1/staff/badges', { token: staffRefundsOnly.token });
    assert.equal(rfOnlyRes.status, 200);
    assert.equal(rfOnlyRes.body.pendingBookings, null);
    assert.equal(typeof rfOnlyRes.body.pendingRefunds, 'number');
  });

  test('syncs pending booking and refund badge counts across Web & Android admins without double-counting', async () => {
    // Normalize clean starting point (`IN_REVIEW` = 0, `PENDING` refunds = 0)
    await h.db.pool.query(`UPDATE bookings SET status = 'COMPLETED' WHERE status = 'IN_REVIEW'`);
    await h.db.pool.query(`UPDATE refund_requests SET status = 'APPROVED' WHERE status = 'PENDING'`);

    const sockWeb = connectSocket(adminWeb.token);
    const sockAndroid = connectSocket(adminAndroid.token);
    const sockBookingsOnly = connectSocket(staffBookingsOnly.token);
    const leakedToBookingsOnly: string[] = [];
    sockBookingsOnly.on('refund:requested', () => leakedToBookingsOnly.push('refund:requested'));

    await Promise.all([waitForConnect(sockWeb), waitForConnect(sockAndroid), waitForConnect(sockBookingsOnly)]);

    try {
      const startWeb = await api.get('/v1/staff/badges', { token: adminWeb.token });
      const startAnd = await api.get('/v1/staff/badges', { token: adminAndroid.token });
      assert.deepEqual({ b: startWeb.body.pendingBookings, r: startWeb.body.pendingRefunds }, { b: 0, r: 0 });
      assert.deepEqual({ b: startAnd.body.pendingBookings, r: startAnd.body.pendingRefunds }, { b: 0, r: 0 });

      // 1. Booking from customer Website (using X-Paradise-Client: web header) -> +1 pendingBookings on both admins
      const qWeb = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt: futureIso(10), dropAt: futureIso(11) }, { token: webCustomer.token });
      assert.equal(qWeb.status, 201);
      const evWeb1 = waitForEvent(sockWeb, 'booking:created');
      const evAnd1 = waitForEvent(sockAndroid, 'booking:created');
      const resWebBk = await fetch(`${h.base}/v1/bookings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${webCustomer.token}`, 'X-Paradise-Client': 'web' },
        body: JSON.stringify({
          quoteId: qWeb.body.id,
          customer: { name: 'Web User', phone: webCustomer.phone, address: 'Sector 4, Bhilai CG', emergencyContact: '9827091111' },
          acceptTerms: true,
          clientRequestId: 'badge-web-bk-1',
        }),
      });
      assert.equal(resWebBk.status, 201);
      const webBk = (await resWebBk.json()) as { id: string };
      await Promise.all([evWeb1, evAnd1]);

      const afterWeb = await api.get('/v1/staff/badges', { token: adminAndroid.token });
      assert.equal(afterWeb.body.pendingBookings, 1);
      assert.equal(afterWeb.body.pendingRefunds, 0);

      // 2. Booking from customer Android App -> +1 more (`pendingBookings = 2`)
      const qAnd = await api.post('/v1/quotes', { vehicleId: 'baleno-01', pickupCity: 'DURG', pickupAt: futureIso(12), dropAt: futureIso(13) }, { token: androidCustomer.token });
      assert.equal(qAnd.status, 201);
      const evWeb2 = waitForEvent(sockWeb, 'booking:created');
      const evAnd2 = waitForEvent(sockAndroid, 'booking:created');
      const resAndBk = await api.post(
        '/v1/bookings',
        {
          quoteId: qAnd.body.id,
          customer: { name: 'Android User', phone: androidCustomer.phone, address: 'Station Road, Durg CG', emergencyContact: '9827092222' },
          acceptTerms: true,
          clientRequestId: 'badge-and-bk-2',
        },
        { token: androidCustomer.token },
      );
      assert.equal(resAndBk.status, 201);
      await Promise.all([evWeb2, evAnd2]);

      const afterBoth = await api.get('/v1/staff/badges', { token: adminWeb.token });
      assert.equal(afterBoth.body.pendingBookings, 2);

      // Walk-in booking starts APPROVED/CONFIRMED -> must NOT increase pendingBookings
      const walkin = await api.post(
        '/v1/staff/bookings',
        {
          vehicleId: 'dzire-01',
          pickupCity: 'BHILAI',
          pickupAt: futureIso(14),
          dropAt: futureIso(15),
          channel: 'WALK_IN',
          customer: { name: 'Counter Walkin', phone: '9827012299', address: 'Smriti Nagar, Bhilai', emergencyContact: '9827093333' },
        },
        { token: adminWeb.token },
      );
      assert.equal(walkin.status, 201);
      const afterWalkin = await api.get('/v1/staff/badges', { token: adminAndroid.token });
      assert.equal(afterWalkin.body.pendingBookings, 2);

      // 3. Approve Web booking & Reject Android booking -> pendingBookings drops 2 -> 1 -> 0
      const evUpdAnd = waitForEvent(sockAndroid, 'booking:updated');
      assert.equal((await api.post(`/v1/staff/bookings/${webBk.id}/approve`, { note: 'OK' }, { token: adminWeb.token })).status, 200);
      await evUpdAnd;
      assert.equal((await api.get('/v1/staff/badges', { token: adminAndroid.token })).body.pendingBookings, 1);

      const evUpdWeb = waitForEvent(sockWeb, 'booking:updated');
      assert.equal((await api.post(`/v1/staff/bookings/${resAndBk.body.id}/reject`, { reason: 'Blur licence image' }, { token: adminAndroid.token })).status, 200);
      await evUpdWeb;
      assert.equal((await api.get('/v1/staff/badges', { token: adminWeb.token })).body.pendingBookings, 0);

      // 4. Customer pays approved booking and cancels -> pendingRefunds becomes 1 across both admins
      assert.equal((await api.post(`/v1/bookings/${webBk.id}/demo-payment`, { method: 'upi', outcome: 'SUCCESS' }, { token: webCustomer.token })).status, 200);
      const rfWeb = waitForEvent(sockWeb, 'refund:requested');
      const rfAnd = waitForEvent(sockAndroid, 'refund:requested');
      assert.equal((await api.post(`/v1/bookings/${webBk.id}/cancel`, { reason: 'Need different dates' }, { token: webCustomer.token })).status, 200);
      await Promise.all([rfWeb, rfAnd]);

      assert.equal((await api.get('/v1/staff/badges', { token: adminWeb.token })).body.pendingRefunds, 1);
      assert.equal((await api.get('/v1/staff/badges', { token: adminAndroid.token })).body.pendingRefunds, 1);
      assert.equal(leakedToBookingsOnly.length, 0, 'Staff without payments:refund must not receive refund:requested events');

      // 5. Admin approves refund -> pendingRefunds returns cleanly to 0
      const pendReqs = await api.get('/v1/staff/refund-requests?status=PENDING', { token: adminWeb.token });
      assert.equal(pendReqs.body.items.length, 1);
      const rfAppAnd = waitForEvent(sockAndroid, 'refund:approved');
      assert.equal((await api.post(`/v1/staff/refund-requests/${pendReqs.body.items[0].id}/approve`, { amountPaise: 50000, note: 'Done' }, { token: adminWeb.token })).status, 204);
      await rfAppAnd;
      assert.equal((await api.get('/v1/staff/badges', { token: adminAndroid.token })).body.pendingRefunds, 0);

      // 6. Expiry job decrements an expired IN_REVIEW booking & emits booking:updated
      const qExp = await api.post('/v1/quotes', { vehicleId: 'i20-01', pickupCity: 'RAJNANDGAON', pickupAt: futureIso(16), dropAt: futureIso(17) }, { token: androidCustomer.token });
      assert.equal(qExp.status, 201);
      const bExp = await api.post(
        '/v1/bookings',
        { quoteId: qExp.body.id, customer: { name: 'Expire User', phone: androidCustomer.phone, address: 'Station Road, Durg CG', emergencyContact: '9827094444' }, acceptTerms: true, clientRequestId: 'badge-expire-bk-3' },
        { token: androidCustomer.token },
      );
      assert.equal(bExp.status, 201, JSON.stringify(bExp.body));
      assert.equal((await api.get('/v1/staff/badges', { token: adminWeb.token })).body.pendingBookings, 1);

      await h.db.pool.query(`UPDATE bookings SET review_expires_at = now() - interval '1 minute' WHERE id = $1`, [bExp.body.id]);
      const evExp = waitForEvent(sockWeb, 'booking:updated');
      const { runJobsOnce } = await import('../src/jobs.ts');
      await runJobsOnce();
      assert.equal((await evExp).status, 'EXPIRED');
      assert.equal((await api.get('/v1/staff/badges', { token: adminWeb.token })).body.pendingBookings, 0);
    } finally {
      sockWeb.disconnect();
      sockAndroid.disconnect();
      sockBookingsOnly.disconnect();
    }
  });
});
