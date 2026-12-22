/**
 * Two-step sign-in for owner, admin and staff accounts (D-036).
 *
 * 1. POST /v1/auth/staff/login checks the password and returns a short-lived challenge (never a session).
 * 2. POST /v1/auth/staff/2fa/verify takes that challenge and a 6-digit code from the authenticator app, or a backup
 *    code. Only then is a session created.
 *
 * An account that has not set up the app yet gets an ENROLL challenge with a new secret; the first correct code from
 * the app turns two-step sign-in on and returns ten one-time backup codes (shown once).
 *
 * Limits: a challenge lives 5 min (10 min for set-up) and allows 5 codes; each account allows 10 codes an hour in all
 * (the attacker would already need the password to get here); each code works once (replay protection).
 */
import { config } from '../../config.ts';
import { one, query, type Db } from '../../db/pool.ts';
import { decrypt, encrypt, generateOtp, hmacHex, randomToken, sha256Hex, safeEqual } from '../../lib/security.ts';
import { maskEmail, maskPhone } from '../../lib/format.ts';
import { sendOtpEmail, sendOtpSms } from '../../integrations/messaging.ts';
import { devCodeVisible } from './otp.ts';
import { consume } from '../../lib/rate-limit.ts';
import { badRequest } from '../../lib/errors.ts';
import { newBackupCodes, newTotpSecret, normalizeBackupCode, otpauthUrl, base32Encode, verifyTotp } from '../../lib/totp.ts';
import type { DeviceInfo, OtpChannel, StaffTwoFactorChallenge } from '../../../../shared/api-types.ts';
import type { UserRow } from '../users/repo.ts';

const VERIFY_TTL_SECONDS = 5 * 60;
const ENROLL_TTL_SECONDS = 10 * 60;
export const OTP_RESEND_COOLDOWN_SECONDS = 30;
export const CHALLENGE_MAX_ATTEMPTS = 5;

const seal = (secret: Buffer) => encrypt(secret, config.DOCUMENT_ENCRYPTION_KEY);
const unseal = (blob: Buffer) => decrypt(blob, config.DOCUMENT_ENCRYPTION_KEY);
const backupHash = (userId: string, code: string) => hmacHex(config.OTP_PEPPER, `staff-backup:${userId}:${normalizeBackupCode(code)}`);

export type ChallengeRow = {
  id: string;
  user_id: string;
  mode: 'VERIFY' | 'ENROLL' | 'OTP';
  code_hash: string | null;
  pending_secret_enc: Buffer | null;
  attempts: number;
  platform: string | null;
  device_name: string | null;
  expires_at: Date;
  used_at: Date | null;
  created_at: Date;
};

/** After a correct password: replaces any earlier open challenge for this account with a new one. */
export async function startChallenge(db: Db, user: UserRow, device?: DeviceInfo): Promise<StaffTwoFactorChallenge> {
  if (config.STAFF_SECOND_STEP === 'otp') return startOtpChallenge(db, user, device);
  const enrolled = Boolean(user.totp_enabled_at && user.totp_secret_enc);
  const token = randomToken(32);
  const secret = enrolled ? null : newTotpSecret();
  const ttl = enrolled ? VERIFY_TTL_SECONDS : ENROLL_TTL_SECONDS;
  await db.query(`UPDATE staff_login_challenges SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [user.id]);
  await db.query(
    `INSERT INTO staff_login_challenges (user_id, token_hash, mode, pending_secret_enc, platform, device_name, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))`,
    [user.id, sha256Hex(token), enrolled ? 'VERIFY' : 'ENROLL', secret ? seal(secret) : null, device?.platform ?? null, device?.name?.slice(0, 80) ?? null, ttl],
  );
  const account = user.email ?? user.phone ?? 'staff';
  return {
    challenge: token,
    mode: enrolled ? 'verify' : 'enroll',
    expiresIn: ttl,
    ...(secret ? { enroll: { secretKey: base32Encode(secret).replace(/(.{4})/g, '$1 ').trim(), otpauthUrl: otpauthUrl(secret, account), account } } : {}),
  };
}

/**
 * The OTP second step (D-038): a 6-digit code by SMS to the staff phone (email when there is no phone), like customer
 * sign-in. 5 minutes, 5 tries, single use, stored only as an HMAC. While SMS is not set up (development), the code is
 * also returned on screen, exactly as for customers (devCodeVisible).
 */
async function startOtpChallenge(db: Db, user: UserRow, device?: DeviceInfo): Promise<StaffTwoFactorChallenge> {
  // At most 6 codes an hour per account, so someone who has a password cannot flood the phone with SMS.
  await consume(`staff-otp-send:${user.id}`, 6, 3600, 'Too many sign-in codes requested for this account. Try again in an hour.');
  const channel: OtpChannel = user.phone ? 'SMS' : 'EMAIL';
  const destination = (user.phone ?? user.email)!;
  const token = randomToken(32);
  const code = generateOtp();
  await db.query(`UPDATE staff_login_challenges SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [user.id]);
  const row = await one<{ id: string }>(
    db,
    `INSERT INTO staff_login_challenges (user_id, token_hash, mode, platform, device_name, expires_at)
     VALUES ($1, $2, 'OTP', $3, $4, now() + make_interval(secs => $5)) RETURNING id`,
    [user.id, sha256Hex(token), device?.platform ?? null, device?.name?.slice(0, 80) ?? null, VERIFY_TTL_SECONDS],
  );
  await db.query(`UPDATE staff_login_challenges SET code_hash = $2 WHERE id = $1`, [row!.id, otpHash(row!.id, code)]);
  try {
    if (channel === 'SMS') await sendOtpSms(destination, code);
    else await sendOtpEmail(destination, code, 'LOGIN');
  } catch {
    throw badRequest('OTP_DELIVERY_FAILED', 'We could not send the sign-in code. Please try again in a moment.');
  }
  return {
    challenge: token,
    mode: 'otp',
    expiresIn: VERIFY_TTL_SECONDS,
    sentTo: channel === 'SMS' ? maskPhone(destination) : maskEmail(destination),
    ...(devCodeVisible(channel) ? { devCode: code } : {}),
  };
}

/** Rotates an active OTP challenge to send a fresh code, enforcing the resend cooldown and per-account rate limit. */
export async function resendOtpChallenge(db: Db, c: ChallengeRow, user: UserRow): Promise<StaffTwoFactorChallenge> {
  if (c.mode !== 'OTP') throw badRequest('RESEND_NOT_SUPPORTED', 'A new code cannot be sent for authenticator sign-in.');
  const deviceInfo = c.platform ? { platform: c.platform as 'android' | 'ios' | 'web', name: c.device_name ?? undefined } : undefined;
  return startOtpChallenge(db, user, deviceInfo);
}

const otpHash = (challengeId: string, code: string) => hmacHex(config.OTP_PEPPER, `staff-otp:${challengeId}:${code}`);

/** The open challenge for a token, locked for update. Null when unknown, used or expired. */
export async function findChallenge(db: Db, token: string): Promise<ChallengeRow | null> {
  const c = await one<ChallengeRow>(db, `SELECT * FROM staff_login_challenges WHERE token_hash = $1 FOR UPDATE`, [sha256Hex(token)]);
  if (!c || c.used_at || c.expires_at.getTime() <= Date.now()) return null;
  return c;
}

/**
 * Checks a code for the challenge. Returns what matched, or null. On success the replay guard (last step) or the
 * backup code is consumed in the same transaction; on ENROLL the account's secret is set.
 */
export async function checkCode(db: Db, c: ChallengeRow, user: UserRow, code: string): Promise<'totp' | 'backup' | 'enrolled' | 'otp' | null> {
  const digits = code.replace(/\s/g, '');
  if (c.mode === 'OTP') {
    const hash = (c as ChallengeRow & { code_hash: string | null }).code_hash;
    return hash && /^\d{6}$/.test(digits) && safeEqual(otpHash(c.id, digits), hash) ? 'otp' : null;
  }
  if (c.mode === 'ENROLL') {
    if (!c.pending_secret_enc) return null;
    const step = verifyTotp(unseal(c.pending_secret_enc), digits, null);
    if (step === null) return null;
    await db.query(`UPDATE users SET totp_secret_enc = $2, totp_enabled_at = now(), totp_last_step = $3 WHERE id = $1`, [user.id, c.pending_secret_enc, step]);
    return 'enrolled';
  }
  if (/^\d{6}$/.test(digits)) {
    if (!user.totp_secret_enc) return null;
    const step = verifyTotp(unseal(user.totp_secret_enc), digits, user.totp_last_step === null ? null : Number(user.totp_last_step));
    if (step === null) return null;
    await db.query(`UPDATE users SET totp_last_step = $2 WHERE id = $1`, [user.id, step]);
    return 'totp';
  }
  const normalized = normalizeBackupCode(code);
  if (!/^[A-Z0-9]{8}$/.test(normalized)) return null;
  const hash = backupHash(user.id, normalized);
  const rows = await query<{ id: string; code_hash: string }>(db, `SELECT id, code_hash FROM staff_backup_codes WHERE user_id = $1 AND used_at IS NULL FOR UPDATE`, [user.id]);
  const hit = rows.find((r) => safeEqual(r.code_hash, hash));
  if (!hit) return null;
  await db.query(`UPDATE staff_backup_codes SET used_at = now() WHERE id = $1`, [hit.id]);
  return 'backup';
}

/** Replaces the account's backup codes with ten new ones; returns them (shown once, stored only as HMACs). */
export async function replaceBackupCodes(db: Db, userId: string): Promise<string[]> {
  const codes = newBackupCodes();
  await db.query(`DELETE FROM staff_backup_codes WHERE user_id = $1`, [userId]);
  for (const code of codes) await db.query(`INSERT INTO staff_backup_codes (user_id, code_hash) VALUES ($1, $2)`, [userId, backupHash(userId, code)]);
  return codes;
}

export async function backupCodesLeft(db: Db, userId: string): Promise<number> {
  const r = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM staff_backup_codes WHERE user_id = $1 AND used_at IS NULL`, [userId]);
  return r?.n ?? 0;
}

/** Turns two-step sign-in off for an account (lost phone; command line only) so the next sign-in sets it up again. */
export async function resetTwoFactor(db: Db, userId: string): Promise<void> {
  await db.query(`UPDATE users SET totp_secret_enc = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = $1`, [userId]);
  await db.query(`DELETE FROM staff_backup_codes WHERE user_id = $1`, [userId]);
  await db.query(`UPDATE staff_login_challenges SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [userId]);
}
