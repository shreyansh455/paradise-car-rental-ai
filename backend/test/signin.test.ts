import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { ANDROID_CLIENT_ID, WEB_CLIENT_ID, googleIdToken, startFakeGoogle } from './fake-google.ts';
import type { Harness } from './helpers.ts';

const WEBSITE = 'http://localhost:3000';
let h: Harness;
let google: { jwksUrl: string; server: Server };
let helpers: typeof import('./helpers.ts');
let api: ReturnType<typeof import('./helpers.ts').client>;

before(async () => {
  google = await startFakeGoogle();
  // Configure Google and the website origin before the app's config module loads.
  Object.assign(process.env, { GOOGLE_WEB_CLIENT_ID: WEB_CLIENT_ID, GOOGLE_ANDROID_CLIENT_ID: ANDROID_CLIENT_ID, GOOGLE_JWKS_URL: google.jwksUrl, CORS_ORIGINS: WEBSITE });
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  api = helpers.client(h.base);
});
after(async () => {
  await h.close();
  google.server.close();
});

let subCounter = 0;
const nextSub = () => `1100000000000000${String(++subCounter).padStart(5, '0')}`;
const googleSignIn = (idToken: string) => api.post('/v1/auth/google', { idToken, device: { platform: 'web' } });

describe('Sign-in options', () => {
  test('the public config tells apps which sign-in methods to show', async () => {
    const res = await api.get('/v1/config');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.signIn, {
      phoneOtp: true,
      emailOtp: true,
      password: true,
      google: { webClientId: WEB_CLIENT_ID, androidClientId: ANDROID_CLIENT_ID, iosClientId: null },
    });
  });
});

describe('Development temporary sign-in', () => {
  test('with printed (console) delivery, the code comes back in the response and signs in', async () => {
    const phone = '9811100001';
    const ch = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: phone, purpose: 'LOGIN' });
    assert.equal(ch.status, 201);
    assert.match(ch.body.devCode, /^\d{6}$/);
    assert.equal(ch.body.devCode, h.messaging.lastCodeFor(`+91${phone}`));
    const v = await api.post('/v1/auth/otp/verify', { challengeId: ch.body.challengeId, code: ch.body.devCode, device: { platform: 'android' } });
    assert.equal(v.status, 200);
    assert.equal(v.body.user.phone, `+91${phone}`);
  });

  test('no code is returned when nothing was sent (password reset for an unknown email)', async () => {
    const ch = await api.post('/v1/auth/otp/request', { channel: 'EMAIL', destination: 'nobody.here@example.com', purpose: 'RESET_PASSWORD' });
    assert.equal(ch.status, 201);
    assert.equal(ch.body.devCode, undefined);
  });

  test('the public config lists only the test customer (staff never sign in with codes)', async () => {
    const cfg = await api.get('/v1/config');
    assert.deepEqual(cfg.body.devSignIn, { customerPhone: '9000000001' });
  });
});

describe('Customer and staff sign-in are separate', () => {
  let adminPhone: string;
  const adminEmail = 'ops.manager@example.com';
  const adminPassword = 'Staff-Pass-2026!';
  before(async () => {
    const { hashPassword } = await import('../src/lib/security.ts');
    adminPhone = helpers.nextPhone();
    await h.db.pool.query(
      `INSERT INTO users (name, email, phone, password_hash, role, permissions, phone_verified_at) VALUES ('Ops Manager', $1, $2, $3, 'ADMIN', '{}', now())`,
      [adminEmail, `+91${adminPhone}`, await hashPassword(adminPassword)],
    );
  });
  // Both steps (D-036): the password, then the authenticator code.
  const staffLogin = async (identifier: string, password: string) => {
    const first = await api.post('/v1/auth/staff/login', { identifier, password, device: { platform: 'android' } });
    if (first.status !== 200) return first;
    return helpers.finishStaffSignIn(h, first.body.twoFactor.challenge);
  };

  test('staff sign in with their staff ID (email or phone) and password, and the sign-in is audited', async () => {
    const byEmail = await staffLogin(adminEmail, adminPassword);
    assert.equal(byEmail.status, 200);
    assert.equal(byEmail.body.user.role, 'ADMIN');
    const byPhone = await staffLogin(adminPhone, adminPassword);
    assert.equal(byPhone.status, 200);
    const audited = await h.db.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'auth.staff_login' AND entity_id = $1`, [byEmail.body.user.id]);
    assert.ok(audited.rows[0].n >= 2);
  });

  test('the second step is a one-time code sent to the staff phone, like customer sign-in (D-038)', async () => {
    await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'staff-%'`);
    const first = await api.post('/v1/auth/staff/login', { identifier: adminEmail, password: adminPassword, device: { platform: 'android' } });
    assert.equal(first.status, 200);
    assert.equal(first.body.tokens, undefined, 'the password alone never gives a session');
    const tf = first.body.twoFactor;
    assert.equal(tf.mode, 'otp');
    assert.equal(tf.enroll, undefined);
    assert.ok(tf.sentTo && !tf.sentTo.includes(adminPhone), `masked: ${tf.sentTo}`);
    const sent = h.messaging.lastCodeFor(`+91${adminPhone}`)!;
    assert.match(sent, /^\d{6}$/);
    assert.equal(tf.devCode, sent, 'shown on screen only while SMS is in test mode');
    const stored = (await h.db.pool.query(`SELECT code_hash FROM staff_login_challenges WHERE mode = 'OTP' ORDER BY created_at DESC LIMIT 1`)).rows[0].code_hash;
    assert.ok(!stored.includes(sent), 'only a hash is stored');
    const wrong = await api.post('/v1/auth/staff/2fa/verify', { challenge: tf.challenge, code: sent === '000000' ? '111111' : '000000' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error.code, 'TWO_FACTOR_INCORRECT');
    const ok = await api.post('/v1/auth/staff/2fa/verify', { challenge: tf.challenge, code: sent });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(ok.body.tokens.accessToken);
    assert.equal(ok.body.backupCodes, undefined);
    const again = await api.post('/v1/auth/staff/2fa/verify', { challenge: tf.challenge, code: sent });
    assert.equal(again.body.error.code, 'TWO_FACTOR_EXPIRED', 'a code works once');
    // An old code stops working once a new one is sent; five wrong codes end the step.
    const second = await api.post('/v1/auth/staff/login', { identifier: adminEmail, password: adminPassword, device: { platform: 'android' } });
    const third = await api.post('/v1/auth/staff/login', { identifier: adminEmail, password: adminPassword, device: { platform: 'android' } });
    assert.equal((await api.post('/v1/auth/staff/2fa/verify', { challenge: second.body.twoFactor.challenge, code: second.body.twoFactor.devCode })).body.error.code, 'TWO_FACTOR_EXPIRED');
    for (let i = 0; i < 4; i++) assert.equal((await api.post('/v1/auth/staff/2fa/verify', { challenge: third.body.twoFactor.challenge, code: '000001' })).body.error.code, 'TWO_FACTOR_INCORRECT');
    assert.equal((await api.post('/v1/auth/staff/2fa/verify', { challenge: third.body.twoFactor.challenge, code: '000002' })).body.error.code, 'TWO_FACTOR_EXPIRED');
    assert.equal((await api.post('/v1/auth/staff/2fa/verify', { challenge: third.body.twoFactor.challenge, code: third.body.twoFactor.devCode })).body.error.code, 'TWO_FACTOR_EXPIRED');
  });

  test('staff OTP resend enforces cooldown, rotates the challenge, invalidates the old code and is audited', async () => {
    await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'staff-%'`);
    const first = await api.post('/v1/auth/staff/login', { identifier: adminEmail, password: adminPassword, device: { platform: 'web' } });
    assert.equal(first.status, 200);
    const ch1 = first.body.twoFactor;
    // Immediate resend hits the 30-second cooldown.
    const tooSoon = await api.post('/v1/auth/staff/2fa/resend', { challenge: ch1.challenge });
    assert.equal(tooSoon.status, 429);
    // Backdate creation past cooldown, then resend.
    await h.db.pool.query(`UPDATE staff_login_challenges SET created_at = now() - interval '35 seconds' WHERE mode = 'OTP' AND used_at IS NULL`);
    const resent = await api.post('/v1/auth/staff/2fa/resend', { challenge: ch1.challenge });
    assert.equal(resent.status, 200, JSON.stringify(resent.body));
    const ch2 = resent.body.twoFactor;
    assert.equal(ch2.mode, 'otp');
    assert.notEqual(ch2.challenge, ch1.challenge);
    assert.match(ch2.devCode, /^\d{6}$/);
    // Old challenge/code is invalidated.
    const oldCheck = await api.post('/v1/auth/staff/2fa/verify', { challenge: ch1.challenge, code: ch1.devCode });
    assert.equal(oldCheck.status, 401);
    assert.equal(oldCheck.body.error.code, 'TWO_FACTOR_EXPIRED');
    // New code succeeds and creates a real session.
    const newCheck = await api.post('/v1/auth/staff/2fa/verify', { challenge: ch2.challenge, code: ch2.devCode });
    assert.equal(newCheck.status, 200, JSON.stringify(newCheck.body));
    assert.ok(newCheck.body.tokens.accessToken);
    // Used challenge cannot resend.
    const afterUse = await api.post('/v1/auth/staff/2fa/resend', { challenge: ch2.challenge });
    assert.equal(afterUse.status, 401);
    assert.equal(afterUse.body.error.code, 'TWO_FACTOR_EXPIRED');
    const audited = await h.db.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'auth.staff_otp_resent'`);
    assert.ok(audited.rows[0].n >= 1);
  });

  test('at most 6 sign-in codes an hour per account (no SMS flooding)', async () => {
    await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'staff-%'`);
    let last;
    for (let i = 0; i < 7; i++) {
      await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'staff-login:%'`);
      last = await api.post('/v1/auth/staff/login', { identifier: adminEmail, password: adminPassword, device: { platform: 'android' } });
    }
    assert.equal(last!.status, 429);
    assert.match(last!.body.error.message, /Too many sign-in codes/);
    await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'staff-%'`);
  });

  test('a wrong password, an unknown ID and a customer account all get the same answer on staff sign-in', async () => {
    const customer = await helpers.otpLogin(h);
    const { hashPassword } = await import('../src/lib/security.ts');
    await h.db.pool.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [customer.userId, await hashPassword('Customer-Pass-1')]);
    for (const [id, pw] of [[adminEmail, 'wrong-password'], ['nobody@example.com', 'whatever-123'], [customer.phone, 'Customer-Pass-1']]) {
      const r = await staffLogin(id!, pw!);
      assert.equal(r.status, 401);
      assert.equal(r.body.error.message, 'Incorrect staff ID or password.');
    }
  });

  test('staff accounts cannot use the customer sign-in (password or phone code)', async () => {
    // The customer password sign-in answers a staff account exactly like a wrong password (BUG-060: no password oracle).
    const pw = await api.post('/v1/auth/login', { identifier: adminEmail, password: adminPassword, device: { platform: 'android' } });
    assert.equal(pw.status, 401);
    assert.equal(pw.body.error.code, 'INVALID_CREDENTIALS');
    await h.db.pool.query(`UPDATE otp_challenges SET created_at = created_at - interval '2 minutes' WHERE destination = $1`, [`+91${adminPhone}`]);
    const ch = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: adminPhone, purpose: 'LOGIN' });
    const otp = await api.post('/v1/auth/otp/verify', { challengeId: ch.body.challengeId, code: ch.body.devCode, device: { platform: 'android' } });
    assert.equal(otp.status, 403);
    assert.equal(otp.body.error.code, 'USE_STAFF_SIGN_IN');
  });
});

describe('Sign in with Google', () => {
  test('first sign-in creates a verified account; the next one signs into the same account', async () => {
    const sub = nextSub();
    const first = await googleSignIn(await googleIdToken({ sub, email: 'Neha.Sahu@Example.com', name: 'Neha Sahu' }));
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.isNewUser, true);
    assert.equal(first.body.user.email, 'neha.sahu@example.com');
    assert.equal(first.body.user.name, 'Neha Sahu');
    assert.equal(first.body.user.emailVerified, true);
    assert.equal(first.body.user.googleLinked, true);
    assert.equal(first.body.user.hasPassword, false);
    assert.ok(first.body.tokens.accessToken && first.body.tokens.refreshToken);

    const again = await googleSignIn(await googleIdToken({ sub, email: 'neha.sahu@example.com' }));
    assert.equal(again.status, 200);
    assert.equal(again.body.isNewUser, false);
    assert.equal(again.body.user.id, first.body.user.id);

    const me = await api.get('/v1/me', { token: again.body.tokens.accessToken });
    assert.equal(me.body.id, first.body.user.id);
  });

  test('tokens issued to the Android app are accepted too', async () => {
    const res = await googleSignIn(await googleIdToken({ sub: nextSub(), email: 'android.user@example.com', audience: ANDROID_CLIENT_ID }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test('forged, expired, wrong-audience and wrong-issuer tokens are refused', async () => {
    const cases = [
      { forged: true },
      { expiresAt: Math.floor(Date.now() / 1000) - 600 },
      { audience: 'someone-elses-app.apps.googleusercontent.com' },
      { issuer: 'https://evil.example.com' },
    ];
    for (const c of cases) {
      const res = await googleSignIn(await googleIdToken({ sub: nextSub(), email: `x${subCounter}@example.com`, ...c }));
      assert.equal(res.status, 401, `${JSON.stringify(c)} → ${JSON.stringify(res.body)}`);
      assert.equal(res.body.error.code, 'GOOGLE_TOKEN_INVALID');
    }
    const garbage = await googleSignIn('not-a-real-token-but-long-enough-to-pass-validation-checks');
    assert.equal(garbage.status, 401);
  });

  test('a Google email that Google has not verified is refused', async () => {
    const res = await googleSignIn(await googleIdToken({ sub: nextSub(), email: 'unverified@example.com', emailVerified: false }));
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'GOOGLE_EMAIL_UNVERIFIED');
  });

  test('links to an existing account when we already know its email belongs to the same person', async () => {
    const phone = `+91${helpers.nextPhone()}`;
    const u = await h.db.one<{ id: string }>(h.db.pool, `INSERT INTO users (name, email, phone, email_verified_at, phone_verified_at) VALUES ('Ravi', 'ravi@example.com', $1, now(), now()) RETURNING id`, [phone]);
    const res = await googleSignIn(await googleIdToken({ sub: nextSub(), email: 'ravi@example.com' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.user.id, u!.id);
    assert.equal(res.body.isNewUser, false);
    assert.equal(res.body.user.googleLinked, true);
    const audit = await h.db.pool.query(`SELECT 1 FROM audit_log WHERE action = 'user.google_linked' AND entity_id = $1`, [u!.id]);
    assert.equal(audit.rowCount, 1);
  });

  test('does not hand over an account whose email was never verified (pre-registration takeover)', async () => {
    // Someone registered with this email but never proved they own it.
    const phone = helpers.nextPhone();
    const u = await h.db.one<{ id: string }>(h.db.pool, `INSERT INTO users (name, email, phone, phone_verified_at) VALUES ('Owner', 'meera@example.com', $1, now()) RETURNING id`, [`+91${phone}`]);
    const sub = nextSub();
    const refused = await googleSignIn(await googleIdToken({ sub, email: 'meera@example.com' }));
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'ACCOUNT_LINK_REQUIRED');
    const row = await h.db.one<{ google_sub: string | null }>(h.db.pool, 'SELECT google_sub FROM users WHERE id = $1', [u!.id]);
    assert.equal(row!.google_sub, null);

    // The account owner signs in with their phone and connects Google from their profile.
    const owner = await helpers.otpLogin(h, phone);
    const linked = await api.post('/v1/me/google', { idToken: await googleIdToken({ sub, email: 'meera@example.com' }) }, { token: owner.token });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    assert.equal(linked.body.googleLinked, true);
    assert.equal(linked.body.emailVerified, true, 'Google proved the email, so it is now verified');

    const viaGoogle = await googleSignIn(await googleIdToken({ sub, email: 'meera@example.com' }));
    assert.equal(viaGoogle.status, 200);
    assert.equal(viaGoogle.body.user.id, u!.id);
  });

  test('one Google account cannot be connected to two Paradise accounts', async () => {
    const sub = nextSub();
    const a = await googleSignIn(await googleIdToken({ sub, email: 'first.owner@example.com' }));
    assert.equal(a.status, 200);
    const b = await helpers.otpLogin(h);
    const res = await api.post('/v1/me/google', { idToken: await googleIdToken({ sub, email: 'first.owner@example.com' }) }, { token: b.token });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'GOOGLE_IN_USE');
  });

  test('a phone account can connect Google, which also fills in its email, and disconnect it again', async () => {
    const c = await helpers.otpLogin(h);
    const sub = nextSub();
    const linked = await api.post('/v1/me/google', { idToken: await googleIdToken({ sub, email: 'kabir@example.com' }) }, { token: c.token });
    assert.equal(linked.status, 200);
    assert.equal(linked.body.email, 'kabir@example.com');
    assert.equal(linked.body.emailVerified, true);

    const unlinked = await api.del('/v1/me/google', undefined, { token: c.token });
    assert.equal(unlinked.status, 200);
    assert.equal(unlinked.body.googleLinked, false);
  });

  test('deleting the account releases the Google link', async () => {
    const sub = nextSub();
    const first = await googleSignIn(await googleIdToken({ sub, email: 'leaving@example.com' }));
    const del = await api.del('/v1/me', undefined, { token: first.body.tokens.accessToken });
    assert.ok([200, 204].includes(del.status), JSON.stringify(del.body));
    const fresh = await googleSignIn(await googleIdToken({ sub, email: 'leaving@example.com' }));
    assert.equal(fresh.status, 200);
    assert.equal(fresh.body.isNewUser, true);
    assert.notEqual(fresh.body.user.id, first.body.user.id);
  });
});

describe('Website sessions use an HttpOnly cookie', () => {
  const web = (path: string, init: { body?: unknown; cookie?: string; header?: boolean } = {}) =>
    fetch(`${h.base}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: WEBSITE,
        ...(init.header === false ? {} : { 'x-paradise-client': 'web' }),
        ...(init.cookie ? { cookie: init.cookie } : {}),
      },
      body: JSON.stringify(init.body ?? {}),
    });
  const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0]!;

  test('sign-in sets a locked-down cookie and never puts the refresh token in the page', async () => {
    const res = await web('/v1/auth/google', { body: { idToken: await googleIdToken({ sub: nextSub(), email: 'web.user@example.com' }), device: { platform: 'web' } } });
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.equal(body.tokens.refreshToken, undefined);
    assert.ok(body.tokens.accessToken);
    const setCookie = res.headers.get('set-cookie') ?? '';
    assert.match(setCookie, /^paradise_rt=[\w-]{40,};/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    assert.match(setCookie, /Path=\/v1\/auth/);
    assert.equal(res.headers.get('access-control-allow-origin'), WEBSITE);
    assert.equal(res.headers.get('access-control-allow-credentials'), 'true');
  });

  test('refresh rotates the cookie; the cookie alone (without the website header) is ignored; logout clears it', async () => {
    const signIn = await web('/v1/auth/google', { body: { idToken: await googleIdToken({ sub: nextSub(), email: 'web.rotate@example.com' }) } });
    const cookie1 = cookieOf(signIn);

    const noHeader = await web('/v1/auth/refresh', { cookie: cookie1, header: false });
    assert.equal(noHeader.status, 401, 'a cross-site request cannot use the cookie');

    const refreshed = await web('/v1/auth/refresh', { cookie: cookie1 });
    assert.equal(refreshed.status, 200);
    const cookie2 = cookieOf(refreshed);
    assert.notEqual(cookie2, cookie1);
    assert.equal(((await refreshed.json()) as any).tokens.refreshToken, undefined);

    const out = await web('/v1/auth/logout', { cookie: cookie2 });
    assert.equal(out.status, 204);
    assert.match(out.headers.get('set-cookie') ?? '', /Max-Age=0/);
    const after = await web('/v1/auth/refresh', { cookie: cookie2 });
    assert.equal(after.status, 401);
  });

  test('the CORS preflight allows the website header and credentials, and refuses unknown sites', async () => {
    const ok = await fetch(`${h.base}/v1/auth/refresh`, { method: 'OPTIONS', headers: { origin: WEBSITE, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-paradise-client' } });
    assert.equal(ok.status, 204);
    assert.match(ok.headers.get('access-control-allow-headers') ?? '', /X-Paradise-Client/);
    assert.equal(ok.headers.get('access-control-allow-credentials'), 'true');
    const bad = await fetch(`${h.base}/v1/auth/refresh`, { method: 'OPTIONS', headers: { origin: 'https://evil.example.com', 'access-control-request-method': 'POST' } });
    assert.equal(bad.status, 403);
  });

  test('apps keep receiving the refresh token in the response body', async () => {
    const c = await helpers.otpLogin(h);
    assert.ok(c.refresh.length > 40);
  });
});
