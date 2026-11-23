/**
 * Secure admin sign-in (D-023): setup command, temporary password + forced change, lockout, staff session
 * lifetime, customer exclusion from every admin API, and password hash upgrades.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import * as helpers from './helpers.ts';

const run = promisify(execFile);
// This file covers the authenticator-app second step (D-036); signin.test.ts covers the OTP one (D-038, the default).
process.env.STAFF_SECOND_STEP = 'authenticator';
let h: helpers.Harness;
let api: ReturnType<typeof helpers.client>;
let dir: string;

before(async () => {
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  dir = await mkdtemp(path.join(tmpdir(), 'paradise-admin-test-'));
});
after(async () => {
  await h.close();
});

/** Runs the real setup command against the test database. */
async function adminCli(...args: string[]) {
  try {
    const r = await run(process.execPath, ['src/cli/admin.ts', ...args], { env: process.env, cwd: path.resolve(import.meta.dirname, '..') });
    return { code: 0, out: r.stdout + r.stderr };
  } catch (err) {
    const e = err as { code: number; stdout: string; stderr: string };
    return { code: e.code, out: e.stdout + e.stderr };
  }
}

/** Every simulated request shares 127.0.0.1, so the per-network counter is cleared; the per-ID limit and the account lock are what is tested. */
async function staffPassword(identifier: string, password: string) {
  await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'staff-login:ip:%'`);
  return api.post('/v1/auth/staff/login', { identifier, password, device: { platform: 'web' } });
}
/** Both steps (D-036): the password, then the code from the authenticator app. A failed password step is returned as is. */
async function staffLogin(identifier: string, password: string) {
  const first = await staffPassword(identifier, password);
  if (first.status !== 200) return first;
  return helpers.finishStaffSignIn(h, first.body.twoFactor.challenge);
}
const readCredentials = async (file: string) => {
  const text = await readFile(file, 'utf8');
  return { id: /Admin login ID:\s+(\S+)/.exec(text)![1]!, password: /Temporary password:\s+(\S+)/.exec(text)![1]! };
};

describe('Super Admin setup command', () => {
  const email = 'owner@paradise.test';
  let tempPassword = '';
  const newPassword = 'Owner-Secure-Pass-2026';

  test('create writes the one-time credentials to a new private file and prints no password', async () => {
    const file = path.join(dir, 'first.txt');
    const r = await adminCli('create', '--email', email, '--name', 'Owner', '--out', file);
    assert.equal(r.code, 0, r.out);
    const creds = await readCredentials(file);
    tempPassword = creds.password;
    assert.equal(creds.id, email);
    assert.match(tempPassword, /^[A-Za-z0-9]{5}(-[A-Za-z0-9]{5}){3}$/);
    assert.ok(!r.out.includes(tempPassword), 'the password never goes to the console when --out is used');
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    const row = (await h.db.pool.query(`SELECT role, must_change_password, password_hash, permissions FROM users WHERE email = $1`, [email])).rows[0];
    assert.equal(row.role, 'ADMIN');
    assert.equal(row.must_change_password, true);
    assert.match(row.password_hash, /^\$argon2id\$/);
    assert.ok(!row.password_hash.includes(tempPassword));
  });

  test('the command refuses to overwrite a file, to create a duplicate, or to print into a pipe', async () => {
    const dup = await adminCli('create', '--email', email, '--out', path.join(dir, 'dup.txt'));
    assert.equal(dup.code, 1);
    assert.match(dup.out, /already exists/);
    const piped = await adminCli('reset-password', '--id', email);
    assert.equal(piped.code, 1);
    assert.match(piped.out, /Refusing to print a password/);
    const cust = await helpers.otpLogin(h);
    const notStaff = await adminCli('reset-password', '--id', cust.phone, '--out', path.join(dir, 'x.txt'));
    assert.equal(notStaff.code, 1, 'customers can never be turned into admins by the reset command');
  });

  test('with the temporary password every admin API stays locked until a new password is set', async () => {
    const login = await staffLogin(email, tempPassword);
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(login.body.user.mustChangePassword, true);
    const token = login.body.tokens.accessToken;
    for (const p of ['/v1/staff/fleet', '/v1/staff/analytics?from=2026-01-01&to=2026-01-31', '/v1/staff/bookings']) {
      const r = await api.get(p, { token });
      assert.equal(r.status, 403, p);
      assert.equal(r.body.error.code, 'PASSWORD_CHANGE_REQUIRED');
    }
    const weak = await api.post('/v1/auth/password/change', { currentPassword: tempPassword, newPassword: 'short1A' }, { token });
    assert.equal(weak.status, 400);
    const noUpper = await api.post('/v1/auth/password/change', { currentPassword: tempPassword, newPassword: 'alllowercase123' }, { token });
    assert.equal(noUpper.status, 400);
    const same = await api.post('/v1/auth/password/change', { currentPassword: tempPassword, newPassword: tempPassword }, { token });
    assert.equal(same.status, 400);
    const ok = await api.post('/v1/auth/password/change', { currentPassword: tempPassword, newPassword }, { token });
    assert.equal(ok.status, 204);
    assert.equal((await api.get('/v1/staff/fleet', { token })).status, 200);
    assert.equal((await staffLogin(email, tempPassword)).status, 401, 'the temporary password no longer works');
    const again = await staffLogin(email, newPassword);
    assert.equal(again.status, 200);
    assert.equal(again.body.user.mustChangePassword, false);
  });

  test('reset-password issues a new temporary password, signs out every session and forces a change again', async () => {
    const before = await staffLogin(email, newPassword);
    const file = path.join(dir, 'reset.txt');
    const r = await adminCli('reset-password', '--id', email, '--out', file);
    assert.equal(r.code, 0, r.out);
    assert.equal((await api.get('/v1/staff/fleet', { token: before.body.tokens.accessToken })).status, 401, 'old sessions are revoked');
    assert.equal((await staffLogin(email, newPassword)).status, 401);
    const creds = await readCredentials(file);
    const login = await staffLogin(email, creds.password);
    assert.equal(login.status, 200);
    assert.equal(login.body.user.mustChangePassword, true);
    await api.post('/v1/auth/password/change', { currentPassword: creds.password, newPassword }, { token: login.body.tokens.accessToken });
    const audits = await h.db.pool.query(`SELECT action FROM audit_log WHERE action LIKE 'admin.%' ORDER BY id`);
    assert.deepEqual(audits.rows.map((a: { action: string }) => a.action), ['admin.created_by_setup', 'admin.password_reset_by_setup']);
  });

  test('wrong passwords lock the account (even the right password is refused), and unlock clears it', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await staffLogin(email, `Wrong-Password-${i}`)).status, 401);
    // The per-ID rate limit would also stop a sixth try; clear it to prove the account lock holds on its own.
    await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'staff-login:id:%'`);
    const locked = await staffLogin(email, newPassword);
    assert.equal(locked.status, 429);
    assert.equal(locked.body.error.message, 'Too many sign-in attempts for this staff ID. Try again later.');
    // The owner has two-step sign-in by now, so the lock is for this account on this network only (BUG-060).
    const row = (await h.db.pool.query(`SELECT f.failures, f.locked_until > now() AS locked FROM staff_login_failures f JOIN users u ON u.id = f.user_id WHERE u.email = $1`, [email])).rows[0];
    assert.equal(row.failures, 5);
    assert.equal(row.locked, true);
    assert.equal((await h.db.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'auth.staff_locked'`)).rows[0].n, 1);

    // An unknown ID that is rate limited gets exactly the same answer, so a lock does not reveal that an ID exists.
    for (let i = 0; i < 6; i++) await staffLogin('nobody@paradise.test', 'whatever-123');
    const unknown = await staffLogin('nobody@paradise.test', 'whatever-123');
    assert.equal(unknown.status, 429);
    assert.equal(unknown.body.error.message, locked.body.error.message);

    const r = await adminCli('unlock', '--id', email);
    assert.equal(r.code, 0, r.out);
    const back = await staffLogin(email, newPassword);
    assert.equal(back.status, 200);
    assert.equal((await h.db.pool.query(`SELECT count(*)::int AS n FROM staff_login_failures f JOIN users u ON u.id = f.user_id WHERE u.email = $1`, [email])).rows[0].n, 0);
  });

  test('staff sessions are short: they end 12 h after the password sign-in, even while in use (D-035)', async () => {
    const login = await staffLogin(email, newPassword);
    const hours = (Date.parse(login.body.tokens.refreshExpiresAt) - Date.now()) / 3_600_000;
    assert.ok(hours > 11.9 && hours <= 12, `staff refresh lifetime ${hours} h`);
    // In use 11 h after sign-in: the refresh still works, but cannot reach past the 12 h mark.
    const inUse = await staffLogin(email, newPassword);
    await h.db.pool.query(`UPDATE sessions SET created_at = now() - interval '11 hours' WHERE refresh_token_hash = encode(sha256($1::bytea), 'hex')`, [inUse.body.tokens.refreshToken]);
    const stillOk = await api.post('/v1/auth/refresh', { refreshToken: inUse.body.tokens.refreshToken });
    assert.equal(stillOk.status, 200);
    const left = (Date.parse(stillOk.body.tokens.refreshExpiresAt) - Date.now()) / 3_600_000;
    assert.ok(left > 0.9 && left <= 1, `capped at 12 h after sign-in, ${left} h left`);
    // Pretend this sign-in happened 13 hours ago: the next refresh is refused.
    const fresh = await staffLogin(email, newPassword);
    await h.db.pool.query(`UPDATE sessions SET created_at = now() - interval '13 hours' WHERE user_id = (SELECT id FROM users WHERE email = $1)`, [email]);
    const refreshed = await api.post('/v1/auth/refresh', { refreshToken: fresh.body.tokens.refreshToken });
    assert.equal(refreshed.status, 401);
    const customer = await helpers.otpLogin(h);
    const row = (await h.db.pool.query(`SELECT expires_at FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [customer.userId])).rows[0];
    assert.ok((row.expires_at.getTime() - Date.now()) / 86_400_000 > 25, 'customer sessions keep their 30-day lifetime');
  });

  test('the web admin keeps its session in its own HttpOnly cookie, separate from the customer website', async () => {
    await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'staff-login:ip:%'`);
    const first = await fetch(`${h.base}/v1/auth/staff/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-paradise-client': 'web-admin' },
      body: JSON.stringify({ identifier: email, password: newPassword, device: { platform: 'web' } }),
    });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('set-cookie'), null, 'the password alone never sets a session cookie');
    const step = (await first.json()) as { twoFactor: { challenge: string } };
    const res = await helpers.finishStaffSignIn(h, step.twoFactor.challenge, { 'x-paradise-client': 'web-admin' });
    assert.equal(res.status, 200);
    const body = res.body as { tokens: { refreshToken?: string } };
    assert.equal(body.tokens.refreshToken, undefined, 'the refresh token never reaches page scripts');
    const cookie = res.headers.get('set-cookie')!;
    assert.match(cookie, /^paradise_admin_rt=[^;]+; Path=\/v1\/auth; HttpOnly; SameSite=Strict/);
    assert.doesNotMatch(cookie, /Max-Age|Expires/i, 'the admin cookie ends when the browser closes (D-035)');
    const pair = cookie.split(';')[0]!;
    const asAdmin = await fetch(`${h.base}/v1/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-paradise-client': 'web-admin', cookie: pair }, body: '{}' });
    assert.equal(asAdmin.status, 200);
    const asSite = await fetch(`${h.base}/v1/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-paradise-client': 'web', cookie: pair }, body: '{}' });
    assert.equal(asSite.status, 401, 'the customer website does not pick up the admin cookie');
    // Signing out clears the cookie and ends the session: the same cookie no longer opens the panel.
    const next = (asAdmin.headers.get('set-cookie') ?? '').split(';')[0]!;
    const out = await fetch(`${h.base}/v1/auth/logout`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-paradise-client': 'web-admin', cookie: next }, body: '{}' });
    assert.equal(out.status, 204);
    assert.match(out.headers.get('set-cookie') ?? '', /^paradise_admin_rt=; .*Max-Age=0/);
    const after = await fetch(`${h.base}/v1/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-paradise-client': 'web-admin', cookie: next }, body: '{}' });
    assert.equal(after.status, 401);
  });

  test('list shows staff accounts without any secret', async () => {
    const r = await adminCli('list');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /owner@paradise\.test/);
    assert.match(r.out, /Super Admin/);
    assert.ok(!/argon2|scrypt/.test(r.out));
  });
});

describe('Two-step sign-in for owner and staff (D-036) and lockout per network (BUG-060)', () => {
  const email = 'twostep.admin@paradise.test';
  const password = 'Two-Step-Admin-2026';
  let secret: Buffer;
  const totp = async () => (await import('../src/lib/totp.ts'));
  const verify = (challenge: string, code: string) => api.post('/v1/auth/staff/2fa/verify', { challenge, code });
  const resetGuards = async () => {
    await h.db.pool.query(`UPDATE users SET totp_last_step = NULL WHERE email = $1`, [email]);
    await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'staff-2fa:%'`);
  };

  before(async () => {
    const { hashPassword } = await import('../src/lib/security.ts');
    await h.db.pool.query(`INSERT INTO users (name, email, password_hash, role, permissions) VALUES ('Two Step', $1, $2, 'ADMIN', '{}')`, [email, await hashPassword(password)]);
  });

  test('a correct password alone never gives a session: the first sign-in sets up the authenticator', async () => {
    const r = await staffPassword(email, password);
    assert.equal(r.status, 200);
    assert.equal(r.body.tokens, undefined);
    assert.equal(r.body.user, undefined);
    assert.equal(r.body.twoFactor.mode, 'enroll');
    assert.match(r.body.twoFactor.enroll.otpauthUrl, /^otpauth:\/\/totp\/Paradise%20Car%20Rental%3Atwostep\.admin%40paradise\.test\?secret=[A-Z2-7]+&issuer=Paradise\+Car\+Rental/);
    const { base32Decode, totpCode, currentStep } = await totp();
    secret = base32Decode(r.body.twoFactor.enroll.secretKey);
    assert.equal(secret.length, 20);
    const wrong = await verify(r.body.twoFactor.challenge, '000000');
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error.code, 'TWO_FACTOR_INCORRECT');
    const ok = await verify(r.body.twoFactor.challenge, totpCode(secret, currentStep()));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(ok.body.tokens.accessToken);
    assert.equal(ok.body.user.twoFactorEnabled, true);
    assert.equal(ok.body.backupCodes.length, 10);
    assert.match(ok.body.backupCodes[0], /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const stored = (await h.db.pool.query(`SELECT totp_secret_enc FROM users WHERE email = $1`, [email])).rows[0].totp_secret_enc as Buffer;
    assert.ok(!stored.includes(secret), 'the secret is stored encrypted');
    const codes = (await h.db.pool.query(`SELECT code_hash FROM staff_backup_codes b JOIN users u ON u.id = b.user_id WHERE u.email = $1`, [email])).rows;
    assert.equal(codes.length, 10);
    assert.ok(codes.every((c: { code_hash: string }) => !ok.body.backupCodes.some((b: string) => c.code_hash.includes(b.replace('-', '')))), 'backup codes are stored only as hashes');
    (globalThis as { backup?: string[] }).backup = ok.body.backupCodes;
    // Used challenge is dead.
    assert.equal((await verify(r.body.twoFactor.challenge, totpCode(secret, currentStep()))).body.error.code, 'TWO_FACTOR_EXPIRED');
  });

  test('later sign-ins ask for the code; each code works once; five wrong codes end the challenge', async () => {
    const { totpCode, currentStep } = await totp();
    await resetGuards();
    const r = await staffPassword(email, password);
    assert.equal(r.body.twoFactor.mode, 'verify');
    assert.equal(r.body.twoFactor.enroll, undefined, 'the secret is never shown again');
    const code = totpCode(secret, currentStep());
    assert.equal((await verify(r.body.twoFactor.challenge, code)).status, 200);
    // The same code again (someone looking over a shoulder) is refused.
    const again = await staffPassword(email, password);
    const replay = await verify(again.body.twoFactor.challenge, code);
    assert.equal(replay.status, 401);
    assert.equal(replay.body.error.code, 'TWO_FACTOR_INCORRECT');
    for (let i = 0; i < 3; i++) assert.equal((await verify(again.body.twoFactor.challenge, '123456')).body.error.code, 'TWO_FACTOR_INCORRECT');
    const fifth = await verify(again.body.twoFactor.challenge, '654321');
    assert.equal(fifth.body.error.code, 'TWO_FACTOR_EXPIRED', 'after 5 wrong codes the password must be entered again');
    assert.equal((await verify(again.body.twoFactor.challenge, totpCode(secret, currentStep() + 1))).body.error.code, 'TWO_FACTOR_EXPIRED');
  });

  test('a code from far in the past or future, or an expired challenge, is refused', async () => {
    const { totpCode, currentStep } = await totp();
    await resetGuards();
    const r = await staffPassword(email, password);
    assert.equal((await verify(r.body.twoFactor.challenge, totpCode(secret, currentStep() - 3))).status, 401);
    assert.equal((await verify(r.body.twoFactor.challenge, totpCode(secret, currentStep() + 3))).status, 401);
    await h.db.pool.query(`UPDATE staff_login_challenges SET expires_at = now() - interval '1 second' WHERE used_at IS NULL`);
    assert.equal((await verify(r.body.twoFactor.challenge, totpCode(secret, currentStep()))).body.error.code, 'TWO_FACTOR_EXPIRED');
  });

  test('a backup code works once, in any case and with or without the dash', async () => {
    await resetGuards();
    const backup = (globalThis as { backup?: string[] }).backup!;
    const r = await staffPassword(email, password);
    const ok = await verify(r.body.twoFactor.challenge, backup[0]!.toLowerCase().replace('-', ''));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const again = await staffPassword(email, password);
    assert.equal((await verify(again.body.twoFactor.challenge, backup[0]!)).status, 401, 'a used backup code is refused');
    const audited = await h.db.pool.query(`SELECT after FROM audit_log WHERE action = 'auth.staff_backup_code_used' ORDER BY id DESC LIMIT 1`);
    assert.equal(audited.rows[0].after.left, 9);
  });

  test('at most 10 codes an hour per account, across all challenges', async () => {
    await resetGuards();
    let last;
    for (let i = 0; i < 12; i++) {
      const r = await staffPassword(email, password);
      last = await verify(r.body.twoFactor.challenge, '111111');
      if (last.status === 429) break;
    }
    assert.equal(last!.status, 429);
    assert.match(last!.body.error.message, /Too many codes tried for this account/);
    await resetGuards();
  });

  test('wrong passwords lock only the network they come from, so nobody can lock the owner out (BUG-060)', async () => {
    const { totpCode, currentStep } = await totp();
    await h.db.pool.query(`DELETE FROM staff_login_failures`);
    // An attacker on another network has locked this account there for 24 hours.
    await h.db.pool.query(
      `INSERT INTO staff_login_failures (user_id, network, failures, locked_until) SELECT id, '203.0.113.9', 15, now() + interval '24 hours' FROM users WHERE email = $1`,
      [email],
    );
    await resetGuards();
    const r = await staffPassword(email, password);
    assert.equal(r.status, 200, 'the owner on their own network is not locked out');
    assert.equal((await verify(r.body.twoFactor.challenge, totpCode(secret, currentStep()))).status, 200);
    const acct = (await h.db.pool.query(`SELECT failed_logins, locked_until FROM users WHERE email = $1`, [email])).rows[0];
    assert.equal(acct.locked_until, null, 'no account-wide lock once two-step is on');
  });

  test('accounts without the authenticator yet keep the account-wide lock', async () => {
    const { hashPassword } = await import('../src/lib/security.ts');
    await h.db.pool.query(`INSERT INTO users (name, email, password_hash, role, permissions) VALUES ('New Staff', 'new.staff@paradise.test', $1, 'STAFF', '{}')`, [await hashPassword('New-Staff-Pass-1')]);
    for (let i = 0; i < 5; i++) await staffPassword('new.staff@paradise.test', `Wrong-${i}`);
    await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'staff-login:%'`);
    await h.db.pool.query(`DELETE FROM staff_login_failures`);
    const r = await staffPassword('new.staff@paradise.test', 'New-Staff-Pass-1');
    assert.equal(r.status, 429, 'still locked account-wide');
  });

  test('the customer password sign-in gives a staff password no different answer (BUG-060)', async () => {
    await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'login:%'`);
    const right = await api.post('/v1/auth/login', { identifier: email, password, device: { platform: 'web' } });
    const wrong = await api.post('/v1/auth/login', { identifier: email, password: 'Wrong-Password-9', device: { platform: 'web' } });
    assert.equal(right.status, 401);
    assert.deepEqual(right.body.error.code, wrong.body.error.code);
    assert.equal(right.body.error.message, wrong.body.error.message);
  });

  test('new backup codes need a current code; reset-2fa (lost phone) signs out and asks for set-up again', async () => {
    const { totpCode, currentStep } = await totp();
    await resetGuards();
    const r = await staffPassword(email, password);
    const ok = await verify(r.body.twoFactor.challenge, totpCode(secret, currentStep()));
    const token = ok.body.tokens.accessToken;
    assert.equal((await api.post('/v1/auth/staff/2fa/backup-codes', { code: '000000' }, { token })).status, 401);
    const fresh = await api.post('/v1/auth/staff/2fa/backup-codes', { code: totpCode(secret, currentStep() + 1) }, { token });
    assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
    assert.equal(fresh.body.backupCodes.length, 10);
    const cust = await helpers.otpLogin(h);
    assert.equal((await api.post('/v1/auth/staff/2fa/backup-codes', { code: '123456' }, { token: cust.token })).status, 403);

    const cli = await adminCli('reset-2fa', '--id', email);
    assert.equal(cli.code, 0, cli.out);
    assert.equal((await api.get('/v1/staff/fleet', { token })).status, 401, 'signed out everywhere');
    const again = await staffPassword(email, password);
    assert.equal(again.body.twoFactor.mode, 'enroll');
    const list = await adminCli('list');
    assert.match(list.out, /set up at next sign-in/);
  });
});

describe('Rate limits group IPv6 by /64 (security review)', () => {
  test('networkOf', async () => {
    const { networkOf } = await import('../src/lib/http.ts');
    assert.equal(networkOf('203.0.113.7'), '203.0.113.7');
    assert.equal(networkOf('::ffff:203.0.113.7'), '203.0.113.7');
    assert.equal(networkOf('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), '2001:db8:1:2::/64');
    assert.equal(networkOf('2001:db8:1:2::1'), '2001:db8:1:2::/64');
    assert.equal(networkOf('2001:0db8:0001:0002:ffff::'), '2001:db8:1:2::/64');
    assert.equal(networkOf('2001:db8::5'), '2001:db8:0:0::/64');
    assert.equal(networkOf('::1'), '0:0:0:0::/64');
  });
});

describe('Customers can never use the admin APIs', () => {
  test('a signed-in customer gets 403 on every admin route; no token gets 401', async () => {
    const c = await helpers.otpLogin(h);
    const routes: [string, string][] = [
      ['GET', '/v1/staff/fleet'],
      ['GET', '/v1/staff/bookings'],
      ['GET', '/v1/staff/analytics?from=2026-01-01&to=2026-01-31'],
      ['GET', '/v1/staff/services'],
      ['GET', '/v1/staff/expenses'],
      ['POST', '/v1/staff/assistant'],
      ['GET', '/v1/staff/audit?entityType=user&entityId=x'],
    ];
    for (const [method, p] of routes) {
      const asCustomer = method === 'GET' ? await api.get(p, { token: c.token }) : await api.post(p, { message: 'revenue' }, { token: c.token });
      assert.equal(asCustomer.status, 403, `${method} ${p}`);
      const anonymous = method === 'GET' ? await api.get(p) : await api.post(p, { message: 'revenue' });
      assert.equal(anonymous.status, 401, `${method} ${p} without a token`);
    }
  });

  test('there is no way to register as staff or admin', async () => {
    const res = await api.post('/v1/auth/register', { name: 'Fake Admin', email: 'fake.admin@example.com', password: 'Password123', role: 'ADMIN' });
    assert.notEqual(res.status, 201);
    const rows = await h.db.pool.query(`SELECT count(*)::int AS n FROM users WHERE email = 'fake.admin@example.com' AND role <> 'CUSTOMER'`);
    assert.equal(rows.rows[0].n, 0);
  });
});

describe('Password hashing', () => {
  test('older scrypt hashes still sign in and are upgraded to Argon2id on the next sign-in', async () => {
    const { scryptSync, randomBytes } = await import('node:crypto');
    const salt = randomBytes(16);
    const legacy = `scrypt$32768$8$1$${salt.toString('base64')}$${scryptSync('Legacy-Staff-Pass-1', salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('base64')}`;
    await h.db.pool.query(`INSERT INTO users (name, email, password_hash, role, permissions) VALUES ('Legacy Staff', 'legacy.staff@paradise.test', $1, 'STAFF', '{bookings:review}')`, [legacy]);
    const r = await staffLogin('legacy.staff@paradise.test', 'Legacy-Staff-Pass-1');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const row = (await h.db.pool.query(`SELECT password_hash FROM users WHERE email = 'legacy.staff@paradise.test'`)).rows[0];
    assert.match(row.password_hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    assert.equal((await staffLogin('legacy.staff@paradise.test', 'Legacy-Staff-Pass-1')).status, 200);
  });
});
