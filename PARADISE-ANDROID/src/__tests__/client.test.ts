/// <reference types="jest" />
import { api, ApiError, setTokenProvider } from '@/api/client';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { apiUrl: 'https://api.test' } } } }));

const json = (status: number, body: unknown) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) } as Response);

/** Resolves with the error a request rejects with; fails the test if the request succeeds. */
const rejection = (request: Promise<unknown>) =>
  request.then(
    () => { throw new Error('expected the request to fail'); },
    (e: unknown) => e as ApiError,
  );

describe('API client: sleeping server', () => {
  it('first wakes the server with one shared /health call, then sends requests normally', async () => {
    setTokenProvider({ getAccessToken: () => null, needsToken: () => false, refreshAccessToken: async () => null });
    global.fetch = jest.fn(async (url: string) => {
      if (url.endsWith('/health')) await new Promise((r) => setTimeout(r, 30)); // waking up
      return json(200, { ok: true });
    }) as jest.Mock;
    await Promise.all([api.get('/v1/home', { auth: false }), api.get('/v1/vehicles', { auth: false })]);
    await api.get('/v1/config', { auth: false });
    const urls = (global.fetch as jest.Mock).mock.calls.map((c) => c[0]);
    expect(urls[0]).toBe('https://api.test/health');
    expect(urls.filter((u) => u.endsWith('/health'))).toHaveLength(1);
    expect(urls.slice(1)).toEqual(expect.arrayContaining(['https://api.test/v1/home', 'https://api.test/v1/vehicles', 'https://api.test/v1/config']));
  });
});

describe('API client', () => {
  let token = 'expired';
  let refreshes = 0;

  beforeEach(() => {
    token = 'expired';
    refreshes = 0;
    setTokenProvider({
      getAccessToken: () => token,
      needsToken: () => false,
      refreshAccessToken: async () => {
        refreshes += 1;
        await new Promise((r) => setTimeout(r, 10));
        token = 'fresh';
        return token;
      },
    });
  });

  it('refreshes an expired access token once and retries the request', async () => {
    global.fetch = jest.fn((_url, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>).Authorization;
      return auth === 'Bearer fresh' ? json(200, { ok: true }) : json(401, { error: { code: 'TOKEN_EXPIRED', message: 'Access token expired.' } });
    }) as jest.Mock;
    await expect(api.get('/v1/me')).resolves.toEqual({ ok: true });
    expect(refreshes).toBe(1);
    expect((global.fetch as jest.Mock).mock.calls.map((c) => c[0])).toContain('https://api.test/v1/me');
  });

  it('turns API error bodies into typed errors with field messages', async () => {
    global.fetch = jest.fn(() => json(400, { error: { code: 'VALIDATION_FAILED', message: 'Enter a valid email address.', fields: { email: 'Enter a valid email address.' } } })) as jest.Mock;
    const err = await rejection(api.post('/v1/auth/register', {}));
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(err.fields.email).toBe('Enter a valid email address.');
  });

  it('reports network failures as offline errors', async () => {
    global.fetch = jest.fn(() => Promise.reject(new TypeError('Network request failed'))) as jest.Mock;
    const err = await rejection(api.get('/v1/home'));
    expect(err).toBeInstanceOf(ApiError);
    expect(err.isNetwork).toBe(true);
  });

  it('never sends the token to public endpoints marked auth: false', async () => {
    global.fetch = jest.fn(() => json(200, {})) as jest.Mock;
    await api.get('/v1/config', { auth: false });
    const headers = (global.fetch as jest.Mock).mock.calls[0][1].headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it('gives a clear message when the session cannot be refreshed', async () => {
    setTokenProvider({ getAccessToken: () => 'expired', needsToken: () => false, refreshAccessToken: async () => null });
    global.fetch = jest.fn(() => json(401, { error: { code: 'TOKEN_EXPIRED', message: 'Access token expired.' } })) as jest.Mock;
    const err = await rejection(api.get('/v1/me'));
    expect(err.code).toBe('SESSION_ENDED');
  });
});
