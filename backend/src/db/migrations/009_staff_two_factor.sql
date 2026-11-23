-- Two-step sign-in for every owner, admin and staff account (D-036): password, then a 6-digit code from an
-- authenticator app (RFC 6238 TOTP), or a one-time backup code.

-- The authenticator secret, encrypted with DOCUMENT_ENCRYPTION_KEY (AES-256-GCM). NULL until set up.
ALTER TABLE users ADD COLUMN totp_secret_enc bytea;
ALTER TABLE users ADD COLUMN totp_enabled_at timestamptz;
-- The last 30-second time step accepted, so a code seen by someone else can never be used twice.
ALTER TABLE users ADD COLUMN totp_last_step bigint;

-- Ten one-time backup codes per account, stored only as HMACs.
CREATE TABLE staff_backup_codes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at    timestamptz
);
CREATE INDEX staff_backup_codes_user_idx ON staff_backup_codes (user_id);

-- The step between a correct password and a session: short-lived, single use, a few attempts.
-- Only the SHA-256 of the challenge token is stored. For set-up, the new secret waits here (encrypted) until a code
-- from the app proves it was saved.
CREATE TABLE staff_login_challenges (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash      text NOT NULL UNIQUE,
  mode            text NOT NULL CHECK (mode IN ('VERIFY', 'ENROLL')),
  pending_secret_enc bytea,
  attempts        int NOT NULL DEFAULT 0,
  platform        text,
  device_name     text,
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX staff_login_challenges_user_idx ON staff_login_challenges (user_id);

-- Wrong staff passwords are counted per account AND per network (an IPv4 address or an IPv6 /64). Someone guessing
-- from their own network locks only that network out, never the owner on theirs (BUG-060). Accounts that have not set
-- up the authenticator yet also keep the account-wide lock in users.failed_logins / locked_until.
CREATE TABLE staff_login_failures (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network      text NOT NULL,
  failures     int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, network)
);

-- Every staff session opened with the password alone ends now; the next sign-in uses the two steps.
UPDATE sessions SET revoked_at = now(), revoke_reason = 'two_factor_required'
 WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE role <> 'CUSTOMER');
