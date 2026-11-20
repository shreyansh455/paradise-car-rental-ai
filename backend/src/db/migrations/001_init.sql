-- Paradise Car Rental: initial schema.
-- Money is integer paise. Timestamps are timestamptz (UTC). Business dates are Asia/Kolkata.

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS citext;

-- ------------------------------------------------------------------ reference data

CREATE TABLE cities (
  code        text PRIMARY KEY CHECK (code ~ '^[A-Z_]{2,32}$'),
  name        text NOT NULL,
  state       text NOT NULL DEFAULT 'Chhattisgarh',
  is_active   boolean NOT NULL DEFAULT true,
  sort_order  int NOT NULL DEFAULT 0
);

CREATE TABLE settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid
);

-- ------------------------------------------------------------------ identity

CREATE TABLE users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name               text,
  email              citext UNIQUE,
  phone              text UNIQUE CHECK (phone IS NULL OR phone ~ '^\+91[6-9][0-9]{9}$'),
  password_hash      text,
  role               text NOT NULL DEFAULT 'CUSTOMER' CHECK (role IN ('CUSTOMER', 'STAFF', 'ADMIN')),
  permissions        text[] NOT NULL DEFAULT '{}',
  status             text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'BLOCKED', 'DELETED')),
  email_verified_at  timestamptz,
  phone_verified_at  timestamptz,
  apple_sub          text UNIQUE,
  address            text,
  city_code          text REFERENCES cities(code),
  emergency_contact  text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  CHECK (status = 'DELETED' OR email IS NOT NULL OR phone IS NOT NULL)
);

CREATE TABLE sessions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id           uuid NOT NULL,
  refresh_token_hash  text NOT NULL UNIQUE,
  expires_at          timestamptz NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  revoked_at          timestamptz,
  revoke_reason       text,
  replaced_by         uuid,
  platform            text,
  device_name         text
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_family_idx ON sessions (family_id);

CREATE TABLE otp_challenges (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel      text NOT NULL CHECK (channel IN ('SMS', 'EMAIL')),
  destination  text NOT NULL,
  purpose      text NOT NULL CHECK (purpose IN ('LOGIN', 'RESET_PASSWORD', 'VERIFY_CONTACT')),
  code_hash    text NOT NULL,
  attempts     int NOT NULL DEFAULT 0,
  delivered    boolean NOT NULL DEFAULT true,
  expires_at   timestamptz NOT NULL,
  consumed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_dest_idx ON otp_challenges (destination, purpose, created_at DESC);

CREATE TABLE rate_limits (
  key           text PRIMARY KEY,
  window_start  timestamptz NOT NULL,
  count         int NOT NULL
);

-- ------------------------------------------------------------------ fleet

CREATE TABLE vehicles (
  id                     text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,64}$'),
  name                   text NOT NULL,
  brand                  text NOT NULL,
  category               text NOT NULL CHECK (category IN ('Hatchback', 'Sedan', 'SUV', 'Luxury')),
  fuel                   text NOT NULL CHECK (fuel IN ('Petrol', 'Diesel', 'Electric', 'CNG')),
  transmission           text NOT NULL CHECK (transmission IN ('Manual', 'Automatic')),
  seats                  int NOT NULL CHECK (seats BETWEEN 2 AND 12),
  base_price_paise       int NOT NULL CHECK (base_price_paise > 0),
  min_price_paise        int CHECK (min_price_paise IS NULL OR min_price_paise > 0),
  max_price_paise        int CHECK (max_price_paise IS NULL OR max_price_paise > 0),
  security_deposit_paise int NOT NULL CHECK (security_deposit_paise >= 0),
  features               text[] NOT NULL DEFAULT '{}',
  description            text,
  is_active              boolean NOT NULL DEFAULT true,
  is_featured            boolean NOT NULL DEFAULT false,
  sort_order             int NOT NULL DEFAULT 0,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CHECK (min_price_paise IS NULL OR max_price_paise IS NULL OR min_price_paise <= max_price_paise)
);

CREATE TABLE vehicle_images (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id  text NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  url         text NOT NULL CHECK (url ~ '^https://'),
  alt         text,
  sort_order  int NOT NULL DEFAULT 0
);
CREATE INDEX vehicle_images_vehicle_idx ON vehicle_images (vehicle_id, sort_order);

-- A physical car. Customers book a vehicle listing; the system assigns a free unit.
CREATE TABLE vehicle_units (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id           text NOT NULL REFERENCES vehicles(id),
  registration_number  text UNIQUE,
  status               text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RETIRED')),
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vehicle_units_vehicle_idx ON vehicle_units (vehicle_id) WHERE status = 'ACTIVE';

CREATE TABLE pricing_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  starts_on      date NOT NULL,
  ends_on        date NOT NULL CHECK (ends_on >= starts_on),
  multiplier_bp  int NOT NULL CHECK (multiplier_bp BETWEEN 5000 AND 20000),
  city_code      text REFERENCES cities(code),
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------ pricing & demand data

CREATE TABLE price_quotes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid REFERENCES users(id) ON DELETE SET NULL,
  vehicle_id        text NOT NULL REFERENCES vehicles(id),
  pickup_city       text NOT NULL REFERENCES cities(code),
  pickup_at         timestamptz NOT NULL,
  drop_at           timestamptz NOT NULL,
  rental_days       int NOT NULL,
  rental_paise      int NOT NULL,
  gst_paise         int NOT NULL,
  deposit_paise     int NOT NULL,
  total_paise       int NOT NULL,
  gst_rate_bp       int NOT NULL,
  breakdown         jsonb NOT NULL,
  was_available     boolean NOT NULL,
  expires_at        timestamptz NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX price_quotes_created_idx ON price_quotes (created_at);

CREATE TABLE search_events (
  id            bigserial PRIMARY KEY,
  user_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  city_code     text,
  pickup_at     timestamptz,
  drop_at       timestamptz,
  filters       jsonb NOT NULL DEFAULT '{}',
  result_count  int NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX search_events_created_idx ON search_events (created_at);

-- ------------------------------------------------------------------ bookings & inventory

CREATE SEQUENCE booking_reference_seq START 100001;

CREATE TABLE bookings (
  id                   uuid PRIMARY KEY,
  reference            text NOT NULL UNIQUE,
  user_id              uuid NOT NULL REFERENCES users(id),
  vehicle_id           text NOT NULL REFERENCES vehicles(id),
  unit_id              uuid NOT NULL REFERENCES vehicle_units(id),
  pickup_city          text NOT NULL REFERENCES cities(code),
  pickup_at            timestamptz NOT NULL,
  drop_at              timestamptz NOT NULL,
  channel              text NOT NULL CHECK (channel IN ('APP', 'WEB', 'WALK_IN', 'PHONE', 'WHATSAPP')),
  status               text NOT NULL CHECK (status IN ('IN_REVIEW', 'APPROVED', 'CONFIRMED', 'ON_RENT', 'COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED')),
  quote_id             uuid REFERENCES price_quotes(id),
  rental_days          int NOT NULL CHECK (rental_days > 0),
  rental_paise         int NOT NULL CHECK (rental_paise >= 0),
  gst_paise            int NOT NULL CHECK (gst_paise >= 0),
  deposit_paise        int NOT NULL CHECK (deposit_paise >= 0),
  total_paise          int NOT NULL CHECK (total_paise >= 0),
  gst_rate_bp          int NOT NULL,
  breakdown            jsonb NOT NULL,
  customer_name        text NOT NULL,
  customer_phone       text NOT NULL,
  customer_email       text,
  customer_address     text NOT NULL,
  emergency_contact    text NOT NULL,
  review_expires_at    timestamptz,
  payment_expires_at   timestamptz,
  reviewed_by          uuid REFERENCES users(id),
  reviewed_at          timestamptz,
  rejection_reason     text,
  cancelled_at         timestamptz,
  cancelled_by         uuid REFERENCES users(id),
  cancellation_reason  text,
  deposit_status       text NOT NULL DEFAULT 'NONE' CHECK (deposit_status IN ('NONE', 'HELD', 'REFUNDED', 'PARTIALLY_REFUNDED', 'FORFEITED')),
  created_by           uuid REFERENCES users(id),
  client_request_id    text,
  reminders_sent       text[] NOT NULL DEFAULT '{}',
  notes                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (drop_at > pickup_at),
  UNIQUE (user_id, client_request_id)
);
CREATE INDEX bookings_user_idx ON bookings (user_id, created_at DESC);
CREATE INDEX bookings_status_idx ON bookings (status, created_at);
CREATE INDEX bookings_pickup_idx ON bookings (pickup_at);

-- Every period a unit is held, booked, on rent or blocked for maintenance.
-- The exclusion constraint is the single guarantee against double bookings:
-- two live allocations for the same unit can never overlap, whatever the client or channel.
CREATE TABLE allocations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id          uuid NOT NULL REFERENCES vehicle_units(id),
  booking_id       uuid REFERENCES bookings(id) DEFERRABLE INITIALLY DEFERRED,
  kind             text NOT NULL CHECK (kind IN ('BOOKING', 'MAINTENANCE')),
  status           text NOT NULL CHECK (status IN ('HELD', 'CONFIRMED', 'ACTIVE', 'RELEASED')),
  period           tstzrange NOT NULL CHECK (NOT isempty(period)),
  hold_expires_at  timestamptz,
  note             text,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT allocations_no_overlap EXCLUDE USING gist (unit_id WITH =, period WITH &&)
    WHERE (status IN ('HELD', 'CONFIRMED', 'ACTIVE'))
);
CREATE INDEX allocations_booking_idx ON allocations (booking_id);
CREATE INDEX allocations_hold_idx ON allocations (hold_expires_at) WHERE status = 'HELD';

CREATE TABLE booking_events (
  id           bigserial PRIMARY KEY,
  booking_id   uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  from_status  text,
  to_status    text NOT NULL,
  actor_id     uuid REFERENCES users(id),
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_events_booking_idx ON booking_events (booking_id, id);

-- ------------------------------------------------------------------ documents

CREATE TABLE documents (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id),
  type              text NOT NULL CHECK (type IN ('DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK')),
  storage_key       text NOT NULL UNIQUE,
  mime_type         text NOT NULL,
  size_bytes        int NOT NULL,
  sha256            text NOT NULL,
  status            text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'VERIFIED', 'REJECTED', 'SUPERSEDED', 'DELETED')),
  rejection_reason  text,
  reviewed_by       uuid REFERENCES users(id),
  reviewed_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
-- At most one live document of each type per customer.
CREATE UNIQUE INDEX documents_one_live_per_type ON documents (user_id, type) WHERE status IN ('PENDING', 'VERIFIED');

-- ------------------------------------------------------------------ payments

CREATE TABLE payments (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id           uuid NOT NULL REFERENCES bookings(id),
  user_id              uuid NOT NULL REFERENCES users(id),
  provider             text NOT NULL CHECK (provider IN ('RAZORPAY', 'OFFLINE')),
  provider_order_id    text UNIQUE,
  provider_payment_id  text UNIQUE,
  amount_paise         int NOT NULL CHECK (amount_paise > 0),
  currency             text NOT NULL DEFAULT 'INR',
  status               text NOT NULL CHECK (status IN ('CREATED', 'AUTHORIZED', 'CAPTURED', 'FAILED')),
  method               text,
  failure_reason       text,
  offline_reference    text,
  recorded_by          uuid REFERENCES users(id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  captured_at          timestamptz
);
CREATE INDEX payments_booking_idx ON payments (booking_id);
CREATE INDEX payments_user_idx ON payments (user_id, created_at DESC);

CREATE TABLE refunds (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id          uuid NOT NULL REFERENCES payments(id),
  booking_id          uuid NOT NULL REFERENCES bookings(id),
  amount_paise        int NOT NULL CHECK (amount_paise > 0),
  reason              text NOT NULL,
  provider_refund_id  text UNIQUE,
  status              text NOT NULL CHECK (status IN ('PENDING', 'PROCESSED', 'FAILED')),
  failure_reason      text,
  created_by          uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refunds_booking_idx ON refunds (booking_id);

CREATE TABLE webhook_events (
  id            text PRIMARY KEY,
  provider      text NOT NULL,
  event         text NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz
);

-- ------------------------------------------------------------------ engagement

CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        text NOT NULL,
  title       text NOT NULL,
  body        text NOT NULL,
  link        text,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

CREATE TABLE devices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  push_token    text NOT NULL UNIQUE,
  platform      text NOT NULL CHECK (platform IN ('android', 'ios')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE wishlist (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vehicle_id  text NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, vehicle_id)
);

CREATE TABLE support_tickets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  booking_id  uuid REFERENCES bookings(id),
  subject     text NOT NULL,
  message     text NOT NULL,
  status      text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_tickets_user_idx ON support_tickets (user_id, created_at DESC);

CREATE TABLE announcements (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title       text NOT NULL,
  body        text NOT NULL,
  starts_at   timestamptz NOT NULL DEFAULT now(),
  ends_at     timestamptz,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------ audit

CREATE TABLE audit_log (
  id           bigserial PRIMARY KEY,
  actor_id     uuid,
  actor_role   text,
  action       text NOT NULL,
  entity_type  text NOT NULL,
  entity_id    text NOT NULL,
  before       jsonb,
  after        jsonb,
  ip           text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity_idx ON audit_log (entity_type, entity_id, id);
CREATE INDEX audit_created_idx ON audit_log (created_at);
