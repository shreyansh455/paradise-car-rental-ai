-- Tracks OTA app update metadata, release notes and audited rollback markers (never stores EAS/signing credentials).
CREATE TABLE IF NOT EXISTS app_update_releases (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel            text NOT NULL CHECK (channel IN ('development', 'staging', 'production')),
  runtime_version    text NOT NULL,
  update_id          text NOT NULL,
  release_notes      text NOT NULL DEFAULT '',
  rollout_percent    int NOT NULL DEFAULT 100 CHECK (rollout_percent BETWEEN 1 AND 100),
  status             text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ROLLED_BACK')),
  published_by       uuid REFERENCES users(id),
  rolled_back_by     uuid REFERENCES users(id),
  rolled_back_reason text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  rolled_back_at     timestamptz
);

CREATE INDEX IF NOT EXISTS app_update_releases_lookup_idx
  ON app_update_releases (channel, runtime_version, created_at DESC);
