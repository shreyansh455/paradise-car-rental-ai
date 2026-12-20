-- Universal vehicle profile fields, optimistic concurrency and permanent field-change audit trail.
-- Additive only: new nullable columns, constraints and one permanent history table. Nothing existing is dropped.

-- ------------------------------------------------------------------ vehicle models (catalog level)

ALTER TABLE vehicles
  ADD COLUMN IF NOT EXISTS variant               text CHECK (char_length(variant) <= 60),
  ADD COLUMN IF NOT EXISTS model_year            int  CHECK (model_year IS NULL OR model_year BETWEEN 1990 AND 2100),
  ADD COLUMN IF NOT EXISTS weekend_price_paise   int  CHECK (weekend_price_paise IS NULL OR weekend_price_paise > 0),
  ADD COLUMN IF NOT EXISTS seasonal_price_paise  int  CHECK (seasonal_price_paise IS NULL OR seasonal_price_paise > 0),
  ADD COLUMN IF NOT EXISTS min_rental_days       int  CHECK (min_rental_days IS NULL OR min_rental_days BETWEEN 1 AND 365),
  ADD COLUMN IF NOT EXISTS max_rental_days       int  CHECK (max_rental_days IS NULL OR max_rental_days BETWEEN 1 AND 365),
  ADD COLUMN IF NOT EXISTS version               int  NOT NULL DEFAULT 1 CHECK (version >= 1);

DO $$ BEGIN
  ALTER TABLE vehicles ADD CONSTRAINT vehicles_rental_days_order
    CHECK (min_rental_days IS NULL OR max_rental_days IS NULL OR min_rental_days <= max_rental_days);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ------------------------------------------------------------------ physical vehicle units

ALTER TABLE vehicle_units
  -- Identity & basic profile
  ADD COLUMN IF NOT EXISTS fleet_code               text UNIQUE CHECK (fleet_code IS NULL OR char_length(fleet_code) <= 32),
  ADD COLUMN IF NOT EXISTS nickname                 text CHECK (char_length(nickname) <= 40),
  ADD COLUMN IF NOT EXISTS manufacturing_year       int  CHECK (manufacturing_year IS NULL OR manufacturing_year BETWEEN 1990 AND 2100),
  ADD COLUMN IF NOT EXISTS registration_date        date,
  ADD COLUMN IF NOT EXISTS chassis_number           text UNIQUE CHECK (chassis_number IS NULL OR char_length(chassis_number) BETWEEN 5 AND 30),
  ADD COLUMN IF NOT EXISTS engine_number            text UNIQUE CHECK (engine_number IS NULL OR char_length(engine_number) BETWEEN 5 AND 30),
  ADD COLUMN IF NOT EXISTS vin                      text UNIQUE CHECK (vin IS NULL OR vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  ADD COLUMN IF NOT EXISTS rc_document_key          text UNIQUE,
  ADD COLUMN IF NOT EXISTS rc_document_mime         text,
  ADD COLUMN IF NOT EXISTS rc_status                text CHECK (rc_status IS NULL OR rc_status IN ('ACTIVE', 'PENDING', 'EXPIRED', 'SUSPENDED')),
  -- Odometer tracking
  ADD COLUMN IF NOT EXISTS previous_odometer_km     int  CHECK (previous_odometer_km IS NULL OR previous_odometer_km >= 0),
  ADD COLUMN IF NOT EXISTS odometer_updated_at      timestamptz,
  -- Legal & insurance
  ADD COLUMN IF NOT EXISTS insurance_provider       text CHECK (char_length(insurance_provider) <= 80),
  ADD COLUMN IF NOT EXISTS insurance_policy_number  text CHECK (char_length(insurance_policy_number) <= 60),
  ADD COLUMN IF NOT EXISTS insurance_start_date     date,
  ADD COLUMN IF NOT EXISTS insurance_expiry_date    date,
  ADD COLUMN IF NOT EXISTS puc_number               text CHECK (char_length(puc_number) <= 60),
  ADD COLUMN IF NOT EXISTS puc_expiry_date          date,
  ADD COLUMN IF NOT EXISTS fitness_expiry_date      date,
  ADD COLUMN IF NOT EXISTS road_tax_valid_until     date,
  ADD COLUMN IF NOT EXISTS permit_valid_until       date,
  -- Commercial valuation (reports:view / ADMIN)
  ADD COLUMN IF NOT EXISTS acquisition_cost_paise   bigint CHECK (acquisition_cost_paise IS NULL OR acquisition_cost_paise >= 0),
  ADD COLUMN IF NOT EXISTS estimated_value_paise    bigint CHECK (estimated_value_paise IS NULL OR estimated_value_paise >= 0),
  -- Condition & operations
  ADD COLUMN IF NOT EXISTS tyre_condition           text CHECK (char_length(tyre_condition) <= 60),
  ADD COLUMN IF NOT EXISTS battery_condition        text CHECK (char_length(battery_condition) <= 60),
  ADD COLUMN IF NOT EXISTS parking_location         text CHECK (char_length(parking_location) <= 120),
  ADD COLUMN IF NOT EXISTS version                  int  NOT NULL DEFAULT 1 CHECK (version >= 1);

DO $$ BEGIN
  ALTER TABLE vehicle_units ADD CONSTRAINT vehicle_units_insurance_dates_order
    CHECK (insurance_start_date IS NULL OR insurance_expiry_date IS NULL OR insurance_expiry_date >= insurance_start_date);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ------------------------------------------------------------------ permanent field-change audit trail

CREATE TABLE IF NOT EXISTS vehicle_field_changes (
  id                  bigserial PRIMARY KEY,
  operation_id        uuid NOT NULL,
  entity_type         text NOT NULL CHECK (entity_type IN ('vehicle', 'unit')),
  entity_id           text NOT NULL,
  vehicle_id          text REFERENCES vehicles(id),
  unit_id             uuid REFERENCES vehicle_units(id),
  field_key           text NOT NULL CHECK (char_length(field_key) <= 64),
  field_label         text NOT NULL CHECK (char_length(field_label) <= 100),
  old_value           jsonb,
  new_value           jsonb,
  source              text NOT NULL CHECK (source IN ('ASSISTANT', 'WEB_ADMIN', 'ANDROID_ADMIN', 'API', 'CORRECTION', 'UNDO')),
  admin_id            uuid REFERENCES users(id),
  original_command    text CHECK (char_length(original_command) <= 1000),
  reason              text CHECK (char_length(reason) <= 500),
  execution_status    text NOT NULL DEFAULT 'APPLIED' CHECK (execution_status IN ('APPLIED', 'FAILED')),
  reverted_change_id  bigint REFERENCES vehicle_field_changes(id),
  verified            boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vehicle_field_changes_unit_idx ON vehicle_field_changes (unit_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS vehicle_field_changes_vehicle_idx ON vehicle_field_changes (vehicle_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS vehicle_field_changes_op_idx ON vehicle_field_changes (operation_id);

DROP TRIGGER IF EXISTS vehicle_field_changes_permanent ON vehicle_field_changes;
CREATE TRIGGER vehicle_field_changes_permanent
  BEFORE UPDATE OR DELETE ON vehicle_field_changes
  FOR EACH ROW EXECUTE FUNCTION paradise_forbid_change();
