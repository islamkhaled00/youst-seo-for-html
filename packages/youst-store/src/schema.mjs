/**
 * The canonical SEO record. One shape for every storage adapter, so the analysis
 * engine and the build integration never depend on how the data is persisted.
 */
import crypto from 'node:crypto';

export const SCHEMA_VERSION = 1;
export const ENGINE_VERSION = 'youst-core@1.0.0';

/** Fields whose change makes stored analysis results stale. */
export const ANALYSIS_INPUTS = ['title', 'description', 'keyphrase', 'slug', 'contentHash'];

export function hashContent(html) {
  return crypto.createHash('sha256').update(String(html)).digest('hex').slice(0, 32);
}

export function newRevisionId(n = 6) {
  return 'r' + crypto.randomBytes(n).toString('hex');
}

export function pageIdFor(websiteId, sourceId) {
  return crypto.createHash('sha1').update(websiteId + '|' + sourceId).digest('hex').slice(0, 24);
}

/** Fields a caller may set directly; everything else is bookkeeping. */
export const WRITABLE = ['title', 'description', 'canonical', 'robots', 'keyphrase',
  'keyphrases', 'relatedKeyphrases', 'synonyms', 'og', 'twitter', 'schema', 'hreflang',
  'cornerstone', 'locale', 'contentType', 'slug', 'status', 'states', 'url'];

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
    // document `<html lang>` → 'ar' (see packages/youst-cli/src/index.mjs).
    locale: null,
    keyphrase: '',
    keyphrases: [],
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
