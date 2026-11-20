import { Router } from 'express';
import { z } from 'zod';
import { one, pool, query, tx, pgCode, PG_EXCLUSION_VIOLATION } from '../../db/pool.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { clientIp, parse, requirePermission } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { clearSettingsCache, getSettings, settingsSchema } from '../../lib/settings.ts';
import { formatIst, formatRupees } from '../../lib/format.ts';
import { getDocument } from '../../integrations/storage.ts';
import { validateTrip, tripSchema } from '../bookings/trip.ts';
import { cancellationPreview, createBookingWithHold, lockBooking, netPaid, queueRefund, transition, type BookingRow } from '../bookings/service.ts';
import { toBookings } from '../bookings/view.ts';
import { customerSchema } from '../bookings/routes.ts';
import { currentDocuments, toDocument } from '../documents/service.ts';
import { priceTrip } from '../pricing/service.ts';
import { processRefunds, recordOfflinePayment } from '../payments/service.ts';
import { notify } from '../notifications/service.ts';
import { findUserByPhone, type UserRow } from '../users/repo.ts';
import type { Paginated, StaffBooking } from '../../../../shared/api-types.ts';

export const staffRouter = Router();
const idParam = z.uuid('Booking not found.');

async function toStaffBookings(rows: BookingRow[]): Promise<StaffBooking[]> {
  const settings = await getSettings();
  const base = await toBookings(pool, rows, settings);
  const units = await query<{ id: string; registration_number: string | null }>(pool, 'SELECT id, registration_number FROM vehicle_units WHERE id = ANY($1)', [rows.map((r) => r.unit_id)]);
  return Promise.all(
    base.map(async (b, i) => {
      const row = rows[i]!;
      const docs = (await currentDocuments(pool, row.user_id)).map((d) => ({ ...toDocument(d), filePath: `/v1/staff/documents/${d.id}/file` }));
      return { ...b, userId: row.user_id, unitRegistration: units.find((u) => u.id === row.unit_id)?.registration_number ?? null, documents: docs };
    }),
  );
}

// GET /v1/staff/bookings?status=IN_REVIEW
staffRouter.get('/bookings', async (req, res) => {
  requirePermission(req, 'bookings:review');
  const q = parse(
    z.object({
      status: z.enum(['IN_REVIEW', 'APPROVED', 'CONFIRMED', 'ON_RENT', 'COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED']).optional(),
      q: z.string().trim().max(40).optional(),
      limit: z.coerce.number().int().min(1).max(50).default(20),
      cursor: z.string().max(20).optional(),
    }),
    req.query,
  );
  const params: unknown[] = [];
  const where: string[] = ['TRUE'];
  if (q.status) {
    params.push(q.status);
    where.push(`status = $${params.length}`);
  }
  if (q.q) {
    params.push(`%${q.q.replace(/[%_\\]/g, '\\$&')}%`);
    where.push(`(reference ILIKE $${params.length} OR customer_name ILIKE $${params.length} OR customer_phone ILIKE $${params.length})`);
  }
  const offset = q.cursor ? Number.parseInt(Buffer.from(q.cursor, 'base64url').toString(), 10) || 0 : 0;
  params.push(q.limit + 1, offset);
  const order = q.status === 'IN_REVIEW' ? 'review_expires_at ASC' : 'created_at DESC';
  const rows = await query<BookingRow>(pool, `SELECT * FROM bookings WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  const items = await toStaffBookings(rows.slice(0, q.limit));
  res.json({ items, nextCursor: rows.length > q.limit ? Buffer.from(String(offset + q.limit)).toString('base64url') : null } satisfies Paginated<StaffBooking>);
});

// GET /v1/staff/bookings/:id
staffRouter.get('/bookings/:id', async (req, res) => {
  requirePermission(req, 'bookings:review');
  const b = await one<BookingRow>(pool, 'SELECT * FROM bookings WHERE id = $1', [parse(idParam, req.params.id)]);
  if (!b) throw notFound('Booking');
  res.json((await toStaffBookings([b]))[0]);
});

// GET /v1/staff/documents/:id/file  (decrypted on the fly; every view is audited)
staffRouter.get('/documents/:id/file', async (req, res) => {
  const auth = requirePermission(req, 'documents:view');
  const doc = await one<{ id: string; storage_key: string; mime_type: string; user_id: string; type: string }>(pool, `SELECT id, storage_key, mime_type, user_id, type FROM documents WHERE id = $1 AND status <> 'DELETED'`, [parse(z.uuid(), req.params.id)]);
  if (!doc) throw notFound('Document');
  const bytes = await getDocument(doc.storage_key);
  await audit(pool, { actor: auth, action: 'document.viewed', entityType: 'document', entityId: doc.id, after: { customer: doc.user_id, type: doc.type }, ip: clientIp(req) });
  res.set({ 'Content-Type': doc.mime_type, 'Cache-Control': 'no-store, private', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff' }).send(bytes);
});

// POST /v1/staff/bookings/:id/approve
staffRouter.post('/bookings/:id/approve', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const id = parse(idParam, req.params.id);
  const body = parse(z.object({ note: z.string().trim().max(300).optional() }), req.body ?? {});
  const settings = await getSettings();
  const updated = await tx(async (db) => {
    const b = await lockBooking(db, id);
    if (!b) throw notFound('Booking');
    if (b.status !== 'IN_REVIEW') throw conflict('INVALID_STATUS', 'Only bookings waiting for review can be approved.');
    if (!b.review_expires_at || b.review_expires_at.getTime() <= Date.now()) throw conflict('REVIEW_EXPIRED', 'The review window for this request has passed and the car was released.');
    // Approving the booking also verifies the customer's current documents.
    await db.query(`UPDATE documents SET status = 'VERIFIED', reviewed_by = $2, reviewed_at = now() WHERE user_id = $1 AND status = 'PENDING'`, [b.user_id, auth.userId]);
    const now = Date.now();
    const paymentExpiresAt = new Date(Math.max(now + 15 * 60_000, Math.min(now + settings.paymentWindowMinutes * 60_000, b.pickup_at.getTime())));
    return transition(db, b, 'APPROVED', auth, body.note ?? 'Documents verified.', { reviewed_by: auth.userId, reviewed_at: new Date(), payment_expires_at: paymentExpiresAt }, clientIp(req));
  });
  await notify(updated.user_id, {
    type: 'BOOKING_APPROVED',
    title: 'Approved: complete your payment',
    body: `${updated.reference} is approved. Pay ${formatRupees(updated.total_paise)} by ${formatIst(updated.payment_expires_at!)} to confirm.`,
    link: `/booking/${updated.id}`,
  });
  res.json((await toStaffBookings([updated]))[0]);
});

// POST /v1/staff/bookings/:id/reject
staffRouter.post('/bookings/:id/reject', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const id = parse(idParam, req.params.id);
  const body = parse(
    z.object({
      reason: z.string().trim().min(5, 'Tell the customer why.').max(300),
      rejectDocuments: z.array(z.enum(['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK'])).max(4).default([]),
    }),
    req.body,
  );
  const updated = await tx(async (db) => {
    const b = await lockBooking(db, id);
    if (!b) throw notFound('Booking');
    if (b.status !== 'IN_REVIEW' && b.status !== 'APPROVED') throw conflict('INVALID_STATUS', 'Only unpaid bookings can be rejected.');
    if (body.rejectDocuments.length) {
      await db.query(`UPDATE documents SET status = 'REJECTED', rejection_reason = $3, reviewed_by = $4, reviewed_at = now() WHERE user_id = $1 AND type = ANY($2) AND status IN ('PENDING','VERIFIED')`, [b.user_id, body.rejectDocuments, body.reason, auth.userId]);
    }
    return transition(db, b, 'REJECTED', auth, body.reason, { rejection_reason: body.reason, reviewed_by: auth.userId, reviewed_at: new Date() }, clientIp(req));
  });
  await notify(updated.user_id, { type: 'BOOKING_REJECTED', title: 'Booking not approved', body: `${updated.reference}: ${body.reason}`, link: `/booking/${updated.id}` });
  res.json((await toStaffBookings([updated]))[0]);
});

// POST /v1/staff/bookings/:id/start  (car handed over)
staffRouter.post('/bookings/:id/start', async (req, res) => {
  const auth = requirePermission(req, 'bookings:manage');
  const id = parse(idParam, req.params.id);
  const updated = await tx(async (db) => {
    const b = await lockBooking(db, id);
    if (!b) throw notFound('Booking');
    if (b.pickup_at.getTime() - Date.now() > 3 * 3_600_000) throw conflict('TOO_EARLY', 'The car can be handed over from 3 hours before pickup time.');
    return transition(db, b, 'ON_RENT', auth, 'Car handed over.', {}, clientIp(req));
  });
  res.json((await toStaffBookings([updated]))[0]);
});

// POST /v1/staff/bookings/:id/complete  (car returned; settles the deposit)
staffRouter.post('/bookings/:id/complete', async (req, res) => {
  const auth = requirePermission(req, 'bookings:manage');
  const id = parse(idParam, req.params.id);
  const body = parse(z.object({ deductionPaise: z.number().int().min(0).default(0), deductionReason: z.string().trim().max(300).optional() }), req.body ?? {});
  if (body.deductionPaise > 0 && !body.deductionReason) throw badRequest('REASON_REQUIRED', 'Explain the deposit deduction.', { deductionReason: 'Explain the deduction.' });
  let refundIds: string[] = [];
  const updated = await tx(async (db) => {
    const b = await lockBooking(db, id);
    if (!b) throw notFound('Booking');
    if (body.deductionPaise > b.deposit_paise) throw badRequest('DEDUCTION_TOO_HIGH', `The deduction cannot exceed the deposit of ${formatRupees(b.deposit_paise)}.`);
    const refund = b.deposit_paise - body.deductionPaise;
    const depositStatus = refund === 0 ? 'FORFEITED' : body.deductionPaise > 0 ? 'PARTIALLY_REFUNDED' : 'REFUNDED';
    const next = await transition(db, b, 'COMPLETED', auth, body.deductionPaise ? `Returned. Deposit deduction ${formatRupees(body.deductionPaise)}: ${body.deductionReason}` : 'Returned. Full deposit refunded.', { deposit_status: depositStatus }, clientIp(req));
    refundIds = await queueRefund(db, b.id, refund, 'Security deposit refund', auth);
    return next;
  });
  await processRefunds(refundIds);
  await notify(updated.user_id, { type: 'BOOKING_COMPLETED', title: 'Trip complete', body: `Thanks for driving with Paradise. Your deposit refund for ${updated.reference} has been started.`, link: `/booking/${updated.id}` });
  res.json((await toStaffBookings([updated]))[0]);
});

// POST /v1/staff/bookings/:id/cancel  (staff-initiated, e.g. car breakdown: full refund by default)
staffRouter.post('/bookings/:id/cancel', async (req, res) => {
  const auth = requirePermission(req, 'bookings:manage');
  const id = parse(idParam, req.params.id);
  const body = parse(z.object({ reason: z.string().trim().min(5).max(300), refund: z.enum(['FULL', 'POLICY']).default('FULL') }), req.body);
  const settings = await getSettings();
  let refundIds: string[] = [];
  const updated = await tx(async (db) => {
    const b = await lockBooking(db, id);
    if (!b) throw notFound('Booking');
    const paid = await netPaid(db, b.id);
    const amount = body.refund === 'FULL' ? paid : (cancellationPreview(b, paid, settings)?.refundPaise ?? 0);
    const next = await transition(db, b, 'CANCELLED', auth, body.reason, { cancelled_at: new Date(), cancelled_by: auth.userId, cancellation_reason: body.reason }, clientIp(req));
    refundIds = await queueRefund(db, b.id, amount, `Cancelled by Paradise: ${body.reason}`, auth);
    return next;
  });
  await processRefunds(refundIds);
  await notify(updated.user_id, { type: 'BOOKING_CANCELLED', title: 'Booking cancelled by Paradise', body: `${updated.reference}: ${body.reason}${refundIds.length ? ' A refund has been started.' : ''}`, link: `/booking/${updated.id}` });
  res.json((await toStaffBookings([updated]))[0]);
});

// POST /v1/staff/bookings  (walk-in, phone or WhatsApp booking: same availability rules as online)
staffRouter.post('/bookings', async (req, res) => {
  const auth = requirePermission(req, 'bookings:manage');
  const body = parse(
    tripSchema.extend({
      channel: z.enum(['WALK_IN', 'PHONE', 'WHATSAPP']),
      customer: customerSchema,
      offlinePayment: z.object({ method: z.enum(['CASH', 'UPI', 'CARD']), reference: z.string().trim().min(2).max(80) }).optional(),
      note: z.string().trim().max(300).optional(),
    }),
    req.body,
  );
  const settings = await getSettings();
  const trip = await validateTrip(pool, body, settings, { staff: true });
  const v = await one<{ id: string; category: string; base_price_paise: number; min_price_paise: number | null; max_price_paise: number | null; security_deposit_paise: number }>(pool, 'SELECT * FROM vehicles WHERE id = $1 AND is_active', [body.vehicleId]);
  if (!v) throw notFound('Car');
  const breakdown = await priceTrip(pool, { id: v.id, category: v.category, basePricePaise: v.base_price_paise, minPricePaise: v.min_price_paise, maxPricePaise: v.max_price_paise, securityDepositPaise: v.security_deposit_paise }, body.pickupCity, trip.pickupAt, trip.dropAt);

  const booking = await tx(async (db) => {
    let customer = await findUserByPhone(db, body.customer.phone);
    if (!customer) {
      customer = (await one<UserRow>(db, `INSERT INTO users (name, phone, email, address, emergency_contact) VALUES ($1, $2, $3, $4, $5) RETURNING *`, [body.customer.name, body.customer.phone, null, body.customer.address, body.customer.emergencyContact]))!;
      await audit(db, { actor: auth, action: 'user.created', entityType: 'user', entityId: customer.id, after: { via: `staff:${body.channel}` } });
    }
    const paidNow = Boolean(body.offlinePayment);
    const now = Date.now();
    const { booking } = await createBookingWithHold(db, {
      userId: customer.id,
      vehicleId: v.id,
      pickupCity: body.pickupCity,
      trip,
      settings,
      status: paidNow ? 'CONFIRMED' : 'APPROVED',
      channel: body.channel,
      breakdown,
      quoteId: null,
      customer: body.customer,
      reviewExpiresAt: null,
      paymentExpiresAt: paidNow ? null : new Date(Math.max(now + 15 * 60_000, Math.min(now + settings.paymentWindowMinutes * 60_000, trip.pickupAt.getTime()))),
      actor: auth,
      clientRequestId: null,
      note: [`Created by staff via ${body.channel.toLowerCase().replace('_', '-')}. Documents checked in person.`, body.note].filter(Boolean).join(' '),
      ip: clientIp(req),
    });
    if (body.offlinePayment) await recordOfflinePayment(db, booking, body.offlinePayment.method, body.offlinePayment.reference, auth);
    return booking;
  });
  res.status(201).json((await toStaffBookings([booking]))[0]);
});

// POST /v1/staff/refunds/:id/mark-processed  (counter refunds for offline payments)
staffRouter.post('/refunds/:id/mark-processed', async (req, res) => {
  const auth = requirePermission(req, 'payments:refund');
  const id = parse(z.uuid(), req.params.id);
  const r = await one<{ booking_id: string }>(
    pool,
    `UPDATE refunds SET status = 'PROCESSED', updated_at = now() WHERE id = $1 AND status = 'PENDING' AND payment_id IN (SELECT id FROM payments WHERE provider = 'OFFLINE') RETURNING booking_id`,
    [id],
  );
  if (!r) throw notFound('Pending counter refund');
  await audit(pool, { actor: auth, action: 'refund.marked_processed', entityType: 'booking', entityId: r.booking_id, after: { refundId: id }, ip: clientIp(req) });
  res.status(204).end();
});

// ---------------------------------------------------------------- inventory & fleet

// GET /v1/staff/inventory?from=&to=
staffRouter.get('/inventory', async (req, res) => {
  requirePermission(req, 'bookings:review');
  const q = parse(z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) }), req.query);
  const rows = await query(
    pool,
    `SELECT u.id AS unit_id, u.registration_number, v.id AS vehicle_id, v.name, a.id AS allocation_id, a.kind, a.status, lower(a.period) AS starts_at, upper(a.period) AS ends_at,
            a.hold_expires_at, b.reference, b.status AS booking_status
       FROM vehicle_units u JOIN vehicles v ON v.id = u.vehicle_id
       LEFT JOIN allocations a ON a.unit_id = u.id AND a.status <> 'RELEASED' AND a.period && tstzrange($1, $2, '[)')
       LEFT JOIN bookings b ON b.id = a.booking_id
      WHERE u.status = 'ACTIVE' ORDER BY v.sort_order, u.created_at, lower(a.period)`,
    [q.from, q.to],
  );
  res.json(rows);
});

// POST /v1/staff/units/:id/blocks  (maintenance)
staffRouter.post('/units/:id/blocks', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const unitId = parse(z.uuid(), req.params.id);
  const body = parse(z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }), note: z.string().trim().min(3).max(200) }), req.body);
  if (new Date(body.to) <= new Date(body.from)) throw badRequest('INVALID_RANGE', 'The end must be after the start.');
  try {
    const row = await tx(async (db) => {
      const a = await one<{ id: string }>(db, `INSERT INTO allocations (unit_id, kind, status, period, note, created_by) VALUES ($1, 'MAINTENANCE', 'CONFIRMED', tstzrange($2, $3, '[)'), $4, $5) RETURNING id`, [unitId, body.from, body.to, body.note, auth.userId]);
      await audit(db, { actor: auth, action: 'allocation.maintenance_created', entityType: 'unit', entityId: unitId, after: { allocationId: a!.id, ...body }, ip: clientIp(req) });
      return a!;
    });
    res.status(201).json(row);
  } catch (err) {
    if (pgCode(err) === PG_EXCLUSION_VIOLATION) throw conflict('NOT_AVAILABLE', 'This car has bookings in that period. Move or cancel them first.');
    throw err;
  }
});

// DELETE /v1/staff/blocks/:id
staffRouter.delete('/blocks/:id', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const id = parse(z.uuid(), req.params.id);
  const r = await one<{ unit_id: string }>(pool, `UPDATE allocations SET status = 'RELEASED', updated_at = now() WHERE id = $1 AND kind = 'MAINTENANCE' AND status <> 'RELEASED' RETURNING unit_id`, [id]);
  if (!r) throw notFound('Maintenance block');
  await audit(pool, { actor: auth, action: 'allocation.maintenance_released', entityType: 'unit', entityId: r.unit_id, after: { allocationId: id }, ip: clientIp(req) });
  res.status(204).end();
});

const vehicleBody = z.object({
  name: z.string().trim().min(2).max(80),
  brand: z.string().trim().min(2).max(40),
  category: z.enum(['Hatchback', 'Sedan', 'SUV', 'Luxury']),
  fuel: z.enum(['Petrol', 'Diesel', 'Electric', 'CNG']),
  transmission: z.enum(['Manual', 'Automatic']),
  seats: z.number().int().min(2).max(12),
  basePricePaise: z.number().int().min(10000),
  minPricePaise: z.number().int().min(10000).nullable().optional(),
  maxPricePaise: z.number().int().min(10000).nullable().optional(),
  securityDepositPaise: z.number().int().min(0),
  features: z.array(z.string().trim().min(2).max(40)).max(12).default([]),
  description: z.string().trim().max(1000).nullable().optional(),
  isActive: z.boolean().default(true),
  isFeatured: z.boolean().default(false),
  imageUrls: z.array(z.url().startsWith('https://')).max(10).optional(),
});

// POST /v1/staff/vehicles
staffRouter.post('/vehicles', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const body = parse(vehicleBody.extend({ id: z.string().regex(/^[a-z0-9-]{2,64}$/, 'Use lowercase letters, numbers and dashes.') }), req.body);
  await tx(async (db) => {
    if (await one(db, 'SELECT 1 FROM vehicles WHERE id = $1', [body.id])) throw conflict('VEHICLE_EXISTS', 'A car with this id already exists.');
    await db.query(
      `INSERT INTO vehicles (id, name, brand, category, fuel, transmission, seats, base_price_paise, min_price_paise, max_price_paise, security_deposit_paise, features, description, is_active, is_featured)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [body.id, body.name, body.brand, body.category, body.fuel, body.transmission, body.seats, body.basePricePaise, body.minPricePaise ?? null, body.maxPricePaise ?? null, body.securityDepositPaise, body.features, body.description ?? null, body.isActive, body.isFeatured],
    );
    for (const [i, url] of (body.imageUrls ?? []).entries()) await db.query('INSERT INTO vehicle_images (vehicle_id, url, sort_order) VALUES ($1, $2, $3)', [body.id, url, i]);
    await db.query('INSERT INTO vehicle_units (vehicle_id) VALUES ($1)', [body.id]);
    await audit(db, { actor: auth, action: 'vehicle.created', entityType: 'vehicle', entityId: body.id, after: body, ip: clientIp(req) });
  });
  res.status(201).json({ id: body.id });
});

// PATCH /v1/staff/vehicles/:id
staffRouter.patch('/vehicles/:id', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const id = parse(z.string().regex(/^[a-z0-9-]{2,64}$/), req.params.id);
  const body = parse(vehicleBody.partial(), req.body);
  const cols: Record<string, string> = { name: 'name', brand: 'brand', category: 'category', fuel: 'fuel', transmission: 'transmission', seats: 'seats', basePricePaise: 'base_price_paise', minPricePaise: 'min_price_paise', maxPricePaise: 'max_price_paise', securityDepositPaise: 'security_deposit_paise', features: 'features', description: 'description', isActive: 'is_active', isFeatured: 'is_featured' };
  await tx(async (db) => {
    const before = await one(db, 'SELECT * FROM vehicles WHERE id = $1 FOR UPDATE', [id]);
    if (!before) throw notFound('Car');
    const sets: string[] = [];
    const params: unknown[] = [id];
    for (const [k, col] of Object.entries(cols)) {
      const v = (body as Record<string, unknown>)[k];
      if (v === undefined) continue;
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    }
    if (sets.length) await db.query(`UPDATE vehicles SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
    if (body.imageUrls) {
      await db.query('DELETE FROM vehicle_images WHERE vehicle_id = $1', [id]);
      for (const [i, url] of body.imageUrls.entries()) await db.query('INSERT INTO vehicle_images (vehicle_id, url, sort_order) VALUES ($1, $2, $3)', [id, url, i]);
    }
    await audit(db, { actor: auth, action: 'vehicle.updated', entityType: 'vehicle', entityId: id, before, after: body, ip: clientIp(req) });
  });
  res.status(204).end();
});

// POST /v1/staff/vehicles/:id/units  (add another physical car of this model)
staffRouter.post('/vehicles/:id/units', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const id = parse(z.string().regex(/^[a-z0-9-]{2,64}$/), req.params.id);
  const body = parse(z.object({ registrationNumber: z.string().trim().toUpperCase().regex(/^[A-Z]{2}\s?\d{1,2}\s?[A-Z]{0,3}\s?\d{1,4}$/, 'Enter a registration number like CG 07 AB 1234.').optional() }), req.body ?? {});
  if (!(await one(pool, 'SELECT 1 FROM vehicles WHERE id = $1', [id]))) throw notFound('Car');
  const u = await one<{ id: string }>(pool, 'INSERT INTO vehicle_units (vehicle_id, registration_number) VALUES ($1, $2) RETURNING id', [id, body.registrationNumber ?? null]);
  await audit(pool, { actor: auth, action: 'unit.created', entityType: 'vehicle', entityId: id, after: { unitId: u!.id, registration: body.registrationNumber }, ip: clientIp(req) });
  res.status(201).json(u);
});

// ---------------------------------------------------------------- settings & pricing

staffRouter.get('/settings', async (req, res) => {
  requirePermission(req, 'pricing:manage');
  res.json(await getSettings());
});

staffRouter.put('/settings', async (req, res) => {
  const auth = requirePermission(req, 'pricing:manage');
  const current = await getSettings();
  const next = parse(settingsSchema, { ...current, ...(req.body ?? {}), pricing: { ...current.pricing, ...(req.body?.pricing ?? {}) } });
  await tx(async (db) => {
    for (const [key, value] of Object.entries(next)) {
      await db.query(`INSERT INTO settings (key, value, updated_by) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`, [key, JSON.stringify(value), auth.userId]);
    }
    await audit(db, { actor: auth, action: 'settings.updated', entityType: 'settings', entityId: 'global', before: current, after: next, ip: clientIp(req) });
  });
  clearSettingsCache();
  res.json(next);
});

staffRouter.post('/pricing-events', async (req, res) => {
  const auth = requirePermission(req, 'pricing:manage');
  const body = parse(
    z.object({ name: z.string().trim().min(2).max(60), startsOn: z.iso.date(), endsOn: z.iso.date(), multiplierBp: z.number().int().min(5000).max(20000), cityCode: z.string().regex(/^[A-Z_]{2,32}$/).nullable().default(null) }),
    req.body,
  );
  if (body.endsOn < body.startsOn) throw badRequest('INVALID_RANGE', 'The end date must be on or after the start date.');
  const r = await one<{ id: string }>(pool, 'INSERT INTO pricing_events (name, starts_on, ends_on, multiplier_bp, city_code) VALUES ($1, $2, $3, $4, $5) RETURNING id', [body.name, body.startsOn, body.endsOn, body.multiplierBp, body.cityCode]);
  await audit(pool, { actor: auth, action: 'pricing_event.created', entityType: 'pricing_event', entityId: r!.id, after: body, ip: clientIp(req) });
  res.status(201).json(r);
});

// GET /v1/staff/audit?entityType=booking&entityId=...
staffRouter.get('/audit', async (req, res) => {
  requirePermission(req, 'reports:view');
  const q = parse(z.object({ entityType: z.string().max(40), entityId: z.string().max(80) }), req.query);
  res.json(await query(pool, 'SELECT id, actor_id, actor_role, action, before, after, created_at FROM audit_log WHERE entity_type = $1 AND entity_id = $2 ORDER BY id', [q.entityType, q.entityId]));
});
