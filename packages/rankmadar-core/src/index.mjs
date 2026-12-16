/**
 * @rankmadar/core — one entry point for the analyser and the measurement layer.
 *
 * Nothing is re-implemented here: it re-exports the modules that already power
 * the CLI, the admin UI and the tests, so a Next.js plugin, a GitHub App and the
 * local server all answer with the same numbers.
 *
 * The implementation lives here (v1.0): the root engine/ and lib/ folders are
 * thin shims re-exporting from this package, so a single copy is used everywhere.
 *
 * Dependency discipline: this package has no third-party dependency and exactly ONE analyser,
 * `analyzeIndependent` (the Rust/WASM component). The vendor `yoastseo` engine and its `analyzePage`
 * entry point were removed together with the package, so there is no second engine behind this
 * surface — not even an optional one. What remains (head tags, localisation, Arabic text,
 * measurement, site audit) is pure and synchronous.
 */
// Pure helpers — no assessment code, no vendor package.
import patch from './engine/patch.js';
import i18n from './engine/i18n.js';
import ar from './engine/ar.js';
import htmlFields from './engine/html.js';

// ESM libraries
export { measure, measurePage, htmlToText, countWords, decodeEntities, stripHidden, dropChrome } from './lib/render-text.mjs';
// Heading outline: HTML → [{level, text}] and the analyzer's `'## Title'` form, in one place.
export { headingOutline, normaliseHeadings, headingLines, headingText, MAX_HEADINGS, MAX_HEADING_LEN } from './lib/headings.mjs';
export { findRegion, regionMetrics } from './lib/content-region.mjs';
export { loadMap, typeOf, DEFAULT_MAP } from './lib/map.mjs';
export { crossAudit, indexSite } from './lib/cross.mjs';
export { validateLd } from './lib/schema-validate.mjs';
export { loadWidths, widthOf, verdict as widthVerdict } from './lib/title-width.mjs';
export { pageRow, listSitePages } from './lib/page-row.mjs';

/**
 * The authoritative analyser: the independent Rust/WASM engine. This is the only analysis path in
 * the product, and the one the API, the editor, the CLI and the tests call.
 */
import { analyzeIndependent } from './lib/independent-analysis.mjs';

export { analyzeIndependent };

/** Read the SEO fields that are actually in the markup. Needs no analysis engine. */
export const readFields = (html) => patch.readFields(html);

/** Head fields as written (title/description/canonical/robots/keywords). Needs no analysis engine. */
export const pickMeta = (html) => htmlFields.pickMeta(html);

/** The analysable content root (<main>, else the body without script/style). No analysis engine. */
export const contentRoot = (html) => htmlFields.contentRoot(html);

/** Visible text of an HTML fragment. Needs no analysis engine. */
export const stripToText = (html) => htmlFields.stripToText(html);

/** Patch head tags → { html, changes }. Needs no analysis engine. */
export const patchHtml = (html, fields) => patch.patchHtml(html, fields);

/** Same thing, but returns only the HTML string (the common case). */
export const applyFields = (html, fields) => patch.patchHtml(html, fields).html;

/** Arabic normalisation + phrase matching (pure text helpers, no engine). */
export const arabic = {
  normalize: ar.normalize,
  countPhrase: ar.countPhrase,
  density: ar.density,
  checks: ar.arabicChecks,
};

/** Localise an analysis result (keeps the English text in `textEn`). */
export const localizeAnalysis = (result, lang) => i18n.localize(result, lang);

/** The editor's own hint for a check id, in the requested language. */
export const analysisHint = (id, lang) => i18n.hintFor(id, lang);

export * as contentIntel from './lib/content-intel.mjs';

/** Site-wide audit (duplicates, orphans, thin content, noindex, sitemap coverage…). */
export { crossAudit as auditSite } from './lib/cross.mjs';

export const version = '0.1.0';

export default {
  analyzeIndependent, readFields, pickMeta, contentRoot, stripToText, patchHtml, applyFields, arabic, version,
};
