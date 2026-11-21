import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import * as Device from 'expo-device';
import { create } from 'zustand';
import { api, ApiError, request, setTokenProvider } from '@/api/client';
import type { AuthResponse, DeviceInfo, User } from '@shared/api-types';

/**
 * Session state.
 * - The refresh token and a copy of the user profile live in the platform keystore (Android Keystore /
 *   iOS Keychain) via SecureStore, readable only while the device is unlocked, never backed up.
 * - The short-lived access token is kept in memory only.
 */
const REFRESH_KEY = 'paradise.refreshToken';
const USER_KEY = 'paradise.user';
const secureOpts: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export type SessionStatus = 'booting' | 'signedOut' | 'locked' | 'signedIn';

interface SessionState {
  status: SessionStatus;
  user: User | null;
  accessToken: string | null;
  bootstrap: (opts: { biometricLock: boolean }) => Promise<void>;
  completeSignIn: (res: AuthResponse) => Promise<void>;
  unlock: () => Promise<void>;
  setUser: (u: User) => void;
  signOut: (opts?: { remote?: boolean }) => Promise<void>;
}

export const deviceInfo = (): DeviceInfo => ({ platform: Platform.OS === 'ios' ? 'ios' : 'android', name: Device.modelName ?? undefined });

let refreshing: Promise<string | null> | null = null;
const signOutListeners = new Set<() => void>();
export const onSignedOut = (fn: () => void) => {
  signOutListeners.add(fn);
  return () => {
    signOutListeners.delete(fn);
  };
};

async function persist(res: AuthResponse) {
  // Write the new refresh token before using it, so a crash never leaves us with a rotated-away token.
  // The API always returns it to apps (only website requests get it as a cookie instead).
  if (!res.tokens.refreshToken) throw new Error('The server did not return a session token.');
  await SecureStore.setItemAsync(REFRESH_KEY, res.tokens.refreshToken, secureOpts);
  await SecureStore.setItemAsync(USER_KEY, JSON.stringify(res.user), secureOpts);
}

async function clearStored() {
  await SecureStore.deleteItemAsync(REFRESH_KEY, secureOpts).catch(() => undefined);
  await SecureStore.deleteItemAsync(USER_KEY, secureOpts).catch(() => undefined);
}

export const useSession = create<SessionState>()((set, get) => ({
  status: 'booting',
  user: null,
  accessToken: null,

  bootstrap: async ({ biometricLock }) => {
    const refresh = await SecureStore.getItemAsync(REFRESH_KEY, secureOpts).catch(() => null);
    if (!refresh) return set({ status: 'signedOut', user: null, accessToken: null });
    const cached = await SecureStore.getItemAsync(USER_KEY, secureOpts).catch(() => null);
    const user = cached ? (JSON.parse(cached) as User) : null;
    if (biometricLock) return set({ status: 'locked', user, accessToken: null });
    await get().unlock();
  },

  unlock: async () => {
    const token = await refreshAccessToken();
    if (token) return;
    // Offline: keep the cached profile so the app opens; requests retry once the network is back.
    const stillHasToken = await SecureStore.getItemAsync(REFRESH_KEY, secureOpts).catch(() => null);
    if (stillHasToken) {
      const cached = await SecureStore.getItemAsync(USER_KEY, secureOpts).catch(() => null);
      set({ status: 'signedIn', user: cached ? (JSON.parse(cached) as User) : get().user });
    }
  },

  completeSignIn: async (res) => {
    await persist(res);
    set({ status: 'signedIn', user: res.user, accessToken: res.tokens.accessToken });
  },

  setUser: (user) => {
    set({ user });
    void SecureStore.setItemAsync(USER_KEY, JSON.stringify(user), secureOpts);
  },

  signOut: async ({ remote = true } = {}) => {
    const refresh = await SecureStore.getItemAsync(REFRESH_KEY, secureOpts).catch(() => null);
    if (remote && refresh) await api.post('/v1/auth/logout', { refreshToken: refresh }, { auth: false }).catch(() => undefined);
    await clearStored();
    set({ status: 'signedOut', user: null, accessToken: null });
    signOutListeners.forEach((fn) => fn());
  },
}));

/**
 * Single-flight refresh: concurrent 401s share one rotation, so the server never sees
 * the same refresh token twice (which it would treat as theft).
 */
export function refreshAccessToken(): Promise<string | null> {
  refreshing ??= (async () => {
    try {
      const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY, secureOpts);
      if (!refreshToken) {
        await useSession.getState().signOut({ remote: false });
        return null;
      }
      const res = await request<AuthResponse>('POST', '/v1/auth/refresh', { body: { refreshToken }, auth: false });
      await persist(res);
      useSession.setState({ status: 'signedIn', user: res.user, accessToken: res.tokens.accessToken });
      return res.tokens.accessToken;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await useSession.getState().signOut({ remote: false });
      }
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

setTokenProvider({
  getAccessToken: () => useSession.getState().accessToken,
  refreshAccessToken,
  needsToken: () => {
    const s = useSession.getState();
    return s.status === 'signedIn' && !s.accessToken;
  },
});
