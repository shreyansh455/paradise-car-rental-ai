-- Additive admin performance indexes (no destructive or schema-breaking changes).
-- Targets refund status joins, batch active customer document lookups, in-review booking ordering,
-- coupon analytics/expiry checks, and search/filtering paths.

CREATE INDEX IF NOT EXISTS refunds_request_status_idx
  ON refunds (request_id, status);

CREATE INDEX IF NOT EXISTS documents_user_type_active_idx
  ON documents (user_id, type, created_at DESC)
  WHERE status IN ('PENDING', 'VERIFIED', 'REJECTED');

CREATE INDEX IF NOT EXISTS bookings_in_review_expiry_idx
  ON bookings (review_expires_at ASC)
  WHERE status = 'IN_REVIEW';

CREATE INDEX IF NOT EXISTS coupon_events_coupon_type_idx
  ON coupon_events (coupon_id, event_type);

CREATE INDEX IF NOT EXISTS coupon_redemptions_created_idx
  ON coupon_redemptions (created_at DESC);

CREATE INDEX IF NOT EXISTS coupon_redemptions_expired_res_idx
  ON coupon_redemptions (reserved_until)
  WHERE status = 'RESERVED' AND reserved_until IS NOT NULL;
