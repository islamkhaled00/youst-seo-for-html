/**
 * Pure HTML/field helpers.
 *
 * These read the markup — they analyse nothing. They lived in `engine/entry.js`, which also built
 * the vendor assessors; they were split out so the browser bundle and the server can read a page's
 * head without dragging an assessment engine along.
 *
 * No third-party dependency, no `require` of any kind.
 */

/**
 * The tags whose close marks a paragraph boundary. A region (the unit the keyphrase distribution
 * verdict counts) is a line, so these must become newlines — see `stripToText` below.
 */
const BLOCK_END = /<\/(?:p|div|li|ul|ol|h[1-6]|section|article|aside|header|footer|main|nav|blockquote|pre|table|thead|tbody|tfoot|tr|td|th|figure|figcaption|form|fieldset|dl|dt|dd|address|details|summary)\s*>/gi;

/**
 * Visible text of an HTML fragment: tags, scripts, styles and entities removed.
 *
 * Block-level boundaries are kept as newlines and never collapsed into spaces. The keyphrase
 * distribution verdict counts *regions* (the Rust `regions()` splits on '\n'), so flattening a
 * page to a single line makes every page `not_applicable`, silently dropping a 2.0-weight
 * assessment from the score and inflating it. Whitespace *inside* a line is still collapsed.
 */
function stripToText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(BLOCK_END, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Nominal per-character widths, in pixels, at the result-list font.
 *
 * These are the two constants the Rust component uses (`width_px` in
 * `rust/rankmadar-keyphrase-distribution/src/content.rs`): 6.6px for an Arabic-block character
 * (U+0600–U+06FF) and 7.2px for anything else. Keeping the numbers here and there identical is
 * what lets the JS estimate and the Rust `title` row agree about the same title.
 */
const ARABIC_PX_PER_CHAR = 6.6;
const LATIN_PX_PER_CHAR = 7.2;

/**
 * Title width as a nominal estimate — the width the search result would truncate at, computed
 * without a browser.
 *
 * This mirrors `width_px` in the Rust component character for character, so the independent
 * analysis (which runs in Node, where there is no canvas) and the Rust `title` assessment produce
 * the same pixel count for the same string. It is an ESTIMATE: the real width depends on the font
 * the visitor actually has. At an equal character count an Arabic title measures narrower than a
 * Latin one (6.6px vs 7.2px per character), so Arabic titles fit more characters in the same
 * result width — that relationship is a property of the estimator, not a per-title accident.
 */
function estimateTitleWidth(text) {
  let total = 0;
  for (const ch of String(text == null ? '' : text)) {
    const cp = ch.codePointAt(0);
    total += cp >= 0x0600 && cp <= 0x06ff ? ARABIC_PX_PER_CHAR : LATIN_PX_PER_CHAR;
  }
  return Math.round(total);
}

/** Measure a title in pixels — only possible in a browser, because the width depends on the font the
 * visitor actually has. Outside a browser this returns null and the caller must show "needs a
 * browser" instead of inventing a verdict.
 */
function measureTitleWidth(text, font) {
  if (!text) return 0;
  if (typeof document === 'undefined') return null;
  const ADMIN_FONT = '20px "Open Sans", "Segoe UI", Arial, sans-serif';
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.font = font || ADMIN_FONT;
    return Math.ceil(ctx.measureText(text).width);
  } catch (e) {
    return null;
  }
}

/** The head fields that are actually in the markup. */
function pickMeta(html) {
  const get = (re) => { const m = String(html).match(re); return m ? m[1].trim() : ''; };
  return {
    title: get(/<title[^>]*>([\s\S]*?)<\/title>/i),
    description: get(/<meta\s+[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i) ||
                 get(/<meta\s+[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i),
    canonical: get(/<link\s+[^>]*rel=["']canonical["'][^>]*href=["']([^"']*)["']/i),
    robots: get(/<meta\s+[^>]*name=["']robots["'][^>]*content=["']([^"']*)["']/i),
    keywords: get(/<meta\s+[^>]*name=["']keywords["'][^>]*content=["']([^"']*)["']/i),
  };
}

/** The analysable content root: <main> when there is one, otherwise the body without script/style. */
function contentRoot(html) {
  const s = String(html);
  const body = s.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  let inner = body ? body[1] : s;
  inner = inner.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const main = inner.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  return main ? main[1] : inner;
}

module.exports = { stripToText, pickMeta, contentRoot, measureTitleWidth, estimateTitleWidth };
