import type { Db } from '../../db/pool.ts';

/** Shared write helpers for fleet records, used by the staff routes and by the admin assistant's confirmed actions. */

/** Appends a reading to the permanent odometer history. */
export async function logReading(db: Db, r: { unitId: string; bookingId?: string | null; serviceId?: string | null; kind: 'PICKUP' | 'RETURN' | 'SERVICE' | 'CORRECTION' | 'MANUAL'; km: number; previousKm?: number | null; reason?: string | null; by: string | null; at?: Date }) {
  await db.query(
    `INSERT INTO odometer_readings (unit_id, booking_id, service_id, kind, reading_km, previous_km, reason, recorded_by, recorded_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, now()))`,
    [r.unitId, r.bookingId ?? null, r.serviceId ?? null, r.kind, r.km, r.previousKm ?? null, r.reason ?? null, r.by, r.at ?? null],
  );
}

/** Re-points the car's service-due counters at its newest non-voided service. */
export async function refreshServiceDue(db: Db, unitId: string) {
  await db.query(
    `UPDATE vehicle_units u SET last_service_km = s.odometer_km, last_service_on = s.serviced_on, next_service_due_km = s.next_due_km, next_service_due_on = s.next_due_on, updated_at = now()
       FROM (SELECT odometer_km, serviced_on, next_due_km, next_due_on FROM unit_services WHERE unit_id = $1 AND voided_at IS NULL ORDER BY serviced_on DESC, created_at DESC LIMIT 1) s
      WHERE u.id = $1`,
    [unitId],
  );
  await db.query(
    `UPDATE vehicle_units SET last_service_km = NULL, last_service_on = NULL, next_service_due_km = NULL, next_service_due_on = NULL, updated_at = now()
      WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM unit_services WHERE unit_id = $1 AND voided_at IS NULL)`,
    [unitId],
  );
}
