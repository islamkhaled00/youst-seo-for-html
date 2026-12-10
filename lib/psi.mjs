/**
 * Core Web Vitals — Google's field data, not our guess.
 *
 * Two sources, one key (free, from Google Cloud):
 *   • CrUX API      → real Chrome users' LCP / CLS / INP per origin/URL
 *   • PageSpeed API → Lighthouse lab scores + CrUX for one page
 *
 * Thresholds are Google's own: LCP ≤2.5s, CLS ≤0.1, INP ≤200ms.
 */
const CRUX = 'https://chromeuxreport.googleapis.com/v1/records:queryRecord';
const PSI = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

export const THRESHOLDS = { LCP: 2500, CLS: 0.1, INP: 200, FCP: 1800, TTFB: 800 };

/** CrUX ships long metric names; thresholds are keyed by the short codes Google uses. */
const ALIAS = {
  largest_contentful_paint: 'LCP',
  cumulative_layout_shift: 'CLS',
  interaction_to_next_paint: 'INP',
  first_contentful_paint: 'FCP',
  experimental_time_to_first_byte: 'TTFB',
  time_to_first_byte: 'TTFB',
};

export function apiKey(key) {
  const k = key || process.env.PSI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!k) throw new Error('لا يوجد مفتاح: مرّر --key أو اضبط PSI_API_KEY (مفتاح Google Cloud مجاني)');
  return k;
}

async function getJson(url, init) {
  const r = await fetch(url, init);
  const text = await r.text();
  let j;
  try { j = JSON.parse(text); } catch { j = { raw: text.slice(0, 300) }; }
  if (!r.ok) {
    const msg = (j.error && (j.error.message || j.error.status)) || ('HTTP ' + r.status);
    const e = new Error(msg); e.status = r.status; throw e;
  }
  return j;
}

/** CrUX record → { metric: {p75, good%, needsWork%, poor%, rating} } */
export function parseCrux(json, kind) {
  const rec = json.record || {};
  const metrics = rec.metrics || {};
  const scope = kind || (rec.key && rec.key.origin ? 'origin' : 'url');
  const out = {};
  for (const [name, m] of Object.entries(metrics)) {
    const p75 = m.percentiles && m.percentiles.p75 != null ? Number(m.percentiles.p75) : null;
    const hist = m.distribution || [];
    const code = ALIAS[name] || name;
    out[name] = {
      code,
      p75,
      good: hist[0] ? +(hist[0] * 100).toFixed(1) : null,
      needsWork: hist[1] ? +(hist[1] * 100).toFixed(1) : null,
      poor: hist[2] ? +(hist[2] * 100).toFixed(1) : null,
      rating: gradeCwv(code, p75),
    };
  }
  return { kind: scope, key: rec.key || null, collectionPeriod: rec.collectionPeriod || null, metrics: out };
}

/** Google's rating for one metric at its 75th percentile. */
export function gradeCwv(name, p75) {
  const limit = THRESHOLDS[name];
  if (p75 == null || !limit) return 'unknown';
  if (p75 <= limit) return 'good';
  if (p75 <= limit * 1.5) return 'needs-improvement';
  return 'poor';
}

export async function crux({ origin, url, key, formFactor }) {
  const k = apiKey(key);
  const body = url ? { url } : { origin };
  if (formFactor) body.formFactor = formFactor;
  const j = await getJson(CRUX + '?key=' + encodeURIComponent(k), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return parseCrux(j, url ? 'url' : 'origin');
}

export async function pageSpeed({ url, key, strategy = 'mobile' }) {
  const k = apiKey(key);
  const q = new URLSearchParams({ url, key: k, strategy });
  q.append('category', 'performance');
  q.append('category', 'seo');
  const j = await getJson(PSI + '?' + q.toString());
  const lh = (j.lighthouseResult && j.lighthouseResult.categories) || {};
  const audits = (j.lighthouseResult && j.lighthouseResult.audits) || {};
  const field = j.loadingExperience && j.loadingExperience.metrics ? parseCrux({ record: { metrics: j.loadingExperience.metrics, key: { url } } }) : null;
  return {
    url,
    strategy,
    scores: {
      performance: lh.performance ? Math.round(lh.performance.score * 100) : null,
      seo: lh.seo ? Math.round(lh.seo.score * 100) : null,
    },
    lab: {
      LCP: audits['largest-contentful-paint'] ? audits['largest-contentful-paint'].numericValue : null,
      CLS: audits['cumulative-layout-shift'] ? audits['cumulative-layout-shift'].numericValue : null,
      TBT: audits['total-blocking-time'] ? audits['total-blocking-time'].numericValue : null,
    },
    field,
  };
}

export default { crux, pageSpeed, parseCrux, gradeCwv, THRESHOLDS };
