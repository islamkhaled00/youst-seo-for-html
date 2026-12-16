/**
 * M9 — the multi-site query and aggregation layer.
 *
 * Everything the central dashboard needs to answer "how are my sites doing?" is computed here from
 * what is already stored: page records and their stored independent analysis (`analyzeIndependent`,
 * the Rust/WASM component). This module adds no analyser of its own — it reads stored results, and
 * its one write path (`runBulkAnalysis`) calls the same `analyzeIndependent` the editor and the CLI
 * call.
 *
 * Rules enforced here, not in the HTTP layer:
 *   • a site's pages are read through the caller's org scope and then filtered by website id, so a
 *     cross-tenant read cannot be assembled from a broad list;
 *   • a record whose `websiteId` is not the requested site is never analysed and never aggregated —
 *     it is reported as a foreign row instead of being silently included;
 *   • only the stored *independent* analysis counts towards health. A record analysed by some other
 *     engine is reported as unanalysed rather than averaged in with a score the product cannot vouch
 *     for;
 *   • nothing is invented: a page with no stored content is skipped with a reason, not scored from
 *     its title alone.
 *
 * All list limits are explicit constants so the docs and the API agree.
 */

import { analyzeIndependent } from './independent-analysis.mjs';
import { headingLines, headingText } from './headings.mjs';

export const MULTISITE_VERSION = '1.0.0';

/** Inventory pagination: documented defaults and hard ceilings. */
export const DEFAULT_INVENTORY_LIMIT = 20;
export const MAX_INVENTORY_LIMIT = 100;

/** Bulk analysis bounds: pages per request, and how many pages may be in flight at once. */
export const DEFAULT_BULK_PAGES = 5;
export const MAX_BULK_PAGES = 25;
export const DEFAULT_BULK_CONCURRENCY = 2;
export const MAX_BULK_CONCURRENCY = 4;

/** Aggregate ceilings: a site (and one inventory page) never loads more than this. */
export const MAX_SITE_PAGES = 2000;
export const MAX_INVENTORY_PAGES = 20000;

/** "Recent revisions" window for the per-site detail view. */
export const REVISION_WINDOW_DAYS = 7;
export const MAX_REVISION_SCAN_PAGES = 200;

/** Derived site status. Priority matters: an empty site is not "stale". */
export const SITE_STATUS = Object.freeze({ OK: 'ok', PARTIAL: 'partial', STALE: 'stale', EMPTY: 'empty' });
export const SITE_STATUSES = Object.freeze([SITE_STATUS.OK, SITE_STATUS.PARTIAL, SITE_STATUS.STALE, SITE_STATUS.EMPTY]);

/* ============================================================ reading stored analysis */

/**
 * True when a record carries an analysis this build actually produced.
 * The CLI stores `engine: 'rust-wasm'` and `scoring.source: 'rust-score'`; either marker is enough,
 * but an analysis with neither is a legacy blob and must not feed the health numbers.
 */
export function isIndependentAnalysis(analysis) {
  if (!analysis || typeof analysis !== 'object') return false;
  if (analysis.engine === 'rust-wasm') return true;
  return !!(analysis.scoring && analysis.scoring.source === 'rust-score');
}

/** Findings of a stored independent analysis, in one list. */
export function findingsOf(analysis) {
  const seo = Array.isArray(analysis && analysis.seo) ? analysis.seo : [];
  const readability = Array.isArray(analysis && analysis.readability) ? analysis.readability : [];
  return seo.concat(readability).filter((r) => r && typeof r.id === 'string' && r.id);
}

/** `true` when the stored analysis no longer matches the record it describes. */
export function analysisIsStale(record) {
  const a = record && record.analysis;
  if (!isIndependentAnalysis(a)) return false;
  if (record.analysisStale === true) return true;
  if (a.contentHash && record.contentHash && a.contentHash !== record.contentHash) return true;
  return false;
}

/** One decimal place, so the API value and a caller's own arithmetic agree exactly. */
export const round1 = (n) => Math.round(n * 10) / 10;

/* ============================================================ aggregates */

/**
 * Per-site aggregates computed from stored page records.
 *
 * @param {object[]} records pages belonging to ONE website (already tenant-filtered)
 * @returns {{
 *   pages: {total:number, analysed:number, unanalysed:number, stale:number, truncated:boolean},
 *   scores: {seo:number|null, readability:number|null, seoPages:number, readabilityPages:number},
 *   issues: {bad:number, ok:number, good:number, total:number},
 *   states: Record<string, number>,
 *   assessments: Record<string, number>,
 *   lastAnalysedAt: string|null,
 *   lastModifiedAt: string|null
 * }}
 */
export function aggregateSite(records = []) {
  const list = Array.isArray(records) ? records : [];
  let analysed = 0;
  let stale = 0;
  let seoSum = 0;
  let seoN = 0;
  let readabilitySum = 0;
  let readabilityN = 0;
  let lastAnalysedAt = null;
  let lastModifiedAt = null;
  const issues = { bad: 0, ok: 0, good: 0, total: 0 };
  const states = {};
  const assessments = {};

  for (const rec of list) {
    if (!rec || typeof rec !== 'object') continue;
    if (rec.modifiedAt && (!lastModifiedAt || rec.modifiedAt > lastModifiedAt)) lastModifiedAt = rec.modifiedAt;
    const a = rec.analysis;
    if (!isIndependentAnalysis(a)) continue;

    analysed++;
    if (analysisIsStale(rec)) stale++;
    if (a.at && (!lastAnalysedAt || a.at > lastAnalysedAt)) lastAnalysedAt = a.at;

    const seo = a.scores && typeof a.scores.seo === 'number' && Number.isFinite(a.scores.seo) ? a.scores.seo : null;
    const readability = a.scores && typeof a.scores.readability === 'number' && Number.isFinite(a.scores.readability) ? a.scores.readability : null;
    if (seo !== null) { seoSum += seo; seoN++; }
    if (readability !== null) { readabilitySum += readability; readabilityN++; }

    for (const f of findingsOf(a)) {
      const rating = f.rating === 'bad' || f.rating === 'ok' || f.rating === 'good' ? f.rating : 'ok';
      issues[rating]++;
      issues.total++;
      const state = typeof f.state === 'string' && f.state ? f.state : rating;
      states[state] = (states[state] || 0) + 1;
      assessments[f.id] = (assessments[f.id] || 0) + 1;
    }
  }

  return {
    pages: {
      total: list.length,
      analysed,
      unanalysed: list.length - analysed,
      stale,
      truncated: false,
    },
    scores: {
      seo: seoN ? round1(seoSum / seoN) : null,
      readability: readabilityN ? round1(readabilitySum / readabilityN) : null,
      seoPages: seoN,
      readabilityPages: readabilityN,
    },
    issues,
    states,
    assessments,
    lastAnalysedAt,
    lastModifiedAt,
  };
}

/** The same independent-analysis health numbers, broken down by assessment id. */
export function assessmentHealth(records = []) {
  const byId = new Map();
  for (const rec of records) {
    const a = rec && rec.analysis;
    if (!isIndependentAnalysis(a)) continue;
    const seen = new Set();
    for (const f of findingsOf(a)) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      let row = byId.get(f.id);
      if (!row) {
        row = { id: f.id, category: f.id === 'readability' || /^read/.test(f.id) ? 'readability' : 'seo', pages: 0, bad: 0, ok: 0, good: 0, total: 0 };
        byId.set(f.id, row);
      }
      const rating = f.rating === 'bad' || f.rating === 'ok' || f.rating === 'good' ? f.rating : 'ok';
      row.pages++;
      row[rating]++;
      row.total++;
    }
  }
  const rows = [...byId.values()].sort((a, b) => (b.bad - a.bad) || (b.total - a.total) || (a.id < b.id ? -1 : 1));
  const totals = rows.reduce((acc, r) => ({ bad: acc.bad + r.bad, ok: acc.ok + r.ok, good: acc.good + r.good, total: acc.total + r.total }), { bad: 0, ok: 0, good: 0, total: 0 });
  return { assessments: rows, totals };
}

/** Derived status, with the documented priority: empty → stale → partial → ok. */
export function siteStatus(aggregates) {
  const p = (aggregates && aggregates.pages) || { total: 0, analysed: 0, stale: 0 };
  if (!p.total) return SITE_STATUS.EMPTY;
  if (p.stale > 0) return SITE_STATUS.STALE;
  if (p.analysed < p.total) return SITE_STATUS.PARTIAL;
  return SITE_STATUS.OK;
}

/* ============================================================ inventory rows */

/** One inventory row: the site's identity, its aggregates, and what the caller may do with it. */
export function summariseSite({ website, settings = {}, records = [], capabilities = {} } = {}) {
  const agg = aggregateSite(records);
  const name = (settings && settings.name) || (website && website.name) || '';
  const baseUrl = (settings && settings.baseUrl) || (website && website.baseUrl) || '';
  return {
    id: website && website.id,
    orgId: website && website.orgId,
    name,
    baseUrl,
    root: (website && website.root) || '',
    createdAt: (website && website.createdAt) || null,
    status: siteStatus(agg),
    pages: agg.pages,
    scores: agg.scores,
    issues: agg.issues,
    states: agg.states,
    lastAnalysedAt: agg.lastAnalysedAt,
    modifiedAt: agg.lastModifiedAt,
    capabilities: {
      read: capabilities.read !== false,
      analyse: capabilities.analyse === true,
      // The bulk checkbox: a site the caller cannot analyse cannot be selected for a bulk run.
      selectable: capabilities.analyse === true,
    },
  };
}

/** Case-insensitive substring search over the name and the base URL. */
export function matchesSearch(row, search) {
  const q = String(search == null ? '' : search).trim().toLowerCase();
  if (!q) return true;
  return String(row && row.name || '').toLowerCase().includes(q)
    || String(row && row.baseUrl || '').toLowerCase().includes(q)
    || String(row && row.id || '').toLowerCase().includes(q);
}

/** Filter by free-text search and by derived status. Unknown statuses match nothing, never everything. */
export function filterSites(rows = [], { search = '', status = '' } = {}) {
  const want = String(status == null ? '' : status).trim().toLowerCase();
  return rows.filter((r) => matchesSearch(r, search)).filter((r) => !want || want === 'all' || r.status === want);
}

/** Clamp a caller's limit into the documented window. `Number(null) === 0` must never mean "zero rows". */
export function clampLimit(value, fallback = DEFAULT_INVENTORY_LIMIT, max = MAX_INVENTORY_LIMIT) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

/** Offset pagination with the total and whether another page exists. */
export function paginate(rows = [], { limit = DEFAULT_INVENTORY_LIMIT, offset = 0 } = {}) {
  const total = rows.length;
  const off = Number.isFinite(Number(offset)) && Number(offset) > 0 ? Math.floor(Number(offset)) : 0;
  const lim = clampLimit(limit);
  const page = rows.slice(off, off + lim);
  return { rows: page, total, limit: lim, offset: off, hasMore: off + page.length < total };
}

/** Deterministic ordering: lowest id first, so a cursor is stable across requests. */
export const byId = (a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);

/* ============================================================ page loading (tenant-scoped) */

/**
 * Every page of one website, read through the caller's org scope.
 *
 * PostgreSQL reads through `listTenant(orgIds, { websiteId })`; the single-file adapters expose
 * `list()` and are filtered by website id afterwards. Both paths end with the same explicit
 * `websiteId` check, so a buggy adapter cannot hand this layer another tenant's row.
 */
export async function loadSitePages(store, orgIds, websiteId, { max = MAX_SITE_PAGES } = {}) {
  const out = [];
  if (!store || !websiteId) return out;
  const ids = Array.isArray(orgIds) ? orgIds.filter(Boolean) : [];

  if (typeof store.listTenant === 'function') {
    if (!ids.length) return out;                       // no tenant context → no data, not "all data"
    const pageSize = 200;
    let offset = 0;
    while (out.length < max) {
      const res = await store.listTenant(ids, { limit: pageSize, offset, websiteId });
      const rows = (res && res.rows) || [];
      if (!rows.length) break;
      out.push(...rows);
      if (rows.length < pageSize) break;
      offset += pageSize;
    }
  } else {
    const res = store.list({ limit: max + 1 });
    const rows = (res && res.rows) || [];
    for (const r of rows) if ((r.websiteId || 'site') === websiteId) out.push(r);
  }

  return out.filter((r) => r && (r.websiteId || 'site') === websiteId).slice(0, max);
}

/**
 * Pages grouped by website id for a whole inventory page — one read for the single-file adapters,
 * one scoped read per site for PostgreSQL.
 */
export async function loadPagesBySite(store, orgIds, siteIds = [], { maxPerSite = MAX_SITE_PAGES, maxTotal = MAX_INVENTORY_PAGES } = {}) {
  const wanted = new Set((siteIds || []).filter(Boolean));
  const map = new Map();
  for (const id of wanted) map.set(id, []);
  if (!store || !wanted.size) return map;

  const push = (rec) => {
    const wid = rec && (rec.websiteId || 'site');
    if (!wid || !wanted.has(wid)) return false;
    const bucket = map.get(wid);
    if (bucket.length >= maxPerSite) return false;
    bucket.push(rec);
    return true;
  };

  if (typeof store.listTenant === 'function') {
    const ids = Array.isArray(orgIds) ? orgIds.filter(Boolean) : [];
    if (!ids.length) return map;
    for (const wid of wanted) {
      const pageSize = 200;
      let offset = 0;
      while (map.get(wid).length < maxPerSite) {
        const res = await store.listTenant(ids, { limit: pageSize, offset, websiteId: wid });
        const rows = (res && res.rows) || [];
        if (!rows.length) break;
        for (const r of rows) push(Object.assign({}, r, { websiteId: r.websiteId || wid }));
        if (rows.length < pageSize) break;
        offset += pageSize;
      }
    }
    return map;
  }

  const res = store.list({ limit: maxTotal });
  for (const r of (res && res.rows) || []) push(r);
  return map;
}

/* ============================================================ revisions */

/**
 * Revisions created recently, across the pages of one site.
 *
 * Per-page history is the only portable read (JSON, SQLite and PostgreSQL all expose it), so the
 * scan is bounded and the response says how much of the site was covered. When the adapter's rows
 * carry no timestamp, every revision is counted and `windowApplied` is false — an unanswered
 * "recent" question must not look like an answer.
 */
export async function recentRevisions(store, orgIds, records = [], {
  days = REVISION_WINDOW_DAYS, maxPages = MAX_REVISION_SCAN_PAGES, now = Date.now(),
} = {}) {
  const since = new Date(now - days * 24 * 3600 * 1000).toISOString();
  const ids = Array.isArray(orgIds) ? orgIds.filter(Boolean) : [];
  const scanned = records.slice(0, maxPages);
  let total = 0;
  let recent = 0;
  let undated = 0;
  const perPage = {};

  for (const rec of scanned) {
    let rows = [];
    try {
      rows = typeof store.historyTenant === 'function' && ids.length
        ? await store.historyTenant(ids, rec.id)
        : (store.history(rec.id) || []);
    } catch {
      windowApplied = false;
      continue;
    }
    const list = Array.isArray(rows) ? rows : [];
    total += list.length;
    perPage[rec.id] = list.length;
    if (!list.length) continue;
    const dated = list.filter((r) => r && typeof r.at === 'string');
    undated += list.length - dated.length;
    recent += dated.filter((r) => r.at >= since).length;
  }

  const windowApplied = undated === 0;
  return {
    recent: windowApplied ? recent : total,
    total,
    windowDays: days,
    windowApplied,
    scannedPages: scanned.length,
    truncated: records.length > scanned.length,
    perPage,
  };
}

/* ============================================================ bulk analysis */

/** `{v, w, a}` — version, website id, last page id. Opaque to the client, bound to one site. */
export function encodeCursor({ websiteId, after }) {
  return Buffer.from(JSON.stringify({ v: 1, w: String(websiteId), a: String(after) }), 'utf8').toString('base64url');
}

/** Decode a cursor. Anything malformed, or issued for another website, is a client error. */
export function decodeCursor(cursor, websiteId) {
  if (cursor == null || cursor === '') return null;
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
  } catch {
    throw Object.assign(new Error('invalid cursor'), { code: 'EVALID' });
  }
  if (!parsed || parsed.v !== 1 || typeof parsed.a !== 'string' || !parsed.a) {
    throw Object.assign(new Error('invalid cursor'), { code: 'EVALID' });
  }
  // A cursor minted for site A must never address site B's pages.
  if (websiteId && String(parsed.w) !== String(websiteId)) {
    throw Object.assign(new Error('cursor belongs to another website'), { code: 'EVALID' });
  }
  return parsed;
}

/**
 * Which pages the next bulk request should analyse: the ones with no stored independent analysis
 * (or a stale one, or all of them when `includeAnalysed`), in stable id order, after the cursor.
 */
export function planBulk(records = [], { websiteId, cursor = null, maxPages = DEFAULT_BULK_PAGES, includeAnalysed = false } = {}) {
  const after = cursor ? decodeCursor(cursor, websiteId) : null;
  const sorted = records.filter((r) => r && r.id).slice().sort(byId);
  const eligible = sorted.filter((r) => {
    if (!includeAnalysed) {
      if (!isIndependentAnalysis(r.analysis)) return true;
      if (analysisIsStale(r)) return true;
      return false;
    }
    return true;
  });
  const start = after ? eligible.findIndex((r) => String(r.id) > String(after.a)) : 0;
  const from = start < 0 ? eligible.length : start;
  const limit = clampLimit(maxPages, DEFAULT_BULK_PAGES, MAX_BULK_PAGES);
  const batch = eligible.slice(from, from + limit);
  const remainingEligible = eligible.length - (from + batch.length);
  const last = batch.length ? batch[batch.length - 1] : null;

  return {
    batch,
    eligible: eligible.length,
    remaining: Math.max(0, remainingEligible),
    done: remainingEligible <= 0,
    cursor: last && remainingEligible > 0 ? encodeCursor({ websiteId, after: last.id }) : null,
    nextCursor: last && remainingEligible > 0 ? encodeCursor({ websiteId, after: last.id }) : null,
    limit,
  };
}

/** Run `fn` over `items`, at most `limit` at a time, preserving input order in the results. */
async function mapLimit(items, limit, fn) {
  const list = items.slice();
  const out = new Array(list.length);
  let next = 0;
  const workers = Math.max(1, Math.min(limit, list.length));
  await Promise.all(Array.from({ length: workers }, async () => {
    while (true) {
      const i = next++;
      if (i >= list.length) return;
      out[i] = await fn(list[i], i);
    }
  }));
  return out;
}

/**
 * Language for a stored page: an explicit request wins, then the record's own `locale`, then 'ar'.
 * Reported with its source so a fallback is visible instead of silent (same discipline as the
 * analysis route).
 */
export function resolveBulkLanguage(record, requested = null) {
  const code = (value) => (String(value == null ? '' : value).toLowerCase().match(/^([a-z]{2,3})(?:[-_]|$)/) || [])[1] || '';
  const supported = ['ar', 'en'];
  const asked = code(requested);
  if (asked && supported.includes(asked)) return { language: asked, source: 'request' };
  const declared = code(record && record.locale);
  if (declared && supported.includes(declared)) return { language: declared, source: 'record' };
  return { language: 'ar', source: 'default' };
}

/** The stored shape of an analysis — identical to what the CLI writes, so history stays uniform. */
export function storedAnalysis(result, { record, engineVersion, language, languageSource, keyphrase }) {
  return {
    engine: result.engine,
    engineVersion: engineVersion || null,
    seo: result.checks ? result.checks.seo : [],
    readability: result.checks ? result.checks.readability : [],
    scores: {
      seo: result.scores.seo, readability: result.scores.readability,
      seoState: result.scores.seoState, readabilityState: result.scores.readabilityState,
    },
    scoring: result.scoring,
    distribution: result.distribution,
    keyphrases: result.keyphrases,
    contentAssessments: result.contentAssessments,
    language,
    languageSource,
    input: { keyphrase, title: record.title || '', description: record.description || '', slug: record.slug || '' },
    words: (result.measurements && result.measurements.wordCount) || 0,
    at: new Date().toISOString(),
    contentHash: record.contentHash || null,
  };
}

/** Write one analysis back, tenant-scoped when the adapter supports it, with optimistic concurrency. */
async function persistAnalysis(store, orgIds, record, analysis, { actor, source }) {
  const next = Object.assign({}, record, { analysis, analysisStale: false, websiteId: record.websiteId });
  const expects = typeof record.version === 'number' ? record.version : null;
  if (typeof store.putTenant === 'function' && Array.isArray(orgIds) && orgIds.length) {
    const out = await store.putTenant(orgIds, next, { actor, source, expectedVersion: expects });
    return (out && out.record) || out;
  }
  const out = await store.put(next, { actor, source });
  return (out && out.record) || out;
}

/**
 * Analyse a bounded slice of one website's pages with the existing independent engine.
 *
 * Bounded: at most `maxPages` pages per call and at most `maxConcurrent` in flight.
 * Resumable: the returned `cursor` continues where this call stopped; `done` ends the run.
 * Tenant-safe: pages come from `loadSitePages(orgIds, websiteId)` and every record is re-checked
 * against `websiteId` before it is analysed.
 */
export async function runBulkAnalysis(store, {
  orgIds = [], websiteId, cursor = null, maxPages = DEFAULT_BULK_PAGES,
  concurrency = DEFAULT_BULK_CONCURRENCY, includeAnalysed = false, lang = null,
  actor = 'system', engineVersion = null, analyze = analyzeIndependent,
} = {}) {
  const ids = Array.isArray(orgIds) ? orgIds.filter(Boolean) : [];
  if (!websiteId) throw Object.assign(new Error('websiteId is required'), { code: 'EVALID' });

  const records = await loadSitePages(store, ids, websiteId);
  const plan = planBulk(records, { websiteId, cursor, maxPages, includeAnalysed });
  const effectiveConcurrency = clampLimit(concurrency, DEFAULT_BULK_CONCURRENCY, MAX_BULK_CONCURRENCY);

  const analysed = [];
  const skipped = [];
  const errors = [];

  const results = await mapLimit(plan.batch, effectiveConcurrency, async (rec) => {
    // Belt and braces: a record that is not this website's is refused, never analysed.
    if ((rec.websiteId || 'site') !== websiteId) {
      return { skipped: { id: rec.id, url: rec.url || null, reason: 'foreign-website' } };
    }
    const content = typeof rec.content === 'string' ? rec.content : (typeof rec.html === 'string' ? rec.html : '');
    if (!content.trim()) return { skipped: { id: rec.id, url: rec.url || null, reason: 'no-stored-content' } };

    const picked = resolveBulkLanguage(rec, lang);
    const keyphrase = rec.keyphrase || rec.title || '';
    const startedAt = Date.now();
    try {
      const result = await analyze({
        content,
        // The outline the scan stored with the page. Analysing only the text made every page look
        // like a page without headings; a record written before headings existed passes an empty
        // list, which is reported as "no H1" rather than guessed at from the title.
        headings: headingLines(rec.headings),
        headingsText: headingText(rec.headings),
        title: rec.title || '',
        description: rec.description || '',
        slug: rec.slug || '',
        keyphrase,
        keyphrases: Array.isArray(rec.keyphrases) ? rec.keyphrases : [],
        lang: picked.language,
        permalink: rec.url || '',
        locale: picked.language,
      });
      const analysis = storedAnalysis(result, {
        record: rec, engineVersion, language: picked.language, languageSource: picked.source, keyphrase,
      });
      await persistAnalysis(store, ids, rec, analysis, { actor, source: 'bulk-analysis' });
      return {
        analysed: {
          id: rec.id, url: rec.url || null,
          seo: result.scores.seo, readability: result.scores.readability,
          language: picked.language, languageSource: picked.source,
          ms: Date.now() - startedAt,
        },
      };
    } catch (e) {
      const conflict = e && e.code === 'ECONFLICT';
      return { error: { id: rec.id, url: rec.url || null, reason: conflict ? 'conflict' : 'analysis-failed', message: e && e.message ? String(e.message).slice(0, 200) : 'unknown' } };
    }
  });

  for (const r of results) {
    if (!r) continue;
    if (r.analysed) analysed.push(r.analysed);
    if (r.skipped) skipped.push(r.skipped);
    if (r.error) errors.push(r.error);
  }

  const remaining = plan.remaining;
  return {
    websiteId,
    analysed,
    skipped,
    errors,
    cursor: plan.cursor,
    nextCursor: plan.nextCursor,
    done: plan.done,
    remaining,
    eligible: plan.eligible,
    limits: { maxPages: MAX_BULK_PAGES, maxConcurrency: MAX_BULK_CONCURRENCY, pageLimit: plan.limit, concurrency: effectiveConcurrency },
    totals: {
      pages: records.length,
      analysedBefore: records.filter((r) => isIndependentAnalysis(r.analysis)).length,
      analysedNow: analysed.length,
      skipped: skipped.length,
      errors: errors.length,
    },
  };
}

export default {
  MULTISITE_VERSION, DEFAULT_INVENTORY_LIMIT, MAX_INVENTORY_LIMIT, DEFAULT_BULK_PAGES, MAX_BULK_PAGES,
  DEFAULT_BULK_CONCURRENCY, MAX_BULK_CONCURRENCY, SITE_STATUS, SITE_STATUSES,
  aggregateSite, assessmentHealth, siteStatus, summariseSite, filterSites, matchesSearch, paginate,
  clampLimit, loadSitePages, loadPagesBySite, recentRevisions, planBulk, runBulkAnalysis, resolveBulkLanguage,
};
