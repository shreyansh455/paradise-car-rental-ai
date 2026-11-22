/**
 * Turns whatever a GPS provider sends into one validated shape, or rejects it with a reason. Nothing is guessed:
 * a field the tracker does not report stays null, and a fix that fails a check is dropped, never repaired.
 */

/** A fix as a provider adapter hands it over, before validation (values may be strings, numbers or missing). */
export interface RawFix {
  deviceId: string;
  lat: unknown;
  lng: unknown;
  /** Device GPS time: Date, ISO string, or epoch seconds / milliseconds. */
  fixAt: unknown;
  speedKmh?: unknown;
  heading?: unknown;
  ignition?: unknown;
  /** Provider-reported device connection, when the provider has one. */
  online?: unknown;
}

export interface Fix {
  deviceId: string;
  lat: number;
  lng: number;
  fixAt: Date;
  speedKmh: number | null;
  heading: number | null;
  ignition: boolean | null;
  online: boolean | null;
}

export type Rejection = 'NO_DEVICE' | 'BAD_COORDINATES' | 'NO_GPS_LOCK' | 'BAD_TIMESTAMP' | 'FUTURE_TIMESTAMP' | 'TOO_OLD';

/** A fix this far ahead of the server clock is a device clock fault. */
const MAX_FUTURE_MS = 5 * 60_000;
/** Anything before this is a tracker that never synced its clock (e.g. 1970 or 2000 resets). */
const EARLIEST = Date.UTC(2015, 0, 1);
/** Faster than this is a glitch for a rental car; the speed is dropped (the position is kept). */
const MAX_SPEED_KMH = 250;

function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function bool(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (v === 1 || v === '1' || v === 'true' || v === 'ON' || v === 'on') return true;
  if (v === 0 || v === '0' || v === 'false' || v === 'OFF' || v === 'off') return false;
  return null;
}

export function parseTime(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  const n = num(v);
  if (n !== null) {
    // Epoch seconds (10 digits) or milliseconds (13 digits).
    const ms = n < 1e11 ? n * 1000 : n;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof v === 'string' && v.trim() !== '') {
    // Only explicit ISO-8601 with a zone: a zone-less local time cannot be placed in time safely.
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(v.trim())) return null;
    const d = new Date(v.trim());
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function normalizeFix(raw: RawFix, now = new Date(), maxAgeDays = 730): { fix: Fix } | { rejected: Rejection } {
  const deviceId = typeof raw.deviceId === 'string' ? raw.deviceId.trim() : '';
  if (!deviceId) return { rejected: 'NO_DEVICE' };

  const lat = num(raw.lat);
  const lng = num(raw.lng);
  if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180) return { rejected: 'BAD_COORDINATES' };
  // 0,0 ("null island") is what trackers send before they have a satellite lock.
  if (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) return { rejected: 'NO_GPS_LOCK' };

  const fixAt = parseTime(raw.fixAt);
  if (!fixAt || fixAt.getTime() < EARLIEST) return { rejected: 'BAD_TIMESTAMP' };
  if (fixAt.getTime() > now.getTime() + MAX_FUTURE_MS) return { rejected: 'FUTURE_TIMESTAMP' };
  if (fixAt.getTime() < now.getTime() - maxAgeDays * 86_400_000) return { rejected: 'TOO_OLD' };

  const speed = num(raw.speedKmh);
  const heading = num(raw.heading);
  return {
    fix: {
      deviceId,
      lat: Math.round(lat * 1e6) / 1e6,
      lng: Math.round(lng * 1e6) / 1e6,
      fixAt,
      speedKmh: speed !== null && speed >= 0 && speed <= MAX_SPEED_KMH ? Math.round(speed * 10) / 10 : null,
      heading: heading !== null && heading >= 0 && heading <= 360 ? Math.round(heading) % 360 : null,
      ignition: bool(raw.ignition),
      online: bool(raw.online),
    },
  };
}
