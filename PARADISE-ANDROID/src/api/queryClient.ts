import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query';
import { AppState, Platform } from 'react-native';
import { ApiError } from './client';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 24 * 60 * 60_000,
      // Retry network blips and server errors, never client errors (4xx).
      retry: (count, err) => count < 2 && (!(err instanceof ApiError) || err.isNetwork || err.status >= 500),
      retryDelay: (n) => Math.min(1000 * 2 ** n, 8000),
      networkMode: 'offlineFirst',
    },
    mutations: { retry: false, networkMode: 'online' },
  },
});

/** Only public catalogue data is written to disk for offline browsing; bookings and personal data stay in memory. */
const PERSISTABLE = new Set(['config', 'home', 'vehicles', 'vehicle', 'availability']);

export const persister = createAsyncStoragePersister({ storage: AsyncStorage, key: 'paradise.query-cache', throttleTime: 2000 });

export const persistOptions = {
  persister,
  maxAge: 7 * 24 * 60 * 60_000,
  buster: 'v1',
  dehydrateOptions: {
    shouldDehydrateQuery: (q: { queryKey: readonly unknown[]; state: { status: string } }) => q.state.status === 'success' && PERSISTABLE.has(String(q.queryKey[0])),
  },
};

onlineManager.setEventListener((setOnline) =>
  NetInfo.addEventListener((s) => setOnline(Boolean(s.isConnected) && s.isInternetReachable !== false)),
);

focusManager.setEventListener((handleFocus) => {
  const sub = AppState.addEventListener('change', (state) => {
    if (Platform.OS !== 'web') handleFocus(state === 'active');
  });
  return () => sub.remove();
});
