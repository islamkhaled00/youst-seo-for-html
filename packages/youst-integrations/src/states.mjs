/**
 * Typed provider states.
 *
 * Every provider call answers with exactly one of four states. The rule that matters more than any
 * other in this module: a state that is not `ok` carries `value: null` and NO metric fields. A
 * missing credential must never look like a page with zero clicks — the caller can only render
 * "connect Google Search Console", not "0 impressions".
 *
 *   ok                 the provider answered (or a cached answer inside its TTL was served)
 *   needs_credentials  the tenant/website has no usable credential, or the provider rejected it
 *   rate_limited       the provider refused because of quota/429; `retryAfterMs` says when to retry
 *   unavailable        the provider could not answer (5xx, network, no field data, bad request)
 */
export const STATE = Object.freeze({
  OK: 'ok',
  NEEDS_CREDENTIALS: 'needs_credentials',
  RATE_LIMITED: 'rate_limited',
  UNAVAILABLE: 'unavailable',
});

export const STATES = Object.freeze([STATE.OK, STATE.NEEDS_CREDENTIALS, STATE.RATE_LIMITED, STATE.UNAVAILABLE]);

/** True only for a real, provider-sourced value. */
export const isOk = (result) => !!result && result.state === STATE.OK;

export function okResult(provider, value, meta = {}) {
  return Object.assign({ state: STATE.OK, provider, value }, meta);
}

/**
 * No credential, or the provider refused ours.
 * `missing` names what has to be configured; `detail` says why in one sentence.
 */
export function needsCredentials(provider, detail, missing = []) {
  return { state: STATE.NEEDS_CREDENTIALS, provider, value: null, missing, detail };
}

/**
 * Quota exhausted. `lastKnown` (when present) is a previous answer kept only to show "as of <at>";
 * it is never presented as the current value and never mixed into `value`.
 */
export function rateLimited(provider, { detail, retryAfterMs = null, lastKnown = null } = {}) {
  return { state: STATE.RATE_LIMITED, provider, value: null, retryAfterMs, lastKnown, detail: detail || 'provider quota exhausted' };
}

/** The provider could not answer. `reason` is a stable code; `detail` is for humans. */
export function unavailable(provider, reason, detail) {
  return { state: STATE.UNAVAILABLE, provider, value: null, reason, detail: detail || reason };
}

/**
 * Guard used by tests and by the report builders: a non-ok state must not smuggle numbers.
 * Returns the list of offending keys (empty when the result is honest).
 *
 * `retryAfterMs` is metadata about the refusal itself, not a measurement, so it is allowed.
 */
const REFUSAL_METADATA = new Set(['retryAfterMs']);

export function fabricatedNumbers(result) {
  if (!result || result.state === STATE.OK) return [];
  const numeric = [];
  const walk = (obj, path) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj)) {
      const p = path ? path + '.' + k : k;
      if (typeof v === 'number') { if (!REFUSAL_METADATA.has(k)) numeric.push(p); }
      else if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, p);
    }
  };
  walk(result);
  return numeric;
}

/** A one-line, human-readable summary — used by the HTTP layer and the docs. */
export function describe(result) {
  const p = (result && result.provider) || 'provider';
  switch (result && result.state) {
    case STATE.OK: return p + ': ok' + (result.cached ? ' (cache)' : '') + (result.stale ? ' (stale)' : '');
    case STATE.NEEDS_CREDENTIALS: return p + ': needs credentials' + (result.missing && result.missing.length ? ' (' + result.missing.join(', ') + ')' : '') + ' — ' + result.detail;
    case STATE.RATE_LIMITED: return p + ': rate limited' + (result.retryAfterMs != null ? ', retry in ' + Math.round(result.retryAfterMs / 1000) + 's' : '') + ' — ' + result.detail;
    case STATE.UNAVAILABLE: return p + ': unavailable (' + result.reason + ') — ' + result.detail;
    default: return p + ': unknown state';
  }
}

export default { STATE, STATES, isOk, okResult, needsCredentials, rateLimited, unavailable, fabricatedNumbers, describe };
