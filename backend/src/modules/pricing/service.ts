import { config } from '../../config.ts';
import { query, type Db } from '../../db/pool.ts';
import { log } from '../../lib/logger.ts';
import { istDate } from '../../lib/format.ts';
import { getSettings } from '../../lib/settings.ts';
import { calculatePrice, eventWindow, type DemandSignal, type PricingVehicle } from './engine.ts';
import type { PriceBreakdown } from '../../../../shared/api-types.ts';

/**
 * Asks the optional Python pricing service for a demand multiplier.
 * The service only returns an active factor once its model has been trained on real
 * booking history and has beaten the baseline in back-testing; otherwise rules alone apply.
 */
async function demandSignal(vehicle: { id: string; category: string }, city: string, pickupAt: Date, dropAt: Date): Promise<DemandSignal> {
  if (!config.PRICING_SERVICE_URL) return { active: false, multiplierBp: 10000, note: 'Demand model not connected; prices use published rules only.' };
  try {
    const res = await fetch(`${config.PRICING_SERVICE_URL}/v1/demand-factor`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ vehicle_id: vehicle.id, category: vehicle.category, city, pickup_date: istDate(pickupAt), drop_date: istDate(dropAt) }),
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const body = (await res.json()) as { active: boolean; multiplier: number; note: string };
    return { active: Boolean(body.active), multiplierBp: Math.round(Number(body.multiplier) * 10000) || 10000, note: String(body.note ?? '').slice(0, 200) };
  } catch (err) {
    log.warn('pricing service unavailable; using rules only', { err: (err as Error).message });
    return { active: false, multiplierBp: 10000, note: 'Demand model unavailable; prices use published rules only.' };
  }
}

export interface PricedVehicleRow extends PricingVehicle {
  id: string;
  category: string;
}

export async function priceTrip(db: Db, vehicle: PricedVehicleRow, city: string, pickupAt: Date, dropAt: Date, now = new Date()): Promise<PriceBreakdown> {
  const settings = await getSettings();
  const w = eventWindow(pickupAt, dropAt);
  const events = await query<{ name: string; starts_on: string; ends_on: string; multiplier_bp: number; override_price_paise: number | null }>(
    db,
    `SELECT name, starts_on, ends_on, multiplier_bp, override_price_paise FROM pricing_events
      WHERE is_active AND starts_on < $2 AND ends_on >= $1
        AND (city_code IS NULL OR city_code = $3)
        AND (vehicle_id IS NULL OR vehicle_id = $4)
        AND (category IS NULL OR category = $5)
      ORDER BY (vehicle_id IS NOT NULL) DESC, (category IS NOT NULL) DESC, created_at DESC`,
    [w.from, w.to, city, vehicle.id, vehicle.category],
  );
  const vehicleOverride = events.find((e) => e.override_price_paise !== null);
  const effectiveVehicle = vehicleOverride
    ? { ...vehicle, basePricePaise: vehicleOverride.override_price_paise! }
    : vehicle;
  const demand = settings.pricing.demandEnabled ? await demandSignal(vehicle, city, pickupAt, dropAt) : { active: false, multiplierBp: 10000, note: 'Demand pricing switched off by admin.' };
  return calculatePrice({
    vehicle: effectiveVehicle,
    pickupAt,
    dropAt,
    now,
    settings,
    events: events.filter((e) => e.override_price_paise === null).map((e) => ({ name: e.name, startsOn: e.starts_on, endsOn: e.ends_on, multiplierBp: e.multiplier_bp })),
    demand,
  });
}
