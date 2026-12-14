/**
 * Pure HTML/field helpers.
 *
 * These read the markup — they analyse nothing. They lived in `engine/entry.js`, which also built
 * the vendor assessors; they were split out so the browser bundle and the server can read a page's
 * head without dragging an assessment engine along.
 *
 * No third-party dependency, no `require` of any kind.
 */

/** Visible text of an HTML fragment: tags, scripts, styles and entities removed. */
function stripToText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Measure a title in pixels — only possible in a browser, because the width depends on the font the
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

module.exports = { stripToText, pickMeta, contentRoot, measureTitleWidth };
