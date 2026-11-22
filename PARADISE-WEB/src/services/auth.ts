/// <reference types="vite/client" />
/**
 * Website sign-in against the central Paradise API (backend/).
 *
 * Security model:
 * - The short-lived access token lives only in memory (never in localStorage).
 * - The refresh token is an HttpOnly, SameSite=Strict cookie set by the API; page scripts cannot read it.
 *   Every request sends `X-Paradise-Client: web`, which the API requires before it uses that cookie.
 * - On page load the session is restored by asking the API to refresh (cookie), so a reload keeps you signed in.
 */
import type { ApiErrorBody, AuthResponse, OtpChallenge, PublicConfig, User as ApiUser } from '../../../shared/api-types';
import type { User } from '../types';

export const API_URL: string =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') || `${window.location.protocol}//${window.location.hostname}:4000`;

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
let restoring: Promise<ApiUser | null> | null = null;
let configPromise: Promise<PublicConfig> | null = null;

const DEVICE = { platform: 'web' as const, name: 'Web browser' };

async function call<T>(method: string, path: string, body?: unknown, withAuth = false): Promise<T> {
  const headers: Record<string, string> = { 'X-Paradise-Client': 'web' };
  // A FormData body (file upload) is sent as multipart: the browser sets the Content-Type with its boundary.
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (withAuth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { method, headers, body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body), credentials: 'include' });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Could not reach Paradise. Check your internet connection and try again.');
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const e = (data as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, e?.code ?? 'ERROR', e?.message ?? 'Something went wrong. Please try again.', e?.fields, Number(res.headers.get('Retry-After')) || undefined);
  }
  return data as T;
}

/** Authenticated call; refreshes the session once if the access token has expired. Used by services/rental.ts too. */
export async function authed<T>(method: string, path: string, body?: unknown): Promise<T> {
  try {
    return await call<T>(method, path, body, true);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && (await restoreSession())) return call<T>(method, path, body, true);
    throw err;
  }
}

/** Authenticated multipart upload (e.g. a document photo): Bearer token, `X-Paradise-Client: web`, cookies included. */
export const authedUpload = <T>(path: string, form: FormData) => authed<T>('POST', path, form);

/** Public call (no sign-in needed), with the same error handling. */
export const publicCall = <T>(method: string, path: string, body?: unknown) => call<T>(method, path, body);

// Bumped on sign-out: a refresh that was already in flight must not put a session back afterwards.
let generation = 0;

function startSession(res: AuthResponse): ApiUser {
  accessToken = res.tokens.accessToken;
  clearTimeout(refreshTimer);
  // Refresh a minute before the access token expires.
  refreshTimer = setTimeout(() => void restoreSession(), Math.max(30, res.tokens.expiresIn - 60) * 1000);
  return res.user;
}

function endSession() {
  accessToken = null;
  clearTimeout(refreshTimer);
}

/** Restores the session from the HttpOnly cookie. Returns null when signed out. Single-flight. */
export function restoreSession(): Promise<ApiUser | null> {
  const gen = generation;
  restoring ??= call<AuthResponse>('POST', '/v1/auth/refresh', {})
    .then((res) => (gen === generation ? startSession(res) : null))
    .catch((err) => {
      if (err instanceof ApiError && err.status === 401) endSession();
      return null;
    })
    .finally(() => {
      restoring = null;
    });
  return restoring;
}

export function getConfig(): Promise<PublicConfig> {
  configPromise ??= call<PublicConfig>('GET', '/v1/config').catch((err) => {
    configPromise = null;
    throw err;
  });
  return configPromise;
}

export type CodePurpose = 'LOGIN' | 'RESET_PASSWORD' | 'VERIFY_CONTACT';

export const requestCode = (channel: 'SMS' | 'EMAIL', destination: string, purpose: CodePurpose) =>
  call<OtpChallenge>('POST', '/v1/auth/otp/request', { channel, destination, purpose });

export const signInWithCode = async (challengeId: string, code: string) =>
  { const res = await call<AuthResponse>('POST', '/v1/auth/otp/verify', { challengeId, code, device: DEVICE }); return { user: startSession(res), isNewUser: res.isNewUser }; };

export const signInWithPassword = async (identifier: string, password: string) =>
  { const res = await call<AuthResponse>('POST', '/v1/auth/login', { identifier, password, device: DEVICE }); return { user: startSession(res), isNewUser: false }; };

export const signInWithGoogle = async (idToken: string) =>
  { const res = await call<AuthResponse>('POST', '/v1/auth/google', { idToken, device: DEVICE }); return { user: startSession(res), isNewUser: res.isNewUser }; };

export const register = async (input: { name: string; email: string; password: string; challengeId: string; code: string }) =>
  { const res = await call<AuthResponse>('POST', '/v1/auth/register', { ...input, device: DEVICE }); return { user: startSession(res), isNewUser: true }; };

export const resetPassword = (challengeId: string, code: string, newPassword: string) =>
  call<void>('POST', '/v1/auth/password/reset', { challengeId, code, newPassword });

export const updateProfile = (patch: { name?: string; email?: string | null }) => authed<ApiUser>('PATCH', '/v1/me', patch);

export async function signOut(): Promise<void> {
  generation += 1;
  endSession();
  // Let a refresh already on its way finish first, so the logout below revokes the session it may have rotated.
  await restoring?.catch(() => null);
  try {
    await call<void>('POST', '/v1/auth/logout', {});
  } finally {
    endSession();
  }
}

/** Maps the API's user to the website's existing User shape, so the rest of the site keeps working. */
export function toSiteUser(u: ApiUser): User {
  return {
    id: u.id,
    name: u.name ?? '',
    email: u.email ?? '',
    phone: u.phone ? u.phone.replace(/^\+91/, '') : '',
    role: u.role === 'ADMIN' ? 'ADMIN' : 'USER',
    isVerified: u.phoneVerified || u.emailVerified,
    address: u.address ?? undefined,
    status: 'ACTIVE',
    createdAt: Date.parse(u.createdAt),
  };
}

// ---- Google Identity Services (loaded only when Google sign-in is configured) ----------------------

interface GoogleIdApi {
  initialize(o: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: 'popup'; auto_select?: boolean; use_fedcm_for_button?: boolean }): void;
  renderButton(el: HTMLElement, o: Record<string, unknown>): void;
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdApi } };
  }
}

let gsiLoading: Promise<GoogleIdApi> | null = null;
export function loadGoogleIdentity(): Promise<GoogleIdApi> {
  gsiLoading ??= new Promise<GoogleIdApi>((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve(window.google.accounts.id);
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => (window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error('Google sign-in failed to load.')));
    s.onerror = () => {
      gsiLoading = null;
      reject(new Error('Google sign-in failed to load.'));
    };
    document.head.appendChild(s);
  });
  return gsiLoading;
}
