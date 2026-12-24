import { query, type Db } from '../../db/pool.ts';
import { config } from '../../config.ts';
import type { Settings } from '../../lib/settings.ts';
import { demoMethodLabel, offlineMethodLabel } from '../../lib/format.ts';
import { toSummary, VEHICLE_COLUMNS, type VehicleRow } from '../vehicles/repo.ts';
import { cancellationPreview, type BookingRow } from './service.ts';
import type { Booking, BookingStatus, Payment, Refund, RefundPurpose, RefundRequestStatus } from '../../../../shared/api-types.ts';

interface PaymentRow {
  id: string;
  booking_id: string;
  amount_paise: number;
  status: Payment['status'];
  method: string | null;
  provider: string;
  provider_payment_id: string | null;
  created_at: Date;
  captured_at: Date | null;
}

interface RefundRow {
  id: string;
  booking_id: string;
  amount_paise: number;
  status: Refund['status'];
  reason: string;
  created_at: Date;
}

export function toPayment(p: PaymentRow, reference: string): Payment {
  return {
    id: p.id,
    bookingId: p.booking_id,
    bookingReference: reference,
    amountPaise: p.amount_paise,
    status: p.status,
    method: p.provider === 'OFFLINE' ? `Paid at counter (${offlineMethodLabel(p.method)})` : p.provider === 'DEMO' ? `Test payment (${demoMethodLabel(p.method)}) · no money received` : p.method,
    providerPaymentId: p.provider_payment_id,
    createdAt: p.created_at.toISOString(),
    capturedAt: p.captured_at?.toISOString() ?? null,
  };
}

function groupByBookingId<T extends { booking_id: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    let list = map.get(r.booking_id);
    if (!list) {
      list = [];
      map.set(r.booking_id, list);
    }
    list.push(r);
  }
  return map;
}

/** Builds full Booking objects for a set of rows with five parallel queries in total, whatever the list size. */
export async function toBookings(db: Db, rows: BookingRow[], settings: Settings, now = new Date()): Promise<Booking[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const vehicleIds = [...new Set(rows.map((r) => r.vehicle_id))];
  const [vehicles, payments, refunds, events, requests] = await Promise.all([
    query<VehicleRow>(db, `SELECT ${VEHICLE_COLUMNS} FROM vehicles v WHERE v.id = ANY($1)`, [vehicleIds]),
    query<PaymentRow>(db, `SELECT * FROM payments WHERE booking_id = ANY($1) AND status <> 'CREATED' ORDER BY created_at`, [ids]),
    query<RefundRow>(db, `SELECT * FROM refunds WHERE booking_id = ANY($1) ORDER BY created_at`, [ids]),
    query<{ booking_id: string; to_status: BookingStatus; note: string | null; created_at: Date }>(db, `SELECT booking_id, to_status, note, created_at FROM booking_events WHERE booking_id = ANY($1) ORDER BY id`, [ids]),
    query<{ id: string; booking_id: string; purpose: RefundPurpose; status: RefundRequestStatus; suggested_paise: number; approved_paise: number | null; decision_note: string | null; created_at: Date; decided_at: Date | null }>(
      db,
      `SELECT id, booking_id, purpose, status, suggested_paise, approved_paise, decision_note, created_at, decided_at FROM refund_requests WHERE booking_id = ANY($1) ORDER BY created_at`,
      [ids],
    ),
  ]);
  const vById = new Map(vehicles.map((v) => [v.id, toSummary(v)]));
  const paymentsById = groupByBookingId(payments);
  const refundsById = groupByBookingId(refunds);
  const requestsById = groupByBookingId(requests);
  const eventsById = groupByBookingId(events);

  return rows.map((r) => {
    const myPayments = paymentsById.get(r.id) ?? [];
    const myRefunds = refundsById.get(r.id) ?? [];
    let paid = 0;
    for (const p of myPayments) if (p.status === 'CAPTURED') paid += p.amount_paise;
    for (const x of myRefunds) if (x.status !== 'FAILED') paid -= x.amount_paise;
    const preview = cancellationPreview(r, paid, settings, now);
    const canPay = r.status === 'APPROVED' && (config.paymentsEnabled || config.demoPayments) && Boolean(r.payment_expires_at && r.payment_expires_at.getTime() > now.getTime());
    return {
      id: r.id,
      reference: r.reference,
      status: r.status,
      channel: r.channel,
      vehicle: vById.get(r.vehicle_id)!,
      pickupCity: r.pickup_city,
      pickupAt: r.pickup_at.toISOString(),
      dropAt: r.drop_at.toISOString(),
      breakdown: r.breakdown,
      customer: { name: r.customer_name, phone: r.customer_phone, email: r.customer_email, address: r.customer_address, emergencyContact: r.emergency_contact },
      reviewExpiresAt: r.status === 'IN_REVIEW' ? (r.review_expires_at?.toISOString() ?? null) : null,
      paymentExpiresAt: r.status === 'APPROVED' ? (r.payment_expires_at?.toISOString() ?? null) : null,
      rejectionReason: r.rejection_reason,
      cancellationReason: r.cancellation_reason,
      canCancel: preview !== null,
      canPay,
      cancellationPreview: preview,
      payments: myPayments.map((p) => toPayment(p, r.reference)),
      refunds: myRefunds.map((x) => ({ id: x.id, amountPaise: x.amount_paise, status: x.status, reason: x.reason, createdAt: x.created_at.toISOString() })),
      refundRequests: (requestsById.get(r.id) ?? []).map((q) => ({ id: q.id, purpose: q.purpose, status: q.status, suggestedPaise: q.suggested_paise, approvedPaise: q.approved_paise, note: q.decision_note, createdAt: q.created_at.toISOString(), decidedAt: q.decided_at?.toISOString() ?? null })),
      timeline: (eventsById.get(r.id) ?? []).map((e) => ({ status: e.to_status, at: e.created_at.toISOString(), note: e.note })),
      createdAt: r.created_at.toISOString(),
    } satisfies Booking;
  });
}
