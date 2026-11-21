import type { PillTone } from '@/components/Surface';
import type { ExpenseCategory, FleetUnit, FleetUnitState, ServiceType } from '@shared/api-types';
import { groupIndian } from './format';

export const FLEET_STATE: Record<FleetUnitState, { label: string; tone: PillTone }> = {
  AVAILABLE: { label: 'Available', tone: 'success' },
  BOOKED: { label: 'Booked', tone: 'accent' },
  ON_RENT: { label: 'Rented', tone: 'info' },
  OVERDUE: { label: 'Overdue return', tone: 'danger' },
  MAINTENANCE: { label: 'Under maintenance', tone: 'warning' },
  RETIRED: { label: 'Inactive', tone: 'neutral' },
};

export const SERVICE_TYPES: { key: ServiceType; label: string }[] = [
  { key: 'ROUTINE', label: 'Routine service' },
  { key: 'REPAIR', label: 'Repair' },
  { key: 'TYRES', label: 'Tyres' },
  { key: 'BATTERY', label: 'Battery' },
  { key: 'ACCIDENT', label: 'Accident' },
  { key: 'INSPECTION', label: 'Inspection' },
  { key: 'OTHER', label: 'Other' },
];
export const serviceTypeLabel = (t: ServiceType) => SERVICE_TYPES.find((s) => s.key === t)?.label ?? t;

export const EXPENSE_CATEGORIES: { key: ExpenseCategory; label: string; icon: string }[] = [
  { key: 'INSURANCE', label: 'Insurance', icon: 'shield-checkmark-outline' },
  { key: 'ROAD_TAX', label: 'Road tax', icon: 'document-text-outline' },
  { key: 'PERMIT', label: 'Permit', icon: 'ribbon-outline' },
  { key: 'PUC_FITNESS', label: 'PUC / fitness', icon: 'leaf-outline' },
  { key: 'FUEL', label: 'Fuel', icon: 'flame-outline' },
  { key: 'CLEANING', label: 'Cleaning', icon: 'sparkles-outline' },
  { key: 'PARKING_TOLL', label: 'Parking / toll', icon: 'trail-sign-outline' },
  { key: 'FINE', label: 'Fine / challan', icon: 'alert-circle-outline' },
  { key: 'ACCESSORIES', label: 'Accessories', icon: 'construct-outline' },
  { key: 'OTHER', label: 'Other', icon: 'ellipsis-horizontal-circle-outline' },
];
export const expenseLabel = (k: ExpenseCategory | ServiceType) => EXPENSE_CATEGORIES.find((e) => e.key === k)?.label ?? serviceTypeLabel(k as ServiceType);

export const BRANCHES = [
  { code: 'BHILAI', label: 'Bhilai' },
  { code: 'DURG', label: 'Durg' },
  { code: 'RAJNANDGAON', label: 'Rajnandgaon' },
] as const;
export const branchLabel = (code: string | null) => BRANCHES.find((b) => b.code === code)?.label ?? 'No branch';

/** Today's date in India time, YYYY-MM-DD. */
export const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const addDays = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export type RangePreset = 'today' | 'week' | 'month' | 'year' | 'custom';
/** India-time date range for an analytics preset (week starts on Monday). */
export function presetRange(p: Exclude<RangePreset, 'custom'>): { from: string; to: string } {
  const today = todayIst();
  if (p === 'today') return { from: today, to: today };
  if (p === 'week') {
    const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
    return { from: addDays(today, -dow), to: today };
  }
  if (p === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  return { from: `${today.slice(0, 4)}-01-01`, to: today };
}
/** First day of the month eleven months ago → today: the 12-month trend window. */
export function last12Months(): { from: string; to: string } {
  const today = todayIst();
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 11);
  return { from: d.toISOString().slice(0, 10), to: today };
}

/** "21 Nov" / "21 Nov 2026" from YYYY-MM-DD. */
export function dayLabel(ymd: string, withYear = false): string {
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}

/** Signed compact rupees: "−₹12.4K" for losses. */
export const rupeesSigned = (paise: number) => (paise < 0 ? `−${rupeesShort(-paise)}` : rupeesShort(paise));
export const percent = (x: number) => `${Math.round(x * 100)}%`;

/** "52,460 km" with Indian digit grouping. */
export const km = (n: number) => `${groupIndian(Math.round(n))} km`;

/** Whole rupees for dashboards: "₹1,24,500". */
export const rupeesWhole = (paise: number) => `₹${groupIndian(Math.round(paise / 100))}`;

/** Compact rupees for small tiles: ₹950, ₹12.4K, ₹1.2L, ₹3.4Cr. */
export function rupeesShort(paise: number): string {
  const r = paise / 100;
  if (r >= 1e7) return `₹${(r / 1e7).toFixed(1).replace(/\.0$/, '')}Cr`;
  if (r >= 1e5) return `₹${(r / 1e5).toFixed(1).replace(/\.0$/, '')}L`;
  if (r >= 1e3) return `₹${(r / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
  return `₹${Math.round(r)}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-11" → "Nov 2026" (or "Nov" when short). */
export function monthLabel(ym: string, short = false): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return short ? MONTHS[m - 1]! : `${MONTHS[m - 1]} ${y}`;
}

/** Service status for a car: how close it is to its next service. */
export function serviceStatus(u: Pick<FleetUnit, 'kmToService' | 'serviceIntervalKm' | 'lastServiceKm' | 'serviceAlert' | 'nextServiceDueOn'>): { label: string; tone: PillTone; progress: number } {
  const progress = Math.min(1, Math.max(0, 1 - u.kmToService / u.serviceIntervalKm));
  const today = todayIst();
  if (u.lastServiceKm === null && u.kmToService < 0) return { label: 'Record the last service', tone: 'warning', progress: 1 };
  if (u.kmToService < 0) return { label: `Service overdue by ${km(-u.kmToService)}`, tone: 'danger', progress: 1 };
  if (u.nextServiceDueOn && u.nextServiceDueOn < today) return { label: `Service was due on ${dayLabel(u.nextServiceDueOn)}`, tone: 'danger', progress: 1 };
  if (u.serviceAlert === 'DUE_SOON') return { label: u.kmToService <= 1000 ? `Service due in ${km(u.kmToService)}` : `Service due on ${dayLabel(u.nextServiceDueOn ?? today)}`, tone: 'warning', progress };
  return { label: `Next service in ${km(u.kmToService)}`, tone: 'neutral', progress };
}
