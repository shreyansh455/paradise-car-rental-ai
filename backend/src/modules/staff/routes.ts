import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config.ts';
import { one, pool, query, tx, pgCode, PG_EXCLUSION_VIOLATION, type Db } from '../../db/pool.ts';
import multer from 'multer';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.ts';
import { clientIp, hasPermission, parse, requireAuth, requirePermission } from '../../lib/http.ts';
import { consume } from '../../lib/rate-limit.ts';
import { sha256Hex } from '../../lib/security.ts';
import { audit } from '../../lib/audit.ts';
import { clearSettingsCache, getSettings, settingsSchema } from '../../lib/settings.ts';
import { formatIst, formatRupees, istDate } from '../../lib/format.ts';
import { emitRealtime } from '../../lib/realtime.ts';
import { getDocument, putDocument } from '../../integrations/storage.ts';
import { validateTrip, tripSchema } from '../bookings/trip.ts';
import { cancellationPreview, createBookingWithHold, lockBooking, netPaid, requestRefund, transition, type BookingRow } from '../bookings/service.ts';
import { approveRefund, listRefundRequests, rejectRefund } from '../refunds/service.ts';
import { toBookings } from '../bookings/view.ts';
import { customerSchema } from '../bookings/routes.ts';
import { currentDocumentsForUsers, MAX_DOCUMENT_BYTES, sniffImage, storeDocument, toDocument, type DocumentRow } from '../documents/service.ts';
import { priceTrip } from '../pricing/service.ts';
import { recordOfflinePayment } from '../payments/service.ts';
import { announceRefundRequest, notify } from '../notifications/service.ts';
import { findUserByPhone, type UserRow } from '../users/repo.ts';
import { EXPENSE_COLUMNS, listFleet, odometerHistory, revenueReport, serviceOverview, toExpense, unitDetail } from './fleet.ts';
import { analytics } from './analytics.ts';
import { logReading, refreshServiceDue } from './fleet-ops.ts';
import { answer, confirmReply } from './assistant.ts';
import { cancelProposal, getProposalById, listProposals } from './assistant-actions.ts';
import { listAuthorizedTools } from './intelligence/tool-registry.ts';
import {
  createChangeRequest,
  decideChangeRequest,
  getApplicationCapabilities,
  getLearningStats,
  isDevChangeCategory,
  listChangeRequests,
  recordLearningExample,
} from './intelligence/capabilities.ts';
import {
  decideImprovementSuggestion,
  deleteLearnedPreference,
  getLearningCenterDashboard,
  proposeCandidateVersion,
  recordCorrectionFeedback,
  resetPersonalizedLearning,
  rollbackLearningVersion,
  runEvaluationSuite,
  runPatternDiscovery,
  updateLearnedPreference,
  updateLearningEnabledCategories,
} from './intelligence/self-learning.ts';
import { listFeedbackForExport } from './intelligence/feedback.ts';
import { getSttVocabulary } from './intelligence/stt-vocabulary.ts';
import { staffCouponsRouter } from '../coupons/routes.ts';
import {
  deleteConversation,
  deleteMemory,
  getConversationDetail,
  getPreferences,
  listConversations,
  listMemories,
  updateMemory,
  updatePreferences,
} from './intelligence/memory.ts';
import { getPublicFieldRegistry } from './vehicle-registry.ts';
import { getVehicleExpiryAlerts, getVehicleHistory, searchVehicles, undoVehicleChange, updateVehicleFields } from './vehicle-profile.ts';
import type { AdminBadges, AppUpdateRelease, Paginated, StaffBooking, StaffBookingDocument, VehicleExpiryKind, VehicleExpiryStatus } from '../../../../shared/api-types.ts';

export const staffRouter = Router();
const idParam = z.uuid('Booking not found.');

async function toStaffBookings(rows: BookingRow[]): Promise<StaffBooking[]> {
  if (!rows.length) return [];
  const settings = await getSettings();
  const base = await toBookings(pool, rows, settings);
  const ids = rows.map((r) => r.id);
  const unitIds = [...new Set(rows.map((r) => r.unit_id))];
  const userIds = rows.map((r) => r.user_id);
  const staffIds = [...new Set(rows.flatMap((r) => [r.handed_over_by, r.returned_by]).filter((x): x is string => Boolean(x)))];
  const [units, photos, readings, people, docsByUser] = await Promise.all([
    query<{ id: string; registration_number: string | null; odometer_km: number }>(pool, 'SELECT id, registration_number, odometer_km FROM vehicle_units WHERE id = ANY($1)', [unitIds]),
    query<{ id: string; booking_id: string; stage: 'PICKUP' | 'RETURN'; created_at: Date }>(pool, 'SELECT id, booking_id, stage, created_at FROM booking_photos WHERE booking_id = ANY($1) ORDER BY created_at', [ids]),
    rows.length === 1 ? odometerHistory(pool, { bookingId: rows[0]!.id }) : Promise.resolve([]),
    staffIds.length ? query<{ id: string; name: string | null }>(pool, 'SELECT id, name FROM users WHERE id = ANY($1)', [staffIds]) : Promise.resolve([]),
    currentDocumentsForUsers(pool, userIds),
  ]);
  const unitById = new Map(units.map((u) => [u.id, u]));
  const nameById = new Map(people.map((p) => [p.id, p.name ?? 'Staff']));
  const photosByBooking = new Map<string, { id: string; stage: 'PICKUP' | 'RETURN'; filePath: string; createdAt: string }[]>();
  for (const p of photos) {
    let list = photosByBooking.get(p.booking_id);
    if (!list) {
      list = [];
      photosByBooking.set(p.booking_id, list);
    }
    list.push({ id: p.id, stage: p.stage, filePath: `/v1/staff/booking-photos/${p.id}/file`, createdAt: p.created_at.toISOString() });
  }
  const nameOf = (id: string | null) => (id ? (nameById.get(id) ?? 'Staff') : null);
  return base.map((b, i) => {
    const row = rows[i]!;
    const docs = (docsByUser.get(row.user_id) ?? []).map((d) => ({ ...toDocument(d), filePath: `/v1/staff/documents/${d.id}/file` }));
    const unit = unitById.get(row.unit_id);
    return {
      ...b,
      userId: row.user_id,
      unitId: row.unit_id,
      unitRegistration: unit?.registration_number ?? null,
      documents: docs,
      handover: {
        odometerOutKm: row.odometer_out_km,
        odometerInKm: row.odometer_in_km,
        kmDriven: row.odometer_in_km !== null && row.odometer_out_km !== null ? row.odometer_in_km - row.odometer_out_km : null,
        drivenBy: row.driven_by,
        scheduledPickupAt: row.pickup_at.toISOString(),
        actualHandoverAt: row.handed_over_at?.toISOString() ?? null,
        handoverCompletedBy: nameOf(row.handed_over_by),
        handoverStatus: row.handed_over_at ? 'COMPLETED' : 'PENDING',
        fuelLevelOut: row.fuel_level_out ?? null,
        handoverChecklist: row.handover_checklist ?? {},
        handoverNotes: row.handover_notes ?? null,
        handedOverAt: row.handed_over_at?.toISOString() ?? null,
        returnedAt: row.returned_at?.toISOString() ?? null,
        handedOverBy: nameOf(row.handed_over_by),
        returnedBy: nameOf(row.returned_by),
        unitOdometerKm: unit?.odometer_km ?? 0,
        photos: photosByBooking.get(row.id) ?? [],
        readings,
      },
    };
  });
}

// ---------------------------------------------------------------- staff coupons & discounts
staffRouter.use('/coupons', staffCouponsRouter);

// GET /v1/staff/badges — lightweight RBAC-gated pending action counts for Admin navigation badges
staffRouter.get('/badges', async (req, res) => {
  const auth = requireAuth(req);
  if (auth.role === 'CUSTOMER') throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do that.');
  const canBookings = hasPermission(auth, 'bookings:review');
  const canRefunds = hasPermission(auth, 'payments:refund');
  if (!canBookings && !canRefunds) {
    res.json({ pendingBookings: null, pendingRefunds: null, generatedAt: new Date().toISOString() } satisfies AdminBadges);
    return;
  }
  const row = await one<{ pending_bookings: number | null; pending_refunds: number | null }>(
    pool,
    `SELECT ${canBookings ? "(SELECT count(*)::int FROM bookings WHERE status = 'IN_REVIEW')" : 'NULL::int'} AS pending_bookings,
            ${canRefunds ? "(SELECT count(*)::int FROM refund_requests WHERE status = 'PENDING')" : 'NULL::int'} AS pending_refunds`,
  );
  res.json({
    pendingBookings: canBookings ? (row?.pending_bookings ?? 0) : null,
    pendingRefunds: canRefunds ? (row?.pending_refunds ?? 0) : null,
    generatedAt: new Date().toISOString(),
  } satisfies AdminBadges);
});

// GET /v1/staff/bookings?status=IN_REVIEW&city=BHILAI&sort=newest
staffRouter.get('/bookings', async (req, res) => {
  requirePermission(req, 'bookings:review');
  const q = parse(
    z.object({
      status: z.enum(['IN_REVIEW', 'APPROVED', 'CONFIRMED', 'ON_RENT', 'COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED']).optional(),
      city: z.enum(['BHILAI', 'DURG', 'RAJNANDGAON']).optional(),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      sort: z.enum(['newest', 'oldest', 'pickup', 'urgent']).optional(),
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
  if (q.city) {
    params.push(q.city);
    where.push(`pickup_city = $${params.length}`);
  }
  if (q.from) {
    params.push(`${q.from}T00:00:00+05:30`);
    where.push(`pickup_at >= $${params.length}`);
  }
  if (q.to) {
    params.push(`${q.to}T23:59:59+05:30`);
    where.push(`pickup_at <= $${params.length}`);
  }
  if (q.q) {
    params.push(`%${q.q.replace(/[%_\\]/g, '\\$&')}%`);
    where.push(`(reference ILIKE $${params.length} OR customer_name ILIKE $${params.length} OR customer_phone ILIKE $${params.length})`);
  }
  const offset = q.cursor ? Number.parseInt(Buffer.from(q.cursor, 'base64url').toString(), 10) || 0 : 0;
  params.push(q.limit + 1, offset);
  const order =
    q.sort === 'oldest'
      ? 'created_at ASC'
      : q.sort === 'pickup'
        ? 'pickup_at ASC'
        : q.sort === 'newest'
          ? 'created_at DESC'
          : q.status === 'IN_REVIEW'
            ? 'review_expires_at ASC'
            : 'created_at DESC';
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

// GET /v1/staff/documents/:id/file  (decrypted on the fly; original resolution preserved; every view is audited)
staffRouter.get('/documents/:id/file', async (req, res) => {
  const auth = requirePermission(req, 'documents:view');
  const doc = await one<{ id: string; storage_key: string; mime_type: string; user_id: string; type: string }>(pool, `SELECT id, storage_key, mime_type, user_id, type FROM documents WHERE id = $1 AND status <> 'DELETED'`, [parse(z.uuid(), req.params.id)]);
  if (!doc) throw notFound('Document');
  const bytes = await getDocument(doc.storage_key);
  const download = req.query.download === '1' || req.query.download === 'true';
  const ext = doc.mime_type === 'image/png' ? 'png' : doc.mime_type === 'image/webp' ? 'webp' : 'jpg';
  const filename = `${doc.type.toLowerCase()}-${doc.id.slice(0, 8)}.${ext}`;
  await audit(pool, { actor: auth, action: download ? 'document.downloaded' : 'document.viewed', entityType: 'document', entityId: doc.id, after: { customer: doc.user_id, type: doc.type }, ip: clientIp(req) });
  res
    .set({
      'Content-Type': doc.mime_type,
      'Cache-Control': 'no-store, private',
      'Content-Disposition': download ? `attachment; filename="${filename}"` : 'inline',
      'X-Content-Type-Options': 'nosniff',
    })
    .send(bytes);
});

// POST /v1/staff/documents/:id/review  (approve, reject with mandatory reason, or mark requiring re-upload)
staffRouter.post('/documents/:id/review', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const id = parse(z.uuid(), req.params.id);
  const body = parse(
    z.object({
      action: z.enum(['APPROVE', 'REJECT', 'REUPLOAD']),
      reason: z.string().trim().max(300).optional(),
    }),
    req.body ?? {},
  );
  if (body.action === 'REJECT' && (!body.reason || body.reason.length < 3)) {
    throw badRequest('REASON_REQUIRED', 'Enter a rejection reason for the customer.', { reason: 'Enter at least 3 characters.' });
  }
  const updated = await tx(async (db) => {
    const doc = await one<DocumentRow>(db, `SELECT * FROM documents WHERE id = $1 AND status IN ('PENDING', 'VERIFIED', 'REJECTED') FOR UPDATE`, [id]);
    if (!doc) throw notFound('Document');
    const nextStatus = body.action === 'APPROVE' ? 'VERIFIED' : 'REJECTED';
    const nextReason =
      body.action === 'APPROVE'
        ? null
        : body.action === 'REUPLOAD'
          ? `REUPLOAD_REQUIRED: ${body.reason?.trim() || 'Please upload a clearer photo of this document.'}`
          : body.reason!.trim();
    const row = (await one<DocumentRow>(
      db,
      `UPDATE documents SET status = $2, rejection_reason = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1 RETURNING *`,
      [id, nextStatus, nextReason, auth.userId],
    ))!;
    const actionName = body.action === 'APPROVE' ? 'document.approved' : body.action === 'REUPLOAD' ? 'document.reupload_requested' : 'document.rejected';
    await audit(db, { actor: auth, action: actionName, entityType: 'document', entityId: id, before: { status: doc.status }, after: { status: nextStatus, reason: nextReason, customer: doc.user_id, type: doc.type }, ip: clientIp(req) });
    return row;
  });
  if (body.action !== 'APPROVE') {
    const label = updated.type.replace('_', ' ').toLowerCase();
    const text = (updated.rejection_reason ?? '').replace(/^REUPLOAD_REQUIRED:\s*/, '');
    await notify(updated.user_id, {
      type: 'DOCUMENT_UPDATE',
      title: body.action === 'REUPLOAD' ? 'Document re-upload requested' : 'Document rejected',
      body: `Please update your ${label}: ${text}`,
      link: '/documents',
    });
  }
  emitRealtime('booking:updated', { status: updated.status }, { userId: updated.user_id, rooms: ['staff:bookings', 'staff:admin'] });
  res.json({ ...toDocument(updated), filePath: `/v1/staff/documents/${updated.id}/file` } satisfies StaffBookingDocument);
});

// POST /v1/staff/bookings/:id/approve
staffRouter.post('/bookings/:id/approve', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  // Approving also marks the customer's documents VERIFIED, so it needs the permission to see them.
  requirePermission(req, 'documents:view');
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
  emitRealtime('booking:updated', { bookingId: updated.id, reference: updated.reference, status: updated.status, cityCode: updated.pickup_city, vehicleId: updated.vehicle_id, unitId: updated.unit_id }, { userId: updated.user_id, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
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
  emitRealtime('booking:updated', { bookingId: updated.id, reference: updated.reference, status: updated.status, cityCode: updated.pickup_city, vehicleId: updated.vehicle_id, unitId: updated.unit_id }, { userId: updated.user_id, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
  emitRealtime('inventory:updated', { vehicleId: updated.vehicle_id, unitId: updated.unit_id, cityCode: updated.pickup_city }, { rooms: ['staff:fleet', 'staff:bookings'] });
  await notify(updated.user_id, { type: 'BOOKING_REJECTED', title: 'Booking not approved', body: `${updated.reference}: ${body.reason}`, link: `/booking/${updated.id}` });
  res.json((await toStaffBookings([updated]))[0]);
});

const odometer = z.number({ error: 'Enter the odometer reading in km.' }).int('Enter whole km.').min(0).max(2_000_000);
/** When the car actually went out / came back, if not right now: up to 7 days back, never in the future. */
const eventTime = z.iso
  .datetime({ offset: true })
  .optional()
  .refine((v) => !v || (Date.parse(v) <= Date.now() + 5 * 60_000 && Date.parse(v) >= Date.now() - 7 * 86_400_000), 'Pick a time in the last 7 days.');

/** A jump bigger than this since the car's last reading, at handover, needs an explicit confirmation. */
const UNUSUAL_JUMP_KM = 3000;
/** km per rental day above which a return reading needs an explicit confirmation. */
const UNUSUAL_KM_PER_DAY = 1000;

const fuelLevelSchema = z.enum(['EMPTY', 'QUARTER', 'HALF', 'THREE_QUARTER', 'FULL']);
const checklistSchema = z
  .object({
    spareTyre: z.boolean().optional(),
    jackAndTools: z.boolean().optional(),
    firstAidKit: z.boolean().optional(),
    warningTriangle: z.boolean().optional(),
    rcCopy: z.boolean().optional(),
    insuranceCopy: z.boolean().optional(),
    cleanInterior: z.boolean().optional(),
    noNewDamage: z.boolean().optional(),
  })
  .default({});

// POST /v1/staff/bookings/:id/start  (flexible handover at any time for confirmed bookings; keeps scheduled pickup_at separate)
staffRouter.post('/bookings/:id/start', async (req, res) => {
  const auth = requirePermission(req, 'bookings:manage');
  const id = parse(idParam, req.params.id);
  const body = parse(
    z.object({
      odometerOutKm: odometer,
      drivenBy: z.string().trim().min(2).max(80).optional(),
      handedOverAt: eventTime,
      confirmUnusual: z.boolean().default(false),
      fuelLevelOut: fuelLevelSchema.optional(),
      handoverChecklist: checklistSchema.optional(),
      handoverNotes: z.string().trim().max(500).optional(),
    }),
    req.body ?? {},
  );
  const settings = await getSettings();
  const updated = await tx(async (db) => {
    const b = await lockBooking(db, id);
    if (!b) throw notFound('Booking');
    if (b.status !== 'CONFIRMED') {
      throw conflict('INVALID_STATUS', 'Only confirmed (approved & paid) bookings can be handed over.');
    }
    // Keep mandatory document verification intact for app/online bookings (walk-ins checked in person).
    if (b.channel === 'APP') {
      const required = settings.requireAadhaar ? ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK'] : ['DL_FRONT', 'DL_BACK'];
      const docs = await query<{ type: string; status: string }>(
        db,
        `SELECT DISTINCT ON (type) type, status FROM documents WHERE user_id = $1 AND status IN ('PENDING', 'VERIFIED', 'REJECTED') ORDER BY type, (status IN ('PENDING','VERIFIED')) DESC, created_at DESC`,
        [b.user_id],
      );
      const unverified = required.filter((t) => docs.find((d) => d.type === t)?.status !== 'VERIFIED');
      if (unverified.length) {
        throw conflict('DOCUMENTS_NOT_VERIFIED', `Verify required customer documents before handover: ${unverified.map((t) => t.replace('_', ' ').toLowerCase()).join(', ')}.`);
      }
    }
    const unit = await one<{ odometer_km: number }>(db, 'SELECT odometer_km FROM vehicle_units WHERE id = $1 FOR UPDATE', [b.unit_id]);
    const last = unit!.odometer_km;
    if (body.odometerOutKm < last) {
      throw badRequest('ODOMETER_TOO_LOW', `The car last showed ${last.toLocaleString('en-IN')} km. The reading cannot go down.`, { odometerOutKm: `At least ${last} km.` });
    }
    const jump = body.odometerOutKm - last;
    if (last > 0 && jump > UNUSUAL_JUMP_KM && !body.confirmUnusual) {
      throw new AppError(409, 'ODOMETER_UNUSUAL', `That is ${jump.toLocaleString('en-IN')} km more than the car's last reading (${last.toLocaleString('en-IN')} km). Check the meter. If the reading is right, confirm it.`, { odometerOutKm: 'Unusual jump: confirm to continue.' });
    }
    // Actual handover timestamp defaults to backend server time; scheduled pickup_at is never overwritten.
    const at = body.handedOverAt ? new Date(body.handedOverAt) : new Date();
    const diffMinutes = Math.round((at.getTime() - b.pickup_at.getTime()) / 60_000);
    const timingNote =
      diffMinutes < -15
        ? `Early handover (${Math.abs(diffMinutes)} min before scheduled pickup).`
        : diffMinutes > 15
          ? `Late handover (${diffMinutes} min after scheduled pickup).`
          : 'On-time handover.';
    await db.query('UPDATE vehicle_units SET odometer_km = $2, updated_at = now() WHERE id = $1', [b.unit_id, body.odometerOutKm]);
    await logReading(db, { unitId: b.unit_id, bookingId: b.id, kind: 'PICKUP', km: body.odometerOutKm, previousKm: last, reason: jump > UNUSUAL_JUMP_KM && last > 0 ? 'Unusual jump confirmed by staff' : null, by: auth.userId, at });
    const drivenBy = body.drivenBy ?? b.customer_name;
    const noteParts = [
      `Car handed over at ${body.odometerOutKm.toLocaleString('en-IN')} km to ${drivenBy}.`,
      timingNote,
      body.fuelLevelOut ? `Fuel: ${body.fuelLevelOut.toLowerCase().replace('_', ' ')}.` : '',
      body.handoverNotes ? `Notes: ${body.handoverNotes}` : '',
    ].filter(Boolean);
    return transition(
      db,
      b,
      'ON_RENT',
      auth,
      noteParts.join(' '),
      {
        odometer_out_km: body.odometerOutKm,
        driven_by: drivenBy,
        handed_over_at: at,
        handed_over_by: auth.userId,
        fuel_level_out: body.fuelLevelOut ?? null,
        handover_checklist: JSON.stringify(body.handoverChecklist ?? {}),
        handover_notes: body.handoverNotes ?? null,
      },
      clientIp(req),
    );
  });
  emitRealtime('booking:updated', { bookingId: updated.id, reference: updated.reference, status: updated.status, cityCode: updated.pickup_city, vehicleId: updated.vehicle_id, unitId: updated.unit_id }, { userId: updated.user_id, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
  emitRealtime('inventory:updated', { vehicleId: updated.vehicle_id, unitId: updated.unit_id, cityCode: updated.pickup_city }, { rooms: ['staff:fleet', 'staff:bookings'] });
  res.json((await toStaffBookings([updated]))[0]);
});

// POST /v1/staff/bookings/:id/complete  (car returned: odometer, when; settles the deposit)
staffRouter.post('/bookings/:id/complete', async (req, res) => {
  const auth = requirePermission(req, 'bookings:manage');
  const id = parse(idParam, req.params.id);
  const body = parse(
    z.object({ odometerInKm: odometer, returnedAt: eventTime, confirmUnusual: z.boolean().default(false), deductionPaise: z.number().int().min(0).default(0), deductionReason: z.string().trim().max(300).optional() }),
    req.body ?? {},
  );
  if (body.deductionPaise > 0 && !body.deductionReason) throw badRequest('REASON_REQUIRED', 'Explain the deposit deduction.', { deductionReason: 'Explain the deduction.' });
  let request: { id: string; suggestedPaise: number } | null = null;
  const updated = await tx(async (db) => {
    const b = await lockBooking(db, id);
    if (!b) throw notFound('Booking');
    if (body.deductionPaise > b.deposit_paise) throw badRequest('DEDUCTION_TOO_HIGH', `The deduction cannot exceed the deposit of ${formatRupees(b.deposit_paise)}.`);
    const refund = b.deposit_paise - body.deductionPaise;
    const depositStatus = refund === 0 ? 'FORFEITED' : body.deductionPaise > 0 ? 'PARTIALLY_REFUNDED' : 'REFUNDED';
    const unit = await one<{ odometer_km: number }>(db, 'SELECT odometer_km FROM vehicle_units WHERE id = $1 FOR UPDATE', [b.unit_id]);
    const floor = Math.max(b.odometer_out_km ?? 0, unit!.odometer_km);
    if (body.odometerInKm < floor) {
      throw badRequest('ODOMETER_TOO_LOW', `The car went out at ${floor.toLocaleString('en-IN')} km. The return reading cannot be lower.`, { odometerInKm: `At least ${floor} km.` });
    }
    const at = body.returnedAt ? new Date(body.returnedAt) : new Date();
    const driven = b.odometer_out_km !== null ? body.odometerInKm - b.odometer_out_km : null;
    const days = Math.max(1, Math.ceil((at.getTime() - (b.handed_over_at ?? b.pickup_at).getTime()) / 86_400_000));
    const unusual = driven !== null && driven > UNUSUAL_KM_PER_DAY * days;
    if (unusual && !body.confirmUnusual) {
      throw new AppError(409, 'ODOMETER_UNUSUAL', `That is ${driven.toLocaleString('en-IN')} km in ${days} ${days === 1 ? 'day' : 'days'}, more than usual. Check the meter. If the reading is right, confirm it.`, { odometerInKm: 'Unusual distance: confirm to continue.' });
    }
    await db.query('UPDATE vehicle_units SET odometer_km = $2, updated_at = now() WHERE id = $1', [b.unit_id, body.odometerInKm]);
    await logReading(db, { unitId: b.unit_id, bookingId: b.id, kind: 'RETURN', km: body.odometerInKm, previousKm: b.odometer_out_km, reason: unusual ? 'Unusual distance confirmed by staff' : null, by: auth.userId, at });
    const next = await transition(
      db,
      b,
      'COMPLETED',
      auth,
      `Returned at ${body.odometerInKm.toLocaleString('en-IN')} km${driven !== null ? ` after ${driven.toLocaleString('en-IN')} km` : ''}. ` + (body.deductionPaise ? `Deposit deduction ${formatRupees(body.deductionPaise)}: ${body.deductionReason}` : 'Full deposit refunded.'),
      { deposit_status: depositStatus, odometer_in_km: body.odometerInKm, returned_at: at, returned_by: auth.userId },
      clientIp(req),
    );
    // The deposit refund waits for an admin (D-037): deposit minus the deduction is the suggestion.
    request = await requestRefund(db, b.id, refund, `Security deposit refund${body.deductionPaise ? ` (deduction ${formatRupees(body.deductionPaise)}: ${body.deductionReason})` : ''}`, auth, 'DEPOSIT');
    return next;
  });
  const depositReq = request as { id: string; suggestedPaise: number } | null;
  emitRealtime('booking:updated', { bookingId: updated.id, reference: updated.reference, status: updated.status, cityCode: updated.pickup_city, vehicleId: updated.vehicle_id, unitId: updated.unit_id }, { userId: updated.user_id, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
  emitRealtime('inventory:updated', { vehicleId: updated.vehicle_id, unitId: updated.unit_id, cityCode: updated.pickup_city }, { rooms: ['staff:fleet', 'staff:bookings'] });
  await notify(updated.user_id, {
    type: 'BOOKING_COMPLETED',
    title: 'Trip complete',
    body: `Thanks for driving with Paradise.${depositReq ? ` Your deposit refund for ${updated.reference} is being reviewed; we will tell you when it is approved.` : ''}`,
    link: `/booking/${updated.id}`,
  });
  if (depositReq) await announceRefundRequest(updated, depositReq.suggestedPaise, 'Car returned, deposit to refund');
  res.json((await toStaffBookings([updated]))[0]);
});

// POST /v1/staff/bookings/:id/odometer-correction  (Super Admin only; reason required; the old value stays in history)
staffRouter.post('/bookings/:id/odometer-correction', async (req, res) => {
  const auth = requireAuth(req);
  if (auth.role !== 'ADMIN') throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can correct a recorded odometer reading.');
  const id = parse(idParam, req.params.id);
  const body = parse(
    z.object({ reading: z.enum(['PICKUP', 'RETURN']), km: odometer, reason: z.string().trim().min(10, 'Explain the correction (at least 10 characters).').max(300), confirm: z.literal(true, { error: 'Confirm the correction.' }) }),
    req.body ?? {},
  );
  const updated = await tx(async (db) => {
    const b = await lockBooking(db, id);
    if (!b) throw notFound('Booking');
    const field = body.reading === 'PICKUP' ? 'odometer_out_km' : 'odometer_in_km';
    const previous = b[field];
    if (previous === null) throw badRequest('NO_READING', 'There is no recorded reading to correct yet.');
    const out = body.reading === 'PICKUP' ? body.km : b.odometer_out_km;
    const inn = body.reading === 'RETURN' ? body.km : b.odometer_in_km;
    if (out !== null && inn !== null && inn < out) throw badRequest('ODOMETER_ORDER', `The return reading (${inn.toLocaleString('en-IN')} km) cannot be lower than the pickup reading (${out.toLocaleString('en-IN')} km).`, { km: 'Return must be at least the pickup reading.' });
    if (previous === body.km) throw badRequest('NO_CHANGE', 'That is the reading already recorded.');
    await db.query(`SET LOCAL paradise.correction = 'on'`);
    const next = (await one<BookingRow>(db, `UPDATE bookings SET ${field} = $2, updated_at = now() WHERE id = $1 RETURNING *`, [b.id, body.km]))!;
    await logReading(db, { unitId: b.unit_id, bookingId: b.id, kind: 'CORRECTION', km: body.km, previousKm: previous, reason: `${body.reading === 'PICKUP' ? 'Pickup' : 'Return'} reading corrected: ${body.reason}`, by: auth.userId });
    // If this was the car's latest reading, the car's current odometer follows the correction.
    await db.query('UPDATE vehicle_units SET odometer_km = $3, updated_at = now() WHERE id = $1 AND odometer_km = $2', [b.unit_id, previous, body.km]);
    await db.query(`INSERT INTO booking_events (booking_id, from_status, to_status, actor_id, note) VALUES ($1, $2, $2, $3, $4)`, [b.id, b.status, auth.userId, `Odometer ${body.reading.toLowerCase()} reading corrected from ${previous} to ${body.km} km: ${body.reason}`]);
    await audit(db, { actor: auth, action: 'booking.odometer_corrected', entityType: 'booking', entityId: b.id, before: { [field]: previous }, after: { [field]: body.km, reason: body.reason }, ip: clientIp(req) });
    return next;
  });
  res.json((await toStaffBookings([updated]))[0]);
});

// ---------------------------------------------------------------- condition photos

const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1, fields: 4 } });
const MAX_PHOTOS_PER_STAGE = 16;

// POST /v1/staff/bookings/:id/photos  (multipart: stage=PICKUP|RETURN, file)
staffRouter.post('/bookings/:id/photos', photoUpload.single('file'), async (req, res) => {
  const auth = requirePermission(req, 'bookings:manage');
  const id = parse(idParam, req.params.id);
  const { stage } = parse(z.object({ stage: z.enum(['PICKUP', 'RETURN']) }), req.body ?? {});
  if (!req.file) throw badRequest('FILE_REQUIRED', 'Choose a photo to upload.');
  const mime = sniffImage(req.file.buffer);
  if (!mime) throw badRequest('UNSUPPORTED_FILE', 'Upload a JPEG, PNG or WebP photo.');
  await consume(`photos:${auth.userId}`, 120, 3600, 'Too many uploads. Please try again later.');
  const b = await one<{ id: string; status: string }>(pool, 'SELECT id, status FROM bookings WHERE id = $1', [id]);
  if (!b) throw notFound('Booking');
  if (!['CONFIRMED', 'ON_RENT', 'COMPLETED'].includes(b.status)) throw conflict('WRONG_STATUS', 'Photos can be added once the booking is confirmed.');
  const count = await one<{ n: number }>(pool, 'SELECT count(*)::int AS n FROM booking_photos WHERE booking_id = $1 AND stage = $2', [id, stage]);
  if (count!.n >= MAX_PHOTOS_PER_STAGE) throw conflict('TOO_MANY_PHOTOS', `Up to ${MAX_PHOTOS_PER_STAGE} photos per stage.`);
  const key = await putDocument(req.file.buffer);
  const photo = await tx(async (db) => {
    const p = await one<{ id: string; created_at: Date }>(db, 'INSERT INTO booking_photos (booking_id, stage, storage_key, mime_type, size_bytes, sha256, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, created_at', [
      id,
      stage,
      key,
      mime,
      req.file!.size,
      sha256Hex(req.file!.buffer),
      auth.userId,
    ]);
    await audit(db, { actor: auth, action: 'booking.photo_added', entityType: 'booking', entityId: id, after: { photoId: p!.id, stage }, ip: clientIp(req) });
    return p!;
  });
  res.status(201).json({ id: photo.id, stage, filePath: `/v1/staff/booking-photos/${photo.id}/file`, createdAt: photo.created_at.toISOString() });
});

// POST /v1/staff/bookings/:id/documents  (multipart: type, file)
// Counter staff photograph the customer's licence / Aadhaar. Stored encrypted against the booking's customer, like
// an app upload (replacing the previous one of that type). For a walk-in the original was seen in person, so the
// copy is recorded as verified by this staff member; for phone/WhatsApp it stays pending until checked at handover.
staffRouter.post('/bookings/:id/documents', photoUpload.single('file'), async (req, res) => {
  const auth = requirePermission(req, 'bookings:manage');
  const id = parse(idParam, req.params.id);
  const { type } = parse(z.object({ type: z.enum(['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK']) }), req.body ?? {});
  if (!req.file) throw badRequest('FILE_REQUIRED', 'Choose a photo to upload.');
  await consume(`docs:staff:${auth.userId}`, 120, 3600, 'Too many uploads. Please try again later.');
  const b = await one<{ user_id: string; status: string; channel: string }>(pool, 'SELECT user_id, status, channel FROM bookings WHERE id = $1', [id]);
  if (!b) throw notFound('Booking');
  if (['COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED'].includes(b.status)) throw conflict('WRONG_STATUS', 'Documents can only be added to an open booking.');
  const inPerson = b.channel === 'WALK_IN';
  const doc = await tx(async (db) => {
    const row = await storeDocument(db, b.user_id, type, req.file!.buffer, { byStaff: true });
    const saved = inPerson ? (await one<DocumentRow>(db, `UPDATE documents SET status = 'VERIFIED', reviewed_by = $2, reviewed_at = now() WHERE id = $1 RETURNING *`, [row.id, auth.userId]))! : row;
    await audit(db, { actor: auth, action: 'document.uploaded_by_staff', entityType: 'document', entityId: row.id, after: { type, bookingId: id, customer: b.user_id, verified: inPerson, sizeBytes: req.file!.size }, ip: clientIp(req) });
    return saved;
  });
  res.status(201).json({ ...toDocument(doc), filePath: `/v1/staff/documents/${doc.id}/file` } satisfies StaffBookingDocument);
});

// GET /v1/staff/booking-photos/:id/file
staffRouter.get('/booking-photos/:id/file', async (req, res) => {
  requirePermission(req, 'bookings:review');
  const p = await one<{ storage_key: string; mime_type: string }>(pool, 'SELECT storage_key, mime_type FROM booking_photos WHERE id = $1', [parse(z.uuid(), req.params.id)]);
  if (!p) throw notFound('Photo');
  res.set({ 'Content-Type': p.mime_type, 'Cache-Control': 'no-store, private', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff' }).send(await getDocument(p.storage_key));
});

// POST /v1/staff/bookings/:id/cancel  (staff-initiated, e.g. car breakdown: full refund by default)
staffRouter.post('/bookings/:id/cancel', async (req, res) => {
  const auth = requirePermission(req, 'bookings:manage');
  const id = parse(idParam, req.params.id);
  // `refundPaise` (optional): the amount staff suggest; otherwise the full amount paid, or the policy amount. Either way an
  // admin approves the refund and sets the final amount (D-037).
  const body = parse(z.object({ reason: z.string().trim().min(5).max(300), refund: z.enum(['FULL', 'POLICY']).default('FULL'), refundPaise: z.number().int().min(0).optional() }), req.body);
  const settings = await getSettings();
  let request: { id: string; suggestedPaise: number } | null = null;
  const updated = await tx(async (db) => {
    const b = await lockBooking(db, id);
    if (!b) throw notFound('Booking');
    const paid = await netPaid(db, b.id);
    const amount = body.refundPaise ?? (body.refund === 'FULL' ? paid : (cancellationPreview(b, paid, settings)?.refundPaise ?? 0));
    const next = await transition(db, b, 'CANCELLED', auth, body.reason, { cancelled_at: new Date(), cancelled_by: auth.userId, cancellation_reason: body.reason }, clientIp(req));
    request = await requestRefund(db, b.id, amount, `Cancelled by Paradise: ${body.reason}`, auth, 'CANCELLATION');
    return next;
  });
  const cancelReq = request as { id: string; suggestedPaise: number } | null;
  emitRealtime('booking:cancelled', { bookingId: updated.id, reference: updated.reference, status: updated.status, cityCode: updated.pickup_city, vehicleId: updated.vehicle_id, unitId: updated.unit_id }, { userId: updated.user_id, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
  emitRealtime('inventory:updated', { vehicleId: updated.vehicle_id, unitId: updated.unit_id, cityCode: updated.pickup_city }, { rooms: ['staff:fleet', 'staff:bookings'] });
  await notify(updated.user_id, {
    type: 'BOOKING_CANCELLED',
    title: 'Booking cancelled by Paradise',
    body: `${updated.reference}: ${body.reason}${cancelReq ? ' Your refund is being reviewed; we will tell you as soon as it is approved.' : ''}`,
    link: `/booking/${updated.id}`,
  });
  if (cancelReq) await announceRefundRequest(updated, cancelReq.suggestedPaise, `Cancelled by staff: ${body.reason}`);
  res.json((await toStaffBookings([updated]))[0]);
});

// POST /v1/staff/bookings  (walk-in, phone or WhatsApp booking: same availability rules as online)
staffRouter.post('/bookings', async (req, res) => {
  const auth = requirePermission(req, 'bookings:manage');
  const body = parse(
    tripSchema.extend({
      channel: z.enum(['WALK_IN', 'PHONE', 'WHATSAPP']),
      customer: customerSchema,
      offlinePayment: z.object({ method: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER']), reference: z.string().trim().min(2).max(80) }).optional(),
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
  emitRealtime('booking:created', { bookingId: booking.id, reference: booking.reference, status: booking.status, cityCode: booking.pickup_city, vehicleId: booking.vehicle_id, unitId: booking.unit_id }, { userId: booking.user_id, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
  if (body.offlinePayment) emitRealtime('payment:updated', { bookingId: booking.id, reference: booking.reference, status: 'CAPTURED' }, { userId: booking.user_id, rooms: ['staff:bookings', 'staff:admin'] });
  emitRealtime('inventory:updated', { vehicleId: booking.vehicle_id, unitId: booking.unit_id, cityCode: booking.pickup_city }, { rooms: ['staff:fleet', 'staff:bookings'] });
  res.status(201).json((await toStaffBookings([booking]))[0]);
});

// GET /v1/staff/refund-requests?status=PENDING|APPROVED|REJECTED|COMPLETED|DECIDED|ALL&city=&q=
staffRouter.get('/refund-requests', async (req, res) => {
  const auth = requireAuth(req);
  if (!hasPermission(auth, 'payments:refund') && !hasPermission(auth, 'bookings:manage')) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do that.');
  const q = parse(
    z.object({
      status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'COMPLETED', 'DECIDED', 'ALL']).default('PENDING'),
      city: z.enum(['BHILAI', 'DURG', 'RAJNANDGAON']).optional(),
      q: z.string().trim().max(40).optional(),
    }),
    req.query,
  );
  res.json({ items: await listRefundRequests(q.status, { city: q.city, q: q.q }) });
});

// POST /v1/staff/refund-requests/:id/approve  { amountPaise, note? }  (admins only; the amount is the admin's choice)
staffRouter.post('/refund-requests/:id/approve', async (req, res) => {
  const auth = requireAuth(req);
  const id = parse(idParam, req.params.id);
  const body = parse(z.object({ amountPaise: z.number().int().min(100, 'Enter at least ₹1.'), note: z.string().trim().max(300).optional() }), req.body);
  await approveRefund(auth, id, body.amountPaise, body.note || null, clientIp(req));
  res.status(204).end();
});

// POST /v1/staff/refund-requests/:id/reject  { note }  (admins only; the note is shown to the customer)
staffRouter.post('/refund-requests/:id/reject', async (req, res) => {
  const auth = requireAuth(req);
  const id = parse(idParam, req.params.id);
  const body = parse(z.object({ note: z.string().trim().min(3, 'Tell the customer why.').max(300) }), req.body);
  await rejectRefund(auth, id, body.note, clientIp(req));
  res.status(204).end();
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
  emitRealtime('refund:updated', { id, bookingId: r.booking_id, status: 'PROCESSED' }, { rooms: ['staff:refunds', 'staff:bookings', 'staff:admin'] });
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

// ---------------------------------------------------------------- fleet (admin app)

// GET /v1/staff/fleet  (every physical car: live state, odometer, service due, revenue)
staffRouter.get('/fleet', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  res.json(await listFleet(pool, hasPermission(auth, 'reports:view')));
});

// GET /v1/staff/vehicle-fields  (dynamic universal vehicle field registry metadata)
staffRouter.get('/vehicle-fields', async (req, res) => {
  requirePermission(req, 'bookings:review');
  res.json({ fields: getPublicFieldRegistry() });
});

// GET /v1/staff/fleet/search?q=  (universal vehicle search across all identifiers)
staffRouter.get('/fleet/search', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const q = parse(z.object({ q: z.string().trim().max(120).default(''), includeRetired: z.coerce.boolean().optional() }), req.query);
  res.json(await searchVehicles(pool, q.q, auth, { includeRetired: q.includeRetired ?? true }));
});

// GET /v1/staff/fleet/alerts?kind=&status=  (fleet-wide document & service expiry alerts)
staffRouter.get('/fleet/alerts', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const q = parse(
    z.object({
      kind: z.enum(['INSURANCE', 'PUC', 'FITNESS', 'ROAD_TAX', 'PERMIT', 'SERVICE', 'REGISTRATION']).optional(),
      status: z.enum(['EXPIRED', 'DUE_SOON', 'MISSING']).optional(),
    }),
    req.query,
  );
  res.json({ items: await getVehicleExpiryAlerts(pool, auth, { kind: q.kind as VehicleExpiryKind | undefined, status: q.status as VehicleExpiryStatus | undefined }) });
});

// PATCH /v1/staff/units/:id/fields  (universal validated vehicle update tool with optimistic concurrency + verification)
staffRouter.patch('/units/:id/fields', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const id = parse(z.uuid('Car not found.'), req.params.id);
  const body = parse(
    z.object({
      updates: z.record(z.string(), z.unknown()),
      reason: z.string().trim().max(500).optional(),
      expectedVersion: z.number().int().min(1).optional(),
      expectedVehicleVersion: z.number().int().min(1).optional(),
      isCorrection: z.boolean().optional(),
      source: z.enum(['WEB_ADMIN', 'ANDROID_ADMIN', 'API']).optional(),
    }),
    req.body ?? {},
  );
  const result = await updateVehicleFields(null, auth, {
    unitId: id,
    updates: body.updates,
    reason: body.reason,
    expectedVersion: body.expectedVersion,
    expectedVehicleVersion: body.expectedVehicleVersion,
    isCorrection: body.isCorrection,
    source: body.source ?? 'API',
    ip: clientIp(req),
  });
  res.json(result);
});

// GET /v1/staff/units/:id/history  (immutable vehicle field-change audit trail)
staffRouter.get('/units/:id/history', async (req, res) => {
  requirePermission(req, 'bookings:review');
  const id = parse(z.uuid('Car not found.'), req.params.id);
  const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(300).default(100) }), req.query);
  res.json({ items: await getVehicleHistory(pool, id, q.limit) });
});

// POST /v1/staff/vehicle-changes/:changeId/undo  (authorized undo; inserts a new UNDO row, never erases history)
staffRouter.post('/vehicle-changes/:changeId/undo', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const changeId = parse(z.string().regex(/^\d+$/, 'Invalid change id.'), req.params.changeId);
  const { reason } = parse(z.object({ reason: z.string().trim().min(5, 'Give a reason (at least 5 characters).').max(300) }), req.body ?? {});
  res.json(await undoVehicleChange(auth, changeId, reason, clientIp(req)));
});

// POST /v1/staff/units/:id/rc-document  &  GET /v1/staff/units/:id/rc-document  (encrypted RC copy)
const rcUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 1 } });
staffRouter.post('/units/:id/rc-document', rcUpload.single('file'), async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const id = parse(z.uuid('Car not found.'), req.params.id);
  if (!req.file) throw badRequest('FILE_REQUIRED', 'Choose the RC document.');
  const mime = sniffImage(req.file.buffer) ?? (req.file.buffer.subarray(0, 5).toString('ascii') === '%PDF-' ? 'application/pdf' : null);
  if (!mime) throw badRequest('UNSUPPORTED_FILE', 'Upload a photo (JPEG, PNG, WebP) or a PDF.');
  const key = await putDocument(req.file.buffer);
  await tx(async (db) => {
    const unit = await one<{ id: string }>(db, 'SELECT id FROM vehicle_units WHERE id = $1 FOR UPDATE', [id]);
    if (!unit) throw notFound('Car');
    await db.query('UPDATE vehicle_units SET rc_document_key = $2, rc_document_mime = $3, version = version + 1, updated_at = now() WHERE id = $1', [id, key, mime]);
    await audit(db, { actor: auth, action: 'unit.rc_document_uploaded', entityType: 'unit', entityId: id, after: { mime, sizeBytes: req.file!.size }, ip: clientIp(req) });
  });
  res.status(201).json({ rcDocumentPath: `/v1/staff/units/${id}/rc-document` });
});
staffRouter.get('/units/:id/rc-document', async (req, res) => {
  requirePermission(req, 'vehicles:manage');
  const id = parse(z.uuid('Car not found.'), req.params.id);
  const row = await one<{ rc_document_key: string | null; rc_document_mime: string | null }>(pool, 'SELECT rc_document_key, rc_document_mime FROM vehicle_units WHERE id = $1', [id]);
  if (!row?.rc_document_key) throw notFound('RC document');
  res.set({ 'Content-Type': row.rc_document_mime ?? 'application/octet-stream', 'Cache-Control': 'no-store, private', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff' }).send(await getDocument(row.rc_document_key));
});

// GET /v1/staff/units/:id  (one car: every booking, km out/in, who drove, services, 12 months of revenue)
staffRouter.get('/units/:id', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const id = parse(z.uuid('Car not found.'), req.params.id);
  const detail = await unitDetail(pool, id, hasPermission(auth, 'reports:view'));
  if (!detail) throw notFound('Car');
  res.json(detail);
});

const registration = z.string().trim().toUpperCase().regex(/^[A-Z]{2}\s?\d{1,2}\s?[A-Z]{0,3}\s?\d{1,4}$/, 'Enter a registration number like CG 07 AB 1234.');

// PATCH /v1/staff/units/:id
staffRouter.patch('/units/:id', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const id = parse(z.uuid('Car not found.'), req.params.id);
  const body = parse(
    z.object({
      registrationNumber: registration.nullable().optional(),
      color: z.string().trim().max(30).nullable().optional(),
      notes: z.string().trim().max(1000).nullable().optional(),
      homeCity: z.string().regex(/^[A-Z_]{2,32}$/).nullable().optional(),
      serviceIntervalKm: z.number().int().min(500).max(100_000).optional(),
      /** Next service due, set by hand (otherwise: last service + interval, or what the last service recorded). */
      nextServiceDueKm: odometer.nullable().optional(),
      nextServiceDueOn: z.iso.date().nullable().optional(),
      /** Correction of the stored odometer (e.g. meter replaced, typo). Needs a reason; lowering it needs an admin. */
      odometerKm: odometer.optional(),
      odometerReason: z.string().trim().min(10, 'Explain the odometer change (at least 10 characters).').max(300).optional(),
      status: z.enum(['ACTIVE', 'RETIRED']).optional(),
    }),
    req.body,
  );
  await tx(async (db) => {
    const before = await one<Record<string, unknown> & { odometer_km: number }>(db, 'SELECT * FROM vehicle_units WHERE id = $1 FOR UPDATE', [id]);
    if (!before) throw notFound('Car');
    if (body.status === 'RETIRED') {
      const live = await one(db, `SELECT 1 FROM bookings WHERE unit_id = $1 AND status IN ('IN_REVIEW', 'APPROVED', 'CONFIRMED', 'ON_RENT') LIMIT 1`, [id]);
      if (live) throw conflict('UNIT_IN_USE', 'This car has open bookings. Finish, move or cancel them before retiring it.');
    }
    if (body.homeCity && !(await one(db, 'SELECT 1 FROM cities WHERE code = $1', [body.homeCity]))) throw badRequest('UNKNOWN_CITY', 'Pick one of the branches.');
    const odometerChanges = body.odometerKm !== undefined && body.odometerKm !== before.odometer_km;
    if (odometerChanges) {
      const firstReading = before.odometer_km === 0;
      if (!firstReading && !body.odometerReason) throw badRequest('REASON_REQUIRED', 'Explain why the odometer is being changed.', { odometerReason: 'Explain the change.' });
      if (body.odometerKm! < before.odometer_km && auth.role !== 'ADMIN') throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can lower a car’s odometer reading.');
      const onRent = await one(db, `SELECT 1 FROM bookings WHERE unit_id = $1 AND status = 'ON_RENT'`, [id]);
      if (onRent) throw conflict('UNIT_ON_RENT', 'The car is out on a trip. Record its reading when it comes back.');
    }
    const cols: Record<string, string> = {
      registrationNumber: 'registration_number', color: 'color', notes: 'notes', homeCity: 'home_city', serviceIntervalKm: 'service_interval_km',
      nextServiceDueKm: 'next_service_due_km', nextServiceDueOn: 'next_service_due_on', status: 'status',
    };
    const sets: string[] = [];
    const params: unknown[] = [id];
    for (const [k, col] of Object.entries(cols)) {
      const v = (body as Record<string, unknown>)[k];
      if (v === undefined) continue;
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    }
    if (odometerChanges) {
      params.push(body.odometerKm);
      sets.push(`odometer_km = $${params.length}`);
    }
    if (!sets.length) return;
    try {
      await db.query(`UPDATE vehicle_units SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
    } catch (err) {
      if (pgCode(err) === '23505') throw conflict('REGISTRATION_IN_USE', 'Another car already has this registration number.');
      throw err;
    }
    if (odometerChanges) {
      await logReading(db, { unitId: id, kind: before.odometer_km === 0 ? 'MANUAL' : 'CORRECTION', km: body.odometerKm!, previousKm: before.odometer_km, reason: body.odometerReason ?? 'First reading entered', by: auth.userId });
    }
    await audit(db, { actor: auth, action: odometerChanges ? 'unit.updated_with_odometer' : 'unit.updated', entityType: 'unit', entityId: id, before, after: body, ip: clientIp(req) });
  });
  res.json(await unitDetail(pool, id, hasPermission(auth, 'reports:view')));
});

const money = z.number().int().min(0).max(100_000_000);
const pastDate = (msg: string) => z.iso.date(msg).refine((d) => d <= istDate(new Date()), 'Pick today or an earlier date.');

// POST /v1/staff/units/:id/services  (record a service; the newest one sets the next-service-due km and date)
staffRouter.post('/units/:id/services', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const id = parse(z.uuid('Car not found.'), req.params.id);
  const body = parse(
    z.object({
      serviceType: z.enum(['ROUTINE', 'REPAIR', 'TYRES', 'BATTERY', 'ACCIDENT', 'INSPECTION', 'OTHER']).default('ROUTINE'),
      odometerKm: odometer,
      servicedOn: pastDate('Enter the service date.'),
      costPaise: money.default(0),
      additionalCostPaise: money.default(0),
      partsReplaced: z.string().trim().max(500).optional(),
      serviceCentre: z.string().trim().max(120).optional(),
      nextDueKm: odometer.optional(),
      nextDueOn: z.iso.date().optional(),
      note: z.string().trim().max(300).optional(),
    }),
    req.body,
  );
  if (body.nextDueKm !== undefined && body.nextDueKm <= body.odometerKm) throw badRequest('INVALID_NEXT_DUE', 'The next service must be due after this service’s reading.', { nextDueKm: `More than ${body.odometerKm} km.` });
  if (body.nextDueOn && body.nextDueOn <= body.servicedOn) throw badRequest('INVALID_NEXT_DUE', 'The next service date must be after this service.', { nextDueOn: 'Pick a later date.' });
  const created = await tx(async (db) => {
    const unit = await one<{ odometer_km: number; last_service_on: string | null; service_interval_km: number }>(db, 'SELECT odometer_km, last_service_on::text AS last_service_on, service_interval_km FROM vehicle_units WHERE id = $1 FOR UPDATE', [id]);
    if (!unit) throw notFound('Car');
    const s = await one<{ id: string }>(
      db,
      `INSERT INTO unit_services (unit_id, service_type, odometer_km, serviced_on, cost_paise, additional_cost_paise, parts_replaced, service_centre, next_due_km, next_due_on, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [id, body.serviceType, body.odometerKm, body.servicedOn, body.costPaise, body.additionalCostPaise, body.partsReplaced ?? null, body.serviceCentre ?? null, body.nextDueKm ?? null, body.nextDueOn ?? null, body.note ?? null, auth.userId],
    );
    await logReading(db, { unitId: id, serviceId: s!.id, kind: 'SERVICE', km: body.odometerKm, previousKm: unit.odometer_km, by: auth.userId });
    if (body.odometerKm > unit.odometer_km) await db.query('UPDATE vehicle_units SET odometer_km = $2, updated_at = now() WHERE id = $1', [id, body.odometerKm]);
    await refreshServiceDue(db, id);
    await audit(db, { actor: auth, action: 'unit.serviced', entityType: 'unit', entityId: id, after: { serviceId: s!.id, ...body }, ip: clientIp(req) });
    return s!;
  });
  res.status(201).json({ serviceId: created.id, unit: await unitDetail(pool, id, hasPermission(auth, 'reports:view')) });
});

// POST /v1/staff/services/:id/void  (admin; a wrong entry is voided, never deleted)
staffRouter.post('/services/:id/void', async (req, res) => {
  const auth = requireAuth(req);
  if (auth.role !== 'ADMIN') throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can void a service entry.');
  const id = parse(z.uuid(), req.params.id);
  const { reason } = parse(z.object({ reason: z.string().trim().min(5, 'Explain why (at least 5 characters).').max(300) }), req.body ?? {});
  const unitId = await tx(async (db) => {
    const s = await one<{ unit_id: string; voided_at: Date | null }>(db, 'SELECT unit_id, voided_at FROM unit_services WHERE id = $1 FOR UPDATE', [id]);
    if (!s) throw notFound('Service entry');
    if (s.voided_at) throw conflict('ALREADY_VOIDED', 'This entry is already voided.');
    await db.query('UPDATE unit_services SET voided_at = now(), voided_by = $2, void_reason = $3 WHERE id = $1', [id, auth.userId, reason]);
    await refreshServiceDue(db, s.unit_id);
    await audit(db, { actor: auth, action: 'unit.service_voided', entityType: 'unit', entityId: s.unit_id, after: { serviceId: id, reason }, ip: clientIp(req) });
    return s.unit_id;
  });
  res.json(await unitDetail(pool, unitId, true));
});

// POST /v1/staff/units/:id/expenses  (insurance, road tax, permit, fuel, cleaning, ...)
staffRouter.post('/units/:id/expenses', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const id = parse(z.uuid('Car not found.'), req.params.id);
  const body = parse(
    z.object({
      category: z.enum(['INSURANCE', 'ROAD_TAX', 'PERMIT', 'PUC_FITNESS', 'FUEL', 'CLEANING', 'PARKING_TOLL', 'FINE', 'ACCESSORIES', 'OTHER']),
      amountPaise: z.number().int().min(100, 'Enter the amount.').max(100_000_000),
      spentOn: pastDate('Enter the date.'),
      description: z.string().trim().max(300).optional(),
      vendor: z.string().trim().max(120).optional(),
    }),
    req.body,
  );
  if (!(await one(pool, 'SELECT 1 FROM vehicle_units WHERE id = $1', [id]))) throw notFound('Car');
  const e = await tx(async (db) => {
    const row = await one<{ id: string }>(db, 'INSERT INTO vehicle_expenses (unit_id, category, amount_paise, spent_on, description, vendor, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', [
      id,
      body.category,
      body.amountPaise,
      body.spentOn,
      body.description ?? null,
      body.vendor ?? null,
      auth.userId,
    ]);
    await audit(db, { actor: auth, action: 'unit.expense_added', entityType: 'unit', entityId: id, after: { expenseId: row!.id, ...body }, ip: clientIp(req) });
    return row!;
  });
  res.status(201).json({ expenseId: e.id, unit: await unitDetail(pool, id, hasPermission(auth, 'reports:view')) });
});

// GET /v1/staff/expenses?unitId=&from=&to=
staffRouter.get('/expenses', async (req, res) => {
  requirePermission(req, 'reports:view');
  const q = parse(z.object({ unitId: z.uuid().optional(), from: z.iso.date().optional(), to: z.iso.date().optional() }), req.query);
  const rows = await query<Parameters<typeof toExpense>[0]>(
    pool,
    `SELECT ${EXPENSE_COLUMNS} FROM vehicle_expenses WHERE ($1::uuid IS NULL OR unit_id = $1) AND ($2::date IS NULL OR spent_on >= $2) AND ($3::date IS NULL OR spent_on <= $3) ORDER BY spent_on DESC, created_at DESC LIMIT 500`,
    [q.unitId ?? null, q.from ?? null, q.to ?? null],
  );
  res.json(rows.map(toExpense));
});

// POST /v1/staff/expenses/:id/void  (admin)
staffRouter.post('/expenses/:id/void', async (req, res) => {
  const auth = requireAuth(req);
  if (auth.role !== 'ADMIN') throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can void an expense.');
  const id = parse(z.uuid(), req.params.id);
  const { reason } = parse(z.object({ reason: z.string().trim().min(5, 'Explain why (at least 5 characters).').max(300) }), req.body ?? {});
  const unitId = await tx(async (db) => {
    const e = await one<{ unit_id: string; voided_at: Date | null }>(db, 'SELECT unit_id, voided_at FROM vehicle_expenses WHERE id = $1 FOR UPDATE', [id]);
    if (!e) throw notFound('Expense');
    if (e.voided_at) throw conflict('ALREADY_VOIDED', 'This entry is already voided.');
    await db.query('UPDATE vehicle_expenses SET voided_at = now(), voided_by = $2, void_reason = $3 WHERE id = $1', [id, auth.userId, reason]);
    await audit(db, { actor: auth, action: 'unit.expense_voided', entityType: 'unit', entityId: e.unit_id, after: { expenseId: id, reason }, ip: clientIp(req) });
    return e.unit_id;
  });
  res.json(await unitDetail(pool, unitId, true));
});

// Receipts: POST /v1/staff/{services|expenses}/:id/receipt (multipart file: photo or PDF), GET the same path to view.
const receiptUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 2 } });
const isPdf = (b: Buffer) => b.subarray(0, 5).toString('ascii') === '%PDF-';
for (const kind of ['services', 'expenses'] as const) {
  const table = kind === 'services' ? 'unit_services' : 'vehicle_expenses';
  staffRouter.post(`/${kind}/:id/receipt`, receiptUpload.single('file'), async (req, res) => {
    const auth = requirePermission(req, 'vehicles:manage');
    const id = parse(z.uuid(), req.params.id);
    if (!req.file) throw badRequest('FILE_REQUIRED', 'Choose the invoice or receipt.');
    const mime = sniffImage(req.file.buffer) ?? (isPdf(req.file.buffer) ? 'application/pdf' : null);
    if (!mime) throw badRequest('UNSUPPORTED_FILE', 'Upload a photo (JPEG, PNG, WebP) or a PDF.');
    const row = await one<{ unit_id: string; receipt_key: string | null }>(pool, `SELECT unit_id, receipt_key FROM ${table} WHERE id = $1`, [id]);
    if (!row) throw notFound(kind === 'services' ? 'Service entry' : 'Expense');
    if (row.receipt_key) throw conflict('RECEIPT_EXISTS', 'A receipt is already attached. Records keep their original receipt.');
    const key = await putDocument(req.file.buffer);
    await tx(async (db) => {
      await db.query(`UPDATE ${table} SET receipt_key = $2, receipt_mime = $3 WHERE id = $1`, [id, key, mime]);
      await audit(db, { actor: auth, action: `unit.${kind === 'services' ? 'service' : 'expense'}_receipt_added`, entityType: 'unit', entityId: row.unit_id, after: { id, mime, sizeBytes: req.file!.size }, ip: clientIp(req) });
    });
    res.status(201).json({ receiptPath: `/v1/staff/${kind}/${id}/receipt` });
  });
  staffRouter.get(`/${kind}/:id/receipt`, async (req, res) => {
    requirePermission(req, 'vehicles:manage');
    const row = await one<{ receipt_key: string | null; receipt_mime: string | null }>(pool, `SELECT receipt_key, receipt_mime FROM ${table} WHERE id = $1`, [parse(z.uuid(), req.params.id)]);
    if (!row?.receipt_key) throw notFound('Receipt');
    res.set({ 'Content-Type': row.receipt_mime ?? 'application/octet-stream', 'Cache-Control': 'no-store, private', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff' }).send(await getDocument(row.receipt_key));
  });
}

// GET /v1/staff/services  (fleet-wide: overdue, due soon, in the workshop, recent entries)
staffRouter.get('/services', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  res.json(await serviceOverview(pool, hasPermission(auth, 'reports:view')));
});

// GET /v1/staff/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD&granularity=day|week|month|year&unitId=&city=
staffRouter.get('/analytics', async (req, res) => {
  requirePermission(req, 'reports:view');
  const q = parse(
    z.object({
      from: z.iso.date('Pick a start date.'),
      to: z.iso.date('Pick an end date.'),
      granularity: z.enum(['day', 'week', 'month', 'year']).optional(),
      unitId: z.uuid().optional(),
      city: z.string().regex(/^[A-Z_]{2,32}$/).optional(),
    }),
    req.query,
  );
  res.json(await analytics(pool, q));
});

// GET /v1/staff/assistant/provider-status  (secret-free status of active AI provider & ZERO_PAID_API mode)
staffRouter.get('/assistant/provider-status', async (req, res) => {
  requirePermission(req, 'bookings:review');
  res.json({
    mode: config.zeroPaidApi ? 'ZERO_PAID_API' : 'STANDARD',
    primary: config.geminiAdminEnabled ? 'gemini' : 'rule-based',
    geminiConfigured: config.geminiAdminEnabled,
    geminiModel: config.GEMINI_MODEL,
    ollamaEnabled: config.ollamaEnabled,
    ollamaModel: config.ollamaEnabled ? config.OLLAMA_MODEL : null,
    paidFallbackDisabled: config.zeroPaidApi,
    paidProvidersActive: config.claudeAssistant,
  });
});

// GET /v1/staff/assistant/tools  (lists business tools authorized for this admin/staff member)
staffRouter.get('/assistant/tools', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  res.json({ tools: listAuthorizedTools(auth) });
});

// POST /v1/staff/assistant  (answers and proposed changes; Claude when set up, D-039; English / Hindi / Hinglish)
staffRouter.post('/assistant', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const body = parse(
    z.object({
      message: z.string().trim().min(1, 'Ask a question.').max(1000),
      unitId: z.uuid().optional(),
      conversationId: z.uuid().optional(),
      // The last few turns of the chat, so follow-ups work with the Claude assistant (D-039).
      history: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(4000) })).max(12).optional(),
      idempotencyKey: z.string().trim().max(128).optional(),
      channel: z.enum(['web', 'android', 'voice', 'api']).optional(),
    }),
    req.body ?? {},
  );
  await consume(`admin-assistant:${auth.userId}`, 60, 300, 'Too many questions at once. Please wait a moment.');
  // Each Claude answer costs money: at most 400 a day per account.
  await consume(`admin-assistant-day:${auth.userId}`, 400, 86_400, 'The assistant daily limit for this account is reached. Try again tomorrow.');
  res.json(await answer(pool, auth, body, clientIp(req)));
});

// ---- Paradise Intelligence 2.0: capabilities, change requests & sanitized learning/eval store
staffRouter.get('/assistant/capabilities', async (req, res) => {
  requirePermission(req, 'bookings:review');
  res.json({ capabilities: await getApplicationCapabilities() });
});
staffRouter.get('/assistant/change-requests', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const q = parse(
    z.object({ status: z.enum(['AWAITING_APPROVAL', 'APPROVED', 'IN_PROGRESS', 'VERIFIED', 'CANCELLED', 'ROLLED_BACK']).optional() }),
    req.query,
  );
  res.json({ items: await listChangeRequests(pool, auth, q.status) });
});
staffRouter.post('/assistant/change-requests', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const body = parse(
    z.object({
      command: z.string().trim().min(5).max(1000),
      category: z.enum(['CONFIGURATION_CHANGE', 'NEW_FEATURE_REQUEST', 'UI_UX_CHANGE', 'BUG_FIX', 'WORKFLOW_MODIFICATION', 'INTEGRATION_REQUEST', 'MULTI_STEP_DEV_TASK']).default('NEW_FEATURE_REQUEST'),
      conversationId: z.uuid().optional(),
    }),
    req.body ?? {},
  );
  if (!isDevChangeCategory(body.category)) throw badRequest('INVALID_CATEGORY', 'Unsupported change request category.');
  res.status(201).json(await createChangeRequest(pool, auth, body.command, body.category, body.conversationId ?? null, clientIp(req)));
});
staffRouter.post('/assistant/change-requests/:id/decide', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const id = parse(z.uuid(), req.params.id);
  const body = parse(
    z.object({ decision: z.enum(['approve', 'cancel', 'rollback']), note: z.string().trim().max(500).optional() }),
    req.body ?? {},
  );
  res.json(await decideChangeRequest(pool, auth, id, body.decision, body.note ?? null, clientIp(req)));
});
staffRouter.get('/assistant/learning', async (req, res) => {
  requirePermission(req, 'reports:view');
  res.json(await getLearningStats(pool));
});
staffRouter.post('/assistant/learning/:id/correct', async (req, res) => {
  const auth = requirePermission(req, 'reports:view');
  const id = parse(z.string().regex(/^\d+$/), req.params.id);
  const body = parse(
    z.object({ correction: z.string().trim().min(2).max(300), expectedCategory: z.string().trim().max(64).optional(), promoteToEval: z.boolean().optional() }),
    req.body ?? {},
  );
  const ex = await one<{ sanitized_command: string; detected_intent: string | null; language: 'hinglish' | 'en' | 'hi' }>(
    pool,
    `SELECT sanitized_command, detected_intent, language FROM assistant_learning_examples WHERE id = $1`,
    [id],
  );
  if (!ex) throw notFound('Learning example');
  await pool.query(
    `UPDATE assistant_learning_examples SET user_correction = $2, classified_category = COALESCE($3, classified_category) WHERE id = $1`,
    [id, body.correction, body.expectedCategory ?? null],
  );
  await recordCorrectionFeedback(pool, auth, {
    learningExampleId: id,
    originalCommand: ex.sanitized_command,
    originalIntent: ex.detected_intent,
    correctedIntent: body.expectedCategory ?? body.correction,
    correctionNote: body.correction,
    promoteToEval: body.promoteToEval ?? false,
    language: ex.language,
  });
  res.status(204).end();
});

// ---- Autonomous Self-Learning & Self-Improvement Engine (Learning Center)
staffRouter.get('/assistant/learning/center', async (req, res) => {
  const auth = requirePermission(req, 'reports:view');
  res.json(await getLearningCenterDashboard(pool, auth));
});
staffRouter.post('/assistant/learning/evaluate', async (req, res) => {
  requirePermission(req, 'reports:view');
  res.json(await runEvaluationSuite(pool, { triggeredBy: 'admin_manual', persist: true }));
});
staffRouter.post('/assistant/learning/discover', async (req, res) => {
  const auth = requirePermission(req, 'reports:view');
  res.json(await runPatternDiscovery(pool, auth));
});
staffRouter.post('/assistant/learning/corrections', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const body = parse(
    z.object({
      interactionId: z.string().regex(/^\d+$/).optional(),
      learningExampleId: z.string().regex(/^\d+$/).optional(),
      originalCommand: z.string().trim().min(2).max(500),
      originalIntent: z.string().trim().max(64).optional(),
      correctedIntent: z.string().trim().min(2).max(64),
      originalTool: z.string().trim().max(80).optional(),
      correctedTool: z.string().trim().max(80).optional(),
      errorType: z.enum(['language', 'context', 'entity', 'date', 'number', 'tool_selection', 'business_logic']).optional(),
      correctionNote: z.string().trim().max(400).optional(),
      isTemporary: z.boolean().optional(),
      promoteToEval: z.boolean().optional(),
      language: z.enum(['hinglish', 'en', 'hi']).optional(),
    }),
    req.body ?? {},
  );
  res.status(201).json(await recordCorrectionFeedback(pool, auth, body));
});
staffRouter.patch('/assistant/learning/categories', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const body = parse(
    z.object({
      language: z.boolean().optional(),
      patterns: z.boolean().optional(),
      corrections: z.boolean().optional(),
      workflows: z.boolean().optional(),
    }),
    req.body ?? {},
  );
  res.json(await updateLearningEnabledCategories(pool, auth.userId, body));
});
staffRouter.patch('/assistant/learning/preferences/:id', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const id = parse(z.uuid(), req.params.id);
  const body = parse(z.object({ summary: z.string().trim().min(1).max(400).optional(), status: z.enum(['ACTIVE', 'REJECTED']).optional() }), req.body ?? {});
  const ok = await updateLearnedPreference(pool, auth.userId, id, body);
  if (!ok) throw notFound('Learned preference');
  res.status(204).end();
});
staffRouter.delete('/assistant/learning/preferences/:id', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const id = parse(z.uuid(), req.params.id);
  const ok = await deleteLearnedPreference(pool, auth.userId, id);
  if (!ok) throw notFound('Learned preference');
  res.status(204).end();
});
staffRouter.post('/assistant/learning/reset', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  await resetPersonalizedLearning(pool, auth, clientIp(req));
  res.status(204).end();
});
staffRouter.post('/assistant/learning/versions', async (req, res) => {
  const auth = requirePermission(req, 'reports:view');
  const body = parse(
    z.object({
      description: z.string().trim().min(4).max(400),
      patch: z.object({
        hinglishAliases: z.record(z.string(), z.string()).optional(),
        phraseIntents: z.array(z.object({ phrase: z.string(), intent: z.string(), category: z.string() })).optional(),
        clarificationThreshold: z.number().optional(),
      }).passthrough(),
      autoApproveIfSafe: z.boolean().optional(),
      riskLevel: z.enum(['LOW', 'MODERATE', 'HIGH']).optional(),
    }),
    req.body ?? {},
  );
  if ((body.riskLevel === 'HIGH' || body.riskLevel === 'MODERATE') && auth.role !== 'ADMIN') {
    throw new AppError(403, 'ADMIN_ONLY', 'Non-low-risk learning configuration changes require Admin approval.');
  }
  res.status(201).json(await proposeCandidateVersion(pool, auth, { ...body, patch: body.patch as never, ip: clientIp(req) }));
});
staffRouter.post('/assistant/learning/versions/:version/rollback', async (req, res) => {
  const auth = requireAuth(req);
  const version = parse(z.string().regex(/^v\d+\.\d+\.\d+$/), req.params.version);
  res.json(await rollbackLearningVersion(pool, auth, version, clientIp(req)));
});
staffRouter.post('/assistant/learning/suggestions/:id/decide', async (req, res) => {
  const auth = requirePermission(req, 'reports:view');
  const id = parse(z.uuid(), req.params.id);
  const body = parse(z.object({ decision: z.enum(['approve', 'reject']) }), req.body ?? {});
  res.json(await decideImprovementSuggestion(pool, auth, id, body.decision, clientIp(req)));
});
staffRouter.post('/assistant/learning/eval-cases', async (req, res) => {
  requirePermission(req, 'reports:view');
  const body = parse(
    z.object({
      language: z.enum(['hinglish', 'en', 'hi']).default('hinglish'),
      category: z.string().trim().min(2).max(40).default('hinglish_phrase'),
      expectedRequestCategory: z.string().trim().max(64).optional(),
      command: z.string().trim().min(3).max(500),
      expectedIntents: z.array(z.string().trim().min(1).max(64)).min(1).max(5),
    }),
    req.body ?? {},
  );
  const code = `ADM-${Date.now().toString(36).toUpperCase()}`;
  await pool.query(
    `INSERT INTO assistant_dynamic_eval_cases (case_code, language, category, expected_request_category, command, expected_intents, source, approved)
     VALUES ($1,$2,$3,$4,$5,$6,'ADMIN',true)`,
    [code, body.language, body.category, body.expectedRequestCategory ?? null, body.command, JSON.stringify(body.expectedIntents)],
  );
  res.status(201).json({ caseCode: code });
});
staffRouter.patch('/assistant/learning/patterns/:id', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const id = parse(z.uuid(), req.params.id);
  const body = parse(z.object({ status: z.enum(['DETECTED', 'DISMISSED', 'ADDRESSED']) }), req.body ?? {});
  const r = await pool.query(`UPDATE assistant_patterns SET status = $2 WHERE id = $1 AND (admin_id IS NULL OR admin_id = $3)`, [id, body.status, auth.userId]);
  if ((r.rowCount ?? 0) === 0) throw notFound('Pattern');
  res.status(204).end();
});

// ---- Persistent conversational memory & admin preferences (strictly isolated per authenticated admin)
staffRouter.get('/assistant/conversations', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const q = parse(z.object({ q: z.string().trim().max(120).optional(), limit: z.coerce.number().int().min(1).max(50).optional() }), req.query);
  res.json({ items: await listConversations(pool, auth.userId, q) });
});
staffRouter.get('/assistant/conversations/:id', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const id = parse(z.uuid(), req.params.id);
  const detail = await getConversationDetail(pool, auth.userId, id);
  if (!detail) throw notFound('Conversation');
  res.json(detail);
});
staffRouter.delete('/assistant/conversations/:id', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const id = parse(z.uuid(), req.params.id);
  const ok = await deleteConversation(pool, auth.userId, id);
  if (!ok) throw notFound('Conversation');
  res.status(204).end();
});
staffRouter.get('/assistant/memories', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  res.json({ items: await listMemories(pool, auth.userId) });
});
staffRouter.patch('/assistant/memories/:id', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const id = parse(z.uuid(), req.params.id);
  const body = parse(z.object({ summary: z.string().trim().min(1).max(400).optional(), value: z.unknown().optional() }), req.body ?? {});
  const ok = await updateMemory(pool, auth.userId, id, body);
  if (!ok) throw notFound('Memory');
  res.status(204).end();
});
staffRouter.delete('/assistant/memories/:id', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const id = parse(z.uuid(), req.params.id);
  const ok = await deleteMemory(pool, auth.userId, id);
  if (!ok) throw notFound('Memory');
  res.status(204).end();
});
staffRouter.get('/assistant/preferences', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  res.json(await getPreferences(pool, auth.userId));
});
staffRouter.patch('/assistant/preferences', async (req, res) => {
  const auth = requirePermission(req, 'bookings:review');
  const body = parse(
    z.object({
      preferredLanguage: z.enum(['hinglish', 'en', 'hi']).optional(),
      responseStyle: z.enum(['concise', 'detailed']).optional(),
      dateFormat: z.string().trim().min(4).max(32).optional(),
      numberFormat: z.string().trim().min(2).max(16).optional(),
      vehicleNicknames: z.record(z.string(), z.string().max(40)).optional(),
      preferredTerminology: z.record(z.string(), z.string().max(40)).optional(),
    }),
    req.body ?? {},
  );
  res.json(await updatePreferences(pool, auth.userId, body));
});

// GET /v1/staff/assistant/proposals  (list pending or recent proposals for this admin)
staffRouter.get('/assistant/proposals', async (req, res) => {
  const auth = requireAuth(req);
  const q = parse(
    z.object({
      status: z.enum(['PENDING', 'EXECUTED', 'CANCELLED', 'FAILED', 'EXPIRED']).optional(),
      riskTier: z.enum(['LOW', 'HIGH', 'CRITICAL']).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    }),
    req.query,
  );
  res.json({ items: await listProposals(pool, auth, q) });
});

// GET /v1/staff/assistant/proposals/:id  (single proposal with append-only event timeline)
staffRouter.get('/assistant/proposals/:id', async (req, res) => {
  const auth = requireAuth(req);
  const id = parse(z.uuid(), req.params.id);
  res.json(await getProposalById(pool, auth, id));
});

// POST /v1/staff/assistant/proposals/:id/confirm  (applies the changes the assistant proposed; per-action RBAC enforced inside executeProposalDetailed)
staffRouter.post('/assistant/proposals/:id/confirm', async (req, res) => {
  const auth = requireAuth(req);
  const id = parse(z.uuid(), req.params.id);
  const { language, approvalChannel } = parse(
    z.object({
      language: z.enum(['en', 'hi', 'hinglish']).default('en'),
      approvalChannel: z.enum(['ui_tap', 'voice_confirm']).default('ui_tap'),
    }),
    req.body ?? {},
  );
  res.json(await confirmReply(auth, id, language, clientIp(req), approvalChannel));
});

// POST /v1/staff/assistant/proposals/:id/cancel  (also accepts optional correctionText when admin taps "Galat hai")
staffRouter.post('/assistant/proposals/:id/cancel', async (req, res) => {
  const auth = requireAuth(req);
  const id = parse(z.uuid(), req.params.id);
  const body = parse(z.object({ correctionText: z.string().trim().max(300).optional() }), req.body ?? {});
  await cancelProposal(pool, auth, id, body.correctionText ?? null);
  res.status(204).end();
});

// GET /v1/staff/assistant/stt-vocabulary  (live hotwords from DB + Hinglish STT post-correction map)
staffRouter.get('/assistant/stt-vocabulary', async (req, res) => {
  requirePermission(req, 'bookings:review');
  res.json(await getSttVocabulary(pool));
});

// GET /v1/staff/assistant/feedback/export  (ADMIN only: PII-scrubbed rejected/corrected feedback for offline eval export)
staffRouter.get('/assistant/feedback/export', async (req, res) => {
  const auth = requireAuth(req);
  if (auth.role !== 'ADMIN') throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can export assistant feedback.');
  res.json({ items: await listFeedbackForExport(pool) });
});

// GET /v1/staff/reports/revenue?months=12
staffRouter.get('/reports/revenue', async (req, res) => {
  requirePermission(req, 'reports:view');
  const q = parse(z.object({ months: z.coerce.number().int().min(1).max(36).default(12) }), req.query);
  res.json(await revenueReport(pool, q.months));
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

// ---------------------------------------------------------------- OTA app update metadata (Super Admin ONLY; no credentials stored)

type UpdateRow = {
  id: string;
  channel: 'development' | 'staging' | 'production';
  runtime_version: string;
  update_id: string;
  release_notes: string;
  rollout_percent: number;
  status: 'ACTIVE' | 'ROLLED_BACK';
  published_by_name: string | null;
  rolled_back_by_name: string | null;
  rolled_back_reason: string | null;
  created_at: Date;
  rolled_back_at: Date | null;
};

const mapUpdate = (r: UpdateRow): AppUpdateRelease => ({
  id: r.id,
  channel: r.channel,
  runtimeVersion: r.runtime_version,
  updateId: r.update_id,
  releaseNotes: r.release_notes,
  rolloutPercent: r.rollout_percent,
  status: r.status,
  publishedBy: r.published_by_name,
  rolledBackBy: r.rolled_back_by_name,
  rolledBackReason: r.rolled_back_reason,
  createdAt: r.created_at.toISOString(),
  rolledBackAt: r.rolled_back_at?.toISOString() ?? null,
});

staffRouter.get('/app-updates', async (req, res) => {
  const auth = requireAuth(req);
  if (auth.role !== 'ADMIN') throw new AppError(403, 'ADMIN_ONLY', 'Only a Super Admin can view app update records.');
  const q = parse(
    z.object({
      channel: z.enum(['development', 'staging', 'production']).optional(),
      runtimeVersion: z.string().trim().max(32).optional(),
    }),
    req.query,
  );
  const params: unknown[] = [];
  const where: string[] = ['TRUE'];
  if (q.channel) { params.push(q.channel); where.push(`r.channel = $${params.length}`); }
  if (q.runtimeVersion) { params.push(q.runtimeVersion); where.push(`r.runtime_version = $${params.length}`); }
  const rows = await query<UpdateRow>(
    pool,
    `SELECT r.*, pu.name AS published_by_name, ru.name AS rolled_back_by_name
       FROM app_update_releases r
       LEFT JOIN users pu ON pu.id = r.published_by
       LEFT JOIN users ru ON ru.id = r.rolled_back_by
      WHERE ${where.join(' AND ')}
      ORDER BY r.created_at DESC LIMIT 50`,
    params,
  );
  res.json({ items: rows.map(mapUpdate) });
});

staffRouter.post('/app-updates', async (req, res) => {
  const auth = requireAuth(req);
  if (auth.role !== 'ADMIN') throw new AppError(403, 'ADMIN_ONLY', 'Only a Super Admin can record app update releases.');
  const body = parse(
    z.object({
      channel: z.enum(['development', 'staging', 'production']),
      runtimeVersion: z.string().trim().min(1).max(32),
      updateId: z.string().trim().min(4).max(100),
      releaseNotes: z.string().trim().max(1000).default(''),
      rolloutPercent: z.number().int().min(1).max(100).default(100),
    }),
    req.body ?? {},
  );
  const row = await one<UpdateRow>(
    pool,
    `INSERT INTO app_update_releases (channel, runtime_version, update_id, release_notes, rollout_percent, published_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *, (SELECT name FROM users WHERE id = $6) AS published_by_name, NULL::text AS rolled_back_by_name`,
    [body.channel, body.runtimeVersion, body.updateId, body.releaseNotes, body.rolloutPercent, auth.userId],
  );
  await audit(pool, { actor: auth, action: 'app_update.recorded', entityType: 'app_update', entityId: row!.id, after: body, ip: clientIp(req) });
  res.status(201).json(mapUpdate(row!));
});

staffRouter.post('/app-updates/:id/rollback', async (req, res) => {
  const auth = requireAuth(req);
  if (auth.role !== 'ADMIN') throw new AppError(403, 'ADMIN_ONLY', 'Only a Super Admin can mark an app update rolled back.');
  const id = parse(z.uuid(), req.params.id);
  const body = parse(z.object({ reason: z.string().trim().min(5).max(300) }), req.body ?? {});
  const row = await one<UpdateRow>(
    pool,
    `UPDATE app_update_releases
        SET status = 'ROLLED_BACK', rolled_back_by = $2, rolled_back_reason = $3, rolled_back_at = now()
      WHERE id = $1
      RETURNING *, (SELECT name FROM users WHERE id = published_by) AS published_by_name, (SELECT name FROM users WHERE id = $2) AS rolled_back_by_name`,
    [id, auth.userId, body.reason],
  );
  if (!row) throw notFound('App update release');
  await audit(pool, { actor: auth, action: 'app_update.rolled_back', entityType: 'app_update', entityId: id, after: { updateId: row.update_id, reason: body.reason }, ip: clientIp(req) });
  res.json(mapUpdate(row));
});
