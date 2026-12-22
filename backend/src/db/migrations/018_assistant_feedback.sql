-- Additive only: real-usage feedback from Paradise Assistant preview cards for offline eval growth.
-- Utterances and correction text are strictly PII-scrubbed before persistence/export.

CREATE TABLE IF NOT EXISTS assistant_feedback (
  id                    bigserial PRIMARY KEY,
  pending_action_id     uuid REFERENCES assistant_proposals(id) ON DELETE SET NULL,
  admin_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  utterance             text NOT NULL CHECK (char_length(utterance) <= 500),
  language_guess        text NOT NULL CHECK (language_guess IN ('hinglish', 'en', 'hi')),
  proposed_tool         text NOT NULL CHECK (char_length(proposed_tool) <= 80),
  proposed_input_json   jsonb NOT NULL DEFAULT '{}',
  outcome               text NOT NULL CHECK (outcome IN ('confirmed', 'rejected', 'expired')),
  user_correction_text  text CHECK (char_length(user_correction_text) <= 300),
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assistant_feedback_outcome_idx
  ON assistant_feedback (outcome, created_at DESC);
CREATE INDEX IF NOT EXISTS assistant_feedback_admin_idx
  ON assistant_feedback (admin_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS assistant_feedback_proposal_outcome_idx
  ON assistant_feedback (pending_action_id, outcome)
  WHERE pending_action_id IS NOT NULL;
