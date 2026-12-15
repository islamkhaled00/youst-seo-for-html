/**
 * GitHub App authentication: an RS256 JWT signed with the App's private key.
 *
 * Lifetime decision (also documented in docs/GITHUB-APP.md):
 *   iat = now - 60s    (tolerate a small clock difference between us and GitHub)
 *   exp = now + 540s   (9 minutes — GitHub's hard maximum is 10 minutes)
 * A JWT is therefore useless within ten minutes of being minted, is never persisted,
 * and is only ever presented to `api.github.com` — never to a browser, never in a URL.
 *
 * The JWT authenticates the App as itself. It is exchanged for a short-lived
 * installation token (see client.mjs) before any repository is touched.
 */
import crypto from 'node:crypto';

export const JWT_BACKDATE_SEC = 60;
export const JWT_LIFETIME_SEC = 540;       // 9 minutes < GitHub's 10-minute ceiling

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/**
 * Create an App JWT.
 * @param {object} o
 * @param {string|number} o.appId
 * @param {string|KeyObject} o.privateKey        PEM string or a crypto KeyObject
 * @param {number} [o.now]                      epoch milliseconds (injectable for tests)
 * @param {number} [o.lifetimeSec]
 */
export function createAppJwt({ appId, privateKey, now = Date.now(), lifetimeSec = JWT_LIFETIME_SEC, backdateSec = JWT_BACKDATE_SEC } = {}) {
  if (!appId) throw Object.assign(new Error('appId is required'), { code: 'EConfig' });
  if (!privateKey) throw Object.assign(new Error('privateKey is required'), { code: 'EConfig' });

  const iat = Math.floor(now / 1000) - backdateSec;
  const payload = { iat, exp: iat + backdateSec + lifetimeSec, iss: String(appId) };
  const header = { alg: 'RS256', typ: 'JWT' };
  const signingInput = b64url(JSON.stringify(header)) + '.' + b64url(JSON.stringify(payload));
  const signature = crypto.sign('RSA-SHA256', Buffer.from(signingInput), privateKey);
  return { token: signingInput + '.' + b64url(signature), payload, header };
}

/** Decode a JWT without verifying — used to assert the claims in tests and in diagnostics. */
export function decodeJwt(token) {
  const [h, p] = String(token).split('.');
  return { header: JSON.parse(Buffer.from(h, 'base64url').toString('utf8')), payload: JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) };
}

/** Verify a JWT's RS256 signature against a public key (tests and diagnostics). */
export function verifyAppJwt(token, publicKey) {
  const [h, p, s] = String(token).split('.');
  if (!h || !p || !s) return false;
  return crypto.verify('RSA-SHA256', Buffer.from(h + '.' + p), publicKey, Buffer.from(s, 'base64url'));
}

/**
 * Mints a fresh JWT per call instead of caching one: the token is cheap to sign,
 * and a cached JWT is a credential sitting in memory for minutes for no benefit.
 */
export class AppAuthenticator {
  constructor({ appId, privateKey, now = () => Date.now(), lifetimeSec = JWT_LIFETIME_SEC } = {}) {
    this.appId = appId;
    this.privateKey = privateKey;
    this.now = now;
    this.lifetimeSec = lifetimeSec;
  }

  /** The Authorization header value for an App-level request. */
  authorization() {
    return 'Bearer ' + createAppJwt({ appId: this.appId, privateKey: this.privateKey, now: this.now(), lifetimeSec: this.lifetimeSec }).token;
  }
}

export default { createAppJwt, decodeJwt, verifyAppJwt, AppAuthenticator, JWT_LIFETIME_SEC, JWT_BACKDATE_SEC };
