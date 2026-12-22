/**
 * Refund approval (D-037). Every refund starts as a request (bookings/service.ts `requestRefund`): a cancellation by
 * the customer or by staff, a deposit return, or a payment error. Only an admin (role ADMIN) approves it, choosing the
 * amount (at most what is still refundable), or rejects it with a note. Approval creates the refund rows, which are
 * sent to Razorpay after commit (or settled at the counter for cash payments).
 */
import { one, pool, query, tx, type Db } from '../../db/pool.ts';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.ts';
import { audit } from '../../lib/audit.ts';
import { formatRupees } from '../../lib/format.ts';
import { emitRealtime } from '../../lib/realtime.ts';
import type { AuthContext } from '../../lib/http.ts';
import { netPaid, queueRefund, type RefundPurpose } from '../bookings/service.ts';
import { notify } from '../notifications/service.ts';
import { processRefunds } from '../payments/service.ts';
import type { RefundGatewayStatus, RefundRequestStatus, StaffRefundRequest } from '../../../../shared/api-types.ts';

type RequestRow = {
  id: string;
  booking_id: string;
  purpose: RefundPurpose;
  suggested_paise: number;
  reason: string;
  status: RefundRequestStatus;
  requested_by: string | null;
  approved_paise: number | null;
  decided_by: string | null;
  decided_at: Date | null;
  decision_note: string | null;
  created_at: Date;
};

export type RefundListFilter = 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED' | 'DECIDED' | 'ALL';

const PURPOSE_LABEL: Record<RefundPurpose, string> = { CANCELLATION: 'Cancellation', DEPOSIT: 'Deposit return', ADJUSTMENT: 'Payment error' };

/** The admin's list: unified status/city/search filtering with truthful gateway/payout status. */
export async function listRefundRequests(
  status: RefundListFilter,
  opts: { city?: string; q?: string; limit?: number } = {},
): Promise<StaffRefundRequest[]> {
  const params: unknown[] = [];
  const where: string[] = [];
  if (status === 'PENDING') where.push(`q.status = 'PENDING'`);
  else if (status === 'APPROVED') where.push(`q.status = 'APPROVED' AND COALESCE(rf.processed_count, 0) < COALESCE(rf.total_count, 1)`);
  else if (status === 'COMPLETED') where.push(`q.status = 'APPROVED' AND COALESCE(rf.total_count, 0) > 0 AND rf.processed_count = rf.total_count`);
  else if (status === 'REJECTED') where.push(`q.status = 'REJECTED'`);
  else if (status === 'DECIDED') where.push(`q.status <> 'PENDING'`);

  if (opts.city) {
    params.push(opts.city);
    where.push(`b.pickup_city = $${params.length}`);
  }
  if (opts.q?.trim()) {
    params.push(`%${opts.q.trim().replace(/[%_\\]/g, '\\$&')}%`);
    where.push(`(b.reference ILIKE $${params.length} OR b.customer_name ILIKE $${params.length} OR b.customer_phone ILIKE $${params.length})`);
  }
  const limit = Math.min(200, Math.max(1, opts.limit ?? 200));
  params.push(limit);

  const rows = await query<
    RequestRow & {
      reference: string;
      pickup_city: string | null;
      customer_name: string | null;
      customer_phone: string | null;
      vehicle: string | null;
      paid: number;
      refunded: number;
      requester: string | null;
      requester_role: string | null;
      decider: string | null;
      total_count: number;
      processed_count: number;
      failed_count: number;
      processed_paise: number;
      pending_offline_id: string | null;
    }
  >(
    pool,
    `SELECT q.*, b.reference, b.pickup_city, b.customer_name, b.customer_phone,
            (SELECT v.name FROM vehicle_units u JOIN vehicles v ON v.id = u.vehicle_id WHERE u.id = b.unit_id) AS vehicle,
            COALESCE((SELECT sum(amount_paise) FROM payments WHERE booking_id = b.id AND status = 'CAPTURED'), 0)::int AS paid,
            COALESCE((SELECT sum(amount_paise) FROM refunds WHERE booking_id = b.id AND status <> 'FAILED'), 0)::int AS refunded,
            ru.name AS requester, ru.role AS requester_role, du.name AS decider,
            COALESCE(rf.total_count, 0)::int AS total_count,
            COALESCE(rf.processed_count, 0)::int AS processed_count,
            COALESCE(rf.failed_count, 0)::int AS failed_count,
            COALESCE(rf.processed_paise, 0)::int AS processed_paise,
            rf.pending_offline_id
       FROM refund_requests q
       JOIN bookings b ON b.id = q.booking_id
       LEFT JOIN users ru ON ru.id = q.requested_by
       LEFT JOIN users du ON du.id = q.decided_by
       LEFT JOIN LATERAL (
         SELECT count(*) AS total_count,
                count(*) FILTER (WHERE r.status = 'PROCESSED') AS processed_count,
                count(*) FILTER (WHERE r.status = 'FAILED') AS failed_count,
                COALESCE(sum(r.amount_paise) FILTER (WHERE r.status = 'PROCESSED'), 0) AS processed_paise,
                (SELECT r2.id FROM refunds r2 JOIN payments p2 ON p2.id = r2.payment_id
                  WHERE r2.request_id = q.id AND r2.status = 'PENDING' AND p2.provider = 'OFFLINE' LIMIT 1) AS pending_offline_id
           FROM refunds r
          WHERE r.request_id = q.id
       ) rf ON TRUE
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY ${status === 'PENDING' ? 'q.created_at ASC' : 'COALESCE(q.decided_at, q.created_at) DESC'}
      LIMIT $${params.length}`,
    params,
  );
  return rows.map((r) => {
    let gatewayStatus: RefundGatewayStatus | null = null;
    if (r.status === 'APPROVED') {
      if (r.total_count > 0 && r.processed_count === r.total_count) gatewayStatus = 'PROCESSED';
      else if (r.failed_count > 0 && r.processed_count === 0) gatewayStatus = 'FAILED';
      else gatewayStatus = 'PENDING';
    }
    return {
      id: r.id,
      bookingId: r.booking_id,
      bookingReference: r.reference,
      customerName: r.customer_name,
      customerPhone: r.customer_phone,
      vehicleName: r.vehicle,
      pickupCity: r.pickup_city,
      purpose: r.purpose,
      purposeLabel: PURPOSE_LABEL[r.purpose],
      reason: r.reason,
      status: r.status,
      suggestedPaise: r.suggested_paise,
      paidPaise: r.paid,
      refundablePaise: Math.max(0, r.paid - r.refunded),
      approvedPaise: r.approved_paise,
      gatewayStatus,
      gatewayProcessedPaise: r.processed_paise,
      pendingOfflineRefundId: r.pending_offline_id,
      note: r.decision_note,
      requestedBy: r.requested_by ? (r.requester_role === 'CUSTOMER' ? 'Customer' : (r.requester ?? 'Staff')) : 'System',
      decidedBy: r.decided_by ? (r.decider ?? 'Admin') : null,
      createdAt: r.created_at.toISOString(),
      decidedAt: r.decided_at?.toISOString() ?? null,
    };
  });
}

function assertAdmin(auth: AuthContext) {
  if (auth.role !== 'ADMIN') throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can approve or reject refunds.');
}

async function lockPending(db: Db, id: string): Promise<RequestRow & { reference: string; user_id: string }> {
  const r = await one<RequestRow & { reference: string; user_id: string }>(
    db,
    `SELECT q.*, b.reference, b.user_id FROM refund_requests q JOIN bookings b ON b.id = q.booking_id WHERE q.id = $1 FOR UPDATE OF q`,
    [id],
  );
  if (!r) throw notFound('Refund request');
  if (r.status !== 'PENDING') throw conflict('ALREADY_DECIDED', r.status === 'APPROVED' ? 'This refund was already approved.' : 'This refund was already rejected.');
  return r;
}

/** Approves a refund for `amountPaise` (1 paisa up to what is still refundable now). Sends it after commit. */
export async function approveRefund(auth: AuthContext, id: string, amountPaise: number, note: string | null, ip: string): Promise<void> {
  assertAdmin(auth);
  let refundIds: string[] = [];
  const done = await tx(async (db) => {
    const r = await lockPending(db, id);
    // Lock the booking too, so two approvals for the same booking cannot both spend the same money.
    await db.query('SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE', [r.booking_id]);
    const refundable = await netPaid(db, r.booking_id);
    if (amountPaise > refundable) {
      throw badRequest('REFUND_TOO_HIGH', `At most ${formatRupees(refundable)} can still be refunded for this booking.`, { amountPaise: `At most ${formatRupees(refundable)}.` });
    }
    refundIds = await queueRefund(db, r.booking_id, amountPaise, `${r.reason} (approved)`, auth, r.purpose, r.id);
    await db.query(`UPDATE refund_requests SET status = 'APPROVED', approved_paise = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1`, [r.id, amountPaise, auth.userId, note]);
    await audit(db, { actor: auth, action: 'refund.approved', entityType: 'booking', entityId: r.booking_id, after: { requestId: r.id, suggestedPaise: r.suggested_paise, approvedPaise: amountPaise, note }, ip });
    return r;
  });
  await processRefunds(refundIds);
  emitRealtime('refund:approved', { id: done.id, bookingId: done.booking_id, reference: done.reference, status: 'APPROVED' }, { userId: done.user_id, rooms: ['staff:refunds', 'staff:bookings', 'staff:admin'] });
  emitRealtime('refund:updated', { id: done.id, bookingId: done.booking_id, reference: done.reference, status: 'APPROVED' }, { userId: done.user_id, rooms: ['staff:refunds', 'staff:bookings', 'staff:admin'] });
  await notify(done.user_id, {
    type: 'REFUND_STARTED',
    title: 'Refund approved',
    body: `${formatRupees(amountPaise)} for ${done.reference} is on its way to your original payment method.${note ? ` ${note}` : ''}`,
    link: `/booking/${done.booking_id}`,
  });
}

/** Rejects a refund request. The note is shown to the customer. */
export async function rejectRefund(auth: AuthContext, id: string, note: string, ip: string): Promise<void> {
  assertAdmin(auth);
  const done = await tx(async (db) => {
    const r = await lockPending(db, id);
    await db.query(`UPDATE refund_requests SET status = 'REJECTED', decided_by = $2, decided_at = now(), decision_note = $3 WHERE id = $1`, [r.id, auth.userId, note]);
    await audit(db, { actor: auth, action: 'refund.rejected', entityType: 'booking', entityId: r.booking_id, after: { requestId: r.id, suggestedPaise: r.suggested_paise, note }, ip });
    return r;
  });
  emitRealtime('refund:rejected', { id: done.id, bookingId: done.booking_id, reference: done.reference, status: 'REJECTED' }, { userId: done.user_id, rooms: ['staff:refunds', 'staff:bookings', 'staff:admin'] });
  emitRealtime('refund:updated', { id: done.id, bookingId: done.booking_id, reference: done.reference, status: 'REJECTED' }, { userId: done.user_id, rooms: ['staff:refunds', 'staff:bookings', 'staff:admin'] });
  await notify(done.user_id, { type: 'REFUND_REJECTED', title: 'Refund update', body: `No refund for ${done.reference}. ${note}`, link: `/booking/${done.booking_id}` });
}
