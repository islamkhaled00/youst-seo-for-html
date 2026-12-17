/**
 * The canonical SEO record. One shape for every storage adapter, so the analysis
 * engine and the build integration never depend on how the data is persisted.
 */
import crypto from 'node:crypto';

export const SCHEMA_VERSION = 1;
export const ENGINE_VERSION = 'rankmadar-core@1.0.0';

/**
 * Fields the stored analysis was computed from. A change to any of them — without a new analysis in
 * the same write — makes the stored numbers stale. `headings` is here because the structure
 * assessments read the outline: a re-scan that refreshes it must invalidate the rows it produced.
 */
export const ANALYSIS_INPUTS = ['title', 'description', 'keyphrase', 'slug', 'contentHash', 'headings'];

export function hashContent(html) {
  return crypto.createHash('sha256').update(String(html)).digest('hex').slice(0, 32);
}

export function newRevisionId(n = 6) {
  return 'r' + crypto.randomBytes(n).toString('hex');
}

export function pageIdFor(websiteId, sourceId) {
  return crypto.createHash('sha1').update(websiteId + '|' + sourceId).digest('hex').slice(0, 24);
}

/**
 * A website id looks like the identity store's own ids (`web_…`), so a page record written by the
 * CLI and a website created by the admin refer to the same thing. The old code never generated one:
 * `put()` fell back to the literal string `'site'`, which no deployment's identity ever contains —
 * that is the inventory defect this helper exists to remove.
 */
export function newWebsiteId() {
  return 'web_' + crypto.randomBytes(8).toString('base64url');
}

/** `https://Example.test/` and `http://example.test` are the same website for resolution. */
export function normaliseBaseUrl(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  let url;
  try { url = new URL(raw); } catch {
    try { url = new URL('http://' + raw); } catch { return raw.replace(/\/+$/, '').toLowerCase(); }
  }
  return (url.host + url.pathname).replace(/\/+$/, '').toLowerCase();
}

/** The last path segment of a base URL — `/` for a bare host. */
export function websiteSlug(baseUrl) {
  const norm = normaliseBaseUrl(baseUrl);
  if (!norm) return '';
  const slash = norm.indexOf('/');
  if (slash === -1) return '';
  return norm.slice(slash + 1).split('/').filter(Boolean).pop() || '';
}

/** Filesystem path comparison for "which website does this folder belong to". */
export function normaliseRoot(value) {
  return String(value == null ? '' : value).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/** Fields a caller may set directly; everything else is bookkeeping. */
export const WRITABLE = ['title', 'description', 'canonical', 'robots', 'keyphrase',
  'keyphrases', 'relatedKeyphrases', 'synonyms', 'og', 'twitter', 'schema', 'hreflang',
  'cornerstone', 'locale', 'contentType', 'slug', 'status', 'states', 'url',
  // The heading outline is page structure the text cannot carry. It is writable so a revision
  // records it and `changedFields` notices a refresh; it is NOT in ANALYSIS_INPUTS because the
  // content hash already covers "the markup changed".
  'headings',
  // The images the page declares (`{src, alt, title, width, height, role, decorative}`), written by
  // the image scan. Writable so an image can be fixed through the same audited write path, and so a
  // revision records the change — see packages/rankmadar-images. A record written before this field
  // existed has `[]`, which the audit reads as "not scanned yet" rather than "a page without images".
  'images'];

/**
 * Extra keyphrases are stored beside the primary one, so a record written before this field
 * existed keeps working: `keyphrase` stays the primary, `keyphrases` holds the rest with their
 * own synonyms. Limits are enforced on write, not on read.
 */
export const MAX_KEYPHRASES = 10;
export const MAX_KEYPHRASE_LEN = 120;

export function normaliseKeyphrases(input, primary = '') {
  const list = Array.isArray(input) ? input : [];
  const seen = new Set(primary ? [primary.trim().toLowerCase()] : []);
  const out = [];
  for (const item of list) {
    const raw = typeof item === 'string' ? { phrase: item } : (item || {});
    const phrase = String(raw.phrase == null ? '' : raw.phrase).trim().slice(0, MAX_KEYPHRASE_LEN);
    if (!phrase) continue;
    const key = phrase.toLowerCase();
    if (seen.has(key)) continue;            // duplicates collapse, first wins
    seen.add(key);
    const synonyms = [...new Set((Array.isArray(raw.synonyms) ? raw.synonyms : [])
      .map((x) => String(x).trim().slice(0, MAX_KEYPHRASE_LEN))
      .filter((x) => x && !seen.has(x.toLowerCase())))]; // a synonym equal to a keyphrase is dropped
    synonyms.forEach((x) => seen.add(x.toLowerCase()));
    out.push({ phrase, synonyms });
    if (out.length >= MAX_KEYPHRASES) break;
  }
  return out;
}

export function emptyRecord(over = {}) {
  const now = new Date().toISOString();
  return Object.assign({
    id: null,
    websiteId: null,
    contentType: 'page',
    sourceId: null,
    url: '/',
    historicalUrls: [],
    slug: '',
    // `null` means "no language was declared for this page". The store must not guess: a hardcoded
    // 'ar' here outranked `<html lang="en">` in the CLI's `langOf`, so every English page was
    // analysed with Arabic readability thresholds. Resolution order is now record → site →
    // document `<html lang>` → 'ar' (see packages/rankmadar-cli/src/index.mjs).
    locale: null,
    keyphrase: '',
    keyphrases: [],
    // `[]` means "no headings stored yet", not "a page without headings": a record written before
    // this field existed has no outline, and callers must extract or re-scan rather than assume.
    headings: [],
    // Same contract for images: `[]` is "not scanned yet", and the audit re-reads the page's HTML
    // when it can. A stored list is the durable form (see packages/rankmadar-images).
    images: [],
    relatedKeyphrases: [],
    synonyms: [],
    title: null,
    description: null,
    canonical: null,
    robots: null,
    og: {},
    twitter: {},
    schema: null,
    hreflang: [],
    cornerstone: false,
    states: {},
    analysis: null,
    analysisStale: false,
    contentHash: null,
    engineVersion: ENGINE_VERSION,
    version: 0,
    status: 'published',
    origin: 'manual',
    createdAt: now,
    modifiedAt: now,
  }, over);
}

/** True when the stored analysis no longer matches the record or the engine. */
export function isStale(record) {
  if (!record.analysis) return true;
  if (record.analysis.engineVersion !== ENGINE_VERSION) return true;
  if (record.analysis.contentHash !== record.contentHash) return true;
  return record.analysisStale === true;
}

/** Deep-ish equality for the writable payload of two records. */
export function changedFields(prev, next) {
  const out = {};
  for (const k of WRITABLE) {
    if (JSON.stringify(prev?.[k] ?? null) !== JSON.stringify(next?.[k] ?? null)) out[k] = next?.[k] ?? null;
  }
  return out;
}
