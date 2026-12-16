/**
 * MFA primitives — RFC 4226 (HOTP) / RFC 6238 (TOTP) with node:crypto, AES-256-GCM
 * for secrets at rest, and high-entropy recovery codes.
 *
 * No custom cryptography: HMAC-SHA1, AES-256-GCM and SHA-256 come from the
 * platform. Secrets never leave this module in plaintext to logs or API output.
 */
import crypto from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const TOTP = { step: 30, digits: 6, window: 1 };

export function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export function newTotpSecret(bytes = 20) { return base32Encode(crypto.randomBytes(bytes)); }

export function hotp(secretBuf, counter, digits = TOTP.digits) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', secretBuf).update(buf).digest();
  const off = h[h.length - 1] & 0x0f;
  const code = ((h.readUInt32BE(off) & 0x7fffffff) % 10 ** digits).toString().padStart(digits, '0');
  return code;
}

export function totpAt(secret, atMs = Date.now(), step = TOTP.step) {
  return hotp(base32Decode(secret), Math.floor(atMs / 1000 / step));
}

/** Returns the matching step, or null. `window` allows ±N steps of clock drift. */
export function verifyTotp(secret, code, { atMs = Date.now(), window = TOTP.window, step = TOTP.step } = {}) {
  const want = String(code || '').replace(/\D/g, '');
  if (want.length !== TOTP.digits) return null;
  const base = Math.floor(atMs / 1000 / step);
  for (let d = -window; d <= window; d++) {
    const counter = base + d;
    if (counter < 0) continue;
    const candidate = hotp(base32Decode(secret), counter);
    if (crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(want))) return counter;
  }
  return null;
}

export function provisioningUri({ secret, email, issuer = 'RankMadar SEO' }) {
  const label = encodeURIComponent(issuer + ':' + email);
  const q = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(TOTP.digits), period: String(TOTP.step) });
  return 'otpauth://totp/' + label + '?' + q.toString();
}

/* ---------------- secret encryption at rest ---------------- */
export function parseKey(raw) {
  if (!raw) return null;
  const key = Buffer.from(String(raw), 'base64');
  if (key.length !== 32) throw new Error('RANKMADAR_MFA_KEY must be 32 bytes (base64)');
  return key;
}

export function encryptSecret(plain, key, keyId = 1) {
  if (!key) throw Object.assign(new Error('MFA encryption key is not configured'), { code: 'ENOKEY' });
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return 'v' + keyId + ':' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

export function decryptSecret(blob, keys) {
  const m = /^v(\d+):(.+)$/.exec(String(blob || ''));
  if (!m) throw Object.assign(new Error('malformed encrypted secret'), { code: 'EBADSECRET' });
  const key = keys[Number(m[1])];
  if (!key) throw Object.assign(new Error('unknown MFA key version ' + m[1]), { code: 'ENOKEY' });
  const raw = Buffer.from(m[2], 'base64');
  const iv = raw.subarray(0, 12), tag = raw.subarray(12, 28), ct = raw.subarray(28);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}

/* ---------------- recovery codes ---------------- */
export function newRecoveryCodes(count = 10) {
  const codes = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, '').slice(0, 10).toUpperCase();
    codes.push(raw.slice(0, 5) + '-' + raw.slice(5));
  }
  return codes;
}

export function hashRecovery(code) {
  const norm = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return crypto.createHash('sha256').update(norm).digest('hex');
}
