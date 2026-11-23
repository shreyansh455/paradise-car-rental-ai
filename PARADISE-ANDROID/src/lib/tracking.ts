import type { TrackedVehicle, TrackingHistoryResponse } from '@shared/api-types';

/** Pure helpers for the Live fleet screen (unit-tested in src/__tests__/tracking.test.ts). */

export const dayIst = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

/** `online` and `moving` come from the count chips; the rest are the filter chips. */
/** Movement and signal (the counts over the map) and booking state (the list's own chips) (BUG-066). */
export type Filter = 'all' | 'moving' | 'parked' | 'offline' | 'rented' | 'maintenance';

export const moving = (v: TrackedVehicle) => v.connection === 'ONLINE' && (v.position?.speedKmh ?? 0) >= 5;
export function matches(v: TrackedVehicle, f: Filter) {
  if (f === 'all') return true;
  if (f === 'moving') return moving(v);
  if (f === 'parked') return v.connection === 'ONLINE' && !moving(v);
  if (f === 'rented') return v.state === 'ON_RENT' || v.state === 'OVERDUE';
  if (f === 'maintenance') return v.state === 'MAINTENANCE';
  // A car without a tracker is not "offline": it has nothing to go offline.
  return v.connection === 'OFFLINE' || v.connection === 'NO_SIGNAL';
}
export function ago(iso: string | null, now: number) {
  if (!iso) return '—';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}
/** Route lines split wherever data stopped for 10+ minutes (no straight line across a gap), plus trip ends and stops. */
export function historyShapes(h: TrackingHistoryResponse) {
  const lines: [number, number][][] = [];
  let cur: [number, number][] = [];
  h.points.forEach((p, i) => {
    const prev = h.points[i - 1];
    if (prev && Date.parse(p.fixAt) - Date.parse(prev.fixAt) > 10 * 60_000) {
      if (cur.length > 1) lines.push(cur);
      cur = [];
    }
    cur.push([p.lng, p.lat]);
  });
  if (cur.length > 1) lines.push(cur);
  const marks = [
    ...h.stops.map((s) => ({ kind: 'stop' as const, lng: s.lng, lat: s.lat })),
    ...h.trips.flatMap((t) => [
      { kind: 'start' as const, lng: t.start.lng, lat: t.start.lat },
      { kind: 'end' as const, lng: t.end.lng, lat: t.end.lat },
    ]),
  ];
  return { lines, marks };
}

export type Range = { key: string; label: string; from: string; to: string };
export function istMidnight(daysAgo: number) {
  const ymd = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  return new Date(Date.parse(`${ymd}T00:00:00+05:30`) - daysAgo * 86_400_000);
}
export function rangeFor(key: string): Range {
  const now = new Date();
  if (key === 'today') return { key, label: 'Today', from: istMidnight(0).toISOString(), to: now.toISOString() };
  if (key === '24h') return { key, label: 'Last 24 h', from: new Date(now.getTime() - 86_400_000).toISOString(), to: now.toISOString() };
  if (key === '7d') return { key, label: '7 days', from: new Date(now.getTime() - 7 * 86_400_000 + 60_000).toISOString(), to: now.toISOString() };
  // day-N: a whole calendar day N days ago (India time)
  const n = Number(key.slice(4)) || 1;
  return { key, label: n === 1 ? 'Yesterday' : dayIst(istMidnight(n).toISOString()), from: istMidnight(n).toISOString(), to: istMidnight(n - 1).toISOString() };
}

