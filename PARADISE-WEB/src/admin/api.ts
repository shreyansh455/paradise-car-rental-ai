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

async function raw(method: string, path: string, body?: unknown, opts: { auth?: boolean; form?: FormData } = {}): Promise<Response> {
  const headers: Record<string, string> = { 'X-Paradise-Client': 'web-admin' };
  if (body !== undefined && !opts.form) headers['Content-Type'] = 'application/json';
  if (opts.auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  try {
    return await fetch(`${API_URL}${path}`, { method, headers, body: opts.form ?? (body === undefined ? undefined : JSON.stringify(body)), credentials: 'include' });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Could not reach the Paradise server. Check the connection and try again.');
  }
}

async function parse<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const e = (data as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, e?.code ?? 'ERROR', e?.message ?? 'Something went wrong. Please try again.', e?.fields, Number(res.headers.get('Retry-After')) || undefined);
  }
  return data as T;
}

function startSession(res: AuthResponse): User {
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
      if (err instanceof ApiError && err.status === 401) endSession(hadSession ? 'expired' : undefined);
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

/** Authenticated call. On an expired access token, refreshes once and retries. */
export async function call<T>(method: string, path: string, body?: unknown, form?: FormData): Promise<T> {
  let res = await raw(method, path, body, { auth: true, form });
  if (res.status === 401 && (await restoreSession())) res = await raw(method, path, body, { auth: true, form });
  if (res.status === 401) endSession('expired');
  return parse<T>(res);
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
