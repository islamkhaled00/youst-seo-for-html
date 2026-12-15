/**
 * IndexNow — push changed URLs to the shared endpoint (Bing, Yandex, Seznam, Naver; Google does not
 * participate). Contract: https://www.indexnow.org/documentation
 *
 *   POST https://api.indexnow.org/indexnow
 *   { "host": "example.com", "key": "<key>", "keyLocation": "https://example.com/<key>.txt",
 *     "urlList": ["https://example.com/a", …] }              (≤ 10 000 URLs per request)
 *
 * Answers: 200 accepted · 202 accepted, key validation pending · 400 bad request ·
 *          403 key not valid · 422 URL does not belong to host / key mismatch · 429 too many requests.
 *
 * IMPORTANT, and repeated in docs/INTEGRATIONS.md: a 200 from IndexNow means the URLs were
 * *accepted*, not indexed. IndexNow is a notification channel — the search engine still crawls,
 * evaluates and decides. Nothing in this module may be read as "this page is now indexed".
 *
 * The key file must be publicly served at /<key>.txt with the key as its only content. Generating it
 * here does not publish it: the site owner (or the sitemap route) has to serve it.
 */
import crypto from 'node:crypto';
import { okResult, needsCredentials, rateLimited, unavailable } from './states.mjs';
import { withRetry, TransportError } from './transport.mjs';
import { SECRET_KINDS } from './vault.mjs';

export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
export const INDEXNOW_MAX_URLS = 10000;
export const INDEXNOW_KEY_RE = /^[A-Za-z0-9-]{8,128}$/;

/** 32 hex characters — inside the 8..128 alphanumeric range the protocol requires. */
export function generateKey({ bytes = 16 } = {}) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function validateKey(key) {
  if (!key) return { valid: false, reason: 'empty' };
  if (!INDEXNOW_KEY_RE.test(String(key))) return { valid: false, reason: 'key must be 8–128 characters of A–Z, a–z, 0–9 or "-"' };
  return { valid: true, reason: null };
}

/** Does a served key file contain exactly our key? Trailing/leading whitespace is tolerated. */
export function verifyKeyText(text, key) {
  const got = String(text == null ? '' : text).trim();
  const want = String(key == null ? '' : key).trim();
  if (!want) return { valid: false, reason: 'no key to verify' };
  if (!got) return { valid: false, reason: 'key file is empty' };
  if (got !== want) return { valid: false, reason: 'key file does not contain this key' };
  return { valid: true, reason: null };
}

/** `https://example.com/abc.txt` for host example.com and key abc. */
export function defaultKeyLocation(host, key) {
  return 'https://' + String(host || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '') + '/' + key + '.txt';
}

/**
 * @param {{transport:object, key?:string|null, host?:string|null, keyLocation?:string|null,
 *          vault?:object|null, tenantId?:string, websiteId?:string|null, clock?:()=>number,
 *          sleep?:(ms:number)=>Promise<void>, attempts?:number, baseDelayMs?:number,
 *          onAudit?:(entry:object)=>void|Promise<void>}} options
 */
export function createIndexNow({ transport, key = null, host = null, keyLocation = null, vault = null, tenantId = 'default', websiteId = null, clock = () => Date.now(), sleep = null, attempts = 3, baseDelayMs = 500, onAudit = null } = {}) {
  if (!transport || typeof transport.request !== 'function') throw new Error('createIndexNow: transport is required');
  const provider = 'indexnow';
  let resolvedKey = key;
  let resolvedHost = host;
  const audit = [];

  async function _config() {
    if (!resolvedKey && vault && websiteId) {
      try {
        const found = await vault.get({ tenantId, websiteId, kind: SECRET_KINDS.INDEXNOW_KEY });
        if (found && found.value) resolvedKey = found.value;
      } catch { /* missing below */ }
    }
    if (!resolvedKey) {
      return { ok: false, result: needsCredentials(provider, 'no IndexNow key is configured for this website; generate one and serve it at /<key>.txt', ['indexnow_key']) };
    }
    const v = validateKey(resolvedKey);
    if (!v.valid) return { ok: false, result: needsCredentials(provider, 'configured IndexNow key is invalid: ' + v.reason, ['indexnow_key']) };
    if (!resolvedHost) return { ok: false, result: needsCredentials(provider, 'the website host is unknown; IndexNow needs the exact host the URLs belong to', ['host']) };
    const location = keyLocation || defaultKeyLocation(resolvedHost, resolvedKey);
    let parsed;
    try { parsed = new URL(location); } catch { return { ok: false, result: unavailable(provider, 'invalid_config', 'keyLocation is not an absolute URL') }; }
    if (!/^https?:$/.test(parsed.protocol)) return { ok: false, result: unavailable(provider, 'invalid_config', 'keyLocation must be http(s)') };
    return { ok: true, key: resolvedKey, host: String(resolvedHost).replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase(), keyLocation: parsed.toString() };
  }

  const hostOf = (u) => String(u || '').toLowerCase().replace(/^https?:\/\//i, '').split('/')[0];

  const client = {
    provider,
    /** Every submission this client performed — the audit trail the brief asks for. */
    get audit() { return audit.slice(); },
    endpoint: INDEXNOW_ENDPOINT,

    /** Generate a key without storing it (the caller decides where it goes). */
    generateKey,

    /** Check that the key file is actually served, and that it contains our key. */
    async verify({ fetchKeyFile = true } = {}) {
      const cfg = await _config();
      if (!cfg.ok) return cfg.result;
      if (!fetchKeyFile) {
        const entry = auditRecord({ state: 'not_checked', cfg, clock, urls: [], attempts: 0, delaysMs: [], httpStatus: null });
        await record(entry);
        return okResult(provider, { keyLocation: cfg.keyLocation, checked: false, note: 'key file was not fetched' });
      }
      let res;
      try { res = await transport.request(cfg.keyLocation, { headers: { accept: 'text/plain' } }); }
      catch (e) {
        const entry = auditRecord({ state: 'unavailable', cfg, clock, urls: [], attempts: 1, delaysMs: [], httpStatus: null, detail: e.message });
        await record(entry);
        return unavailable(provider, e instanceof TransportError ? e.kind : 'network', 'key file unreachable: ' + e.message);
      }
      if (res.status === 404) {
        await record(auditRecord({ state: 'unavailable', cfg, clock, urls: [], attempts: 1, delaysMs: [], httpStatus: 404, detail: 'key file not found' }));
        return unavailable(provider, 'key_file_missing', 'no file at ' + cfg.keyLocation + ' — IndexNow cannot validate the key');
      }
      if (!res.ok) {
        await record(auditRecord({ state: 'unavailable', cfg, clock, urls: [], attempts: 1, delaysMs: [], httpStatus: res.status, detail: 'HTTP ' + res.status }));
        return unavailable(provider, 'http_' + res.status, 'key file answered ' + res.status);
      }
      const check = verifyKeyText(res.text, cfg.key);
      if (!check.valid) {
        await record(auditRecord({ state: 'needs_credentials', cfg, clock, urls: [], attempts: 1, delaysMs: [], httpStatus: res.status, detail: check.reason }));
        return needsCredentials(provider, 'key file at ' + cfg.keyLocation + ' is not serving this key: ' + check.reason, ['indexnow_key file content']);
      }
      await record(auditRecord({ state: 'ok', cfg, clock, urls: [], attempts: 1, delaysMs: [], httpStatus: res.status, detail: 'key verified' }));
      return okResult(provider, { keyLocation: cfg.keyLocation, checked: true, keyLength: cfg.key.length });
    },

    /**
     * Submit URLs. Returns a typed state; a successful state means "accepted", never "indexed".
     * Retries 429/5xx/network with exponential backoff (delays are returned in `attemptsMs`).
     */
    async submit({ urls } = {}) {
      const cfg = await _config();
      if (!cfg.ok) return cfg.result;
      if (!Array.isArray(urls) || !urls.length) return unavailable(provider, 'invalid_request', 'urls must be a non-empty array');
      if (urls.length > INDEXNOW_MAX_URLS) return unavailable(provider, 'invalid_request', 'at most ' + INDEXNOW_MAX_URLS + ' URLs per request (got ' + urls.length + ')');

      const normalised = [];
      for (const raw of urls) {
        let u;
        try { u = new URL(String(raw)); } catch { return unavailable(provider, 'invalid_request', 'not an absolute URL: ' + raw); }
        if (!/^https?:$/.test(u.protocol)) return unavailable(provider, 'invalid_request', 'URL must be http(s): ' + raw);
        if (hostOf(u.toString()) !== cfg.host) return unavailable(provider, 'invalid_request', 'URL belongs to ' + hostOf(u.toString()) + ', configured host is ' + cfg.host + ': ' + raw);
        normalised.push(u.toString());
      }
      const unique = [...new Set(normalised)];
      if (!unique.length) return unavailable(provider, 'invalid_request', 'no usable URLs');

      const body = JSON.stringify({ host: cfg.host, key: cfg.key, keyLocation: cfg.keyLocation, urlList: unique });
      const send = () => transport.request(INDEXNOW_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8', accept: 'application/json' },
        body,
      });

      const outcome = await withRetry(async () => {
        let res;
        try { res = await send(); }
        catch (e) { return { retryable: true, kind: 'network', status: 0, detail: e.message, retryAfterMs: null }; }
        if (res.status === 429) return { retryable: true, kind: 'rate_limited', status: 429, detail: 'quota exhausted', retryAfterMs: res.retryAfterMs };
        if (res.status >= 500) return { retryable: true, kind: 'upstream', status: res.status, detail: 'HTTP ' + res.status, retryAfterMs: res.retryAfterMs };
        return { retryable: false, kind: 'final', status: res.status, detail: res.text ? res.text.slice(0, 200) : '' };
      }, { attempts, baseMs: baseDelayMs, sleep });

      const entry = auditRecord({
        state: null, cfg, clock, urls: unique, attempts: outcome.attempts, delaysMs: outcome.delaysMs,
        httpStatus: outcome.status, detail: outcome.detail || null,
      });

      if (outcome.status === 200 || outcome.status === 202) {
        const accepted = { accepted: true, httpStatus: outcome.status, keyValidationPending: outcome.status === 202, urlCount: unique.length };
        entry.state = 'accepted';
        await record(entry);
        return okResult(provider, Object.assign(accepted, { host: cfg.host, keyLocation: cfg.keyLocation }), {
          attempts: outcome.attempts, delaysMs: outcome.delaysMs, audit: entry,
          note: 'accepted by IndexNow — this does not mean the URLs are indexed',
        });
      }
      if (outcome.status === 403) {
        entry.state = 'needs_credentials';
        await record(entry);
        return needsCredentials(provider, 'IndexNow refused the key (403): the key file does not serve this key for this host', ['indexnow_key']);
      }
      if (outcome.status === 422) {
        entry.state = 'unavailable';
        await record(entry);
        return unavailable(provider, 'host_or_key_mismatch', 'IndexNow rejected the URL list (422): URLs or key do not match the host');
      }
      if (outcome.status === 400) {
        entry.state = 'unavailable';
        await record(entry);
        return unavailable(provider, 'bad_request', 'IndexNow rejected the request (400): ' + (outcome.detail || 'malformed body'));
      }
      if (outcome.status === 429 || outcome.kind === 'rate_limited') {
        entry.state = 'rate_limited';
        await record(entry);
        return rateLimited(provider, { detail: 'IndexNow quota exhausted after ' + outcome.attempts + ' attempts', retryAfterMs: outcome.retryAfterMs || null });
      }
      entry.state = 'unavailable';
      await record(entry);
      return unavailable(provider, outcome.kind === 'upstream' ? 'upstream_error' : 'request_failed',
        'IndexNow did not accept the submission' + (outcome.status ? ' (HTTP ' + outcome.status + ')' : '') + (outcome.detail ? ': ' + outcome.detail : ''));
    },

    /** Configuration snapshot — no network, no submission. */
    async status() {
      const cfg = await _config();
      if (!cfg.ok) return cfg.result;
      return okResult(provider, { host: cfg.host, keyLocation: cfg.keyLocation, keyLength: cfg.key.length, endpoint: INDEXNOW_ENDPOINT, indexGuaranteed: false });
    },
  };

  async function record(entry) {
    audit.push(entry);
    if (onAudit) { try { await onAudit(entry); } catch { /* an audit sink failure must not rewrite the provider result */ } }
  }

  return client;
}

/** One audit entry per attempt-series. Contains no key material — only its location and length. */
export function auditRecord({ state, cfg, clock = () => Date.now(), urls = [], attempts = 0, delaysMs = [], httpStatus = null, detail = null }) {
  return {
    at: new Date(clock()).toISOString(),
    provider: 'indexnow',
    state,
    host: cfg.host || null,
    keyLocation: cfg.keyLocation || null,
    urlCount: urls.length,
    urls: urls.slice(0, 50),          // cap: an audit row must stay small
    truncatedUrls: urls.length > 50,
    attempts,
    delaysMs: delaysMs.slice(),
    httpStatus,
    detail,
  };
}

export default { createIndexNow, generateKey, validateKey, verifyKeyText, defaultKeyLocation, auditRecord, INDEXNOW_ENDPOINT, INDEXNOW_MAX_URLS };
