/**
 * Integration-test harness: a real PostgreSQL database (paradise_test), the real Express app on a random port,
 * and real HTTP requests. Nothing in the application is mocked; only the external payment gateway is replaced
 * by a local stand-in in payments.test.ts.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

export interface Harness {
  base: string;
  server: Server;
  db: typeof import('../src/db/pool.ts');
  messaging: typeof import('../src/integrations/messaging.ts');
  close: () => Promise<void>;
}

export async function startHarness(): Promise<Harness> {
  const db = await import('../src/db/pool.ts');
  await db.pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  const { seed } = await import('../src/db/seed.ts');
  await seed();
  const { createApp } = await import('../src/app.ts');
  const messaging = await import('../src/integrations/messaging.ts');
  const server = createApp().listen(0);
  await new Promise<void>((r) => server.once('listening', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    server,
    db,
    messaging,
    close: async () => {
      await new Promise<void>((r) => server.close(() => r()));
      await db.pool.end();
    },
  };
}

export interface Res<T = any> {
  status: number;
  body: T;
}

export function client(base: string) {
  async function call<T = any>(method: string, path: string, opts: { token?: string; body?: unknown; form?: FormData; ip?: string } = {}): Promise<Res<T>> {
    const headers: Record<string, string> = {};
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    let body: FormData | string | undefined;
    if (opts.form) body = opts.form;
    else if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    const res = await fetch(`${base}${path}`, { method, headers, body });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* html or empty */
    }
    return { status: res.status, body: parsed as T };
  }
  return {
    get: <T = any>(p: string, o?: Parameters<typeof call>[2]) => call<T>('GET', p, o),
    post: <T = any>(p: string, body?: unknown, o?: Parameters<typeof call>[2]) => call<T>('POST', p, { ...o, body }),
    put: <T = any>(p: string, body?: unknown, o?: Parameters<typeof call>[2]) => call<T>('PUT', p, { ...o, body }),
    patch: <T = any>(p: string, body?: unknown, o?: Parameters<typeof call>[2]) => call<T>('PATCH', p, { ...o, body }),
    del: <T = any>(p: string, body?: unknown, o?: Parameters<typeof call>[2]) => call<T>('DELETE', p, { ...o, body }),
    upload: <T = any>(p: string, form: FormData, o?: Parameters<typeof call>[2]) => call<T>('POST', p, { ...o, form }),
  };
}

let phoneCounter = 0;
/** A fresh valid Indian mobile number per call. */
export function nextPhone(): string {
  phoneCounter += 1;
  return `9${String(800000000 + phoneCounter * 7919 + Math.floor(Math.random() * 1000)).padStart(9, '0')}`.slice(0, 10);
}

/** Signs in a customer with a real OTP round trip (the code is read from the dev outbox). */
export async function otpLogin(h: Harness, phone = nextPhone()) {
  const api = client(h.base);
  // Tests sign the same number in repeatedly; skip the 60-second resend cooldown by ageing earlier challenges.
  await h.db.pool.query(`UPDATE otp_challenges SET created_at = created_at - interval '2 minutes' WHERE destination = $1`, [`+91${phone}`]);
  // Every simulated customer shares 127.0.0.1, so per-network OTP counters are cleared between them.
  await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE 'otp:ip:%' OR key LIKE 'otp-verify:ip:%'`);
  const ch = await api.post('/v1/auth/otp/request', { channel: 'SMS', destination: phone, purpose: 'LOGIN' });
  if (ch.status !== 201) throw new Error(`otp request failed: ${JSON.stringify(ch.body)}`);
  const code = h.messaging.lastCodeFor(`+91${phone}`);
  const res = await api.post('/v1/auth/otp/verify', { challengeId: ch.body.challengeId, code, device: { platform: 'android' } });
  if (res.status !== 200) throw new Error(`otp verify failed: ${JSON.stringify(res.body)}`);
  return { phone, token: res.body.tokens.accessToken as string, refresh: res.body.tokens.refreshToken as string, userId: res.body.user.id as string };
}

/** Creates a staff/admin user directly and returns an access token. */
export async function staffLogin(h: Harness, role: 'ADMIN' | 'STAFF' = 'ADMIN', permissions: string[] = []) {
  const { createSession } = await import('../src/modules/auth/sessions.ts');
  const u = await h.db.one<{ id: string }>(h.db.pool, `INSERT INTO users (name, phone, role, permissions) VALUES ('Test Staff', $1, $2, $3) RETURNING id`, [`+91${nextPhone()}`, role, permissions]);
  const tokens = await createSession(h.db.pool, u!.id);
  return { token: tokens.accessToken, userId: u!.id };
}

/**
 * Completes the staff two-step sign-in (D-036) the way the authenticator app would: reads the challenge's secret from
 * the database and sends the current 6-digit code. Tests sign in many times a minute, so the replay guard and the
 * per-account code limit are cleared first (both are tested on their own in admin-auth.test.ts).
 */
export async function finishStaffSignIn(h: Harness, challenge: string, headers: Record<string, string> = {}): Promise<Res & { headers: Headers }> {
  const { decrypt, sha256Hex } = await import('../src/lib/security.ts');
  const { config } = await import('../src/config.ts');
  const { totpCode, currentStep } = await import('../src/lib/totp.ts');
  const row = await h.db.one<{ user_id: string; mode: string; pending: Buffer | null; secret: Buffer | null; phone: string | null; email: string | null }>(
    h.db.pool,
    `SELECT c.user_id, c.mode, c.pending_secret_enc AS pending, u.totp_secret_enc AS secret, u.phone, u.email FROM staff_login_challenges c JOIN users u ON u.id = c.user_id WHERE c.token_hash = $1`,
    [sha256Hex(challenge)],
  );
  if (!row) throw new Error('no such two-step challenge');
  await h.db.pool.query(`DELETE FROM rate_limits WHERE key = $1 OR key LIKE 'staff-2fa:ip:%' OR key = $2`, [`staff-2fa:user:${row.user_id}`, `staff-otp-send:${row.user_id}`]);
  let code: string;
  if (row.mode === 'OTP') {
    // The code that was "sent" (console messaging in tests), as for customer sign-in (D-038).
    code = h.messaging.lastCodeFor((row.phone ?? row.email)!)!;
  } else {
    const secret = decrypt((row.mode === 'ENROLL' ? row.pending : row.secret)!, config.DOCUMENT_ENCRYPTION_KEY);
    await h.db.pool.query(`UPDATE users SET totp_last_step = NULL WHERE id = $1`, [row.user_id]);
    code = totpCode(secret, currentStep());
  }
  const res = await fetch(`${h.base}/v1/auth/staff/2fa/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ challenge, code }),
  });
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
}

/** Approves a booking's pending refund requests as an admin (D-037), with the suggested amount unless one is given. */
export async function approveRefunds(h: Harness, adminToken: string, bookingId: string, amountPaise?: number): Promise<number> {
  const reqs = await h.db.pool.query(`SELECT id, suggested_paise FROM refund_requests WHERE booking_id = $1 AND status = 'PENDING' ORDER BY created_at`, [bookingId]);
  for (const r of reqs.rows as { id: string; suggested_paise: number }[]) {
    const res = await fetch(`${h.base}/v1/staff/refund-requests/${r.id}/approve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ amountPaise: amountPaise ?? r.suggested_paise }),
    });
    if (res.status !== 204) throw new Error(`approve failed: ${res.status} ${await res.text()}`);
  }
  return reqs.rows.length;
}

/** Minimal valid JPEG header followed by filler; the server sniffs magic bytes, not names. */
export function fakeJpeg(size = 2048): Blob {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  for (let i = 12; i < size; i++) bytes[i] = i % 251;
  return new Blob([bytes], { type: 'image/jpeg' });
}

export async function uploadAllDocuments(h: Harness, token: string) {
  const api = client(h.base);
  for (const type of ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK']) {
    const form = new FormData();
    form.append('type', type);
    form.append('file', fakeJpeg(), `${type}.jpg`);
    const r = await api.upload('/v1/me/documents', form, { token });
    if (r.status !== 201) throw new Error(`upload failed: ${JSON.stringify(r.body)}`);
  }
}

/** ISO time `days` days from now at the given IST hour. */
export function istAt(days: number, hour = 10): string {
  const d = new Date(Date.now() + days * 86_400_000);
  const ist = new Date(d.getTime() + 5.5 * 3_600_000);
  const date = ist.toISOString().slice(0, 10);
  return `${date}T${String(hour).padStart(2, '0')}:00:00+05:30`;
}

export const customer = (phone: string) => ({ name: 'Asha Verma', phone, email: 'asha@example.com', address: '12 Civic Centre, Bhilai, Chhattisgarh', emergencyContact: '9123456780' });

/** Quote then book; returns the booking response. */
export async function book(h: Harness, token: string, phone: string, vehicleId: string, pickupAt: string, dropAt: string) {
  const api = client(h.base);
  const q = await api.post('/v1/quotes', { vehicleId, pickupCity: 'BHILAI', pickupAt, dropAt }, { token });
  if (q.status !== 201) return q;
  return api.post('/v1/bookings', { quoteId: q.body.id, customer: customer(phone), acceptTerms: true, clientRequestId: crypto.randomUUID() }, { token });
}
