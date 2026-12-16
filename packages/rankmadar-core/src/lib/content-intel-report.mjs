/**
 * The product surface of `content-intel.mjs`.
 *
 * `content-intel` produces measurements and findings; a route, the editor or the API needs rows
 * it can render next to the Rust/WASM rows. This module is that adapter and nothing else: it
 * runs the module once, maps every finding into the row shape the rest of the product already
 * uses (`id` / `state` / `score` / `detail` / `recommendation` / `engine`, see
 * `independent-analysis.mjs`), and states where each row's limits are.
 *
 * Three rules decide everything below:
 *
 *   1. State is copied, never upgraded. `confirmed` stays `confirmed`, `heuristic` stays
 *      `heuristic`, and a site-wide check with fewer than two pages stays `needs_site`. If the
 *      module says it could not look, this layer says it could not look.
 *   2. A score exists only where the module measured a share. `coverage.pct` and the
 *      "how many pages pass" fractions are measurements, so they carry a score and a
 *      `scoreBasis` that spells out the fraction. A term count is not a quality score, so
 *      those rows carry `score: null` instead of an invented number. Nothing here is scored
 *      into the product's 0-100 SEO score: that aggregation belongs to `rust-score`.
 *   3. Tenant isolation is the caller's job, so this layer reads exactly four fields from a
 *      page object — `url`, `title`, `description`, `content` — and copies no other key into
 *      its output (`projectPage`). Anything else a check needs (the internal-link inventory)
 *      is passed as an explicit argument, so the caller decides what leaves their store.
 *
 * There is no network, no clock and no randomness here either: the same input produces the same
 * rows, byte for byte.
 */
import {
  STATE,
  LIMITS,
  TECH_LIMITS,
  analyzeContent,
  analyzeSite,
  validateHreflang,
  buildBreadcrumb,
  validateProduct,
  buildFaq,
  buildHowTo,
  countLinks,
} from './content-intel.mjs';

export const ENGINE = 'content-intel';

/** The only page fields this layer reads. Exported so a route can assert it. */
export const READ_FIELDS = Object.freeze(['url', 'title', 'description', 'content']);

// ---------------------------------------------------------------------------
// rows
// ---------------------------------------------------------------------------

/**
 * Rows whose `count` is a defect count: two identical titles are a defect, not a measurement
 * with a neutral sign. Every other row only reports what the text contains, so it renders as
 * neutral information.
 */
const DEFECT_IDS = new Set([
  'content/repeated-paragraphs',
  'site/duplicate-titles',
  'site/duplicate-descriptions',
  'site/duplicate-content',
  'site/near-duplicate-content',
  'site/similar-content',
  'site/keyword-cannibalization',
  'site/orphan-pages',
  'hreflang/missing-language',
  'hreflang/missing-url',
  'hreflang/invalid-format',
  'hreflang/duplicate-entry',
  'hreflang/conflicting-language',
  'hreflang/conflicting-url',
  'hreflang/self-reference',
  'hreflang/self-language',
  'hreflang/language-not-declared',
  'hreflang/region-not-declared',
  'breadcrumb/missing-name',
  'breadcrumb/missing-url',
  'breadcrumb/duplicate-url',
  'breadcrumb/relative-url',
  'product/name',
  'product/image',
  'product/offers',
  'product/offer-price',
  'product/offer-currency',
  'product/currency-mismatch',
  'faq/missing-question',
  'faq/missing-answer',
  'faq/duplicate-question',
  'howto/missing-step-name',
  'howto/missing-step-text',
]);

/**
 * Pass/fail rendering of one row, using the product's existing rating vocabulary. A defect row
 * is `bad` when it found something and `good` when it found nothing; every other row is `ok`,
 * because reporting a measurement is not a verdict. The row's own `state` stays the source of
 * truth — this only decides how a check list colours it.
 */
export function ratingOfRow(row) {
  if (!row || row.state === STATE.NEEDS_SITE || row.state === STATE.NOT_APPLICABLE || row.state === STATE.UNSUPPORTED) return 'ok';
  if (DEFECT_IDS.has(row.id)) return Number(row.count) > 0 ? 'bad' : 'good';
  return 'ok';
}

/** The product's state→rating mapping, for consumers that only know the state. */
export function ratingOfState(state) {
  if (state === 'good' || state === 'even') return 'good';
  if (state === 'bad' || state === 'missing' || state === 'overused') return 'bad';
  return 'ok';
}

function makeRow(id, state, parts) {
  const row = {
    id,
    state,
    score: parts.score === undefined ? null : parts.score,
    scoreBasis: parts.scoreBasis === undefined ? null : parts.scoreBasis,
    detail: parts.detail,
    recommendation: parts.recommendation,
    engine: parts.engine || ENGINE,
    category: parts.category || 'content',
    limitation: parts.limitation,
  };
  if (parts.count !== undefined) row.count = parts.count;
  if (parts.items !== undefined) row.items = parts.items;
  row.rating = ratingOfRow(row);
  return row;
}

const share = (passing, base) => (base > 0 ? Math.round((1000 * passing) / base) / 10 : null);

// ---------------------------------------------------------------------------
// text per finding id
// ---------------------------------------------------------------------------

const NO_ACTION = 'No action: this row reports what the supplied data contains.';

const RECOMMENDATION = {
  'content/language': NO_ACTION,
  'content/segmentation': NO_ACTION,
  'content/terms': 'Read the strongest terms as what the page is about; a term count does not say whether the page answers the query.',
  'content/phrases': 'A phrase repeated across sentences is usually the page\'s subject; check it is the subject you intended.',
  'content/topics': 'Topics are ranked by repeat weight only; confirm they match the page intent before using them as a brief.',
  'content/coverage': 'Put the keyphrase in the paragraphs that carry the argument; coverage counts paragraphs, not quality.',
  'content/repeated-paragraphs': 'One of the two paragraphs is doing no work; merge them or rewrite the copy.',
  'content/semantic-similarity': 'Nothing to do offline: semantic similarity needs embeddings or a model, and neither is used here.',
  'site/inventory': NO_ACTION,
  'site/duplicate-titles': 'Give each page its own title; two pages with one title compete for the same result.',
  'site/duplicate-descriptions': 'Rewrite one of the duplicate descriptions so each page has its own summary.',
  'site/duplicate-content': 'Choose one canonical page for this content, then redirect or rewrite the others.',
  'site/near-duplicate-content': 'Review the pair before changing anything: near-duplicate is a lexical signal, not proof.',
  'site/similar-content': 'Similar pages can be intentional variants (locale, size, model); confirm intent first.',
  'site/keyword-cannibalization': 'A shared strongest phrase is a hint; compare the search intent of both pages before consolidating.',
  'site/orphan-pages': 'Link an orphan from a relevant page; links from outside this inventory are invisible here.',
  'site/cornerstone-hints': 'Cornerstone is the inbound-link count inside this inventory only; confirm with real traffic data.',
  'site/semantic-similarity': 'Nothing to do offline: semantic similarity needs embeddings or a model, and neither is used here.',
};

const LIMITATION = {
  'content/language': 'majority-script detection over letters only; a bilingual page is "mixed", not an error',
  'content/segmentation': 'counts depend on the sentence splitter, which cannot resolve "Inc." or "U.S." correctly',
  'content/terms': 'lexical only: surface forms after light stemming; synonyms and translations are not matched',
  'content/phrases': 'lexical only: 2- and 3-term windows inside a sentence, stop words excluded',
  'content/topics': 'a deterministic ranking by repeat weight; no model, no entity recognition, no semantics',
  'content/coverage': 'the share of paragraphs containing the keyphrase — the keyphrase may be derived from the content, not supplied',
  'content/repeated-paragraphs': 'similarity is 3-shingle Jaccard over stems; reworded boilerplate can be missed',
  'content/semantic-similarity': 'not implemented: no embeddings, no model, no translation',
  'site/inventory': 'the inventory is exactly what the caller supplied; nothing is crawled',
  'site/duplicate-titles': 'compares supplied titles verbatim (case-insensitive); pages outside the inventory are not visible',
  'site/duplicate-descriptions': 'compares supplied descriptions verbatim (case-insensitive); pages outside the inventory are not visible',
  'site/duplicate-content': 'identical after stemming, over the pages supplied; a cap can truncate the comparison (see truncated)',
  'site/near-duplicate-content': '3-shingle Jaccard over stems: lexical overlap, never semantics',
  'site/similar-content': '3-shingle Jaccard over stems: lexical overlap, never semantics',
  'site/keyword-cannibalization': 'both pages merely repeat the same strongest phrase; intent and rankings are not measured',
  'site/orphan-pages': 'only the links the caller supplied count; links from pages outside the inventory are invisible',
  'site/cornerstone-hints': 'inbound-link counts within the supplied inventory only',
  'site/semantic-similarity': 'not implemented: no embeddings, no model, no translation',
};

const CONTENT_LIMITS = Object.freeze(LIMITS.slice());

// ---------------------------------------------------------------------------
// tenant isolation
// ---------------------------------------------------------------------------

/**
 * Copy a page object down to the four fields this layer is allowed to read. Anything else
 * (tenant ids, sessions, cookies, raw records) stays with the caller.
 */
export function projectPage(page) {
  if (!page || typeof page !== 'object' || Array.isArray(page)) return null;
  const out = {};
  let any = false;
  for (const k of READ_FIELDS) {
    if (typeof page[k] === 'string') {
      out[k] = page[k];
      any = true;
    }
  }
  return any ? out : null;
}

function linksFor(links, url) {
  if (!links || !url) return null;
  if (links instanceof Map) return links.has(url) ? links.get(url) : null;
  if (typeof links !== 'object') return null;
  return Object.prototype.hasOwnProperty.call(links, url) ? links[url] : null;
}

// ---------------------------------------------------------------------------
// single page
// ---------------------------------------------------------------------------

/**
 * Rows for one already-fetched page.
 *
 * @param {object} page {url?, title?, description?, content} — other keys are ignored
 * @param {{keyphrase?:string, maxTerms?:number, minPhraseCount?:number, maxTopics?:number}} [opts]
 */
export function reportPage(page, opts = {}) {
  const projected = projectPage(page);
  const input = projected ? projected : {};
  const analysis = analyzeContent(input, opts);
  const rows = [];

  for (const f of analysis.findings) {
    const isCoverage = f.id === 'content/coverage';
    const score = isCoverage && f.state === STATE.CONFIRMED && analysis.coverage ? analysis.coverage.pct : null;
    rows.push(makeRow(f.id, f.state, {
      detail: f.detail,
      recommendation: RECOMMENDATION[f.id] || NO_ACTION,
      limitation: LIMITATION[f.id] || 'this row reports a measurement over the supplied text',
      count: f.count,
      score,
      scoreBasis: score === null ? null : 'paragraphs containing the keyphrase: ' + analysis.coverage.covered + ' of ' + analysis.coverage.paragraphs,
      items: attachmentsFor(f.id, analysis),
      category: 'content',
    }));
  }

  return {
    state: analysis.state,
    lang: analysis.lang,
    keyphrase: analysis.coverage ? analysis.coverage.primaryPhrase : null,
    inventory: analysis.inventory,
    coverage: analysis.coverage,
    terms: analysis.terms,
    phrases: analysis.phrases,
    topics: analysis.topics,
    repeats: analysis.repeats,
    rows,
  };
}

/** The measured payload a row carries, so a route can render it without re-running the module. */
function attachmentsFor(id, analysis) {
  if (id === 'content/terms') return analysis.terms;
  if (id === 'content/phrases') return analysis.phrases;
  if (id === 'content/topics') return analysis.topics;
  if (id === 'content/repeated-paragraphs') return analysis.repeats;
  if (id === 'content/coverage') return analysis.coverage ? analysis.coverage.byTerm : [];
  return undefined;
}

// ---------------------------------------------------------------------------
// site
// ---------------------------------------------------------------------------

/**
 * Rows for a site-wide pass over already-fetched pages.
 *
 * `opts.links` is `{ '/page/': ['/target/', …] }` (or a Map) — the internal-link inventory,
 * supplied explicitly rather than read off the page objects. Without it the orphan and
 * cornerstone rows are `needs_site`, which is exactly what the module reports.
 *
 * @param {Array} pages
 * @param {{links?:object|Map, nearThreshold?:number, similarThreshold?:number, maxCompare?:number}} [opts]
 */
export function reportSite(pages, opts = {}) {
  const supplied = Array.isArray(pages) ? pages : [];
  const projected = supplied.map(projectPage);
  const withLinks = projected.map((p) => {
    if (!p) return p;
    const links = linksFor(opts.links, p.url);
    return Array.isArray(links) ? { ...p, links } : p;
  });
  const site = analyzeSite(withLinks, opts);

  const usable = site.usablePages;
  const withTitle = projected.filter((p) => p && typeof p.title === 'string' && p.title.trim()).length;
  const withDescription = projected.filter((p) => p && typeof p.description === 'string' && p.description.trim()).length;
  const withContent = projected.filter((p) => p && typeof p.content === 'string' && p.content.trim()).length;

  const rows = site.findings.map((f) => {
    const basis = scoreBasisFor(f, site, { usable, withTitle, withDescription, withContent });
    return makeRow(f.id, f.state, {
      detail: f.detail,
      recommendation: RECOMMENDATION[f.id] || NO_ACTION,
      limitation: LIMITATION[f.id] || 'this row reports a measurement over the supplied pages',
      count: f.count,
      items: f.items,
      score: basis ? basis.score : null,
      scoreBasis: basis ? basis.label : null,
      category: 'site',
    });
  });

  return {
    state: site.state,
    pages: site.pages,
    usablePages: site.usablePages,
    linkEdges: site.linkEdges,
    duplicateTitles: site.duplicateTitles,
    duplicateDescriptions: site.duplicateDescriptions,
    duplicateContent: site.duplicateContent,
    nearDuplicateContent: site.nearDuplicateContent,
    similarContent: site.similarContent,
    cannibalization: site.cannibalization,
    orphans: site.orphans,
    cornerstone: site.cornerstone,
    termDocumentFrequency: site.termDocumentFrequency,
    rows,
  };
}

/**
 * Score only the checks whose measurement is "how many pages pass". A heuristic row
 * (near-duplicate, similar, cannibalization, cornerstone, topics) is never scored: turning a
 * lexical hint into a number would be an invented verdict.
 */
function scoreBasisFor(f, site, base) {
  if (f.state !== STATE.CONFIRMED) return null;
  if (f.id === 'site/duplicate-titles') {
    if (!base.withTitle) return null;
    const dup = (site.duplicateTitles || []).reduce((n, g) => n + (g.urls ? g.urls.length : 0), 0);
    return { score: share(base.withTitle - Math.min(dup, base.withTitle), base.withTitle), label: 'pages with a unique title: ' + (base.withTitle - Math.min(dup, base.withTitle)) + ' of ' + base.withTitle };
  }
  if (f.id === 'site/duplicate-descriptions') {
    if (!base.withDescription) return null;
    const dup = (site.duplicateDescriptions || []).reduce((n, g) => n + (g.urls ? g.urls.length : 0), 0);
    return { score: share(base.withDescription - Math.min(dup, base.withDescription), base.withDescription), label: 'pages with a unique description: ' + (base.withDescription - Math.min(dup, base.withDescription)) + ' of ' + base.withDescription };
  }
  if (f.id === 'site/duplicate-content') {
    if (!base.withContent) return null;
    const dup = (site.duplicateContent || []).reduce((n, g) => n + (g.urls ? g.urls.length : 0), 0);
    return { score: share(base.withContent - Math.min(dup, base.withContent), base.withContent), label: 'pages with unique content: ' + (base.withContent - Math.min(dup, base.withContent)) + ' of ' + base.withContent };
  }
  if (f.id === 'site/orphan-pages') {
    if (!base.usable) return null;
    const orphans = Array.isArray(site.orphans) ? site.orphans.length : 0;
    return { score: share(base.usable - orphans, base.usable), label: 'pages with an inbound internal link: ' + (base.usable - orphans) + ' of ' + base.usable };
  }
  return null;
}

// ---------------------------------------------------------------------------
// technical checks
// ---------------------------------------------------------------------------

function techRows(result) {
  return (result.findings || []).map((f) => makeRow(f.id, f.state, {
    detail: f.detail,
    recommendation: f.recommendation || NO_ACTION,
    limitation: f.limitation || 'this row validates the supplied object',
    count: f.count,
    items: f.items,
    score: null,
    category: 'technical',
  }));
}

/**
 * Run the technical validators that were supplied and return their rows. Any check whose input
 * is absent is skipped (not stubbed): the route passes what the page carries.
 *
 * @param {{hreflang?:Array, hreflangOptions?:object, breadcrumb?:Array, breadcrumbOptions?:object,
 *   product?:object, faq?:Array, howto?:Array, howtoOptions?:object,
 *   links?:Array|object, linkOptions?:object}} [input]
 */
export function reportTechnical(input = {}, opts = {}) {
  const t = input && typeof input === 'object' ? input : {};
  const results = {};
  const rows = [];

  if (t.hreflang !== undefined) {
    results.hreflang = validateHreflang(t.hreflang, t.hreflangOptions || opts.hreflang || {});
    rows.push(...techRows(results.hreflang));
  }
  if (t.breadcrumb !== undefined) {
    results.breadcrumb = buildBreadcrumb(t.breadcrumb, t.breadcrumbOptions || opts.breadcrumb || {});
    rows.push(...techRows(results.breadcrumb));
  }
  if (t.product !== undefined) {
    results.product = validateProduct(t.product);
    rows.push(...techRows(results.product));
  }
  if (t.faq !== undefined) {
    results.faq = buildFaq(t.faq);
    rows.push(...techRows(results.faq));
  }
  if (t.howto !== undefined) {
    results.howto = buildHowTo(t.howto, t.howtoOptions || opts.howto || {});
    rows.push(...techRows(results.howto));
  }
  if (t.links !== undefined) {
    results.links = countLinks(t.links, t.linkOptions || opts.links || {});
    rows.push(...techRows(results.links));
  }

  return {
    checked: Object.keys(results),
    results,
    rows,
    // A builder's JSON-LD is exposed only when it validated: a route must not ship markup this
    // layer already knows to be incomplete.
    jsonLd: {
      breadcrumb: results.breadcrumb ? results.breadcrumb.jsonLd : null,
      product: results.product ? results.product.jsonLd : null,
      faq: results.faq ? results.faq.jsonLd : null,
      howto: results.howto ? results.howto.jsonLd : null,
    },
    claimsRichResult: false,
    limits: TECH_LIMITS.slice(),
  };
}

// ---------------------------------------------------------------------------
// the whole report
// ---------------------------------------------------------------------------

function countStates(rows) {
  const out = { rows: rows.length, confirmed: 0, heuristic: 0, needs_site: 0, not_applicable: 0, unsupported: 0 };
  for (const r of rows) if (out[r.state] !== undefined) out[r.state]++;
  return out;
}

/** A report is `confirmed` once it carries one measured fact; it never claims more than it has. */
function reportState(rows) {
  if (!rows.length) return STATE.NEEDS_SITE;
  if (rows.some((r) => r.state === STATE.CONFIRMED)) return STATE.CONFIRMED;
  if (rows.some((r) => r.state === STATE.HEURISTIC)) return STATE.HEURISTIC;
  return STATE.NEEDS_SITE;
}

/**
 * One report a route can attach: content rows for a page and/or a site plus the technical rows
 * for whatever else the page carries. Everything is computed once, here.
 *
 * @param {{page?:object, pages?:Array, links?:object|Map, technical?:object}} [input]
 * @param {{content?:object, site?:object, technical?:object}} [opts]
 */
export function buildContentIntelReport(input = {}, opts = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const rows = [];
  let page = null;
  let site = null;
  let technical = null;

  if (src.page !== undefined) {
    page = reportPage(src.page, opts.content || {});
    rows.push(...page.rows);
  }
  if (src.pages !== undefined) {
    site = reportSite(src.pages, { ...(opts.site || {}), links: src.links });
    rows.push(...site.rows);
  }
  if (src.technical !== undefined) {
    technical = reportTechnical(src.technical, opts.technical || {});
    rows.push(...technical.rows);
  }

  return {
    engine: ENGINE,
    state: reportState(rows),
    rows,
    content: { page, site },
    technical,
    counts: countStates(rows),
    reads: READ_FIELDS.slice(),
    limits: {
      content: CONTENT_LIMITS.slice(),
      technical: TECH_LIMITS.slice(),
    },
    // Determinism is part of the contract: no clock, no randomness, so a report can be cached
    // or compared byte for byte.
    deterministic: true,
  };
}

export default {
  ENGINE,
  READ_FIELDS,
  projectPage,
  ratingOfRow,
  ratingOfState,
  reportPage,
  reportSite,
  reportTechnical,
  buildContentIntelReport,
};
