import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { pool } from '../src/db/pool.ts';
import { createSession, rotateSession } from '../src/modules/auth/sessions.ts';
import { handleWebhook } from '../src/modules/payments/service.ts';
import { createApp } from '../src/app.ts';

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
const createdUserIds: string[] = [];
const createdEventIds: string[] = [];

before(async () => {
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (createdEventIds.length) {
    await pool.query(`DELETE FROM webhook_events WHERE id = ANY($1::text[])`, [createdEventIds]);
  }
  if (createdUserIds.length) {
    await pool.query(`DELETE FROM sessions WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

async function makeUser(phone: string, role: 'CUSTOMER' | 'STAFF', permissions: string[] = []) {
  const u = await pool.query<{ id: string }>(
    `INSERT INTO users (phone, name, role, permissions, status, password_hash)
     VALUES ($1, 'SecTest User', $2, $3::text[], 'ACTIVE', NULL)
     ON CONFLICT (phone) DO UPDATE SET role = $2, permissions = $3::text[], password_hash = NULL, status = 'ACTIVE'
     RETURNING id`,
    [phone, role, permissions],
  );
  const id = u.rows[0]!.id;
  if (!createdUserIds.includes(id)) createdUserIds.push(id);
  return id;
}

describe('Security Audit Fixes — M-01, L-01, L-02, L-03', () => {
  it('M-01: fresh passwordless customer session can set a first password', async () => {
    const userId = await makeUser('+919870001101', 'CUSTOMER');
    const tokens = await createSession(pool, userId, { platform: 'web' });
    const res = await fetch(`${base}/v1/auth/password/change`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword: 'StrongPassword123' }),
    });
    assert.equal(res.status, 204);
  });

  it('M-01: stale passwordless session returns 403 STEP_UP_REQUIRED even after refresh-token rotation', async () => {
    const userId = await makeUser('+919870001102', 'CUSTOMER');
    const initial = await createSession(pool, userId, { platform: 'web' });
    // Backdate the original session row to 20 minutes ago.
    await pool.query(`UPDATE sessions SET created_at = now() - interval '20 minutes' WHERE user_id = $1`, [userId]);

    // Rotate the refresh token: creates a NEW row in the same family with created_at = now().
    const rotated = await rotateSession(initial.refreshToken!);

    const res = await fetch(`${base}/v1/auth/password/change`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${rotated.tokens.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword: 'AttackerPassword123' }),
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as { error?: { code?: string } };
    assert.equal(body.error?.code, 'STEP_UP_REQUIRED');
  });

  it('L-01: staff with only documents:view cannot review documents (403 FORBIDDEN)', async () => {
    const staffId = await makeUser('+919870001103', 'STAFF', ['documents:view']);
    const tokens = await createSession(pool, staffId, { platform: 'web' }, { staff: true });
    const fakeDocId = crypto.randomUUID();
    const res = await fetch(`${base}/v1/staff/documents/${fakeDocId}/review`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE' }),
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as { error?: { code?: string } };
    assert.equal(body.error?.code, 'FORBIDDEN');
  });

  it('L-02: DELETE /v1/me/wishlist/:vehicleId rejects invalid IDs with 400 VALIDATION_FAILED', async () => {
    const userId = await makeUser('+919870001104', 'CUSTOMER');
    const tokens = await createSession(pool, userId, { platform: 'web' });
    const res = await fetch(`${base}/v1/me/wishlist/${encodeURIComponent('invalid$$$')}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokens.accessToken}` },
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error?: { code?: string } };
    assert.equal(body.error?.code, 'VALIDATION_FAILED');
  });

  it('L-03: refund.processed webhook with empty notes.refund_id and unknown r.id updates zero rows', async () => {
    const before = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM refunds WHERE status = 'PROCESSED'`);
    const eventId = `evt_sectest_${Date.now()}`;
    createdEventIds.push(eventId);
    await handleWebhook(eventId, {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: 'rfnd_unknown_does_not_exist',
            notes: { refund_id: '' },
          },
        },
      },
    });
    const afterCount = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM refunds WHERE status = 'PROCESSED'`);
    assert.equal(afterCount.rows[0]!.n, before.rows[0]!.n);
  });
});
