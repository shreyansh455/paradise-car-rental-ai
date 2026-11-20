import { one, query, type Db } from '../../db/pool.ts';
import type { DayAvailability, Vehicle, VehicleCategory, VehicleSummary, FuelType, Transmission } from '../../../../shared/api-types.ts';

export interface VehicleRow {
  id: string;
  name: string;
  brand: string;
  category: VehicleCategory;
  fuel: FuelType;
  transmission: Transmission;
  seats: number;
  base_price_paise: number;
  min_price_paise: number | null;
  max_price_paise: number | null;
  security_deposit_paise: number;
  features: string[];
  description: string | null;
  is_active: boolean;
  is_featured: boolean;
  image_url: string | null;
  available?: boolean | null;
}

/** SQL for "this allocation currently blocks inventory". Expired holds no longer count. */
export const LIVE_ALLOCATION = `a.status IN ('HELD', 'CONFIRMED', 'ACTIVE') AND (a.status <> 'HELD' OR a.hold_expires_at IS NULL OR a.hold_expires_at > now())`;

export const VEHICLE_COLUMNS = `v.id, v.name, v.brand, v.category, v.fuel, v.transmission, v.seats, v.base_price_paise, v.min_price_paise,
  v.max_price_paise, v.security_deposit_paise, v.features, v.description, v.is_active, v.is_featured,
  (SELECT url FROM vehicle_images i WHERE i.vehicle_id = v.id ORDER BY sort_order LIMIT 1) AS image_url`;

export function toSummary(r: VehicleRow): VehicleSummary {
  const s: VehicleSummary = {
    id: r.id,
    name: r.name.replace(/\s+/g, ' ').trim(),
    brand: r.brand,
    category: r.category,
    fuel: r.fuel,
    transmission: r.transmission,
    seats: r.seats,
    basePricePaise: r.base_price_paise,
    securityDepositPaise: r.security_deposit_paise,
    imageUrl: r.image_url,
    isFeatured: r.is_featured,
  };
  if (r.available !== undefined && r.available !== null) s.availableForDates = r.available;
  return s;
}

export async function getVehicleRow(db: Db, id: string): Promise<VehicleRow | undefined> {
  return one<VehicleRow>(db, `SELECT ${VEHICLE_COLUMNS} FROM vehicles v WHERE v.id = $1`, [id]);
}

export async function getVehicle(db: Db, id: string): Promise<Vehicle | undefined> {
  const r = await getVehicleRow(db, id);
  if (!r || !r.is_active) return undefined;
  const images = await query<{ url: string; alt: string | null }>(db, 'SELECT url, alt FROM vehicle_images WHERE vehicle_id = $1 ORDER BY sort_order', [id]);
  const units = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM vehicle_units WHERE vehicle_id = $1 AND status = 'ACTIVE'`, [id]);
  return { ...toSummary(r), features: r.features, description: r.description, images, unitCount: units?.n ?? 0 };
}

/** Per-day availability in Indian dates. A day is "booked" when every unit is busy for all of it. */
export async function availabilityCalendar(db: Db, vehicleId: string, from: string, to: string): Promise<DayAvailability[]> {
  const rows = await query<{ date: string; total: number; free_units: number; covered_units: number }>(
    db,
    `WITH days AS (
       SELECT d::date AS date,
              tstzrange((d::date)::timestamp AT TIME ZONE 'Asia/Kolkata', ((d::date) + 1)::timestamp AT TIME ZONE 'Asia/Kolkata', '[)') AS r
         FROM generate_series($2::date, $3::date, interval '1 day') d),
     units AS (SELECT id FROM vehicle_units WHERE vehicle_id = $1 AND status = 'ACTIVE'),
     live AS (SELECT a.unit_id, a.period FROM allocations a WHERE a.unit_id IN (SELECT id FROM units) AND ${LIVE_ALLOCATION})
     SELECT to_char(days.date, 'YYYY-MM-DD') AS date,
            (SELECT count(*) FROM units)::int AS total,
            (SELECT count(*) FROM units u WHERE NOT EXISTS (SELECT 1 FROM live l WHERE l.unit_id = u.id AND l.period && days.r))::int AS free_units,
            (SELECT count(*) FROM units u WHERE EXISTS (SELECT 1 FROM live l WHERE l.unit_id = u.id AND l.period @> days.r))::int AS covered_units
       FROM days ORDER BY days.date`,
    [vehicleId, from, to],
  );
  return rows.map((r) => ({
    date: r.date,
    status: r.total === 0 || r.covered_units === r.total ? 'booked' : r.free_units === r.total ? 'free' : 'partial',
  }));
}
