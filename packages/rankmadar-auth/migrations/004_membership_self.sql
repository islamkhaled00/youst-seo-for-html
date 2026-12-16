-- RankMadar identity — migration 004 (self-service reads under RLS)
-- Authentication happens before any tenant is known, so a user must be able to
-- read their OWN memberships (and only those) without a tenant context.

DROP POLICY IF EXISTS self_memberships ON memberships;
CREATE POLICY self_memberships ON memberships
  FOR SELECT
  USING (user_id = coalesce(current_setting('app.user_id', true), ''));
