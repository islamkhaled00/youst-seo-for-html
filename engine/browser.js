/**
 * Browser bundle entry — `npm run build` → dist/youst-engine.js → window.Youst.
 *
 * What ships in the bundle: the helpers that need no analysis engine — head-tag reading and
 * writing, the content root, localisation, Arabic text handling and pixel measurement of a title.
 *
 * What does NOT ship: an assessment engine. The only analyser in the product is the independent
 * Rust/WASM component, which the server loads (it needs `fs` and a compiled artifact) and the
 * editor calls over `POST /api/v1/websites/:wid/pages/:pid/analysis`. Compiling a second analyser
 * into the browser was exactly what the removed vendor bundle did; keeping that shape would mean
 * two engines and two sets of numbers.
 *
 * `analyze` therefore refuses with a message naming the supported path instead of silently
 * returning an empty assessment. Every existing caller already catches analysis errors (the admin
 * toasts it, the demo page prints it, the overlay's promise chain drops the lights), so the UI
 * degrades honestly instead of pretending the page passed.
 */
const patch = require('../packages/youst-core/src/engine/patch.js');
const i18n = require('../packages/youst-core/src/engine/i18n.js');
const ar = require('../packages/youst-core/src/engine/ar.js');
const html = require('../packages/youst-core/src/engine/html.js');

function analyze() {
  throw new Error(
    'client-side analysis was retired with the vendor engine — analysis runs on the server: '
    + 'POST /api/v1/websites/:wid/pages/:pid/analysis (or `youst analyze`)',
  );
}

const api = {
  analyze,
  stripToText: html.stripToText,
  pickMeta: html.pickMeta,
  contentRoot: html.contentRoot,
  measureTitleWidth: html.measureTitleWidth,
  patchHtml: patch.patchHtml,
  readFields: patch.readFields,
  translateText: i18n.translateText,
  localize: i18n.localize,
  i18nCoverage: i18n.coverage,
  hintFor: i18n.hintFor,
  ar: {
    normalize: ar.normalize,
    countPhrase: ar.countPhrase,
    density: ar.density,
    arabicChecks: ar.arabicChecks,
    estimateWidthPx: ar.estimateWidthPx,
  },
};

if (typeof window !== 'undefined') { window.Youst = api; window.YoustEngine = api; }
if (typeof module !== 'undefined' && module.exports) module.exports = api;
