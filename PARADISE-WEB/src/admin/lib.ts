import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { BookingStatus, ExpenseCategory, FleetUnitState, ServiceType } from '../../../shared/api-types';
import { ApiError } from './api';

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
const subscribeHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};
export function useRoute(): string {
  return useSyncExternalStore(subscribeHash, getHash, () => '/');
}
export const navigate = (path: string) => {
  if (getHash() !== path) window.location.hash = path;
};

// ---------------------------------------------------------------- data loading

export interface Loaded<T> {
  data: T | undefined;
  error: ApiError | null;
  loading: boolean;
  reload: () => void;
  setData: (d: T) => void;
}

/** Fetches when `key` changes; keeps the previous data while reloading so screens do not flash. */
export function useLoad<T>(key: string | null, fetcher: () => Promise<T>): Loaded<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(Boolean(key));
  const [tick, setTick] = useState(0);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;
  useEffect(() => {
    if (!key) return;
    let live = true;
    setLoading(true);
    fetchRef
      .current()
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(null);
      })
      .catch((e) => live && setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', String(e))))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [key, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}

export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Something went wrong.');
