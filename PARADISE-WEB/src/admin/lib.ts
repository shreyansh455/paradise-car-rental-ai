import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { BookingStatus, ExpenseCategory, FleetUnitState, RealtimeEvent, ServiceType } from '../../../shared/api-types';
import { flushSync } from 'react-dom';
import { ApiError, onSession } from './api';
import { subscribeRealtime, useRealtimeStatus } from './realtime';

// ---------------------------------------------------------------- formatting (display only; all maths is on the server)

export const rupees = (paise: number | null | undefined) =>
  paise === null || paise === undefined ? '—' : `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

/** ₹1.2L / ₹3.4K style for tight spaces. */
export const rupeesShort = (paise: number | null | undefined) => {
  if (paise === null || paise === undefined) return '—';
  const r = paise / 100;
  const a = Math.abs(r);
  const sign = r < 0 ? '−' : '';
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(a >= 1e8 ? 0 : 1)}Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(a >= 1e6 ? 0 : 1)}L`;
  if (a >= 1e3) return `${sign}₹${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`;
  return `${sign}₹${Math.round(a)}`;
};

export const km = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${n.toLocaleString('en-IN')} km`);
export const pct = (x: number) => `${Math.round(x * 100)}%`;

export const dateIst = (iso: string | null | undefined, withTime = false) =>
  iso
    ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}), timeZone: 'Asia/Kolkata' })
    : '—';
export const dayLabel = (ymd: string | null | undefined) =>
  ymd ? new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';
export const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });

/** Today in India time, YYYY-MM-DD. */
export const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
export const addDays = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** datetime-local value (India time) ⇄ ISO. */
export const localInputNow = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 16);
export const localInputToIso = (v: string) => `${v}:00+05:30`;

export const STATE: Record<FleetUnitState, { label: string; tone: Tone }> = {
  AVAILABLE: { label: 'Available', tone: 'good' },
  BOOKED: { label: 'Booked', tone: 'info' },
  ON_RENT: { label: 'Rented', tone: 'gold' },
  OVERDUE: { label: 'Overdue', tone: 'bad' },
  MAINTENANCE: { label: 'Under maintenance', tone: 'warn' },
  RETIRED: { label: 'Inactive', tone: 'muted' },
};

export const BOOKING_STATUS: Record<BookingStatus, { label: string; tone: Tone }> = {
  IN_REVIEW: { label: 'To review', tone: 'info' },
  APPROVED: { label: 'Awaiting payment', tone: 'warn' },
  CONFIRMED: { label: 'Confirmed', tone: 'good' },
  ON_RENT: { label: 'On trip', tone: 'gold' },
  COMPLETED: { label: 'Completed', tone: 'muted' },
  REJECTED: { label: 'Rejected', tone: 'bad' },
  CANCELLED: { label: 'Cancelled', tone: 'bad' },
  EXPIRED: { label: 'Expired', tone: 'muted' },
};

export const SERVICE_TYPES: Record<ServiceType, string> = {
  ROUTINE: 'Routine service',
  REPAIR: 'Repair',
  TYRES: 'Tyres',
  BATTERY: 'Battery',
  ACCIDENT: 'Accident repair',
  INSPECTION: 'Inspection',
  OTHER: 'Other',
};

export const EXPENSE_CATEGORIES: Record<ExpenseCategory, string> = {
  INSURANCE: 'Insurance',
  ROAD_TAX: 'Road tax',
  PERMIT: 'Permit',
  PUC_FITNESS: 'PUC / fitness',
  FUEL: 'Fuel',
  CLEANING: 'Cleaning',
  PARKING_TOLL: 'Parking & toll',
  FINE: 'Fine / challan',
  ACCESSORIES: 'Accessories',
  OTHER: 'Other',
};

export const CITIES = [
  { code: 'BHILAI', name: 'Bhilai' },
  { code: 'DURG', name: 'Durg' },
  { code: 'RAJNANDGAON', name: 'Rajnandgaon' },
];
export const cityName = (code: string | null | undefined) => CITIES.find((c) => c.code === code)?.name ?? 'No branch';

export type Tone = 'good' | 'bad' | 'warn' | 'info' | 'gold' | 'muted';

/** Rupees typed in a form → paise. Empty → 0. */
export const toPaise = (v: string) => Math.round((Number(v.replace(/[,\s₹]/g, '')) || 0) * 100);
export const toInt = (v: string) => Math.round(Number(v.replace(/[,\s]/g, '')));

// ---------------------------------------------------------------- hash router

const getHash = () => window.location.hash.replace(/^#/, '') || '/';

/*
 * Page changes (BUG-062): the route is a small store that updates synchronously, so a page change can run inside a
 * View Transition: the browser snapshots the old page, React renders the new one at once (flushSync), and CSS
 * (admin.css, "Page transitions") animates between them while the sidebar highlight glides to the new item.
 * Browsers without View Transitions (or with reduced motion) switch instantly with a light CSS entrance.
 */
let route = typeof window === 'undefined' ? '/' : getHash();
const routeSubs = new Set<() => void>();
const subscribeRoute = (cb: () => void) => {
  routeSubs.add(cb);
  return () => routeSubs.delete(cb);
};
type ViewTransitionDoc = Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// The route a running transition is moving to: the hashchange that navigate() causes must not start a second one.
let pendingRoute: string | null = null;

function commitRoute(next: string) {
  if (next === route || next === pendingRoute) return;
  pendingRoute = next;
  const apply = () => {
    pendingRoute = null;
    route = next;
    flushSync(() => routeSubs.forEach((cb) => cb()));
    window.scrollTo(0, 0);
  };
  const doc = document as ViewTransitionDoc;
  if (!doc.startViewTransition || reducedMotion() || document.visibilityState !== 'visible') return apply();
  document.documentElement.classList.add('vt-page');
  doc
    .startViewTransition(apply)
    .finished.catch(() => undefined)
    .finally(() => document.documentElement.classList.remove('vt-page'));
}

if (typeof window !== 'undefined') window.addEventListener('hashchange', () => commitRoute(getHash()));

export function useRoute(): string {
  return useSyncExternalStore(subscribeRoute, () => route, () => '/');
}
export const navigate = (path: string) => {
  if (getHash() === path) return;
  window.location.hash = path; // a history entry, so Back works (its hashchange then finds the route already set)
  commitRoute(path);
};

// ---------------------------------------------------------------- data loading

export interface Loaded<T> {
  data: T | undefined;
  error: ApiError | null;
  loading: boolean;
  reload: () => void;
  setData: (d: T) => void;
}

/*
 * Data already loaded is kept per key for this session (BUG-062): opening a page again shows its last data at once and
 * refreshes it quietly, instead of an empty skeleton that pops into content halfway through the page transition.
 * Cleared on sign-out.
 */
const loadCache = new Map<string, unknown>();
const inFlightLoads = new Map<string, Promise<unknown>>();
onSession((u) => {
  if (!u) {
    loadCache.clear();
    inFlightLoads.clear();
  }
});

/** Loads data for a page ahead of time (idle after sign-in), under the same key the page uses. */
export async function warmLoad<T>(key: string, fetcher: () => Promise<T>): Promise<T | undefined> {
  if (loadCache.has(key)) return loadCache.get(key) as T;
  try {
    const d = await fetcher();
    loadCache.set(key, d);
    return d;
  } catch {
    return undefined;
  }
}

export interface LoadOptions {
  /** Real-time Socket.IO events that trigger an automatic quiet refetch. */
  events?: readonly RealtimeEvent[];
  /** Fallback polling interval (ms) while Socket.IO is offline or reconnecting. */
  pollMs?: number;
  /** Automatically refetch when the browser tab becomes visible again (default true). */
  refetchOnFocus?: boolean;
}

/** Fetches when `key` changes; shows the last data for that key (or the previous data) while reloading, so screens do not flash. */
export function useLoad<T>(key: string | null, fetcher: () => Promise<T>, opts?: LoadOptions): Loaded<T> {
  const [data, setDataState] = useState<T | undefined>(() => (key ? (loadCache.get(key) as T | undefined) : undefined));
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(Boolean(key));
  const rtStatus = useRealtimeStatus();
  const setData = useCallback(
    (d: T) => {
      if (key) loadCache.set(key, d);
      setDataState(d);
    },
    [key],
  );
  const [tick, setTick] = useState(0);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!key) return;
    let live = true;
    setLoading(true);
    if (loadCache.has(key)) setDataState(loadCache.get(key) as T);
    // Deduplicate concurrent identical GETs (e.g. App sidebar + Dashboard both requesting 'refunds-waiting').
    let pending = inFlightLoads.get(key) as Promise<T> | undefined;
    if (!pending) {
      pending = fetchRef.current().finally(() => {
        if (inFlightLoads.get(key) === pending) inFlightLoads.delete(key);
      });
      inFlightLoads.set(key, pending);
    }
    pending
      .then((d) => {
        if (!live) return;
        loadCache.set(key, d);
        setDataState(d);
        setError(null);
      })
      .catch((e) => live && setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', String(e))))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [key, tick]);

  const eventsKey = opts?.events?.join(',') ?? '';
  const refetchOnFocus = opts?.refetchOnFocus !== false;
  useEffect(() => {
    if (!key || (!eventsKey && !refetchOnFocus)) return;
    const wanted = new Set(eventsKey ? eventsKey.split(',') : []);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (document.visibilityState === 'hidden') return;
      clearTimeout(timer);
      timer = setTimeout(() => setTick((t) => t + 1), 150);
    };
    const off = subscribeRealtime((ev) => {
      if (ev === '__sync' && refetchOnFocus) schedule();
      else if (wanted.has(ev)) schedule();
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [key, eventsKey, refetchOnFocus]);

  useEffect(() => {
    if (!key || !opts?.pollMs) return;
    // Fast fallback polling when disconnected; gentle safety-net poll when Socket.IO is connected.
    const interval = rtStatus === 'connected' ? Math.max(60_000, opts.pollMs * 3) : opts.pollMs;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') setTick((t) => t + 1);
    }, interval);
    return () => window.clearInterval(id);
  }, [key, opts?.pollMs, rtStatus]);

  return { data, error, loading, reload, setData };
}

export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Something went wrong.');
