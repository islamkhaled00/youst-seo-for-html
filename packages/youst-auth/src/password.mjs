/**
 * Password hashing with scrypt (Node core) — an established KDF, no custom crypto.
 *
 * Parameters: N=2^15 (32768), r=8, p=1, 64-byte key, 16-byte random salt,
 * 128*N*r ≈ 33 MB per hash. Stored as `scrypt$N$r$p$salt$hash` (base64url).
 *
 * Why scrypt and not Argon2id: Argon2 needs a native module; this keeps the
 * package dependency-free while remaining a memory-hard KDF. Both are accepted
 * by OWASP ASVS 2.4.1; the parameters below are at the ASVS-recommended level.
 */
import crypto from 'node:crypto';

export const PARAMS = { N: 32768, r: 8, p: 1, keylen: 64, saltlen: 16 };
const MAXMEM = 128 * PARAMS.N * PARAMS.r * 2;   // headroom for the KDF

export const PASSWORD_MIN = 12;

/** Basic policy: length first (NIST), then a light character-class sanity check. */
export function checkPasswordPolicy(password, { email = '', min = PASSWORD_MIN } = {}) {
  const errors = [];
  const pw = String(password || '');
  if (pw.length < min) errors.push('الحد الأدنى ' + min + ' حرفاً');
  if (/^(.)\1+$/.test(pw)) errors.push('لا تستخدم حرفاً واحداً مكرراً');
  const local = email ? String(email).toLowerCase().split('@')[0] : '';
  if (local.length >= 4 && pw.toLowerCase().includes(local)) errors.push('لا تحتوي على بريدك');
  if (/^(password|qwerty|letmein|admin|welcome|iloveyou)/i.test(pw)) errors.push('كلمة مرور شائعة');
  if (/^\d+$/.test(pw)) errors.push('أرقام فقط غير كافٍ');
  return { ok: errors.length === 0, errors };
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(PARAMS.saltlen);
  const hash = crypto.scryptSync(String(password), salt, PARAMS.keylen, { N: PARAMS.N, r: PARAMS.r, p: PARAMS.p, maxmem: MAXMEM });
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

/** Constant-time verification. Returns false for malformed stored values. */
export function verifyPassword(password, stored) {
  try {
    const [scheme, N, r, p, saltB64, hashB64] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const salt = Buffer.from(saltB64, 'base64url');
    const expected = Buffer.from(hashB64, 'base64url');
    const actual = crypto.scryptSync(String(password), salt, expected.length, { N: Number(N), r: Number(r), p: Number(p), maxmem: MAXMEM });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}

/** True when a stored hash uses weaker parameters than the current policy. */
export function needsRehash(stored) {
  try {
    const [, N, r, p] = String(stored).split('$');
    return Number(N) < PARAMS.N || Number(r) < PARAMS.r || Number(p) < PARAMS.p;
  } catch { return true; }
}

export default { hashPassword, verifyPassword, checkPasswordPolicy, needsRehash, PARAMS, PASSWORD_MIN };
