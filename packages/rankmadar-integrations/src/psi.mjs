/**
 * PageSpeed Insights (lab) and Chrome UX Report (field) — kept apart on purpose.
 *
 * A Lighthouse run in a datacenter and the 75th percentile of real Chrome users answer different
 * questions. Merging them into one "score" is how reports end up claiming a site is fast while its
 * users wait. Here `lab` and `field` are separate objects, and field data that Google does not have
 * is `unavailable('no_field_data')` — not zeros, not a dash in the same field as a real 0.
 *
 * Endpoints (documented in docs/INTEGRATIONS.md):
 *   PSI: GET https://www.googleapis.com/pagespeedonline/v5/runPagespeed
 *   CrUX: POST https://chromeuxreport.googleapis.com/v1/records:queryRecord
 * One free Google Cloud API key covers both: RANKMADAR_PSI_API_KEY (PSI_API_KEY / GOOGLE_API_KEY also accepted).
 *
 * Caching TTLs (see docs/INTEGRATIONS.md):
 *   PSI 12h — a run costs ~10–30s of Google's capacity and the lab result does not move in minutes.
 *   CrUX 6h — the dataset is refreshed daily; 6h bounds staleness without hammering the quota.
 */
import { STATE, okResult, needsCredentials, rateLimited, unavailable } from './states.mjs';
import { TransportError, createCache } from './transport.mjs';
import { SECRET_KINDS } from './vault.mjs';
import { envGet } from '@rankmadar/brand';

export const PSI_ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
export const CRUX_ENDPOINT = 'https://chromeuxreport.googleapis.com/v1/records:queryRecord';

export const PSI_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
export const CRUX_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/** Google's own Core Web Vitals thresholds, per metric, with the boundary Google uses for "poor". */
export const CWV = Object.freeze({
  LCP: { good: 2500, poor: 4000, unit: 'ms', label: 'Largest Contentful Paint' },
  CLS: { good: 0.1, poor: 0.25, unit: 'score', label: 'Cumulative Layout Shift' },
  INP: { good: 200, poor: 500, unit: 'ms', label: 'Interaction to Next Paint' },
  FCP: { good: 1800, poor: 3000, unit: 'ms', label: 'First Contentful Paint' },
  TTFB: { good: 800, poor: 1800, unit: 'ms', label: 'Time to First Byte' },
});

/** CrUX ships long metric names; the thresholds are keyed by the short codes. */
const ALIAS = Object.freeze({
  largest_contentful_paint: 'LCP',
  cumulative_layout_shift: 'CLS',
  interaction_to_next_paint: 'INP',
  first_contentful_paint: 'FCP',
  experimental_time_to_first_byte: 'TTFB',
  time_to_first_byte: 'TTFB',
});

/** PSI audit id → our metric code. */
const AUDIT = Object.freeze({
  'largest-contentful-paint': 'LCP',
  'cumulative-layout-shift': 'CLS',
  'total-blocking-time': 'TBT',
  'first-contentful-paint': 'FCP',
  'server-response-time': 'TTFB',
});

export const STRATEGIES = Object.freeze(['mobile', 'desktop']);
const FORM_FACTOR = Object.freeze({ mobile: 'PHONE', desktop: 'DESKTOP' });

/** 'good' | 'needs-improvement' | 'poor' | 'unknown' — `unknown` when the metric is absent. */
export function gradeMetric(code, p75) {
  if (p75 == null || !Number.isFinite(Number(p75))) return 'unknown';
  const t = CWV[code];
  if (!t) return 'unknown';
  const v = Number(p75);
  if (v <= t.good) return 'good';
  if (v <= t.poor) return 'needs-improvement';
  return 'poor';
}

export const gradeCwv = gradeMetric;      // historical name used by packages/rankmadar-core/src/lib/psi.mjs

/**
 * CrUX record → { metrics: { code: {p75, good, needsWork, poor, rating} } }.
 * Distribution buckets are Google's thirds: good / needs-improvement / poor.
 */
export function parseCrux(json) {
  const record = (json && json.record) || {};
  const metrics = record.metrics || {};
  const out = {};
  const key = record.key || {};
  for (const [name, m] of Object.entries(metrics)) {
    const code = ALIAS[name] || name;
    const p75raw = (m && m.percentiles && m.percentiles.p75 != null) ? m.percentiles.p75
      : (m && m.percentile != null ? m.percentile : null);   // PageSpeed's loadingExperience uses `percentile`
    const p75 = p75raw != null ? Number(p75raw) : null;
    const hist = Array.isArray(m && m.distributions) ? m.distributions.map((d) => (d && typeof d.proportion === 'number' ? d.proportion : null)) : [];
    out[code] = {
      code,
      name,
      p75,
      good: hist[0] == null ? null : +(hist[0] * 100).toFixed(1),
      needsWork: hist[1] == null ? null : +(hist[1] * 100).toFixed(1),
      poor: hist[2] == null ? null : +(hist[2] * 100).toFixed(1),
      rating: gradeMetric(code, p75),
    };
  }
  return {
    scope: key.url ? 'url' : (key.origin ? 'origin' : null),
    formFactor: key.formFactor || null,
    target: key.url || key.origin || null,
    collectionPeriod: record.collectionPeriod || null,
    overall: (json && json.record && json.record.overall_category) || null,
    metrics: out,
  };
}

/** PSI lighthouseResult.audits → lab metrics, with an explicit list of what was missing. */
export function parseLab(lighthouseResult) {
  const audits = (lighthouseResult && lighthouseResult.audits) || {};
  const categories = (lighthouseResult && lighthouseResult.categories) || {};
  const metrics = {};
  const missing = [];
  for (const [auditId, code] of Object.entries(AUDIT)) {
    const a = audits[auditId];
    const v = a && typeof a.numericValue === 'number' && Number.isFinite(a.numericValue) ? a.numericValue : null;
    metrics[code] = v;
    if (v == null) missing.push(code);
  }
  const score = (cat) => (categories[cat] && typeof categories[cat].score === 'number' ? Math.round(categories[cat].score * 100) : null);
  return {
    performance: score('performance'),
    seo: score('seo'),
    accessibility: score('accessibility'),
    bestPractices: score('best-practices'),
    metrics,
    missing,
    lighthouseVersion: (lighthouseResult && lighthouseResult.lighthouseVersion) || null,
  };
}

/** Google API error body → one honest sentence. */
function apiError(json, status) {
  const err = json && json.error;
  if (err) return [err.status, err.message].filter(Boolean).join(': ') || ('HTTP ' + status);
  return 'HTTP ' + status;
}

/**
 * @param {{transport:object, key?:string|null, vault?:object|null, tenantId?:string, websiteId?:string|null,
 *          clock?:()=>number, cache?:object, psiTtlMs?:number, cruxTtlMs?:number}} options
 */
export function createPsi({ transport, key = null, vault = null, tenantId = 'default', websiteId = null, clock = () => Date.now(), cache = null, psiTtlMs = PSI_CACHE_TTL_MS, cruxTtlMs = CRUX_CACHE_TTL_MS } = {}) {
  if (!transport || typeof transport.request !== 'function') throw new Error('createPsi: transport is required');
  const store = cache || createCache({ clock });
  const provider = 'psi';
  let resolvedKey = key;

  /** The key can come from the constructor, the vault (per website) or the env at the server layer. */
  async function _key() {
    if (resolvedKey) return { ok: true, key: resolvedKey };
    if (vault && websiteId) {
      try {
        const found = await vault.get({ tenantId, websiteId, kind: SECRET_KINDS.PSI_API_KEY });
        if (found && found.value) { resolvedKey = found.value; return { ok: true, key: resolvedKey }; }
      } catch { /* reported as missing below */ }
    }
    return {
      ok: false,
      result: needsCredentials(provider, 'no Google API key is configured for this website: a free key with PageSpeed Insights + Chrome UX Report enabled is enough', ['psi_api_key']),
    };
  }

  /**
   * Read-through cache around one request. On 429 the last known answer is returned separately as
   * `lastKnown` (labelled with the time it was fetched) and `value` stays null.
   */
  async function cachedJson({ cacheKey, ttlMs, request, providerName = provider }) {
    const hit = store.get(cacheKey);
    if (hit) return okResult(providerName, hit.value, { cached: true, storedAt: new Date(hit.storedAt).toISOString(), expiresAt: new Date(hit.expiresAt).toISOString() });
    let res;
    try { res = await request(); }
    catch (e) { return unavailable(providerName, e instanceof TransportError ? e.kind : 'network', 'provider unreachable: ' + e.message); }
    if (res.status === 429) {
      const last = store.peek(cacheKey);
      return rateLimited(providerName, {
        detail: 'quota exhausted for this API key',
        retryAfterMs: res.retryAfterMs,
        lastKnown: last ? { value: last.value, storedAt: new Date(last.storedAt).toISOString(), stale: last.stale } : null,
      });
    }
    if (res.status === 404) return unavailable(providerName, 'no_field_data', 'the provider has no data for this URL/origin');
    if (!res.ok) {
      const reason = res.status === 400 ? 'invalid_request' : (res.status >= 500 ? 'provider_error' : 'http_' + res.status);
      return unavailable(providerName, reason, apiError(res.json, res.status));
    }
    if (!res.json) return unavailable(providerName, 'unreadable_response', 'the provider answered with a non-JSON body');
    store.set(cacheKey, res.json, ttlMs);
    return okResult(providerName, res.json, { cached: false, storedAt: new Date(clock()).toISOString(), expiresAt: new Date(clock() + ttlMs).toISOString() });
  }

  const client = {
    provider,
    ttl: { psi: psiTtlMs, crux: cruxTtlMs },
    cache: store,

    /**
     * PageSpeed Insights for one URL.
     * `value.lab` is always present when the state is ok; `value.field` is null with a stated reason
     * when CrUX has no field data for the URL.
     */
    async pageSpeed({ url, strategy = 'mobile' } = {}) {
      if (!url) return unavailable(provider, 'invalid_request', 'url is required');
      let parsedUrl;
      try { parsedUrl = new URL(url); } catch { return unavailable(provider, 'invalid_request', 'url must be absolute'); }
      if (!/^https?:$/.test(parsedUrl.protocol)) return unavailable(provider, 'invalid_request', 'url must be http(s)');
      if (!STRATEGIES.includes(strategy)) return unavailable(provider, 'invalid_request', 'strategy must be mobile or desktop');
      const auth = await _key();
      if (!auth.ok) return auth.result;

      const cacheKey = 'psi:lab:' + strategy + ':' + parsedUrl.toString();
      const q = new URLSearchParams({ url: parsedUrl.toString(), key: auth.key, strategy });
      q.append('category', 'performance');
      q.append('category', 'seo');
      const fetched = await cachedJson({
        cacheKey,
        ttlMs: psiTtlMs,
        request: () => transport.request(PSI_ENDPOINT + '?' + q.toString(), { headers: { accept: 'application/json' } }),
      });
      if (fetched.state !== STATE.OK) return fetched;
      const json = fetched.value;
      const lighthouse = json.lighthouseResult || null;
      if (!lighthouse) {
        // PSI answers 200 with a `lighthouseResult` that only holds an error when the URL cannot be
        // rendered. That is not a measurement, so it is not reported as one.
        const runtime = (json.error && json.error.message) || 'the provider returned no lighthouseResult';
        return unavailable(provider, 'lighthouse_error', runtime);
      }
      const lab = parseLab(lighthouse);
      const fieldRaw = json.loadingExperience && json.loadingExperience.metrics && Object.keys(json.loadingExperience.metrics).length
        ? { record: { key: { url: parsedUrl.toString() }, metrics: json.loadingExperience.metrics, overall_category: json.loadingExperience.overall_category } }
        : null;
      const field = fieldRaw ? parseCrux(fieldRaw) : null;
      return okResult(provider, {
        url: parsedUrl.toString(),
        strategy,
        lab,
        field,
        fieldState: field ? STATE.OK : STATE.UNAVAILABLE,
        fieldReason: field ? null : 'no_field_data',
        fieldSource: field ? 'url' : null,
        labSource: 'pagespeed-insights',
      }, { cached: fetched.cached, storedAt: fetched.storedAt, expiresAt: fetched.expiresAt });
    },

    /** CrUX field data for a URL or an origin. `no_field_data` is a state, not a zero. */
    async crux({ url = null, origin = null, formFactor = null } = {}) {
      const target = url || origin;
      if (!target) return unavailable(provider, 'invalid_request', 'url or origin is required');
      let parsed;
      try { parsed = new URL(target); } catch { return unavailable(provider, 'invalid_request', 'target must be absolute'); }
      if (!/^https?:$/.test(parsed.protocol)) return unavailable(provider, 'invalid_request', 'target must be http(s)');
      if (formFactor && !['PHONE', 'DESKTOP', 'TABLET'].includes(formFactor)) return unavailable(provider, 'invalid_request', 'formFactor must be PHONE, DESKTOP or TABLET');
      const auth = await _key();
      if (!auth.ok) return auth.result;

      const body = url ? { url: parsed.toString() } : { origin: parsed.origin };
      if (formFactor) body.formFactor = formFactor;
      const cacheKey = 'psi:crux:' + (url ? 'url:' + parsed.toString() : 'origin:' + parsed.origin) + (formFactor ? ':' + formFactor : '');
      const fetched = await cachedJson({
        cacheKey,
        ttlMs: cruxTtlMs,
        request: () => transport.request(CRUX_ENDPOINT + '?key=' + encodeURIComponent(auth.key), {
          method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body),
        }),
      });
      if (fetched.state !== STATE.OK) return fetched;
      const parsedRecord = parseCrux(fetched.value);
      if (!parsedRecord.metrics || !Object.keys(parsedRecord.metrics).length) {
        return unavailable(provider, 'no_field_data', 'the CrUX record has no metrics for this target');
      }
      return okResult(provider, parsedRecord, { cached: fetched.cached, storedAt: fetched.storedAt, expiresAt: fetched.expiresAt });
    },

    /** Configuration snapshot — no network. */
    async status() {
      const auth = await _key();
      if (!auth.ok) return auth.result;
      return okResult(provider, { keyConfigured: true, keyFingerprint: fingerprint(auth.key), ttlMs: { psi: psiTtlMs, crux: cruxTtlMs } });
    },
  };

  return client;
}

function fingerprint(value) {
  let h = 0;
  const s = String(value || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return 'k' + h.toString(16).padStart(8, '0');
}

/** `env` → key | null (server layer convenience). */
export function apiKeyFromEnv(env = process.env) {
  return envGet('PSI_API_KEY', env) || env.PSI_API_KEY || env.GOOGLE_API_KEY || null;
}

export default { createPsi, parseCrux, parseLab, gradeMetric, gradeCwv, CWV, PSI_CACHE_TTL_MS, CRUX_CACHE_TTL_MS, apiKeyFromEnv };
