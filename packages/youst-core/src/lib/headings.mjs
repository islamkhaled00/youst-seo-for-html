/**
 * The heading outline: page structure that the text cannot carry.
 *
 * `htmlToText` flattens `<h1>Title</h1>` into a line of text, so a page analysed from its text
 * looks like a page with no headings at all — and the structure assessment says `h1: missing` on a
 * page that has exactly one H1. That false finding was produced by our own import path (scan wrote
 * the text and never the outline), not by the site. This module owns both halves of the fix:
 *
 *   headingOutline(html)      HTML → `[{ level, text }]` in DOCUMENT ORDER (the stored shape)
 *   normaliseHeadings(input)  any accepted input → the stored shape
 *   headingLines(headings)    the stored shape → the analyzer's `'# Title' / '## Sub'` strings
 *   headingText(headings)     the stored shape → plain text for keyphrase-in-headings
 *
 * The stored shape is the source of truth; the analyzer's string form is derived from it, so the
 * CLI, the API and the bulk runner hand the engine exactly the same input.
 */
import { stripHidden, decodeEntities, dropChrome } from './render-text.mjs';

/** Bounds, so a pathological page cannot grow a record without limit. */
export const MAX_HEADINGS = 200;
export const MAX_HEADING_LEN = 300;

/**
 * The heading outline of one document, in document order.
 *
 * Extracted from the same region the analysed text comes from: hidden nodes are dropped
 * (`stripHidden`), structural chrome — header / nav / footer / aside — is dropped, tags are
 * stripped and entities decoded. A heading inside the site's navigation is chrome, not the page's
 * outline, which is why it must be dropped here too rather than only from the text.
 *
 * An empty heading (`<h2></h2>`) is KEPT with `text: ''`: the structure assessment counts empty
 * headings, and an empty heading is a real defect of the page, not a parse artefact.
 * Headings written without a closing tag are not guessed at: HTML5 browsers auto-close them, so a
 * page that relies on that has no headings as far as the markup says — and no heading is invented.
 */
export function headingOutline(html) {
  const s = dropChrome(stripHidden(html));
  const out = [];
  const re = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    out.push({ level: Number(m[1]), text });
  }
  return out;
}

/**
 * Canonical heading outline from whatever a caller supplied.
 *
 * Accepted: `[{level, text}]` (the stored shape), `[{tag: 'h2', text}]`, and the analyzer's own
 * string form (`'## Title'`, `'h2:Title'`) — the editor sends the strings, the scanner stores the
 * objects, and every adapter must persist the same thing. A bare string is level 1: a heading with
 * no level marker is still a heading, and claiming otherwise would turn a missing H1 into a pass.
 */
export function normaliseHeadings(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  for (const item of input) {
    let level = 1, text = '';
    if (typeof item === 'string') {
      if (!item.trim()) continue;                       // an empty string is not a heading at all
      const hashes = /^\s*(#{1,6})\s+([\s\S]*)$/.exec(item);
      const tagged = hashes ? null : /^\s*h([1-6])\s*:\s*([\s\S]*)$/i.exec(item);
      level = hashes ? hashes[1].length : tagged ? Number(tagged[1]) : 1;
      text = (hashes ? hashes[2] : tagged ? tagged[2] : item).trim();
    } else if (item && typeof item === 'object') {
      const raw = item.level != null ? item.level : String(item.tag || '').replace(/[^1-6]/g, '');
      level = Number(raw) || 1;
      // An object with `text: ''` is a real, empty heading (`<h2></h2>`) and is kept: the structure
      // assessment counts empty headings, so dropping it here would hide the page's defect.
      text = String(item.text == null ? '' : item.text).trim();
    } else continue;
    if (level < 1 || level > 6) continue;
    out.push({
      level,
      text: text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').replace(/\s+/g, ' ').slice(0, MAX_HEADING_LEN),
    });
    if (out.length >= MAX_HEADINGS) break;
  }
  return out;
}

/**
 * The analyzer's heading input: `'# Title'`, `'## Sub'`, … — the format `independent-analysis`
 * and the Rust component read (an H1 is an entry starting with `"# "`, an empty heading is one
 * whose text after the marker is empty).
 */
export function headingLines(headings) {
  return normaliseHeadings(headings).map((h) => '#'.repeat(h.level) + ' ' + h.text);
}

/** Heading texts only — the plain string the keyphrase-in-headings verdict searches. */
export function headingText(headings) {
  return normaliseHeadings(headings).map((h) => h.text).filter(Boolean).join(' ');
}

export default { headingOutline, normaliseHeadings, headingLines, headingText, MAX_HEADINGS, MAX_HEADING_LEN };
