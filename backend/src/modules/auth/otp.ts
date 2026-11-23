import { randomUUID } from 'node:crypto';
import { config } from '../../config.ts';
import { one, pool, tx, type Db } from '../../db/pool.ts';
import { badRequest, tooMany } from '../../lib/errors.ts';
import { consume } from '../../lib/rate-limit.ts';
import { networkOf } from '../../lib/http.ts';
import { generateOtp, hmacHex, safeEqual } from '../../lib/security.ts';
import { maskEmail, maskPhone, normalizeEmail, normalizePhone } from '../../lib/format.ts';
import { sendOtpEmail, sendOtpSms } from '../../integrations/messaging.ts';
import { log } from '../../lib/logger.ts';
import type { OtpChallenge, OtpChannel, OtpPurpose } from '../../../../shared/api-types.ts';

const OTP_TTL_SECONDS = 300;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_ATTEMPTS = 5;
const DAILY_WRONG_CODES = 15;

/** True only in development with printed (console) delivery for this channel. */
export function devCodeVisible(channel: OtpChannel): boolean {
  if (!config.devSignIn) return false;
  return channel === 'SMS' ? config.SMS_PROVIDER === 'console' : config.EMAIL_PROVIDER === 'console';
}

function codeHash(challengeId: string, code: string): string {
  return hmacHex(config.OTP_PEPPER, `${challengeId}:${code}`);
}

export function normalizeDestination(channel: OtpChannel, destination: string): string {
  if (channel === 'SMS') return normalizePhone(destination, 'destination');
  const email = normalizeEmail(destination);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw badRequest('INVALID_EMAIL', 'Enter a valid email address.', { destination: 'Enter a valid email address.' });
  return email;
}

/**
 * Creates a challenge and sends the code.
 * When `deliver` is false (e.g. a password reset for an unknown account), the challenge is created
 * but nothing is sent, so the response is identical and does not reveal whether an account exists.
 */
export async function requestOtp(input: { channel: OtpChannel; destination: string; purpose: OtpPurpose; ip: string; deliver: boolean }): Promise<OtpChallenge> {
  const { channel, destination, purpose, ip } = input;

  await consume(`otp:ip:${networkOf(ip)}`, 20, 3600, 'Too many verification codes requested from this network. Try again later.');
  // Development allows more codes per hour so the team can sign in and out while testing.
  await consume(`otp:dest:${destination}`, config.NODE_ENV === 'development' ? 30 : 5, 3600, 'Too many codes requested for this number or email. Try again in an hour.');
  // And per day, so a patient attacker cannot keep asking for fresh codes to guess (security review, 23 Nov).
  await consume(`otp:dest-day:${destination}`, config.NODE_ENV === 'development' ? 200 : 10, 86_400, 'Too many codes requested for this number or email today. Try again tomorrow.');

  const last = await one<{ created_at: Date }>(
    pool,
    `SELECT created_at FROM otp_challenges WHERE destination = $1 AND purpose = $2 ORDER BY created_at DESC LIMIT 1`,
    [destination, purpose],
  );
  if (last) {
    const wait = Math.ceil((last.created_at.getTime() + RESEND_COOLDOWN_SECONDS * 1000 - Date.now()) / 1000);
    if (wait > 0) throw tooMany(`Please wait ${wait} seconds before requesting another code.`, wait);
  }

  const id = randomUUID();
  const code = generateOtp();
  const expiresAt = new Date(Date.now() + OTP_TTL_SECONDS * 1000);
  // Earlier unused codes for the same destination and purpose stop working.
  await pool.query(`UPDATE otp_challenges SET consumed_at = now() WHERE destination = $1 AND purpose = $2 AND consumed_at IS NULL`, [destination, purpose]);
  await pool.query(
    `INSERT INTO otp_challenges (id, channel, destination, purpose, code_hash, delivered, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, channel, destination, purpose, codeHash(id, code), input.deliver, expiresAt],
  );

  if (input.deliver) {
    try {
      if (channel === 'SMS') await sendOtpSms(destination, code);
      else await sendOtpEmail(destination, code, purpose);
    } catch (err) {
      await pool.query('DELETE FROM otp_challenges WHERE id = $1', [id]);
      log.error('otp delivery failed', { err, channel });
      throw badRequest('OTP_DELIVERY_FAILED', 'We could not send the code. Please try again in a moment.');
    }
  }

  return {
    challengeId: id,
    expiresAt: expiresAt.toISOString(),
    resendAvailableAt: new Date(Date.now() + RESEND_COOLDOWN_SECONDS * 1000).toISOString(),
    maskedDestination: channel === 'SMS' ? maskPhone(destination) : maskEmail(destination),
    // Development only (see config.devSignIn): hand the code to the app so testers can sign in without SMS.
    // Never for password resets: a reset code in a response would let anyone who can reach the API take over an account.
    ...(devCodeVisible(channel) && input.deliver && input.purpose !== 'RESET_PASSWORD' ? { devCode: code } : {}),
  };
}

/**
 * Checks a code and consumes the challenge. Returns the verified destination.
 * Wrong codes count towards a limit of five; after that the challenge is dead.
 */
export async function verifyOtp(input: { challengeId: string; code: string; purpose: OtpPurpose; ip: string }): Promise<{ channel: OtpChannel; destination: string }> {
  await consume(`otp-verify:ip:${networkOf(input.ip)}`, 30, 600, 'Too many attempts. Please wait a few minutes.');
  // Own transaction so a wrong attempt is counted even though the caller's request then fails.
  const outcome = await tx(async (db: Db) => {
    const c = await one<{ id: string; channel: OtpChannel; destination: string; purpose: OtpPurpose; code_hash: string; attempts: number; delivered: boolean; expires_at: Date; consumed_at: Date | null }>(
      db,
      `SELECT * FROM otp_challenges WHERE id = $1 FOR UPDATE`,
      [input.challengeId],
    );
    if (!c || c.purpose !== input.purpose || c.consumed_at || c.expires_at.getTime() <= Date.now()) {
      return { error: { code: 'OTP_EXPIRED', message: 'This code has expired. Request a new one.' } } as const;
    }
    if (c.attempts >= MAX_ATTEMPTS) return { error: { code: 'OTP_LOCKED', message: 'Too many wrong attempts. Request a new code.' } } as const;
    // Wrong codes across all challenges for this number in the last 24 h: at most DAILY_WRONG_CODES, so guessing cannot
    // be spread over many fresh codes (5 codes an hour × 5 tries each would otherwise allow about 600 guesses a day).
    const wrongToday = await one<{ n: number }>(db, `SELECT COALESCE(sum(attempts), 0)::int AS n FROM otp_challenges WHERE destination = $1 AND created_at > now() - interval '24 hours'`, [c.destination]);
    if ((wrongToday?.n ?? 0) >= DAILY_WRONG_CODES) return { error: { code: 'OTP_LOCKED', message: 'Too many wrong codes for this number today. Try again tomorrow.' } } as const;

    const ok = c.delivered && /^\d{6}$/.test(input.code) && safeEqual(codeHash(c.id, input.code), c.code_hash);
    if (!ok) {
      await db.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = $1', [c.id]);
      const left = MAX_ATTEMPTS - c.attempts - 1;
      return left > 0
        ? ({ error: { code: 'OTP_INCORRECT', message: `Incorrect code. ${left} ${left === 1 ? 'attempt' : 'attempts'} left.` } } as const)
        : ({ error: { code: 'OTP_LOCKED', message: 'Too many wrong attempts. Request a new code.' } } as const);
    }
    await db.query('UPDATE otp_challenges SET consumed_at = now() WHERE id = $1', [c.id]);
    return { ok: { channel: c.channel, destination: c.destination } } as const;
  });
  if (!('ok' in outcome) || !outcome.ok) {
    const e = 'error' in outcome && outcome.error ? outcome.error : { code: 'OTP_EXPIRED', message: 'This code has expired. Request a new one.' };
    throw badRequest(e.code, e.message, { code: e.message });
  }
  return outcome.ok;
}
