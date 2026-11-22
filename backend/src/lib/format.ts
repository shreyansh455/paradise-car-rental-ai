import { badRequest } from './errors.ts';

export const IST = 'Asia/Kolkata';
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // India has no daylight saving time.

/** Normalise an Indian mobile number to +91XXXXXXXXXX, or throw. */
export function normalizePhone(input: string, field = 'phone'): string {
  const digits = input.replace(/[\s\-()]/g, '');
  const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(digits);
  if (!m) throw badRequest('INVALID_PHONE', 'Enter a valid 10-digit Indian mobile number.', { [field]: 'Enter a valid 10-digit Indian mobile number.' });
  return `+91${m[1]}`;
}

export function tryNormalizePhone(input: string): string | null {
  try {
    return normalizePhone(input);
  } catch {
    return null;
  }
}

export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

export function maskPhone(phone: string): string {
  return `+91 ••••• •${phone.slice(-4)}`;
}

export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 2)}${'•'.repeat(Math.max(1, local.length - 2))}@${domain}`;
}

/** Indian calendar date (YYYY-MM-DD) for an instant. */
export function istDate(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Day of week in India: 0 = Sunday … 6 = Saturday. */
export function istWeekday(d: Date): number {
  return new Date(d.getTime() + IST_OFFSET_MS).getUTCDay();
}

/** Midnight IST at the start of the given Indian date, as a UTC instant. */
export function istMidnight(date: string): Date {
  return new Date(Date.parse(`${date}T00:00:00Z`) - IST_OFFSET_MS);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function formatRupees(paise: number): string {
  const rupees = paise / 100;
  return `₹${rupees.toLocaleString('en-IN', { minimumFractionDigits: rupees % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

export function formatIst(d: Date): string {
  return d.toLocaleString('en-IN', { timeZone: IST, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const OFFLINE_LABEL: Record<string, string> = { CASH: 'cash', UPI: 'UPI', CARD: 'card', BANK_TRANSFER: 'bank transfer' };
/** How a counter payment reads on screens and invoices, e.g. "bank transfer". */
export const offlineMethodLabel = (m: string | null) => (m ? (OFFLINE_LABEL[m] ?? m) : 'offline');

/** Test checkout methods (D-027) in words. */
export const demoMethodLabel = (m: string | null) => ({ upi: 'UPI', card: 'card', netbanking: 'net banking' })[m ?? ''] ?? 'test';
