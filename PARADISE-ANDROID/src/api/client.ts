import Constants from 'expo-constants';
import type { ApiErrorBody } from '@shared/api-types';

export const API_URL: string = (Constants.expoConfig?.extra?.apiUrl as string | undefined) ?? 'http://10.0.2.2:4000';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}, requestId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.requestId = requestId;
  }

  get isNetwork() {
    return this.code === 'NETWORK' || this.code === 'TIMEOUT';
  }
}

/** Implemented by the session store; kept as an interface so the client has no circular import. */
export interface TokenProvider {
  getAccessToken(): string | null;
  /** Returns a fresh access token, or null if the session has ended. */
  refreshAccessToken(): Promise<string | null>;
  /** True when signed in but no access token is held yet (e.g. the app started offline). */
  needsToken(): boolean;
}

let tokenProvider: TokenProvider | null = null;
export function setTokenProvider(p: TokenProvider) {
  tokenProvider = p;
}

export interface RequestOptions {
  body?: unknown;
  form?: FormData;
  /** Send the access token if signed in (default true). */
  auth?: boolean;
  timeoutMs?: number;
  /** Return response text instead of JSON. */
  text?: boolean;
  headers?: Record<string, string>;
}

/**
 * File uploads go through React Native's XMLHttpRequest. Expo SDK 58 replaces the global `fetch`
 * with a standards-based one that rejects React Native file parts ({ uri, name, type }) with
 * "Unsupported FormDataPart implementation"; XMLHttpRequest still streams them from disk natively.
 */
function sendForm(method: string, url: string, headers: Record<string, string>, form: FormData, timeoutMs: number): Promise<Response> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.timeout = timeoutMs;
    xhr.onload = () => {
      const contentType = xhr.getResponseHeader('content-type') ?? 'application/json';
      resolve(new Response(xhr.status === 204 ? null : xhr.responseText, { status: xhr.status, headers: { 'content-type': contentType } }));
    };
    xhr.onerror = () => reject(new TypeError('Network request failed'));
    xhr.ontimeout = () => reject(Object.assign(new Error('Upload timed out'), { name: 'AbortError' }));
    xhr.send(form);
  });
}

/**
 * Free cloud servers sleep after about 15 minutes without traffic and need up to a minute to wake, longer than a
 * request's normal timeout. After a quiet spell, requests first wait for one shared wake-up call (/health, up to
 * 75 s) instead of failing; while the server is in regular contact this costs nothing.
 */
const QUIET_MS = 10 * 60_000;
const WAKE_TIMEOUT_MS = 75_000;
let lastContact = 0;
let waking: Promise<void> | null = null;

function ensureAwake(): Promise<void> {
  if (Date.now() - lastContact < QUIET_MS) return Promise.resolve();
  waking ??= (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WAKE_TIMEOUT_MS);
    try {
      const res = await fetch(`${API_URL}/health`, { signal: controller.signal });
      if (res.status < 500) lastContact = Date.now();
    } catch {
      /* offline or still asleep: the real request reports the error */
    } finally {
      clearTimeout(timer);
      waking = null;
    }
  })();
  return waking;
}

async function send(method: string, path: string, opts: RequestOptions, token: string | null): Promise<Response> {
  await ensureAwake();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20_000);
  const headers: Record<string, string> = { Accept: opts.text ? 'text/html' : 'application/json', ...opts.headers };
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: string | FormData | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  try {
    const res = opts.form
      ? await sendForm(method, `${API_URL}${path}`, headers, opts.form, opts.timeoutMs ?? 20_000)
      : await fetch(`${API_URL}${path}`, { method, headers, body, signal: controller.signal });
    if (res.status < 500) lastContact = Date.now();
    return res;
  } catch (err) {
    // Development builds: show the real cause in the Metro log (production keeps the friendly message only).
    if (__DEV__) console.warn(`[network] ${method} ${path} failed: ${String(err)}`);
    if ((err as Error).name === 'AbortError') throw new ApiError(0, 'TIMEOUT', 'The server took too long to respond. Check your connection and try again.');
    // Only genuine connection failures say "offline"; anything else (e.g. the request could not be built) says so honestly.
    const e = err as Error;
    if (e instanceof TypeError || e.name === 'FetchError' || /network|connect|resolve|unreachable|offline|socket|ssl|timed? ?out/i.test(e.message ?? '')) {
      throw new ApiError(0, 'NETWORK', 'You appear to be offline. Check your connection and try again.');
    }
    throw new ApiError(0, 'CLIENT', 'The app could not send this request. Please try again, and update the app if it keeps happening.');
  } finally {
    clearTimeout(timer);
  }
}

async function toError(res: Response): Promise<ApiError> {
  let parsed: ApiErrorBody | null = null;
  try {
    parsed = (await res.json()) as ApiErrorBody;
  } catch {
    /* non-JSON error */
  }
  const e = parsed?.error;
  if (e) return new ApiError(res.status, e.code, e.message, e.fields ?? {}, e.requestId);
  if (res.status >= 500) return new ApiError(res.status, 'SERVER', 'Our servers are having trouble. Please try again shortly.');
  return new ApiError(res.status, 'HTTP_' + res.status, 'Something went wrong. Please try again.');
}

export async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const useAuth = opts.auth !== false;
  let token = useAuth ? (tokenProvider?.getAccessToken() ?? null) : null;
  if (useAuth && !token && tokenProvider?.needsToken()) token = await tokenProvider.refreshAccessToken();
  let res = await send(method, path, opts, token);

  // Expired access token: refresh once (shared by concurrent requests) and retry.
  if (res.status === 401 && useAuth && token && tokenProvider) {
    const err = await toError(res);
    if (err.code === 'TOKEN_EXPIRED' || err.code === 'TOKEN_INVALID' || err.code === 'SESSION_INVALID') {
      token = await tokenProvider.refreshAccessToken();
      if (!token) throw new ApiError(401, 'SESSION_ENDED', 'Your session has ended. Please sign in again.');
      res = await send(method, path, opts, token);
    } else {
      throw err;
    }
  }
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  if (opts.text) return (await res.text()) as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, opts?: RequestOptions) => request<T>('GET', path, opts),
  post: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('POST', path, { ...opts, body }),
  patch: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('PATCH', path, { ...opts, body }),
  put: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('PUT', path, { ...opts, body }),
  del: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('DELETE', path, { ...opts, body }),
  upload: <T>(path: string, form: FormData, opts?: RequestOptions) => request<T>('POST', path, { ...opts, form, timeoutMs: 60_000 }),
};

/** Human message for any thrown value. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return 'Something went wrong. Please try again.';
}
