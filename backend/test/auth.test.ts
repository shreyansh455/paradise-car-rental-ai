import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, nextPhone, otpLogin, startHarness, type Harness } from './helpers.ts';

let h: Harness;
let api: ReturnType<typeof client>;

before(async () => {
  h = await startHarness();
  api = client(h.base);
});
after(async () => h.close());

describe('phone OTP sign-in', () => {
  test('creates the account on first sign-in and marks the phone verified', async () => {
    const phone = nextPhone();
    const ch = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: phone, purpose: 'LOGIN' });
    assert.equal(ch.status, 201);
    assert.match(ch.body.maskedDestination, /•{5}/);
    const code = h.messaging.lastCodeFor(`+91${phone}`);
    assert.match(code!, /^\d{6}$/);
    const res = await api.post('/v1/auth/otp/verify', { challengeId: ch.body.challengeId, code });
    assert.equal(res.status, 200);
    assert.equal(res.body.isNewUser, true);
    assert.equal(res.body.user.phone, `+91${phone}`);
    assert.equal(res.body.user.phoneVerified, true);
    assert.equal(res.body.user.role, 'CUSTOMER');
    // second sign-in reuses the account
    const again = await otpLogin(h, phone);
    assert.equal(again.userId, res.body.user.id);
  });

  test('rejects invalid numbers', async () => {
    const r = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: '12345', purpose: 'LOGIN' });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'INVALID_PHONE');
  });

  test('enforces a resend cooldown', async () => {
    const phone = nextPhone();
    assert.equal((await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: phone, purpose: 'LOGIN' })).status, 201);
    const second = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: phone, purpose: 'LOGIN' });
    assert.equal(second.status, 429);
  });

  test('locks the code after five wrong attempts, even if the right code is then entered', async () => {
    const phone = nextPhone();
    const ch = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: phone, purpose: 'LOGIN' });
    const code = h.messaging.lastCodeFor(`+91${phone}`)!;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const r = await api.post('/v1/auth/otp/verify', { challengeId: ch.body.challengeId, code: wrong });
      assert.equal(r.status, 400);
    }
    const r = await api.post('/v1/auth/otp/verify', { challengeId: ch.body.challengeId, code });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'OTP_LOCKED');
  });

  test('a used code cannot be replayed', async () => {
    const phone = nextPhone();
    const ch = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: phone, purpose: 'LOGIN' });
    const code = h.messaging.lastCodeFor(`+91${phone}`);
    assert.equal((await api.post('/v1/auth/otp/verify', { challengeId: ch.body.challengeId, code })).status, 200);
    const replay = await api.post('/v1/auth/otp/verify', { challengeId: ch.body.challengeId, code });
    assert.equal(replay.status, 400);
    assert.equal(replay.body.error.code, 'OTP_EXPIRED');
  });
});

describe('email + password accounts', () => {
  const phone = nextPhone();
  const email = `driver${Date.now()}@example.com`;
  const password = 'Paradise2026';

  test('registration requires a verified phone code and stores no plaintext password', async () => {
    const ch = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: phone, purpose: 'VERIFY_CONTACT' });
    const code = h.messaging.lastCodeFor(`+91${phone}`);
    const weak = await api.post('/v1/auth/register', { name: 'Ravi Sahu', email, password: 'short', challengeId: ch.body.challengeId, code });
    assert.equal(weak.status, 400);
    assert.ok(weak.body.error.fields.password);
    const r = await api.post('/v1/auth/register', { name: 'Ravi Sahu', email, password, challengeId: ch.body.challengeId, code });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.user.hasPassword, true);
    const row = await h.db.one<{ password_hash: string }>(h.db.pool, 'SELECT password_hash FROM users WHERE email = $1', [email]);
    assert.match(row!.password_hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    assert.ok(!row!.password_hash.includes(password));
  });

  test('signs in with email or phone and rejects a wrong password with a generic message', async () => {
    assert.equal((await api.post('/v1/auth/login', { identifier: email.toUpperCase(), password })).status, 200);
    assert.equal((await api.post('/v1/auth/login', { identifier: phone, password })).status, 200);
    const bad = await api.post('/v1/auth/login', { identifier: email, password: 'Wrong12345' });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.message, 'Incorrect email/phone or password.');
    const unknown = await api.post('/v1/auth/login', { identifier: 'nobody@example.com', password: 'Wrong12345' });
    assert.equal(unknown.body.error.message, bad.body.error.message);
  });

  test('locks password sign-in after repeated failures', async () => {
    let last = 0;
    for (let i = 0; i < 9; i++) last = (await api.post('/v1/auth/login', { identifier: `lock${email}`, password: 'Wrong12345' })).status;
    assert.equal(last, 429);
  });

  test('forgot password resets with a code and signs out every device', async () => {
    const session = await api.post('/v1/auth/login', { identifier: phone, password });
    const ch = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: phone, purpose: 'RESET_PASSWORD' });
    const code = h.messaging.lastCodeFor(`+91${phone}`);
    const r = await api.post('/v1/auth/password/reset', { challengeId: ch.body.challengeId, code, newPassword: 'NewSecret99' });
    assert.equal(r.status, 204);
    assert.equal((await api.get('/v1/me', { token: session.body.tokens.accessToken })).status, 401);
    assert.equal((await api.post('/v1/auth/login', { identifier: phone, password: 'NewSecret99' })).status, 200);
  });

  test('password reset for an unknown account looks identical but sends nothing', async () => {
    const ghost = nextPhone();
    const r = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: ghost, purpose: 'RESET_PASSWORD' });
    assert.equal(r.status, 201);
    assert.equal(h.messaging.lastCodeFor(`+91${ghost}`), undefined);
  });
});

describe('sessions', () => {
  test('refresh rotates tokens; reusing an old refresh token revokes the whole session', async () => {
    const s = await otpLogin(h);
    const r1 = await api.post('/v1/auth/refresh', { refreshToken: s.refresh });
    assert.equal(r1.status, 200);
    assert.notEqual(r1.body.tokens.refreshToken, s.refresh);
    // old access token's session is rotated away
    assert.equal((await api.get('/v1/me', { token: r1.body.tokens.accessToken })).status, 200);

    // Simulate theft: the old token is presented after the race window.
    await h.db.pool.query(`UPDATE sessions SET revoked_at = now() - interval '1 minute' WHERE revoke_reason = 'rotated' AND user_id = $1`, [s.userId]);
    const reuse = await api.post('/v1/auth/refresh', { refreshToken: s.refresh });
    assert.equal(reuse.status, 401);
    // The legitimate newer token is now dead too.
    assert.equal((await api.post('/v1/auth/refresh', { refreshToken: r1.body.tokens.refreshToken })).status, 401);
    assert.equal((await api.get('/v1/me', { token: r1.body.tokens.accessToken })).status, 401);
  });

  test('logout revokes the session immediately', async () => {
    const s = await otpLogin(h);
    assert.equal((await api.post('/v1/auth/logout', { refreshToken: s.refresh })).status, 204);
    assert.equal((await api.get('/v1/me', { token: s.token })).status, 401);
  });

  test('tampered and missing tokens are rejected', async () => {
    const s = await otpLogin(h);
    const parts = s.token.split('.');
    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString());
    payload.sub = '00000000-0000-4000-8000-000000000000';
    const forged = [parts[0], Buffer.from(JSON.stringify(payload)).toString('base64url'), parts[2]].join('.');
    assert.equal((await api.get('/v1/me', { token: forged })).status, 401);
    assert.equal((await api.get('/v1/me')).status, 401);
  });

  test('customers cannot reach staff endpoints', async () => {
    const s = await otpLogin(h);
    const r = await api.get('/v1/staff/bookings', { token: s.token });
    assert.equal(r.status, 403);
  });

  test('account deletion erases personal data and ends sessions', async () => {
    const s = await otpLogin(h);
    assert.equal((await api.patch('/v1/me', { name: 'Delete Me', address: '42 Station Road, Durg' }, { token: s.token })).status, 200);
    assert.equal((await api.del('/v1/me', undefined, { token: s.token })).status, 204);
    const row = await h.db.one<{ name: string | null; phone: string | null; status: string }>(h.db.pool, 'SELECT name, phone, status FROM users WHERE id = $1', [s.userId]);
    assert.deepEqual(row, { name: null, phone: null, status: 'DELETED' });
    assert.equal((await api.get('/v1/me', { token: s.token })).status, 401);
  });
});
