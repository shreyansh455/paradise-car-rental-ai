/// <reference types="jest" />
import { ago, historyShapes, matches, rangeFor } from '@/lib/tracking';
import type { TrackedVehicle, TrackingHistoryResponse } from '@shared/api-types';

const vehicle = (over: Partial<TrackedVehicle>): TrackedVehicle => ({
  unitId: 'u', vehicleId: 'v', name: 'Car', brand: 'B', category: 'SUV', imageUrl: null, registrationNumber: null, homeCity: null,
  state: 'AVAILABLE', booking: null, tracker: null, position: null, receivedAt: null, connection: 'NO_TRACKER', ...over,
});
const fix = (min: number, lng: number) => ({ lat: 21.2, lng, fixAt: new Date(Date.UTC(2026, 10, 22, 4, min)).toISOString(), speedKmh: 30, heading: null, ignition: true });

describe('Live fleet helpers', () => {
  it('draws no line across a data gap of more than 10 minutes', () => {
    const h = { points: [fix(0, 81.1), fix(1, 81.11), fix(2, 81.12), fix(30, 81.3), fix(31, 81.31)], trips: [], stops: [] } as unknown as TrackingHistoryResponse;
    const { lines } = historyShapes(h);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveLength(3);
    expect(lines[1]).toHaveLength(2);
  });

  it('marks trip starts, ends and stops', () => {
    const h = {
      points: [],
      trips: [{ start: { lat: 1, lng: 2 }, end: { lat: 3, lng: 4 } }],
      stops: [{ lat: 5, lng: 6 }],
    } as unknown as TrackingHistoryResponse;
    expect(historyShapes(h).marks.map((m) => m.kind).sort()).toEqual(['end', 'start', 'stop']);
  });

  it('filters: available includes booked, rented includes overdue, offline includes never-seen trackers', () => {
    expect(matches(vehicle({ state: 'BOOKED' }), 'all')).toBe(true);
    expect(matches(vehicle({ state: 'OVERDUE' }), 'rented')).toBe(true);
    expect(matches(vehicle({ connection: 'NO_SIGNAL' }), 'offline')).toBe(true);
    expect(matches(vehicle({ connection: 'NO_TRACKER' }), 'offline')).toBe(false);
    expect(matches(vehicle({ state: 'MAINTENANCE' }), 'maintenance')).toBe(true);
    expect(matches(vehicle({ state: 'AVAILABLE' }), 'maintenance')).toBe(false);
  });

  it('count chips filter: online is a fresh tracker, moving is online at 5 km/h or more', () => {
    const at = (speedKmh: number | null) => ({ lat: 21.2, lng: 81.3, fixAt: '2026-11-22T10:00:00Z', speedKmh, heading: null, ignition: true });
    expect(matches(vehicle({ connection: 'ONLINE', position: at(0) }), 'parked')).toBe(true);
    expect(matches(vehicle({ connection: 'ONLINE', position: at(32) }), 'parked')).toBe(false);
    expect(matches(vehicle({ connection: 'OFFLINE', position: at(40) }), 'parked')).toBe(false);
    expect(matches(vehicle({ connection: 'ONLINE', position: at(32) }), 'moving')).toBe(true);
    expect(matches(vehicle({ connection: 'ONLINE', position: at(3) }), 'moving')).toBe(false);
    // A stale tracker that last reported speed is not "moving".
    expect(matches(vehicle({ connection: 'OFFLINE', position: at(60) }), 'moving')).toBe(false);
  });

  it('day ranges are whole India-time days', () => {
    const y = rangeFor('day-1');
    expect(new Date(y.from).toISOString()).toMatch(/T18:30:00\.000Z$/); // 00:00 IST
    expect(Date.parse(y.to) - Date.parse(y.from)).toBe(86_400_000);
    expect(y.label).toBe('Yesterday');
    const t = rangeFor('today');
    expect(Date.parse(t.to)).toBeGreaterThan(Date.parse(t.from));
  });

  it('says how old a fix is', () => {
    const now = Date.parse('2026-11-22T10:00:00Z');
    expect(ago(null, now)).toBe('—');
    expect(ago('2026-11-22T09:59:55Z', now)).toBe('just now');
    expect(ago('2026-11-22T09:59:30Z', now)).toBe('30s ago');
    expect(ago('2026-11-22T09:45:00Z', now)).toBe('15 min ago');
    expect(ago('2026-11-22T07:00:00Z', now)).toBe('3 h ago');
  });
});
