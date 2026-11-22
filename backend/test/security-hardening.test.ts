// Security hardening from the 22 Nov 2026 audit: reset codes, staff accounts and codes, open unpaid bookings,
// approving without seeing documents.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Harness } from './helpers.ts';

let h: Harness;
let helpers: typeof import('./helpers.ts');
let api: ReturnType<typeof import('./helpers.ts').client>;

before(async () => {
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  api = helpers.client(h.base);
});
after(async () => {
  await h.close();
});

const clearOtpLimits = () => h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'otp%'`);

describe('Password reset codes', () => {
  test('a reset code is never returned in the response, even in development (only delivered)', async () => {
    await clearOtpLimits();
    const c = await helpers.otpLogin(h);
    const r = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: c.phone, purpose: 'RESET_PASSWORD' });
    assert.equal(r.status, 201);
    assert.equal(r.body.devCode, undefined);
    assert.match(h.messaging.lastCodeFor(`+91${c.phone}`) ?? '', /^\d{6}$/); // the customer still receives it
  });

  test('a customer can still reset a forgotten password with the delivered code', async () => {
    await clearOtpLimits();
    const c = await helpers.otpLogin(h);
    await h.db.pool.query(`UPDATE otp_challenges SET created_at = created_at - interval '2 minutes' WHERE destination = $1`, [`+91${c.phone}`]);
    const ch = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: c.phone, purpose: 'RESET_PASSWORD' });
    const code = h.messaging.lastCodeFor(`+91${c.phone}`);
    const r = await api.post('/v1/auth/password/reset', { challengeId: ch.body.challengeId, code, newPassword: 'NewPass-2026' });
    assert.equal(r.status, 204);
  });

  test('staff and admin accounts never get a reset code, and the reset endpoint refuses them', async () => {
    await clearOtpLimits();
    const { hashPassword, verifyPassword } = await import('../src/lib/security.ts');
    const phone = helpers.nextPhone();
    const original = 'Owner-Pass-2026!';
    const owner = await h.db.one<{ id: string }>(
      h.db.pool,
      `INSERT INTO users (name, email, phone, password_hash, role, permissions) VALUES ('Owner', $1, $2, $3, 'ADMIN', '{}') RETURNING id`,
      [`owner.${phone}@example.com`, `+91${phone}`, await hashPassword(original)],
    );
    const before = h.messaging.lastCodeFor(`+91${phone}`);
    const ch = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: phone, purpose: 'RESET_PASSWORD' });
    assert.equal(ch.status, 201); // same answer as for any number (no account discovery)
    assert.equal(ch.body.devCode, undefined);
    assert.equal(h.messaging.lastCodeFor(`+91${phone}`), before); // nothing was sent

    // Guessing codes against that challenge never changes the owner's password.
    for (const code of ['000000', '123456']) {
      const r = await api.post('/v1/auth/password/reset', { challengeId: ch.body.challengeId, code, newPassword: 'Hacked-Pass-1' });
      assert.notEqual(r.status, 204);
    }
    const row = await h.db.one<{ password_hash: string }>(h.db.pool, 'SELECT password_hash FROM users WHERE id = $1', [owner!.id]);
    assert.ok(await verifyPassword(original, row!.password_hash));
  });
});

describe('Open unpaid booking requests', () => {
  test('a customer can have at most 2 requests waiting for approval or payment', async () => {
    await clearOtpLimits();
    const c = await helpers.otpLogin(h);
    await helpers.uploadAllDocuments(h, c.token);
    const a = await helpers.book(h, c.token, c.phone, 'swift-01', helpers.istAt(40), helpers.istAt(41));
    assert.equal(a.status, 201, JSON.stringify(a.body));
    const b = await helpers.book(h, c.token, c.phone, 'xuv700-01', helpers.istAt(42), helpers.istAt(43));
    assert.equal(b.status, 201, JSON.stringify(b.body));
    const third = await helpers.book(h, c.token, c.phone, 'scorpio-n-01', helpers.istAt(44), helpers.istAt(45));
    assert.equal(third.status, 409);
    assert.equal(third.body.error.code, 'TOO_MANY_OPEN');
    // Cancelling one frees a slot.
    const cancel = await api.post(`/v1/bookings/${a.body.id}/cancel`, { reason: 'Plans changed' }, { token: c.token });
    assert.equal(cancel.status, 200);
    const again = await helpers.book(h, c.token, c.phone, 'scorpio-n-01', helpers.istAt(44), helpers.istAt(45));
    assert.equal(again.status, 201, JSON.stringify(again.body));
  });
});

describe('Approving a booking verifies documents', () => {
  test('staff who cannot view documents cannot approve; staff who can, may', async () => {
    await clearOtpLimits();
    const c = await helpers.otpLogin(h);
    await helpers.uploadAllDocuments(h, c.token);
    const bk = await helpers.book(h, c.token, c.phone, 'swift-01', helpers.istAt(50), helpers.istAt(51));
    assert.equal(bk.status, 201, JSON.stringify(bk.body));
    const blind = await helpers.staffLogin(h, 'STAFF', ['bookings:review']);
    const denied = await api.post(`/v1/staff/bookings/${bk.body.id}/approve`, {}, { token: blind.token });
    assert.equal(denied.status, 403);
    const reviewer = await helpers.staffLogin(h, 'STAFF', ['bookings:review', 'documents:view']);
    const ok = await api.post(`/v1/staff/bookings/${bk.body.id}/approve`, {}, { token: reviewer.token });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });
});

describe('Review round 2', () => {
  test('parallel booking requests cannot slip past the open-request limit', async () => {
    await clearOtpLimits();
    const c = await helpers.otpLogin(h);
    await helpers.uploadAllDocuments(h, c.token);
    const cars = ['swift-01', 'xuv700-01', 'scorpio-n-01', 'swift-01'];
    const results = await Promise.all(cars.map((car, i) => helpers.book(h, c.token, c.phone, car, helpers.istAt(60 + i * 3), helpers.istAt(61 + i * 3))));
    const created = results.filter((r) => r.status === 201).length;
    assert.ok(created <= 2, `created ${created}`);
    assert.ok(results.some((r) => r.status === 409 && r.body.error.code === 'TOO_MANY_OPEN'));
  });

  test('an upload without sign-in is refused before the file is read', async () => {
    const form = new FormData();
    form.append('type', 'DL_FRONT');
    form.append('file', helpers.fakeJpeg(6 * 1024 * 1024), 'big.jpg');
    const r = await api.upload('/v1/me/documents', form, {});
    assert.equal(r.status, 401);
  });

  test('a verified document cannot be swapped while a booking relies on it', async () => {
    await clearOtpLimits();
    const c = await helpers.otpLogin(h);
    await helpers.uploadAllDocuments(h, c.token);
    const bk = await helpers.book(h, c.token, c.phone, 'xuv700-01', helpers.istAt(80), helpers.istAt(81));
    assert.equal(bk.status, 201, JSON.stringify(bk.body));
    const admin = await helpers.staffLogin(h, 'ADMIN');
    const ok = await api.post(`/v1/staff/bookings/${bk.body.id}/approve`, {}, { token: admin.token });
    assert.equal(ok.status, 200);
    const form = new FormData();
    form.append('type', 'DL_FRONT');
    form.append('file', helpers.fakeJpeg(), 'new.jpg');
    const r = await api.upload('/v1/me/documents', form, { token: c.token });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'DOCUMENT_IN_USE');
  });

  test('sign-out revokes the whole session family (the old refresh token no longer works)', async () => {
    await clearOtpLimits();
    const c = await helpers.otpLogin(h);
    const out = await api.post('/v1/auth/logout', { refreshToken: c.refresh }, { token: c.token });
    assert.ok(out.status === 204 || out.status === 200, String(out.status));
    const again = await api.post('/v1/auth/refresh', { refreshToken: c.refresh });
    assert.equal(again.status, 401);
  });
});
