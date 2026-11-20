import { SignJWT, importPKCS8 } from 'jose';
import { config } from '../config.ts';
import { log } from '../lib/logger.ts';

/**
 * Firebase Cloud Messaging HTTP v1 sender.
 * Authenticates with a service account (OAuth2 JWT bearer grant) and sends to device tokens.
 * FCM also delivers to iOS when an APNs key is uploaded to the Firebase project.
 */

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

let account: ServiceAccount | null | undefined;
let accessToken: { value: string; expiresAt: number } | null = null;

function loadAccount(): ServiceAccount | null {
  if (account !== undefined) return account;
  const raw = config.FCM_SERVICE_ACCOUNT_JSON;
  if (!raw) return (account = null);
  try {
    const json = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(json) as ServiceAccount;
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) throw new Error('missing fields');
    return (account = parsed);
  } catch (err) {
    log.error('FCM_SERVICE_ACCOUNT_JSON is invalid; push notifications disabled', { err });
    return (account = null);
  }
}

export function pushEnabled(): boolean {
  return loadAccount() !== null;
}

async function getAccessToken(sa: ServiceAccount): Promise<string> {
  if (accessToken && accessToken.expiresAt - 60_000 > Date.now()) return accessToken.value;
  const key = await importPKCS8(sa.private_key, 'RS256');
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(sa.client_email)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`FCM auth failed: ${res.status}`);
  const body = (await res.json()) as { access_token: string; expires_in: number };
  accessToken = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  return body.access_token;
}

export type PushResult = 'sent' | 'invalid-token' | 'failed' | 'disabled';

export async function sendPush(token: string, msg: { title: string; body: string; link?: string | null; type: string }): Promise<PushResult> {
  const sa = loadAccount();
  if (!sa) return 'disabled';
  try {
    const bearer = await getAccessToken(sa);
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: msg.title, body: msg.body },
          data: { type: msg.type, link: msg.link ?? '' },
          android: { priority: 'HIGH', notification: { channel_id: 'bookings' } },
          apns: { payload: { aps: { sound: 'default' } } },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return 'sent';
    const text = await res.text();
    if (res.status === 404 || text.includes('UNREGISTERED') || text.includes('INVALID_ARGUMENT')) return 'invalid-token';
    log.warn('fcm send failed', { status: res.status, body: text.slice(0, 300) });
    return 'failed';
  } catch (err) {
    log.warn('fcm send error', { err });
    return 'failed';
  }
}
