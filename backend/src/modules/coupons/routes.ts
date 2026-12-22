/**
 * Coupon API routes:
 * - Admin management under /v1/staff/coupons (mounted inside staffRouter via /coupons)
 * - Customer quote validation via POST /v1/quotes (with optional couponCode) & POST /v1/coupons/validate
 */
import { Router } from 'express';
import { z } from 'zod';
import { pool, tx } from '../../db/pool.ts';
import { badRequest, notFound } from '../../lib/errors.ts';
import { clientIp, parse, requirePermission } from '../../lib/http.ts';
import {
  archiveCoupon,
  couponBodySchema,
  createCoupon,
  getCouponAnalytics,
  getCouponById,
  listCouponRedemptions,
  listCoupons,
  updateCoupon,
} from './service.ts';

export const staffCouponsRouter = Router();

staffCouponsRouter.get('/', async (req, res) => {
  requirePermission(req, 'bookings:review');
  const q = parse(z.object({ q: z.string().trim().max(60).optional(), status: z.string().trim().max(24).optional() }), req.query);
  res.json({ items: await listCoupons(pool, q) });
});

staffCouponsRouter.get('/analytics', async (req, res) => {
  requirePermission(req, 'reports:view');
  res.json(await getCouponAnalytics(pool));
});

staffCouponsRouter.get('/redemptions', async (req, res) => {
  requirePermission(req, 'bookings:review');
  const q = parse(z.object({ couponId: z.uuid().optional() }), req.query);
  res.json({ items: await listCouponRedemptions(pool, q.couponId) });
});

staffCouponsRouter.get('/:id', async (req, res) => {
  requirePermission(req, 'bookings:review');
  const c = await getCouponById(pool, parse(z.uuid(), req.params.id));
  if (!c) throw notFound('Coupon');
  res.json(c);
});

staffCouponsRouter.post('/', async (req, res) => {
  const auth = requirePermission(req, 'pricing:manage');
  const body = parse(couponBodySchema, req.body);
  const created = await tx((db) => createCoupon(db, auth, body, clientIp(req)));
  res.status(201).json(created);
});

staffCouponsRouter.patch('/:id', async (req, res) => {
  const auth = requirePermission(req, 'pricing:manage');
  const id = parse(z.uuid(), req.params.id);
  const body = parse(couponBodySchema.partial(), req.body ?? {});
  const updated = await tx((db) => updateCoupon(db, auth, id, body, clientIp(req)));
  res.json(updated);
});

staffCouponsRouter.post('/:id/status', async (req, res) => {
  const auth = requirePermission(req, 'pricing:manage');
  const id = parse(z.uuid(), req.params.id);
  const { status } = parse(z.object({ status: z.enum(['ACTIVE', 'PAUSED', 'INACTIVE']) }), req.body ?? {});
  const updated = await tx((db) => updateCoupon(db, auth, id, { status }, clientIp(req)));
  res.json(updated);
});

staffCouponsRouter.delete('/:id', async (req, res) => {
  const auth = requirePermission(req, 'pricing:manage');
  const id = parse(z.uuid(), req.params.id);
  if (!id) throw badRequest('INVALID_ID', 'Invalid coupon ID.');
  await tx((db) => archiveCoupon(db, auth, id, clientIp(req)));
  res.status(204).end();
});
