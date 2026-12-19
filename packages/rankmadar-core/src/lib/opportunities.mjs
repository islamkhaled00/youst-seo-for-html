/**
 * Opportunity reports — what to fix next, derived only from data that is already stored.
 *
 * Input is a Search Console report (the typed state produced by
 * `packages/rankmadar-integrations/src/gsc.mjs`) plus the stored page records. Nothing here calls a
 * provider, invents a benchmark, or estimates revenue:
 *
 *   • every number in `evidence` is copied from the provider row (nulls stay null)
 *   • a non-ok provider state yields `{ state, opportunities: [] }` — an unconfigured property is
 *     never reported as "no opportunities found"
 *   • each opportunity says whether it is a fact about the data (`confirmed`) or a judgement call
 *     (`heuristic`), and carries the limitation of that judgement
 *
 * Thresholds are explicit parameters with documented defaults, so a report can be recomputed with a
 * different rule set instead of being trusted as magic.
 */

export const OPPORTUNITY_TYPES = Object.freeze({
  LOW_CTR: 'low_ctr_high_impressions',
  STRIKING_DISTANCE: 'striking_distance',
  NO_CLICKS: 'no_clicks_with_impressions',
  MISSING_TITLE: 'missing_title',
  MISSING_DESCRIPTION: 'missing_description',
  NOINDEX_WITH_IMPRESSIONS: 'noindex_with_impressions',
  CANNIBALISATION: 'query_cannibalisation',
});

export const DEFAULT_THRESHOLDS = Object.freeze({
  /** A query needs volume before a CTR problem is worth acting on. */
  minImpressions: 100,
  /** Search Console CTR below this on a page-1 result is a title/description problem, not bad luck. */
  maxCtr: 0.02,
  /** Positions 11–20: page two, one push away from real traffic. */
  strikingFrom: 11,
  strikingTo: 20,
  minImpressionsStriking: 50,
  /** A query served by more than one URL is cannibalised. */
  minUrlsPerQuery: 2,
  limit: 50,
});

export const LIMITATIONS = Object.freeze({
  [OPPORTUNITY_TYPES.LOW_CTR]: 'CTR depends on the query mix, SERP features and seasonality; treat it as a prompt to inspect the title and description, not as a measured loss.',
  [OPPORTUNITY_TYPES.STRIKING_DISTANCE]: 'Position is an average over the range and says nothing about which query variant is closest to ranking.',
  [OPPORTUNITY_TYPES.NO_CLICKS]: 'Zero clicks can be the correct outcome (brand queries answered in the SERP); check intent before rewriting.',
  [OPPORTUNITY_TYPES.MISSING_TITLE]: 'Derived from the stored record and the reported URL; if the live page was edited outside RankMadar, the stored record may be stale.',
  [OPPORTUNITY_TYPES.MISSING_DESCRIPTION]: 'Derived from the stored record; Google rewrites some descriptions regardless.',
  [OPPORTUNITY_TYPES.NOINDEX_WITH_IMPRESSIONS]: 'A noindex page can still accrue impressions from before the directive was applied; confirm the live directive before changing it.',
  [OPPORTUNITY_TYPES.CANNIBALISATION]: 'Shared queries do not by themselves prove cannibalisation; the pages may target different intents.',
});

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const keyOf = (record) => String((record && record.url) || '');

/** Resolve relative stored paths against the selected site's origin before joining provider URLs. */
export function keyForUrl(baseUrl, value) {
  try {
    const base = new URL(String(baseUrl || ''));
    const url = new URL(String(value || ''), base.origin + '/');
    return url.origin.toLowerCase() + url.pathname.replace(/\/+$/, '') + url.search;
  } catch { return String(value || '').toLowerCase().replace(/\/+$/, ''); }
}

/** Compare stored URLs with Search Console URLs without depending on trailing slashes or host case. */
export function sameUrl(a, b) {
  const norm = (u) => String(u || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return !!a && !!b && norm(a) === norm(b);
}

const pct = (v) => (v == null ? 'unknown' : (v * 100).toFixed(1) + '%');

function makeOpportunity({ type, severity, title, url = null, query = null, evidence, recommendation, state = 'heuristic', extra = {} }) {
  return Object.assign({
    id: type + ':' + (query || url || '') + ':' + (query && url ? url : ''),
    type,
    severity,
    title,
    url,
    query,
    evidence,
    recommendation,
    state,
    limitation: LIMITATIONS[type] || 'No limitation was recorded for this rule.',
  }, extra);
}

/**
 * @param {{searchAnalytics:object, dimension:'query'|'page'|string, pages?:object[],
 *          thresholds?:object, limit?:number}} input
 * @returns {{state:string, opportunities:object[], checked:number, skipped:object[], thresholds:object}}
 */
export function buildOpportunities({ searchAnalytics, dimension = 'query', baseUrl = '', pages = [], thresholds = {}, limit = null } = {}) {
  const t = Object.assign({}, DEFAULT_THRESHOLDS, thresholds);
  const max = limit == null ? t.limit : limit;
  const report = searchAnalytics || null;

  if (!report || report.state !== 'ok') {
    return {
      state: (report && report.state) || 'unavailable',
      detail: (report && (report.detail || report.reason)) || 'no Search Console data was supplied',
      opportunities: [],
      checked: 0,
      skipped: [],
      thresholds: t,
    };
  }

  const rows = (report.value && Array.isArray(report.value.rows)) ? report.value.rows : [];
  const excluded = [];
  const opportunities = [];

  const pageByUrl = new Map();
  for (const p of pages || []) if (keyOf(p)) pageByUrl.set(keyForUrl(baseUrl, keyOf(p)), p);
  const findPage = (url) => pageByUrl.get(keyForUrl(baseUrl, url)) || null;

  const byQueryPage = dimension === 'queryPage' || dimension === 'query,page';

  for (const row of rows) {
    // A query+page report is used for cannibalisation only: running the per-row CTR rules on pairs
    // would report the same query twice and double-count its impressions.
    if (byQueryPage) break;
    const key = (row && Array.isArray(row.keys) && row.keys[0]) || null;
    const clicks = num(row && row.clicks);
    const impressions = num(row && row.impressions);
    const ctr = num(row && row.ctr);
    const position = num(row && row.position);
    const evidence = { clicks, impressions, ctr, position };

    if (impressions == null || ctr == null) { excluded.push({ id: key, reason: 'incomplete_row' }); continue; }

    if (impressions >= t.minImpressions && ctr <= t.maxCtr) {
      opportunities.push(makeOpportunity({
        type: OPPORTUNITY_TYPES.LOW_CTR,
        severity: impressions >= t.minImpressions * 10 ? 'high' : 'medium',
        title: 'High impressions, ' + pct(ctr) + ' CTR',
        url: dimension === 'page' ? key : null,
        query: dimension === 'query' ? key : null,
        evidence,
        recommendation: dimension === 'page'
          ? 'Rewrite the title and meta description for this URL so the snippet matches the queries it already ranks for.'
          : 'Rewrite the title and meta description of the page targeting this query; the listing is being seen but not chosen.',
      }));
    }

    if (impressions >= t.minImpressionsStriking && position != null && position >= t.strikingFrom && position <= t.strikingTo) {
      opportunities.push(makeOpportunity({
        type: OPPORTUNITY_TYPES.STRIKING_DISTANCE,
        severity: 'medium',
        title: 'Average position ' + position.toFixed(1) + ' — page two',
        url: dimension === 'page' ? key : null,
        query: dimension === 'query' ? key : null,
        evidence,
        recommendation: 'Add internal links from pages that already rank to this one and refresh the content against the current SERP.',
      }));
    }

    if (clicks === 0 && impressions >= t.minImpressions) {
      opportunities.push(makeOpportunity({
        type: OPPORTUNITY_TYPES.NO_CLICKS,
        severity: 'low',
        title: impressions + ' impressions, no clicks',
        url: dimension === 'page' ? key : null,
        query: dimension === 'query' ? key : null,
        evidence,
        recommendation: 'Check whether the result satisfies the query inside the SERP. If it does not, the snippet promises the wrong thing.',
      }));
    }

    if (dimension === 'page' && key) {
      const page = findPage(key);
      if (!page) { excluded.push({ id: key, reason: 'no_stored_record' }); continue; }
      if (!page.title) {
        opportunities.push(makeOpportunity({
          type: OPPORTUNITY_TYPES.MISSING_TITLE,
          severity: 'high',
          title: 'Stored record has no title but the URL gets impressions',
          url: key,
          evidence,
          recommendation: 'Write a title for this record; Google is currently generating the snippet from the page body.',
          state: 'confirmed',
        }));
      }
      if (!page.description) {
        opportunities.push(makeOpportunity({
          type: OPPORTUNITY_TYPES.MISSING_DESCRIPTION,
          severity: 'medium',
          title: 'Stored record has no meta description but the URL gets impressions',
          url: key,
          evidence,
          recommendation: 'Write a meta description, or accept that the snippet is generated from body text.',
          state: 'confirmed',
        }));
      }
      const robots = String((page && page.robots) || '').toLowerCase();
      if (robots.includes('noindex') && impressions > 0) {
        opportunities.push(makeOpportunity({
          type: OPPORTUNITY_TYPES.NOINDEX_WITH_IMPRESSIONS,
          severity: 'high',
          title: 'Record is noindex, yet Search Console reports impressions',
          url: key,
          evidence,
          recommendation: 'Confirm the live meta robots tag. Either the directive is not deployed, or the record is out of date.',
          state: 'confirmed',
        }));
      }
    }
  }

  /* Cannibalisation needs query+page rows: one query answered by several URLs. */
  if (byQueryPage) {
    const byQuery = new Map();
    for (const row of rows) {
      const keys = (row && row.keys) || [];
      if (keys.length < 2) continue;
      const [query, url] = keys;
      if (!byQuery.has(query)) byQuery.set(query, []);
      byQuery.get(query).push({ url, clicks: num(row.clicks), impressions: num(row.impressions), position: num(row.position) });
    }
    for (const [query, urls] of byQuery) {
      if (urls.length < t.minUrlsPerQuery) continue;
      const impressions = urls.reduce((sum, u) => sum + (u.impressions || 0), 0);
      if (impressions < t.minImpressions) continue;
      opportunities.push(makeOpportunity({
        type: OPPORTUNITY_TYPES.CANNIBALISATION,
        severity: 'medium',
        title: query + ': ' + urls.length + ' URLs share this query',
        query,
        evidence: { clicks: urls.reduce((s, u) => s + (u.clicks || 0), 0), impressions, ctr: null, position: null, urls: urls.map((u) => u.url) },
        recommendation: 'Pick one canonical target for the query, link the others to it, and differentiate their titles.',
      }));
    }
  }

  const ranked = opportunities
    .sort((a, b) => {
      const ia = a.evidence && typeof a.evidence.impressions === 'number' ? a.evidence.impressions : 0;
      const ib = b.evidence && typeof b.evidence.impressions === 'number' ? b.evidence.impressions : 0;
      if (ib !== ia) return ib - ia;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .slice(0, max);

  return {
    state: 'ok',
    opportunities: ranked,
    checked: rows.length,
    skipped: excluded,
    thresholds: t,
    range: (report.value && report.value.startDate) ? { startDate: report.value.startDate, endDate: report.value.endDate } : null,
  };
}

/** Counts by type + severity, for a dashboard header. Never invents rows. */
export function summariseOpportunities(report) {
  const rows = (report && Array.isArray(report.opportunities)) ? report.opportunities : [];
  const byType = {};
  const bySeverity = { high: 0, medium: 0, low: 0 };
  for (const o of rows) {
    byType[o.type] = (byType[o.type] || 0) + 1;
    if (bySeverity[o.severity] != null) bySeverity[o.severity]++;
  }
  return { state: (report && report.state) || 'unavailable', total: rows.length, byType, bySeverity };
}

export default { OPPORTUNITY_TYPES, DEFAULT_THRESHOLDS, LIMITATIONS, buildOpportunities, summariseOpportunities, sameUrl };
