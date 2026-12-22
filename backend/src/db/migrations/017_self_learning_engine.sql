-- Paradise Intelligence: Autonomous Self-Learning & Self-Improvement Engine.
-- Additive only: strictly scrubbed, admin-isolated where personal, zero fake data.
-- Never stores permissions, passwords, OTPs, payment credentials, or unverified execution claims.

-- ------------------------------------------------------------------ preference controls

ALTER TABLE assistant_preferences
  ADD COLUMN IF NOT EXISTS learning_enabled_categories jsonb NOT NULL DEFAULT '{"language":true,"patterns":true,"corrections":true,"workflows":true}',
  ADD COLUMN IF NOT EXISTS preferred_workflows jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS learning_reset_at timestamptz;

-- ------------------------------------------------------------------ per-admin learned preferences with confidence

CREATE TABLE IF NOT EXISTS assistant_learned_preferences (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category            text NOT NULL CHECK (category IN ('language', 'terminology', 'vehicle', 'workflow', 'style', 'pattern')),
  pref_key            text NOT NULL CHECK (char_length(pref_key) <= 100),
  pref_value          jsonb NOT NULL DEFAULT '{}',
  summary             text NOT NULL CHECK (char_length(summary) <= 400),
  confidence          real NOT NULL DEFAULT 0.35 CHECK (confidence >= 0 AND confidence <= 1),
  evidence_count      int NOT NULL DEFAULT 1 CHECK (evidence_count >= 1),
  is_temporary        boolean NOT NULL DEFAULT true,
  status              text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REJECTED', 'EXPIRED')),
  source_example_ids  jsonb NOT NULL DEFAULT '[]',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (admin_id, category, pref_key)
);

CREATE INDEX IF NOT EXISTS assistant_learned_prefs_admin_idx
  ON assistant_learned_preferences (admin_id, status, confidence DESC, updated_at DESC);

-- ------------------------------------------------------------------ full interaction telemetry (scrubbed)

CREATE TABLE IF NOT EXISTS assistant_interactions (
  id                    bigserial PRIMARY KEY,
  admin_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id       uuid REFERENCES assistant_conversations(id) ON DELETE SET NULL,
  channel               text NOT NULL DEFAULT 'api' CHECK (channel IN ('web', 'android', 'voice', 'api')),
  sanitized_command     text NOT NULL CHECK (char_length(sanitized_command) <= 500),
  language              text NOT NULL CHECK (language IN ('hinglish', 'en', 'hi')),
  classified_category   text NOT NULL CHECK (char_length(classified_category) <= 64),
  detected_intent       text CHECK (char_length(detected_intent) <= 64),
  selected_tool         text CHECK (char_length(selected_tool) <= 80),
  resolved_unit_id      uuid REFERENCES vehicle_units(id) ON DELETE SET NULL,
  resolved_entity       text CHECK (char_length(resolved_entity) <= 120),
  execution_status      text NOT NULL CHECK (execution_status IN ('ANSWERED', 'PROPOSED', 'EXECUTED', 'BLOCKED', 'FAILED', 'CLARIFIED', 'CANCELLED')),
  verified              boolean NOT NULL DEFAULT false,
  latency_ms            int NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  clarification_needed  boolean NOT NULL DEFAULT false,
  error_code            text CHECK (char_length(error_code) <= 64),
  error_detail          text CHECK (char_length(error_detail) <= 300),
  config_version        text NOT NULL DEFAULT 'v1.0.0' CHECK (char_length(config_version) <= 40),
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assistant_interactions_admin_idx
  ON assistant_interactions (admin_id, created_at DESC);
CREATE INDEX IF NOT EXISTS assistant_interactions_status_idx
  ON assistant_interactions (execution_status, created_at DESC);
CREATE INDEX IF NOT EXISTS assistant_interactions_lang_idx
  ON assistant_interactions (language, created_at DESC);

-- ------------------------------------------------------------------ feedback & error learning

CREATE TABLE IF NOT EXISTS assistant_corrections (
  id                   bigserial PRIMARY KEY,
  admin_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  interaction_id       bigint REFERENCES assistant_interactions(id) ON DELETE SET NULL,
  learning_example_id  bigint REFERENCES assistant_learning_examples(id) ON DELETE SET NULL,
  original_command     text NOT NULL CHECK (char_length(original_command) <= 500),
  original_intent      text CHECK (char_length(original_intent) <= 64),
  corrected_intent     text NOT NULL CHECK (char_length(corrected_intent) <= 64),
  original_tool        text CHECK (char_length(original_tool) <= 80),
  corrected_tool       text CHECK (char_length(corrected_tool) <= 80),
  error_type           text NOT NULL CHECK (error_type IN ('language', 'context', 'entity', 'date', 'number', 'tool_selection', 'business_logic')),
  correction_note      text CHECK (char_length(correction_note) <= 400),
  is_temporary         boolean NOT NULL DEFAULT true,
  promoted_to_eval     boolean NOT NULL DEFAULT false,
  verified_after_fix   boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assistant_corrections_admin_idx
  ON assistant_corrections (admin_id, created_at DESC);
CREATE INDEX IF NOT EXISTS assistant_corrections_type_idx
  ON assistant_corrections (error_type, created_at DESC);

-- ------------------------------------------------------------------ evidence-backed pattern engine

CREATE TABLE IF NOT EXISTS assistant_patterns (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id         uuid REFERENCES users(id) ON DELETE CASCADE,
  pattern_group    text NOT NULL CHECK (pattern_group IN ('user_behaviour', 'business', 'ai_performance', 'application')),
  pattern_key      text NOT NULL CHECK (char_length(pattern_key) <= 120),
  summary          text NOT NULL CHECK (char_length(summary) <= 400),
  evidence_count   int NOT NULL CHECK (evidence_count >= 2),
  confidence       real NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  sample_data      jsonb NOT NULL DEFAULT '{}',
  status           text NOT NULL DEFAULT 'DETECTED' CHECK (status IN ('DETECTED', 'DISMISSED', 'ADDRESSED')),
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS assistant_patterns_unique_idx
  ON assistant_patterns (pattern_group, pattern_key, COALESCE(admin_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- ------------------------------------------------------------------ versioned learning config (rollbackable)

CREATE TABLE IF NOT EXISTS assistant_learning_versions (
  id                   bigserial PRIMARY KEY,
  version              text NOT NULL UNIQUE CHECK (char_length(version) <= 40),
  status               text NOT NULL CHECK (status IN ('CANDIDATE', 'ACTIVE', 'ROLLED_BACK', 'REJECTED')),
  description          text NOT NULL CHECK (char_length(description) <= 400),
  config               jsonb NOT NULL DEFAULT '{}',
  baseline_metrics     jsonb,
  eval_metrics         jsonb,
  regression_detected  boolean NOT NULL DEFAULT false,
  auto_approved        boolean NOT NULL DEFAULT false,
  approved_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  activated_at         timestamptz,
  rolled_back_at       timestamptz
);

INSERT INTO assistant_learning_versions (version, status, description, config, auto_approved, activated_at)
VALUES (
  'v1.0.0',
  'ACTIVE',
  'Initial Hinglish-first learning configuration (aliases & availability phrase mappings only; never modifies RBAC or validation).',
  '{
    "hinglishAliases": {
      "meter": "odometerKm",
      "reading": "odometerKm",
      "kiraya": "basePricePaise",
      "rent": "basePricePaise",
      "bima": "insuranceExpiryDate",
      "gadi number": "registrationNumber",
      "number plate": "registrationNumber"
    },
    "phraseIntents": [
      { "phrase": "available krdo", "intent": "SET_AVAILABILITY", "category": "FLEET_OPERATION" },
      { "phrase": "active karna", "intent": "SET_AVAILABILITY", "category": "FLEET_OPERATION" },
      { "phrase": "booking ke liye open", "intent": "SET_AVAILABILITY", "category": "FLEET_OPERATION" },
      { "phrase": "rent pe deni hai", "intent": "SET_AVAILABILITY", "category": "FLEET_OPERATION" }
    ],
    "clarificationThreshold": 0.65
  }'::jsonb,
  false,
  now()
)
ON CONFLICT (version) DO NOTHING;

-- ------------------------------------------------------------------ autonomous improvement suggestions

CREATE TABLE IF NOT EXISTS assistant_improvement_suggestions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_key             text NOT NULL CHECK (char_length(issue_key) <= 120),
  issue_group           text NOT NULL CHECK (issue_group IN ('language', 'entity', 'validation', 'notifications', 'workflow', 'ui_ux', 'business')),
  title                 text NOT NULL CHECK (char_length(title) <= 160),
  evidence_summary      text NOT NULL CHECK (char_length(evidence_summary) <= 500),
  evidence_count        int NOT NULL DEFAULT 1 CHECK (evidence_count >= 1),
  root_cause            text NOT NULL CHECK (char_length(root_cause) <= 500),
  proposed_action       text NOT NULL CHECK (char_length(proposed_action) <= 500),
  candidate_patch       jsonb,
  risk_level            text NOT NULL CHECK (risk_level IN ('LOW', 'MODERATE', 'HIGH')),
  requires_code_change  boolean NOT NULL DEFAULT false,
  status                text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'EVALUATED', 'APPROVED', 'AUTO_APPLIED', 'REJECTED', 'ROLLED_BACK')),
  eval_result           jsonb,
  test_case_added       boolean NOT NULL DEFAULT false,
  version_applied       text,
  decided_by            uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at            timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS assistant_improvements_open_issue_idx
  ON assistant_improvement_suggestions (issue_key)
  WHERE status IN ('PENDING', 'EVALUATED');

-- ------------------------------------------------------------------ real evaluation runs

CREATE TABLE IF NOT EXISTS assistant_eval_runs (
  id                            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  config_version                text NOT NULL CHECK (char_length(config_version) <= 40),
  dataset_size                  int NOT NULL,
  hinglish_count                int NOT NULL,
  english_count                 int NOT NULL,
  hindi_count                   int NOT NULL,
  overall_accuracy              real NOT NULL,
  intent_accuracy               real NOT NULL,
  vehicle_id_accuracy           real,
  context_accuracy              real,
  hinglish_accuracy             real NOT NULL,
  correction_handling_accuracy  real,
  multi_step_accuracy           real,
  tool_selection_accuracy       real NOT NULL,
  verification_rate             real,
  auth_enforcement_rate         real NOT NULL,
  regression_rate               real NOT NULL DEFAULT 0,
  passed_cases                  int NOT NULL,
  total_cases                   int NOT NULL,
  failed_cases                  jsonb NOT NULL DEFAULT '[]',
  triggered_by                  text NOT NULL DEFAULT 'manual',
  created_at                    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assistant_eval_runs_created_idx
  ON assistant_eval_runs (created_at DESC);

-- ------------------------------------------------------------------ expanding Hinglish eval dataset

CREATE TABLE IF NOT EXISTS assistant_dynamic_eval_cases (
  id                         bigserial PRIMARY KEY,
  case_code                  text NOT NULL UNIQUE CHECK (char_length(case_code) <= 40),
  language                   text NOT NULL CHECK (language IN ('hinglish', 'en', 'hi')),
  category                   text NOT NULL CHECK (char_length(category) <= 40),
  expected_request_category  text CHECK (char_length(expected_request_category) <= 64),
  command                    text NOT NULL CHECK (char_length(command) <= 500),
  expected_intents           jsonb NOT NULL DEFAULT '[]',
  source                     text NOT NULL DEFAULT 'CORRECTION' CHECK (source IN ('CORRECTION', 'PATTERN', 'ADMIN')),
  approved                   boolean NOT NULL DEFAULT true,
  created_at                 timestamptz NOT NULL DEFAULT now()
);
