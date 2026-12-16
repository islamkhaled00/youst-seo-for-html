-- RankMadar identity/SEO security — migration 003 (WP-B: roles + RLS)
-- Roles themselves are created by the migrator (see scripts/verify-rls.mjs) so that
-- passwords never live in a migration file.

-- ---------- roles (LOGIN/password are provisioned out-of-band) ----------
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rankmadar_migrator') THEN
    CREATE ROLE rankmadar_migrator NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rankmadar_runtime') THEN
    CREATE ROLE rankmadar_runtime NOLOGIN;
  END IF;
END $$;

-- ---------- runtime privileges: DML only, no DDL, no ownership ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['organizations','websites','users','memberships','sessions','api_keys',
                           'invitations','password_resets','login_attempts','rate_limits',
                           'audit_logs','recovery_codes','security_settings','schema_migrations']
  LOOP
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
  END LOOP;
END $$;

GRANT USAGE ON SCHEMA public TO rankmadar_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  organizations, websites, users, memberships, sessions, api_keys, invitations,
  password_resets, login_attempts, rate_limits, audit_logs, recovery_codes, security_settings
TO rankmadar_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO rankmadar_runtime;

-- the runtime role must never be able to change the schema or the policies
REVOKE CREATE ON SCHEMA public FROM rankmadar_runtime;

-- ---------- row-level security ----------
-- Tenant context is set per transaction by the application:
--   SELECT set_config('app.org_ids', 'org_a,org_b', true);
-- Real authentication lookups (users/sessions/audit of the account itself) stay
-- outside RLS by design; tenant-owned rows are filtered here.

ALTER TABLE websites      ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships   ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys      ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations   ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs    ENABLE ROW LEVEL SECURITY;

ALTER TABLE websites      FORCE ROW LEVEL SECURITY;
ALTER TABLE memberships   FORCE ROW LEVEL SECURITY;
ALTER TABLE api_keys      FORCE ROW LEVEL SECURITY;
ALTER TABLE invitations   FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_logs    FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON websites;
CREATE POLICY tenant_isolation ON websites
  USING (org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[]))
  WITH CHECK (org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[]));

DROP POLICY IF EXISTS tenant_isolation ON memberships;
CREATE POLICY tenant_isolation ON memberships
  USING (org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[]))
  WITH CHECK (org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[]));

DROP POLICY IF EXISTS tenant_isolation ON api_keys;
CREATE POLICY tenant_isolation ON api_keys
  USING (org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[]))
  WITH CHECK (org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[]));

DROP POLICY IF EXISTS tenant_isolation ON invitations;
CREATE POLICY tenant_isolation ON invitations
  USING (org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[]))
  WITH CHECK (org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[]));

-- audit rows without an organization (login, system) stay visible to the account
-- path; tenant-scoped rows are filtered.
DROP POLICY IF EXISTS tenant_isolation ON audit_logs;
CREATE POLICY tenant_isolation ON audit_logs
  USING (org_id IS NULL OR org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[]))
  WITH CHECK (org_id IS NULL OR org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[]));
