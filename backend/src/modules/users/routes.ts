import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { one, pool, query, tx, pgCode, PG_UNIQUE_VIOLATION } from '../../db/pool.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { clientIp, parse, requireAuth } from '../../lib/http.ts';
import { consume } from '../../lib/rate-limit.ts';
import { audit } from '../../lib/audit.ts';
import { getSettings } from '../../lib/settings.ts';
import { normalizeEmail, normalizePhone } from '../../lib/format.ts';
import { removeDocument } from '../../integrations/storage.ts';
import { currentDocuments, MAX_DOCUMENT_BYTES, storeDocument, toDocument } from '../documents/service.ts';
import { revokeAllForUser } from '../auth/sessions.ts';
import { config } from '../../config.ts';
import { verifyGoogleIdToken } from '../../integrations/google.ts';
import { AppError, unauthorized } from '../../lib/errors.ts';
import { findUserById, toUser, type UserRow } from './repo.ts';
import { toSummary, VEHICLE_COLUMNS, type VehicleRow } from '../vehicles/repo.ts';
import { toPayment } from '../bookings/view.ts';
import { notifyStaff } from '../notifications/service.ts';
import { ACTIVE_STATUSES } from '../bookings/service.ts';
import type { AppNotification, DocumentRequirements, DocumentType, Paginated, Payment, SupportTicket, UserDocument } from '../../../../shared/api-types.ts';

export const meRouter = Router();
export const supportRouter = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1, fields: 4 } });

// GET /v1/me
meRouter.get('/', async (req, res) => {
  const auth = requireAuth(req);
  res.json(toUser((await findUserById(pool, auth.userId))!));
});

// PATCH /v1/me
meRouter.patch('/', async (req, res) => {
  const auth = requireAuth(req);
  const body = parse(
    z.object({
      name: z.string().trim().min(2, 'Enter your full name.').max(80).optional(),
      email: z.email('Enter a valid email address.').max(254).nullable().optional(),
      address: z.string().trim().min(10, 'Enter your full address.').max(300).nullable().optional(),
      cityCode: z.string().regex(/^[A-Z_]{2,32}$/).nullable().optional(),
      emergencyContact: z.string().trim().max(16).nullable().optional(),
    }),
    req.body,
  );
  const current = (await findUserById(pool, auth.userId))!;
  const sets: string[] = [];
  const params: unknown[] = [auth.userId];
  const set = (col: string, v: unknown) => {
    params.push(v);
    sets.push(`${col} = $${params.length}`);
  };
  if (body.name !== undefined) set('name', body.name);
  if (body.address !== undefined) set('address', body.address);
  if (body.cityCode !== undefined) {
    if (body.cityCode && !(await one(pool, 'SELECT 1 FROM cities WHERE code = $1', [body.cityCode]))) throw badRequest('INVALID_CITY', 'Choose a city we serve.', { cityCode: 'Choose a city we serve.' });
    set('city_code', body.cityCode);
  }
  if (body.emergencyContact !== undefined) set('emergency_contact', body.emergencyContact ? normalizePhone(body.emergencyContact, 'emergencyContact') : null);
  if (body.email !== undefined) {
    const email = body.email ? normalizeEmail(body.email) : null;
    if (email !== current.email) {
      // A few email changes a day: "already used" answers must not become a way to list who has an account,
      // including staff sign-in IDs (security review, 23 Nov).
      await consume(`email-change:${auth.userId}`, 5, 86_400, 'You have changed your email several times today. Try again tomorrow.');
      if (!email && !current.phone) throw badRequest('EMAIL_REQUIRED', 'Your account needs an email or phone number.');
      set('email', email);
      sets.push('email_verified_at = NULL');
    }
  }
  if (!sets.length) {
    res.json(toUser(current));
    return;
  }
  try {
    const updated = await one<UserRow>(pool, `UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, params);
    res.json(toUser(updated!));
  } catch (err) {
    if (pgCode(err) === PG_UNIQUE_VIOLATION) throw conflict('EMAIL_TAKEN', 'That email is already used by another account.');
    throw err;
  }
});

// DELETE /v1/me  (account deletion, required by Google Play and the App Store)
meRouter.delete('/', async (req, res) => {
  const auth = requireAuth(req);
  const active = await one(pool, `SELECT 1 FROM bookings WHERE user_id = $1 AND status = ANY($2)`, [auth.userId, ACTIVE_STATUSES]);
  if (active) throw conflict('ACTIVE_BOOKINGS', 'Cancel or finish your current bookings before deleting your account.');
  const keys = await tx(async (db) => {
    const docs = await query<{ storage_key: string }>(db, `SELECT storage_key FROM documents WHERE user_id = $1 AND status <> 'DELETED'`, [auth.userId]);
    await db.query(`UPDATE documents SET status = 'DELETED' WHERE user_id = $1`, [auth.userId]);
    // Personal details are erased. Past booking records keep the name and contact on the booking itself,
    // because tax and accounting rules require transaction records to be retained.
    await db.query(
      `UPDATE users SET name = NULL, email = NULL, phone = NULL, password_hash = NULL, apple_sub = NULL, google_sub = NULL, address = NULL, emergency_contact = NULL,
              status = 'DELETED', deleted_at = now(), updated_at = now() WHERE id = $1`,
      [auth.userId],
    );
    await db.query('DELETE FROM devices WHERE user_id = $1', [auth.userId]);
    await db.query('DELETE FROM wishlist WHERE user_id = $1', [auth.userId]);
    await db.query('DELETE FROM notifications WHERE user_id = $1', [auth.userId]);
    await revokeAllForUser(db, auth.userId, 'account_deleted');
    await audit(db, { actor: auth, action: 'user.deleted', entityType: 'user', entityId: auth.userId, ip: clientIp(req) });
    return docs.map((d) => d.storage_key);
  });
  await Promise.all(keys.map((k) => removeDocument(k)));
  res.status(204).end();
});

// GET /v1/me/documents
// POST /v1/me/google  (connect a Google account to the signed-in account)
meRouter.post('/google', async (req, res) => {
  const auth = requireAuth(req);
  if (!config.googleSignInEnabled) throw new AppError(503, 'FEATURE_DISABLED', 'Google sign-in is not available yet.');
  const body = parse(z.object({ idToken: z.string().min(40).max(4096) }), req.body);
  await consume(`google-link:${auth.userId}`, 10, 900);
  const google = await verifyGoogleIdToken(body.idToken);
  if (!google) throw unauthorized('Google sign-in could not be verified. Please try again.', 'GOOGLE_TOKEN_INVALID');
  try {
    const user = await tx(async (client) => {
      const other = await one<{ id: string }>(client, `SELECT id FROM users WHERE google_sub = $1 AND status <> 'DELETED'`, [google.sub]);
      if (other && other.id !== auth.userId) throw conflict('GOOGLE_IN_USE', 'This Google account is already connected to another Paradise account.');
      const current = (await findUserById(client, auth.userId))!;
      if (current.google_sub && current.google_sub !== google.sub) throw conflict('GOOGLE_ALREADY_LINKED', 'Disconnect your current Google account first.');
      // Google proves the email: verify a matching email, or fill in a missing one if nobody else uses it.
      let emailUpdate = '';
      const params: unknown[] = [auth.userId, google.sub];
      if (google.emailVerified && current.email === google.email) emailUpdate = ', email_verified_at = COALESCE(email_verified_at, now())';
      else if (google.emailVerified && !current.email) {
        const taken = await one<{ id: string }>(client, `SELECT id FROM users WHERE email = $1 AND status <> 'DELETED'`, [google.email]);
        if (!taken) {
          emailUpdate = ', email = $3, email_verified_at = now()';
          params.push(google.email);
        }
      }
      const updated = (await one<UserRow>(client, `UPDATE users SET google_sub = $2${emailUpdate}, updated_at = now() WHERE id = $1 RETURNING *`, params))!;
      await audit(client, { actor: auth, action: 'user.google_linked', entityType: 'user', entityId: auth.userId, after: { via: 'profile' }, ip: clientIp(req) });
      return updated;
    });
    res.json(toUser(user));
  } catch (err) {
    if (pgCode(err) === PG_UNIQUE_VIOLATION) throw conflict('GOOGLE_IN_USE', 'This Google account is already connected to another Paradise account.');
    throw err;
  }
});

// DELETE /v1/me/google  (disconnect Google; refused if it is the only way left to sign in)
meRouter.delete('/google', async (req, res) => {
  const auth = requireAuth(req);
  const user = await tx(async (client) => {
    const current = (await findUserById(client, auth.userId))!;
    if (!current.google_sub) return current;
    if (!current.phone && !current.password_hash && !current.email) {
      throw badRequest('LAST_SIGN_IN_METHOD', 'Add a phone number or password first, so you can still sign in.');
    }
    const updated = (await one<UserRow>(client, `UPDATE users SET google_sub = NULL, updated_at = now() WHERE id = $1 RETURNING *`, [auth.userId]))!;
    await audit(client, { actor: auth, action: 'user.google_unlinked', entityType: 'user', entityId: auth.userId, ip: clientIp(req) });
    return updated;
  });
  res.json(toUser(user));
});

meRouter.get('/documents', async (req, res) => {
  const auth = requireAuth(req);
  const settings = await getSettings();
  const requirements: DocumentRequirements = {
    required: settings.requireAadhaar ? ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK'] : ['DL_FRONT', 'DL_BACK'],
    maxBytes: MAX_DOCUMENT_BYTES,
    acceptedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
  };
  const documents: UserDocument[] = (await currentDocuments(pool, auth.userId)).map(toDocument);
  res.json({ documents, requirements });
});

// POST /v1/me/documents  (multipart: type, file)
// Signed-in check before the file is read, so anonymous requests cannot make the API buffer uploads.
const signedInFirst = (req: Request, _res: Response, next: NextFunction) => {
  requireAuth(req);
  next();
};
meRouter.post('/documents', signedInFirst, upload.single('file'), async (req, res) => {
  const auth = requireAuth(req);
  await consume(`docs:${auth.userId}`, 30, 3600, 'Too many uploads. Please try again later.');
  const { type } = parse(z.object({ type: z.enum(['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK']) }), req.body);
  if (!req.file) throw badRequest('FILE_REQUIRED', 'Choose a photo to upload.');
  const doc = await tx(async (db) => {
    const row = await storeDocument(db, auth.userId, type as DocumentType, req.file!.buffer);
    await audit(db, { actor: auth, action: 'document.uploaded', entityType: 'document', entityId: row.id, after: { type, sizeBytes: req.file!.size }, ip: clientIp(req) });
    return row;
  });
  res.status(201).json(toDocument(doc));
});

// Favourites
meRouter.get('/wishlist', async (req, res) => {
  const auth = requireAuth(req);
  const rows = await query<VehicleRow>(pool, `SELECT ${VEHICLE_COLUMNS} FROM wishlist w JOIN vehicles v ON v.id = w.vehicle_id WHERE w.user_id = $1 AND v.is_active ORDER BY w.created_at DESC`, [auth.userId]);
  res.json(rows.map(toSummary));
});
meRouter.put('/wishlist/:vehicleId', async (req, res) => {
  const auth = requireAuth(req);
  const vehicleId = parse(z.string().regex(/^[a-z0-9-]{2,64}$/), req.params.vehicleId);
  if (!(await one(pool, 'SELECT 1 FROM vehicles WHERE id = $1', [vehicleId]))) throw notFound('Car');
  await pool.query('INSERT INTO wishlist (user_id, vehicle_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [auth.userId, vehicleId]);
  res.status(204).end();
});
meRouter.delete('/wishlist/:vehicleId', async (req, res) => {
  const auth = requireAuth(req);
  const vehicleId = parse(z.string().regex(/^[a-z0-9-]{2,64}$/), req.params.vehicleId);
  await pool.query('DELETE FROM wishlist WHERE user_id = $1 AND vehicle_id = $2', [auth.userId, vehicleId]);
  res.status(204).end();
});

// Notifications inbox
meRouter.get('/notifications', async (req, res) => {
  const auth = requireAuth(req);
  const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(50).default(30), cursor: z.string().max(20).optional() }), req.query);
  const offset = q.cursor ? Number.parseInt(Buffer.from(q.cursor, 'base64url').toString(), 10) || 0 : 0;
  const rows = await query<{ id: string; type: string; title: string; body: string; link: string | null; read_at: Date | null; created_at: Date }>(
    pool,
    'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3',
    [auth.userId, q.limit + 1, offset],
  );
  const unread = await one<{ n: number }>(pool, 'SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [auth.userId]);
  const items: AppNotification[] = rows.slice(0, q.limit).map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link, readAt: n.read_at?.toISOString() ?? null, createdAt: n.created_at.toISOString() }));
  res.json({ items, nextCursor: rows.length > q.limit ? Buffer.from(String(offset + q.limit)).toString('base64url') : null, unreadCount: unread?.n ?? 0 });
});
meRouter.post('/notifications/read', async (req, res) => {
  const auth = requireAuth(req);
  const body = parse(z.object({ ids: z.array(z.uuid()).max(100).optional() }), req.body ?? {});
  if (body.ids?.length) await pool.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND id = ANY($2) AND read_at IS NULL', [auth.userId, body.ids]);
  else await pool.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [auth.userId]);
  res.status(204).end();
});

// Push devices (FCM registration tokens)
meRouter.post('/devices', async (req, res) => {
  const auth = requireAuth(req);
  const body = parse(z.object({ token: z.string().min(20).max(4096), platform: z.enum(['android', 'ios']) }), req.body);
  await pool.query(
    `INSERT INTO devices (user_id, push_token, platform) VALUES ($1, $2, $3)
     ON CONFLICT (push_token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, last_seen_at = now()`,
    [auth.userId, body.token, body.platform],
  );
  res.status(204).end();
});
meRouter.delete('/devices', async (req, res) => {
  const auth = requireAuth(req);
  const body = parse(z.object({ token: z.string().min(20).max(4096) }), req.body);
  await pool.query('DELETE FROM devices WHERE user_id = $1 AND push_token = $2', [auth.userId, body.token]);
  res.status(204).end();
});

// Payment history
meRouter.get('/payments', async (req, res) => {
  const auth = requireAuth(req);
  const rows = await query<Parameters<typeof toPayment>[0] & { reference: string }>(
    pool,
    `SELECT p.*, b.reference FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE p.user_id = $1 AND p.status <> 'CREATED' ORDER BY p.created_at DESC LIMIT 100`,
    [auth.userId],
  );
  res.json({ items: rows.map((r) => toPayment(r, r.reference)), nextCursor: null } satisfies Paginated<Payment>);
});

// Support tickets
supportRouter.post('/tickets', async (req, res) => {
  const auth = requireAuth(req);
  await consume(`support:${auth.userId}`, 10, 3600, 'You have sent several messages recently. We will reply soon.');
  const body = parse(
    z.object({
      subject: z.string().trim().min(3, 'Add a short subject.').max(120),
      message: z.string().trim().min(10, 'Tell us a little more so we can help.').max(4000),
      bookingReference: z.string().trim().regex(/^PCR\d+$/, 'Booking references look like PCR100001.').optional(),
    }),
    req.body,
  );
  let bookingId: string | null = null;
  if (body.bookingReference) {
    const b = await one<{ id: string }>(pool, 'SELECT id FROM bookings WHERE reference = $1 AND user_id = $2', [body.bookingReference, auth.userId]);
    if (!b) throw badRequest('BOOKING_NOT_FOUND', 'We could not find that booking on your account.', { bookingReference: 'Not found on your account.' });
    bookingId = b.id;
  }
  const t = await one<{ id: string; created_at: Date }>(pool, 'INSERT INTO support_tickets (user_id, booking_id, subject, message) VALUES ($1, $2, $3, $4) RETURNING id, created_at', [auth.userId, bookingId, body.subject, body.message]);
  await notifyStaff('users:manage', { type: 'STAFF_SUPPORT_TICKET', title: 'New support request', body: body.subject, link: null });
  res.status(201).json({ id: t!.id, subject: body.subject, message: body.message, bookingReference: body.bookingReference ?? null, status: 'OPEN', createdAt: t!.created_at.toISOString() } satisfies SupportTicket);
});
supportRouter.get('/tickets', async (req, res) => {
  const auth = requireAuth(req);
  const rows = await query<{ id: string; subject: string; message: string; reference: string | null; status: 'OPEN' | 'RESOLVED'; created_at: Date }>(
    pool,
    'SELECT t.id, t.subject, t.message, b.reference, t.status, t.created_at FROM support_tickets t LEFT JOIN bookings b ON b.id = t.booking_id WHERE t.user_id = $1 ORDER BY t.created_at DESC LIMIT 50',
    [auth.userId],
  );
  res.json(rows.map((r) => ({ id: r.id, subject: r.subject, message: r.message, bookingReference: r.reference, status: r.status, createdAt: r.created_at.toISOString() }) satisfies SupportTicket));
});
