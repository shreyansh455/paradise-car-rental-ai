-- Paradise Intelligence 2.0: DB-backed application change requests & sanitized learning/eval store.
-- Additive only: nothing existing is modified destructively.

-- Authorized workflow queue for software, UI/UX, bug-fix, workflow and integration change requests.
-- The runtime server NEVER executes arbitrary shell commands or silently rewrites production code.
CREATE TABLE IF NOT EXISTS assistant_change_requests (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id             uuid NOT NULL REFERENCES users(id),
  conversation_id      uuid REFERENCES assistant_conversations(id) ON DELETE SET NULL,
  request_category     text NOT NULL CHECK (request_category IN (
    'CONFIGURATION_CHANGE',
    'NEW_FEATURE_REQUEST',
    'UI_UX_CHANGE',
    'BUG_FIX',
    'WORKFLOW_MODIFICATION',
    'INTEGRATION_REQUEST',
    'MULTI_STEP_DEV_TASK'
  )),
  title                text NOT NULL CHECK (char_length(title) <= 140),
  original_command     text NOT NULL CHECK (char_length(original_command) <= 1000),
  summary              text NOT NULL CHECK (char_length(summary) <= 1000),
  affected_modules     jsonb NOT NULL DEFAULT '[]',
  affected_files       jsonb NOT NULL DEFAULT '[]',
  implementation_plan  jsonb NOT NULL DEFAULT '[]',
  dependencies         jsonb NOT NULL DEFAULT '[]',
  verification_checks  jsonb NOT NULL DEFAULT '[]',
  risk_level           text NOT NULL CHECK (risk_level IN ('LOW', 'MODERATE', 'HIGH')),
  status               text NOT NULL DEFAULT 'AWAITING_APPROVAL' CHECK (status IN (
    'AWAITING_APPROVAL',
    'APPROVED',
    'IN_PROGRESS',
    'VERIFIED',
    'CANCELLED',
    'ROLLED_BACK'
  )),
  rollback_note        text CHECK (char_length(rollback_note) <= 500),
  decision_note        text CHECK (char_length(decision_note) <= 500),
  decided_by           uuid REFERENCES users(id),
  decided_at           timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assistant_change_requests_status_idx
  ON assistant_change_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS assistant_change_requests_admin_idx
  ON assistant_change_requests (admin_id, created_at DESC);

-- Protected learning & evaluation examples (strictly PII-scrubbed; never auto-changes permissions or rules).
CREATE TABLE IF NOT EXISTS assistant_learning_examples (
  id                    bigserial PRIMARY KEY,
  sanitized_command     text NOT NULL CHECK (char_length(sanitized_command) <= 500),
  language              text NOT NULL CHECK (language IN ('hinglish', 'en', 'hi')),
  classified_category   text NOT NULL CHECK (char_length(classified_category) <= 64),
  detected_intent       text CHECK (char_length(detected_intent) <= 64),
  resolved_entity       text CHECK (char_length(resolved_entity) <= 120),
  selected_tool         text CHECK (char_length(selected_tool) <= 80),
  execution_status      text NOT NULL CHECK (execution_status IN ('ANSWERED', 'PROPOSED', 'EXECUTED', 'BLOCKED', 'FAILED', 'CLARIFIED')),
  user_correction       text CHECK (char_length(user_correction) <= 300),
  clarification_needed  boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assistant_learning_lang_idx
  ON assistant_learning_examples (language, created_at DESC);
