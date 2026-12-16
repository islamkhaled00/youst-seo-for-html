/**
 * RankMadar naming — one place that knows both names.
 *
 * The product was called Youst until this rename. Nothing outside the constants module spells
 * the old name by hand: every kept-for-compatibility identifier is produced here, so the legacy
 * surface is auditable in one file and can be deleted in one commit when it retires.
 *
 * Rules implemented (see docs/REBRAND-MIGRATION.md):
 *   env        RANKMADAR_* wins; YOUST_* is still read, with a one-time warning.
 *   cookie     rm_sid is issued; a yse_sid session is accepted once and rotated away.
 *   storage    a new file name is written; the old file is read when the new one is absent.
 *   install    .rankmadar/ is created; .youst/ is read when the new one is absent.
 */
export * from './consts.mjs';
export { envGet, envHas, legacyEnvInUse, warnLegacyEnv, ENV_WARNED } from './env.mjs';
export { storageFile, dataDirFor, installDirFor, legacyFilePresent } from './paths.mjs';
