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
import type { AuthContext } from '../../lib/http.ts';
import { netPaid, queueRefund, type RefundPurpose } from '../bookings/service.ts';
import { notify } from '../notifications/service.ts';
import { processRefunds } from '../payments/service.ts';
import type { RefundRequestStatus, StaffRefundRequest } from '../../../../shared/api-types.ts';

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

const PURPOSE_LABEL: Record<RefundPurpose, string> = { CANCELLATION: 'Cancellation', DEPOSIT: 'Deposit return', ADJUSTMENT: 'Payment error' };

/** The admin's list: waiting first (oldest first), then recent decisions. */
export async function listRefundRequests(status: 'PENDING' | 'DECIDED'): Promise<StaffRefundRequest[]> {
  const rows = await query<
    RequestRow & { reference: string; customer_name: string | null; customer_phone: string | null; vehicle: string | null; paid: number; refunded: number; requester: string | null; requester_role: string | null; decider: string | null }
  >(
    pool,
    `SELECT q.*, b.reference, b.customer_name, b.customer_phone,
            (SELECT v.name FROM vehicle_units u JOIN vehicles v ON v.id = u.vehicle_id WHERE u.id = b.unit_id) AS vehicle,
            COALESCE((SELECT sum(amount_paise) FROM payments WHERE booking_id = b.id AND status = 'CAPTURED'), 0)::int AS paid,
            COALESCE((SELECT sum(amount_paise) FROM refunds WHERE booking_id = b.id AND status <> 'FAILED'), 0)::int AS refunded,
            ru.name AS requester, ru.role AS requester_role, du.name AS decider
       FROM refund_requests q
       JOIN bookings b ON b.id = q.booking_id
       LEFT JOIN users ru ON ru.id = q.requested_by
       LEFT JOIN users du ON du.id = q.decided_by
      WHERE ${status === 'PENDING' ? `q.status = 'PENDING'` : `q.status <> 'PENDING'`}
      ORDER BY ${status === 'PENDING' ? 'q.created_at ASC' : 'q.decided_at DESC'}
      LIMIT 200`,
  );
  return rows.map((r) => ({
    id: r.id,
    bookingId: r.booking_id,
    bookingReference: r.reference,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    vehicleName: r.vehicle,
    purpose: r.purpose,
    purposeLabel: PURPOSE_LABEL[r.purpose],
    reason: r.reason,
    status: r.status,
    suggestedPaise: r.suggested_paise,
    paidPaise: r.paid,
    refundablePaise: Math.max(0, r.paid - r.refunded),
    approvedPaise: r.approved_paise,
    note: r.decision_note,
    requestedBy: r.requested_by ? (r.requester_role === 'CUSTOMER' ? 'Customer' : (r.requester ?? 'Staff')) : 'System',
    decidedBy: r.decided_by ? (r.decider ?? 'Admin') : null,
    createdAt: r.created_at.toISOString(),
    decidedAt: r.decided_at?.toISOString() ?? null,
  }));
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
  await notify(done.user_id, { type: 'REFUND_REJECTED', title: 'Refund update', body: `No refund for ${done.reference}. ${note}`, link: `/booking/${done.booking_id}` });
}
