/**
 * @youst/core — one entry point for the analyser and the measurement layer.
 *
 * Nothing is re-implemented here: it re-exports the modules that already power
 * the CLI, the admin UI and the tests, so a Next.js plugin, a GitHub App and the
 * local server all answer with the same numbers.
 *
 * Phase 2 (documented in docs/AGENT-BRIEF.md) moves the files under this package
 * physically; until then this is an adapter with the final public shape.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// CJS engine (wraps the official yoastseo package)
const entry = require('../../../engine/entry.js');
const ar = require('../../../engine/ar.js');
const patch = require('../../../engine/patch.js');

// ESM libraries
export { measure, measurePage, htmlToText, countWords, decodeEntities } from '../../../lib/render-text.mjs';
export { findRegion, regionMetrics } from '../../../lib/content-region.mjs';
export { loadMap, typeOf, DEFAULT_MAP } from '../../../lib/map.mjs';
export { crossAudit, indexSite } from '../../../lib/cross.mjs';
export { validateLd } from '../../../lib/schema-validate.mjs';
export { loadWidths, widthOf, verdict as widthVerdict } from '../../../lib/title-width.mjs';
export { pageRow, listSitePages } from '../../../lib/page-row.mjs';

/** Analyse one page (same contract as the admin editor and the CLI). */
export const analyzePage = (html, options = {}) => entry.analyze(html, options);

/** Read the SEO fields that are actually in the markup. */
export const readFields = (html) => entry.readFields(html);

/** Patch head tags → { html, changes }. */
export const patchHtml = (html, fields) => entry.patchHtml(html, fields);

/** Same thing, but returns only the HTML string (the common case). */
export const applyFields = (html, fields) => entry.patchHtml(html, fields).html;

/** Arabic normalisation + phrase matching (used by the checks). */
export const arabic = {
  normalize: ar.normalize,
  countPhrase: ar.countPhrase,
  density: ar.density,
  checks: ar.arabicChecks,
};

/** Site-wide audit (duplicates, orphans, thin content, noindex, sitemap coverage…). */
export { crossAudit as auditSite } from '../../../lib/cross.mjs';

export const version = '0.1.0';

export default {
  analyzePage, readFields, patchHtml, applyFields, arabic, version,
};
