/** Integration tests for Super Admin OTA app update metadata & rollback audit API (zero EAS tokens stored). */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { client, otpLogin, staffLogin, startHarness, type Harness } from './helpers.ts';

let h: Harness;
let api: ReturnType<typeof client>;
let admin: { token: string; userId: string };
let staff: { token: string; userId: string };
let customer: { token: string; userId: string };

before(async () => {
  h = await startHarness();
  api = client(h.base);
  admin = await staffLogin(h, 'ADMIN');
  staff = await staffLogin(h, 'STAFF', ['bookings:review', 'reports:view']);
  customer = await otpLogin(h, '9827033311');
});

after(async () => {
  await h.close();
});

describe('OTA App Updates metadata & RBAC', () => {
  test('only Super Admins can list, record or mark rollback of app updates', async () => {
    assert.equal((await api.get('/v1/staff/app-updates', { token: customer.token })).status, 403);
    assert.equal((await api.get('/v1/staff/app-updates', { token: staff.token })).status, 403);
    assert.equal(
      (await api.post('/v1/staff/app-updates', { channel: 'staging', runtimeVersion: '1.0.0', updateId: 'upd-12345' }, { token: staff.token })).status,
      403,
    );

    const created = await api.post(
      '/v1/staff/app-updates',
      { channel: 'staging', runtimeVersion: '1.0.0', updateId: 'upd-stg-0001', releaseNotes: 'DL lightbox improvements', rolloutPercent: 50 },
      { token: admin.token },
    );
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.status, 'ACTIVE');
    assert.equal(created.body.rolloutPercent, 50);

    const listStaging = await api.get('/v1/staff/app-updates?channel=staging&runtimeVersion=1.0.0', { token: admin.token });
    assert.equal(listStaging.status, 200);
    assert.equal(listStaging.body.items.length, 1);

    const listProd = await api.get('/v1/staff/app-updates?channel=production', { token: admin.token });
    assert.equal(listProd.body.items.length, 0);

    // Ordinary staff cannot record rollback
    assert.equal((await api.post(`/v1/staff/app-updates/${created.body.id}/rollback`, { reason: 'Not allowed' }, { token: staff.token })).status, 403);

    const rolled = await api.post(`/v1/staff/app-updates/${created.body.id}/rollback`, { reason: 'UI overlap on small phone' }, { token: admin.token });
    assert.equal(rolled.status, 200);
    assert.equal(rolled.body.status, 'ROLLED_BACK');
    assert.equal(rolled.body.rolledBackReason, 'UI overlap on small phone');
  });
});
