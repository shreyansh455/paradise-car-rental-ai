/// <reference types="jest" />
import { countdown, dateTime, groupIndian, istDateKey, istParts, istToDate, prettyPhone, rentalDays, rupees, time } from '@/lib/format';

describe('money', () => {
  it('uses Indian digit grouping', () => {
    expect(groupIndian(1234567)).toBe('12,34,567');
    expect(groupIndian(999)).toBe('999');
    expect(groupIndian(100000)).toBe('1,00,000');
  });
  it('formats paise as rupees, showing paise only when present', () => {
    expect(rupees(220000)).toBe('₹2,200');
    expect(rupees(459600)).toBe('₹4,596');
    expect(rupees(123456789)).toBe('₹12,34,567.89');
  });
});

describe('Indian time', () => {
  it('round-trips wall-clock IST regardless of the device time zone', () => {
    const d = istToDate(2026, 11, 4, 0, 30); // 4 Dec 2026, 00:30 IST
    expect(d.toISOString()).toBe('2026-12-03T19:00:00.000Z');
    expect(istParts(d)).toMatchObject({ y: 2026, m: 11, d: 4, h: 0, min: 30, wd: 5 });
    expect(istDateKey(d)).toBe('2026-12-04');
  });
  it('formats times and dates for display', () => {
    const d = new Date('2026-12-14T10:05:00+05:30');
    expect(time(d)).toBe('10:05 AM');
    expect(time(new Date('2026-12-14T00:00:00+05:30'))).toBe('12:00 AM');
    expect(time(new Date('2026-12-14T12:30:00+05:30'))).toBe('12:30 PM');
    expect(dateTime(d)).toBe('Mon, 14 Dec · 10:05 AM');
  });
  it('counts rental days per started 24 hours', () => {
    const a = new Date('2026-12-14T10:00:00+05:30');
    expect(rentalDays(a, new Date(a.getTime() + 5 * 3_600_000))).toBe(1);
    expect(rentalDays(a, new Date(a.getTime() + 49 * 3_600_000))).toBe(3);
  });
  it('shows a readable countdown and nothing once passed', () => {
    const now = Date.parse('2026-12-14T10:00:00Z');
    expect(countdown(new Date(now + 45 * 60_000), now)).toBe('45 min');
    expect(countdown(new Date(now + 125 * 60_000), now)).toBe('2 h 5 min');
    expect(countdown(new Date(now - 1000), now)).toBe('');
  });
});

it('prints phone numbers in the Indian style', () => {
  expect(prettyPhone('+919876543210')).toBe('+91 98765 43210');
});
