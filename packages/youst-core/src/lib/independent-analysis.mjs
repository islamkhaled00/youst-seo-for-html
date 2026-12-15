/**
 * The independent analysis path.
 *
 * This module deliberately imports only the Rust/WASM boundary plus the pure HTML helpers: no
 * `engine/entry.js`, no Yoast assessor construction, no second analyser of any kind. Everything the
 * editor and the API need is produced here — distribution, the keyphrase group,
 * content/metadata/structure/image/link/readability findings and the score from `rust-score`.
 */
import { loadDistributionWasm, assessDistribution, assessKeyphrases, assessContent, scoreAssessments } from './keyphrase-distribution-wasm.mjs';
// Pure field helper (no assessment code): the title-width estimate mirrors the Rust `width_px`.
import htmlFields from '../engine/html.js';

const RATING_OF_STATE = (state) => {
  if (state === 'good' || state === 'even') return 'good';
  if (state === 'bad' || state === 'missing' || state === 'overused') return 'bad';
  if (state === 'not_applicable' || state === 'needs_site' || state === 'unsupported') return 'ok';
  return 'ok';
};

/** Map the independent rows into the response's `checks` collection, once each. */
function buildChecks(verdict, group, contentRows, lang) {
  const ar = lang === 'ar';
  const seo = [];
  const readability = [];

  // The distribution verdict is exposed as `distribution` and rendered by its own row, so it is NOT
  // repeated in `checks.seo`: one assessment must not appear twice in the interface.

  for (const k of group) {
    seo.push({
      id: 'keyphrase:' + k.phrase,
      rating: RATING_OF_STATE(k.state),
      hasScore: k.state !== 'duplicate' && k.state !== 'not_applicable',
      text: k.recommendation,
      score: k.state === 'duplicate' || k.state === 'not_applicable' ? null : k.score,
      state: k.state,
      source: 'rust-wasm',
    });
  }

  for (const row of contentRows) {
    const entry = {
      id: row.id,
      rating: RATING_OF_STATE(row.state),
      hasScore: row.state !== 'needs_site' && row.state !== 'not_applicable',
      text: row.recommendation,
      score: row.score,
      state: row.state,
      source: row.engine || 'rust-wasm',
    };
    (row.id === 'readability' ? readability : seo).push(entry);
  }

  return { seo, readability, arabic: ar ? [] : [] };
}

const RATING = (score) => {
  if (score == null) return 'unavailable';
  if (score >= 80) return 'good';
  if (score >= 50) return 'ok';
  return 'bad';
};

/** Sentences and words for the report header; measured here, not imported from the legacy engine. */
function measurements(content) {
  const text = String(content || '');
  const sentences = text.split(/[.!?؟\n]+/).map((s) => s.trim()).filter(Boolean);
  const words = text.split(/\s+/).filter(Boolean);
  return {
    wordCount: words.length,
    sentenceCount: sentences.length,
    paragraphCount: text.split(/\n\s*\n|\n/).filter((p) => p.trim()).length,
    readingTimeMinutes: words.length ? Math.max(1, Math.round(words.length / 200)) : 0,
  };
}

export async function analyzeIndependent({
  content = '', title = '', description = '', slug = '', headings = [], headingsText = '', alts, altText = '', anchors, anchorHosts = [],
  keyphrase = '', keyphrases = [], lang = 'en', permalink = '', wasmPath = null,
} = {}) {
  const instance = await loadDistributionWasm(wasmPath || undefined);

  const verdict = assessDistribution(instance, { text: content, keyphrase, lang });
  const specs = [{ phrase: keyphrase, synonyms: [] }]
    .concat((keyphrases || []).map((k) => (typeof k === 'string' ? { phrase: k, synonyms: [] } : k)))
    .filter((k) => k && String(k.phrase || '').trim());
  const group = assessKeyphrases(instance, { text: content, title, description, headings: headingsText || headings.join(' '), slug, alt: altText || (alts || []).join(' '), lang, keyphrases: specs });
  const contentRows = assessContent(instance, { text: content, title, description, headings, alts, anchors, anchorHosts, lang, keyphrase });

  const contributions = [{
    id: 'keyphraseDistribution', category: 'seo',
    score: verdict.applicable ? verdict.score : 0,
    state: verdict.applicable ? (verdict.state === 'even' ? 'good' : verdict.state) : 'not_applicable',
  }];
  for (const row of contentRows) {
    contributions.push({ id: row.id, category: row.id === 'readability' ? 'readability' : 'seo', score: row.score, state: row.state });
  }
  const scored = scoreAssessments(instance, contributions, lang);
  const checks = buildChecks(verdict, group, contentRows, lang);
  // The title width the result list truncates at. This path runs in Node, where there is no canvas,
  // so the value is the nominal estimate that mirrors the Rust `width_px` — and the response says so
  // in `titleWidthEstimate` rather than passing an estimate off as a measurement.
  const titleWidth = htmlFields.estimateTitleWidth(title);

  const recommendations = contentRows
    .filter((r) => r.state !== 'not_applicable' && r.state !== 'needs_site' && r.state !== 'good')
    .map((r) => ({ id: r.id, text: r.recommendation }));
  if (verdict.applicable && verdict.state !== 'even') {
    recommendations.unshift({ id: 'keyphraseDistribution', text: verdict.recommendation });
  }

  return {
    engine: 'rust-wasm',
    page: permalink,
    language: lang,
    direction: lang === 'ar' ? 'rtl' : 'ltr',
    input: { keyphrase, keyphrases: specs.slice(1).map((k) => k.phrase), title, description, slug },
    scores: {
      seo: scored.seo.score, readability: scored.readability.score,
      seoState: scored.seo.state, readabilityState: scored.readability.state,
      seoRating: RATING(scored.seo.score), readabilityRating: RATING(scored.readability.score),
    },
    scoring: {
      source: 'rust-score',
      seo: scored.seo,
      readability: scored.readability,
      legacyContributions: false,
      note: 'Legacy checks are not executed on this path and cannot contribute to these scores.',
    },
    distribution: verdict,
    keyphrases: group,
    contentAssessments: contentRows,
    // The documented `checks` contract, populated from the independent assessments: one entry per
    // assessment, with a stable id, a rating, whether it carried a score, and its own text. This is
    // the same data as `contentAssessments`/`distribution`/`keyphrases`, mapped into the fields
    // existing consumers read — not a second analysis.
    checks,
    // The response builder reads these three arrays at the top level, which is what the legacy
    // localiser produced; keeping them makes one result serve both shapes.
    seo: checks.seo,
    readability: checks.readability,
    arabic: checks.arabic,
    recommendations,
    measurements: measurements(content),
    // The route reports these under `measurements`; the legacy engine shaped them as `content`.
    content: { words: measurements(content).wordCount, characters: String(content || '').length },
    titleWidth,
    // Not a measurement: the browser's canvas is the only place a title width is measured, and this
    // engine never runs there. `titleWidthEstimate`/`titleWidthMethod` say which number is being shown.
    titleWidthEstimate: true,
    titleWidthMethod: 'nominal-unigram-per-char-class',
    notes: ['independent-engine'],
    premium: {
      keyphraseDistribution: verdict.applicable,
      keyphraseDistributionSource: 'rust-wasm',
      keyphraseDistributionApplicable: verdict.applicable,
    },
  };
}

export default { analyzeIndependent };
