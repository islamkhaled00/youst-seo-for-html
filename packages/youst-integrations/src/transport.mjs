/**
 * The only place in this package that talks to the network.
 *
 * `createTransport({ fetchImpl })` takes a fetch-like function, so every provider test runs against
 * a recorded transcript with no sockets, no DNS and no clock. The real server passes nothing and
 * gets global fetch.
 *
 * Three shared pieces live here:
 *   • request()     — one HTTP call, normalised into { ok, status, headers, text, json }
 *   • createCache() — TTL cache driven by an injected clock (tests move time, not sleep)
 *   • withRetry()   — exponential backoff with an injected sleep (tests assert the exact delays)
 */

export class TransportError extends Error {
  constructor(message, { kind = 'network', status = 0, url = '', body = null, retryAfterMs = null, cause = null } = {}) {
    super(message);
    this.name = 'TransportError';
    this.kind = kind;            // 'network' | 'timeout' | 'http' | 'parse'
    this.status = status;        // 0 when the request never produced a response
    this.url = url;
    this.body = body;
    this.retryAfterMs = retryAfterMs;
    if (cause) this.cause = cause;
  }
}

/** Header bag → lower-cased plain object (fetch's Headers is not JSON-friendly). */
export function headersToObject(headers) {
  const out = {};
  if (!headers) return out;
  if (typeof headers.forEach === 'function') headers.forEach((v, k) => { out[String(k).toLowerCase()] = String(v); });
  else for (const [k, v] of Object.entries(headers)) out[String(k).toLowerCase()] = String(v);
  return out;
}

/**
 * `Retry-After` is either delta-seconds or an HTTP date. Both are honoured; the answer is always
 * milliseconds from `nowMs`, or null when the header is absent/unparseable.
 */
export function parseRetryAfter(value, nowMs = Date.now()) {
  if (value == null || value === '') return null;
  const s = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.max(0, Math.round(Number(s) * 1000));
  const at = Date.parse(s);
  if (Number.isNaN(at)) return null;
  return Math.max(0, at - nowMs);
}

/** Guard against a feed that returns HTML with a 200 status (frequent Google failure mode). */
export function parseJsonBody(text) {
  try { return { json: JSON.parse(text), error: null }; }
  catch (e) { return { json: null, error: e }; }
}

export function createTransport({ fetchImpl = globalThis.fetch, clock = () => Date.now(), defaultTimeoutMs = 20000 } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('createTransport: a fetch-like function is required (pass fetchImpl)');

  /**
   * @returns {Promise<{ok:boolean,status:number,headers:object,text:string,json:any,retryAfterMs:number|null}>}
   * @throws  {TransportError} on network failure/timeout (never on an HTTP error status)
   */
  async function request(url, { method = 'GET', headers = {}, body, timeoutMs = defaultTimeoutMs } = {}) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer = null;
    const startedAt = clock();
    try {
      if (controller && timeoutMs > 0) {
        timer = setTimeout(() => controller.abort(), timeoutMs);
        if (timer.unref) timer.unref();
      }
      const init = { method, headers };
      if (body !== undefined) init.body = body;
      if (controller) init.signal = controller.signal;
      const res = await fetchImpl(url, init);
      const text = await res.text();
      const h = headersToObject(res.headers);
      const parsed = parseJsonBody(text);
      return {
        ok: !!res.ok,
        status: Number(res.status) || 0,
        headers: h,
        text,
        json: parsed.json,
        retryAfterMs: parseRetryAfter(h['retry-after'], startedAt),
        url,
      };
    } catch (e) {
      const aborted = e && (e.name === 'AbortError' || e.code === 'ABORT_ERR');
      throw new TransportError(aborted ? 'request timed out after ' + timeoutMs + 'ms' : 'network error: ' + (e && e.message), {
        kind: aborted ? 'timeout' : 'network', url, cause: e,
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return { request, clock, fetchImpl };
}

/**
 * TTL cache with an injected clock. There is no timer inside: an entry is "fresh" when the clock
 * says so, which is what makes rate-limit behaviour testable without sleeping.
 */
export function createCache({ clock = () => Date.now(), maxEntries = 512 } = {}) {
  const map = new Map();
  const api = {
    /** Fresh entry or null. */
    get(key) {
      const e = map.get(key);
      if (!e) return null;
      if (clock() >= e.expiresAt) return null;
      return { value: e.value, storedAt: e.storedAt, expiresAt: e.expiresAt };
    },
    /** Any entry, expired or not (used to report "last known" after a rate limit). */
    peek(key) {
      const e = map.get(key);
      return e ? { value: e.value, storedAt: e.storedAt, expiresAt: e.expiresAt, stale: clock() >= e.expiresAt } : null;
    },
    set(key, value, ttlMs) {
      if (!(ttlMs > 0)) return null;
      if (map.size >= maxEntries && !map.has(key)) map.delete(map.keys().next().value);
      const entry = { value, storedAt: clock(), expiresAt: clock() + ttlMs };
      map.set(key, entry);
      return entry;
    },
    delete(key) { return map.delete(key); },
    clear() { map.clear(); },
    get size() { return map.size; },
    keys() { return [...map.keys()]; },
  };
  return api;
}

/** Exponential backoff: delay(n) = base * factor^(n-1), capped, never below a provider's Retry-After. */
export function backoffDelay(attempt, { baseMs = 500, factor = 2, maxMs = 8000, retryAfterMs = null } = {}) {
  const delay = Math.min(maxMs, Math.round(baseMs * Math.pow(factor, Math.max(0, attempt - 1))));
  return retryAfterMs != null ? Math.max(delay, retryAfterMs) : delay;
}

/**
 * Retry a function that returns `{ retryable, retryAfterMs }` on failure.
 * `sleep` is injected so the whole retry path is asserted, not waited for.
 */
export async function withRetry(fn, { attempts = 3, baseMs = 500, factor = 2, maxMs = 8000, sleep = defaultSleep } = {}) {
  const delays = [];
  let last;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    last = await fn(attempt);
    if (!last || !last.retryable) return Object.assign({}, last, { attempts: attempt, delaysMs: delays });
    if (attempt === attempts) break;
    const delay = backoffDelay(attempt, { baseMs, factor, maxMs, retryAfterMs: last.retryAfterMs });
    delays.push(delay);
    if (sleep) await sleep(delay);
  }
  return Object.assign({}, last, { attempts, delaysMs: delays, exhausted: true });
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export default { createTransport, createCache, withRetry, backoffDelay, parseRetryAfter, TransportError, headersToObject };
