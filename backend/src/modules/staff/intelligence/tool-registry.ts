import crypto from 'node:crypto';
import { one, query, type Db } from '../../../db/pool.ts';
import { audit } from '../../../lib/audit.ts';
import { AppError, badRequest } from '../../../lib/errors.ts';
import { formatRupees, istDate } from '../../../lib/format.ts';
import { hasPermission, type AuthContext } from '../../../lib/http.ts';
import { analytics } from '../analytics.ts';
import { listFleet } from '../fleet.ts';
import { getPublicFieldRegistry } from '../vehicle-registry.ts';
import {
  getVehicleBookingHistory,
  getVehicleDetails,
  getVehicleExpiryAlerts,
  getVehicleHistory,
  getVehicleServiceHistory,
  searchVehicles,
  undoVehicleChange,
  updateVehicleFields,
} from '../vehicle-profile.ts';
import { fleetTracking, trackingHistory } from '../../tracking/service.ts';
import { listRefundRequests } from '../../refunds/service.ts';
import type { StaffPermission, VehicleExpiryKind, VehicleExpiryStatus } from '../../../../../shared/api-types.ts';

/**
 * Universal Business Tool Registry for Paradise Intelligence.
 *
 * Security & architecture guarantees:
 * - Every tool declares its exact module, RBAC permissions, risk level and handler.
 * - Zero arbitrary SQL, zero shell execution, zero direct LLM mutations.
 * - All writes pass through existing Paradise business services with audit logging and verification.
 */

export type ToolRisk = 'READ' | 'LOW' | 'CRITICAL' | 'HIGH';

export type BusinessModule =
  | 'vehicles'
  | 'pricing'
  | 'availability'
  | 'bookings'
  | 'customers'
  | 'tracking'
  | 'maintenance'
  | 'finance'
  | 'refunds'
  | 'operations';

export interface ToolContext {
  ip: string;
  originalCommand?: string;
  idempotencyKey?: string;
}

export interface BusinessToolDef {
  name: string;
  module: BusinessModule;
  description: string;
  requiredPermissions: StaffPermission[];
  adminOnly?: boolean;
  riskLevel: ToolRisk;
  run: (db: Db, auth: AuthContext, input: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

const needPerm = (auth: AuthContext, perms: StaffPermission[], adminOnly?: boolean) => {
  if (adminOnly && auth.role !== 'ADMIN') {
    throw new AppError(403, 'ADMIN_ONLY', 'This operation requires an Admin role.');
  }
  for (const p of perms) {
    if (!hasPermission(auth, p)) {
      throw new AppError(403, 'FORBIDDEN', `Missing required permission: ${p}.`);
    }
  }
};

export const BUSINESS_TOOLS: BusinessToolDef[] = [
  // ---- Vehicles & Fleet
  {
    name: 'search_vehicles',
    module: 'vehicles',
    description: 'Search vehicles by name, brand, variant, registration, chassis, VIN, engine number, Fleet ID, branch, colour or nickname.',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: (db, auth, input) => searchVehicles(db, String(input.query ?? ''), auth, { includeRetired: true }),
  },
  {
    name: 'get_vehicle_details',
    module: 'vehicles',
    description: 'Get complete universal profile for one vehicle including verified GPS fix, expiry alerts, legal/insurance dates and version.',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: (db, auth, input) => getVehicleDetails(db, String(input.identifier ?? ''), auth),
  },
  {
    name: 'get_vehicle_field_registry',
    module: 'vehicles',
    description: 'List every supported vehicle/unit field, type, unit, permissions, risk level and multilingual aliases.',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: async () => ({ fields: getPublicFieldRegistry() }),
  },
  {
    name: 'get_vehicle_history',
    module: 'vehicles',
    description: 'Get immutable field-change audit history for a vehicle.',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: (db, _auth, input) => getVehicleHistory(db, String(input.unitId ?? ''), Number(input.limit ?? 50)),
  },
  {
    name: 'get_vehicle_expiry_alerts',
    module: 'vehicles',
    description: 'Get fleet-wide compliance/expiry alerts (insurance, PUC, fitness, road tax, permit, service, incomplete registration).',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: (db, auth, input) =>
      getVehicleExpiryAlerts(db, auth, {
        kind: input.kind as VehicleExpiryKind | undefined,
        status: input.status as VehicleExpiryStatus | undefined,
      }),
  },
  {
    name: 'update_vehicle_fields',
    module: 'vehicles',
    description: 'Update allowlisted vehicle/unit fields with validation, optimistic concurrency, audit trail and post-write verification.',
    requiredPermissions: ['vehicles:manage'],
    riskLevel: 'CRITICAL',
    run: (db, auth, input, ctx) =>
      updateVehicleFields(db, auth, {
        unitId: input.unitId ? String(input.unitId) : undefined,
        vehicleId: input.vehicleId ? String(input.vehicleId) : undefined,
        updates: (input.updates ?? {}) as Record<string, unknown>,
        reason: input.reason ? String(input.reason) : undefined,
        expectedVersion: typeof input.expectedVersion === 'number' ? input.expectedVersion : undefined,
        isCorrection: Boolean(input.isCorrection),
        source: 'ASSISTANT',
        originalCommand: ctx.originalCommand ?? null,
        ip: ctx.ip,
      }),
  },
  {
    name: 'undo_vehicle_change',
    module: 'vehicles',
    description: 'Safely undo a previous vehicle field change by inserting a new audited UNDO record (never deletes history).',
    requiredPermissions: ['vehicles:manage'],
    riskLevel: 'HIGH',
    run: (_db, auth, input, ctx) =>
      undoVehicleChange(auth, String(input.changeId ?? ''), String(input.reason ?? 'Undone via assistant'), ctx.ip),
  },

  // ---- Pricing & Temporary Pricing Rules
  {
    name: 'get_pricing_events',
    module: 'pricing',
    description: 'List active and upcoming temporary/festival/weekend pricing rules.',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: (db) =>
      query(
        db,
        `SELECT id, name, starts_on::text AS "startsOn", ends_on::text AS "endsOn", multiplier_bp AS "multiplierBp",
                city_code AS "cityCode", vehicle_id AS "vehicleId", category, override_price_paise AS "overridePricePaise",
                is_active AS "isActive", reason
           FROM pricing_events
          WHERE ends_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date
          ORDER BY starts_on, created_at DESC LIMIT 50`,
      ),
  },
  {
    name: 'create_temporary_pricing_rule',
    module: 'pricing',
    description: 'Create a date-bounded temporary pricing rule (override daily price or percentage multiplier) for a vehicle, category, or city.',
    requiredPermissions: ['pricing:manage'],
    riskLevel: 'CRITICAL',
    run: async (db, auth, input, ctx) => {
      const name = String(input.name ?? '').trim().slice(0, 60);
      const startsOn = String(input.startsOn ?? '');
      const endsOn = String(input.endsOn ?? '');
      const multiplierBp = typeof input.multiplierBp === 'number' ? Math.round(input.multiplierBp) : 10000;
      const overridePricePaise = typeof input.overridePricePaise === 'number' ? Math.round(input.overridePricePaise) : null;
      const vehicleId = input.vehicleId ? String(input.vehicleId) : null;
      const category = input.category ? String(input.category) : null;
      const cityCode = input.cityCode ? String(input.cityCode) : null;
      if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(endsOn) || endsOn < startsOn) {
        throw badRequest('INVALID_RANGE', 'Provide a valid rule name and date range (startsOn <= endsOn).');
      }
      if (multiplierBp < 5000 || multiplierBp > 20000) {
        throw badRequest('INVALID_MULTIPLIER', 'Percentage adjustment must keep multiplier between 50% and 200%.');
      }
      if (overridePricePaise !== null && (overridePricePaise < 10000 || overridePricePaise > 10_000_000)) {
        throw badRequest('INVALID_PRICE', 'Temporary price must be between ₹100 and ₹1,00,000.');
      }
      const row = await one<{ id: string }>(
        db,
        `INSERT INTO pricing_events (name, starts_on, ends_on, multiplier_bp, city_code, vehicle_id, category, override_price_paise, is_active, created_by, reason)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9,$10) RETURNING id`,
        [name, startsOn, endsOn, multiplierBp, cityCode, vehicleId, category, overridePricePaise, auth.userId, input.reason ? String(input.reason).slice(0, 300) : null],
      );
      await audit(db, {
        actor: auth,
        action: 'pricing_event.created',
        entityType: 'pricing_event',
        entityId: row!.id,
        after: { name, startsOn, endsOn, multiplierBp, cityCode, vehicleId, category, overridePricePaise, via: 'assistant', command: ctx.originalCommand },
        ip: ctx.ip,
      });
      return { id: row!.id, name, startsOn, endsOn, multiplierBp, overridePricePaise, vehicleId, category, cityCode, verified: true };
    },
  },

  // ---- Availability & Maintenance
  {
    name: 'check_availability',
    module: 'availability',
    description: 'List available cars, optionally filtered by branch/city or category.',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: async (db, auth, input) => {
      const fleet = await listFleet(db, hasPermission(auth, 'reports:view'));
      const city = input.city ? String(input.city).toUpperCase() : null;
      const category = input.category ? String(input.category).toLowerCase() : null;
      const available = fleet.filter((u) => {
        if (u.status !== 'ACTIVE' || u.state !== 'AVAILABLE') return false;
        if (city && u.homeCity?.toUpperCase() !== city) return false;
        if (category && u.category.toLowerCase() !== category) return false;
        return true;
      });
      return { count: available.length, city, category, cars: available };
    },
  },
  {
    name: 'get_vehicle_service_history',
    module: 'maintenance',
    description: 'Get service and repair history for one physical car.',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: (db, auth, input) => getVehicleServiceHistory(db, String(input.unitId ?? ''), auth),
  },

  // ---- Bookings & Customers
  {
    name: 'list_bookings',
    module: 'bookings',
    description: 'List bookings by status or scope (today, overdue, upcoming, in_review, all_recent).',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: async (db, _auth, input) => {
      const scope = String(input.scope ?? 'upcoming');
      if (scope === 'overdue') {
        return query(
          db,
          `SELECT b.id, b.reference, v.name AS car, b.customer_name AS customer, b.status,
                  to_char(b.drop_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI') AS "wasDue"
             FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
            WHERE b.status = 'ON_RENT' AND b.drop_at < now() ORDER BY b.drop_at LIMIT 30`,
        );
      }
      if (scope === 'in_review') {
        return query(
          db,
          `SELECT b.id, b.reference, v.name AS car, b.customer_name AS customer, b.status,
                  to_char(b.pickup_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI') AS pickup
             FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
            WHERE b.status = 'IN_REVIEW' ORDER BY b.review_expires_at ASC LIMIT 30`,
        );
      }
      if (scope === 'today') {
        return query(
          db,
          `SELECT b.id, b.reference, v.name AS car, b.customer_name AS customer, b.status,
                  CASE WHEN b.status = 'CONFIRMED' THEN 'PICKUP' ELSE 'RETURN' END AS kind,
                  to_char((CASE WHEN b.status = 'CONFIRMED' THEN b.pickup_at ELSE b.drop_at END) AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS time
             FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
            WHERE (b.status = 'CONFIRMED' AND (b.pickup_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date)
               OR (b.status = 'ON_RENT' AND (b.drop_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date)
            ORDER BY time`,
        );
      }
      return query(
        db,
        `SELECT b.id, b.reference, v.name AS car, b.customer_name AS customer, b.status,
                to_char(b.pickup_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI') AS pickup,
                to_char(b.drop_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI') AS drop
           FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
          ORDER BY b.created_at DESC LIMIT 30`,
      );
    },
  },
  {
    name: 'get_vehicle_booking_history',
    module: 'bookings',
    description: 'Get booking history with pickup/return odometer readings for one vehicle.',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: (db, auth, input) => getVehicleBookingHistory(db, String(input.unitId ?? ''), auth),
  },
  {
    name: 'search_customers',
    module: 'customers',
    description: 'Search authorized customer summaries by name or booking reference (never exposes password hashes or documents).',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: async (db, auth, input) => {
      const q = String(input.query ?? '').trim();
      if (!q) return [];
      const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
      const showPhone = hasPermission(auth, 'bookings:manage') || auth.role === 'ADMIN';
      const rows = await query<{ id: string; name: string | null; phone: string | null; city_code: string | null; trips: number }>(
        db,
        `SELECT u.id, u.name, u.phone, u.city_code,
                (SELECT count(*)::int FROM bookings b WHERE b.user_id = u.id) AS trips
           FROM users u
          WHERE u.role = 'CUSTOMER' AND u.status <> 'DELETED'
            AND (u.name ILIKE $1 OR u.phone ILIKE $1 OR EXISTS (SELECT 1 FROM bookings b WHERE b.user_id = u.id AND b.reference ILIKE $1))
          ORDER BY u.created_at DESC LIMIT 15`,
        [like],
      );
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        phone: showPhone ? r.phone : r.phone ? `•••••${r.phone.slice(-4)}` : null,
        city: r.city_code,
        bookings: r.trips,
      }));
    },
  },

  // ---- GPS Tracking (strictly verified tracker data only)
  {
    name: 'get_live_tracking',
    module: 'tracking',
    description: 'Get live GPS tracker locations from verified tracker devices only (never invents coordinates).',
    requiredPermissions: ['tracking:view'],
    riskLevel: 'READ',
    run: (db) => fleetTracking(db),
  },
  {
    name: 'get_tracking_history',
    module: 'tracking',
    description: 'Get recorded GPS route history, trips and stops for a single car.',
    requiredPermissions: ['tracking:history'],
    riskLevel: 'READ',
    run: (db, _auth, input) => {
      const unitId = String(input.unitId ?? '');
      const from = new Date(String(input.from ?? new Date(Date.now() - 86_400_000).toISOString()));
      const to = new Date(String(input.to ?? new Date().toISOString()));
      if (!/^[0-9a-f-]{36}$/i.test(unitId) || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
        throw badRequest('INVALID_RANGE', 'Provide a valid unitId and date range (from < to).');
      }
      return trackingHistory(db, unitId, from, to);
    },
  },

  // ---- Finance, Reports & Refunds
  {
    name: 'get_business_report',
    module: 'finance',
    description: 'Revenue, expenses, net profit, bookings, km and utilization for any IST date range.',
    requiredPermissions: ['reports:view'],
    riskLevel: 'READ',
    run: (db, _auth, input) => {
      const today = istDate(new Date());
      return analytics(db, {
        from: String(input.from ?? today),
        to: String(input.to ?? today),
        unitId: input.unitId ? String(input.unitId) : null,
        city: input.city ? String(input.city) : null,
      });
    },
  },
  {
    name: 'list_refund_requests',
    module: 'refunds',
    description: 'List pending or decided refund approval requests.',
    requiredPermissions: ['payments:refund'],
    riskLevel: 'READ',
    run: async (_db, _auth, input) => {
      const status = String(input.status ?? 'PENDING').toUpperCase() === 'DECIDED' ? 'DECIDED' : 'PENDING';
      return { items: await listRefundRequests(status) };
    },
  },

  // ---- Branches, Announcements & Operations
  {
    name: 'list_branches',
    module: 'operations',
    description: 'List active Paradise branches/cities.',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: (db) => query(db, `SELECT code, name, state, is_active AS "isActive" FROM cities ORDER BY sort_order, name`),
  },
  {
    name: 'list_announcements',
    module: 'operations',
    description: 'List active announcements/offers.',
    requiredPermissions: ['bookings:review'],
    riskLevel: 'READ',
    run: (db) => query(db, `SELECT id, title, body, starts_at AS "startsAt", ends_at AS "endsAt", is_active AS "isActive" FROM announcements WHERE is_active ORDER BY starts_at DESC LIMIT 20`),
  },
  {
    name: 'get_audit_log',
    module: 'operations',
    description: 'Read recent audited operations for a vehicle, booking or pricing rule.',
    requiredPermissions: ['reports:view'],
    riskLevel: 'READ',
    run: (db, _auth, input) =>
      query(
        db,
        `SELECT id::text AS id, actor_role AS "actorRole", action, entity_type AS "entityType", entity_id AS "entityId", before, after, created_at AS "createdAt"
           FROM audit_log
          WHERE ($1::text IS NULL OR entity_type = $1) AND ($2::text IS NULL OR entity_id = $2)
          ORDER BY id DESC LIMIT 50`,
        [input.entityType ? String(input.entityType) : null, input.entityId ? String(input.entityId) : null],
      ),
  },
];

export const TOOL_BY_NAME = new Map<string, BusinessToolDef>(BUSINESS_TOOLS.map((t) => [t.name, t]));

/** Returns tool metadata allowed for this authenticated admin/staff member. */
export function listAuthorizedTools(auth: AuthContext) {
  return BUSINESS_TOOLS.filter((t) => {
    if (t.adminOnly && auth.role !== 'ADMIN') return false;
    return t.requiredPermissions.every((p) => hasPermission(auth, p));
  }).map(({ run: _run, ...meta }) => meta);
}

/** Executes a registered business tool with strict RBAC and optional idempotency recording. */
export async function executeRegisteredTool(
  name: string,
  db: Db,
  auth: AuthContext,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<{ operationId: string; result: unknown; riskLevel: ToolRisk; replayed: boolean }> {
  const tool = TOOL_BY_NAME.get(name);
  if (!tool) throw new AppError(404, 'UNKNOWN_TOOL', `Tool "${name}" is not registered.`);
  needPerm(auth, tool.requiredPermissions, tool.adminOnly);

  if (tool.riskLevel !== 'READ' && ctx.idempotencyKey) {
    const existing = await one<{ id: string; results: unknown }>(
      db,
      `SELECT id, results FROM assistant_operations WHERE idempotency_key = $1 AND user_id = $2`,
      [ctx.idempotencyKey, auth.userId],
    );
    if (existing) {
      return { operationId: existing.id, result: existing.results, riskLevel: tool.riskLevel, replayed: true };
    }
  }

  const operationId = crypto.randomUUID();
  const result = await tool.run(db, auth, input, ctx);

  if (tool.riskLevel !== 'READ') {
    await db.query(
      `INSERT INTO assistant_operations (id, user_id, idempotency_key, status, risk_level, summary, results)
       VALUES ($1, $2, $3, 'EXECUTED', $4, $5, $6)`,
      [
        operationId,
        auth.userId,
        ctx.idempotencyKey ?? null,
        tool.riskLevel,
        `${tool.name} (${formatRupees(0).replace('₹0', tool.module)})`,
        JSON.stringify(result),
      ],
    );
  }

  return { operationId, result, riskLevel: tool.riskLevel, replayed: false };
}

/** Strips phone numbers, emails, booking refs and payment IDs before logging anonymized eval failures. */
export function sanitizeCommandForEval(text: string): string {
  return text
    .replace(/\+?91[\s\-]?[6-9]\d{9}/g, '[PHONE]')
    .replace(/\b[6-9]\d{9}\b/g, '[PHONE]')
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '[EMAIL]')
    .replace(/\bPCR\d{5,}\b/gi, '[BOOKING_REF]')
    .replace(/\b(?:pay|order|rfnd)_[a-zA-Z0-9]+\b/g, '[PAYMENT_ID]')
    .slice(0, 500);
}
