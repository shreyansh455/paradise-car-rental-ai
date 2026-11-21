-- Fleet management: odometer readings, service tracking and handover records (D-022).
-- Adds columns and one table only; nothing existing is changed or removed.

ALTER TABLE vehicle_units
  ADD COLUMN IF NOT EXISTS odometer_km          int  NOT NULL DEFAULT 0 CHECK (odometer_km >= 0),
  ADD COLUMN IF NOT EXISTS service_interval_km  int  NOT NULL DEFAULT 10000 CHECK (service_interval_km BETWEEN 500 AND 100000),
  ADD COLUMN IF NOT EXISTS last_service_km      int  CHECK (last_service_km >= 0),
  ADD COLUMN IF NOT EXISTS last_service_on      date,
  ADD COLUMN IF NOT EXISTS color                text CHECK (char_length(color) <= 30),
  ADD COLUMN IF NOT EXISTS notes                text CHECK (char_length(notes) <= 1000),
  ADD COLUMN IF NOT EXISTS updated_at           timestamptz NOT NULL DEFAULT now();

-- Handover (car goes out) and return (car comes back) records on each booking.
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS odometer_out_km  int  CHECK (odometer_out_km >= 0),
  ADD COLUMN IF NOT EXISTS odometer_in_km   int  CHECK (odometer_in_km >= 0),
  ADD COLUMN IF NOT EXISTS driven_by        text CHECK (char_length(driven_by) <= 80),
  ADD COLUMN IF NOT EXISTS handed_over_at   timestamptz,
  ADD COLUMN IF NOT EXISTS handed_over_by   uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS returned_at      timestamptz,
  ADD COLUMN IF NOT EXISTS returned_by      uuid REFERENCES users(id);
ALTER TABLE bookings ADD CONSTRAINT bookings_odometer_order
  CHECK (odometer_in_km IS NULL OR odometer_out_km IS NULL OR odometer_in_km >= odometer_out_km);
CREATE INDEX IF NOT EXISTS bookings_unit_idx ON bookings (unit_id, pickup_at DESC);

-- Service history per physical car.
CREATE TABLE IF NOT EXISTS unit_services (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id      uuid NOT NULL REFERENCES vehicle_units(id),
  odometer_km  int  NOT NULL CHECK (odometer_km >= 0),
  serviced_on  date NOT NULL,
  cost_paise   int  NOT NULL DEFAULT 0 CHECK (cost_paise >= 0),
  note         text CHECK (char_length(note) <= 300),
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS unit_services_unit_idx ON unit_services (unit_id, serviced_on DESC, created_at DESC);
