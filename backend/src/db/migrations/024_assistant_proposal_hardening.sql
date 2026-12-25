-- Admin AI Agent Phase 2: harden assistant_proposals with risk tiers, payload integrity hash,
-- explicit UI-tap approval metadata, and an append-only proposal lifecycle event log.
-- Additive and non-destructive.

ALTER TABLE assistant_proposals
  ADD COLUMN IF NOT EXISTS risk_tier text NOT NULL DEFAULT 'LOW' CHECK (risk_tier IN ('LOW', 'HIGH', 'CRITICAL')),
  ADD COLUMN IF NOT EXISTS payload_hash text,
  ADD COLUMN IF NOT EXISTS requires_ui_tap boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS approval_channel text CHECK (approval_channel IN ('ui_tap', 'voice_confirm')),
  ADD COLUMN IF NOT EXISTS execution_error text;

CREATE INDEX IF NOT EXISTS assistant_proposals_pending_idx
  ON assistant_proposals (user_id, decided_at, expires_at DESC);

CREATE TABLE IF NOT EXISTS assistant_proposal_events (
  id          bigserial PRIMARY KEY,
  proposal_id uuid NOT NULL REFERENCES assistant_proposals(id),
  actor_id    uuid REFERENCES users(id),
  event_type  text NOT NULL CHECK (event_type IN ('CREATED', 'PREVIEWED', 'CONFIRMED', 'REJECTED', 'EXPIRED', 'FAILED', 'STALE_ABORTED')),
  meta        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assistant_proposal_events_proposal_idx
  ON assistant_proposal_events (proposal_id, created_at ASC);

CREATE OR REPLACE FUNCTION forbid_proposal_event_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'assistant_proposal_events is append-only';
END;
$$;

DROP TRIGGER IF EXISTS assistant_proposal_events_no_update ON assistant_proposal_events;
CREATE TRIGGER assistant_proposal_events_no_update
  BEFORE UPDATE OR DELETE ON assistant_proposal_events
  FOR EACH ROW EXECUTE FUNCTION forbid_proposal_event_mutation();
