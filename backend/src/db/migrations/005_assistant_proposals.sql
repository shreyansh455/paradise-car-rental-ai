-- Admin assistant: changes proposed by voice or text, applied only after the admin confirms (D-026).
-- Additive: one new table.

CREATE TABLE IF NOT EXISTS assistant_proposals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id),
  message      text NOT NULL CHECK (char_length(message) <= 500),
  -- The exact changes to apply, built and validated on the server. Clients only send the id back.
  actions      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  decided_at   timestamptz,
  outcome      text CHECK (outcome IN ('EXECUTED', 'CANCELLED', 'FAILED')),
  result       jsonb
);
CREATE INDEX IF NOT EXISTS assistant_proposals_user_idx ON assistant_proposals (user_id, created_at DESC);
