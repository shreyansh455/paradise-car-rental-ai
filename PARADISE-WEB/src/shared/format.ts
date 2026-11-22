/**
 * Display formatting for the website (same output as the app's lib/format.ts). Display only: prices, days and
 * availability always come from the API. India has no daylight saving: IST is always UTC+05:30.
 */

const IST_OFFSET_MS = 330 * 60_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Indian digit grouping: 1,23,45,678 */
export function groupIndian(n: number): string {
  const [int, frac] = Math.abs(n).toFixed(2).split('.') as [string, string];
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  const grouped = rest ? `${rest},${last3}` : last3;
  return `${n < 0 ? '-' : ''}${grouped}${frac !== '00' ? `.${frac}` : ''}`;
}

/** Paise → "₹1,23,456" */
export const rupees = (paise: number) => `₹${groupIndian(paise / 100)}`;

/** Wall-clock parts of an instant in India. */
export function istParts(d: Date) {
  const s = new Date(d.getTime() + IST_OFFSET_MS);
  return { y: s.getUTCFullYear(), m: s.getUTCMonth(), d: s.getUTCDate(), wd: s.getUTCDay(), h: s.getUTCHours(), min: s.getUTCMinutes() };
}

/** "YYYY-MM-DD" (India date) */
export function istDateKey(d: Date): string {
  const p = istParts(d);
  return `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** "HH:MM" (India time, 24 h) */
export function istTimeKey(d: Date): string {
  const p = istParts(d);
  return `${String(p.h).padStart(2, '0')}:${String(p.min).padStart(2, '0')}`;
}

/** Instant for a wall-clock time in India. */
export function istToDate(y: number, m: number, day: number, h = 0, min = 0): Date {
  return new Date(Date.UTC(y, m, day, h, min) - IST_OFFSET_MS);
}

/** "YYYY-MM-DD" + "HH:MM" in India → instant (null when either is incomplete). */
export function fromIstKeys(date: string, time: string): Date | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const tm = /^(\d{2}):(\d{2})$/.exec(time);
  if (!dm || !tm) return null;
  return istToDate(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]));
}

export function time(d: Date | string): string {
  const p = istParts(typeof d === 'string' ? new Date(d) : d);
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  return `${h12}:${String(p.min).padStart(2, '0')} ${p.h < 12 ? 'AM' : 'PM'}`;
}

/** "Sat, 14 Dec" */
export function shortDate(d: Date | string): string {
  const p = istParts(typeof d === 'string' ? new Date(d) : d);
  return `${DAYS[p.wd]}, ${p.d} ${MONTHS[p.m]}`;
}

/** "Sat, 14 Dec · 10:00 AM" */
export const dateTime = (d: Date | string) => `${shortDate(d)} · ${time(d)}`;

/** "1 h 20 min" until a deadline; "" once passed. */
export function countdown(to: Date | string, now = Date.now()): string {
  const ms = (typeof to === 'string' ? new Date(to) : to).getTime() - now;
  if (ms <= 0) return '';
  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Default trip, as in the app: tomorrow 10:00 → the day after 10:00 (India time). */
export function defaultTrip(): { pickupAt: Date; dropAt: Date } {
  const t = istParts(new Date(Date.now() + 86_400_000));
  const pickupAt = istToDate(t.y, t.m, t.d, 10, 0);
  return { pickupAt, dropAt: new Date(pickupAt.getTime() + 86_400_000) };
}
