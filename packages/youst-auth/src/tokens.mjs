/** Token generation and hashing. Plaintext tokens never touch the store. */
import crypto from 'node:crypto';

export const TTL = {
  sessionIdleMs: 60 * 60 * 1000,        // 60 min of inactivity
  sessionAbsoluteMs: 12 * 60 * 60 * 1000,
  inviteMs: 7 * 24 * 60 * 60 * 1000,
  resetMs: 30 * 60 * 1000,
  apiKeyDefaultMs: 365 * 24 * 60 * 60 * 1000,
};

export function newToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** Constant-time comparison of two hex digests. */
export function safeEqual(a, b) {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

export function shortId(prefix = '') {
  return prefix + crypto.randomBytes(9).toString('base64url');
}

/** API key: shown once as `ysty_<id>_<secret>`; only the hash is stored. */
export function newApiKey() {
  const id = crypto.randomBytes(6).toString('hex');
  const secret = crypto.randomBytes(24).toString('base64url');
  return { id, secret, plaintext: 'ysty_' + id + '_' + secret, prefix: 'ysty_' + id };
}

export function parseApiKey(plaintext) {
  const m = /^ysty_([0-9a-f]{12})_([A-Za-z0-9_-]{20,})$/.exec(String(plaintext));
  return m ? { id: m[1], secret: m[2] } : null;
}

export default { TTL, newToken, hashToken, safeEqual, shortId, newApiKey, parseApiKey };
