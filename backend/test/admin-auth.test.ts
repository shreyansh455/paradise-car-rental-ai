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
async function staffLogin(identifier: string, password: string) {
  await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'staff-login:ip:%'`);
  return api.post('/v1/auth/staff/login', { identifier, password, device: { platform: 'web' } });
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
    const row = (await h.db.pool.query(`SELECT failed_logins, locked_until > now() AS locked FROM users WHERE email = $1`, [email])).rows[0];
    assert.equal(row.failed_logins, 5);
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
    assert.equal((await h.db.pool.query(`SELECT failed_logins FROM users WHERE email = $1`, [email])).rows[0].failed_logins, 0);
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
    const res = await fetch(`${h.base}/v1/auth/staff/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-paradise-client': 'web-admin' },
      body: JSON.stringify({ identifier: email, password: newPassword, device: { platform: 'web' } }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { tokens: { refreshToken?: string } };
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
