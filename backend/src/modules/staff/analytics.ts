import { query, type Db } from '../../db/pool.ts';
import { badRequest } from '../../lib/errors.ts';
import { COSTS_CTE, EARNED_CTE, fleetSnapshotQuick, IST } from './fleet.ts';
import type { AnalyticsGranularity, AnalyticsPoint, AnalyticsReport, AnalyticsUnitRow, ExpenseCategory, FleetSnapshot, FleetUnit, ServiceType } from '../../../../shared/api-types.ts';

/**
 * Revenue, expenses and profit for any period, car and branch. Every figure is computed in PostgreSQL from the
 * bookings, payments, refunds, services and expenses tables (money rules: see fleet.ts). Nothing is cached or
 * estimated, and no demo figures exist: an empty database reports zeros.
 */

const KM = `CASE WHEN e.odometer_in_km IS NOT NULL AND e.odometer_out_km IS NOT NULL THEN e.odometer_in_km - e.odometer_out_km ELSE 0 END`;
const MAX_POINTS = 400;
const DAY_MS = 86_400_000;

export interface AnalyticsInput {
  from: string;
  to: string;
  granularity?: AnalyticsGranularity;
  unitId?: string | null;
  city?: string | null;
}

/** Picks a granularity that keeps the chart readable: days up to ~2 months, weeks up to ~6 months, then months. */
export function autoGranularity(from: string, to: string): AnalyticsGranularity {
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  return days <= 62 ? 'day' : days <= 190 ? 'week' : days <= 1100 ? 'month' : 'year';
}

function pointCount(from: string, to: string, g: AnalyticsGranularity): number {
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  return Math.ceil(g === 'day' ? days : g === 'week' ? days / 7 + 1 : g === 'month' ? days / 28 + 1 : days / 365 + 1);
}

function label(period: string, g: AnalyticsGranularity): string {
  const d = new Date(`${period}T00:00:00Z`);
  const fmt = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-IN', { ...o, timeZone: 'UTC' });
  if (g === 'day') return fmt({ day: 'numeric', month: 'short' });
  if (g === 'week') return `Wk ${fmt({ day: 'numeric', month: 'short' })}`;
  if (g === 'month') return fmt({ month: 'short', year: '2-digit' });
  return String(d.getUTCFullYear());
}

const UNITS_CTE = `
  units AS (
    SELECT u.id, v.name, u.registration_number, u.home_city, u.status, u.created_at
      FROM vehicle_units u JOIN vehicles v ON v.id = u.vehicle_id
     WHERE ($3::uuid IS NULL OR u.id = $3) AND ($4::text IS NULL OR u.home_city = $4)
  )`;

export async function analytics(db: Db, input: AnalyticsInput): Promise<AnalyticsReport> {
  const { from, to } = input;
  if (to < from) throw badRequest('INVALID_RANGE', 'The end date must be on or after the start date.');
  if (Date.parse(to) - Date.parse(from) > 5 * 366 * DAY_MS) throw badRequest('RANGE_TOO_LONG', 'Pick a period of five years or less.');
  const granularity = input.granularity ?? autoGranularity(from, to);
  if (pointCount(from, to, granularity) > MAX_POINTS) throw badRequest('TOO_MANY_POINTS', 'That period is too long for this view. Choose weeks, months or years.');
  const params = [from, to, input.unitId ?? null, input.city ?? null];

  const [unitRows, utilRows, series, categories, fleet] = await Promise.all([
    query<{ id: string; name: string; registration_number: string | null; home_city: string | null; status: string; bookings: number; rental_days: number; km: number; gross: string; earned: string; discount: string; routine: string; repair: string; other: string }>(
      db,
      `WITH ${EARNED_CTE}, ${COSTS_CTE}, ${UNITS_CTE}
       SELECT un.id, un.name, un.registration_number, un.home_city, un.status,
              COALESCE(r.bookings, 0)::int AS bookings, COALESCE(r.rental_days, 0)::int AS rental_days, COALESCE(r.km, 0)::int AS km,
              COALESCE(r.gross, 0)::bigint AS gross, COALESCE(r.earned, 0)::bigint AS earned, COALESCE(r.discount, 0)::bigint AS discount,
              COALESCE(c.routine, 0)::bigint AS routine, COALESCE(c.repair, 0)::bigint AS repair, COALESCE(c.other, 0)::bigint AS other
         FROM units un
         LEFT JOIN LATERAL (
           SELECT count(*) FILTER (WHERE e.counted) AS bookings, sum(e.rental_days) FILTER (WHERE e.counted) AS rental_days,
                  sum(${KM}) FILTER (WHERE e.counted) AS km, sum(e.gross) AS gross, sum(e.earned) AS earned, sum(e.discount) AS discount
             FROM earned e WHERE e.unit_id = un.id AND e.pickup_day BETWEEN $1::date AND $2::date
         ) r ON true
         LEFT JOIN LATERAL (
           SELECT sum(amount) FILTER (WHERE bucket = 'routine') AS routine, sum(amount) FILTER (WHERE bucket = 'repair') AS repair, sum(amount) FILTER (WHERE bucket = 'other') AS other
             FROM costs c WHERE c.unit_id = un.id AND c.day BETWEEN $1::date AND $2::date
         ) c ON true`,
      params,
    ),
    query<{ id: string; available_s: number; used_s: number }>(
      db,
      `WITH ${UNITS_CTE},
       rng AS (SELECT ($1::date)::timestamp AT TIME ZONE ${IST} AS s, LEAST((($2::date + 1)::timestamp AT TIME ZONE ${IST}), now()) AS e)
       SELECT un.id,
              CASE WHEN un.status = 'ACTIVE' THEN GREATEST(0, EXTRACT(EPOCH FROM (rng.e - GREATEST(rng.s, un.created_at)))) ELSE 0 END::float8 AS available_s,
              COALESCE((
                SELECT sum(GREATEST(0, EXTRACT(EPOCH FROM (LEAST(t.hi, rng.e) - GREATEST(t.lo, rng.s)))))
                  FROM (SELECT COALESCE(b.handed_over_at, b.pickup_at) AS lo,
                               GREATEST(COALESCE(b.handed_over_at, b.pickup_at), COALESCE(b.returned_at, CASE WHEN b.status = 'ON_RENT' THEN now() ELSE b.drop_at END)) AS hi
                          FROM bookings b WHERE b.unit_id = un.id AND b.status IN ('ON_RENT', 'COMPLETED')) t
                 WHERE t.hi > rng.s AND t.lo < rng.e
              ), 0)::float8 AS used_s
         FROM units un, rng`,
      params,
    ),
    query<{ period: string; revenue: string; expenses: string; bookings: number; km: number }>(
      db,
      `WITH ${EARNED_CTE}, ${COSTS_CTE}, ${UNITS_CTE},
       p AS (SELECT d::date AS start FROM generate_series(date_trunc($5, $1::date), $2::date, ('1 ' || $5)::interval) d),
       rev AS (
         SELECT date_trunc($5, e.pickup_day)::date AS bucket,
                COALESCE(sum(e.earned), 0)::bigint AS revenue,
                (count(*) FILTER (WHERE e.counted))::int AS bookings,
                COALESCE(sum(${KM}) FILTER (WHERE e.counted), 0)::int AS km
           FROM earned e JOIN units un ON un.id = e.unit_id
          WHERE e.pickup_day BETWEEN $1::date AND $2::date
          GROUP BY 1
       ),
       cost AS (
         SELECT date_trunc($5, c.day)::date AS bucket,
                COALESCE(sum(c.amount), 0)::bigint AS expenses
           FROM costs c JOIN units un ON un.id = c.unit_id
          WHERE c.day BETWEEN $1::date AND $2::date
          GROUP BY 1
       )
       SELECT to_char(p.start, 'YYYY-MM-DD') AS period,
              COALESCE(rev.revenue, 0)::bigint AS revenue,
              COALESCE(cost.expenses, 0)::bigint AS expenses,
              COALESCE(rev.bookings, 0)::int AS bookings,
              COALESCE(rev.km, 0)::int AS km
         FROM p
         LEFT JOIN rev ON rev.bucket = p.start
         LEFT JOIN cost ON cost.bucket = p.start
        ORDER BY p.start`,
      [...params, granularity],
    ),
    query<{ category: string; kind: 'service' | 'expense'; amount: string }>(
      db,
      `WITH ${COSTS_CTE}, ${UNITS_CTE}
       SELECT c.category, c.kind, sum(c.amount)::bigint AS amount FROM costs c JOIN units un ON un.id = c.unit_id
        WHERE c.day BETWEEN $1::date AND $2::date GROUP BY 1, 2 ORDER BY 3 DESC`,
      params,
    ),
    fleetSnapshotQuick(db, { unitId: input.unitId ?? null, city: input.city ?? null }),
  ]);

  const util = new Map(utilRows.map((u) => [u.id, u]));
  const byUnit: AnalyticsUnitRow[] = unitRows
    .map((u) => {
      const revenue = Number(u.earned);
      const maintenance = Number(u.routine) + Number(u.repair);
      const other = Number(u.other);
      const ut = util.get(u.id);
      return {
        unitId: u.id,
        name: u.name,
        registrationNumber: u.registration_number,
        homeCity: u.home_city,
        bookings: u.bookings,
        rentalDays: u.rental_days,
        kmDriven: u.km,
        revenuePaise: revenue,
        maintenancePaise: maintenance,
        otherExpensesPaise: other,
        netPaise: revenue - maintenance - other,
        utilization: ut && ut.available_s > 0 ? Math.min(1, ut.used_s / ut.available_s) : 0,
        maintenanceCostPerKmPaise: u.km > 0 ? Math.round(maintenance / u.km) : null,
      };
    })
    // Inactive cars without any activity in the period add nothing to the report.
    .filter((u, i) => unitRows[i]!.status === 'ACTIVE' || u.bookings > 0 || u.revenuePaise > 0 || u.maintenancePaise + u.otherExpensesPaise > 0)
    .sort((a, b) => b.netPaise - a.netPaise || b.revenuePaise - a.revenuePaise);

  const sum = (f: (u: (typeof unitRows)[number]) => number) => unitRows.reduce((a, u) => a + f(u), 0);
  const gross = sum((u) => Number(u.gross));
  const revenue = sum((u) => Number(u.earned));
  const routine = sum((u) => Number(u.routine));
  const repairs = sum((u) => Number(u.repair));
  const other = sum((u) => Number(u.other));
  const available = utilRows.reduce((a, u) => a + u.available_s, 0);
  const used = utilRows.reduce((a, u) => a + (u.available_s > 0 ? Math.min(u.used_s, u.available_s) : 0), 0);

  const active = byUnit.filter((u) => u.revenuePaise > 0 || u.maintenancePaise + u.otherExpensesPaise > 0);
  const mostProfitable = active.length ? active.reduce((best, u) => (u.netPaise > best.netPaise ? u : best)) : null;
  const withMaintenance = byUnit.filter((u) => u.maintenancePaise > 0);
  const highestMaintenance = withMaintenance.length ? withMaintenance.reduce((top, u) => (u.maintenancePaise > top.maintenancePaise ? u : top)) : null;

  return {
    query: { from, to, granularity, unitId: input.unitId ?? null, city: input.city ?? null },
    totals: {
      grossRentalPaise: gross,
      refundsPaise: gross - revenue,
      rentalRevenuePaise: revenue,
      discountsPaise: sum((u) => Number(u.discount)),
      bookings: sum((u) => u.bookings),
      rentalDays: sum((u) => u.rental_days),
      kmDriven: sum((u) => u.km),
      routineMaintenancePaise: routine,
      repairsPaise: repairs,
      otherExpensesPaise: other,
      totalExpensesPaise: routine + repairs + other,
      netEarningsPaise: revenue - routine - repairs - other,
      utilization: available > 0 ? used / available : 0,
    },
    series: series.map((p): AnalyticsPoint => {
      const r = Number(p.revenue);
      const x = Number(p.expenses);
      return { period: p.period, label: label(p.period, granularity), revenuePaise: r, expensesPaise: x, netPaise: r - x, bookings: p.bookings, kmDriven: p.km };
    }),
    byUnit,
    expensesByCategory: categories.map((c) => ({ category: c.category as ExpenseCategory | ServiceType, kind: c.kind, amountPaise: Number(c.amount) })),
    mostProfitable,
    highestMaintenance,
    fleet,
    generatedAt: new Date().toISOString(),
  };
}

export function snapshot(units: FleetUnit[]): FleetSnapshot {
  const active = units.filter((u) => u.status === 'ACTIVE');
  const count = (s: FleetUnit['state']) => units.filter((u) => u.state === s).length;
  return {
    size: active.length,
    available: count('AVAILABLE'),
    booked: count('BOOKED'),
    rented: count('ON_RENT') + count('OVERDUE'),
    overdue: count('OVERDUE'),
    maintenance: count('MAINTENANCE'),
    inactive: count('RETIRED'),
    serviceOverdue: active.filter((u) => u.serviceAlert === 'OVERDUE').length,
    serviceDueSoon: active.filter((u) => u.serviceAlert === 'DUE_SOON').length,
    totalOdometerKm: active.reduce((a, u) => a + u.odometerKm, 0),
  };
}
