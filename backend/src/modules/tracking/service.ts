import { config } from '../../config.ts';
import { pool, query, one, tx, type Db } from '../../db/pool.ts';
import { log } from '../../lib/logger.ts';
import { listFleet } from '../staff/fleet.ts';
import { normalizeFix, type Fix, type Rejection } from './normalize.ts';
import { activeProvider, ProviderUnavailable, type GpsProvider } from './providers.ts';
import { analyse, thin, type TrackPoint } from './trips.ts';
import type { FleetTrackingResponse, GpsFix, GpsSource, GpsTrackerSummary, TrackedVehicle, TrackerConnection, TrackingHistoryResponse } from '../../../../shared/api-types.ts';

interface TrackerRow {
  id: string;
  provider: 'PINPOINT' | 'SIMULATED';
  device_id: string;
  label: string | null;
  unit_id: string | null;
  last_lat: number | null;
  last_lng: number | null;
  last_speed_kmh: number | null;
  last_heading: number | null;
  last_ignition: boolean | null;
  last_fix_at: Date | null;
  last_received_at: Date | null;
  device_online: boolean | null;
}

interface SyncRow {
  provider: string;
  last_attempt_at: Date | null;
  last_success_at: Date | null;
  last_error: string | null;
  consecutive_failures: number;
}

export function currentSource(): GpsSource {
  return activeProvider()?.source ?? 'NONE';
}

/** Trackers added from the admin are stored under the provider in use (Pinpoint unless test data is on). */
export function trackerProviderForNewDevices(): 'PINPOINT' | 'SIMULATED' {
  return currentSource() === 'SIMULATED' ? 'SIMULATED' : 'PINPOINT';
}

// ------------------------------------------------------------------ polling

const BACKOFF_MAX_MS = 10 * 60_000;

export interface SyncResult {
  skipped?: 'NO_PROVIDER' | 'BACKING_OFF' | 'BUSY';
  received: number;
  stored: number;
  rejected: Partial<Record<Rejection | 'UNKNOWN_DEVICE', number>>;
  error: string | null;
}

let syncing = false;

/** One controlled poll of the provider: validates every fix, stores new ones, caches the latest per tracker. */
export async function syncLatest(now = new Date(), opts: { force?: boolean; provider?: GpsProvider | null } = {}): Promise<SyncResult> {
  const provider = opts.provider === undefined ? activeProvider() : opts.provider;
  const result: SyncResult = { received: 0, stored: 0, rejected: {}, error: null };
  if (!provider) return { ...result, skipped: 'NO_PROVIDER' };
  if (syncing) return { ...result, skipped: 'BUSY' };
  syncing = true;
  try {
    const state = await one<SyncRow>(pool, 'SELECT * FROM gps_sync_state WHERE provider = $1', [provider.source]);
    if (!opts.force && state && state.consecutive_failures > 0 && state.last_attempt_at) {
      // After failures, wait poll × 2^failures (capped at 10 minutes) so a broken provider is not hammered.
      const wait = Math.min(config.GPS_POLL_SECONDS * 1000 * 2 ** state.consecutive_failures, BACKOFF_MAX_MS);
      if (now.getTime() - state.last_attempt_at.getTime() < wait) return { ...result, skipped: 'BACKING_OFF' };
    }

    const trackers = await query<Pick<TrackerRow, 'id' | 'device_id' | 'last_fix_at'>>(pool, 'SELECT id, device_id, last_fix_at FROM gps_trackers WHERE provider = $1', [provider.source]);
    if (trackers.length === 0) {
      await recordSync(provider.source, now, null);
      return result;
    }

    let raw;
    try {
      raw = await provider.latest(trackers.map((t) => t.device_id), now);
    } catch (err) {
      const message = err instanceof ProviderUnavailable ? err.message : 'Could not reach the GPS provider. Locations will refresh when it responds.';
      if (!(err instanceof ProviderUnavailable)) log.warn('gps poll failed', { provider: provider.source, error: String(err) });
      await recordSync(provider.source, now, message);
      return { ...result, error: message };
    }

    const byDevice = new Map(trackers.map((t) => [t.device_id, t]));
    const accepted: Array<{ trackerId: string; fix: Fix }> = [];
    const online: Array<{ trackerId: string; online: boolean | null }> = [];
    result.received = raw.length;
    for (const r of raw) {
      const n = normalizeFix(r, now, config.GPS_HISTORY_DAYS);
      if ('rejected' in n) {
        result.rejected[n.rejected] = (result.rejected[n.rejected] ?? 0) + 1;
        continue;
      }
      const t = byDevice.get(n.fix.deviceId);
      if (!t) {
        result.rejected.UNKNOWN_DEVICE = (result.rejected.UNKNOWN_DEVICE ?? 0) + 1;
        continue;
      }
      online.push({ trackerId: t.id, online: n.fix.online });
      if (t.last_fix_at && n.fix.fixAt.getTime() <= t.last_fix_at.getTime()) continue; // nothing new
      accepted.push({ trackerId: t.id, fix: n.fix });
    }

    await tx(async (db) => {
      for (const o of online) await db.query('UPDATE gps_trackers SET device_online = $2 WHERE id = $1', [o.trackerId, o.online]);
      for (const { trackerId, fix } of accepted) {
        await db.query(
          `INSERT INTO gps_positions (tracker_id, fix_at, lat, lng, speed_kmh, heading, ignition) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
          [trackerId, fix.fixAt, fix.lat, fix.lng, fix.speedKmh, fix.heading, fix.ignition],
        );
        await db.query(
          `UPDATE gps_trackers SET last_lat = $2, last_lng = $3, last_speed_kmh = $4, last_heading = $5, last_ignition = $6, last_fix_at = $7, last_received_at = $8, updated_at = now()
            WHERE id = $1 AND (last_fix_at IS NULL OR last_fix_at < $7)`,
          [trackerId, fix.lat, fix.lng, fix.speedKmh, fix.heading, fix.ignition, fix.fixAt, now],
        );
      }
    });
    result.stored = accepted.length;
    if (Object.keys(result.rejected).length) log.info('gps fixes rejected', { provider: provider.source, ...result.rejected });
    await recordSync(provider.source, now, null);
    return result;
  } finally {
    syncing = false;
  }
}

async function recordSync(provider: string, at: Date, error: string | null): Promise<void> {
  await pool.query(
    `INSERT INTO gps_sync_state AS s (provider, last_attempt_at, last_success_at, last_error, consecutive_failures)
     VALUES ($1, $2::timestamptz, CASE WHEN $3::text IS NULL THEN $2::timestamptz END, $3::text, CASE WHEN $3::text IS NULL THEN 0 ELSE 1 END)
     ON CONFLICT (provider) DO UPDATE SET
       last_attempt_at = EXCLUDED.last_attempt_at,
       last_success_at = COALESCE(EXCLUDED.last_success_at, s.last_success_at),
       last_error = EXCLUDED.last_error,
       consecutive_failures = CASE WHEN EXCLUDED.last_error IS NULL THEN 0 ELSE s.consecutive_failures + 1 END`,
    [provider, at, error],
  );
}

/** Development test data: give every active car a simulated tracker, except the last one (to show "no tracker"). */
export async function ensureSimulatedTrackers(db: Db = pool): Promise<number> {
  if (currentSource() !== 'SIMULATED') return 0;
  const units = await query<{ id: string }>(
    db,
    `SELECT u.id FROM vehicle_units u JOIN vehicles v ON v.id = u.vehicle_id
      WHERE u.status = 'ACTIVE' ORDER BY v.sort_order, v.name, u.created_at`,
  );
  const existing = await query<{ unit_id: string | null; device_id: string }>(db, `SELECT unit_id, device_id FROM gps_trackers WHERE provider = 'SIMULATED'`);
  if (existing.length > 0) return 0; // set up once; admins may remap afterwards
  let n = 0;
  for (const u of units.slice(0, Math.max(0, units.length - 1))) {
    n++;
    await db.query(`INSERT INTO gps_trackers (provider, device_id, label, unit_id) VALUES ('SIMULATED', $1, 'Test tracker', $2) ON CONFLICT DO NOTHING`, [`SIM-${String(n).padStart(3, '0')}`, u.id]);
  }
  if (n) log.info('simulated gps trackers created', { count: n });
  return n;
}

export async function prunePositions(db: Db = pool): Promise<number> {
  const r = await db.query(`DELETE FROM gps_positions WHERE fix_at < now() - make_interval(days => $1)`, [config.GPS_HISTORY_DAYS]);
  return r.rowCount ?? 0;
}

// ------------------------------------------------------------------ reads

function connection(t: TrackerRow | undefined, now: number): TrackerConnection {
  if (!t) return 'NO_TRACKER';
  if (!t.last_fix_at) return 'NO_SIGNAL';
  if (t.device_online === false) return 'OFFLINE';
  return now - t.last_fix_at.getTime() <= config.GPS_OFFLINE_AFTER_MINUTES * 60_000 ? 'ONLINE' : 'OFFLINE';
}

function toFix(t: TrackerRow): GpsFix | null {
  if (t.last_lat === null || t.last_lng === null || !t.last_fix_at) return null;
  return { lat: t.last_lat, lng: t.last_lng, fixAt: t.last_fix_at.toISOString(), speedKmh: t.last_speed_kmh, heading: t.last_heading, ignition: t.last_ignition };
}

export async function fleetTracking(db: Db = pool, now = new Date()): Promise<FleetTrackingResponse> {
  const source = currentSource();
  const [units, trackers, sync] = await Promise.all([
    listFleet(db, false),
    query<TrackerRow>(db, 'SELECT * FROM gps_trackers WHERE unit_id IS NOT NULL'),
    source === 'NONE' ? Promise.resolve(undefined) : one<SyncRow>(db, 'SELECT * FROM gps_sync_state WHERE provider = $1', [source]),
  ]);
  const byUnit = new Map(trackers.map((t) => [t.unit_id as string, t]));
  const vehicles: TrackedVehicle[] = units
    .filter((u) => u.status === 'ACTIVE')
    .map((u) => {
      const t = byUnit.get(u.unitId);
      const pos = t ? toFix(t) : null;
      return {
        unitId: u.unitId,
        vehicleId: u.vehicleId,
        name: u.name,
        brand: u.brand,
        category: u.category,
        imageUrl: u.imageUrl,
        registrationNumber: u.registrationNumber,
        homeCity: u.homeCity,
        state: u.state,
        booking: u.current?.bookingId && u.current.reference ? { bookingId: u.current.bookingId, reference: u.current.reference, until: u.current.to } : null,
        tracker: t ? { trackerId: t.id, provider: t.provider, deviceId: t.device_id, label: t.label } : null,
        position: pos,
        receivedAt: t?.last_received_at?.toISOString() ?? null,
        connection: connection(t, now.getTime()),
      };
    });
  return {
    source,
    simulated: source === 'SIMULATED',
    lastSyncAt: sync?.last_success_at?.toISOString() ?? null,
    syncError: source === 'NONE' ? 'Live tracking is not switched on yet. Trackers can still be linked to cars.' : (sync?.last_error ?? null),
    offlineAfterMinutes: config.GPS_OFFLINE_AFTER_MINUTES,
    pollSeconds: config.GPS_POLL_SECONDS,
    vehicles,
    generatedAt: now.toISOString(),
  };
}

export async function unitTracking(db: Db, unitId: string): Promise<{ vehicle: TrackedVehicle; meta: Omit<FleetTrackingResponse, 'vehicles'> } | null> {
  const all = await fleetTracking(db);
  const vehicle = all.vehicles.find((v) => v.unitId === unitId);
  if (!vehicle) return null;
  const { vehicles: _omit, ...meta } = all;
  return { vehicle, meta };
}

const MAX_POINTS = 2000;

export async function trackingHistory(db: Db, unitId: string, from: Date, to: Date): Promise<TrackingHistoryResponse> {
  const source = currentSource();
  const base = { unitId, from: from.toISOString(), to: to.toISOString(), source, simulated: source === 'SIMULATED' };
  const empty = { points: [], totalPoints: 0, trips: [], stops: [], distanceKm: 0, dataGaps: 0 };
  const t = await one<TrackerRow>(db, 'SELECT * FROM gps_trackers WHERE unit_id = $1', [unitId]);
  if (!t) return { ...base, ...empty, note: 'No GPS tracker is linked to this car.' };

  const read = () =>
    query<{ fix_at: Date; lat: number; lng: number; speed_kmh: number | null; heading: number | null; ignition: boolean | null }>(
      db,
      'SELECT fix_at, lat, lng, speed_kmh, heading, ignition FROM gps_positions WHERE tracker_id = $1 AND fix_at BETWEEN $2 AND $3 ORDER BY fix_at',
      [t.id, from, to],
    );
  let rows = await read();
  let note: string | null = null;

  // Too little recorded here: ask the provider for its own history (when it keeps one), validate and store it.
  const provider = activeProvider();
  if (rows.length < 2 && provider && provider.source === t.provider) {
    try {
      const raw = await provider.history(t.device_id, from, to);
      const now = new Date();
      const fixes = raw.map((r) => normalizeFix(r, now, config.GPS_HISTORY_DAYS)).flatMap((n) => ('fix' in n && n.fix.deviceId === t.device_id ? [n.fix] : []));
      if (fixes.length) {
        await tx(async (c) => {
          for (const f of fixes) {
            await c.query(
              `INSERT INTO gps_positions (tracker_id, fix_at, lat, lng, speed_kmh, heading, ignition) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
              [t.id, f.fixAt, f.lat, f.lng, f.speedKmh, f.heading, f.ignition],
            );
          }
        });
        rows = await read();
      }
    } catch (err) {
      note = err instanceof ProviderUnavailable ? err.message : 'The GPS provider’s history could not be loaded right now.';
      if (!(err instanceof ProviderUnavailable)) log.warn('gps history failed', { error: String(err) });
    }
  }

  const points: TrackPoint[] = rows.map((r) => ({ lat: r.lat, lng: r.lng, at: r.fix_at.getTime(), speedKmh: r.speed_kmh, ignition: r.ignition }));
  const a = analyse(points);
  if (rows.length < 2) note ??= rows.length === 0 ? 'No GPS data was recorded for this car in this period.' : 'Only one GPS position was recorded in this period: not enough to show a route or trips.';
  return {
    ...base,
    points: thin(rows, MAX_POINTS).map((r) => ({ lat: r.lat, lng: r.lng, fixAt: r.fix_at.toISOString(), speedKmh: r.speed_kmh, heading: r.heading, ignition: r.ignition })),
    totalPoints: rows.length,
    trips: a.trips,
    stops: a.stops,
    distanceKm: a.distanceKm,
    dataGaps: a.dataGaps,
    note,
  };
}

export async function listTrackers(db: Db = pool): Promise<GpsTrackerSummary[]> {
  const rows = await query<{ id: string; provider: 'PINPOINT' | 'SIMULATED'; device_id: string; label: string | null; unit_id: string | null; registration_number: string | null; vehicle_name: string | null; last_fix_at: Date | null }>(
    db,
    `SELECT t.id, t.provider, t.device_id, t.label, t.unit_id, u.registration_number, v.name AS vehicle_name, t.last_fix_at
       FROM gps_trackers t LEFT JOIN vehicle_units u ON u.id = t.unit_id LEFT JOIN vehicles v ON v.id = u.vehicle_id
      ORDER BY (t.unit_id IS NULL), v.sort_order NULLS LAST, t.device_id`,
  );
  return rows.map((r) => ({ trackerId: r.id, provider: r.provider, deviceId: r.device_id, label: r.label, unitId: r.unit_id, registrationNumber: r.registration_number, vehicleName: r.vehicle_name, lastFixAt: r.last_fix_at?.toISOString() ?? null }));
}
