-- Performance optimization indexes (additive only; zero schema or data behavior change).
-- Targets active maintenance lookups, fleet state decoration, city-filtered bookings,
-- refund history tabs, analytics date scans, payment sums, and unread notifications.

CREATE INDEX IF NOT EXISTS allocations_maintenance_active_idx
  ON allocations (unit_id)
  WHERE kind = 'MAINTENANCE' AND status <> 'RELEASED';

CREATE INDEX IF NOT EXISTS bookings_unit_status_pickup_idx
  ON bookings (unit_id, status, pickup_at DESC);

CREATE INDEX IF NOT EXISTS bookings_status_pickup_idx
  ON bookings (status, pickup_at);

CREATE INDEX IF NOT EXISTS bookings_city_status_created_idx
  ON bookings (pickup_city, status, created_at DESC);

CREATE INDEX IF NOT EXISTS refund_requests_status_created_idx
  ON refund_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS unit_services_date_idx
  ON unit_services (serviced_on DESC)
  WHERE voided_at IS NULL;

CREATE INDEX IF NOT EXISTS payments_booking_status_idx
  ON payments (booking_id, status);

CREATE INDEX IF NOT EXISTS notifications_user_unread_idx
  ON notifications (user_id, created_at DESC)
  WHERE read_at IS NULL;
