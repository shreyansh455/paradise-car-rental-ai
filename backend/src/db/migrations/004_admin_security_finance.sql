-- Secure admin sign-in, vehicle finance, service management and permanent odometer history (D-023).
-- Additive only: new columns, new tables, backfills and protective triggers. Nothing existing is dropped.

-- ------------------------------------------------------------------ staff sign-in protection

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS failed_logins         int NOT NULL DEFAULT 0 CHECK (failed_logins >= 0),
  ADD COLUMN IF NOT EXISTS locked_until          timestamptz,
  ADD COLUMN IF NOT EXISTS must_change_password  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS password_changed_at   timestamptz,
  ADD COLUMN IF NOT EXISTS last_login_at         timestamptz;

-- ------------------------------------------------------------------ cars: branch and service due

ALTER TABLE vehicle_units
  ADD COLUMN IF NOT EXISTS home_city            text REFERENCES cities(code),
  ADD COLUMN IF NOT EXISTS next_service_due_km  int CHECK (next_service_due_km >= 0),
  ADD COLUMN IF NOT EXISTS next_service_due_on  date;

-- ------------------------------------------------------------------ full service records

ALTER TABLE unit_services
  ADD COLUMN IF NOT EXISTS service_type           text NOT NULL DEFAULT 'ROUTINE'
    CHECK (service_type IN ('ROUTINE', 'REPAIR', 'TYRES', 'BATTERY', 'ACCIDENT', 'INSPECTION', 'OTHER')),
  ADD COLUMN IF NOT EXISTS parts_replaced         text CHECK (char_length(parts_replaced) <= 500),
  ADD COLUMN IF NOT EXISTS service_centre         text CHECK (char_length(service_centre) <= 120),
  ADD COLUMN IF NOT EXISTS additional_cost_paise  int NOT NULL DEFAULT 0 CHECK (additional_cost_paise >= 0),
  ADD COLUMN IF NOT EXISTS next_due_km            int CHECK (next_due_km >= 0),
  ADD COLUMN IF NOT EXISTS next_due_on            date,
  ADD COLUMN IF NOT EXISTS receipt_key            text UNIQUE,
  ADD COLUMN IF NOT EXISTS receipt_mime           text,
  ADD COLUMN IF NOT EXISTS voided_at              timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by              uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS void_reason            text CHECK (char_length(void_reason) <= 300);

-- ------------------------------------------------------------------ other vehicle expenses

CREATE TABLE IF NOT EXISTS vehicle_expenses (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id       uuid NOT NULL REFERENCES vehicle_units(id),
  category      text NOT NULL CHECK (category IN ('INSURANCE', 'ROAD_TAX', 'PERMIT', 'PUC_FITNESS', 'FUEL', 'CLEANING', 'PARKING_TOLL', 'FINE', 'ACCESSORIES', 'OTHER')),
  amount_paise  int  NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 100000000),
  spent_on      date NOT NULL,
  description   text CHECK (char_length(description) <= 300),
  vendor        text CHECK (char_length(vendor) <= 120),
  receipt_key   text UNIQUE,
  receipt_mime  text,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  voided_at     timestamptz,
  voided_by     uuid REFERENCES users(id),
  void_reason   text CHECK (char_length(void_reason) <= 300)
);
CREATE INDEX IF NOT EXISTS vehicle_expenses_unit_idx ON vehicle_expenses (unit_id, spent_on DESC);
CREATE INDEX IF NOT EXISTS vehicle_expenses_date_idx ON vehicle_expenses (spent_on);

-- ------------------------------------------------------------------ odometer history (permanent)

CREATE TABLE IF NOT EXISTS odometer_readings (
  id           bigserial PRIMARY KEY,
  unit_id      uuid NOT NULL REFERENCES vehicle_units(id),
  booking_id   uuid REFERENCES bookings(id),
  service_id   uuid REFERENCES unit_services(id),
  kind         text NOT NULL CHECK (kind IN ('PICKUP', 'RETURN', 'SERVICE', 'CORRECTION', 'MANUAL')),
  reading_km   int  NOT NULL CHECK (reading_km >= 0),
  previous_km  int  CHECK (previous_km >= 0),
  reason       text CHECK (char_length(reason) <= 300),
  recorded_by  uuid REFERENCES users(id),
  recorded_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS odometer_readings_unit_idx ON odometer_readings (unit_id, recorded_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS odometer_readings_booking_idx ON odometer_readings (booking_id);

-- Backfill from what was already recorded (handover/return readings and services).
INSERT INTO odometer_readings (unit_id, booking_id, kind, reading_km, recorded_by, recorded_at)
SELECT unit_id, id, 'PICKUP', odometer_out_km, handed_over_by, COALESCE(handed_over_at, pickup_at) FROM bookings WHERE odometer_out_km IS NOT NULL;
INSERT INTO odometer_readings (unit_id, booking_id, kind, reading_km, recorded_by, recorded_at)
SELECT unit_id, id, 'RETURN', odometer_in_km, returned_by, COALESCE(returned_at, drop_at) FROM bookings WHERE odometer_in_km IS NOT NULL;
INSERT INTO odometer_readings (unit_id, service_id, kind, reading_km, recorded_by, recorded_at)
SELECT unit_id, id, 'SERVICE', odometer_km, created_by, created_at FROM unit_services;

-- ------------------------------------------------------------------ vehicle condition photos

CREATE TABLE IF NOT EXISTS booking_photos (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id   uuid NOT NULL REFERENCES bookings(id),
  stage        text NOT NULL CHECK (stage IN ('PICKUP', 'RETURN')),
  storage_key  text NOT NULL UNIQUE,
  mime_type    text NOT NULL,
  size_bytes   int  NOT NULL,
  sha256       text NOT NULL,
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_photos_booking_idx ON booking_photos (booking_id, stage, created_at);

-- ------------------------------------------------------------------ refunds: what each refund was for

ALTER TABLE refunds ADD COLUMN IF NOT EXISTS purpose text CHECK (purpose IN ('DEPOSIT', 'CANCELLATION', 'ADJUSTMENT'));
UPDATE refunds SET purpose = CASE
    WHEN reason = 'Security deposit refund' THEN 'DEPOSIT'
    WHEN reason = 'Customer cancellation' OR reason LIKE 'Cancelled by Paradise:%' THEN 'CANCELLATION'
    ELSE 'ADJUSTMENT' END
  WHERE purpose IS NULL;

-- ------------------------------------------------------------------ permanent records

CREATE OR REPLACE FUNCTION paradise_forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Rows in % are permanent and cannot be %d.', TG_TABLE_NAME, lower(TG_OP) USING ERRCODE = 'P0001';
END $$;

DROP TRIGGER IF EXISTS odometer_readings_permanent ON odometer_readings;
CREATE TRIGGER odometer_readings_permanent BEFORE UPDATE OR DELETE ON odometer_readings FOR EACH ROW EXECUTE FUNCTION paradise_forbid_change();
DROP TRIGGER IF EXISTS audit_log_permanent ON audit_log;
CREATE TRIGGER audit_log_permanent BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION paradise_forbid_change();
DROP TRIGGER IF EXISTS bookings_never_deleted ON bookings;
CREATE TRIGGER bookings_never_deleted BEFORE DELETE ON bookings FOR EACH ROW EXECUTE FUNCTION paradise_forbid_change();

-- A completed booking's money, dates, car and odometer readings are frozen. The only way to change a reading is the
-- audited admin correction endpoint, which sets paradise.correction = 'on' for its own transaction.
CREATE OR REPLACE FUNCTION paradise_protect_completed_booking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'COMPLETED' AND (
       NEW.status IS DISTINCT FROM OLD.status OR NEW.unit_id IS DISTINCT FROM OLD.unit_id OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.pickup_at IS DISTINCT FROM OLD.pickup_at OR NEW.drop_at IS DISTINCT FROM OLD.drop_at
    OR NEW.rental_days IS DISTINCT FROM OLD.rental_days OR NEW.rental_paise IS DISTINCT FROM OLD.rental_paise
    OR NEW.gst_paise IS DISTINCT FROM OLD.gst_paise OR NEW.deposit_paise IS DISTINCT FROM OLD.deposit_paise
    OR NEW.total_paise IS DISTINCT FROM OLD.total_paise OR NEW.breakdown IS DISTINCT FROM OLD.breakdown
    OR NEW.handed_over_at IS DISTINCT FROM OLD.handed_over_at OR NEW.returned_at IS DISTINCT FROM OLD.returned_at
    OR ((NEW.odometer_out_km IS DISTINCT FROM OLD.odometer_out_km OR NEW.odometer_in_km IS DISTINCT FROM OLD.odometer_in_km)
        AND COALESCE(current_setting('paradise.correction', true), '') <> 'on')
  ) THEN
    RAISE EXCEPTION 'Completed booking % cannot be changed.', OLD.reference USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS bookings_completed_frozen ON bookings;
CREATE TRIGGER bookings_completed_frozen BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION paradise_protect_completed_booking();
