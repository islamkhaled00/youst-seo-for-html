/**
 * Engine performance shims.
 *
 * Yoast re-runs `transliterate()` / `transliterateWPstyle()` / `addWordboundary()` for every
 * (sentence × keyphrase word form) pair. With Arabic morphology one keyphrase word expands to
 * ~40 forms, so a 700-word page calls those pure functions ~4,400 times per keyphrase word and
 * a single analysis took 15.6s (measured on factories/abco-united-for-plastic-packaging).
 *
 * These functions are pure: same input string → same output. Memoising them changes no result,
 * only how often the mapping tables are rebuilt. Measured effect: see docs/evidence.
 *
 * The shim is installed by engine/entry.js before any analysis runs.
 */
const transliterateModule = require('yoastseo/build/languageProcessing/helpers/transliterate/transliterate');
const transliterateWPModule = require('yoastseo/build/languageProcessing/helpers/transliterate/transliterateWPstyle');
const addWordboundaryModule = require('yoastseo/build/languageProcessing/helpers/word/addWordboundary');
// Note: memoising the Arabic stemmer / word-form builder was measured slower in a 40-page batch
// (1.49s/page with the stem cache vs 1.19s/page without), so it is deliberately not wrapped.

let installed = false;

function memo(fn, limit = 50000) {
  const cache = new Map();
  return function memoized(a, b, c) {
    const key = a + '\u0000' + b + '\u0000' + c;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const value = fn(a, b, c);
    if (cache.size >= limit) cache.clear();
    cache.set(key, value);
    return value;
  };
}

function wrap(moduleObject, limit) {
  if (!moduleObject || typeof moduleObject.default !== 'function' || moduleObject.default.__youstMemo) return false;
  const wrapped = memo(moduleObject.default, limit);
  wrapped.__youstMemo = true;
  moduleObject.default = wrapped;
  return true;
}

function install() {
  if (installed) return { installed: true, already: true };
  const results = [
    wrap(transliterateModule, 50000),
    wrap(transliterateWPModule, 50000),
    wrap(addWordboundaryModule, 50000),
  ];
  installed = true;
  return { installed: true, wrapped: results.filter(Boolean).length };
}

module.exports = { install, memo };
