-- Smart Coupon & Discount Management System (additive only).
-- Supports: percentage/fixed/free-addon coupons, ALL/VEHICLES/CATEGORIES/cities applicability,
-- time-limited concurrency-safe reservations, immutable booking discount snapshots,
-- applied/failed/redeemed analytics distinction, and archive-safe deletion.

CREATE TABLE IF NOT EXISTS coupons (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                   text NOT NULL,
  name                   text NOT NULL CHECK (char_length(name) <= 100),
  description            text CHECK (char_length(description) <= 500),
  discount_type          text NOT NULL CHECK (discount_type IN ('PERCENTAGE', 'FIXED', 'FREE_ADDON')),
  discount_value         int  NOT NULL CHECK (discount_value >= 0),
  addon_benefit          text CHECK (char_length(addon_benefit) <= 160),
  max_discount_paise     int  CHECK (max_discount_paise IS NULL OR max_discount_paise >= 0),
  min_booking_paise      int  NOT NULL DEFAULT 0 CHECK (min_booking_paise >= 0),
  discount_includes_tax  boolean NOT NULL DEFAULT false,
  scope                  text NOT NULL DEFAULT 'ALL' CHECK (scope IN ('ALL', 'VEHICLES', 'CATEGORIES')),
  applicable_vehicle_ids jsonb NOT NULL DEFAULT '[]',
  applicable_categories  jsonb NOT NULL DEFAULT '[]',
  applicable_cities      jsonb NOT NULL DEFAULT '[]',
  starts_at              timestamptz,
  expires_at             timestamptz,
  unlimited_uses         boolean NOT NULL DEFAULT false,
  max_total_redemptions  int  CHECK (max_total_redemptions IS NULL OR max_total_redemptions >= 1),
  max_uses_per_customer  int  CHECK (max_uses_per_customer IS NULL OR max_uses_per_customer >= 1),
  new_customers_only     boolean NOT NULL DEFAULT false,
  existing_customers_only boolean NOT NULL DEFAULT false,
  min_rental_days        int  CHECK (min_rental_days IS NULL OR min_rental_days >= 1),
  max_rental_days        int  CHECK (max_rental_days IS NULL OR max_rental_days >= 1),
  status                 text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'INACTIVE', 'ARCHIVED')),
  created_by             uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by             uuid REFERENCES users(id) ON DELETE SET NULL,
  archived_at            timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (new_customers_only AND existing_customers_only)),
  CHECK (discount_type <> 'PERCENTAGE' OR (discount_value >= 1 AND discount_value <= 100)),
  CHECK (expires_at IS NULL OR starts_at IS NULL OR expires_at > starts_at),
  CHECK (max_rental_days IS NULL OR min_rental_days IS NULL OR max_rental_days >= min_rental_days)
);

CREATE UNIQUE INDEX IF NOT EXISTS coupons_code_upper_uidx
  ON coupons (upper(code))
  WHERE status <> 'ARCHIVED';
CREATE INDEX IF NOT EXISTS coupons_status_idx
  ON coupons (status, starts_at, expires_at);

-- Concurrency-safe coupon reservations & redemptions (RESERVED while awaiting review/payment,
-- REDEEMED on payment capture, RELEASED on cancel/reject/expiry).
CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id           uuid NOT NULL REFERENCES coupons(id) ON DELETE RESTRICT,
  coupon_code         text NOT NULL,
  booking_id          uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vehicle_id          text NOT NULL,
  city_code           text NOT NULL,
  status              text NOT NULL CHECK (status IN ('RESERVED', 'REDEEMED', 'RELEASED')),
  original_paise      int  NOT NULL CHECK (original_paise >= 0),
  discount_paise      int  NOT NULL CHECK (discount_paise >= 0),
  final_payable_paise int  NOT NULL CHECK (final_payable_paise >= 0),
  reserved_until      timestamptz,
  redeemed_at         timestamptz,
  released_at         timestamptz,
  release_reason      text CHECK (char_length(release_reason) <= 120),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id)
);

CREATE INDEX IF NOT EXISTS coupon_redemptions_coupon_status_idx
  ON coupon_redemptions (coupon_id, status, reserved_until);
CREATE INDEX IF NOT EXISTS coupon_redemptions_user_idx
  ON coupon_redemptions (coupon_id, user_id, status);

-- Applied vs failed checkout attempt log (keeps redeemed vs abandoned/failed strictly distinct).
CREATE TABLE IF NOT EXISTS coupon_events (
  id             bigserial PRIMARY KEY,
  coupon_id      uuid REFERENCES coupons(id) ON DELETE SET NULL,
  coupon_code    text NOT NULL,
  user_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  vehicle_id     text,
  city_code      text,
  event_type     text NOT NULL CHECK (event_type IN ('APPLIED', 'FAILED', 'REMOVED')),
  failure_code   text CHECK (char_length(failure_code) <= 64),
  discount_paise int  NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS coupon_events_coupon_idx
  ON coupon_events (coupon_code, event_type, created_at DESC);

-- Snapshot columns on quotes & bookings (immutable historical record even if coupon changes later).
ALTER TABLE price_quotes
  ADD COLUMN IF NOT EXISTS coupon_id uuid REFERENCES coupons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS coupon_code text,
  ADD COLUMN IF NOT EXISTS discount_paise int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS original_rental_paise int;

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS coupon_id uuid REFERENCES coupons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS coupon_code text,
  ADD COLUMN IF NOT EXISTS discount_paise int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS original_rental_paise int;
