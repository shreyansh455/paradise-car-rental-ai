-- Paradise Intelligence: conversational session memory, idempotent operations ledger,
-- temporary vehicle pricing overrides, and anonymized evaluation samples.
-- Additive only: nothing existing is dropped or altered destructively.

-- Optional vehicle-specific override columns on existing pricing_events table
-- so temporary pricing rules ("Creta ka rent agle 5 din 2500/day") are real DB rules.
ALTER TABLE pricing_events
  ADD COLUMN IF NOT EXISTS vehicle_id          text REFERENCES vehicles(id),
  ADD COLUMN IF NOT EXISTS category            text CHECK (category IS NULL OR category IN ('Hatchback', 'Sedan', 'SUV', 'Luxury')),
  ADD COLUMN IF NOT EXISTS override_price_paise int CHECK (override_price_paise IS NULL OR override_price_paise > 0),
  ADD COLUMN IF NOT EXISTS created_by          uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS reason              text CHECK (char_length(reason) <= 300);

CREATE INDEX IF NOT EXISTS pricing_events_active_idx ON pricing_events (is_active, starts_on, ends_on);

-- Per-admin conversational session context & follow-up memory (scoped strictly to authenticated admin).
CREATE TABLE IF NOT EXISTS assistant_sessions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  pending_proposal_id  uuid REFERENCES assistant_proposals(id) ON DELETE SET NULL,
  context              jsonb NOT NULL DEFAULT '{}',
  updated_at           timestamptz NOT NULL DEFAULT now(),
  expires_at           timestamptz NOT NULL DEFAULT (now() + interval '4 hours')
);

-- Idempotent execution ledger for multi-action plans & voice/network retry protection.
CREATE TABLE IF NOT EXISTS assistant_operations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id),
  idempotency_key   text UNIQUE CHECK (char_length(idempotency_key) <= 128),
  proposal_id       uuid REFERENCES assistant_proposals(id),
  status            text NOT NULL CHECK (status IN ('PENDING', 'EXECUTED', 'PARTIAL', 'FAILED', 'CANCELLED')),
  risk_level        text NOT NULL DEFAULT 'CRITICAL' CHECK (risk_level IN ('READ', 'LOW', 'CRITICAL', 'HIGH')),
  summary           text,
  results           jsonb NOT NULL DEFAULT '[]',
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assistant_operations_user_idx ON assistant_operations (user_id, created_at DESC);

-- Anonymized evaluation samples for continuous prompt/intent improvement (never stores PII or payment secrets).
CREATE TABLE IF NOT EXISTS assistant_eval_failures (
  id                  bigserial PRIMARY KEY,
  sanitized_command   text NOT NULL CHECK (char_length(sanitized_command) <= 500),
  detected_intent     text,
  expected_intent     text,
  failure_category    text NOT NULL CHECK (failure_category IN ('INTENT', 'ENTITY', 'DATE', 'NUMBER', 'TOOL', 'PERMISSION', 'CONFLICT', 'EXECUTION')),
  language            text CHECK (language IN ('en', 'hi', 'hinglish')),
  notes               text CHECK (char_length(notes) <= 300),
  created_at          timestamptz NOT NULL DEFAULT now()
);
