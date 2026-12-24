/// <reference types="vite/client" />
/**
 * Web admin client for the central Paradise API.
 *
 * Security model (same as the public site's src/services/auth.ts, but a separate session):
 * - The short-lived access token lives only in memory.
 * - The refresh token is an HttpOnly, SameSite=Strict cookie (`paradise_admin_rt`) set by the API; page scripts
 *   cannot read it. Every request sends `X-Paradise-Client: web-admin`, which the API requires before using it.
 * - Nothing financial is stored in the browser: every figure is fetched from the API when a screen opens.
 */
import type { ApiErrorBody, AuthResponse, StaffLoginResponse, StaffTwoFactorChallenge, User } from '../../../shared/api-types';

export const API_URL: string =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') || `${window.location.protocol}//${window.location.hostname}:4000`;

/**
 * WebSocket origin for Socket.IO.
 * On Render static sites (`paradise-web`), `/v1/*` rewrites do not proxy WebSocket upgrades reliably, so connect
 * directly to the API origin via `VITE_WS_URL` (or default Render API origin when served from `*.onrender.com`).
 */
export const WS_URL: string =
  (import.meta.env.VITE_WS_URL as string | undefined)?.replace(/\/+$/, '') ||
  (typeof window !== 'undefined' && window.location.hostname.endsWith('.onrender.com')
    ? 'https://paradise-api-d9st.onrender.com'
    : API_URL);

export const getAccessToken = (): string | null => accessToken;

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
    public retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let restoring: Promise<User | null> | null = null;
const listeners = new Set<(u: User | null, reason?: 'expired') => void>();

/** The shell subscribes to learn when the session starts, changes or ends. */
export function onSession(fn: (u: User | null, reason?: 'expired') => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = (u: User | null, reason?: 'expired') => listeners.forEach((l) => l(u, reason));

const DEVICE = { platform: 'web' as const, name: 'Web admin' };

const REQUEST_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 45_000;
const RETRYABLE_GET_STATUSES = new Set([408, 429, 502, 503, 504]);

let lastRefreshOutcome: 'ok' | 'unauthenticated' | 'transient' = 'ok';

async function raw(method: string, path: string, body?: unknown, opts: { auth?: boolean; form?: FormData; timeoutMs?: number } = {}): Promise<Response> {
  const headers: Record<string, string> = { 'X-Paradise-Client': 'web-admin' };
  if (body !== undefined && !opts.form) headers['Content-Type'] = 'application/json';
  if (opts.auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? (opts.form ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: opts.form ?? (body === undefined ? undefined : JSON.stringify(body)),
      credentials: 'include',
      signal: controller.signal,
    });
  } catch {
    if (timedOut) {
      throw new ApiError(408, 'TIMEOUT', 'The Paradise server took too long to respond. Please try again.');
    }
    throw new ApiError(0, 'NETWORK', 'Could not reach the Paradise server. Check the connection and try again.');
  } finally {
    window.clearTimeout(timer);
  }
}

async function parse<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const retryAfter = Number(res.headers.get('Retry-After')) || undefined;
  const text = await res.text().catch(() => '');
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const e = (data as ApiErrorBody | null)?.error;
    const fallback =
      res.status === 429
        ? 'The server is waking up or busy right now. Please try again in a moment.'
        : res.status >= 502
          ? 'The Paradise server is temporarily unavailable. Please try again.'
          : 'Something went wrong. Please try again.';
    throw new ApiError(res.status, e?.code ?? (res.status === 429 ? 'RATE_LIMITED' : 'ERROR'), e?.message ?? fallback, e?.fields, retryAfter);
  }
  return data as T;
}

function startSession(res: AuthResponse): User {
  lastRefreshOutcome = 'ok';
  accessToken = res.tokens.accessToken;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void restoreSession(), Math.max(30, res.tokens.expiresIn - 60) * 1000);
  emit(res.user);
  return res.user;
}

function endSession(reason?: 'expired') {
  accessToken = null;
  clearTimeout(refreshTimer);
  emit(null, reason);
}

/** Restores the staff session from the HttpOnly cookie. Single-flight. */
export function restoreSession(): Promise<User | null> {
  const hadSession = accessToken !== null;
  restoring ??= raw('POST', '/v1/auth/refresh', {})
    .then((r) => parse<AuthResponse>(r))
    .then(startSession)
    .catch((err) => {
      if (err instanceof ApiError && err.status === 401) {
        lastRefreshOutcome = 'unauthenticated';
        endSession(hadSession ? 'expired' : undefined);
      } else {
        lastRefreshOutcome = 'transient';
      }
      return null;
    })
    .finally(() => {
      restoring = null;
    });
  return restoring;
}

/** Step 1 of 2 (D-036): the password. Answers with the two-step challenge, never a session. */
export async function signIn(identifier: string, password: string): Promise<StaffTwoFactorChallenge> {
  const res = await parse<StaffLoginResponse>(await raw('POST', '/v1/auth/staff/login', { identifier, password, device: DEVICE }));
  return res.twoFactor;
}

/**
 * Step 2 of 2: the code from the authenticator app, or a backup code. The session starts only when `begin` is called,
 * so a first set-up can show the backup codes before the panel opens.
 */
export async function verifyTwoFactor(challenge: string, code: string): Promise<{ user: User; backupCodes?: string[]; begin: () => User }> {
  const res = await parse<AuthResponse>(await raw('POST', '/v1/auth/staff/2fa/verify', { challenge, code }));
  return { user: res.user, backupCodes: res.backupCodes, begin: () => startSession(res) };
}

/** Rotates an active OTP challenge and sends a fresh 6-digit code. */
export async function resendTwoFactor(challenge: string): Promise<StaffTwoFactorChallenge> {
  const res = await parse<StaffLoginResponse>(await raw('POST', '/v1/auth/staff/2fa/resend', { challenge }));
  return res.twoFactor;
}

/** Ten new backup codes (the old ones stop working). Needs a current code from the app. */
export async function newBackupCodes(code: string): Promise<string[]> {
  return (await call<{ backupCodes: string[] }>('POST', '/v1/auth/staff/2fa/backup-codes', { code })).backupCodes;
}

export async function signOut(): Promise<void> {
  await raw('POST', '/v1/auth/logout', {}).catch(() => undefined);
  endSession();
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await call<void>('POST', '/v1/auth/password/change', { currentPassword, newPassword });
}

const waitMs = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** Authenticated call. Refreshes once on 401 and retries idempotent GETs briefly on 429/502/503/504 or wake timeouts. */
export async function call<T>(method: string, path: string, body?: unknown, form?: FormData): Promise<T> {
  const canRetryGet = method === 'GET' && !form;
  const maxAttempts = canRetryGet ? 3 : 1;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      let res = await raw(method, path, body, { auth: true, form });
      if (res.status === 401) {
        const refreshed = await restoreSession();
        if (refreshed) {
          res = await raw(method, path, body, { auth: true, form });
        } else if (lastRefreshOutcome === 'transient') {
          throw new ApiError(503, 'REFRESH_UNAVAILABLE', 'Connection interrupted while refreshing session. Please try again.');
        }
      }
      if (res.status === 401) endSession('expired');
      return await parse<T>(res);
    } catch (err) {
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      const retryable = canRetryGet && online && attempt < maxAttempts - 1 && err instanceof ApiError && RETRYABLE_GET_STATUSES.has(err.status);
      if (!retryable) throw err;
      const retryDelay = err.retryAfterSeconds ? Math.min(2500, err.retryAfterSeconds * 1000) : 500 * (attempt + 1);
      await waitMs(retryDelay);
    }
  }
  throw new ApiError(0, 'NETWORK', 'Could not reach the Paradise server. Check the connection and try again.');
}

export const get = <T>(path: string) => call<T>('GET', path);
export const post = <T>(path: string, body?: unknown) => call<T>('POST', path, body ?? {});
export const patch = <T>(path: string, body: unknown) => call<T>('PATCH', path, body);
export const del = <T>(path: string) => call<T>('DELETE', path);
export const upload = <T>(path: string, fields: Record<string, string>, file: File) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', file, file.name);
  return call<T>('POST', path, undefined, form);
};

/** Files behind auth (photos, receipts): fetched with the token, returned as an object URL. */
export async function fileUrl(path: string): Promise<string> {
  let res = await raw('GET', path, undefined, { auth: true });
  if (res.status === 401 && (await restoreSession())) res = await raw('GET', path, undefined, { auth: true });
  if (!res.ok) await parse(res);
  return URL.createObjectURL(await res.blob());
}

export const qs = (params: Record<string, string | number | null | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : '';
};
