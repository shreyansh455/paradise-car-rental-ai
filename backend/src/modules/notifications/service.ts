import { pool, query } from '../../db/pool.ts';
import { log } from '../../lib/logger.ts';
import { formatRupees } from '../../lib/format.ts';
import { emitRealtime } from '../../lib/realtime.ts';
import { sendPush } from '../../integrations/fcm.ts';
import type { StaffPermission } from '../../../../shared/api-types.ts';

export interface NotificationInput {
  type: string;
  title: string;
  body: string;
  /** In-app path, e.g. /booking/<id>. Used for deep links from push notifications. */
  link?: string | null;
}

/**
 * Records an in-app notification and pushes it to the user's devices.
 * Call after the related transaction commits. Never throws: a failed push must not fail a booking.
 */
export async function notify(userId: string, n: NotificationInput): Promise<void> {
  try {
    const ins = await pool.query<{ id: string }>(`INSERT INTO notifications (user_id, type, title, body, link) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [userId, n.type, n.title, n.body, n.link ?? null]);
    emitRealtime('notification:created', { id: ins.rows[0]?.id, type: n.type }, { userId });
    const devices = await query<{ push_token: string }>(pool, 'SELECT push_token FROM devices WHERE user_id = $1', [userId]);
    await Promise.all(
      devices.map(async (d) => {
        const result = await sendPush(d.push_token, { ...n, link: n.link ?? null });
        if (result === 'invalid-token') await pool.query('DELETE FROM devices WHERE push_token = $1', [d.push_token]);
      }),
    );
  } catch (err) {
    log.error('notify failed', { err, type: n.type });
  }
}

/** Admins only (the owner and Super Admins), e.g. refunds waiting for approval (D-037). */
export async function notifyAdmins(n: NotificationInput): Promise<void> {
  const admins = await query<{ id: string }>(pool, `SELECT id FROM users WHERE status = 'ACTIVE' AND role = 'ADMIN'`);
  await Promise.all(admins.map((a) => notify(a.id, n)));
}

/** Tells every admin that a refund is waiting for approval (D-037). Call after the booking change is committed. */
export async function announceRefundRequest(booking: { id: string; reference: string }, suggestedPaise: number, what: string): Promise<void> {
  emitRealtime(
    'refund:requested',
    { bookingId: booking.id, reference: booking.reference, status: 'PENDING' },
    { rooms: ['staff:refunds', 'staff:admin'] },
  );
  await notifyAdmins({
    type: 'REFUND_APPROVAL_NEEDED',
    title: 'Refund waiting for your approval',
    body: `${booking.reference}: ${what}. Suggested refund ${formatRupees(suggestedPaise)}.`,
    link: '/admin/refunds',
  });
}

export async function notifyStaff(permission: StaffPermission, n: NotificationInput): Promise<void> {
  const staff = await query<{ id: string }>(
    pool,
    `SELECT id FROM users WHERE status = 'ACTIVE' AND (role = 'ADMIN' OR (role = 'STAFF' AND $1 = ANY(permissions)))`,
    [permission],
  );
  await Promise.all(staff.map((s) => notify(s.id, n)));
}
