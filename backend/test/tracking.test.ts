// Fleet GPS tracking (GPS-01): validation of provider data, trips derived only from recorded fixes, staff-only
// access with a separate history permission, audit records, tracker-to-car mapping, offline and never-seen
// trackers, and provider failures with back-off. Uses the simulated provider (test data) and a stub provider.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as helpers from './helpers.ts';
import { normalizeFix, type RawFix } from '../src/modules/tracking/normalize.ts';
import { analyse, thin, type TrackPoint } from '../src/modules/tracking/trips.ts';

let h: helpers.Harness;
let api: ReturnType<typeof helpers.client>;
let admin: { token: string; userId: string };
let service: typeof import('../src/modules/tracking/service.ts');
let providers: typeof import('../src/modules/tracking/providers.ts');

before(async () => {
  process.env.GPS_PROVIDER = 'simulated';
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  admin = await helpers.staffLogin(h);
  service = await import('../src/modules/tracking/service.ts');
  providers = await import('../src/modules/tracking/providers.ts');
});
after(async () => {
  await h.close();
});

const NOW = new Date('2026-11-22T08:00:00Z');
const raw = (over: Partial<RawFix> = {}): RawFix => ({ deviceId: 'DEV-1', lat: 21.2, lng: 81.37, fixAt: '2026-11-22T07:59:00Z', ...over });

describe('normalising provider data', () => {
  test('accepts a valid fix and keeps unreported fields null', () => {
    const r = normalizeFix(raw(), NOW);
    assert.ok('fix' in r);
    assert.equal(r.fix.lat, 21.2);
    assert.equal(r.fix.speedKmh, null);
    assert.equal(r.fix.ignition, null);
    assert.equal(r.fix.heading, null);
  });

  test('rejects bad coordinates, no GPS lock (0,0) and missing devices', () => {
    assert.deepEqual(normalizeFix(raw({ lat: 95 }), NOW), { rejected: 'BAD_COORDINATES' });
    assert.deepEqual(normalizeFix(raw({ lng: 'abc' }), NOW), { rejected: 'BAD_COORDINATES' });
    assert.deepEqual(normalizeFix(raw({ lat: undefined }), NOW), { rejected: 'BAD_COORDINATES' });
    assert.deepEqual(normalizeFix(raw({ lat: 0, lng: 0 }), NOW), { rejected: 'NO_GPS_LOCK' });
    assert.deepEqual(normalizeFix(raw({ deviceId: '  ' }), NOW), { rejected: 'NO_DEVICE' });
  });

  test('rejects invalid, zone-less, ancient and future timestamps; accepts epoch seconds and ms', () => {
    assert.deepEqual(normalizeFix(raw({ fixAt: 'yesterday' }), NOW), { rejected: 'BAD_TIMESTAMP' });
    assert.deepEqual(normalizeFix(raw({ fixAt: '2026-11-22 07:59:00' }), NOW), { rejected: 'BAD_TIMESTAMP' });
    assert.deepEqual(normalizeFix(raw({ fixAt: '1970-01-01T00:00:00Z' }), NOW), { rejected: 'BAD_TIMESTAMP' });
    assert.deepEqual(normalizeFix(raw({ fixAt: '2026-11-22T09:00:00Z' }), NOW), { rejected: 'FUTURE_TIMESTAMP' });
    assert.deepEqual(normalizeFix(raw({ fixAt: '2020-01-01T00:00:00Z' }), NOW, 90), { rejected: 'TOO_OLD' });
    const s = normalizeFix(raw({ fixAt: Math.floor(NOW.getTime() / 1000) - 60 }), NOW);
    const ms = normalizeFix(raw({ fixAt: NOW.getTime() - 60_000 }), NOW);
    assert.ok('fix' in s && 'fix' in ms);
    assert.equal(s.fix.fixAt.getTime(), ms.fix.fixAt.getTime());
  });

  test('drops impossible speeds and headings but keeps the position; parses ignition flags', () => {
    const r = normalizeFix(raw({ speedKmh: 900, heading: 400, ignition: 'ON' }), NOW);
    assert.ok('fix' in r);
    assert.equal(r.fix.speedKmh, null);
    assert.equal(r.fix.heading, null);
    assert.equal(r.fix.ignition, true);
    const neg = normalizeFix(raw({ speedKmh: -3, ignition: 0 }), NOW);
    assert.ok('fix' in neg);
    assert.equal(neg.fix.speedKmh, null);
    assert.equal(neg.fix.ignition, false);
  });
});

describe('trips and stops from recorded fixes', () => {
  const t0 = Date.UTC(2026, 10, 22, 4, 0);
  const at = (min: number) => t0 + min * 60_000;
  const park = (from: number, to: number, lat: number, lng: number): TrackPoint[] => {
    const out: TrackPoint[] = [];
    for (let m = from; m <= to; m++) out.push({ lat, lng, at: at(m), speedKmh: 0, ignition: false });
    return out;
  };
  // Drive north about 0.5 km per minute (30 km/h).
  const drive = (from: number, to: number, lat0: number, lng: number): TrackPoint[] => {
    const out: TrackPoint[] = [];
    for (let m = from; m <= to; m++) out.push({ lat: lat0 + ((m - from) * 0.5) / 111, lng, at: at(m), speedKmh: 30, ignition: true });
    return out;
  };

  test('parked, a 5 km drive, parked: one trip with its distance and duration, two stops', () => {
    const endLat = 21.2 + 5 / 111;
    const a = analyse([...park(0, 10, 21.2, 81.3), ...drive(11, 21, 21.2, 81.3), ...park(22, 32, endLat, 81.3)]);
    assert.equal(a.trips.length, 1);
    assert.equal(a.stops.length, 2);
    const trip = a.trips[0]!;
    assert.ok(Math.abs(trip.distanceKm - 5) < 0.6, `distance ${trip.distanceKm}`);
    assert.equal(trip.maxSpeedKmh, 30);
    assert.ok(trip.minutes >= 10 && trip.minutes <= 12);
    assert.equal(a.dataGaps, 0);
  });

  test('a data gap splits the route instead of drawing a guessed line; a GPS jump adds no distance', () => {
    const before = drive(0, 10, 21.2, 81.3);
    const afterGap = drive(40, 50, 21.4, 81.3); // 30 minutes without data
    const a = analyse([...before, ...afterGap]);
    assert.equal(a.dataGaps, 1);
    assert.equal(a.trips.length, 2);
    assert.ok(a.distanceKm < 11, `no distance across the gap (${a.distanceKm})`);

    const glitch = drive(0, 10, 21.2, 81.3);
    glitch[5] = { ...glitch[5]!, lat: 25 }; // 400 km away for one fix
    assert.ok(analyse(glitch).distanceKm < 6);
  });

  test('fewer than two fixes: no trips; thinning keeps first and last', () => {
    assert.deepEqual(analyse([]).trips, []);
    assert.deepEqual(analyse(park(0, 0, 21.2, 81.3)).trips, []);
    const many = Array.from({ length: 5000 }, (_, i) => i);
    const t = thin(many, 2000);
    assert.equal(t.length, 2000);
    assert.equal(t[0], 0);
    assert.equal(t.at(-1), 4999);
  });
});

describe('tracking API', () => {
  test('locations are never public: no token 401, customer 403, staff without tracking:view 403', async () => {
    assert.equal((await api.get('/v1/staff/tracking/fleet')).status, 401);
    const customer = await helpers.otpLogin(h);
    assert.equal((await api.get('/v1/staff/tracking/fleet', { token: customer.token })).status, 403);
    const desk = await helpers.staffLogin(h, 'STAFF', ['bookings:review']);
    assert.equal((await api.get('/v1/staff/tracking/fleet', { token: desk.token })).status, 403);
  });

  test('simulated trackers map to the right cars; online, offline, no signal and no tracker are told apart', async () => {
    assert.ok((await service.ensureSimulatedTrackers()) > 3);
    const sync = await service.syncLatest(new Date(), { force: true });
    assert.equal(sync.error, null);
    assert.ok(sync.stored > 0);

    const r = await api.get('/v1/staff/tracking/fleet', { token: admin.token });
    assert.equal(r.status, 200);
    assert.equal(r.body.source, 'SIMULATED');
    assert.equal(r.body.simulated, true);
    const vehicles = r.body.vehicles as Array<{ unitId: string; connection: string; tracker: { deviceId: string } | null; position: { lat: number } | null }>;
    const by = (c: string) => vehicles.filter((v) => v.connection === c);
    assert.ok(by('ONLINE').length >= 2, 'moving and parked test cars are online');
    assert.equal(by('NO_TRACKER').length, 1, 'the last car has no tracker');
    assert.ok(by('NO_SIGNAL').some((v) => v.tracker?.deviceId === 'SIM-006'));
    assert.ok(by('OFFLINE').some((v) => v.tracker?.deviceId === 'SIM-003'), 'the offline test tracker reported 3 h ago');
    const offline = vehicles.find((v) => v.tracker?.deviceId === 'SIM-003')!;
    assert.ok(offline.position, 'an offline car still shows its last known location');

    // Mapping: each tracker row points at exactly the car shown with it.
    const rows = await h.db.query<{ device_id: string; unit_id: string }>(h.db.pool, `SELECT device_id, unit_id FROM gps_trackers WHERE unit_id IS NOT NULL`);
    for (const row of rows) assert.equal(vehicles.find((v) => v.unitId === row.unit_id)?.tracker?.deviceId, row.device_id);
  });

  test('fleet views are audited (throttled); history needs tracking:history and every request is audited', async () => {
    const audits = await h.db.query<{ n: string }>(h.db.pool, `SELECT count(*)::text AS n FROM audit_log WHERE action = 'tracking.fleet.view' AND actor_id = $1`, [admin.userId]);
    assert.equal(audits[0]!.n, '1');

    const fleet = await api.get('/v1/staff/tracking/fleet', { token: admin.token });
    const moving = (fleet.body.vehicles as Array<{ unitId: string; tracker: { deviceId: string } | null }>).find((v) => v.tracker?.deviceId === 'SIM-001')!;

    const viewer = await helpers.staffLogin(h, 'STAFF', ['tracking:view']);
    assert.equal((await api.get('/v1/staff/tracking/fleet', { token: viewer.token })).status, 200);
    assert.equal((await api.get(`/v1/staff/tracking/units/${moving.unitId}/history`, { token: viewer.token })).status, 403);

    const to = new Date();
    const from = new Date(to.getTime() - 3 * 3_600_000);
    const q = `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
    const hist = await api.get(`/v1/staff/tracking/units/${moving.unitId}/history?${q}`, { token: admin.token });
    assert.equal(hist.status, 200, JSON.stringify(hist.body));
    assert.equal(hist.body.simulated, true);
    assert.ok(hist.body.totalPoints > 100);
    assert.ok(hist.body.points.length <= 2000);
    assert.ok(hist.body.trips.length >= 3, `trips: ${hist.body.trips.length}`);
    assert.ok(hist.body.stops.length >= 3);
    for (const t of hist.body.trips) assert.ok(t.distanceKm > 0 && t.minutes > 0);

    const logged = await h.db.query<{ n: string }>(h.db.pool, `SELECT count(*)::text AS n FROM audit_log WHERE action = 'tracking.history.view' AND entity_id = $1`, [moving.unitId]);
    assert.equal(logged[0]!.n, '1');

    // Ranges: start after end, more than 7 days, bad dates.
    assert.equal((await api.get(`/v1/staff/tracking/units/${moving.unitId}/history?from=${encodeURIComponent(to.toISOString())}&to=${encodeURIComponent(from.toISOString())}`, { token: admin.token })).status, 400);
    assert.equal((await api.get(`/v1/staff/tracking/units/${moving.unitId}/history?from=2026-11-01T00:00:00Z&to=2026-11-20T00:00:00Z`, { token: admin.token })).status, 400);
    assert.equal((await api.get(`/v1/staff/tracking/units/${moving.unitId}/history?from=last-week`, { token: admin.token })).status, 400);
    assert.equal((await api.get(`/v1/staff/tracking/units/not-a-car/history`, { token: admin.token })).status, 400);
  });

  test('a car without data says so instead of inventing trips', async () => {
    const fleet = await api.get('/v1/staff/tracking/fleet', { token: admin.token });
    const vehicles = fleet.body.vehicles as Array<{ unitId: string; connection: string }>;
    const none = vehicles.find((v) => v.connection === 'NO_TRACKER')!;
    const r = await api.get(`/v1/staff/tracking/units/${none.unitId}/history`, { token: admin.token });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.trips, []);
    assert.match(r.body.note, /No GPS tracker/);
    const silent = vehicles.find((v) => v.connection === 'NO_SIGNAL')!;
    const s = await api.get(`/v1/staff/tracking/units/${silent.unitId}/history`, { token: admin.token });
    assert.deepEqual(s.body.trips, []);
    assert.match(s.body.note, /No GPS data/);
  });

  test('linking trackers: needs vehicles:manage, one tracker per car, unlinking keeps the car listed', async () => {
    const fleet = await api.get('/v1/staff/tracking/fleet', { token: admin.token });
    const vehicles = fleet.body.vehicles as Array<{ unitId: string; connection: string; tracker: { deviceId: string } | null }>;
    const bare = vehicles.find((v) => v.connection === 'NO_TRACKER')!;
    const taken = vehicles.find((v) => v.tracker?.deviceId === 'SIM-002')!;

    const viewer = await helpers.staffLogin(h, 'STAFF', ['tracking:view']);
    assert.equal((await api.put(`/v1/staff/tracking/units/${bare.unitId}/tracker`, { deviceId: '867530912345678' }, { token: viewer.token })).status, 403);
    assert.equal((await api.put(`/v1/staff/tracking/units/${bare.unitId}/tracker`, { deviceId: 'bad id!' }, { token: admin.token })).status, 400);
    const inUse = await api.put(`/v1/staff/tracking/units/${bare.unitId}/tracker`, { deviceId: 'SIM-002' }, { token: admin.token });
    assert.equal(inUse.status, 409);
    assert.equal(inUse.body.error.code, 'TRACKER_IN_USE');

    const ok = await api.put(`/v1/staff/tracking/units/${bare.unitId}/tracker`, { deviceId: 'SIM-099', label: 'Glovebox' }, { token: admin.token });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.vehicles[0].tracker.deviceId, 'SIM-099');
    assert.equal(ok.body.vehicles[0].connection, 'NO_SIGNAL');
    await service.syncLatest(new Date(), { force: true });
    const after = await api.get(`/v1/staff/tracking/units/${bare.unitId}`, { token: admin.token });
    assert.equal(after.body.vehicles[0].connection, 'ONLINE');

    assert.equal((await api.del(`/v1/staff/tracking/units/${taken.unitId}/tracker`, undefined, { token: admin.token })).status, 204);
    const again = await api.get(`/v1/staff/tracking/units/${taken.unitId}`, { token: admin.token });
    assert.equal(again.body.vehicles[0].connection, 'NO_TRACKER');
    const trackers = await api.get('/v1/staff/tracking/trackers', { token: admin.token });
    assert.ok((trackers.body as Array<{ deviceId: string; unitId: string | null }>).some((t) => t.deviceId === 'SIM-002' && t.unitId === null));
    const logged = await h.db.query<{ action: string }>(h.db.pool, `SELECT action FROM audit_log WHERE action LIKE 'tracking.tracker.%'`);
    assert.deepEqual(logged.map((l) => l.action).sort(), ['tracking.tracker.link', 'tracking.tracker.unlink']);
  });

  test('provider failures are reported, back off, and recover; invalid fixes are dropped', async () => {
    let calls = 0;
    let mode: 'fail' | 'bad' = 'fail';
    const flaky = {
      source: 'SIMULATED' as const,
      async latest(ids: string[], now: Date) {
        calls++;
        if (mode === 'fail') throw new Error('ECONNRESET');
        return ids.map((deviceId) => ({ deviceId, lat: 0, lng: 0, fixAt: now }));
      },
      async history() {
        return [];
      },
    };
    const t = new Date();
    const r1 = await service.syncLatest(t, { provider: flaky, force: true });
    assert.match(r1.error ?? '', /Could not reach the GPS provider/);
    const r2 = await service.syncLatest(new Date(t.getTime() + 1000), { provider: flaky });
    assert.equal(r2.skipped, 'BACKING_OFF');
    assert.equal(calls, 1, 'no request while backing off');
    const fleet = await api.get('/v1/staff/tracking/fleet', { token: admin.token });
    assert.match(fleet.body.syncError, /Could not reach/);

    mode = 'bad';
    const r3 = await service.syncLatest(new Date(t.getTime() + 2000), { provider: flaky, force: true });
    assert.equal(r3.error, null);
    assert.equal(r3.stored, 0);
    assert.ok((r3.rejected.NO_GPS_LOCK ?? 0) > 0);
  });

  test('the Pinpoint connector reports that it is not connected yet and stores nothing', async () => {
    await assert.rejects(() => providers.pinpointProvider.latest(['867530912345678'], new Date()), /not connected yet|not written yet/);
    const r = await service.syncLatest(new Date(), { provider: providers.pinpointProvider, force: true });
    assert.equal(r.stored, 0);
  });
});
