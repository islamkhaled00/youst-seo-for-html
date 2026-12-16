-- RankMadar SEO security — migration 004 (SEO grants + RLS for rankmadar_runtime)
-- Tenant ownership for SEO rows is derived from youst_pages.website_id → websites.org_id.

-- ---------- privileges ----------
GRANT SELECT, INSERT, UPDATE, DELETE ON youst_pages, youst_revisions TO rankmadar_runtime;
GRANT SELECT, INSERT, UPDATE ON youst_sites TO rankmadar_runtime;
GRANT SELECT, INSERT, UPDATE ON youst_meta TO rankmadar_runtime;
GRANT SELECT ON youst_schema_versions TO rankmadar_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO rankmadar_runtime;

-- ---------- row-level security ----------
ALTER TABLE youst_pages     ENABLE ROW LEVEL SECURITY;
ALTER TABLE youst_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE youst_pages     FORCE ROW LEVEL SECURITY;
ALTER TABLE youst_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE youst_sites     ENABLE ROW LEVEL SECURITY;
ALTER TABLE youst_sites     FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON youst_pages;
CREATE POLICY tenant_isolation ON youst_pages
  USING (EXISTS (
    SELECT 1 FROM websites w
     WHERE w.id = youst_pages.website_id
       AND w.org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[])))
  WITH CHECK (EXISTS (
    SELECT 1 FROM websites w
     WHERE w.id = youst_pages.website_id
       AND w.org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[])));

DROP POLICY IF EXISTS tenant_isolation ON youst_revisions;
CREATE POLICY tenant_isolation ON youst_revisions
  USING (EXISTS (
    SELECT 1 FROM websites w
     WHERE w.id = youst_revisions.website_id
       AND w.org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[])))
  WITH CHECK (EXISTS (
    SELECT 1 FROM websites w
     WHERE w.id = youst_revisions.website_id
       AND w.org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[])));

DROP POLICY IF EXISTS tenant_isolation ON youst_sites;
CREATE POLICY tenant_isolation ON youst_sites
  USING (EXISTS (
    SELECT 1 FROM websites w
     WHERE w.id = youst_sites.website_id
       AND w.org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[])))
  WITH CHECK (EXISTS (
    SELECT 1 FROM websites w
     WHERE w.id = youst_sites.website_id
       AND w.org_id = ANY (string_to_array(coalesce(current_setting('app.org_ids', true), ''), ',')::text[])));
