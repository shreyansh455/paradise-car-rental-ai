/**
 * Authenticated Socket.IO real-time client for the Paradise Web Admin Panel.
 *
 * - Authenticates with the short-lived in-memory access token via `handshake.auth.token`.
 * - Tracks live connection status: `'connected' | 'reconnecting' | 'offline'`.
 * - Refreshes token automatically once if the server rejects with an expired token.
 * - Disconnects cleanly on sign-out and reconnects on session rotation / network recovery / tab focus.
 * - Events are invalidation signals only: screens always refetch authoritative records from the REST API.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { RealtimeEvent, RealtimeEventPayload } from '../../../shared/api-types';
import { WS_URL, getAccessToken, onSession, restoreSession } from './api';

export type RealtimeStatus = 'connected' | 'reconnecting' | 'offline';

type Listener = (event: RealtimeEvent | '__sync', payload?: RealtimeEventPayload) => void;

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

let socket: Socket | null = null;
let status: RealtimeStatus = 'offline';
let currentToken: string | null = null;
let refreshTried = false;
let initialized = false;
let wasDisconnected = false;
let hiddenAt = 0;
const statusSubs = new Set<() => void>();
const eventSubs = new Set<Listener>();

function setStatus(next: RealtimeStatus) {
  if (status === next) return;
  status = next;
  statusSubs.forEach((cb) => cb());
}

function notifyListeners(event: RealtimeEvent | '__sync', payload?: RealtimeEventPayload) {
  eventSubs.forEach((cb) => cb(event, payload));
}

function disconnect() {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
  currentToken = null;
  refreshTried = false;
  wasDisconnected = false;
  setStatus('offline');
}

function connect(token: string) {
  if (socket && currentToken === token) {
    if (!socket.connected && typeof navigator !== 'undefined' && navigator.onLine !== false) {
      setStatus('reconnecting');
      socket.connect();
    }
    return;
  }
  if (socket) {
    socket.auth = { token };
    currentToken = token;
    if (!socket.connected) {
      setStatus('reconnecting');
      socket.connect();
    }
    return;
  }

  currentToken = token;
  setStatus('reconnecting');
  socket = io(WS_URL, {
    path: '/socket.io',
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1500,
    reconnectionDelayMax: 15_000,
    timeout: 15_000,
  });

  socket.on('connect', () => {
    refreshTried = false;
    setStatus('connected');
    // Only resync screens when recovering from a real drop; initial post-login mount already loads fresh data.
    if (wasDisconnected) {
      wasDisconnected = false;
      notifyListeners('__sync');
    }
  });

  socket.on('disconnect', (reason) => {
    if (reason === 'io client disconnect') {
      wasDisconnected = false;
      setStatus('offline');
    } else {
      wasDisconnected = true;
      setStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting');
    }
  });

  socket.on('connect_error', (err) => {
    wasDisconnected = true;
    const code = err?.message ?? '';
    if ((code === 'TOKEN_EXPIRED' || code === 'SESSION_INVALID' || code === 'UNAUTHORIZED') && !refreshTried) {
      refreshTried = true;
      void restoreSession().then((u) => {
        const fresh = u ? getAccessToken() : null;
        if (fresh && socket) {
          socket.auth = { token: fresh };
          currentToken = fresh;
          socket.connect();
        } else {
          setStatus('offline');
        }
      });
      return;
    }
    setStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting');
  });

  for (const event of EVENTS) {
    socket.on(event, (payload: RealtimeEventPayload) => notifyListeners(event, payload));
  }
}

function ensureInit() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  onSession((user) => {
    const token = user && user.role !== 'CUSTOMER' && !user.mustChangePassword ? getAccessToken() : null;
    if (token) connect(token);
    else disconnect();
  });

  const existing = getAccessToken();
  if (existing) connect(existing);

  window.addEventListener('online', () => {
    const token = getAccessToken();
    if (token) connect(token);
    notifyListeners('__sync');
  });
  window.addEventListener('offline', () => setStatus('offline'));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      return;
    }
    if (document.visibilityState === 'visible') {
      const token = getAccessToken();
      const staleHidden = hiddenAt > 0 && Date.now() - hiddenAt >= 8_000;
      const disconnected = Boolean(token && (!socket || !socket.connected));
      hiddenAt = 0;
      if (disconnected && token) connect(token);
      if (staleHidden || disconnected) notifyListeners('__sync');
    }
  });
}

const subscribeStatus = (cb: () => void) => {
  ensureInit();
  statusSubs.add(cb);
  return () => statusSubs.delete(cb);
};

export function useRealtimeStatus(): RealtimeStatus {
  return useSyncExternalStore(subscribeStatus, () => status, () => 'offline');
}

export function subscribeRealtime(fn: Listener): () => void {
  ensureInit();
  eventSubs.add(fn);
  return () => eventSubs.delete(fn);
}

export function useRealtimeSync(events: readonly RealtimeEvent[] | undefined, onSync: () => void): void {
  const cbRef = useRef(onSync);
  cbRef.current = onSync;
  const key = events?.join(',') ?? '';

  useEffect(() => {
    if (!key) return;
    const wanted = new Set(key.split(','));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const trigger = () => {
      clearTimeout(timer);
      timer = setTimeout(() => cbRef.current(), 150);
    };
    const off = subscribeRealtime((ev) => {
      if (ev === '__sync' || wanted.has(ev)) trigger();
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [key]);
}
