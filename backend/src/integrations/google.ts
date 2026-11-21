/**
 * Verifies Google ID tokens (Sign in with Google on the website, Android and iOS).
 * The token's signature is checked against Google's published keys; issuer, audience (our OAuth client ids)
 * and expiry are enforced. No Google SDK is needed.
 */
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import { config } from '../config.ts';
import { AppError } from '../lib/errors.ts';
import { log } from '../lib/logger.ts';

const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

export interface GoogleIdentity {
  /** Stable Google account id. */
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
}

/** Returns the identity, or null when the token is not a valid Google ID token for this app. */
export async function verifyGoogleIdToken(idToken: string): Promise<GoogleIdentity | null> {
  jwks ??= createRemoteJWKSet(new URL(config.GOOGLE_JWKS_URL), { timeoutDuration: 5000, cooldownDuration: 30_000, cacheMaxAge: 6 * 60 * 60 * 1000 });
  try {
    const { payload } = await jwtVerify(idToken, jwks, {
      issuer: ISSUERS,
      audience: config.googleClientIds,
      algorithms: ['RS256'],
      clockTolerance: 30,
      requiredClaims: ['sub', 'exp', 'iat'],
    });
    if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') return null;
    const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim().slice(0, 80) : null;
    return {
      sub: payload.sub,
      email: payload.email.trim().toLowerCase(),
      emailVerified: payload.email_verified === true || payload.email_verified === 'true',
      name,
    };
  } catch (err) {
    // Google's key server unreachable: not the user's fault, so do not report "invalid token".
    if (err instanceof errors.JWKSTimeout || !(err instanceof errors.JOSEError)) {
      log.error('google key fetch failed', { err });
      throw new AppError(503, 'GOOGLE_UNAVAILABLE', 'Google sign-in is not reachable right now. Try again, or use your phone number.');
    }
    return null;
  }
}
