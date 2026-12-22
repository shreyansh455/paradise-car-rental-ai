-- Additive handover details: reuses existing pickup_at, handed_over_at and handed_over_by columns (no duplicates).
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS fuel_level_out text
    CHECK (fuel_level_out IS NULL OR fuel_level_out IN ('EMPTY', 'QUARTER', 'HALF', 'THREE_QUARTER', 'FULL')),
  ADD COLUMN IF NOT EXISTS handover_checklist jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS handover_notes text;
