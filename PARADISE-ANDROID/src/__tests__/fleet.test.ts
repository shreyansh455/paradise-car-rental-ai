import { last12Months, presetRange, rupeesShort, rupeesSigned, serviceStatus, todayIst } from '@/lib/fleet';

/** The pure helpers behind the admin dashboards. Money and totals themselves are computed by the API. */
describe('admin date ranges (India time)', () => {
  beforeAll(() => {
    jest.useFakeTimers();
    // 21 Nov 2026, 23:30 IST = 18:00 UTC (a Saturday). The phone's own time zone (TZ) must not matter.
    jest.setSystemTime(new Date('2026-11-21T18:00:00Z'));
  });
  afterAll(() => jest.useRealTimers());

  it('uses the India date even late at night', () => {
    expect(todayIst()).toBe('2026-11-21');
    jest.setSystemTime(new Date('2026-11-21T19:00:00Z')); // 00:30 IST on the 22nd
    expect(todayIst()).toBe('2026-11-22');
    jest.setSystemTime(new Date('2026-11-21T18:00:00Z'));
  });

  it('gives today, week (from Monday), month and year', () => {
    expect(presetRange('today')).toEqual({ from: '2026-11-21', to: '2026-11-21' });
    expect(presetRange('week')).toEqual({ from: '2026-11-16', to: '2026-11-21' });
    expect(presetRange('month')).toEqual({ from: '2026-11-01', to: '2026-11-21' });
    expect(presetRange('year')).toEqual({ from: '2026-01-01', to: '2026-11-21' });
    expect(last12Months()).toEqual({ from: '2025-12-01', to: '2026-11-21' });
  });
});

describe('money and service labels', () => {
  it('formats compact and signed rupees', () => {
    expect(rupeesShort(1_240_000)).toBe('₹12.4K');
    expect(rupeesShort(12_000_000)).toBe('₹1.2L');
    expect(rupeesSigned(-1_240_000)).toBe('−₹12.4K');
  });

  it('reports service due by km and by date', () => {
    const base = { serviceIntervalKm: 10000, lastServiceKm: 40000, nextServiceDueOn: null };
    expect(serviceStatus({ ...base, kmToService: -500, serviceAlert: 'OVERDUE' }).tone).toBe('danger');
    expect(serviceStatus({ ...base, kmToService: 600, serviceAlert: 'DUE_SOON' }).label).toBe('Service due in 600 km');
    expect(serviceStatus({ ...base, kmToService: 6000, serviceAlert: 'OK' }).tone).toBe('neutral');
    expect(serviceStatus({ ...base, kmToService: 6000, serviceAlert: 'OVERDUE', nextServiceDueOn: '2000-01-01' }).tone).toBe('danger');
  });
});
