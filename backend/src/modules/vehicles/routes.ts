import { Router } from 'express';
import { z } from 'zod';
import { one, pool, query } from '../../db/pool.ts';
import { config } from '../../config.ts';
import { notFound } from '../../lib/errors.ts';
import { parse } from '../../lib/http.ts';
import { addDays, istDate } from '../../lib/format.ts';
import { getSettings } from '../../lib/settings.ts';
import { DEV_TEST_ACCOUNTS } from '../../lib/dev-accounts.ts';
import { availabilityCalendar, getVehicle, LIVE_ALLOCATION, toSummary, VEHICLE_COLUMNS, type VehicleRow } from './repo.ts';
import { blockedRange, tripSchema, validateTrip } from '../bookings/trip.ts';
import { priceTrip } from '../pricing/service.ts';
import { discoverCouponsForTrip, validateAndApplyCoupon } from '../coupons/service.ts';
import type { City, HomeFeed, Offer, Paginated, PublicConfig, Quote, VehicleSummary } from '../../../../shared/api-types.ts';

export const catalogRouter = Router();

const pct = (bp: number) => Math.round(Math.abs(10000 - bp) / 100);

// GET /v1/config
catalogRouter.get('/config', async (_req, res) => {
  const s = await getSettings();
  const cities = await query<City>(pool, `SELECT code, name, state FROM cities WHERE is_active ORDER BY sort_order, name`);
  const lateRefund = s.lateCancellationRefundPct;
  const body: PublicConfig = {
    cities,
    gstRateBasisPoints: s.gstRateBp,
    documents: {
      required: s.requireAadhaar ? ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK'] : ['DL_FRONT', 'DL_BACK'],
      maxBytes: 5 * 1024 * 1024,
      acceptedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    },
    reviewWindowMinutes: s.reviewWindowMinutes,
    paymentWindowMinutes: s.paymentWindowMinutes,
    minLeadMinutes: s.minLeadMinutes,
    maxRentalDays: s.maxRentalDays,
    maxAdvanceDays: s.maxAdvanceDays,
    cancellationPolicy:
      `Cancel before payment at no cost. After payment, cancel at least ${s.freeCancellationHours} hours before pickup for a full refund. ` +
      `Later cancellations refund ${lateRefund}% of the rental and its GST. The security deposit is always refunded in full when you cancel. ` +
      `Cancellation is not possible after pickup.`,
    depositPolicy: 'The refundable security deposit is collected with your payment and returned to the original payment method after the car is returned, minus any documented damage, fuel or traffic fine charges.',
    paymentsEnabled: config.paymentsEnabled,
    demoPayments: config.demoPayments,
    razorpayKeyId: config.RAZORPAY_KEY_ID ?? null,
    assistantEnabled: config.assistantEnabled,
    signIn: {
      phoneOtp: true,
      emailOtp: true,
      password: true,
      google: config.googleSignInEnabled
        ? { webClientId: config.GOOGLE_WEB_CLIENT_ID ?? null, androidClientId: config.GOOGLE_ANDROID_CLIENT_ID ?? null, iosClientId: config.GOOGLE_IOS_CLIENT_ID ?? null }
        : null,
    },
    devSignIn: config.devSignIn ? { customerPhone: DEV_TEST_ACCOUNTS[0].phone } : null,
    support: { phone: config.SUPPORT_PHONE ?? null, email: config.SUPPORT_EMAIL ?? null, whatsapp: config.SUPPORT_WHATSAPP ?? null },
  };
  res.set('Cache-Control', 'public, max-age=60').json(body);
});

const listQuery = z.object({
  q: z.string().trim().max(60).optional(),
  category: z.enum(['Hatchback', 'Sedan', 'SUV', 'Luxury']).optional(),
  fuel: z.enum(['Petrol', 'Diesel', 'Electric', 'CNG']).optional(),
  transmission: z.enum(['Manual', 'Automatic']).optional(),
  seatsMin: z.coerce.number().int().min(2).max(12).optional(),
  priceMin: z.coerce.number().int().min(0).optional(),
  priceMax: z.coerce.number().int().min(0).optional(),
  sort: z.enum(['recommended', 'price_asc', 'price_desc', 'popular']).default('recommended'),
  city: z.string().regex(/^[A-Z_]{2,32}$/).optional(),
  pickupAt: z.iso.datetime({ offset: true }).optional(),
  dropAt: z.iso.datetime({ offset: true }).optional(),
  onlyAvailable: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(20).optional(),
});

// GET /v1/vehicles
catalogRouter.get('/vehicles', async (req, res) => {
  const f = parse(listQuery, req.query);
  const settings = await getSettings();
  const params: unknown[] = [];
  const where: string[] = ['v.is_active'];
  const add = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (f.q) where.push(`(v.name ILIKE ${add(`%${f.q.replace(/[%_\\]/g, '\\$&')}%`)} OR v.brand ILIKE $${params.length})`);
  if (f.category) where.push(`v.category = ${add(f.category)}`);
  if (f.fuel) where.push(`v.fuel = ${add(f.fuel)}`);
  if (f.transmission) where.push(`v.transmission = ${add(f.transmission)}`);
  if (f.seatsMin) where.push(`v.seats >= ${add(f.seatsMin)}`);
  if (f.priceMin !== undefined) where.push(`v.base_price_paise >= ${add(f.priceMin)}`);
  if (f.priceMax !== undefined) where.push(`v.base_price_paise <= ${add(f.priceMax)}`);

  let availableExpr = 'NULL::boolean';
  if (f.pickupAt && f.dropAt) {
    const [from, to] = blockedRange({ pickupAt: new Date(f.pickupAt), dropAt: new Date(f.dropAt) }, settings);
    availableExpr = `EXISTS (SELECT 1 FROM vehicle_units u WHERE u.vehicle_id = v.id AND u.status = 'ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM allocations a WHERE a.unit_id = u.id AND ${LIVE_ALLOCATION} AND a.period && tstzrange(${add(from)}, ${add(to)}, '[)')))`;
    if (f.onlyAvailable === 'true') where.push(availableExpr);
  }

  const order = {
    recommended: 'v.is_featured DESC, v.sort_order, v.name',
    price_asc: 'v.base_price_paise, v.name',
    price_desc: 'v.base_price_paise DESC, v.name',
    popular: `(SELECT count(*) FROM bookings b WHERE b.vehicle_id = v.id AND b.status IN ('CONFIRMED','ON_RENT','COMPLETED') AND b.created_at > now() - interval '90 days') DESC, v.sort_order`,
  }[f.sort];

  const offset = f.cursor ? Math.max(0, Number.parseInt(Buffer.from(f.cursor, 'base64url').toString(), 10) || 0) : 0;
  const rows = await query<VehicleRow>(
    pool,
    `SELECT ${VEHICLE_COLUMNS}, ${availableExpr} AS available FROM vehicles v WHERE ${where.join(' AND ')}
      ORDER BY ${order} LIMIT ${add(f.limit + 1)} OFFSET ${add(offset)}`,
    params,
  );
  const items = rows.slice(0, f.limit).map(toSummary);
  const nextCursor = rows.length > f.limit ? Buffer.from(String(offset + f.limit)).toString('base64url') : null;

  // Demand data for future pricing models (no personal data beyond the user id).
  if (!f.cursor) {
    pool
      .query(`INSERT INTO search_events (user_id, city_code, pickup_at, drop_at, filters, result_count) VALUES ($1, $2, $3, $4, $5, $6)`, [
        req.auth?.userId ?? null,
        f.city ?? null,
        f.pickupAt ?? null,
        f.dropAt ?? null,
        JSON.stringify({ q: f.q, category: f.category, fuel: f.fuel, transmission: f.transmission, seatsMin: f.seatsMin, sort: f.sort }),
        items.length,
      ])
      .catch(() => undefined);
  }
  res.json({ items, nextCursor } satisfies Paginated<VehicleSummary>);
});

// GET /v1/vehicles/:id
catalogRouter.get('/vehicles/:id', async (req, res) => {
  const id = parse(z.string().regex(/^[a-z0-9-]{2,64}$/), req.params.id);
  const v = await getVehicle(pool, id);
  if (!v) throw notFound('Car');
  res.json(v);
});

// GET /v1/vehicles/:id/availability?from=YYYY-MM-DD&days=42
catalogRouter.get('/vehicles/:id/availability', async (req, res) => {
  const id = parse(z.string().regex(/^[a-z0-9-]{2,64}$/), req.params.id);
  const q = parse(z.object({ from: z.iso.date().optional(), days: z.coerce.number().int().min(1).max(92).default(42) }), req.query);
  const exists = await one(pool, 'SELECT 1 FROM vehicles WHERE id = $1 AND is_active', [id]);
  if (!exists) throw notFound('Car');
  const from = q.from ?? istDate(new Date());
  res.json(await availabilityCalendar(pool, id, from, addDays(from, q.days - 1)));
});

// GET /v1/home
catalogRouter.get('/home', async (req, res) => {
  const s = await getSettings();
  const featured = (await query<VehicleRow>(pool, `SELECT ${VEHICLE_COLUMNS} FROM vehicles v WHERE v.is_active AND v.is_featured ORDER BY v.sort_order LIMIT 8`)).map(toSummary);

  const popular = (
    await query<VehicleRow>(
      pool,
      `SELECT ${VEHICLE_COLUMNS} FROM vehicles v
         JOIN (SELECT vehicle_id, sum(w) AS score FROM (
                 SELECT vehicle_id, 5 AS w FROM bookings WHERE status IN ('CONFIRMED','ON_RENT','COMPLETED') AND created_at > now() - interval '90 days'
                 UNION ALL SELECT vehicle_id, 1 FROM price_quotes WHERE created_at > now() - interval '90 days') x
               GROUP BY vehicle_id) s ON s.vehicle_id = v.id
        WHERE v.is_active ORDER BY s.score DESC, v.sort_order LIMIT 8`,
    )
  ).map(toSummary);

  let recommended: VehicleSummary[] = [];
  let recommendedTitle = 'Explore the fleet';
  if (req.auth) {
    const pref = await one<{ category: string }>(
      pool,
      `SELECT v.category FROM (
         SELECT vehicle_id, created_at FROM bookings WHERE user_id = $1
         UNION ALL SELECT vehicle_id, created_at FROM price_quotes WHERE user_id = $1) h
       JOIN vehicles v ON v.id = h.vehicle_id ORDER BY h.created_at DESC LIMIT 1`,
      [req.auth.userId],
    );
    if (pref) {
      recommended = (await query<VehicleRow>(pool, `SELECT ${VEHICLE_COLUMNS} FROM vehicles v WHERE v.is_active AND v.category = $1 ORDER BY v.sort_order LIMIT 8`, [pref.category])).map(toSummary);
      recommendedTitle = 'Recommended for you';
    }
  }
  if (!recommended.length) {
    recommended = (await query<VehicleRow>(pool, `SELECT ${VEHICLE_COLUMNS} FROM vehicles v WHERE v.is_active AND NOT v.is_featured ORDER BY v.sort_order LIMIT 8`)).map(toSummary);
  }

  // Offers are generated from the live pricing rules, so what we advertise is what we charge.
  const offers: Offer[] = [];
  const p = s.pricing;
  if (p.weekendExtensionEnabled && (!p.weekendExtensionEndsOn || istDate(new Date()) <= p.weekendExtensionEndsOn)) {
    const until = p.weekendExtensionEndsOn ? ` Offer valid for pickups until ${new Date(`${p.weekendExtensionEndsOn}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}.` : '';
    offers.push({
      id: 'weekend-extension',
      title: `Weekend offer: ${p.weekendExtensionHours} hours free`,
      body: `Pick up on a Friday, Saturday or Sunday and book ${p.weekendExtensionMinDays} days or more: keep the car up to ${p.weekendExtensionHours} hours longer at no extra cost.${until}`,
    });
  }
  if (p.earlyBirdEnabled && p.earlyBirdMultiplierBp < 10000) {
    offers.push({ id: 'early-bird', title: `Plan ahead, save ${pct(p.earlyBirdMultiplierBp)}%`, body: `Book ${p.earlyBirdDays} or more days before pickup and the whole trip costs ${pct(p.earlyBirdMultiplierBp)}% less.` });
  }
  if (p.durationEnabled && p.duration3MultiplierBp < 10000) {
    offers.push({ id: 'long-trip', title: 'Longer trips cost less', body: `${pct(p.duration3MultiplierBp)}% off trips of 3 days or more, and ${pct(p.duration7MultiplierBp)}% off a week or more.` });
  }
  const announcements = await query<{ id: string; title: string; body: string }>(
    pool,
    `SELECT id, title, body FROM announcements WHERE is_active AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now()) ORDER BY starts_at DESC LIMIT 3`,
  );

  res.json({ featured, popular, recommended, recommendedTitle, offers, announcements } satisfies HomeFeed);
});

// POST /v1/quotes  (price + live availability + optional server-validated coupon for a trip)
catalogRouter.post('/quotes', async (req, res) => {
  const body = parse(tripSchema.extend({ couponCode: z.string().trim().max(32).nullish() }), req.body);
  const settings = await getSettings();
  const trip = await validateTrip(pool, body, settings);
  const v = await one<VehicleRow & { id: string }>(pool, `SELECT ${VEHICLE_COLUMNS} FROM vehicles v WHERE v.id = $1 AND v.is_active`, [body.vehicleId]);
  if (!v) throw notFound('Car');

  const [from, to] = blockedRange(trip, settings);
  const free = await one<{ ok: boolean }>(
    pool,
    `SELECT EXISTS (SELECT 1 FROM vehicle_units u WHERE u.vehicle_id = $1 AND u.status = 'ACTIVE'
       AND NOT EXISTS (SELECT 1 FROM allocations a WHERE a.unit_id = u.id AND ${LIVE_ALLOCATION} AND a.period && tstzrange($2, $3, '[)'))) AS ok`,
    [v.id, from, to],
  );
  let breakdown = await priceTrip(
    pool,
    { id: v.id, category: v.category, basePricePaise: v.base_price_paise, minPricePaise: v.min_price_paise, maxPricePaise: v.max_price_paise, securityDepositPaise: v.security_deposit_paise },
    body.pickupCity,
    trip.pickupAt,
    trip.dropAt,
  );
  let couponId: string | null = null;
  let couponCode: string | null = null;
  let discountPaise = 0;
  let originalRentalPaise: number | null = null;
  if (body.couponCode && body.couponCode.trim()) {
    const applied = await validateAndApplyCoupon(pool, {
      code: body.couponCode,
      userId: req.auth?.userId ?? null,
      vehicle: { id: v.id, category: v.category },
      cityCode: body.pickupCity,
      breakdown,
    });
    breakdown = applied.breakdown;
    couponId = applied.coupon.id;
    couponCode = applied.coupon.code;
    discountPaise = applied.discountPaise;
    originalRentalPaise = applied.breakdown.coupon!.originalRentalPaise;
  }
  const expiresAt = new Date(Date.now() + settings.quoteValidityMinutes * 60_000);
  const row = await one<{ id: string }>(
    pool,
    `INSERT INTO price_quotes (user_id, vehicle_id, pickup_city, pickup_at, drop_at, rental_days, rental_paise, gst_paise, deposit_paise, total_paise, gst_rate_bp, breakdown, was_available, expires_at, coupon_id, coupon_code, discount_paise, original_rental_paise)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
    [req.auth?.userId ?? null, v.id, body.pickupCity, trip.pickupAt, trip.dropAt, breakdown.rentalDays, breakdown.rentalPaise, breakdown.gstPaise, breakdown.securityDepositPaise, breakdown.payablePaise, breakdown.gstRateBasisPoints, JSON.stringify(breakdown), Boolean(free?.ok), expiresAt, couponId, couponCode, discountPaise, originalRentalPaise],
  );
  const quote: Quote = {
    id: row!.id,
    vehicleId: v.id,
    pickupCity: body.pickupCity,
    pickupAt: trip.pickupAt.toISOString(),
    dropAt: trip.dropAt.toISOString(),
    available: Boolean(free?.ok),
    breakdown,
    expiresAt: expiresAt.toISOString(),
  };
  res.status(201).json(quote);
});

// POST /v1/coupons/discover  (lists eligible coupons ranked by highest savings + ineligible reasons for the current trip)
catalogRouter.post('/coupons/discover', async (req, res) => {
  const body = parse(tripSchema, req.body);
  const settings = await getSettings();
  const trip = await validateTrip(pool, body, settings);
  const v = await one<VehicleRow & { id: string }>(pool, `SELECT ${VEHICLE_COLUMNS} FROM vehicles v WHERE v.id = $1 AND v.is_active`, [body.vehicleId]);
  if (!v) throw notFound('Car');
  const breakdown = await priceTrip(
    pool,
    { id: v.id, category: v.category, basePricePaise: v.base_price_paise, minPricePaise: v.min_price_paise, maxPricePaise: v.max_price_paise, securityDepositPaise: v.security_deposit_paise },
    body.pickupCity,
    trip.pickupAt,
    trip.dropAt,
  );
  res.json(
    await discoverCouponsForTrip(pool, {
      userId: req.auth?.userId ?? null,
      vehicle: { id: v.id, category: v.category },
      cityCode: body.pickupCity,
      breakdown,
    }),
  );
});
