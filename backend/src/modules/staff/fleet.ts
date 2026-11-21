import { one, query, type Db } from '../../db/pool.ts';
import { istDate } from '../../lib/format.ts';
import type {
  FleetUnit,
  FleetUnitDetail,
  MaintenanceBlock,
  OdometerReading,
  RevenueReport,
  ServiceAlert,
  ServiceOverview,
  UnitBookingHistory,
  UnitMonth,
  UnitService,
  VehicleExpense,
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
  category: string;
  fuel: string;
  transmission: string;
  seats: number;
  image_url: string | null;
  registration_number: string | null;
  color: string | null;
  notes: string | null;
  home_city: string | null;
  status: 'ACTIVE' | 'RETIRED';
  odometer_km: number;
  service_interval_km: number;
  last_service_km: number | null;
  last_service_on: string | null;
  next_service_due_km: number | null;
  next_service_due_on: string | null;
  trips: number;
  completed: number;
  rental_days: number;
  total_km: number;
  revenue_total: string;
  revenue_month: string;
  expenses_total: string;
  maintenance_total: string;
}

const UNIT_SELECT = `
  WITH ${EARNED_CTE}, ${COSTS_CTE}
  SELECT u.id AS unit_id, v.id AS vehicle_id, v.name, v.brand, v.category, v.fuel, v.transmission, v.seats,
         (SELECT i.url FROM vehicle_images i WHERE i.vehicle_id = v.id ORDER BY i.sort_order LIMIT 1) AS image_url,
         u.registration_number, u.color, u.notes, u.home_city, u.status, u.odometer_km, u.service_interval_km, u.last_service_km,
         u.last_service_on::text AS last_service_on, u.next_service_due_km, u.next_service_due_on::text AS next_service_due_on,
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

async function decorate(db: Db, rows: UnitRow[], withMoney: boolean): Promise<FleetUnit[]> {
  const ids = rows.map((r) => r.unit_id);
  const [onRent, maintenance, next] = await Promise.all([
    query<{ unit_id: string; id: string; reference: string; customer_name: string; driven_by: string | null; pickup_at: Date; drop_at: Date }>(
      db,
      `SELECT DISTINCT ON (unit_id) unit_id, id, reference, customer_name, driven_by, pickup_at, drop_at
         FROM bookings WHERE status = 'ON_RENT' AND unit_id = ANY($1) ORDER BY unit_id, pickup_at DESC`,
      [ids],
    ),
    query<{ unit_id: string; id: string; starts_at: Date; ends_at: Date; note: string | null }>(
      db,
      `SELECT DISTINCT ON (unit_id) unit_id, id, lower(period) AS starts_at, upper(period) AS ends_at, note
         FROM allocations WHERE kind = 'MAINTENANCE' AND status <> 'RELEASED' AND period @> now() AND unit_id = ANY($1)
        ORDER BY unit_id, lower(period)`,
      [ids],
    ),
    query<{ unit_id: string; id: string; reference: string; customer_name: string; pickup_at: Date }>(
      db,
      `SELECT DISTINCT ON (unit_id) unit_id, id, reference, customer_name, pickup_at
         FROM bookings WHERE status IN ('APPROVED', 'CONFIRMED') AND pickup_at >= now() - interval '12 hours' AND unit_id = ANY($1)
        ORDER BY unit_id, pickup_at`,
      [ids],
    ),
  ]);
  const now = Date.now();
  const today = istDate(new Date());
  return rows.map((r) => {
    const rent = onRent.find((x) => x.unit_id === r.unit_id);
    const maint = maintenance.find((x) => x.unit_id === r.unit_id);
    const nb = next.find((x) => x.unit_id === r.unit_id);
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
    return {
      unitId: r.unit_id,
      vehicleId: r.vehicle_id,
      name: r.name,
      brand: r.brand,
      category: r.category,
      fuel: r.fuel,
      transmission: r.transmission,
      seats: r.seats,
      imageUrl: r.image_url,
      registrationNumber: r.registration_number,
      color: r.color,
      notes: r.notes,
      homeCity: r.home_city,
      status: r.status,
      odometerKm: r.odometer_km,
      serviceIntervalKm: r.service_interval_km,
      lastServiceKm: r.last_service_km,
      lastServiceOn: r.last_service_on,
      nextServiceDueKm,
      nextServiceDueOn: r.next_service_due_on,
      kmToService,
      serviceAlert: r.status === 'RETIRED' ? 'OK' : serviceAlert(kmToService, r.next_service_due_on, today),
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
      netEarningsPaise: withMoney ? revenueTotal - expensesTotal : null,
    };
  });
}

export async function listFleet(db: Db, withMoney: boolean): Promise<FleetUnit[]> {
  const rows = await query<UnitRow>(db, `${UNIT_SELECT} ORDER BY (u.status = 'RETIRED'), v.sort_order, v.name, u.created_at`);
  return decorate(db, rows, withMoney);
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

export async function unitDetail(db: Db, unitId: string, withMoney: boolean): Promise<FleetUnitDetail | null> {
  const row = await one<UnitRow>(db, `${UNIT_SELECT} WHERE u.id = $1`, [unitId]);
  if (!row) return null;
  const [unit] = await decorate(db, [row], withMoney);

  const [bookings, services, expenses, odometer, blocks, months] = await Promise.all([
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
    query<Parameters<typeof toService>[0]>(db, `SELECT ${SERVICE_COLUMNS} FROM unit_services WHERE unit_id = $1 ORDER BY serviced_on DESC, created_at DESC LIMIT 300`, [unitId]),
    query<Parameters<typeof toExpense>[0]>(db, `SELECT ${EXPENSE_COLUMNS} FROM vehicle_expenses WHERE unit_id = $1 ORDER BY spent_on DESC, created_at DESC LIMIT 300`, [unitId]),
    odometerHistory(db, { unitId }),
    query<{ id: string; starts_at: Date; ends_at: Date; note: string | null }>(
      db,
      `SELECT id, lower(period) AS starts_at, upper(period) AS ends_at, note FROM allocations
        WHERE unit_id = $1 AND kind = 'MAINTENANCE' AND status <> 'RELEASED' AND upper(period) > now() ORDER BY lower(period)`,
      [unitId],
    ),
    query<{ month: string; trips: number; km: number; revenue: string; expenses: string }>(
      db,
      `WITH ${EARNED_CTE}, ${COSTS_CTE},
       m AS (SELECT d::date AS start FROM generate_series(date_trunc('month', now() AT TIME ZONE ${IST}) - interval '11 months', date_trunc('month', now() AT TIME ZONE ${IST}), interval '1 month') d)
       SELECT to_char(m.start, 'YYYY-MM') AS month,
              (SELECT count(*) FROM earned e WHERE e.unit_id = $1 AND e.counted AND date_trunc('month', e.pickup_day) = m.start)::int AS trips,
              (SELECT COALESCE(sum(${KM}), 0) FROM earned e WHERE e.unit_id = $1 AND e.counted AND date_trunc('month', e.pickup_day) = m.start)::int AS km,
              (SELECT COALESCE(sum(e.earned), 0) FROM earned e WHERE e.unit_id = $1 AND date_trunc('month', e.pickup_day) = m.start)::bigint AS revenue,
              (SELECT COALESCE(sum(amount), 0) FROM costs c WHERE c.unit_id = $1 AND date_trunc('month', c.day) = m.start)::bigint AS expenses
         FROM m ORDER BY m.start DESC`,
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
  const fleet = (await listFleet(db, withMoney)).filter((u) => u.status === 'ACTIVE');
  const recent = await query<Parameters<typeof toService>[0] & { unit_name: string; registration_number: string | null }>(
    db,
    `SELECT s.*, v.name AS unit_name, u.registration_number
       FROM (SELECT ${SERVICE_COLUMNS} FROM unit_services) s JOIN vehicle_units u ON u.id = s.unit_id JOIN vehicles v ON v.id = u.vehicle_id
      ORDER BY s.serviced_on DESC, s.created_at DESC LIMIT 50`,
  );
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
