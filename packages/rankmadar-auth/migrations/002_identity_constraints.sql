-- RankMadar identity schema — migration 002 (constraint corrections)
-- Fixes found in schema review:
--   1. organization↔website consistency must be enforced by the database, not by JS
--   2. organization-level memberships must not be duplicated when website_id IS NULL
-- Requires PostgreSQL 15+ (UNIQUE NULLS NOT DISTINCT) — CI uses postgres:16.

-- 1) allow composite foreign keys to websites
ALTER TABLE websites
  DROP CONSTRAINT IF EXISTS websites_id_org_key;
ALTER TABLE websites
  ADD CONSTRAINT websites_id_org_key UNIQUE (id, org_id);

-- 2) website-scoped rows must belong to the same organization
ALTER TABLE memberships
  DROP CONSTRAINT IF EXISTS memberships_site_org_fk;
ALTER TABLE memberships
  ADD CONSTRAINT memberships_site_org_fk
  FOREIGN KEY (website_id, org_id) REFERENCES websites (id, org_id)
  ON DELETE CASCADE;

ALTER TABLE api_keys
  DROP CONSTRAINT IF EXISTS api_keys_site_org_fk;
ALTER TABLE api_keys
  ADD CONSTRAINT api_keys_site_org_fk
  FOREIGN KEY (website_id, org_id) REFERENCES websites (id, org_id)
  ON DELETE CASCADE;

ALTER TABLE invitations
  DROP CONSTRAINT IF EXISTS invitations_site_org_fk;
ALTER TABLE invitations
  ADD CONSTRAINT invitations_site_org_fk
  FOREIGN KEY (website_id, org_id) REFERENCES websites (id, org_id)
  ON DELETE CASCADE;

-- 3) one organization-level membership per (user, org, role) — NULL is a value here
ALTER TABLE memberships
  DROP CONSTRAINT IF EXISTS memberships_org_level_uniq;
ALTER TABLE memberships
  ADD CONSTRAINT memberships_org_level_uniq
  UNIQUE NULLS NOT DISTINCT (user_id, org_id, website_id, role);
