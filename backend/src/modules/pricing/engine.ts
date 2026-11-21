import { addDays, istDate, istWeekday } from '../../lib/format.ts';
import type { PriceBreakdown, PriceFactor } from '../../../../shared/api-types.ts';
import type { Settings } from '../../lib/settings.ts';

/**
 * Explainable rental price engine. Pure function: same inputs, same price.
 *
 *   daily price = clamp(base × day factors × trip factors, floor, ceiling)
 *   day factors:  weekend (Fri–Sun), festival/holiday events
 *   trip factors: booking lead time, trip duration, demand model (bounded)
 *
 * All multipliers are in basis points (10000 = ×1.00) and all money is integer paise.
 */

export const PRICING_VERSION = 'rules-v1';
const DAY_MS = 86_400_000;
const BP = 10_000;

export interface PricingVehicle {
  basePricePaise: number;
  minPricePaise: number | null;
  maxPricePaise: number | null;
  securityDepositPaise: number;
}

export interface PricingEvent {
  name: string;
  startsOn: string;
  endsOn: string;
  multiplierBp: number;
}

export interface DemandSignal {
  /** Multiplier from the demand model, in basis points. Ignored unless active. */
  multiplierBp: number;
  active: boolean;
  note: string;
}

export interface PricingInput {
  vehicle: PricingVehicle;
  pickupAt: Date;
  dropAt: Date;
  now: Date;
  settings: Settings;
  events: PricingEvent[];
  demand: DemandSignal;
}

export function rentalDaysFor(pickupAt: Date, dropAt: Date): number {
  return Math.max(1, Math.ceil((dropAt.getTime() - pickupAt.getTime()) / DAY_MS));
}

/**
 * Weekend extension offer (settings.pricing.weekendExtension*): for a pickup on Friday, Saturday or Sunday (India
 * time) on or before the end date, a trip of at least N full days does not pay for up to H extra hours.
 * Returns the hours given free, or 0 when the offer does not apply.
 */
export function weekendExtensionHours(pickupAt: Date, dropAt: Date, p: Settings['pricing']): number {
  if (!p.weekendExtensionEnabled) return 0;
  if (p.weekendExtensionEndsOn && istDate(pickupAt) > p.weekendExtensionEndsOn) return 0;
  const weekday = istWeekday(pickupAt);
  if (weekday !== 5 && weekday !== 6 && weekday !== 0) return 0;
  const ms = dropAt.getTime() - pickupAt.getTime();
  const fullDays = Math.floor(ms / DAY_MS);
  const extraMs = ms - fullDays * DAY_MS;
  if (fullDays < p.weekendExtensionMinDays || extraMs <= 0 || extraMs > p.weekendExtensionHours * 3_600_000) return 0;
  return Math.round((extraMs / 3_600_000) * 10) / 10;
}

const pct = (bp: number) => Math.round(((bp - BP) / BP) * 1000) / 10;
const applyBp = (amount: number, bp: number) => Math.round((amount * bp) / BP);
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function calculatePrice(input: PricingInput): PriceBreakdown {
  const { vehicle, pickupAt, dropAt, now, settings, events, demand } = input;
  const p = settings.pricing;
  const freeHours = weekendExtensionHours(pickupAt, dropAt, p);
  // With the weekend offer the extra hours are not a charged day.
  const days = freeHours ? rentalDaysFor(pickupAt, dropAt) - 1 : rentalDaysFor(pickupAt, dropAt);
  const base = vehicle.basePricePaise;
  const floor = vehicle.minPricePaise ?? applyBp(base, p.defaultFloorBp);
  const ceiling = vehicle.maxPricePaise ?? applyBp(base, p.defaultCeilingBp);

  // ---- trip-level factors
  const tripFactors: { factor: PriceFactor; bp: number }[] = [];
  const leadMs = pickupAt.getTime() - now.getTime();
  if (p.earlyBirdEnabled && leadMs >= p.earlyBirdDays * DAY_MS) {
    tripFactors.push({ bp: p.earlyBirdMultiplierBp, factor: { code: 'LEAD_TIME_EARLY', label: `Booked ${p.earlyBirdDays}+ days ahead`, percent: pct(p.earlyBirdMultiplierBp), scope: 'Whole trip' } });
  } else if (p.lastMinuteEnabled && leadMs < p.lastMinuteHours * 3_600_000) {
    tripFactors.push({ bp: p.lastMinuteMultiplierBp, factor: { code: 'LEAD_TIME_LAST_MINUTE', label: `Pickup within ${p.lastMinuteHours} hours`, percent: pct(p.lastMinuteMultiplierBp), scope: 'Whole trip' } });
  }
  if (p.durationEnabled && days >= 7) {
    tripFactors.push({ bp: p.duration7MultiplierBp, factor: { code: 'DURATION', label: '7+ day trip', percent: pct(p.duration7MultiplierBp), scope: 'Whole trip' } });
  } else if (p.durationEnabled && days >= 3) {
    tripFactors.push({ bp: p.duration3MultiplierBp, factor: { code: 'DURATION', label: '3+ day trip', percent: pct(p.duration3MultiplierBp), scope: 'Whole trip' } });
  }
  let demandBp = BP;
  if (p.demandEnabled && demand.active) {
    demandBp = Math.min(p.demandMaxBp, Math.max(p.demandMinBp, Math.round(demand.multiplierBp)));
    if (demandBp !== BP) {
      tripFactors.push({ bp: demandBp, factor: { code: 'DEMAND', label: demandBp > BP ? 'High demand for these dates' : 'Low demand for these dates', percent: pct(demandBp), scope: 'Whole trip' } });
    }
  }
  const tripBp = tripFactors.reduce((acc, f) => Math.round((acc * f.bp) / BP), BP);

  // ---- per-day factors
  const weekendDays: string[] = [];
  const eventDays = new Map<string, { bp: number; days: number }>();
  let floorDays = 0;
  let ceilingDays = 0;
  const priced: { date: string; pricePaise: number }[] = [];

  for (let i = 0; i < days; i++) {
    const dayStart = new Date(pickupAt.getTime() + i * DAY_MS);
    const date = istDate(dayStart);
    const weekday = istWeekday(dayStart);
    let dayBp = BP;
    if (p.weekendEnabled && (weekday === 5 || weekday === 6 || weekday === 0)) {
      dayBp = Math.round((dayBp * p.weekendMultiplierBp) / BP);
      weekendDays.push(DAY_NAMES[weekday]!);
    }
    // Overlapping events do not stack: the strongest one applies.
    const matching = events.filter((e) => e.startsOn <= date && date <= e.endsOn);
    if (matching.length) {
      const top = matching.reduce((a, b) => (Math.abs(b.multiplierBp - BP) > Math.abs(a.multiplierBp - BP) ? b : a));
      dayBp = Math.round((dayBp * top.multiplierBp) / BP);
      const agg = eventDays.get(top.name) ?? { bp: top.multiplierBp, days: 0 };
      agg.days += 1;
      eventDays.set(top.name, agg);
    }
    let price = applyBp(applyBp(base, dayBp), tripBp);
    if (price < floor) {
      price = floor;
      floorDays++;
    } else if (price > ceiling) {
      price = ceiling;
      ceilingDays++;
    }
    priced.push({ date, pricePaise: price });
  }

  const factors: PriceFactor[] = [];
  if (weekendDays.length) {
    factors.push({ code: 'WEEKEND', label: 'Weekend', percent: pct(p.weekendMultiplierBp), scope: `${weekendDays.length} of ${days} ${days === 1 ? 'day' : 'days'} (${[...new Set(weekendDays)].join(', ')})` });
  }
  for (const [name, e] of eventDays) {
    factors.push({ code: 'EVENT', label: name, percent: pct(e.bp), scope: `${e.days} of ${days} ${days === 1 ? 'day' : 'days'}` });
  }
  factors.push(...tripFactors.map((f) => f.factor));
  if (freeHours) {
    factors.push({ code: 'WEEKEND_EXTENSION', label: `Weekend offer: ${p.weekendExtensionHours} hours free`, percent: 0, scope: `${freeHours} extra ${freeHours === 1 ? 'hour' : 'hours'} not charged (1 day saved)` });
  }
  if (floorDays) factors.push({ code: 'FLOOR', label: 'Minimum daily price applied', percent: 0, scope: `${floorDays} of ${days} days` });
  if (ceilingDays) factors.push({ code: 'CEILING', label: 'Maximum daily price applied', percent: 0, scope: `${ceilingDays} of ${days} days` });

  const rental = priced.reduce((s, d) => s + d.pricePaise, 0);
  const gst = applyBp(rental, settings.gstRateBp);
  const deposit = vehicle.securityDepositPaise;

  return {
    rentalDays: days,
    basePricePaise: base,
    baseSubtotalPaise: base * days,
    adjustmentsPaise: rental - base * days,
    rentalPaise: rental,
    gstRateBasisPoints: settings.gstRateBp,
    gstPaise: gst,
    securityDepositPaise: deposit,
    totalPaise: rental + gst,
    payablePaise: rental + gst + deposit,
    factors,
    days: priced,
    pricingVersion: PRICING_VERSION,
    demandModel: { active: p.demandEnabled && demand.active, note: demand.note },
  };
}

/** Event calendar rows covering a trip, for the engine. */
export function eventWindow(pickupAt: Date, dropAt: Date): { from: string; to: string } {
  return { from: istDate(pickupAt), to: addDays(istDate(dropAt), 1) };
}
