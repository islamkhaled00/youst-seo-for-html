/**
 * What a crawler (and a reader) actually sees.
 *
 * Counting words from raw HTML is wrong in both directions: it includes content
 * hidden with `hidden` / `display:none` / `aria-hidden`, and it misses text that
 * the browser generates (list markers, details summaries). On this site the gap
 * was measured at +26 % (396 raw vs 499 rendered words on one page).
 *
 * This module answers three questions separately, so no number is ambiguous:
 *   words        — visible words inside the content region
 *   wordsRaw     — every text node in the region, hidden included
 *   hiddenWords  — the difference (how much the page tries to hide)
 */
import { normalize } from '../engine/ar.js';

const KILL = /<(script|style|noscript|template|svg|iframe|object|canvas)\b[\s\S]*?<\/\1>/gi;
const CHROME = 'header, nav, footer, aside, [data-ignore-seo], [role="banner"], [role="navigation"], [role="contentinfo"]';
// The element names from CHROME, as one regex. A heading inside <header>/<nav>/<footer> is chrome,
// not page structure: `headingOutline` drops exactly these blocks so it never reports the site's
// navigation titles as the page's outline (the same set `htmlToText` removes from the text).
const CHROME_TAGS = CHROME.split(',')
  .map((x) => x.trim().replace(/^\[|\]$/g, ''))
  .filter((x) => /^[a-z]+$/.test(x))
  .join('|');
const CHROME_BLOCK = new RegExp('<(' + CHROME_TAGS + ')\\b[^>]*>[\\s\\S]*?<\\/\\1>', 'gi');

export function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

/** Tokens that carry meaning: letters/digits, Arabic diacritics already normalised away. */
export function countWords(text) {
  const t = normalize(text);
  if (!t) return 0;
  return t.split(' ').filter((w) => /\p{L}|\p{N}/u.test(w)).length;
}

/**
 * Remove the nodes the browser would not paint. Done with regexes on purpose:
 * this has to run on 8,000 files without a DOM, and the patterns below cover
 * every way static HTML hides text.
 */
export function stripHidden(html) {
  let out = String(html).replace(KILL, ' ');
  // hidden attribute — must be a standalone attribute, not `aria-hidden`
  out = out.replace(/<([a-z]+)\b[^>]*\shidden(?=[\s>])[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  // NOTE: aria-hidden="true" is NOT stripped — it hides from assistive tech, not from the screen,
  // so those words are still rendered and still counted by crawlers.
  // inline display:none / visibility:hidden
  out = out.replace(/<([a-z]+)\b[^>]*style=["'][^"']*(display\s*:\s*none|visibility\s*:\s*hidden)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi, ' ');
  // closed <details> content is not rendered until opened
  out = out.replace(/<details\b(?![^>]*\bopen\b)[^>]*>[\s\S]*?<\/details>/gi, ' ');
  // form controls: their text is widget text, not page content
  out = out.replace(/<select\b[\s\S]*?<\/select>/gi, ' ').replace(/<option\b[\s\S]*?<\/option>/gi, ' ');
  // utility classes used by every CSS framework to hide from the screen
  out = out.replace(/<([a-z]+)\b[^>]*class=["'][^"']*\b(sr-only|visually-hidden|screen-reader-text|d-none|hidden|is-hidden)\b[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi, ' ');
  return out;
}

/** Drop structural chrome (header/nav/footer/aside) — the blocks a reader skips. */
export function dropChrome(html) {
  return String(html).replace(CHROME_BLOCK, ' ');
}

export function htmlToText(html, opts = {}) {
  let s = opts.keepHidden ? String(html).replace(KILL, ' ') : stripHidden(html);
  // structural chrome, when the region itself still contains it
  if (opts.dropChrome !== false) s = dropChrome(s);
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s.replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

/** Visible vs raw metrics for a content region. */
export function measure(html, opts = {}) {
  const raw = htmlToText(html, Object.assign({}, opts, { keepHidden: true }));
  const visible = htmlToText(html, opts);
  return {
    words: countWords(visible),
    wordsRaw: countWords(raw),
    hiddenWords: Math.max(0, countWords(raw) - countWords(visible)),
    characters: visible.length,
    hiddenRatio: countWords(raw) ? +(Math.max(0, countWords(raw) - countWords(visible)) / countWords(raw)).toFixed(3) : 0,
  };
}

/**
 * Whole-page visible words (chrome included) — the closest file-only proxy for what
 * a crawler indexes. `measure()` above answers the narrower Yoast question
 * ("how much content"), this answers "how much text is on the page".
 */
export function measurePage(html) {
  const visible = htmlToText(html, { dropChrome: false });
  return { pageWords: countWords(visible), pageCharacters: visible.length };
}

export default { measure, htmlToText, stripHidden, dropChrome, countWords, decodeEntities };
