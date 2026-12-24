/**
 * Smart Coupon & Discount Management Engine — single backend source of truth.
 *
 * Security & correctness invariants:
 * - Frontend NEVER computes or sends discount amounts; every calculation runs server-side.
 * - Refundable security deposit is NEVER discounted. GST is excluded by default (calculated on discounted rental).
 * - Reservations (`status = 'RESERVED'`) hold coupon capacity under `pg_advisory_xact_lock` + `FOR UPDATE`,
 *   preventing simultaneous checkouts from exceeding usage limits.
 * - Captured payments atomically mark reservations `REDEEMED`; cancel/reject/expiry marks them `RELEASED`.
 * - Editing or archiving a coupon NEVER mutates historical bookings or redemptions.
 */
import crypto from 'node:crypto';
import { z } from 'zod';
import { one, pgCode, PG_UNIQUE_VIOLATION, query, type Db } from '../../db/pool.ts';
import { audit } from '../../lib/audit.ts';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.ts';
import { formatRupees } from '../../lib/format.ts';
import type { AuthContext } from '../../lib/http.ts';
import type {
  Coupon,
  CouponAnalyticsReport,
  CouponDiscountType,
  CouponEffectiveStatus,
  CouponRedemptionRow,
  CouponScope,
  CouponStatus,
  DiscoverCouponsResponse,
  DiscoveredCoupon,
  PriceBreakdown,
} from '../../../../shared/api-types.ts';

export const couponBodySchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{3,24}$/, 'Use 3–24 uppercase letters, numbers, dashes or underscores.')
      .optional(),
    autoGenerateCode: z.boolean().optional(),
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(500).nullable().optional(),
    discountType: z.enum(['PERCENTAGE', 'FIXED', 'FREE_ADDON']),
    discountValue: z.number().int().min(0).max(10_000_000),
    addonBenefit: z.string().trim().max(160).nullable().optional(),
    maxDiscountPaise: z.number().int().min(0).max(10_000_000).nullable().optional(),
    minBookingPaise: z.number().int().min(0).max(100_000_000).default(0),
    discountIncludesTax: z.boolean().default(false),
    scope: z.enum(['ALL', 'VEHICLES', 'CATEGORIES']).default('ALL'),
    applicableVehicleIds: z.array(z.string().trim().min(2).max(64)).max(100).default([]),
    applicableCategories: z.array(z.enum(['Hatchback', 'Sedan', 'SUV', 'Luxury'])).max(10).default([]),
    applicableCities: z.array(z.string().trim().regex(/^[A-Z_]{2,32}$/)).max(20).default([]),
    startsAt: z.iso.datetime({ offset: true }).nullable().optional(),
    expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
    unlimitedUses: z.boolean().default(false),
    maxTotalRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
    maxUsesPerCustomer: z.number().int().min(1).max(1000).nullable().optional(),
    newCustomersOnly: z.boolean().default(false),
    existingCustomersOnly: z.boolean().default(false),
    minRentalDays: z.number().int().min(1).max(365).nullable().optional(),
    maxRentalDays: z.number().int().min(1).max(365).nullable().optional(),
    status: z.enum(['ACTIVE', 'PAUSED', 'INACTIVE']).default('ACTIVE'),
  })
  .superRefine((v, ctx) => {
    if (!v.code && !v.autoGenerateCode) {
      ctx.addIssue({ code: 'custom', path: ['code'], message: 'Enter a coupon code or enable auto-generate.' });
    }
    if (v.discountType === 'PERCENTAGE' && (v.discountValue < 1 || v.discountValue > 100)) {
      ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Percentage must be between 1 and 100.' });
    }
    if (v.discountType === 'FIXED' && v.discountValue < 100) {
      ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Fixed discount must be at least ₹1 (100 paise).' });
    }
    if (v.discountType === 'FREE_ADDON' && !v.addonBenefit?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['addonBenefit'], message: 'Describe the free add-on benefit.' });
    }
    if (v.newCustomersOnly && v.existingCustomersOnly) {
      ctx.addIssue({ code: 'custom', path: ['existingCustomersOnly'], message: 'Cannot restrict to both new and existing customers.' });
    }
    if (v.startsAt && v.expiresAt && new Date(v.expiresAt) <= new Date(v.startsAt)) {
      ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'Expiry must be after the start time.' });
    }
    if (v.minRentalDays && v.maxRentalDays && v.maxRentalDays < v.minRentalDays) {
      ctx.addIssue({ code: 'custom', path: ['maxRentalDays'], message: 'Max days must be >= min days.' });
    }
    if (!v.unlimitedUses && v.maxTotalRedemptions === null) {
      ctx.addIssue({ code: 'custom', path: ['maxTotalRedemptions'], message: 'Set a total redemption limit or explicitly enable unlimited uses.' });
    }
    if (v.scope === 'VEHICLES' && v.applicableVehicleIds.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['applicableVehicleIds'], message: 'Select at least one vehicle.' });
    }
    if (v.scope === 'CATEGORIES' && v.applicableCategories.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['applicableCategories'], message: 'Select at least one vehicle category.' });
    }
  });

export interface CouponRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  discount_type: CouponDiscountType;
  discount_value: number;
  addon_benefit: string | null;
  max_discount_paise: number | null;
  min_booking_paise: number;
  discount_includes_tax: boolean;
  scope: CouponScope;
  applicable_vehicle_ids: string[];
  applicable_categories: string[];
  applicable_cities: string[];
  starts_at: Date | null;
  expires_at: Date | null;
  unlimited_uses: boolean;
  max_total_redemptions: number | null;
  max_uses_per_customer: number | null;
  new_customers_only: boolean;
  existing_customers_only: boolean;
  min_rental_days: number | null;
  max_rental_days: number | null;
  status: CouponStatus;
  created_at: Date;
  updated_at: Date;
}

export async function generateUniqueCouponCode(db: Db, hint: { prefix?: string; discountType: CouponDiscountType; discountValue: number }): Promise<string> {
  const basePrefix = (hint.prefix ?? 'PARADISE').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'PARADISE';
  const numPart = hint.discountType === 'PERCENTAGE' ? String(hint.discountValue) : hint.discountType === 'FIXED' ? String(Math.round(hint.discountValue / 100)) : 'FREE';
  const base = `${basePrefix}${numPart}`.slice(0, 20);
  const exists = await one(db, `SELECT 1 FROM coupons WHERE upper(code) = $1 AND status <> 'ARCHIVED'`, [base]);
  if (!exists) return base;
  for (let i = 0; i < 8; i++) {
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const candidate = `${base.slice(0, 19)}-${suffix}`;
    const taken = await one(db, `SELECT 1 FROM coupons WHERE upper(code) = $1 AND status <> 'ARCHIVED'`, [candidate]);
    if (!taken) return candidate;
  }
  return `PCR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function effectiveStatusOf(r: CouponRow, usedCount: number, now = new Date()): CouponEffectiveStatus {
  if (r.status === 'ARCHIVED') return 'ARCHIVED';
  if (r.status === 'PAUSED') return 'PAUSED';
  if (r.status === 'INACTIVE') return 'INACTIVE';
  if (r.expires_at && r.expires_at.getTime() <= now.getTime()) return 'EXPIRED';
  if (r.starts_at && r.starts_at.getTime() > now.getTime()) return 'SCHEDULED';
  if (!r.unlimited_uses && r.max_total_redemptions !== null && usedCount >= r.max_total_redemptions) return 'EXHAUSTED';
  return 'ACTIVE';
}

async function releaseExpiredReservations(db: Db, couponId?: string): Promise<void> {
  await db.query(
    `UPDATE coupon_redemptions
        SET status = 'RELEASED', released_at = now(), release_reason = 'Reservation expired', updated_at = now()
      WHERE status = 'RESERVED'
        AND reserved_until IS NOT NULL
        AND reserved_until <= now()
        ${couponId ? 'AND coupon_id = $1' : ''}`,
    couponId ? [couponId] : [],
  );
}

export async function listCoupons(db: Db, filter: { q?: string; status?: string } = {}): Promise<Coupon[]> {
  await releaseExpiredReservations(db);
  const [rows, statsRows, eventRows] = await Promise.all([
    query<CouponRow>(db, `SELECT * FROM coupons WHERE status <> 'ARCHIVED' OR $1 = 'ARCHIVED' ORDER BY created_at DESC`, [filter.status ?? '']),
    query<{
      coupon_id: string;
      redeemed: number;
      reserved: number;
      released: number;
      discount_paise: string;
      revenue_paise: string;
    }>(
      db,
      `SELECT coupon_id,
              count(*) FILTER (WHERE status = 'REDEEMED')::int AS redeemed,
              count(*) FILTER (WHERE status = 'RESERVED' AND (reserved_until IS NULL OR reserved_until > now()))::int AS reserved,
              count(*) FILTER (WHERE status = 'RELEASED')::int AS released,
              COALESCE(sum(discount_paise) FILTER (WHERE status = 'REDEEMED'), 0)::text AS discount_paise,
              COALESCE(sum(final_payable_paise) FILTER (WHERE status = 'REDEEMED'), 0)::text AS revenue_paise
         FROM coupon_redemptions GROUP BY coupon_id`,
    ),
    query<{ coupon_id: string; applied: number; failed: number }>(
      db,
      `SELECT coupon_id,
              count(*) FILTER (WHERE event_type = 'APPLIED')::int AS applied,
              count(*) FILTER (WHERE event_type = 'FAILED')::int AS failed
         FROM coupon_events WHERE coupon_id IS NOT NULL GROUP BY coupon_id`,
    ),
  ]);
  const statMap = new Map(statsRows.map((s) => [s.coupon_id, s]));
  const evtMap = new Map(eventRows.map((e) => [e.coupon_id, e]));

  let out: Coupon[] = rows.map((r) => {
    const s = statMap.get(r.id);
    const e = evtMap.get(r.id);
    const redeemedCount = s?.redeemed ?? 0;
    const reservedCount = s?.reserved ?? 0;
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      discountType: r.discount_type,
      discountValue: r.discount_value,
      addonBenefit: r.addon_benefit,
      maxDiscountPaise: r.max_discount_paise,
      minBookingPaise: r.min_booking_paise,
      discountIncludesTax: r.discount_includes_tax,
      scope: r.scope,
      applicableVehicleIds: r.applicable_vehicle_ids ?? [],
      applicableCategories: r.applicable_categories ?? [],
      applicableCities: r.applicable_cities ?? [],
      startsAt: r.starts_at?.toISOString() ?? null,
      expiresAt: r.expires_at?.toISOString() ?? null,
      unlimitedUses: r.unlimited_uses,
      maxTotalRedemptions: r.max_total_redemptions,
      maxUsesPerCustomer: r.max_uses_per_customer,
      newCustomersOnly: r.new_customers_only,
      existingCustomersOnly: r.existing_customers_only,
      minRentalDays: r.min_rental_days,
      maxRentalDays: r.max_rental_days,
      status: r.status,
      effectiveStatus: effectiveStatusOf(r, redeemedCount + reservedCount),
      redeemedCount,
      reservedCount,
      totalDiscountGivenPaise: Number(s?.discount_paise ?? 0),
      revenuePaise: Number(s?.revenue_paise ?? 0),
      failedAttempts: e?.failed ?? 0,
      appliedEvents: e?.applied ?? 0,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    };
  });

  if (filter.status && filter.status !== 'ALL') {
    out = out.filter((c) => c.effectiveStatus === filter.status);
  }
  if (filter.q) {
    const q = filter.q.toLowerCase();
    out = out.filter((c) => c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q) || (c.description ?? '').toLowerCase().includes(q));
  }
  return out;
}

export async function getCouponById(db: Db, id: string): Promise<Coupon | null> {
  const all = await listCoupons(db, { status: 'ARCHIVED' });
  const hit = all.find((c) => c.id === id);
  if (hit) return hit;
  const active = await listCoupons(db);
  return active.find((c) => c.id === id) ?? null;
}

export async function createCoupon(db: Db, auth: AuthContext, input: z.infer<typeof couponBodySchema>, ip = 'unknown'): Promise<Coupon> {
  const code = input.code ? input.code.toUpperCase() : await generateUniqueCouponCode(db, { discountType: input.discountType, discountValue: input.discountValue });
  const maxTotal = input.unlimitedUses ? null : (input.maxTotalRedemptions ?? null);
  try {
    const row = await one<CouponRow>(
      db,
      `INSERT INTO coupons
         (code, name, description, discount_type, discount_value, addon_benefit, max_discount_paise, min_booking_paise,
          discount_includes_tax, scope, applicable_vehicle_ids, applicable_categories, applicable_cities,
          starts_at, expires_at, unlimited_uses, max_total_redemptions, max_uses_per_customer,
          new_customers_only, existing_customers_only, min_rental_days, max_rental_days, status, created_by, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$24)
       RETURNING *`,
      [
        code,
        input.name,
        input.description ?? null,
        input.discountType,
        input.discountType === 'FREE_ADDON' ? 0 : input.discountValue,
        input.addonBenefit ?? null,
        input.maxDiscountPaise ?? null,
        input.minBookingPaise ?? 0,
        input.discountIncludesTax ?? false,
        input.scope,
        JSON.stringify(input.scope === 'VEHICLES' ? input.applicableVehicleIds : []),
        JSON.stringify(input.scope === 'CATEGORIES' ? input.applicableCategories : []),
        JSON.stringify(input.applicableCities ?? []),
        input.startsAt ?? null,
        input.expiresAt ?? null,
        input.unlimitedUses ?? false,
        maxTotal,
        input.maxUsesPerCustomer ?? null,
        input.newCustomersOnly ?? false,
        input.existingCustomersOnly ?? false,
        input.minRentalDays ?? null,
        input.maxRentalDays ?? null,
        input.status ?? 'ACTIVE',
        auth.userId,
      ],
    );
    await audit(db, { actor: auth, action: 'coupon.created', entityType: 'coupon', entityId: row!.id, after: { code, ...input }, ip });
    const verified = await getCouponById(db, row!.id);
    if (!verified) throw new AppError(500, 'VERIFICATION_FAILED', 'Coupon could not be verified after saving.');
    return verified;
  } catch (err) {
    if (pgCode(err) === PG_UNIQUE_VIOLATION) throw conflict('COUPON_EXISTS', `Coupon code "${code}" already exists.`);
    throw err;
  }
}

export async function updateCoupon(db: Db, auth: AuthContext, id: string, patch: Partial<z.infer<typeof couponBodySchema>>, ip = 'unknown'): Promise<Coupon> {
  const before = await one<CouponRow>(db, `SELECT * FROM coupons WHERE id = $1 FOR UPDATE`, [id]);
  if (!before) throw notFound('Coupon');
  if (before.status === 'ARCHIVED') throw conflict('COUPON_ARCHIVED', 'Archived coupons cannot be edited.');

  const merged = couponBodySchema.parse({
    code: patch.code ?? before.code,
    name: patch.name ?? before.name,
    description: patch.description !== undefined ? patch.description : before.description,
    discountType: patch.discountType ?? before.discount_type,
    discountValue: patch.discountValue ?? before.discount_value,
    addonBenefit: patch.addonBenefit !== undefined ? patch.addonBenefit : before.addon_benefit,
    maxDiscountPaise: patch.maxDiscountPaise !== undefined ? patch.maxDiscountPaise : before.max_discount_paise,
    minBookingPaise: patch.minBookingPaise ?? before.min_booking_paise,
    discountIncludesTax: patch.discountIncludesTax ?? before.discount_includes_tax,
    scope: patch.scope ?? before.scope,
    applicableVehicleIds: patch.applicableVehicleIds ?? before.applicable_vehicle_ids,
    applicableCategories: patch.applicableCategories ?? before.applicable_categories,
    applicableCities: patch.applicableCities ?? before.applicable_cities,
    startsAt: patch.startsAt !== undefined ? patch.startsAt : before.starts_at?.toISOString() ?? null,
    expiresAt: patch.expiresAt !== undefined ? patch.expiresAt : before.expires_at?.toISOString() ?? null,
    unlimitedUses: patch.unlimitedUses ?? before.unlimited_uses,
    maxTotalRedemptions: patch.unlimitedUses === true ? null : (patch.maxTotalRedemptions !== undefined ? patch.maxTotalRedemptions : before.max_total_redemptions),
    maxUsesPerCustomer: patch.maxUsesPerCustomer !== undefined ? patch.maxUsesPerCustomer : before.max_uses_per_customer,
    newCustomersOnly: patch.newCustomersOnly ?? before.new_customers_only,
    existingCustomersOnly: patch.existingCustomersOnly ?? before.existing_customers_only,
    minRentalDays: patch.minRentalDays !== undefined ? patch.minRentalDays : before.min_rental_days,
    maxRentalDays: patch.maxRentalDays !== undefined ? patch.maxRentalDays : before.max_rental_days,
    status: patch.status ?? before.status,
  });

  try {
    await db.query(
      `UPDATE coupons
          SET code = $2, name = $3, description = $4, discount_type = $5, discount_value = $6, addon_benefit = $7,
              max_discount_paise = $8, min_booking_paise = $9, discount_includes_tax = $10,
              scope = $11, applicable_vehicle_ids = $12, applicable_categories = $13, applicable_cities = $14,
              starts_at = $15, expires_at = $16, unlimited_uses = $17, max_total_redemptions = $18, max_uses_per_customer = $19,
              new_customers_only = $20, existing_customers_only = $21, min_rental_days = $22, max_rental_days = $23,
              status = $24, updated_by = $25, updated_at = now()
        WHERE id = $1`,
      [
        id, merged.code, merged.name, merged.description ?? null, merged.discountType, merged.discountValue, merged.addonBenefit ?? null,
        merged.maxDiscountPaise ?? null, merged.minBookingPaise ?? 0, merged.discountIncludesTax ?? false,
        merged.scope,
        JSON.stringify(merged.scope === 'VEHICLES' ? merged.applicableVehicleIds : []),
        JSON.stringify(merged.scope === 'CATEGORIES' ? merged.applicableCategories : []),
        JSON.stringify(merged.applicableCities ?? []),
        merged.startsAt ?? null, merged.expiresAt ?? null, merged.unlimitedUses ?? false,
        merged.unlimitedUses ? null : (merged.maxTotalRedemptions ?? null),
        merged.maxUsesPerCustomer ?? null,
        merged.newCustomersOnly ?? false, merged.existingCustomersOnly ?? false,
        merged.minRentalDays ?? null, merged.maxRentalDays ?? null,
        merged.status, auth.userId,
      ],
    );
    await audit(db, { actor: auth, action: 'coupon.updated', entityType: 'coupon', entityId: id, before: { code: before.code, status: before.status, discountValue: before.discount_value }, after: merged, ip });
    return (await getCouponById(db, id))!;
  } catch (err) {
    if (pgCode(err) === PG_UNIQUE_VIOLATION) throw conflict('COUPON_EXISTS', `Coupon code "${merged.code}" already exists.`);
    throw err;
  }
}

export async function archiveCoupon(db: Db, auth: AuthContext, id: string, ip = 'unknown'): Promise<void> {
  const before = await one<CouponRow>(db, `SELECT * FROM coupons WHERE id = $1`, [id]);
  if (!before) throw notFound('Coupon');
  // Archive safely so historical bookings & redemption audit records are never destroyed.
  await db.query(`UPDATE coupons SET status = 'ARCHIVED', archived_at = now(), updated_by = $2, updated_at = now() WHERE id = $1`, [id, auth.userId]);
  await audit(db, { actor: auth, action: 'coupon.archived', entityType: 'coupon', entityId: id, before: { code: before.code, status: before.status }, after: { status: 'ARCHIVED' }, ip });
}

// ------------------------------------------------------------------ Validation & Pricing Engine

async function logCouponEvent(
  db: Db,
  e: { couponId: string | null; code: string; userId: string | null; vehicleId: string; cityCode: string; eventType: 'APPLIED' | 'FAILED' | 'REMOVED'; failureCode?: string; discountPaise?: number },
) {
  await db.query(
    `INSERT INTO coupon_events (coupon_id, coupon_code, user_id, vehicle_id, city_code, event_type, failure_code, discount_paise)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [e.couponId, e.code.toUpperCase().slice(0, 32), e.userId, e.vehicleId, e.cityCode, e.eventType, e.failureCode ?? null, e.discountPaise ?? 0],
  );
}

export interface ApplyCouponParams {
  code: string;
  userId: string | null;
  vehicle: { id: string; category: string };
  cityCode: string;
  breakdown: PriceBreakdown;
  now?: Date;
  logEvent?: boolean;
  /** Used inside booking transaction to exclude this booking's own reservation if retrying. */
  excludeBookingId?: string;
}

export async function validateAndApplyCoupon(db: Db, p: ApplyCouponParams): Promise<{ coupon: CouponRow; breakdown: PriceBreakdown; discountPaise: number }> {
  const code = p.code.trim().toUpperCase();
  const now = p.now ?? new Date();
  const fail = async (couponId: string | null, errCode: string, message: string): Promise<never> => {
    if (p.logEvent !== false) {
      await logCouponEvent(db, { couponId, code, userId: p.userId, vehicleId: p.vehicle.id, cityCode: p.cityCode, eventType: 'FAILED', failureCode: errCode });
    }
    throw new AppError(400, errCode, message);
  };

  if (!/^[A-Z0-9_-]{3,24}$/.test(code)) {
    await fail(null, 'COUPON_INVALID', 'Enter a valid coupon code.');
  }
  const coupon = await one<CouponRow>(db, `SELECT * FROM coupons WHERE upper(code) = $1 AND status <> 'ARCHIVED'`, [code]);
  if (!coupon) await fail(null, 'COUPON_NOT_FOUND', `Coupon "${code}" was not found.`);
  const c = coupon!;

  if (c.status === 'PAUSED') await fail(c.id, 'COUPON_PAUSED', `Coupon "${c.code}" is currently paused.`);
  if (c.status !== 'ACTIVE') await fail(c.id, 'COUPON_INACTIVE', `Coupon "${c.code}" is not active.`);
  if (c.starts_at && c.starts_at.getTime() > now.getTime()) await fail(c.id, 'COUPON_NOT_STARTED', `Coupon "${c.code}" is not active yet.`);
  if (c.expires_at && c.expires_at.getTime() <= now.getTime()) await fail(c.id, 'COUPON_EXPIRED', `Coupon "${c.code}" has expired.`);

  // Vehicle / Category / City applicability (strict allowlists so new cars aren't accidentally included)
  if (c.scope === 'VEHICLES' && !(c.applicable_vehicle_ids ?? []).includes(p.vehicle.id)) {
    await fail(c.id, 'COUPON_VEHICLE_INELIGIBLE', `Coupon "${c.code}" does not apply to this car.`);
  }
  if (c.scope === 'CATEGORIES' && !(c.applicable_categories ?? []).includes(p.vehicle.category)) {
    await fail(c.id, 'COUPON_CATEGORY_INELIGIBLE', `Coupon "${c.code}" does not apply to ${p.vehicle.category} cars.`);
  }
  if ((c.applicable_cities ?? []).length > 0 && !c.applicable_cities.includes(p.cityCode)) {
    await fail(c.id, 'COUPON_CITY_INELIGIBLE', `Coupon "${c.code}" is not valid in ${p.cityCode}.`);
  }

  // Duration & minimum booking amount (checked on pre-discount rental subtotal, excluding refundable deposit)
  if (c.min_rental_days !== null && p.breakdown.rentalDays < c.min_rental_days) {
    await fail(c.id, 'COUPON_DURATION_INELIGIBLE', `Minimum rental duration for "${c.code}" is ${c.min_rental_days} days.`);
  }
  if (c.max_rental_days !== null && p.breakdown.rentalDays > c.max_rental_days) {
    await fail(c.id, 'COUPON_DURATION_INELIGIBLE', `Maximum rental duration for "${c.code}" is ${c.max_rental_days} days.`);
  }
  // Never double-discount an already-discounted breakdown
  const originalRentalPaise = p.breakdown.coupon?.originalRentalPaise ?? p.breakdown.rentalPaise;
  if (originalRentalPaise < c.min_booking_paise) {
    await fail(c.id, 'COUPON_MIN_AMOUNT', `Minimum rental amount for "${c.code}" is ${formatRupees(c.min_booking_paise)}.`);
  }

  // Release expired reservations before checking caps
  await releaseExpiredReservations(db, c.id);

  if (!c.unlimited_uses && c.max_total_redemptions !== null) {
    const usedRow = await one<{ n: number }>(
      db,
      `SELECT count(*)::int AS n FROM coupon_redemptions
        WHERE coupon_id = $1 AND status IN ('RESERVED', 'REDEEMED')
          ${p.excludeBookingId ? 'AND booking_id <> $2' : ''}`,
      p.excludeBookingId ? [c.id, p.excludeBookingId] : [c.id],
    );
    if ((usedRow?.n ?? 0) >= c.max_total_redemptions) {
      await fail(c.id, 'COUPON_USAGE_LIMIT_REACHED', `Coupon "${c.code}" has reached its redemption limit.`);
    }
  }

  if (p.userId) {
    if (c.max_uses_per_customer !== null) {
      const userUsed = await one<{ n: number }>(
        db,
        `SELECT count(*)::int AS n FROM coupon_redemptions
          WHERE coupon_id = $1 AND user_id = $2 AND status IN ('RESERVED', 'REDEEMED')
            ${p.excludeBookingId ? 'AND booking_id <> $3' : ''}`,
        p.excludeBookingId ? [c.id, p.userId, p.excludeBookingId] : [c.id, p.userId],
      );
      if ((userUsed?.n ?? 0) >= c.max_uses_per_customer) {
        await fail(c.id, 'COUPON_USER_LIMIT_REACHED', `You have already used "${c.code}" the maximum number of times.`);
      }
    }
    if (c.new_customers_only || c.existing_customers_only) {
      const past = await one<{ n: number }>(
        db,
        `SELECT count(*)::int AS n FROM bookings
          WHERE user_id = $1 AND status IN ('CONFIRMED', 'ON_RENT', 'COMPLETED')`,
        [p.userId],
      );
      const count = past?.n ?? 0;
      if (c.new_customers_only && count > 0) {
        await fail(c.id, 'COUPON_NEW_CUSTOMERS_ONLY', `Coupon "${c.code}" is only for new customers.`);
      }
      if (c.existing_customers_only && count === 0) {
        await fail(c.id, 'COUPON_EXISTING_CUSTOMERS_ONLY', `Coupon "${c.code}" is only for existing customers.`);
      }
    }
  }

  // Server-side discount calculation (by default excludes refundable security deposit & GST)
  const originalGst = Math.round((originalRentalPaise * p.breakdown.gstRateBasisPoints) / 10_000);
  const discountable = c.discount_includes_tax ? originalRentalPaise + originalGst : originalRentalPaise;
  let discountPaise = 0;
  if (c.discount_type === 'PERCENTAGE') {
    discountPaise = Math.round((discountable * c.discount_value) / 100);
    if (c.max_discount_paise !== null) discountPaise = Math.min(discountPaise, c.max_discount_paise);
  } else if (c.discount_type === 'FIXED') {
    discountPaise = Math.min(discountable, c.discount_value);
  }
  discountPaise = Math.max(0, Math.min(discountPaise, discountable));

  let finalRentalPaise = originalRentalPaise;
  let finalGstPaise = originalGst;
  if (c.discount_includes_tax) {
    const grossAfter = Math.max(0, originalRentalPaise + originalGst - discountPaise);
    finalRentalPaise = Math.round((grossAfter * 10_000) / (10_000 + p.breakdown.gstRateBasisPoints));
    finalGstPaise = grossAfter - finalRentalPaise;
  } else {
    finalRentalPaise = Math.max(0, originalRentalPaise - discountPaise);
    finalGstPaise = Math.round((finalRentalPaise * p.breakdown.gstRateBasisPoints) / 10_000);
  }
  const totalPaise = finalRentalPaise + finalGstPaise;
  const payablePaise = totalPaise + p.breakdown.securityDepositPaise;

  const updatedBreakdown: PriceBreakdown = {
    ...p.breakdown,
    rentalPaise: finalRentalPaise,
    gstPaise: finalGstPaise,
    totalPaise,
    payablePaise,
    factors: [
      ...p.breakdown.factors.filter((f) => f.code !== 'COUPON'),
      {
        code: 'COUPON',
        label: `Coupon ${c.code}${c.addon_benefit ? ` (${c.addon_benefit})` : ''}`,
        percent: c.discount_type === 'PERCENTAGE' ? -c.discount_value : 0,
        scope: c.discount_type === 'FREE_ADDON' ? c.addon_benefit ?? 'Free add-on' : `Saved ${formatRupees(discountPaise)}${c.discount_includes_tax ? ' (incl. GST)' : ' (excl. deposit & GST)'}`,
      },
    ],
    coupon: {
      id: c.id,
      code: c.code,
      name: c.name,
      discountType: c.discount_type,
      discountValue: c.discount_value,
      originalRentalPaise,
      discountPaise,
      addonBenefit: c.addon_benefit,
      discountIncludesTax: c.discount_includes_tax,
    },
  };

  if (p.logEvent !== false) {
    await logCouponEvent(db, { couponId: c.id, code: c.code, userId: p.userId, vehicleId: p.vehicle.id, cityCode: p.cityCode, eventType: 'APPLIED', discountPaise });
  }
  return { coupon: c, breakdown: updatedBreakdown, discountPaise };
}

// ------------------------------------------------------------------ Automatic Coupon Discovery (checkout)

const DISCOVER_INELIGIBLE_CODES = new Set([
  'COUPON_VEHICLE_INELIGIBLE',
  'COUPON_CATEGORY_INELIGIBLE',
  'COUPON_CITY_INELIGIBLE',
  'COUPON_MIN_AMOUNT',
  'COUPON_DURATION_INELIGIBLE',
  'COUPON_NEW_CUSTOMERS_ONLY',
  'COUPON_EXISTING_CUSTOMERS_ONLY',
  'COUPON_USER_LIMIT_REACHED',
]);

export interface DiscoverCouponsParams {
  userId: string | null;
  vehicle: { id: string; category: string };
  cityCode: string;
  breakdown: PriceBreakdown;
  now?: Date;
}

/**
 * Evaluates every active, non-expired, non-exhausted coupon against the real server quote breakdown
 * using `validateAndApplyCoupon` (`logEvent: false`). Returns eligible offers ranked by highest
 * actual savings plus potentially relevant ineligible offers with exact backend reasons.
 * Expired, paused, inactive, archived, scheduled and exhausted coupons are hidden.
 */
export async function discoverCouponsForTrip(db: Db, p: DiscoverCouponsParams): Promise<DiscoverCouponsResponse> {
  const now = p.now ?? new Date();
  await releaseExpiredReservations(db);
  const rows = await query<CouponRow>(
    db,
    `SELECT * FROM coupons
      WHERE status = 'ACTIVE'
        AND (starts_at IS NULL OR starts_at <= $1)
        AND (expires_at IS NULL OR expires_at > $1)
      ORDER BY created_at DESC`,
    [now],
  );
  const originalRentalPaise = p.breakdown.coupon?.originalRentalPaise ?? p.breakdown.rentalPaise;
  const eligible: DiscoveredCoupon[] = [];
  const ineligible: DiscoveredCoupon[] = [];

  for (const c of rows) {
    const scopeLabel =
      c.scope === 'VEHICLES'
        ? 'Selected cars'
        : c.scope === 'CATEGORIES'
          ? (c.applicable_categories ?? []).join(', ') || 'Selected categories'
          : 'All eligible cars';
    const baseItem = {
      id: c.id,
      code: c.code,
      name: c.name,
      description: c.description,
      discountType: c.discount_type,
      discountValue: c.discount_value,
      addonBenefit: c.addon_benefit,
      maxDiscountPaise: c.max_discount_paise,
      minBookingPaise: c.min_booking_paise,
      scope: c.scope,
      scopeLabel,
      applicableCities: c.applicable_cities ?? [],
      expiresAt: c.expires_at?.toISOString() ?? null,
    };
    try {
      const applied = await validateAndApplyCoupon(db, {
        code: c.code,
        userId: p.userId,
        vehicle: p.vehicle,
        cityCode: p.cityCode,
        breakdown: p.breakdown,
        now,
        logEvent: false,
      });
      eligible.push({
        ...baseItem,
        eligible: true,
        recommended: false,
        estimatedSavingsPaise: applied.discountPaise,
        finalPayablePaise: applied.breakdown.payablePaise,
        savingsVsNextBestPaise: 0,
        reasonCode: null,
        ineligibleReason: null,
      });
    } catch (err) {
      if (err instanceof AppError && DISCOVER_INELIGIBLE_CODES.has(err.code)) {
        const extra =
          err.code === 'COUPON_MIN_AMOUNT' && c.min_booking_paise > originalRentalPaise
            ? ` Add ${formatRupees(c.min_booking_paise - originalRentalPaise)} more in rental to unlock.`
            : '';
        ineligible.push({
          ...baseItem,
          eligible: false,
          recommended: false,
          estimatedSavingsPaise: 0,
          finalPayablePaise: null,
          savingsVsNextBestPaise: 0,
          reasonCode: err.code,
          ineligibleReason: `${err.message}${extra}`,
        });
      }
      // Hide EXPIRED / INACTIVE / PAUSED / NOT_STARTED / USAGE_LIMIT_REACHED completely.
    }
  }

  eligible.sort((a, b) => {
    if (b.estimatedSavingsPaise !== a.estimatedSavingsPaise) return b.estimatedSavingsPaise - a.estimatedSavingsPaise;
    const expA = a.expiresAt ? Date.parse(a.expiresAt) : Number.MAX_SAFE_INTEGER;
    const expB = b.expiresAt ? Date.parse(b.expiresAt) : Number.MAX_SAFE_INTEGER;
    if (expA !== expB) return expA - expB;
    return a.code.localeCompare(b.code);
  });

  if (eligible.length > 0) {
    eligible[0]!.recommended = true;
    const runnerUp = eligible[1]?.estimatedSavingsPaise ?? 0;
    eligible[0]!.savingsVsNextBestPaise = Math.max(0, eligible[0]!.estimatedSavingsPaise - runnerUp);
  }

  return {
    originalRentalPaise,
    securityDepositPaise: p.breakdown.securityDepositPaise,
    eligible,
    ineligible,
    bestCouponCode: eligible[0]?.code ?? null,
    stackingAllowed: false,
  };
}

// ------------------------------------------------------------------ Concurrency-safe booking lifecycle hooks

export async function reserveCouponForBooking(
  db: Db,
  params: {
    code: string;
    bookingId: string;
    userId: string;
    vehicle: { id: string; category: string };
    cityCode: string;
    breakdown: PriceBreakdown;
    reservedUntil: Date | null;
  },
): Promise<{ couponId: string; couponCode: string; discountPaise: number; originalRentalPaise: number; breakdown: PriceBreakdown }> {
  const code = params.code.trim().toUpperCase();
  // Lock coupon deterministically BEFORE counting reservations so parallel checkouts serialize safely.
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`coupon:${code}`]);
  const locked = await one<CouponRow>(db, `SELECT * FROM coupons WHERE upper(code) = $1 AND status <> 'ARCHIVED' FOR UPDATE`, [code]);
  if (!locked) throw badRequest('COUPON_NOT_FOUND', `Coupon "${code}" was not found.`);

  const applied = await validateAndApplyCoupon(db, {
    code,
    userId: params.userId,
    vehicle: params.vehicle,
    cityCode: params.cityCode,
    breakdown: params.breakdown,
    logEvent: false,
    excludeBookingId: params.bookingId,
  });

  const originalRentalPaise = applied.breakdown.coupon!.originalRentalPaise;
  await db.query(
    `INSERT INTO coupon_redemptions
       (coupon_id, coupon_code, booking_id, user_id, vehicle_id, city_code, status, original_paise, discount_paise, final_payable_paise, reserved_until)
     VALUES ($1,$2,$3,$4,$5,$6,'RESERVED',$7,$8,$9,$10)
     ON CONFLICT (booking_id) DO UPDATE
       SET status = 'RESERVED', reserved_until = EXCLUDED.reserved_until, updated_at = now()`,
    [
      locked.id,
      locked.code,
      params.bookingId,
      params.userId,
      params.vehicle.id,
      params.cityCode,
      originalRentalPaise,
      applied.discountPaise,
      applied.breakdown.payablePaise,
      params.reservedUntil,
    ],
  );
  return { couponId: locked.id, couponCode: locked.code, discountPaise: applied.discountPaise, originalRentalPaise, breakdown: applied.breakdown };
}

export async function extendCouponReservation(db: Db, bookingId: string, until: Date | null): Promise<void> {
  await db.query(`UPDATE coupon_redemptions SET reserved_until = $2, updated_at = now() WHERE booking_id = $1 AND status = 'RESERVED'`, [bookingId, until]);
}

export async function redeemCouponForBooking(db: Db, bookingId: string): Promise<void> {
  // Idempotent: retrying payment confirmation never double-redeems.
  await db.query(
    `UPDATE coupon_redemptions
        SET status = 'REDEEMED', redeemed_at = COALESCE(redeemed_at, now()), reserved_until = NULL, updated_at = now()
      WHERE booking_id = $1 AND status IN ('RESERVED', 'REDEEMED')`,
    [bookingId],
  );
}

export async function releaseCouponForBooking(db: Db, bookingId: string, reason: string): Promise<void> {
  await db.query(
    `UPDATE coupon_redemptions
        SET status = 'RELEASED', released_at = now(), release_reason = $2, reserved_until = NULL, updated_at = now()
      WHERE booking_id = $1 AND status = 'RESERVED'`,
    [bookingId, reason.slice(0, 120)],
  );
}

// ------------------------------------------------------------------ Usage history & Analytics

export async function listCouponRedemptions(db: Db, couponId?: string, limit = 100): Promise<CouponRedemptionRow[]> {
  await releaseExpiredReservations(db, couponId);
  const rows = await query<{
    id: string; coupon_id: string; coupon_code: string; booking_id: string; reference: string | null;
    vehicle_id: string; vehicle_name: string | null; city_code: string; customer_name: string | null;
    status: 'RESERVED' | 'REDEEMED' | 'RELEASED'; original_paise: number; discount_paise: number; final_payable_paise: number;
    reserved_until: Date | null; redeemed_at: Date | null; released_at: Date | null; release_reason: string | null; created_at: Date;
  }>(
    db,
    `SELECT r.*, b.reference, b.customer_name, v.name AS vehicle_name
       FROM coupon_redemptions r
       LEFT JOIN bookings b ON b.id = r.booking_id
       LEFT JOIN vehicles v ON v.id = r.vehicle_id
      WHERE ($1::uuid IS NULL OR r.coupon_id = $1)
      ORDER BY r.created_at DESC LIMIT $2`,
    [couponId ?? null, limit],
  );
  return rows.map((r) => ({
    id: r.id,
    couponId: r.coupon_id,
    couponCode: r.coupon_code,
    bookingId: r.booking_id,
    bookingReference: r.reference,
    vehicleId: r.vehicle_id,
    vehicleName: r.vehicle_name,
    cityCode: r.city_code,
    customerName: r.customer_name,
    status: r.status,
    originalPaise: r.original_paise,
    discountPaise: r.discount_paise,
    finalPayablePaise: r.final_payable_paise,
    reservedUntil: r.reserved_until?.toISOString() ?? null,
    redeemedAt: r.redeemed_at?.toISOString() ?? null,
    releasedAt: r.released_at?.toISOString() ?? null,
    releaseReason: r.release_reason,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function getCouponAnalytics(db: Db): Promise<CouponAnalyticsReport> {
  await releaseExpiredReservations(db);
  const [coupons, totals] = await Promise.all([
    query<CouponRow>(db, `SELECT * FROM coupons WHERE status <> 'ARCHIVED' ORDER BY created_at DESC`),
    query<{
      coupon_id: string;
      redeemed: number;
      reserved: number;
      released: number;
      discount_paise: string;
      revenue_paise: string;
    }>(
      db,
      `SELECT coupon_id,
              count(*) FILTER (WHERE status = 'REDEEMED')::int AS redeemed,
              count(*) FILTER (WHERE status = 'RESERVED' AND (reserved_until IS NULL OR reserved_until > now()))::int AS reserved,
              count(*) FILTER (WHERE status = 'RELEASED')::int AS released,
              COALESCE(sum(discount_paise) FILTER (WHERE status = 'REDEEMED'), 0)::text AS discount_paise,
              COALESCE(sum(final_payable_paise) FILTER (WHERE status = 'REDEEMED'), 0)::text AS revenue_paise
         FROM coupon_redemptions GROUP BY coupon_id`,
    ),
  ]);
  const eventRows = await query<{ coupon_id: string | null; applied: number; failed: number }>(
    db,
    `SELECT coupon_id,
            count(*) FILTER (WHERE event_type = 'APPLIED')::int AS applied,
            count(*) FILTER (WHERE event_type = 'FAILED')::int AS failed
       FROM coupon_events GROUP BY coupon_id`,
  );
  const sm = new Map(totals.map((x) => [x.coupon_id, x]));
  const em = new Map<string, { applied: number; failed: number }>();
  let appliedCheckoutCount = 0;
  let failedAttemptCount = 0;
  for (const e of eventRows) {
    appliedCheckoutCount += e.applied;
    failedAttemptCount += e.failed;
    if (e.coupon_id) {
      const prev = em.get(e.coupon_id) ?? { applied: 0, failed: 0 };
      prev.applied += e.applied;
      prev.failed += e.failed;
      em.set(e.coupon_id, prev);
    }
  }

  let totalRedemptions = 0;
  let totalDiscountGivenPaise = 0;
  let totalCouponRevenuePaise = 0;
  let abandonedOrReleasedCount = 0;
  let activeCoupons = 0;
  let scheduledCoupons = 0;
  let expiredCoupons = 0;
  let exhaustedCoupons = 0;
  let mostUsedCoupon: CouponAnalyticsReport['mostUsedCoupon'] = null;

  const byCoupon = coupons.map((r) => {
    const s = sm.get(r.id);
    const e = em.get(r.id);
    const redeemed = s?.redeemed ?? 0;
    const reserved = s?.reserved ?? 0;
    const released = s?.released ?? 0;
    const disc = Number(s?.discount_paise ?? 0);
    const rev = Number(s?.revenue_paise ?? 0);
    const effectiveStatus = effectiveStatusOf(r, redeemed + reserved);
    if (effectiveStatus === 'ACTIVE') activeCoupons += 1;
    else if (effectiveStatus === 'SCHEDULED') scheduledCoupons += 1;
    else if (effectiveStatus === 'EXPIRED') expiredCoupons += 1;
    else if (effectiveStatus === 'EXHAUSTED') exhaustedCoupons += 1;

    totalRedemptions += redeemed;
    totalDiscountGivenPaise += disc;
    totalCouponRevenuePaise += rev;
    abandonedOrReleasedCount += released;
    if (!mostUsedCoupon || redeemed > mostUsedCoupon.redemptions) {
      if (redeemed > 0) mostUsedCoupon = { code: r.code, name: r.name, redemptions: redeemed };
    }
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      effectiveStatus,
      redemptions: redeemed,
      reserved,
      released,
      failedAttempts: e?.failed ?? 0,
      discountGivenPaise: disc,
      revenuePaise: rev,
    };
  });

  return {
    totalCoupons: coupons.length,
    activeCoupons,
    scheduledCoupons,
    expiredCoupons,
    exhaustedCoupons,
    totalRedemptions,
    totalDiscountGivenPaise,
    totalCouponRevenuePaise,
    avgBookingValuePaise: totalRedemptions > 0 ? Math.round(totalCouponRevenuePaise / totalRedemptions) : null,
    mostUsedCoupon,
    appliedCheckoutCount,
    abandonedOrReleasedCount,
    failedAttemptCount,
    byCoupon,
  };
}
