/**
 * Formatting helpers. Implemented without Intl so output is identical on every Android
 * build and Hermes configuration. India has no daylight saving: IST is always UTC+05:30.
 */

const IST_OFFSET_MS = 330 * 60_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Indian digit grouping: 1,23,45,678 */
export function groupIndian(n: number): string {
  const [int, frac] = Math.abs(n).toFixed(2).split('.') as [string, string];
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  const grouped = rest ? `${rest},${last3}` : last3;
  return `${n < 0 ? '-' : ''}${grouped}${frac !== '00' ? `.${frac}` : ''}`;
}

export function rupees(paise: number): string {
  return `₹${groupIndian(paise / 100)}`;
}

/** Wall-clock parts of an instant in India. */
export function istParts(d: Date) {
  const s = new Date(d.getTime() + IST_OFFSET_MS);
  return { y: s.getUTCFullYear(), m: s.getUTCMonth(), d: s.getUTCDate(), wd: s.getUTCDay(), h: s.getUTCHours(), min: s.getUTCMinutes() };
}

export function istDateKey(d: Date): string {
  const p = istParts(d);
  return `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** Instant for a wall-clock time in India. */
export function istToDate(y: number, m: number, day: number, h = 0, min = 0): Date {
  return new Date(Date.UTC(y, m, day, h, min) - IST_OFFSET_MS);
}

export function time(d: Date): string {
  const p = istParts(d);
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  return `${h12}:${String(p.min).padStart(2, '0')} ${p.h < 12 ? 'AM' : 'PM'}`;
}

/** "Sat, 14 Dec" */
export function shortDate(d: Date): string {
  const p = istParts(d);
  return `${DAYS[p.wd]}, ${p.d} ${MONTHS[p.m]}`;
}

/** "Sat, 14 Dec · 10:00 AM" */
export function dateTime(d: Date | string): string {
  const x = typeof d === 'string' ? new Date(d) : d;
  return `${shortDate(x)} · ${time(x)}`;
}

/** "14 Dec 2026" */
export function longDate(d: Date | string): string {
  const p = istParts(typeof d === 'string' ? new Date(d) : d);
  return `${p.d} ${MONTHS[p.m]} ${p.y}`;
}

export function monthTitle(y: number, m: number): string {
  return `${MONTHS_LONG[m]} ${y}`;
}

export function relative(d: Date | string, now = Date.now()): string {
  const t = (typeof d === 'string' ? new Date(d) : d).getTime();
  const diff = Math.round((now - t) / 60_000);
  if (diff < 1) return 'just now';
  if (diff < 60) return `${diff} min ago`;
  if (diff < 24 * 60) return `${Math.floor(diff / 60)} h ago`;
  if (diff < 7 * 24 * 60) return `${Math.floor(diff / (24 * 60))} d ago`;
  return longDate(new Date(t));
}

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

export function rentalDays(pickup: Date, drop: Date): number {
  return Math.max(1, Math.ceil((drop.getTime() - pickup.getTime()) / 86_400_000));
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function initials(name: string | null | undefined): string {
  if (!name) return 'P';
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]!.toUpperCase())
    .join('');
}

/** Display an Indian mobile as "+91 98765 43210". */
export function prettyPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const d = phone.replace(/\D/g, '').slice(-10);
  return `+91 ${d.slice(0, 5)} ${d.slice(5)}`;
}

export function cityName(code: string, cities?: { code: string; name: string }[]): string {
  return cities?.find((c) => c.code === code)?.name ?? code.charAt(0) + code.slice(1).toLowerCase();
}
