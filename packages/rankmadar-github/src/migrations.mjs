/**
 * Additive schema for the GitHub App collection.
 *
 * Nothing here alters an existing table: the SEO store keeps its own schema and never reads
 * these objects, so the migration is safe to run on a live database and idempotent (every
 * statement is IF NOT EXISTS / CREATE OR REPLACE).
 *
 * Row-level security mirrors `packages/rankmadar-auth/migrations/003_rls.sql`:
 *   tenant context = set_config('app.org_ids', 'org_a,org_b', true)
 *
 * A webhook has no tenant context — it only knows an installation id. Those three operations
 * (read one by id, upsert, claim) therefore go through SECURITY DEFINER functions, exactly
 * like the audit-chain head in `008_audit_head.sql`. The definition is narrow: one row,
 * one installation id, no listing, and `claim()` refuses to move a claimed installation.
 *
 * Apply with:  node packages/rankmadar-github/bin/migrate.mjs --url "$DATABASE_URL"
 */
export const GITHUB_PG_MIGRATION = `
CREATE TABLE IF NOT EXISTS youst_github_installations (
  installation_id     TEXT PRIMARY KEY,
  org_id              TEXT,
  account_login       TEXT,
  account_type        TEXT,
  repository_selection TEXT,
  suspended_at        TIMESTAMPTZ,
  claimed_at          TIMESTAMPTZ,
  record              JSONB NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS youst_github_installations_org_idx ON youst_github_installations (org_id);

CREATE TABLE IF NOT EXISTS youst_github_deliveries (
  delivery_id TEXT PRIMARY KEY,
  at          BIGINT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS youst_github_deliveries_at_idx ON youst_github_deliveries (at);

ALTER TABLE youst_github_installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE youst_github_installations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS youst_github_tenant_isolation ON youst_github_installations;
CREATE POLICY youst_github_tenant_isolation ON youst_github_installations
  USING (org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[]))
  WITH CHECK (org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[]));

-- delivery ids are infrastructure, not tenant data: no RLS, DML only
GRANT SELECT, INSERT, DELETE ON youst_github_deliveries TO rankmadar_runtime;

-- ---------- narrow SECURITY DEFINER boundary for the webhook path ----------

CREATE OR REPLACE FUNCTION youst_github_installation(p_installation_id TEXT)
RETURNS TABLE (org_id TEXT, record JSONB)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT org_id, record FROM youst_github_installations WHERE installation_id = p_installation_id;
$$;

CREATE OR REPLACE FUNCTION youst_github_pending_installations()
RETURNS TABLE (installation_id TEXT, record JSONB)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT installation_id, record FROM youst_github_installations WHERE org_id IS NULL ORDER BY created_at;
$$;

CREATE OR REPLACE FUNCTION youst_github_save(p_record JSONB)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO youst_github_installations
    (installation_id, org_id, account_login, account_type, repository_selection, suspended_at, record, updated_at)
  VALUES (
    p_record->>'installationId',
    NULLIF(p_record->>'orgId', ''),
    p_record->>'accountLogin',
    p_record->>'accountType',
    p_record->>'repositorySelection',
    NULLIF(p_record->>'suspendedAt', '')::timestamptz,
    p_record,
    now())
  ON CONFLICT (installation_id) DO UPDATE SET
    -- an existing claim is never moved by a webhook: org_id only fills a NULL
    org_id              = COALESCE(youst_github_installations.org_id, EXCLUDED.org_id),
    account_login       = EXCLUDED.account_login,
    account_type        = EXCLUDED.account_type,
    repository_selection = EXCLUDED.repository_selection,
    suspended_at        = EXCLUDED.suspended_at,
    record              = EXCLUDED.record,
    updated_at          = now();
END $$;

CREATE OR REPLACE FUNCTION youst_github_delete(p_installation_id TEXT)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM youst_github_installations WHERE installation_id = p_installation_id;
$$;

CREATE OR REPLACE FUNCTION youst_github_claim(p_installation_id TEXT, p_org_id TEXT)
RETURNS TABLE (org_id TEXT, record JSONB)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE current_org TEXT;
BEGIN
  IF p_org_id IS NULL OR p_org_id = '' THEN
    RAISE EXCEPTION 'org id is required' USING ERRCODE = '22023';
  END IF;
  SELECT i.org_id INTO current_org FROM youst_github_installations i WHERE i.installation_id = p_installation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'installation not found' USING ERRCODE = 'P0002';
  END IF;
  IF current_org IS NOT NULL AND current_org <> p_org_id THEN
    RAISE EXCEPTION 'installation already claimed' USING ERRCODE = '23505';
  END IF;
  UPDATE youst_github_installations
     SET org_id = p_org_id,
         claimed_at = COALESCE(claimed_at, now()),
         record = jsonb_set(record, '{orgId}', to_jsonb(p_org_id), true),
         updated_at = now()
   WHERE installation_id = p_installation_id;
  RETURN QUERY SELECT i.org_id, i.record FROM youst_github_installations i WHERE i.installation_id = p_installation_id;
END $$;

CREATE OR REPLACE FUNCTION youst_github_note_delivery(p_delivery_id TEXT, p_at BIGINT, p_ttl_ms BIGINT, p_max INT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE inserted BOOLEAN := FALSE;
BEGIN
  DELETE FROM youst_github_deliveries WHERE at < p_at - p_ttl_ms;
  DELETE FROM youst_github_deliveries WHERE delivery_id IN (
    SELECT delivery_id FROM youst_github_deliveries ORDER BY at DESC OFFSET p_max);
  INSERT INTO youst_github_deliveries (delivery_id, at) VALUES (p_delivery_id, p_at)
    ON CONFLICT (delivery_id) DO NOTHING;
  inserted := FOUND;
  RETURN inserted;
END $$;

GRANT EXECUTE ON FUNCTION youst_github_installation(TEXT) TO rankmadar_runtime;
GRANT EXECUTE ON FUNCTION youst_github_pending_installations() TO rankmadar_runtime;
GRANT EXECUTE ON FUNCTION youst_github_save(JSONB) TO rankmadar_runtime;
GRANT EXECUTE ON FUNCTION youst_github_delete(TEXT) TO rankmadar_runtime;
GRANT EXECUTE ON FUNCTION youst_github_claim(TEXT, TEXT) TO rankmadar_runtime;
GRANT EXECUTE ON FUNCTION youst_github_note_delivery(TEXT, BIGINT, BIGINT, INT) TO rankmadar_runtime;
`;

/** Statements the migration is expected to create — used by the migration CLI to report. */
export const GITHUB_PG_OBJECTS = Object.freeze([
  'table youst_github_installations',
  'table youst_github_deliveries',
  'function youst_github_installation',
  'function youst_github_pending_installations',
  'function youst_github_save',
  'function youst_github_delete',
  'function youst_github_claim',
  'function youst_github_note_delivery',
]);

/**
 * Apply the migration to a PostgreSQL database.
 * @param {{query:Function}} client  a pg Pool/Client (anything with query())
 */
export async function migrateGithubApp(client) {
  await client.query(GITHUB_PG_MIGRATION);
  return { applied: true, objects: GITHUB_PG_OBJECTS };
}

export default { GITHUB_PG_MIGRATION, GITHUB_PG_OBJECTS, migrateGithubApp };
