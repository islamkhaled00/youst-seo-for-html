/**
 * @youst/core — one entry point for the analyser and the measurement layer.
 *
 * Nothing is re-implemented here: it re-exports the modules that already power
 * the CLI, the admin UI and the tests, so a Next.js plugin, a GitHub App and the
 * local server all answer with the same numbers.
 *
 * The implementation lives here (v1.0): the root engine/ and lib/ folders are
 * thin shims re-exporting from this package, so a single copy is used everywhere.
 *
 * Dependency discipline: importing this module must not pull in `yoastseo`. The legacy engine
 * (`src/engine/entry.js`) requires it at the top of its own file, so loading that entry eagerly
 * would make every consumer — including the ones that only read head tags — depend on the vendor
 * package. It is therefore loaded lazily, and only `analyzePage` (the deprecated legacy analyser)
 * actually needs it. Metadata application, localisation and the Arabic helpers are pure helpers
 * with no third-party dependency, so they stay eager and synchronous.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Pure helpers — no assessment code, no `yoastseo`. entry.js re-exports exactly these two modules.
const patch = require('./engine/patch.js');
const i18n = require('./engine/i18n.js');
const ar = require('./engine/ar.js');

/**
 * The legacy engine, `null` until a caller explicitly asks for it.
 * @type {null | object}
 */
let legacy = null;

/**
 * Load the legacy (yoastseo 3.7.0) engine on demand. Synchronous because the historical
 * `analyzePage` contract is synchronous; the CJS module cache means this happens at most once.
 * Throws `MODULE_NOT_FOUND` when `yoastseo` is not installed — deliberately, so a consumer that
 * asks for the legacy path learns the truth instead of receiving an empty assessment list.
 */
export const loadLegacyEngine = () => {
  if (!legacy) legacy = require('./engine/entry.js');
  return legacy;
};

/**
 * Async form of {@link loadLegacyEngine}: dynamic-imports the legacy entry for callers that can
 * await. Node resolves the CJS module through the same cache, so this and the sync form share one
 * instance.
 */
export async function loadLegacyEngineAsync() {
  if (!legacy) {
    const mod = await import('./engine/entry.js');
    legacy = mod.default || mod;
  }
  return legacy;
}

// ESM libraries
export { measure, measurePage, htmlToText, countWords, decodeEntities } from './lib/render-text.mjs';
export { findRegion, regionMetrics } from './lib/content-region.mjs';
export { loadMap, typeOf, DEFAULT_MAP } from './lib/map.mjs';
export { crossAudit, indexSite } from './lib/cross.mjs';
export { validateLd } from './lib/schema-validate.mjs';
export { loadWidths, widthOf, verdict as widthVerdict } from './lib/title-width.mjs';
export { pageRow, listSitePages } from './lib/page-row.mjs';

/**
 * The authoritative analyser: the independent Rust/WASM engine, with no `yoastseo` in its import
 * graph. This is what the API, the editor and the CLI use.
 */
import { analyzeIndependent } from './lib/independent-analysis.mjs';

export { analyzeIndependent };

/**
 * Analyse one page with the legacy engine (same contract as the admin editor and the CLI).
 *
 * @deprecated Use {@link analyzeIndependent}. This is the only function in this package that loads
 * `yoastseo`; it exists so historical callers and comparisons keep working.
 */
// The engine takes a third `mode` argument ({ premium }) that the public API never forwarded,
// so every premium assessment was silently unreachable — including keyphraseDistribution.
export const analyzePage = (html, options = {}) =>
  loadLegacyEngine().analyze(html, options, Object.assign({ premium: options.premium === true }, options.mode || {}));

/** Async variant of {@link analyzePage}, for callers that prefer an explicit dynamic import. */
export const analyzePageAsync = async (html, options = {}) => {
  const engine = await loadLegacyEngineAsync();
  return engine.analyze(html, options, Object.assign({ premium: options.premium === true }, options.mode || {}));
};

/** Read the SEO fields that are actually in the markup. Needs no analysis engine. */
export const readFields = (html) => patch.readFields(html);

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
  analyzePage, analyzePageAsync, analyzeIndependent, readFields, patchHtml, applyFields, arabic, version,
};
