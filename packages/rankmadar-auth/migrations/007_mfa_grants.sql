-- RankMadar identity — migration 007 (runtime privileges for the MFA tables)
-- 005 created mfa_challenges after 003 had already granted everything else.
GRANT SELECT, INSERT, UPDATE, DELETE ON mfa_challenges TO rankmadar_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON recovery_codes TO rankmadar_runtime;
