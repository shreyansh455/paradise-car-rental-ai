import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { one, pool, tx, PG_UNIQUE_VIOLATION, pgCode } from '../../db/pool.ts';
import { AppError, badRequest, conflict, forbidden, tooMany, unauthorized } from '../../lib/errors.ts';
import { clientIp, parse, requireAuth } from '../../lib/http.ts';
import { consume, resetLimit } from '../../lib/rate-limit.ts';
import { hashPassword, needsRehash, verifyPassword } from '../../lib/security.ts';
import { normalizeEmail, tryNormalizePhone } from '../../lib/format.ts';
import { audit } from '../../lib/audit.ts';
import { config } from '../../config.ts';
import { verifyGoogleIdToken } from '../../integrations/google.ts';
import { createSession, revokeAllForUser, revokeByRefreshToken, rotateSession } from './sessions.ts';
import { normalizeDestination, requestOtp, verifyOtp } from './otp.ts';
import { findUserByEmail, findUserById, findUserByPhone, toUser, type UserRow } from '../users/repo.ts';
import type { AuthResponse } from '../../../../shared/api-types.ts';

export const authRouter = Router();

// The staff web session only for the admin panel's own origin (ADMIN_ORIGINS): a script on the customer website must
// never be able to ask for, refresh or use a staff cookie, even though both sites can reach this API.
authRouter.use((req, _res, next) => {
  if (req.header('x-paradise-client') === 'web-admin' && config.adminOrigins.length && !config.adminOrigins.includes(req.header('origin') ?? '')) {
    next(new AppError(403, 'ADMIN_ORIGIN_ONLY', 'Staff sign-in is only available on the admin panel.'));
    return;
  }
  next();
});

const device = z
  .object({ platform: z.enum(['android', 'ios', 'web']), name: z.string().max(80).optional() })
  .optional();

export const passwordSchema = z
  .string()
  .min(8, 'Use at least 8 characters.')
  .max(128, 'Use at most 128 characters.')
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Use at least one letter and one number.');

const nameSchema = z.string().trim().min(2, 'Enter your full name.').max(80);

// ---- Website sessions -------------------------------------------------------------------------------
// The website sends `X-Paradise-Client: web`. Its refresh token is then kept in an HttpOnly, SameSite=Strict
// cookie scoped to /v1/auth, so page scripts (and any XSS) can never read it. The cookie is only honoured
// together with that custom header, which a cross-site form cannot send and which needs a CORS preflight
// that only allow-listed origins pass. Apps keep receiving the token in the JSON body.
// The web admin (`/admin/`) sends `X-Paradise-Client: web-admin` and gets its own cookie, so a staff session and a
// customer session in the same browser never overwrite each other.
const WEB_CLIENT_HEADER = 'x-paradise-client';

const isWebClient = (req: Request) => req.header(WEB_CLIENT_HEADER) === 'web' || req.header(WEB_CLIENT_HEADER) === 'web-admin';
const cookieName = (req: Request) => (req.header(WEB_CLIENT_HEADER) === 'web-admin' ? 'paradise_admin_rt' : 'paradise_rt');

function refreshCookie(req: Request, value: string, maxAgeSeconds: number): string {
  const parts = [`${cookieName(req)}=${value}`, 'Path=/v1/auth', 'HttpOnly', 'SameSite=Strict'];
  // The web admin's cookie has no Max-Age: the browser drops it when it closes, so the next visit asks for the ID and
  // password (D-035). The session itself still ends after 12 h. Clearing (sign out) always sends Max-Age=0.
  if (maxAgeSeconds === 0 || req.header(WEB_CLIENT_HEADER) !== 'web-admin') parts.push(`Max-Age=${maxAgeSeconds}`);
  if (config.isProduction) parts.push('Secure');
  return parts.join('; ');
}

function readRefreshCookie(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === cookieName(req)) return rest.join('=') || undefined;
  }
  return undefined;
}

/** Sends an AuthResponse; for the website the refresh token moves from the body into the cookie. */
function sendAuth(req: Request, res: Response, result: AuthResponse, status = 200) {
  if (!isWebClient(req)) {
    res.status(status).json(result);
    return;
  }
  const { refreshToken, ...tokens } = result.tokens;
  const maxAge = Math.max(0, Math.floor((Date.parse(tokens.refreshExpiresAt) - Date.now()) / 1000));
  res.setHeader('Set-Cookie', refreshCookie(req, refreshToken ?? '', maxAge));
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({ ...result, tokens });
}

/** The refresh token from the body (apps) or, for the website only, from the cookie. */
function presentedRefreshToken(req: Request, fromBody: string | undefined): string | undefined {
  return fromBody ?? (isWebClient(req) ? readRefreshCookie(req) : undefined);
}

function assertActive(user: UserRow) {
  if (user.status === 'BLOCKED') throw forbidden('This account has been suspended. Please contact support.');
  if (user.status !== 'ACTIVE') throw unauthorized('Account not found.');
}

/**
 * Customer and staff sign-in are separate. Staff and admin accounts sign in only with their staff ID and
 * password at POST /v1/auth/staff/login, never with a phone/email code, a customer password login or Google.
 * Only someone who already proved control of the account (correct code, password or Google token) sees this.
 */
function assertCustomerSignIn(user: UserRow) {
  if (user.role !== 'CUSTOMER') throw new AppError(403, 'USE_STAFF_SIGN_IN', 'This is a staff account. Please use staff sign-in.');
}

// POST /v1/auth/otp/request
authRouter.post('/otp/request', async (req, res) => {
  const body = parse(
    z.object({ channel: z.enum(['SMS', 'EMAIL']), destination: z.string().min(3).max(254), purpose: z.enum(['LOGIN', 'RESET_PASSWORD', 'VERIFY_CONTACT']) }),
    req.body,
  );
  const destination = normalizeDestination(body.channel, body.destination);

  let deliver = true;
  if (body.purpose === 'RESET_PASSWORD' || (body.purpose === 'LOGIN' && body.channel === 'EMAIL')) {
    // Only existing accounts get a code, but the response looks the same either way.
    const existing = body.channel === 'SMS' ? await findUserByPhone(pool, destination) : await findUserByEmail(pool, destination);
    // Customers only: staff and admin passwords are never reset (or signed in) with a code. A code alone (SIM swap,
    // a leaked inbox) must never open an account that can see every customer's documents. Same response either way.
    deliver = Boolean(existing && existing.status === 'ACTIVE' && existing.role === 'CUSTOMER');
  }
  if (body.purpose === 'VERIFY_CONTACT' && body.channel !== 'SMS') throw badRequest('UNSUPPORTED', 'Only phone numbers can be verified this way.');

  const challenge = await requestOtp({ channel: body.channel, destination, purpose: body.purpose, ip: clientIp(req), deliver });
  res.status(201).json(challenge);
});

// POST /v1/auth/otp/verify  (sign in with a phone or email code; phone sign-in creates the account if new)
authRouter.post('/otp/verify', async (req, res) => {
  const body = parse(z.object({ challengeId: z.uuid('Request a new code.'), code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.'), device }), req.body);
  const verified = await verifyOtp({ challengeId: body.challengeId, code: body.code, purpose: 'LOGIN', ip: clientIp(req) });

  const result = await tx(async (client) => {
    let isNewUser = false;
    let user = verified.channel === 'SMS' ? await findUserByPhone(client, verified.destination) : await findUserByEmail(client, verified.destination);
    if (!user) {
      if (verified.channel !== 'SMS') throw unauthorized('Account not found.');
      user = (await one<UserRow>(client, `INSERT INTO users (phone, phone_verified_at) VALUES ($1, now()) RETURNING *`, [verified.destination]))!;
      isNewUser = true;
      await audit(client, { actor: { userId: user.id, role: 'CUSTOMER' }, action: 'user.created', entityType: 'user', entityId: user.id, after: { via: 'otp' }, ip: clientIp(req) });
    } else {
      assertActive(user);
      assertCustomerSignIn(user);
      const column = verified.channel === 'SMS' ? 'phone_verified_at' : 'email_verified_at';
      user = (await one<UserRow>(client, `UPDATE users SET ${column} = COALESCE(${column}, now()) WHERE id = $1 RETURNING *`, [user.id]))!;
    }
    const tokens = await createSession(client, user.id, body.device);
    return { user: toUser(user), tokens, isNewUser } satisfies AuthResponse;
  });
  sendAuth(req, res, result);
});

// POST /v1/auth/register  (email + password account; the phone must be verified with a VERIFY_CONTACT code)
authRouter.post('/register', async (req, res) => {
  const body = parse(
    z.object({
      name: nameSchema,
      email: z.email('Enter a valid email address.').max(254),
      password: passwordSchema,
      challengeId: z.uuid('Verify your phone number first.'),
      code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.'),
      device,
    }),
    req.body,
  );
  const email = normalizeEmail(body.email);
  const verified = await verifyOtp({ challengeId: body.challengeId, code: body.code, purpose: 'VERIFY_CONTACT', ip: clientIp(req) });
  const passwordHash = await hashPassword(body.password);

  try {
    const result = await tx(async (client) => {
      if (await findUserByPhone(client, verified.destination)) throw conflict('PHONE_TAKEN', 'This mobile number already has an account. Sign in with an OTP instead.');
      if (await findUserByEmail(client, email)) throw conflict('EMAIL_TAKEN', 'This email already has an account. Sign in instead.');
      const user = (await one<UserRow>(
        client,
        `INSERT INTO users (name, email, phone, password_hash, phone_verified_at) VALUES ($1, $2, $3, $4, now()) RETURNING *`,
        [body.name, email, verified.destination, passwordHash],
      ))!;
      await audit(client, { actor: { userId: user.id, role: 'CUSTOMER' }, action: 'user.created', entityType: 'user', entityId: user.id, after: { via: 'register' }, ip: clientIp(req) });
      const tokens = await createSession(client, user.id, body.device);
      return { user: toUser(user), tokens, isNewUser: true } satisfies AuthResponse;
    });
    sendAuth(req, res, result, 201);
  } catch (err) {
    if (pgCode(err) === PG_UNIQUE_VIOLATION) throw conflict('ACCOUNT_EXISTS', 'An account with these details already exists. Sign in instead.');
    throw err;
  }
});

// POST /v1/auth/login  (email or phone + password)
authRouter.post('/login', async (req, res) => {
  const body = parse(z.object({ identifier: z.string().trim().min(3).max(254), password: z.string().min(1).max(128), device }), req.body);
  const phone = tryNormalizePhone(body.identifier);
  const key = phone ?? normalizeEmail(body.identifier);
  await consume(`login:ip:${clientIp(req)}`, 30, 900, 'Too many sign-in attempts from this network. Try again in 15 minutes.');
  await consume(`login:id:${key}`, 8, 900, 'Too many sign-in attempts for this account. Try again in 15 minutes, or sign in with an OTP.');

  const user = phone ? await findUserByPhone(pool, phone) : await findUserByEmail(pool, key);
  const ok = await verifyPassword(body.password, user?.password_hash ?? null);
  if (!user || !ok) throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email/phone or password.');
  assertActive(user);
  assertCustomerSignIn(user);
  await resetLimit(`login:id:${key}`);
  if (needsRehash(user.password_hash)) await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, await hashPassword(body.password)]);

  const tokens = await createSession(pool, user.id, body.device);
  sendAuth(req, res, { user: toUser(user), tokens, isNewUser: false });
});

// POST /v1/auth/staff/login  (staff and admin only: staff ID = work email or phone, plus password)
//
// Protection, in order: per-network and per-ID rate limits; a persistent per-account lockout after
// STAFF_LOCKOUT_THRESHOLD consecutive wrong passwords (15 min, then 1 h, then 24 h; only a correct sign-in after
// the lock ends, or `npm run admin -- unlock`, clears the count). Unknown IDs, customer accounts and wrong
// passwords all get the same 401, and a locked account gets the same 429 as a rate-limited unknown ID, so the
// endpoint never reveals who is staff.
const STAFF_TOO_MANY = 'Too many sign-in attempts for this staff ID. Try again later.';
function lockMinutes(failures: number): number {
  const t = config.STAFF_LOCKOUT_THRESHOLD;
  return failures >= 3 * t ? 24 * 60 : failures >= 2 * t ? 60 : 15;
}

authRouter.post('/staff/login', async (req, res) => {
  const body = parse(z.object({ identifier: z.string().trim().min(3).max(254), password: z.string().min(1).max(128), device }), req.body);
  const phone = tryNormalizePhone(body.identifier);
  const key = phone ?? normalizeEmail(body.identifier);
  // Stricter than customer sign-in: staff accounts can see every customer's documents and bookings.
  await consume(`staff-login:ip:${clientIp(req)}`, 20, 900, 'Too many sign-in attempts from this network. Try again in 15 minutes.');
  await consume(`staff-login:id:${key}`, config.STAFF_LOCKOUT_THRESHOLD, 900, STAFF_TOO_MANY);

  const found = phone ? await findUserByPhone(pool, phone) : await findUserByEmail(pool, key);
  const user = found && found.role !== 'CUSTOMER' ? found : undefined;
  const ok = await verifyPassword(body.password, user?.password_hash ?? null);
  if (user?.locked_until && user.locked_until.getTime() > Date.now()) {
    throw tooMany(STAFF_TOO_MANY, Math.ceil((user.locked_until.getTime() - Date.now()) / 1000));
  }
  if (!user || !ok) {
    if (user) {
      const r = await one<{ failed_logins: number }>(pool, 'UPDATE users SET failed_logins = failed_logins + 1 WHERE id = $1 RETURNING failed_logins', [user.id]);
      const failures = r!.failed_logins;
      await audit(pool, { actor: null, action: 'auth.staff_login_failed', entityType: 'user', entityId: user.id, after: { failures }, ip: clientIp(req) });
      if (failures >= config.STAFF_LOCKOUT_THRESHOLD) {
        const minutes = lockMinutes(failures);
        await pool.query(`UPDATE users SET locked_until = now() + make_interval(mins => $2) WHERE id = $1`, [user.id, minutes]);
        await audit(pool, { actor: null, action: 'auth.staff_locked', entityType: 'user', entityId: user.id, after: { failures, minutes }, ip: clientIp(req) });
      }
    }
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect staff ID or password.');
  }
  assertActive(user);
  await resetLimit(`staff-login:id:${key}`);
  const rehash = needsRehash(user.password_hash) ? await hashPassword(body.password) : null;

  const tokens = await tx(async (client) => {
    await client.query(
      `UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now(), password_hash = COALESCE($2, password_hash) WHERE id = $1`,
      [user.id, rehash],
    );
    await audit(client, { actor: { userId: user.id, role: user.role }, action: 'auth.staff_login', entityType: 'user', entityId: user.id, after: { mustChangePassword: user.must_change_password }, ip: clientIp(req) });
    return createSession(client, user.id, body.device, { staff: true });
  });
  sendAuth(req, res, { user: toUser(user), tokens, isNewUser: false });
});

// POST /v1/auth/refresh  (apps send the token in the body; the website's comes from its cookie)
authRouter.post('/refresh', async (req, res) => {
  const body = parse(z.object({ refreshToken: z.string().min(20).max(200).optional() }), req.body ?? {});
  await consume(`refresh:ip:${clientIp(req)}`, 120, 600);
  const token = presentedRefreshToken(req, body.refreshToken);
  if (!token || token.length < 20 || token.length > 200) throw unauthorized('Your session has ended. Please sign in again.', 'SESSION_INVALID');
  const { userId, tokens } = await rotateSession(token);
  const user = await findUserById(pool, userId);
  sendAuth(req, res, { user: toUser(user!), tokens, isNewUser: false });
});

// POST /v1/auth/logout  (this device)
authRouter.post('/logout', async (req, res) => {
  const body = parse(z.object({ refreshToken: z.string().min(20).max(200).optional() }), req.body ?? {});
  const token = presentedRefreshToken(req, body.refreshToken);
  if (token && token.length >= 20 && token.length <= 200) await revokeByRefreshToken(token);
  if (isWebClient(req)) res.setHeader('Set-Cookie', refreshCookie(req, '', 0));
  res.status(204).end();
});

// POST /v1/auth/google  (Sign in with Google; creates the account on first use)
authRouter.post('/google', async (req, res) => {
  if (!config.googleSignInEnabled) throw new AppError(503, 'FEATURE_DISABLED', 'Google sign-in is not available yet. Use your phone number or email.');
  const body = parse(z.object({ idToken: z.string().min(40).max(4096), device }), req.body);
  await consume(`google:ip:${clientIp(req)}`, 30, 900, 'Too many sign-in attempts from this network. Try again in 15 minutes.');
  const google = await verifyGoogleIdToken(body.idToken);
  if (!google) throw unauthorized('Google sign-in could not be verified. Please try again.', 'GOOGLE_TOKEN_INVALID');
  if (!google.emailVerified) throw badRequest('GOOGLE_EMAIL_UNVERIFIED', 'Your Google email address is not verified yet. Verify it with Google, or sign in with your phone number.');

  try {
    const result = await tx(async (client) => {
      let isNewUser = false;
      let user = await one<UserRow>(client, `SELECT * FROM users WHERE google_sub = $1 AND status <> 'DELETED'`, [google.sub]);
      if (user) {
        assertActive(user);
        assertCustomerSignIn(user);
      } else {
        const byEmail = await findUserByEmail(client, google.email);
        if (byEmail) {
          assertActive(byEmail);
          assertCustomerSignIn(byEmail);
          if (byEmail.google_sub) throw conflict('GOOGLE_ACCOUNT_MISMATCH', 'This email is already connected to a different Google account.');
          // Only link automatically when we already know the email belongs to this person. Otherwise someone who
          // registered with another person's email could take over that person's Google sign-in.
          if (!byEmail.email_verified_at) {
            throw conflict('ACCOUNT_LINK_REQUIRED', 'An account with this email already exists. Sign in with your phone number or password, then connect Google in your profile.');
          }
          user = (await one<UserRow>(client, `UPDATE users SET google_sub = $2, updated_at = now() WHERE id = $1 RETURNING *`, [byEmail.id, google.sub]))!;
          await audit(client, { actor: { userId: user.id, role: user.role }, action: 'user.google_linked', entityType: 'user', entityId: user.id, after: { via: 'sign_in' }, ip: clientIp(req) });
        } else {
          user = (await one<UserRow>(
            client,
            `INSERT INTO users (name, email, email_verified_at, google_sub) VALUES ($1, $2, now(), $3) RETURNING *`,
            [google.name, google.email, google.sub],
          ))!;
          isNewUser = true;
          await audit(client, { actor: { userId: user.id, role: 'CUSTOMER' }, action: 'user.created', entityType: 'user', entityId: user.id, after: { via: 'google' }, ip: clientIp(req) });
        }
      }
      const tokens = await createSession(client, user.id, body.device);
      return { user: toUser(user), tokens, isNewUser } satisfies AuthResponse;
    });
    sendAuth(req, res, result);
  } catch (err) {
    if (pgCode(err) === PG_UNIQUE_VIOLATION) throw conflict('ACCOUNT_EXISTS', 'An account with these details already exists. Please try again.');
    throw err;
  }
});

// POST /v1/auth/logout-all  (every device)
authRouter.post('/logout-all', async (req, res) => {
  const auth = requireAuth(req);
  await revokeAllForUser(pool, auth.userId, 'logout_all');
  res.status(204).end();
});

// POST /v1/auth/password/reset  (forgot password: code sent by SMS or email)
authRouter.post('/password/reset', async (req, res) => {
  const body = parse(z.object({ challengeId: z.uuid(), code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.'), newPassword: passwordSchema }), req.body);
  const verified = await verifyOtp({ challengeId: body.challengeId, code: body.code, purpose: 'RESET_PASSWORD', ip: clientIp(req) });
  const hash = await hashPassword(body.newPassword);
  await tx(async (client) => {
    const user = verified.channel === 'SMS' ? await findUserByPhone(client, verified.destination) : await findUserByEmail(client, verified.destination);
    // Staff and admin accounts are reset by an admin (`npm run admin`), never with a code (same answer as a stale code).
    if (!user || user.role !== 'CUSTOMER') throw badRequest('OTP_EXPIRED', 'This code has expired. Request a new one.');
    assertActive(user);
    await client.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [user.id, hash]);
    await revokeAllForUser(client, user.id, 'password_reset');
    await audit(client, { actor: { userId: user.id, role: user.role }, action: 'user.password_reset', entityType: 'user', entityId: user.id, ip: clientIp(req) });
  });
  res.status(204).end();
});

/** Staff and admin passwords: longer, and never the temporary password again. */
export const staffPasswordSchema = z
  .string()
  .min(12, 'Use at least 12 characters.')
  .max(128, 'Use at most 128 characters.')
  .refine((p) => /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p), 'Use upper- and lower-case letters and at least one number.');

// POST /v1/auth/password/change  (signed in; current password needed only if one is set)
// For staff this is also how the temporary password from the setup command is replaced (clears must_change_password).
authRouter.post('/password/change', async (req, res) => {
  const auth = requireAuth(req);
  const body = parse(z.object({ currentPassword: z.string().max(128).optional(), newPassword: z.string().max(128) }), req.body);
  await consume(`pwchange:${auth.userId}`, 10, 900);
  const user = (await findUserById(pool, auth.userId))!;
  const isStaff = user.role !== 'CUSTOMER';
  parse(z.object({ newPassword: isStaff ? staffPasswordSchema : passwordSchema }), { newPassword: body.newPassword });
  if (user.password_hash && !(await verifyPassword(body.currentPassword ?? '', user.password_hash))) {
    throw badRequest('INVALID_CREDENTIALS', 'Your current password is incorrect.', { currentPassword: 'Your current password is incorrect.' });
  }
  if (user.password_hash && body.newPassword === body.currentPassword) {
    throw badRequest('PASSWORD_REUSED', 'Choose a new password that is different from the current one.', { newPassword: 'Choose a different password.' });
  }
  const hash = await hashPassword(body.newPassword);
  await tx(async (client) => {
    await client.query('UPDATE users SET password_hash = $2, must_change_password = false, password_changed_at = now(), updated_at = now() WHERE id = $1', [auth.userId, hash]);
    // Sign out every other device.
    await client.query(`UPDATE sessions SET revoked_at = now(), revoke_reason = 'password_change' WHERE user_id = $1 AND revoked_at IS NULL AND family_id <> (SELECT family_id FROM sessions WHERE id = $2)`, [auth.userId, auth.sessionId]);
    await audit(client, { actor: auth, action: 'user.password_changed', entityType: 'user', entityId: auth.userId, ip: clientIp(req) });
  });
  res.status(204).end();
});
