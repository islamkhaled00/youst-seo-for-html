export { IdentityStore, publicUser, publicSession } from './identity-store.mjs';
export { PostgresIdentityStore, openPostgresIdentity } from './postgres-identity-store.mjs';
export { PERMISSIONS, ROLES, can, permissionsFor, authorize } from './permissions.mjs';
export { hashPassword, verifyPassword, checkPasswordPolicy, needsRehash, PASSWORD_MIN } from './password.mjs';
export { TTL, newToken, hashToken, safeEqual, parseApiKey } from './tokens.mjs';
export { RateLimiter } from './rate-limit.mjs';
export { sanitizeHtml, escapeHtml, safeJsonForScript, isSafeUrl } from './sanitize.mjs';

import { IdentityStore } from './identity-store.mjs';

/** Open the identity store (JSON today, PostgreSQL-backed later — same contract). */
export async function openIdentity(dir) { return IdentityStore.open({ dir }); }

export default { openIdentity };
