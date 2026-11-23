// The staff web session (X-Paradise-Client: web-admin) is only issued to the admin panel's own origin (ADMIN_ORIGINS),
// so a script on the customer website can never sign in, refresh or use a staff cookie.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Harness } from './helpers.ts';

const SITE = 'http://site.test';
const ADMIN = 'http://admin.test';
let h: Harness;
let helpers: typeof import('./helpers.ts');

before(async () => {
  Object.assign(process.env, { CORS_ORIGINS: `${SITE},${ADMIN}`, ADMIN_ORIGINS: ADMIN });
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
});
after(async () => {
  await h.close();
});

const staffLogin = (origin: string, identifier: string, password: string) =>
  fetch(`${h.base}/v1/auth/staff/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paradise-Client': 'web-admin', Origin: origin },
    body: JSON.stringify({ identifier, password, device: { platform: 'web' } }),
  });

test('staff web sign-in works only from the admin origin; the customer site is refused', async () => {
  const { hashPassword } = await import('../src/lib/security.ts');
  const email = 'origin.admin@example.com';
  const password = 'Admin-Origin-2026!';
  await h.db.pool.query(`INSERT INTO users (name, email, phone, password_hash, role, permissions) VALUES ('Origin Admin', $1, $2, $3, 'ADMIN', '{}')`, [email, `+91${helpers.nextPhone()}`, await hashPassword(password)]);

  const fromSite = await staffLogin(SITE, email, password);
  assert.equal(fromSite.status, 403);
  assert.equal(((await fromSite.json()) as { error: { code: string } }).error.code, 'ADMIN_ORIGIN_ONLY');
  assert.equal(fromSite.headers.get('set-cookie'), null);

  const noOrigin = await staffLogin('', email, password);
  assert.equal(noOrigin.status, 403);

  const first = await staffLogin(ADMIN, email, password);
  assert.equal(first.status, 200);
  const { twoFactor } = (await first.json()) as { twoFactor: { challenge: string } };
  // The second step is guarded the same way: the customer site cannot finish it.
  const stepFromSite = await fetch(`${h.base}/v1/auth/staff/2fa/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paradise-Client': 'web-admin', Origin: SITE },
    body: JSON.stringify({ challenge: twoFactor.challenge, code: '123456' }),
  });
  assert.equal(stepFromSite.status, 403);
  const fromAdmin = await helpers.finishStaffSignIn(h, twoFactor.challenge, { 'X-Paradise-Client': 'web-admin', Origin: ADMIN });
  assert.equal(fromAdmin.status, 200);
  assert.match(fromAdmin.headers.get('set-cookie') ?? '', /paradise_admin_rt=.+HttpOnly/);

  // Refreshing the staff session from the customer site is refused as well, even with the cookie.
  const cookie = (fromAdmin.headers.get('set-cookie') ?? '').split(';')[0];
  const refresh = await fetch(`${h.base}/v1/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Paradise-Client': 'web-admin', Origin: SITE, Cookie: cookie }, body: '{}' });
  assert.equal(refresh.status, 403);
});
