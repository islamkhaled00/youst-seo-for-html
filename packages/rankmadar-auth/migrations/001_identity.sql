-- RankMadar identity schema — migration 001
-- Applied by packages/rankmadar-auth/src/migrate.mjs (idempotent; safe to re-run).
-- Roles are created out-of-band (WP-B): rankmadar_migrator owns, rankmadar_runtime runs.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS organizations (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS websites (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  base_url    TEXT,
  root        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS websites_org_idx ON websites (org_id);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL,
  name          TEXT,
  password_hash TEXT,
  status        TEXT NOT NULL DEFAULT 'active',   -- active | invited | disabled | deleted
  failed_count  INTEGER NOT NULL DEFAULT 0,
  locked_until  TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  totp_secret   TEXT,                              -- encrypted at rest (WP-C)
  totp_enabled  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users (lower(email));

CREATE TABLE IF NOT EXISTS memberships (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id      TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  website_id  TEXT REFERENCES websites(id) ON DELETE CASCADE,
  role        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, org_id, website_id, role)
);
CREATE INDEX IF NOT EXISTS memberships_user_idx ON memberships (user_id);
CREATE INDEX IF NOT EXISTS memberships_scope_idx ON memberships (org_id, website_id);

CREATE TABLE IF NOT EXISTS sessions (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash          TEXT NOT NULL,
  csrf                TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  idle_expires_at     TIMESTAMPTZ NOT NULL,
  absolute_expires_at TIMESTAMPTZ NOT NULL,
  revoked_at          TIMESTAMPTZ,
  ip                  TEXT,
  user_agent          TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_idx ON sessions (token_hash);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions (absolute_expires_at);

CREATE TABLE IF NOT EXISTS api_keys (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  website_id    TEXT REFERENCES websites(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  prefix        TEXT NOT NULL,
  secret_hash   TEXT NOT NULL,
  permissions   JSONB NOT NULL DEFAULT '[]'::jsonb,
  ip_allow      JSONB NOT NULL DEFAULT '[]'::jsonb,
  rate_per_min  INTEGER NOT NULL DEFAULT 120,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL,
  last_used_at  TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS api_keys_secret_idx ON api_keys (secret_hash);
CREATE INDEX IF NOT EXISTS api_keys_scope_idx ON api_keys (org_id, website_id);

CREATE TABLE IF NOT EXISTS invitations (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  org_id      TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  website_id  TEXT REFERENCES websites(id) ON DELETE CASCADE,
  role        TEXT NOT NULL,
  token_hash  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS invitations_token_idx ON invitations (token_hash);

CREATE TABLE IF NOT EXISTS password_resets (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS password_resets_token_idx ON password_resets (token_hash);

CREATE TABLE IF NOT EXISTS login_attempts (
  id          BIGSERIAL PRIMARY KEY,
  email       TEXT NOT NULL,
  ip          TEXT,
  ok          BOOLEAN NOT NULL,
  at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_attempts_email_idx ON login_attempts (email, at DESC);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket      TEXT NOT NULL,
  window_key  TEXT NOT NULL,
  count       INTEGER NOT NULL DEFAULT 0,
  expires_at  TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (bucket, window_key)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  seq         BIGSERIAL PRIMARY KEY,
  actor_id    TEXT,
  actor_type  TEXT NOT NULL DEFAULT 'system',
  org_id      TEXT,
  website_id  TEXT,
  resource    TEXT,
  resource_id TEXT,
  op          TEXT NOT NULL,
  result      TEXT NOT NULL DEFAULT 'ok',
  request_id  TEXT,
  details     JSONB,
  at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  prev_hash   TEXT,
  hash        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_scope_idx ON audit_logs (org_id, at DESC);

CREATE TABLE IF NOT EXISTS recovery_codes (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash   TEXT NOT NULL,
  used_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS recovery_codes_hash_idx ON recovery_codes (code_hash);

CREATE TABLE IF NOT EXISTS security_settings (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL
);
