import { Router, type Request } from 'express';
import { z } from 'zod';
import { pool, one, tx, pgCode, PG_UNIQUE_VIOLATION } from '../../db/pool.ts';
import { audit } from '../../lib/audit.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { clientIp, parse, requirePermission, type AuthContext } from '../../lib/http.ts';
import { consume } from '../../lib/rate-limit.ts';
import { fleetTracking, listTrackers, syncLatest, trackerProviderForNewDevices, trackingHistory, unitTracking } from './service.ts';

/**
 * Fleet GPS tracking for staff (mounted at /v1/staff/tracking, behind staffOnly). Locations are never public:
 * every route needs a staff permission, history needs its own (it shows where customers drove), and views are
 * audited. Tracker credentials never leave the backend; apps only ever see normalised positions.
 */
export const trackingRouter = Router();

const AUDIT_EVERY_MS = 10 * 60_000;
const lastAudit = new Map<string, number>();

/** The live map refreshes every few seconds; record a view at most once per 10 minutes per person and subject. */
async function auditView(req: Request, auth: AuthContext, action: string, entityType: string, entityId: string, after?: unknown): Promise<void> {
  const key = `${auth.userId}:${action}:${entityId}`;
  const now = Date.now();
  if ((lastAudit.get(key) ?? 0) > now - AUDIT_EVERY_MS) return;
  lastAudit.set(key, now);
  if (lastAudit.size > 5000) for (const [k, t] of lastAudit) if (t < now - AUDIT_EVERY_MS) lastAudit.delete(k);
  await audit(pool, { actor: auth, action, entityType, entityId, after, ip: clientIp(req) });
}

const unitIdSchema = z.uuid('Car not found.');

// GET /v1/staff/tracking/fleet: every active car with its last known position and tracker status.
trackingRouter.get('/fleet', async (req, res) => {
  const auth = requirePermission(req, 'tracking:view');
  await auditView(req, auth, 'tracking.fleet.view', 'fleet', 'all');
  res.set('Cache-Control', 'no-store, private').json(await fleetTracking(pool));
});

// GET /v1/staff/tracking/units/:unitId: one car's live tracking card.
trackingRouter.get('/units/:unitId', async (req, res) => {
  const auth = requirePermission(req, 'tracking:view');
  const unitId = parse(unitIdSchema, req.params.unitId);
  const result = await unitTracking(pool, unitId);
  if (!result) throw notFound('Car');
  await auditView(req, auth, 'tracking.unit.view', 'vehicle_unit', unitId);
  res.set('Cache-Control', 'no-store, private').json({ ...result.meta, vehicles: [result.vehicle] });
});

const MAX_RANGE_DAYS = 7;
const historyQuery = z
  .object({
    from: z.iso.datetime({ offset: true, message: 'Choose a valid start time.' }).optional(),
    to: z.iso.datetime({ offset: true, message: 'Choose a valid end time.' }).optional(),
  })
  .transform((q) => {
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 24 * 3_600_000);
    return { from, to };
  });

// GET /v1/staff/tracking/units/:unitId/history?from&to: recorded route, trips and stops (max 7 days per request).
trackingRouter.get('/units/:unitId/history', async (req, res) => {
  const auth = requirePermission(req, 'tracking:history');
  const unitId = parse(unitIdSchema, req.params.unitId);
  const { from, to } = parse(historyQuery, req.query);
  if (from >= to) throw badRequest('INVALID_RANGE', 'The start must be before the end.');
  if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 86_400_000) throw badRequest('RANGE_TOO_LONG', `Choose ${MAX_RANGE_DAYS} days or less.`);
  if (to.getTime() > Date.now() + 3_600_000) throw badRequest('INVALID_RANGE', 'The end cannot be in the future.');
  const unit = await one<{ id: string }>(pool, 'SELECT id FROM vehicle_units WHERE id = $1', [unitId]);
  if (!unit) throw notFound('Car');
  await consume(`tracking-history:${auth.userId}`, 120, 3600, 'Too many history requests. Please wait a little.');
  // History is sensitive (where a renter drove): every request is recorded, not throttled.
  await audit(pool, { actor: auth, action: 'tracking.history.view', entityType: 'vehicle_unit', entityId: unitId, after: { from: from.toISOString(), to: to.toISOString() }, ip: clientIp(req) });
  res.set('Cache-Control', 'no-store, private').json(await trackingHistory(pool, unitId, from, to));
});

// GET /v1/staff/tracking/trackers: every tracker and the car it is linked to.
trackingRouter.get('/trackers', async (req, res) => {
  requirePermission(req, 'vehicles:manage');
  res.set('Cache-Control', 'no-store, private').json(await listTrackers(pool));
});

const linkBody = z.object({
  deviceId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._:-]{3,64}$/, 'Enter the tracker’s device ID or IMEI (letters, digits, - . _ :).'),
  label: z.string().trim().max(80).optional(),
});

// PUT /v1/staff/tracking/units/:unitId/tracker: link a tracker (by device ID / IMEI) to a car, replacing any other.
trackingRouter.put('/units/:unitId/tracker', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const unitId = parse(unitIdSchema, req.params.unitId);
  const body = parse(linkBody, req.body);
  const provider = trackerProviderForNewDevices();
  try {
    await tx(async (db) => {
      const unit = await one<{ id: string }>(db, `SELECT id FROM vehicle_units WHERE id = $1 AND status = 'ACTIVE' FOR UPDATE`, [unitId]);
      if (!unit) throw notFound('Car');
      const existing = await one<{ id: string; unit_id: string | null }>(db, 'SELECT id, unit_id FROM gps_trackers WHERE provider = $1 AND device_id = $2 FOR UPDATE', [provider, body.deviceId]);
      if (existing?.unit_id && existing.unit_id !== unitId) throw conflict('TRACKER_IN_USE', 'This tracker is already linked to another car. Unlink it there first.');
      const before = await one<{ device_id: string }>(db, 'SELECT device_id FROM gps_trackers WHERE unit_id = $1', [unitId]);
      await db.query('UPDATE gps_trackers SET unit_id = NULL, updated_at = now() WHERE unit_id = $1 AND NOT (provider = $2 AND device_id = $3)', [unitId, provider, body.deviceId]);
      if (existing) await db.query('UPDATE gps_trackers SET unit_id = $2, label = COALESCE($3, label), updated_at = now() WHERE id = $1', [existing.id, unitId, body.label ?? null]);
      else await db.query('INSERT INTO gps_trackers (provider, device_id, label, unit_id) VALUES ($1, $2, $3, $4)', [provider, body.deviceId, body.label ?? null, unitId]);
      await audit(db, { actor: auth, action: 'tracking.tracker.link', entityType: 'vehicle_unit', entityId: unitId, before: before ? { deviceId: before.device_id } : null, after: { provider, deviceId: body.deviceId }, ip: clientIp(req) });
    });
  } catch (err) {
    if (pgCode(err) === PG_UNIQUE_VIOLATION) throw conflict('TRACKER_IN_USE', 'This tracker is already linked to another car.');
    throw err;
  }
  const result = await unitTracking(pool, unitId);
  res.json(result ? { ...result.meta, vehicles: [result.vehicle] } : null);
});

// DELETE /v1/staff/tracking/units/:unitId/tracker: unlink (history is kept with the tracker).
trackingRouter.delete('/units/:unitId/tracker', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  const unitId = parse(unitIdSchema, req.params.unitId);
  await tx(async (db) => {
    const t = await one<{ id: string; device_id: string }>(db, 'SELECT id, device_id FROM gps_trackers WHERE unit_id = $1 FOR UPDATE', [unitId]);
    if (!t) throw notFound('Tracker');
    await db.query('UPDATE gps_trackers SET unit_id = NULL, updated_at = now() WHERE id = $1', [t.id]);
    await audit(db, { actor: auth, action: 'tracking.tracker.unlink', entityType: 'vehicle_unit', entityId: unitId, before: { deviceId: t.device_id }, ip: clientIp(req) });
  });
  res.status(204).end();
});

// POST /v1/staff/tracking/sync: refresh now (e.g. after linking a tracker). Rate limited; ignores back-off once.
trackingRouter.post('/sync', async (req, res) => {
  const auth = requirePermission(req, 'vehicles:manage');
  await consume(`tracking-sync:${auth.userId}`, 6, 60, 'Please wait a moment before refreshing again.');
  const r = await syncLatest(new Date(), { force: true });
  res.json({ stored: r.stored, received: r.received, error: r.error, skipped: r.skipped ?? null });
});
