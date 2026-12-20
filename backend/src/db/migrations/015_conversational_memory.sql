-- Paradise Intelligence: persistent Hinglish conversational memory engine.
-- Additive only: strictly isolated per authenticated admin account.

-- ------------------------------------------------------------------ conversations

CREATE TABLE IF NOT EXISTS assistant_conversations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title            text CHECK (char_length(title) <= 120),
  summary          text CHECK (char_length(summary) <= 2000),
  active_entities  jsonb NOT NULL DEFAULT '{}',
  pending_state    jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL DEFAULT (now() + interval '30 days')
);

CREATE INDEX IF NOT EXISTS assistant_conversations_admin_idx
  ON assistant_conversations (admin_id, updated_at DESC);

-- ------------------------------------------------------------------ message history (scrubbed)

CREATE TABLE IF NOT EXISTS assistant_messages (
  id               bigserial PRIMARY KEY,
  conversation_id  uuid NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  admin_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role             text NOT NULL CHECK (role IN ('user', 'assistant')),
  content          text NOT NULL CHECK (char_length(content) <= 4000),
  intent           text CHECK (char_length(intent) <= 64),
  entities         jsonb NOT NULL DEFAULT '{}',
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assistant_messages_conv_idx
  ON assistant_messages (conversation_id, id DESC);
CREATE INDEX IF NOT EXISTS assistant_messages_admin_idx
  ON assistant_messages (admin_id, created_at DESC);

-- ------------------------------------------------------------------ structured memories

CREATE TABLE IF NOT EXISTS assistant_memories (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id                uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category                text NOT NULL CHECK (category IN ('preference', 'nickname', 'topic', 'correction', 'workflow', 'task')),
  mem_key                 text NOT NULL CHECK (char_length(mem_key) <= 100),
  mem_value               jsonb NOT NULL DEFAULT '{}',
  summary                 text NOT NULL CHECK (char_length(summary) <= 400),
  relevance_score         real NOT NULL DEFAULT 1.0 CHECK (relevance_score >= 0 AND relevance_score <= 10),
  access_count            int  NOT NULL DEFAULT 0 CHECK (access_count >= 0),
  source_conversation_id  uuid REFERENCES assistant_conversations(id) ON DELETE SET NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  last_accessed_at        timestamptz,
  expires_at              timestamptz,
  UNIQUE (admin_id, category, mem_key)
);

CREATE INDEX IF NOT EXISTS assistant_memories_admin_idx
  ON assistant_memories (admin_id, category, updated_at DESC);

-- ------------------------------------------------------------------ long-term admin preferences

CREATE TABLE IF NOT EXISTS assistant_preferences (
  admin_id               uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferred_language     text NOT NULL DEFAULT 'hinglish' CHECK (preferred_language IN ('hinglish', 'en', 'hi')),
  response_style         text NOT NULL DEFAULT 'concise' CHECK (response_style IN ('concise', 'detailed')),
  date_format            text NOT NULL DEFAULT 'DD Mon YYYY' CHECK (char_length(date_format) <= 32),
  number_format          text NOT NULL DEFAULT 'en-IN' CHECK (char_length(number_format) <= 16),
  vehicle_nicknames      jsonb NOT NULL DEFAULT '{}',
  preferred_terminology  jsonb NOT NULL DEFAULT '{}',
  frequent_commands      jsonb NOT NULL DEFAULT '[]',
  updated_at             timestamptz NOT NULL DEFAULT now()
);
