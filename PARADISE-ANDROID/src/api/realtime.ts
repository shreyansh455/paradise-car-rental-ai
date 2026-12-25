/**
 * Authenticated Socket.IO real-time synchronization for the Paradise Android/iOS app.
 *
 * - Authenticates with the in-memory access JWT via `handshake.auth.token`.
 * - Tracks live status: `'connected' | 'reconnecting' | 'offline'`.
 * - Reconnects on token rotation, network recovery (NetInfo), and app foregrounding (AppState).
 * - Treats every Socket.IO event strictly as an invalidation signal and refetches authoritative state via React Query.
 */
import NetInfo from '@react-native-community/netinfo';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { io, type Socket } from 'socket.io-client';
import { create } from 'zustand';
import { API_URL } from './client';
import { queryClient } from './queryClient';
import { refreshAccessToken, useSession } from '@/auth/session';
import type { RealtimeEvent } from '@shared/api-types';

export type RealtimeStatus = 'connected' | 'reconnecting' | 'offline';

export const useRealtimeState = create<{ status: RealtimeStatus }>(() => ({ status: 'offline' }));

const EVENTS: RealtimeEvent[] = [
  'booking:created',
  'booking:updated',
  'booking:cancelled',
  'refund:requested',
  'refund:updated',
  'refund:approved',
  'refund:rejected',
  'payment:updated',
  'inventory:updated',
  'notification:created',
];

function invalidateFor(event: RealtimeEvent | '__sync') {
  if (event === '__sync') {
    void queryClient.invalidateQueries({ queryKey: ['admin-badges'] });
    void queryClient.invalidateQueries({ queryKey: ['staff-bookings'] });
    void queryClient.invalidateQueries({ queryKey: ['staff-booking'] });
    void queryClient.invalidateQueries({ queryKey: ['refund-requests'] });
    void queryClient.invalidateQueries({ queryKey: ['bookings'] });
    void queryClient.invalidateQueries({ queryKey: ['booking'] });
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    void queryClient.invalidateQueries({ queryKey: ['fleet'] });
    void queryClient.invalidateQueries({ queryKey: ['analytics'] });
    return;
  }
  switch (event) {
    case 'booking:created':
    case 'booking:updated':
    case 'booking:cancelled':
      void queryClient.invalidateQueries({ queryKey: ['admin-badges'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-booking'] });
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['booking'] });
      void queryClient.invalidateQueries({ queryKey: ['fleet'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics'] });
      break;
    case 'refund:requested':
    case 'refund:updated':
    case 'refund:approved':
    case 'refund:rejected':
      void queryClient.invalidateQueries({ queryKey: ['admin-badges'] });
      void queryClient.invalidateQueries({ queryKey: ['refund-requests'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-booking'] });
      void queryClient.invalidateQueries({ queryKey: ['booking'] });
      void queryClient.invalidateQueries({ queryKey: ['payments'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics'] });
      break;
    case 'payment:updated':
      void queryClient.invalidateQueries({ queryKey: ['staff-bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-booking'] });
      void queryClient.invalidateQueries({ queryKey: ['booking'] });
      void queryClient.invalidateQueries({ queryKey: ['payments'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics'] });
      break;
    case 'inventory:updated':
      void queryClient.invalidateQueries({ queryKey: ['fleet'] });
      void queryClient.invalidateQueries({ queryKey: ['availability'] });
      break;
    case 'notification:created':
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      break;
  }
}

/** Mounted once inside RootLayout while a session is signed in. */
export function RealtimeSyncHost() {
  const status = useSession((s) => s.status);
  const accessToken = useSession((s) => s.accessToken);

  useEffect(() => {
    if (status !== 'signedIn' || !accessToken) {
      useRealtimeState.setState({ status: 'offline' });
      return;
    }

    let disposed = false;
    let refreshTried = false;
    let online = true;
    const pending = new Set<RealtimeEvent | '__sync'>();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const scheduleInvalidate = (ev: RealtimeEvent | '__sync') => {
      pending.add(ev);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const list = [...pending];
        pending.clear();
        if (list.includes('__sync')) invalidateFor('__sync');
        else list.forEach(invalidateFor);
      }, 150);
    };

    useRealtimeState.setState({ status: 'reconnecting' });
    const socket: Socket = io(API_URL, {
      path: '/socket.io',
      auth: { token: accessToken },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 15_000,
      timeout: 15_000,
    });

    socket.on('connect', () => {
      refreshTried = false;
      if (!disposed) {
        useRealtimeState.setState({ status: 'connected' });
        scheduleInvalidate('__sync');
      }
    });

    socket.on('disconnect', (reason) => {
      if (disposed) return;
      useRealtimeState.setState({ status: reason === 'io client disconnect' || !online ? 'offline' : 'reconnecting' });
    });

    socket.on('connect_error', (err) => {
      if (disposed) return;
      const code = err?.message ?? '';
      if ((code === 'TOKEN_EXPIRED' || code === 'SESSION_INVALID' || code === 'UNAUTHORIZED') && !refreshTried) {
        refreshTried = true;
        void refreshAccessToken().then((fresh) => {
          if (disposed || !fresh) {
            if (!disposed) useRealtimeState.setState({ status: 'offline' });
            return;
          }
          socket.auth = { token: fresh };
          socket.connect();
        });
        return;
      }
      useRealtimeState.setState({ status: online ? 'reconnecting' : 'offline' });
    });

    for (const ev of EVENTS) {
      socket.on(ev, () => scheduleInvalidate(ev));
    }

    const unsubNet = NetInfo.addEventListener((state) => {
      online = Boolean(state.isConnected && state.isInternetReachable !== false);
      if (!online) {
        useRealtimeState.setState({ status: 'offline' });
      } else if (!socket.connected) {
        useRealtimeState.setState({ status: 'reconnecting' });
        socket.connect();
      } else {
        scheduleInvalidate('__sync');
      }
    });

    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        if (!socket.connected && online) {
          useRealtimeState.setState({ status: 'reconnecting' });
          socket.connect();
        }
        scheduleInvalidate('__sync');
      }
    });

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      unsubNet();
      appSub.remove();
      socket.removeAllListeners();
      socket.disconnect();
      useRealtimeState.setState({ status: 'offline' });
    };
  }, [status, accessToken]);

  return null;
}
