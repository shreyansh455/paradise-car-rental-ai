import type { TrackingStop, TrackingTrip } from '../../../../shared/api-types.ts';

/**
 * Trips and stops derived from recorded fixes only. A trip is movement between two stops; a stop is staying within
 * STOP_RADIUS_M for at least STOP_MIN. Where data is missing for more than GAP_MIN the trip is split, never joined
 * up with a guessed line, and a jump faster than MAX_JUMP_KMH (a GPS glitch) adds no distance.
 */

export interface TrackPoint {
  lat: number;
  lng: number;
  at: number; // epoch ms
  speedKmh: number | null;
  ignition: boolean | null;
}

const STOP_MIN = 5;
const STOP_RADIUS_M = 120;
const GAP_MIN = 10;
const MAX_JUMP_KMH = 250;
const MIN_TRIP_KM = 0.2;
const MOVING_KMH = 5;

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export interface Analysis {
  trips: TrackingTrip[];
  stops: TrackingStop[];
  distanceKm: number;
  dataGaps: number;
}

export function analyse(points: TrackPoint[]): Analysis {
  const pts = [...points].sort((a, b) => a.at - b.at);
  if (pts.length < 2) return { trips: [], stops: [], distanceKm: 0, dataGaps: 0 };

  // 1. Split into continuous segments at data gaps.
  const segments: TrackPoint[][] = [];
  let dataGaps = 0;
  let cur: TrackPoint[] = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    if (pts[i]!.at - pts[i - 1]!.at > GAP_MIN * 60_000) {
      dataGaps++;
      segments.push(cur);
      cur = [];
    }
    cur.push(pts[i]!);
  }
  segments.push(cur);

  // 2. Within each segment, find stops: runs that stay inside a small circle for STOP_MIN or longer.
  const stops: TrackingStop[] = [];
  const trips: TrackingTrip[] = [];
  let total = 0;

  for (const seg of segments) {
    const stopRanges: Array<[number, number]> = [];
    let i = 0;
    while (i < seg.length) {
      let j = i;
      while (j + 1 < seg.length && distanceKm(seg[i]!, seg[j + 1]!) * 1000 <= STOP_RADIUS_M && (seg[j + 1]!.speedKmh ?? 0) < MOVING_KMH) j++;
      if (seg[j]!.at - seg[i]!.at >= STOP_MIN * 60_000) {
        stopRanges.push([i, j]);
        i = j + 1;
      } else {
        i++;
      }
    }
    for (const [a, b] of stopRanges) {
      stops.push({ lat: seg[a]!.lat, lng: seg[a]!.lng, from: new Date(seg[a]!.at).toISOString(), to: new Date(seg[b]!.at).toISOString(), minutes: Math.round((seg[b]!.at - seg[a]!.at) / 60_000) });
    }

    // 3. Trips are the stretches between stops (and the segment's edges).
    const bounds: Array<[number, number]> = [];
    let start = 0;
    for (const [a, b] of stopRanges) {
      if (a > start) bounds.push([start, a]);
      start = b;
    }
    if (start < seg.length - 1) bounds.push([start, seg.length - 1]);

    for (const [a, b] of bounds) {
      let km = 0;
      let maxSpeed: number | null = null;
      for (let k = a + 1; k <= b; k++) {
        const d = distanceKm(seg[k - 1]!, seg[k]!);
        const hours = (seg[k]!.at - seg[k - 1]!.at) / 3_600_000;
        if (hours > 0 && d / hours <= MAX_JUMP_KMH) km += d;
        const s = seg[k]!.speedKmh;
        if (s !== null) maxSpeed = Math.max(maxSpeed ?? 0, s);
      }
      if (km < MIN_TRIP_KM) continue;
      const minutes = (seg[b]!.at - seg[a]!.at) / 60_000;
      total += km;
      trips.push({
        startAt: new Date(seg[a]!.at).toISOString(),
        endAt: new Date(seg[b]!.at).toISOString(),
        start: { lat: seg[a]!.lat, lng: seg[a]!.lng },
        end: { lat: seg[b]!.lat, lng: seg[b]!.lng },
        distanceKm: round(km),
        minutes: Math.round(minutes),
        maxSpeedKmh: maxSpeed,
        avgSpeedKmh: minutes > 0 ? round(km / (minutes / 60), 1) : null,
        points: b - a + 1,
      });
    }
  }

  return { trips, stops, distanceKm: round(total), dataGaps };
}

/** Keeps at most `max` points for drawing, always including the first and last. */
export function thin<T>(points: T[], max: number): T[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(points[Math.round(i * step)]!);
  return out;
}
