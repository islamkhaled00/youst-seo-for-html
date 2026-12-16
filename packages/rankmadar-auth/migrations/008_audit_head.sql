-- RankMadar identity — migration 008 (audit chain head vs. tenant RLS)
--
-- The chained head has to be readable by EVERY audit writer, whatever its RLS
-- scope. A system row (org_id NULL, written without tenant context — login,
-- logout, MFA) still has to chain onto the previous row, and that row may be
-- tenant-scoped and therefore invisible to the caller:
--   * bootstrap writes an audit row with org_id set, inside a transaction that
--     also sets app.org_ids;
--   * the next login writes a system row with no tenant context at all.
-- Reading the head with `SELECT hash FROM audit_logs ORDER BY seq DESC LIMIT 1`
-- then returns nothing, the new row is seeded with 'GENESIS', and the chain is
-- silently FORKED — invisible to the writer, visible to a privileged verifier.
--
-- SECURITY DEFINER exposes exactly one opaque hash (never a row), so the chain
-- stays globally linear without granting cross-tenant SELECT. The function is
-- created by the migrator (the table owner), which must be able to bypass RLS
-- (superuser or BYPASSRLS) for the head to be truly global.
CREATE OR REPLACE FUNCTION youst_audit_head() RETURNS TEXT
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$ SELECT hash FROM public.audit_logs ORDER BY seq DESC LIMIT 1 $$;

REVOKE ALL ON FUNCTION youst_audit_head() FROM PUBLIC;

-- 003 creates rankmadar_runtime if it is missing, and migrations run in order, so
-- the role is present here; the guard keeps the file idempotent and safe when a
-- database is migrated with the runtime role disabled.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'rankmadar_runtime') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION youst_audit_head() TO rankmadar_runtime';
  END IF;
END $$;
