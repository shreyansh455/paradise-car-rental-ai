import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { SignJWT, jwtVerify, errors as joseErrors } from 'jose';
import { config } from '../../config.ts';
import { one, pool, tx, type Db } from '../../db/pool.ts';
import { AppError, unauthorized } from '../../lib/errors.ts';
import { randomToken, sha256Hex } from '../../lib/security.ts';
import { log } from '../../lib/logger.ts';
import type { AuthTokens, DeviceInfo, StaffPermission, UserRole } from '../../../../shared/api-types.ts';

const secret = new TextEncoder().encode(config.JWT_SECRET);
const ISSUER = 'paradise-api';
const AUDIENCE = 'paradise-clients';
/** A refresh token presented again within this window after rotation is treated as a client race, not theft. */
const ROTATION_GRACE_MS = 20_000;

async function signAccessToken(userId: string, sessionId: string): Promise<string> {
  return new SignJWT({ sid: sessionId, typ: 'access' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${config.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(secret);
}

/**
 * How long a refresh token lives. Customers: REFRESH_TOKEN_TTL_DAYS. Staff and admins: a sliding idle window of
 * STAFF_SESSION_IDLE_HOURS, never beyond STAFF_SESSION_MAX_HOURS after the original sign-in.
 */
function refreshExpiry(isStaff: boolean, familyStartedAt: Date): Date {
  if (!isStaff) return new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  const idle = Date.now() + config.STAFF_SESSION_IDLE_HOURS * 3_600_000;
  const hardStop = familyStartedAt.getTime() + config.STAFF_SESSION_MAX_HOURS * 3_600_000;
  return new Date(Math.min(idle, hardStop));
}

async function insertSession(db: Db, userId: string, familyId: string, expiresAt: Date, device?: DeviceInfo): Promise<{ id: string; refreshToken: string; expiresAt: Date }> {
  const refreshToken = randomToken(32);
  const row = await one<{ id: string }>(
    db,
    `INSERT INTO sessions (user_id, family_id, refresh_token_hash, expires_at, platform, device_name)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, familyId, sha256Hex(refreshToken), expiresAt, device?.platform ?? null, device?.name?.slice(0, 80) ?? null],
  );
  return { id: row!.id, refreshToken, expiresAt };
}

async function tokensFor(userId: string, session: { id: string; refreshToken: string; expiresAt: Date }): Promise<AuthTokens> {
  return {
    accessToken: await signAccessToken(userId, session.id),
    expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
    refreshToken: session.refreshToken,
    refreshExpiresAt: session.expiresAt.toISOString(),
  };
}

/** Starts a new session family (a fresh sign-in on one device). Staff sessions are short-lived (see refreshExpiry). */
export async function createSession(db: Db, userId: string, device?: DeviceInfo, opts: { staff?: boolean } = {}): Promise<AuthTokens> {
  const session = await insertSession(db, userId, randomUUID(), refreshExpiry(Boolean(opts.staff), new Date()), device);
  return tokensFor(userId, session);
}

/**
 * Exchanges a refresh token for a new pair (rotation). Presenting a token that was already
 * rotated, outside the short race window, revokes the whole family: it means the token leaked.
 */
export async function rotateSession(refreshToken: string): Promise<{ userId: string; tokens: AuthTokens }> {
  const ended = () => unauthorized('Your session has ended. Please sign in again.', 'SESSION_INVALID');
  // The transaction returns an outcome instead of throwing, so a theft-triggered family revocation is committed.
  const outcome = await tx(async (client) => {
    const s = await one<{ id: string; user_id: string; family_id: string; expires_at: Date; revoked_at: Date | null; revoke_reason: string | null; platform: string | null; device_name: string | null; status: string; role: UserRole; family_started_at: Date }>(
      client,
      `SELECT s.id, s.user_id, s.family_id, s.expires_at, s.revoked_at, s.revoke_reason, s.platform, s.device_name, u.status, u.role,
              (SELECT min(f.created_at) FROM sessions f WHERE f.family_id = s.family_id) AS family_started_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.refresh_token_hash = $1 FOR UPDATE OF s`,
      [sha256Hex(refreshToken)],
    );
    if (!s) return { error: 'ended' } as const;

    if (s.revoked_at) {
      if (s.revoke_reason === 'rotated' && Date.now() - s.revoked_at.getTime() < ROTATION_GRACE_MS) return { error: 'race' } as const;
      if (s.revoke_reason === 'rotated') {
        await client.query(`UPDATE sessions SET revoked_at = now(), revoke_reason = 'reuse_detected' WHERE family_id = $1 AND revoked_at IS NULL`, [s.family_id]);
        log.warn('refresh token reuse detected; session family revoked', { familyId: s.family_id });
      }
      return { error: 'ended' } as const;
    }
    if (s.expires_at.getTime() <= Date.now() || s.status !== 'ACTIVE') return { error: 'ended' } as const;

    const expiresAt = refreshExpiry(s.role !== 'CUSTOMER', s.family_started_at);
    if (expiresAt.getTime() <= Date.now()) return { error: 'ended' } as const;
    const next = await insertSession(client, s.user_id, s.family_id, expiresAt, s.platform ? { platform: s.platform as DeviceInfo['platform'], name: s.device_name ?? undefined } : undefined);
    await client.query(`UPDATE sessions SET revoked_at = now(), revoke_reason = 'rotated', replaced_by = $2 WHERE id = $1`, [s.id, next.id]);
    return { ok: { userId: s.user_id, tokens: await tokensFor(s.user_id, next) } } as const;
  });
  if ('ok' in outcome && outcome.ok) return outcome.ok;
  if ('error' in outcome && outcome.error === 'race') throw new AppError(409, 'REFRESH_IN_PROGRESS', 'Session refresh already in progress. Retry with the latest token.');
  throw ended();
}

/** Signs out one device: revokes the family the refresh token belongs to. */
export async function revokeByRefreshToken(refreshToken: string): Promise<void> {
  await tx(async (db) => {
    // Lock the presented session first: a refresh rotating it at this moment finishes (and commits its new session)
    // before we continue, and the family UPDATE below, a new statement, then sees and revokes that new session too.
    // (A single UPDATE could miss it and leave the signed-out browser able to sign back in on reload.)
    const row = await one<{ family_id: string }>(db, 'SELECT family_id FROM sessions WHERE refresh_token_hash = $1 FOR UPDATE', [sha256Hex(refreshToken)]);
    if (!row) return;
    await db.query(`UPDATE sessions SET revoked_at = now(), revoke_reason = 'logout' WHERE family_id = $1 AND revoked_at IS NULL`, [row.family_id]);
  });
}

export async function revokeAllForUser(db: Db, userId: string, reason: string): Promise<void> {
  await db.query(`UPDATE sessions SET revoked_at = now(), revoke_reason = $2 WHERE user_id = $1 AND revoked_at IS NULL`, [userId, reason]);
}

import type { AuthContext } from '../../lib/http.ts';

/** Verifies a bearer access JWT and reads live role/permissions/session status from PostgreSQL. */
export async function verifyAccessToken(token: string): Promise<AuthContext> {
  try {
    const { payload } = await jwtVerify(token, secret, { issuer: ISSUER, audience: AUDIENCE, algorithms: ['HS256'] });
    if (payload.typ !== 'access' || typeof payload.sid !== 'string' || !payload.sub) throw unauthorized();
    const row = await one<{ role: UserRole; permissions: StaffPermission[]; status: string; must_change_password: boolean; revoked_at: Date | null; expires_at: Date }>(
      pool,
      `SELECT u.role, u.permissions, u.status, u.must_change_password, s.revoked_at, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = $1 AND s.user_id = $2`,
      [payload.sid, payload.sub],
    );
    if (!row || row.revoked_at || row.expires_at.getTime() <= Date.now() || row.status !== 'ACTIVE') {
      throw unauthorized('Your session has ended. Please sign in again.', 'SESSION_INVALID');
    }
    return { userId: payload.sub, sessionId: payload.sid, role: row.role, permissions: row.permissions, mustChangePassword: row.must_change_password };
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err instanceof joseErrors.JWTExpired) throw unauthorized('Access token expired.', 'TOKEN_EXPIRED');
    throw unauthorized('Invalid access token.', 'TOKEN_INVALID');
  }
}

/**
 * Reads the bearer token if present. Invalid or revoked tokens produce 401;
 * a missing token leaves req.auth undefined so public routes still work.
 * Role and permissions are read fresh from the database on every request,
 * so revoking a session or changing a role takes effect immediately.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header) return next();
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(unauthorized('Malformed authorization header.'));
  try {
    req.auth = await verifyAccessToken(token);
    next();
  } catch (err) {
    next(err);
  }
}
