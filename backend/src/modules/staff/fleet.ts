import { one, query, type Db } from '../../db/pool.ts';
import { istDate } from '../../lib/format.ts';
import { getSettings } from '../../lib/settings.ts';
import { computeExpiryAlerts, FIELD_BY_KEY, formatFieldValue } from './vehicle-registry.ts';
import type {
  FleetUnit,
  FleetUnitDetail,
  MaintenanceBlock,
  OdometerReading,
  RcStatus,
  RevenueReport,
  ServiceAlert,
  ServiceOverview,
  UnitBookingHistory,
  UnitMonth,
  UnitService,
  VehicleChangeRecord,
  VehicleExpense,
  VehicleGpsSnapshot,
} from '../../../../shared/api-types.ts';

/**
 * Fleet views and per-car finances for the admin app and the web admin (D-022, D-023).
 *
 * Money rules (all amounts in paise, every figure computed here from the database, never on a client):
 * - A booking earns rental revenue only once it has been paid (a captured payment exists).
 * - Gross rental = the booking's rental, excluding GST and the refundable deposit.
 * - Earned rental = gross minus the rental part of cancellation/adjustment refunds. Deposit refunds and deposit
 *   deductions are never revenue. Refunds of a duplicate payment (money above the booking total) do not reduce it.
 * - A cancelled booking earns only what was kept after refunds (taken net of GST); unpaid, rejected and expired
 *   bookings earn nothing.
 * - Revenue is dated by the India-time pickup date; expenses by their service / spend date.
 * - Expenses = service and repair costs (service cost + additional costs) + other vehicle expenses. Voided
 *   entries are kept for the record but never counted.
 */
export const REVENUE_STATUSES = ['CONFIRMED', 'ON_RENT', 'COMPLETED'] as const;
export const IST = `'Asia/Kolkata'`;
const KM = `CASE WHEN e.odometer_in_km IS NOT NULL AND e.odometer_out_km IS NOT NULL THEN e.odometer_in_km - e.odometer_out_km ELSE 0 END`;

/** CTE `earned`: one row per booking with gross, refunds, earned and discount. */
export const EARNED_CTE = `
  pay AS (SELECT booking_id, sum(amount_paise)::bigint AS paid FROM payments WHERE status = 'CAPTURED' GROUP BY booking_id),
  ref AS (
    SELECT booking_id, COALESCE(sum(amount_paise) FILTER (WHERE purpose IS DISTINCT FROM 'DEPOSIT'), 0)::bigint AS non_deposit, sum(amount_paise)::bigint AS all_refunds
      FROM refunds WHERE status <> 'FAILED' GROUP BY booking_id
  ),
  earned AS (
    SELECT b.id, b.reference, b.unit_id, b.status, b.channel, b.pickup_at, b.drop_at, b.rental_days, b.rental_paise, b.pickup_city,
           b.customer_name, b.customer_phone, b.driven_by, b.handed_over_at, b.returned_at, b.odometer_out_km, b.odometer_in_km,
           (b.pickup_at AT TIME ZONE ${IST})::date AS pickup_day,
           COALESCE(pay.paid, 0) > 0 AS paid,
           (COALESCE(pay.paid, 0) > 0 AND b.status IN ('CONFIRMED', 'ON_RENT', 'COMPLETED')) AS counted,
           CASE WHEN COALESCE(pay.paid, 0) > 0 AND b.status IN ('CONFIRMED', 'ON_RENT', 'COMPLETED', 'CANCELLED') THEN b.rental_paise ELSE 0 END::bigint AS gross,
           CASE
             WHEN COALESCE(pay.paid, 0) = 0 THEN 0
             WHEN b.status IN ('CONFIRMED', 'ON_RENT', 'COMPLETED') THEN
               GREATEST(0, b.rental_paise - round(GREATEST(0, COALESCE(ref.non_deposit, 0) - GREATEST(0, pay.paid - b.total_paise)) * 10000.0 / (10000 + b.gst_rate_bp)))
             WHEN b.status = 'CANCELLED' THEN
               LEAST(b.rental_paise, round(GREATEST(0, pay.paid - COALESCE(ref.all_refunds, 0)) * 10000.0 / (10000 + b.gst_rate_bp)))
             ELSE 0
           END::bigint AS earned,
           CASE WHEN COALESCE(pay.paid, 0) > 0 AND b.status IN ('CONFIRMED', 'ON_RENT', 'COMPLETED') THEN GREATEST(0, -COALESCE((b.breakdown->>'adjustmentsPaise')::int, 0)) ELSE 0 END::bigint AS discount
      FROM bookings b LEFT JOIN pay ON pay.booking_id = b.id LEFT JOIN ref ON ref.booking_id = b.id
  )`;

/** CTE `costs`: every non-voided service and expense entry. kind 'service' | 'expense'; bucket 'routine' | 'repair' | 'other'. */
export const COSTS_CTE = `
  costs AS (
    SELECT unit_id, serviced_on AS day, service_type AS category, 'service' AS kind,
           CASE WHEN service_type IN ('REPAIR', 'TYRES', 'BATTERY', 'ACCIDENT') THEN 'repair' ELSE 'routine' END AS bucket,
           (cost_paise + additional_cost_paise)::bigint AS amount
      FROM unit_services WHERE voided_at IS NULL
    UNION ALL
    SELECT unit_id, spent_on, category, 'expense', 'other', amount_paise::bigint FROM vehicle_expenses WHERE voided_at IS NULL
  )`;

interface UnitRow {
  unit_id: string;
  vehicle_id: string;
  name: string;
  brand: string;
  variant: string | null;
  model_year: number | null;
  category: string;
  fuel: string;
  transmission: string;
  seats: number;
  image_url: string | null;
  registration_number: string | null;
  fleet_code: string | null;
  nickname: string | null;
  manufacturing_year: number | null;
  registration_date: string | null;
  chassis_number: string | null;
  engine_number: string | null;
  vin: string | null;
  rc_document_key: string | null;
  rc_status: RcStatus | null;
  color: string | null;
  notes: string | null;
  home_city: string | null;
  parking_location: string | null;
  status: 'ACTIVE' | 'RETIRED';
  odometer_km: number;
  previous_odometer_km: number | null;
  odometer_updated_at: Date | null;
  service_interval_km: number;
  last_service_km: number | null;
  last_service_on: string | null;
  next_service_due_km: number | null;
  next_service_due_on: string | null;
  tyre_condition: string | null;
  battery_condition: string | null;
  insurance_provider: string | null;
  insurance_policy_number: string | null;
  insurance_start_date: string | null;
  insurance_expiry_date: string | null;
  puc_number: string | null;
  puc_expiry_date: string | null;
  fitness_expiry_date: string | null;
  road_tax_valid_until: string | null;
  permit_valid_until: string | null;
  base_price_paise: number;
  weekend_price_paise: number | null;
  seasonal_price_paise: number | null;
  min_price_paise: number | null;
  max_price_paise: number | null;
  security_deposit_paise: number;
  min_rental_days: number | null;
  max_rental_days: number | null;
  is_active: boolean;
  is_featured: boolean;
  features: string[];
  description: string | null;
  acquisition_cost_paise: string | null;
  estimated_value_paise: string | null;
  unit_version: number;
  vehicle_version: number;
  trips: number;
  completed: number;
  rental_days: number;
  total_km: number;
  revenue_total: string;
  revenue_month: string;
  expenses_total: string;
  maintenance_total: string;
}

const UNIT_BASE_COLUMNS = `
  u.id AS unit_id, v.id AS vehicle_id, v.name, v.brand, v.variant, v.model_year, v.category, v.fuel, v.transmission, v.seats,
         (SELECT i.url FROM vehicle_images i WHERE i.vehicle_id = v.id ORDER BY i.sort_order LIMIT 1) AS image_url,
         u.registration_number, u.fleet_code, u.nickname, u.manufacturing_year, u.registration_date::text AS registration_date,
         u.chassis_number, u.engine_number, u.vin, u.rc_document_key, u.rc_status,
         u.color, u.notes, u.home_city, u.parking_location, u.status,
         u.odometer_km, u.previous_odometer_km, u.odometer_updated_at,
         u.service_interval_km, u.last_service_km, u.last_service_on::text AS last_service_on,
         u.next_service_due_km, u.next_service_due_on::text AS next_service_due_on,
         u.tyre_condition, u.battery_condition,
         u.insurance_provider, u.insurance_policy_number, u.insurance_start_date::text AS insurance_start_date, u.insurance_expiry_date::text AS insurance_expiry_date,
         u.puc_number, u.puc_expiry_date::text AS puc_expiry_date, u.fitness_expiry_date::text AS fitness_expiry_date,
         u.road_tax_valid_until::text AS road_tax_valid_until, u.permit_valid_until::text AS permit_valid_until,
         v.base_price_paise, v.weekend_price_paise, v.seasonal_price_paise, v.min_price_paise, v.max_price_paise,
         v.security_deposit_paise, v.min_rental_days, v.max_rental_days,
         v.is_active, v.is_featured, v.features, v.description,
         u.acquisition_cost_paise::text AS acquisition_cost_paise, u.estimated_value_paise::text AS estimated_value_paise,
         u.version AS unit_version, v.version AS vehicle_version`;

const UNIT_SERVICE_SELECT = `
  SELECT ${UNIT_BASE_COLUMNS},
         0::int AS trips, 0::int AS completed, 0::int AS rental_days,
         0::int AS total_km, 0::bigint AS revenue_total, 0::bigint AS revenue_month,
         0::bigint AS expenses_total, 0::bigint AS maintenance_total
    FROM vehicle_units u
    JOIN vehicles v ON v.id = u.vehicle_id`;

const UNIT_SELECT = `
  WITH ${EARNED_CTE}, ${COSTS_CTE}
  SELECT ${UNIT_BASE_COLUMNS},
         COALESCE(s.trips, 0)::int AS trips, COALESCE(s.completed, 0)::int AS completed, COALESCE(s.rental_days, 0)::int AS rental_days,
         COALESCE(s.total_km, 0)::int AS total_km, COALESCE(s.revenue_total, 0)::bigint AS revenue_total, COALESCE(s.revenue_month, 0)::bigint AS revenue_month,
         COALESCE(c.expenses_total, 0)::bigint AS expenses_total, COALESCE(c.maintenance_total, 0)::bigint AS maintenance_total
    FROM vehicle_units u
    JOIN vehicles v ON v.id = u.vehicle_id
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE e.counted) AS trips, count(*) FILTER (WHERE e.counted AND e.status = 'COMPLETED') AS completed,
             sum(e.rental_days) FILTER (WHERE e.counted) AS rental_days, sum(${KM}) FILTER (WHERE e.counted) AS total_km,
             sum(e.earned) AS revenue_total,
             sum(e.earned) FILTER (WHERE date_trunc('month', e.pickup_day) = date_trunc('month', (now() AT TIME ZONE ${IST})::date)) AS revenue_month
        FROM earned e WHERE e.unit_id = u.id
    ) s ON true
    LEFT JOIN LATERAL (
      SELECT sum(amount) AS expenses_total, sum(amount) FILTER (WHERE kind = 'service') AS maintenance_total FROM costs WHERE costs.unit_id = u.id
    ) c ON true`;

export function serviceAlert(kmToService: number, dueOn: string | null, today = istDate(new Date())): ServiceAlert {
  const soon = istDate(new Date(Date.now() + 14 * 86_400_000));
  if (kmToService < 0 || (dueOn !== null && dueOn < today)) return 'OVERDUE';
  if (kmToService <= 1000 || (dueOn !== null && dueOn <= soon)) return 'DUE_SOON';
  return 'OK';
}

async function maybeAll<T extends readonly unknown[]>(db: Db, fns: { [K in keyof T]: () => Promise<T[K]> }): Promise<T> {
  if ('totalCount' in db) return Promise.all(fns.map((fn) => fn())) as unknown as Promise<T>;
  const out: unknown[] = [];
  for (const fn of fns) out.push(await fn());
  return out as unknown as T;
}

async function decorate(db: Db, rows: UnitRow[], withMoney: boolean): Promise<FleetUnit[]> {
  const ids = rows.map((r) => r.unit_id);
  const [onRent, maintenance, next, trackers] = await maybeAll(db, [
    () =>
      query<{ unit_id: string; id: string; reference: string; customer_name: string; driven_by: string | null; pickup_at: Date; drop_at: Date }>(
        db,
        `SELECT DISTINCT ON (unit_id) unit_id, id, reference, customer_name, driven_by, pickup_at, drop_at
           FROM bookings WHERE status = 'ON_RENT' AND unit_id = ANY($1) ORDER BY unit_id, pickup_at DESC`,
        [ids],
      ),
    () =>
      query<{ unit_id: string; id: string; starts_at: Date; ends_at: Date; note: string | null }>(
        db,
        `SELECT DISTINCT ON (unit_id) unit_id, id, lower(period) AS starts_at, upper(period) AS ends_at, note
           FROM allocations WHERE kind = 'MAINTENANCE' AND status <> 'RELEASED' AND period @> now() AND unit_id = ANY($1)
          ORDER BY unit_id, lower(period)`,
        [ids],
      ),
    () =>
      query<{ unit_id: string; id: string; reference: string; customer_name: string; pickup_at: Date }>(
        db,
        `SELECT DISTINCT ON (unit_id) unit_id, id, reference, customer_name, pickup_at
           FROM bookings WHERE status IN ('APPROVED', 'CONFIRMED') AND pickup_at >= now() - interval '12 hours' AND unit_id = ANY($1)
          ORDER BY unit_id, pickup_at`,
        [ids],
      ),
    () =>
      query<{ id: string; unit_id: string; provider: 'PINPOINT' | 'SIMULATED'; device_id: string; label: string | null; device_online: boolean | null; last_lat: number | null; last_lng: number | null; last_speed_kmh: number | null; last_fix_at: Date | null }>(
        db,
        `SELECT id, unit_id, provider, device_id, label, device_online, last_lat, last_lng, last_speed_kmh, last_fix_at
           FROM gps_trackers WHERE unit_id = ANY($1)`,
        [ids],
      ),
  ]);
  const now = Date.now();
  const today = istDate(new Date());
  const alertThresholds = (await getSettings()).alerts;
  // O(1) lookup maps avoid repeated linear scans across fleet rows.
  const rentByUnit = new Map(onRent.map((x) => [x.unit_id, x]));
  const maintByUnit = new Map(maintenance.map((x) => [x.unit_id, x]));
  const nextByUnit = new Map(next.map((x) => [x.unit_id, x]));
  const trackerByUnit = new Map(trackers.map((x) => [x.unit_id, x]));
  return rows.map((r) => {
    const rent = rentByUnit.get(r.unit_id);
    const maint = maintByUnit.get(r.unit_id);
    const nb = nextByUnit.get(r.unit_id);
    const tr = trackerByUnit.get(r.unit_id);
    const nextServiceDueKm = r.next_service_due_km ?? (r.last_service_km ?? 0) + r.service_interval_km;
    const kmToService = nextServiceDueKm - r.odometer_km;
    const state: FleetUnit['state'] =
      r.status === 'RETIRED'
        ? 'RETIRED'
        : rent
          ? rent.drop_at.getTime() < now
            ? 'OVERDUE'
            : 'ON_RENT'
          : maint
            ? 'MAINTENANCE'
            : nb && nb.pickup_at.getTime() - now <= 24 * 3_600_000
              ? 'BOOKED'
              : 'AVAILABLE';
    const revenueTotal = Number(r.revenue_total);
    const expensesTotal = Number(r.expenses_total);
    const maintenanceTotal = Number(r.maintenance_total);
    const gpsTracker: VehicleGpsSnapshot | null = tr
      ? {
          trackerId: tr.id,
          provider: tr.provider,
          deviceId: tr.device_id,
          label: tr.label,
          deviceOnline: tr.device_online,
          lat: tr.last_lat,
          lng: tr.last_lng,
          speedKmh: tr.last_speed_kmh,
          lastFixAt: tr.last_fix_at?.toISOString() ?? null,
        }
      : null;
    const expiryAlerts = computeExpiryAlerts(
      {
        status: r.status,
        registrationNumber: r.registration_number,
        insuranceExpiryDate: r.insurance_expiry_date,
        pucExpiryDate: r.puc_expiry_date,
        fitnessExpiryDate: r.fitness_expiry_date,
        roadTaxValidUntil: r.road_tax_valid_until,
        permitValidUntil: r.permit_valid_until,
        nextServiceDueKm,
        nextServiceDueOn: r.next_service_due_on,
        odometerKm: r.odometer_km,
        kmToService,
      },
      today,
      alertThresholds,
    );
    return {
      unitId: r.unit_id,
      vehicleId: r.vehicle_id,
      name: r.name,
      brand: r.brand,
      variant: r.variant,
      modelYear: r.model_year,
      category: r.category,
      fuel: r.fuel,
      transmission: r.transmission,
      seats: r.seats,
      imageUrl: r.image_url,
      registrationNumber: r.registration_number,
      fleetCode: r.fleet_code,
      nickname: r.nickname,
      manufacturingYear: r.manufacturing_year,
      registrationDate: r.registration_date,
      chassisNumber: r.chassis_number,
      engineNumber: r.engine_number,
      vin: r.vin,
      rcDocumentPath: r.rc_document_key ? `/v1/staff/units/${r.unit_id}/rc-document` : null,
      rcStatus: r.rc_status,
      color: r.color,
      notes: r.notes,
      homeCity: r.home_city,
      parkingLocation: r.parking_location,
      status: r.status,
      odometerKm: r.odometer_km,
      previousOdometerKm: r.previous_odometer_km,
      odometerUpdatedAt: r.odometer_updated_at?.toISOString() ?? null,
      serviceIntervalKm: r.service_interval_km,
      lastServiceKm: r.last_service_km,
      lastServiceOn: r.last_service_on,
      nextServiceDueKm,
      nextServiceDueOn: r.next_service_due_on,
      kmToService,
      serviceAlert: r.status === 'RETIRED' ? 'OK' : serviceAlert(kmToService, r.next_service_due_on, today),
      tyreCondition: r.tyre_condition,
      batteryCondition: r.battery_condition,
      insuranceProvider: r.insurance_provider,
      insurancePolicyNumber: r.insurance_policy_number,
      insuranceStartDate: r.insurance_start_date,
      insuranceExpiryDate: r.insurance_expiry_date,
      pucNumber: r.puc_number,
      pucExpiryDate: r.puc_expiry_date,
      fitnessExpiryDate: r.fitness_expiry_date,
      roadTaxValidUntil: r.road_tax_valid_until,
      permitValidUntil: r.permit_valid_until,
      basePricePaise: r.base_price_paise,
      weekendPricePaise: r.weekend_price_paise,
      seasonalPricePaise: r.seasonal_price_paise,
      minPricePaise: r.min_price_paise,
      maxPricePaise: r.max_price_paise,
      securityDepositPaise: r.security_deposit_paise,
      minRentalDays: r.min_rental_days,
      maxRentalDays: r.max_rental_days,
      isListed: r.is_active,
      isFeatured: r.is_featured,
      features: r.features,
      description: r.description,
      acquisitionCostPaise: withMoney && r.acquisition_cost_paise !== null ? Number(r.acquisition_cost_paise) : null,
      estimatedValuePaise: withMoney && r.estimated_value_paise !== null ? Number(r.estimated_value_paise) : null,
      version: r.unit_version,
      vehicleVersion: r.vehicle_version,
      expiryAlerts,
      gpsTracker,
      state,
      current: rent
        ? { bookingId: rent.id, reference: rent.reference, customerName: rent.customer_name, drivenBy: rent.driven_by, from: rent.pickup_at.toISOString(), to: rent.drop_at.toISOString(), note: null, allocationId: null }
        : maint
          ? { bookingId: null, reference: null, customerName: null, drivenBy: null, from: maint.starts_at.toISOString(), to: maint.ends_at.toISOString(), note: maint.note, allocationId: maint.id }
          : null,
      nextBooking: nb ? { bookingId: nb.id, reference: nb.reference, customerName: nb.customer_name, pickupAt: nb.pickup_at.toISOString() } : null,
      trips: r.trips,
      completedBookings: r.completed,
      rentalDays: r.rental_days,
      totalKmDriven: r.total_km,
      revenueThisMonthPaise: withMoney ? Number(r.revenue_month) : null,
      revenueTotalPaise: withMoney ? revenueTotal : null,
      expensesTotalPaise: withMoney ? expensesTotal : null,
      maintenanceTotalPaise: withMoney ? maintenanceTotal : null,
      netEarningsPaise: withMoney ? revenueTotal - expensesTotal : null,
    };
  });
}

export async function listFleet(db: Db, withMoney: boolean): Promise<FleetUnit[]> {
  const rows = await query<UnitRow>(db, `${UNIT_SELECT} ORDER BY (u.status = 'RETIRED'), v.sort_order, v.name, u.created_at`);
  return decorate(db, rows, withMoney);
}

/**
 * Lightweight fleet status snapshot for analytics: skips lifetime revenue/expense lateral joins,
 * GPS trackers, and document expiry calculations that the snapshot counts do not need.
 */
export async function fleetSnapshotQuick(
  db: Db,
  scope: { unitId?: string | null; city?: string | null } = {},
): Promise<{
  size: number; available: number; booked: number; rented: number; overdue: number;
  maintenance: number; inactive: number; serviceOverdue: number; serviceDueSoon: number; totalOdometerKm: number;
}> {
  const [units, onRent, maintenance, next] = await maybeAll(db, [
    () =>
      query<{ unit_id: string; status: 'ACTIVE' | 'RETIRED'; odometer_km: number; service_interval_km: number; last_service_km: number | null; next_service_due_km: number | null; next_service_due_on: string | null }>(
        db,
        `SELECT u.id AS unit_id, u.status, u.odometer_km, u.service_interval_km, u.last_service_km, u.next_service_due_km, u.next_service_due_on::text AS next_service_due_on
           FROM vehicle_units u
          WHERE ($1::uuid IS NULL OR u.id = $1) AND ($2::text IS NULL OR u.home_city = $2)`,
        [scope.unitId ?? null, scope.city ?? null],
      ),
    () =>
      query<{ unit_id: string; drop_at: Date }>(
        db,
        `SELECT DISTINCT ON (unit_id) unit_id, drop_at FROM bookings WHERE status = 'ON_RENT' AND ($1::uuid IS NULL OR unit_id = $1) ORDER BY unit_id, pickup_at DESC`,
        [scope.unitId ?? null],
      ),
    () =>
      query<{ unit_id: string }>(
        db,
        `SELECT DISTINCT unit_id FROM allocations WHERE kind = 'MAINTENANCE' AND status <> 'RELEASED' AND period @> now() AND ($1::uuid IS NULL OR unit_id = $1)`,
        [scope.unitId ?? null],
      ),
    () =>
      query<{ unit_id: string; pickup_at: Date }>(
        db,
        `SELECT DISTINCT ON (unit_id) unit_id, pickup_at FROM bookings WHERE status IN ('APPROVED', 'CONFIRMED') AND pickup_at >= now() - interval '12 hours' AND ($1::uuid IS NULL OR unit_id = $1) ORDER BY unit_id, pickup_at`,
        [scope.unitId ?? null],
      ),
  ]);
  const now = Date.now();
  const today = istDate(new Date());
  const rentMap = new Map(onRent.map((r) => [r.unit_id, r]));
  const maintSet = new Set(maintenance.map((m) => m.unit_id));
  const nextMap = new Map(next.map((n) => [n.unit_id, n]));
  const snap = { size: 0, available: 0, booked: 0, rented: 0, overdue: 0, maintenance: 0, inactive: 0, serviceOverdue: 0, serviceDueSoon: 0, totalOdometerKm: 0 };
  for (const r of units) {
    if (r.status === 'RETIRED') {
      snap.inactive += 1;
      continue;
    }
    snap.size += 1;
    snap.totalOdometerKm += r.odometer_km;
    const dueKm = r.next_service_due_km ?? (r.last_service_km ?? 0) + r.service_interval_km;
    const alert = serviceAlert(dueKm - r.odometer_km, r.next_service_due_on, today);
    if (alert === 'OVERDUE') snap.serviceOverdue += 1;
    else if (alert === 'DUE_SOON') snap.serviceDueSoon += 1;
    const rent = rentMap.get(r.unit_id);
    const nb = nextMap.get(r.unit_id);
    if (rent) {
      if (rent.drop_at.getTime() < now) snap.overdue += 1;
      else snap.rented += 1;
    } else if (maintSet.has(r.unit_id)) {
      snap.maintenance += 1;
    } else if (nb && nb.pickup_at.getTime() - now <= 24 * 3_600_000) {
      snap.booked += 1;
    } else {
      snap.available += 1;
    }
  }
  return snap;
}

const receiptPath = (kind: 'services' | 'expenses', id: string, key: string | null) => (key ? `/v1/staff/${kind}/${id}/receipt` : null);

export function toService(s: {
  id: string; unit_id: string; service_type: UnitService['serviceType']; odometer_km: number; serviced_on: string; cost_paise: number; additional_cost_paise: number;
  parts_replaced: string | null; service_centre: string | null; next_due_km: number | null; next_due_on: string | null; note: string | null; receipt_key: string | null;
  voided_at: Date | null; void_reason: string | null; created_at: Date;
}): UnitService {
  return {
    id: s.id,
    unitId: s.unit_id,
    serviceType: s.service_type,
    odometerKm: s.odometer_km,
    servicedOn: s.serviced_on,
    costPaise: s.cost_paise,
    additionalCostPaise: s.additional_cost_paise,
    partsReplaced: s.parts_replaced,
    serviceCentre: s.service_centre,
    nextDueKm: s.next_due_km,
    nextDueOn: s.next_due_on,
    note: s.note,
    receiptPath: receiptPath('services', s.id, s.receipt_key),
    voided: Boolean(s.voided_at),
    voidReason: s.void_reason,
    createdAt: s.created_at.toISOString(),
  };
}

export const SERVICE_COLUMNS = `id, unit_id, service_type, odometer_km, serviced_on::text AS serviced_on, cost_paise, additional_cost_paise, parts_replaced, service_centre,
  next_due_km, next_due_on::text AS next_due_on, note, receipt_key, voided_at, void_reason, created_at`;

export function toExpense(e: {
  id: string; unit_id: string; category: VehicleExpense['category']; amount_paise: number; spent_on: string; description: string | null; vendor: string | null;
  receipt_key: string | null; voided_at: Date | null; void_reason: string | null; created_at: Date;
}): VehicleExpense {
  return {
    id: e.id,
    unitId: e.unit_id,
    category: e.category,
    amountPaise: e.amount_paise,
    spentOn: e.spent_on,
    description: e.description,
    vendor: e.vendor,
    receiptPath: receiptPath('expenses', e.id, e.receipt_key),
    voided: Boolean(e.voided_at),
    voidReason: e.void_reason,
    createdAt: e.created_at.toISOString(),
  };
}

export const EXPENSE_COLUMNS = `id, unit_id, category, amount_paise, spent_on::text AS spent_on, description, vendor, receipt_key, voided_at, void_reason, created_at`;

export async function odometerHistory(db: Db, where: { unitId?: string; bookingId?: string }, limit = 300): Promise<OdometerReading[]> {
  const rows = await query<{ id: string; kind: OdometerReading['kind']; reading_km: number; previous_km: number | null; reason: string | null; booking_id: string | null; reference: string | null; recorded_by: string | null; recorded_at: Date }>(
    db,
    `SELECT o.id::text AS id, o.kind, o.reading_km, o.previous_km, o.reason, o.booking_id, b.reference, u.name AS recorded_by, o.recorded_at
       FROM odometer_readings o LEFT JOIN bookings b ON b.id = o.booking_id LEFT JOIN users u ON u.id = o.recorded_by
      WHERE ($1::uuid IS NULL OR o.unit_id = $1) AND ($2::uuid IS NULL OR o.booking_id = $2)
      ORDER BY o.recorded_at DESC, o.id DESC LIMIT $3`,
    [where.unitId ?? null, where.bookingId ?? null, limit],
  );
  return rows.map((r) => ({ id: r.id, kind: r.kind, readingKm: r.reading_km, previousKm: r.previous_km, reason: r.reason, bookingId: r.booking_id, bookingReference: r.reference, recordedBy: r.recorded_by, recordedAt: r.recorded_at.toISOString() }));
}

export async function vehicleChangeHistory(db: Db, where: { unitId?: string; vehicleId?: string }, limit = 200): Promise<VehicleChangeRecord[]> {
  const rows = await query<{
    id: string; operation_id: string; entity_type: 'vehicle' | 'unit'; entity_id: string; vehicle_id: string | null; unit_id: string | null;
    field_key: string; field_label: string; old_value: unknown; new_value: unknown; source: VehicleChangeRecord['source'];
    admin_id: string | null; admin_name: string | null; original_command: string | null; reason: string | null;
    execution_status: 'APPLIED' | 'FAILED'; reverted_change_id: string | null; verified: boolean; created_at: Date;
  }>(
    db,
    `SELECT c.id::text AS id, c.operation_id, c.entity_type, c.entity_id, c.vehicle_id, c.unit_id, c.field_key, c.field_label,
            c.old_value, c.new_value, c.source, c.admin_id, u.name AS admin_name, c.original_command, c.reason,
            c.execution_status, c.reverted_change_id::text AS reverted_change_id, c.verified, c.created_at
       FROM vehicle_field_changes c LEFT JOIN users u ON u.id = c.admin_id
      WHERE ($1::uuid IS NULL OR c.unit_id = $1 OR (c.vehicle_id = (SELECT vehicle_id FROM vehicle_units WHERE id = $1) AND c.entity_type = 'vehicle'))
        AND ($2::text IS NULL OR c.vehicle_id = $2)
      ORDER BY c.created_at DESC, c.id DESC LIMIT $3`,
    [where.unitId ?? null, where.vehicleId ?? null, limit],
  );
  return rows.map((r) => {
    const spec = FIELD_BY_KEY.get(r.field_key);
    const fmt = (v: unknown) => (spec ? formatFieldValue(spec, v) : v === null || v === undefined ? 'Not set' : String(v));
    return {
      id: r.id,
      operationId: r.operation_id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      vehicleId: r.vehicle_id,
      unitId: r.unit_id,
      fieldKey: r.field_key,
      fieldLabel: r.field_label,
      oldValue: r.old_value,
      newValue: r.new_value,
      oldDisplay: fmt(r.old_value),
      newDisplay: fmt(r.new_value),
      source: r.source,
      adminId: r.admin_id,
      adminName: r.admin_name,
      originalCommand: r.original_command,
      reason: r.reason,
      executionStatus: r.execution_status,
      revertedChangeId: r.reverted_change_id,
      verified: r.verified,
      createdAt: r.created_at.toISOString(),
    };
  });
}

export async function unitDetail(db: Db, unitId: string, withMoney: boolean): Promise<FleetUnitDetail | null> {
  const row = await one<UnitRow>(db, `${UNIT_SELECT} WHERE u.id = $1`, [unitId]);
  if (!row) return null;
  const [unit] = await decorate(db, [row], withMoney);

  const [bookings, services, expenses, odometer, changeHistory, blocks, months] = await maybeAll(db, [
    () =>
      query<{
        id: string; reference: string; status: UnitBookingHistory['status']; channel: UnitBookingHistory['channel']; customer_name: string; customer_phone: string; driven_by: string | null;
        pickup_at: Date; drop_at: Date; rental_days: number; handed_over_at: Date | null; returned_at: Date | null; odometer_out_km: number | null; odometer_in_km: number | null;
        rental_paise: number; earned: string; photos: number;
      }>(
        db,
        `WITH ${EARNED_CTE}
         SELECT e.id, e.reference, e.status, e.channel, e.customer_name, e.customer_phone, e.driven_by, e.pickup_at, e.drop_at, e.rental_days, e.handed_over_at, e.returned_at,
                e.odometer_out_km, e.odometer_in_km, e.rental_paise, e.earned, (SELECT count(*)::int FROM booking_photos p WHERE p.booking_id = e.id) AS photos
           FROM earned e WHERE e.unit_id = $1 ORDER BY e.pickup_at DESC LIMIT 500`,
        [unitId],
      ),
    () => query<Parameters<typeof toService>[0]>(db, `SELECT ${SERVICE_COLUMNS} FROM unit_services WHERE unit_id = $1 ORDER BY serviced_on DESC, created_at DESC LIMIT 300`, [unitId]),
    () => query<Parameters<typeof toExpense>[0]>(db, `SELECT ${EXPENSE_COLUMNS} FROM vehicle_expenses WHERE unit_id = $1 ORDER BY spent_on DESC, created_at DESC LIMIT 300`, [unitId]),
    () => odometerHistory(db, { unitId }),
    () => vehicleChangeHistory(db, { unitId }),
    () =>
      query<{ id: string; starts_at: Date; ends_at: Date; note: string | null }>(
        db,
        `SELECT id, lower(period) AS starts_at, upper(period) AS ends_at, note FROM allocations
          WHERE unit_id = $1 AND kind = 'MAINTENANCE' AND status <> 'RELEASED' AND upper(period) > now() ORDER BY lower(period)`,
        [unitId],
      ),
    () =>
      query<{ month: string; trips: number; km: number; revenue: string; expenses: string }>(
        db,
        `WITH ${EARNED_CTE}, ${COSTS_CTE},
         m AS (SELECT d::date AS start FROM generate_series(date_trunc('month', now() AT TIME ZONE ${IST}) - interval '11 months', date_trunc('month', now() AT TIME ZONE ${IST}), interval '1 month') d),
         rev AS (
           SELECT date_trunc('month', e.pickup_day)::date AS bucket,
                  count(*) FILTER (WHERE e.counted)::int AS trips,
                  COALESCE(sum(${KM}) FILTER (WHERE e.counted), 0)::int AS km,
                  COALESCE(sum(e.earned), 0)::bigint AS revenue
             FROM earned e
            WHERE e.unit_id = $1 AND e.pickup_day >= (date_trunc('month', now() AT TIME ZONE ${IST}) - interval '11 months')::date
            GROUP BY 1
         ),
         cost AS (
           SELECT date_trunc('month', c.day)::date AS bucket,
                  COALESCE(sum(c.amount), 0)::bigint AS expenses
             FROM costs c
            WHERE c.unit_id = $1 AND c.day >= (date_trunc('month', now() AT TIME ZONE ${IST}) - interval '11 months')::date
            GROUP BY 1
         )
         SELECT to_char(m.start, 'YYYY-MM') AS month,
                COALESCE(rev.trips, 0)::int AS trips,
                COALESCE(rev.km, 0)::int AS km,
                COALESCE(rev.revenue, 0)::bigint AS revenue,
                COALESCE(cost.expenses, 0)::bigint AS expenses
           FROM m
           LEFT JOIN rev ON rev.bucket = m.start
           LEFT JOIN cost ON cost.bucket = m.start
          ORDER BY m.start DESC`,
        [unitId],
      ),
  ]);

  const maintenanceTotal = Number(row.maintenance_total);
  return {
    ...unit!,
    bookings: bookings.map((b) => ({
      bookingId: b.id,
      reference: b.reference,
      status: b.status,
      channel: b.channel,
      customerName: b.customer_name,
      customerPhone: b.customer_phone,
      drivenBy: b.driven_by,
      pickupAt: b.pickup_at.toISOString(),
      dropAt: b.drop_at.toISOString(),
      rentalDays: b.rental_days,
      handedOverAt: b.handed_over_at?.toISOString() ?? null,
      returnedAt: b.returned_at?.toISOString() ?? null,
      odometerOutKm: b.odometer_out_km,
      odometerInKm: b.odometer_in_km,
      kmDriven: b.odometer_in_km !== null && b.odometer_out_km !== null ? b.odometer_in_km - b.odometer_out_km : null,
      rentalPaise: withMoney ? b.rental_paise : null,
      earnedPaise: withMoney ? Number(b.earned) : null,
      photoCount: b.photos,
    })),
    services: services.map(toService),
    expenses: withMoney ? expenses.map(toExpense) : [],
    odometer,
    changeHistory,
    maintenance: blocks.map((b): MaintenanceBlock => ({ id: b.id, from: b.starts_at.toISOString(), to: b.ends_at.toISOString(), note: b.note })),
    months: months.map((m): UnitMonth => {
      const revenue = Number(m.revenue);
      const exp = Number(m.expenses);
      return { month: m.month, trips: m.trips, kmDriven: m.km, revenuePaise: withMoney ? revenue : null, expensesPaise: withMoney ? exp : null, netPaise: withMoney ? revenue - exp : null };
    }),
    maintenanceCostPerKmPaise: withMoney && row.total_km > 0 ? Math.round(maintenanceTotal / row.total_km) : null,
  };
}

export async function serviceOverview(db: Db, withMoney: boolean): Promise<ServiceOverview> {
  // Service overview needs current service alerts and active workshop status, not lifetime financial scans.
  const [unitRows, recent] = await maybeAll(db, [
    () => query<UnitRow>(db, `${UNIT_SERVICE_SELECT} WHERE u.status = 'ACTIVE' ORDER BY v.sort_order, v.name, u.created_at`),
    () =>
      query<Parameters<typeof toService>[0] & { unit_name: string; registration_number: string | null }>(
        db,
        `SELECT s.*, v.name AS unit_name, u.registration_number
           FROM (SELECT ${SERVICE_COLUMNS} FROM unit_services) s JOIN vehicle_units u ON u.id = s.unit_id JOIN vehicles v ON v.id = u.vehicle_id
          ORDER BY s.serviced_on DESC, s.created_at DESC LIMIT 50`,
      ),
  ]);
  const fleet = await decorate(db, unitRows, false);
  return {
    overdue: fleet.filter((u) => u.serviceAlert === 'OVERDUE').sort((a, b) => a.kmToService - b.kmToService),
    dueSoon: fleet.filter((u) => u.serviceAlert === 'DUE_SOON').sort((a, b) => a.kmToService - b.kmToService),
    inMaintenance: fleet.filter((u) => u.state === 'MAINTENANCE'),
    recent: recent.map((r) => ({ ...toService(r), costPaise: withMoney ? r.cost_paise : 0, additionalCostPaise: withMoney ? r.additional_cost_paise : 0, unitName: r.unit_name, registrationNumber: r.registration_number })),
  };
}

/** Month-by-month earned revenue (kept for the existing app screen; the analytics endpoint supersedes it). */
export async function revenueReport(db: Db, monthCount: number): Promise<RevenueReport> {
  const series = await query<{ month: string }>(
    db,
    `SELECT to_char(d, 'YYYY-MM') AS month
       FROM generate_series(date_trunc('month', now() AT TIME ZONE ${IST}) - make_interval(months => $1::int - 1), date_trunc('month', now() AT TIME ZONE ${IST}), interval '1 month') d
      ORDER BY d DESC`,
    [monthCount],
  );
  const rows = await query<{ month: string; unit_id: string; name: string; registration_number: string | null; trips: number; km: number; revenue: string }>(
    db,
    `WITH ${EARNED_CTE}
     SELECT to_char(e.pickup_day, 'YYYY-MM') AS month, u.id AS unit_id, v.name, u.registration_number,
            (count(*) FILTER (WHERE e.counted))::int AS trips, COALESCE(sum(${KM}) FILTER (WHERE e.counted), 0)::int AS km, sum(e.earned)::bigint AS revenue
       FROM earned e JOIN vehicle_units u ON u.id = e.unit_id JOIN vehicles v ON v.id = u.vehicle_id
      WHERE (e.earned > 0 OR e.counted) AND to_char(e.pickup_day, 'YYYY-MM') = ANY($1)
      GROUP BY 1, 2, 3, 4`,
    [series.map((s) => s.month)],
  );
  const months = series.map(({ month }) => {
    const inMonth = rows.filter((r) => r.month === month);
    return {
      month,
      revenuePaise: inMonth.reduce((a, r) => a + Number(r.revenue), 0),
      trips: inMonth.reduce((a, r) => a + r.trips, 0),
      kmDriven: inMonth.reduce((a, r) => a + r.km, 0),
      byUnit: inMonth
        .map((r) => ({ unitId: r.unit_id, name: r.name, registrationNumber: r.registration_number, revenuePaise: Number(r.revenue), trips: r.trips }))
        .sort((a, b) => b.revenuePaise - a.revenuePaise),
    };
  });
  return { months, totalPaise: months.reduce((a, m) => a + m.revenuePaise, 0) };
}
