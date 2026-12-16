-- RankMadar identity — migration 006 (API-key self lookup under RLS)
-- A request authenticates with a key id it does not yet trust as a tenant, so the
-- row must be readable by id only, inside a transaction that sets app.api_key_id.
DROP POLICY IF EXISTS api_key_self ON api_keys;
CREATE POLICY api_key_self ON api_keys
  FOR SELECT
  USING (id = coalesce(current_setting('app.api_key_id', true), ''));
