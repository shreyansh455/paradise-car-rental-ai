import { Router } from 'express';
import { z } from 'zod';
import { one, pool, tx, PG_UNIQUE_VIOLATION, pgCode } from '../../db/pool.ts';
import { AppError, badRequest, conflict, forbidden, unauthorized } from '../../lib/errors.ts';
import { clientIp, parse, requireAuth } from '../../lib/http.ts';
import { consume, resetLimit } from '../../lib/rate-limit.ts';
import { hashPassword, verifyPassword } from '../../lib/security.ts';
import { normalizeEmail, tryNormalizePhone } from '../../lib/format.ts';
import { audit } from '../../lib/audit.ts';
import { createSession, revokeAllForUser, revokeByRefreshToken, rotateSession } from './sessions.ts';
import { normalizeDestination, requestOtp, verifyOtp } from './otp.ts';
import { findUserByEmail, findUserById, findUserByPhone, toUser, type UserRow } from '../users/repo.ts';
import type { AuthResponse } from '../../../../shared/api-types.ts';

export const authRouter = Router();

const device = z
  .object({ platform: z.enum(['android', 'ios', 'web']), name: z.string().max(80).optional() })
  .optional();

export const passwordSchema = z
  .string()
  .min(8, 'Use at least 8 characters.')
  .max(128, 'Use at most 128 characters.')
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Use at least one letter and one number.');

const nameSchema = z.string().trim().min(2, 'Enter your full name.').max(80);

function assertActive(user: UserRow) {
  if (user.status === 'BLOCKED') throw forbidden('This account has been suspended. Please contact support.');
  if (user.status !== 'ACTIVE') throw unauthorized('Account not found.');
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
    deliver = Boolean(existing && existing.status === 'ACTIVE');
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
      const column = verified.channel === 'SMS' ? 'phone_verified_at' : 'email_verified_at';
      user = (await one<UserRow>(client, `UPDATE users SET ${column} = COALESCE(${column}, now()) WHERE id = $1 RETURNING *`, [user.id]))!;
    }
    const tokens = await createSession(client, user.id, body.device);
    return { user: toUser(user), tokens, isNewUser } satisfies AuthResponse;
  });
  res.json(result);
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
    res.status(201).json(result);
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
  await resetLimit(`login:id:${key}`);

  const tokens = await createSession(pool, user.id, body.device);
  res.json({ user: toUser(user), tokens, isNewUser: false } satisfies AuthResponse);
});

// POST /v1/auth/refresh
authRouter.post('/refresh', async (req, res) => {
  const body = parse(z.object({ refreshToken: z.string().min(20).max(200) }), req.body);
  await consume(`refresh:ip:${clientIp(req)}`, 120, 600);
  const { userId, tokens } = await rotateSession(body.refreshToken);
  const user = await findUserById(pool, userId);
  res.json({ user: toUser(user!), tokens, isNewUser: false } satisfies AuthResponse);
});

// POST /v1/auth/logout  (this device)
authRouter.post('/logout', async (req, res) => {
  const body = parse(z.object({ refreshToken: z.string().min(20).max(200) }), req.body);
  await revokeByRefreshToken(body.refreshToken);
  res.status(204).end();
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
    if (!user) throw badRequest('OTP_EXPIRED', 'This code has expired. Request a new one.');
    assertActive(user);
    await client.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [user.id, hash]);
    await revokeAllForUser(client, user.id, 'password_reset');
    await audit(client, { actor: { userId: user.id, role: user.role }, action: 'user.password_reset', entityType: 'user', entityId: user.id, ip: clientIp(req) });
  });
  res.status(204).end();
});

// POST /v1/auth/password/change  (signed in; current password needed only if one is set)
authRouter.post('/password/change', async (req, res) => {
  const auth = requireAuth(req);
  const body = parse(z.object({ currentPassword: z.string().max(128).optional(), newPassword: passwordSchema }), req.body);
  await consume(`pwchange:${auth.userId}`, 10, 900);
  const user = (await findUserById(pool, auth.userId))!;
  if (user.password_hash && !(await verifyPassword(body.currentPassword ?? '', user.password_hash))) {
    throw badRequest('INVALID_CREDENTIALS', 'Your current password is incorrect.', { currentPassword: 'Your current password is incorrect.' });
  }
  const hash = await hashPassword(body.newPassword);
  await tx(async (client) => {
    await client.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [auth.userId, hash]);
    // Sign out every other device.
    await client.query(`UPDATE sessions SET revoked_at = now(), revoke_reason = 'password_change' WHERE user_id = $1 AND revoked_at IS NULL AND family_id <> (SELECT family_id FROM sessions WHERE id = $2)`, [auth.userId, auth.sessionId]);
    await audit(client, { actor: auth, action: 'user.password_changed', entityType: 'user', entityId: auth.userId, ip: clientIp(req) });
  });
  res.status(204).end();
});
