import { createHash } from 'node:crypto';
import { config } from '../../config.ts';
import type { RawFix } from './normalize.ts';

/**
 * A GPS data source. The rest of the tracking module only sees this interface, so connecting the real Pinpoint API
 * means implementing these two methods once the vendor's official documentation arrives; nothing else changes.
 */
export interface GpsProvider {
  readonly source: 'PINPOINT' | 'SIMULATED';
  /** Latest fix for each device (devices with nothing to report are simply absent). */
  latest(deviceIds: string[], now: Date): Promise<RawFix[]>;
  /** Recorded fixes for one device in a time range, when the provider keeps history. */
  history(deviceId: string, from: Date, to: Date): Promise<RawFix[]>;
}

/** The provider cannot be used right now (not configured, unreachable, refused). The message is shown to admins. */
export class ProviderUnavailable extends Error {}

// ------------------------------------------------------------------ Pinpoint (waiting for the vendor's API)

/**
 * Pinpoint connector. Deliberately empty: no public Pinpoint API documentation exists (checked 22 Nov 2026), and
 * endpoints must not be guessed. The owner has asked the vendor for documentation and credentials (GPS-01).
 * When they arrive: call the documented endpoints here with PINPOINT_API_URL / PINPOINT_API_KEY, map each record to
 * RawFix (device id, lat, lng, GPS time, speed, heading, ignition, online), respect the documented rate limits, and
 * add a contract test with a recorded sample response.
 */
export const pinpointProvider: GpsProvider = {
  source: 'PINPOINT',
  async latest() {
    throw new ProviderUnavailable(
      config.PINPOINT_API_URL && config.PINPOINT_API_KEY
        ? 'The Pinpoint connector is not written yet: it needs the vendor’s official API documentation.'
        : 'Pinpoint is not connected yet: waiting for the vendor’s API documentation and credentials.',
    );
  },
  async history() {
    throw new ProviderUnavailable('Pinpoint history is not connected yet: waiting for the vendor’s API documentation.');
  },
};

// ------------------------------------------------------------------ simulated (development test data)

const CITIES = [
  { lat: 21.2094, lng: 81.3784 }, // Bhilai
  { lat: 21.1904, lng: 81.2849 }, // Durg
  { lat: 21.0971, lng: 81.0302 }, // Rajnandgaon
];
const DRIVE_MIN = 18;
const PARK_MIN = 12;
const CYCLE_MS = (DRIVE_MIN + PARK_MIN) * 60_000;
const SPEED_KMH = 30;
const REPORT_EVERY_MS = 10_000;

type Profile = 'MOVING' | 'PARKED' | 'OFFLINE' | 'NO_SIGNAL';

function seed(deviceId: string): number {
  return createHash('sha256').update(deviceId).digest().readUInt32BE(0);
}

function rng(s: number) {
  let x = s || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 100_000) / 100_000;
  };
}

/** Test devices are numbered (SIM-001...). #3 is offline, #6 never had a signal, every third one is parked. */
export function simulatedProfile(deviceId: string): Profile {
  const n = Number(/(\d+)$/.exec(deviceId)?.[1] ?? seed(deviceId) % 97);
  if (n === 3) return 'OFFLINE';
  if (n === 6) return 'NO_SIGNAL';
  return n % 3 === 0 ? 'PARKED' : 'MOVING';
}

interface Route {
  pts: Array<{ lat: number; lng: number }>;
  cum: number[]; // cumulative km at each point
  length: number;
}

const routes = new Map<string, Route>();

function routeFor(deviceId: string): Route {
  const hit = routes.get(deviceId);
  if (hit) return hit;
  const s = seed(deviceId);
  const r = rng(s);
  const c = CITIES[s % CITIES.length]!;
  const pts: Array<{ lat: number; lng: number }> = [];
  const n = 7;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * 2 * Math.PI + r() * 0.5;
    const radius = 0.012 + r() * 0.03; // about 1.3–4.6 km
    pts.push({ lat: c.lat + Math.sin(ang) * radius, lng: c.lng + Math.cos(ang) * radius * 1.07 });
  }
  pts.push(pts[0]!);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const km = Math.hypot((b.lat - a.lat) * 111, (b.lng - a.lng) * 104);
    cum.push(cum[i - 1]! + km);
  }
  const route = { pts, cum, length: cum[cum.length - 1]! };
  routes.set(deviceId, route);
  return route;
}

function along(route: Route, km: number) {
  const d = ((km % route.length) + route.length) % route.length;
  let i = 1;
  while (i < route.cum.length - 1 && route.cum[i]! < d) i++;
  const a = route.pts[i - 1]!;
  const b = route.pts[i]!;
  const t = (d - route.cum[i - 1]!) / (route.cum[i]! - route.cum[i - 1]! || 1);
  const heading = ((Math.atan2((b.lng - a.lng) * 104, (b.lat - a.lat) * 111) * 180) / Math.PI + 360) % 360;
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t, heading };
}

/** Where a simulated device is at time t: deterministic, so the live view and the history always agree. */
export function simulatedFix(deviceId: string, at: number): RawFix | null {
  const profile = simulatedProfile(deviceId);
  if (profile === 'NO_SIGNAL') return null;
  const route = routeFor(deviceId);
  if (profile === 'PARKED' || profile === 'OFFLINE') {
    const p = route.pts[seed(deviceId) % (route.pts.length - 1)]!;
    return { deviceId, lat: p.lat, lng: p.lng, fixAt: new Date(at), speedKmh: 0, heading: null, ignition: false, online: profile === 'OFFLINE' ? false : true };
  }
  const offset = seed(deviceId) % CYCLE_MS;
  const t = at + offset;
  const cycle = Math.floor(t / CYCLE_MS);
  const inCycle = t - cycle * CYCLE_MS;
  const driving = inCycle < DRIVE_MIN * 60_000;
  const drivenMin = cycle * DRIVE_MIN + Math.min(inCycle, DRIVE_MIN * 60_000) / 60_000;
  const pos = along(route, (drivenMin / 60) * SPEED_KMH);
  const wobble = Math.sin(t / 47_000) * 9 + Math.sin(t / 13_000) * 4;
  return {
    deviceId,
    lat: pos.lat,
    lng: pos.lng,
    fixAt: new Date(at),
    speedKmh: driving ? Math.max(6, Math.round(SPEED_KMH + wobble)) : 0,
    heading: driving ? pos.heading : null,
    ignition: driving,
    online: true,
  };
}

export const simulatedProvider: GpsProvider = {
  source: 'SIMULATED',
  async latest(deviceIds, now) {
    const at = Math.floor(now.getTime() / REPORT_EVERY_MS) * REPORT_EVERY_MS;
    const out: RawFix[] = [];
    for (const id of deviceIds) {
      // The offline test device stopped reporting three hours ago.
      const fix = simulatedProfile(id) === 'OFFLINE' ? simulatedFix(id, at - 3 * 3_600_000) : simulatedFix(id, at);
      if (fix) out.push(fix);
    }
    return out;
  },
  async history(deviceId, from, to) {
    const out: RawFix[] = [];
    const profile = simulatedProfile(deviceId);
    const end = profile === 'OFFLINE' ? Math.min(to.getTime(), Date.now() - 3 * 3_600_000) : Math.min(to.getTime(), Date.now());
    const step = 30_000;
    for (let t = Math.ceil(from.getTime() / step) * step; t <= end; t += step) {
      const fix = simulatedFix(deviceId, t);
      if (fix) out.push(fix);
    }
    return out;
  },
};

export function activeProvider(): GpsProvider | null {
  if (config.GPS_PROVIDER === 'pinpoint') return pinpointProvider;
  if (config.GPS_PROVIDER === 'simulated' && !config.isProduction) return simulatedProvider;
  return null;
}
