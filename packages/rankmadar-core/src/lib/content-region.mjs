/**
 * Where the content is — resolved from the site map, with a measured fallback.
 *
 * Every template hides its article in a different element. Hard-coding `main`
 * worked for this site and would fail on the next one. Rules:
 *   1. try the selectors in rankmadar.map.json (content.region + fallbacks)
 *   2. accept a candidate only if it holds real visible text
 *   3. otherwise take the element that holds the most visible text
 */
import { htmlToText, countWords, measure } from './render-text.mjs';

const DEFAULT_CHAIN = ['main', '[role="main"]', '#content', '.content', 'article', '.post', '.entry-content'];

/** Minimal selector support: tag, #id, .class, [attr="v"], and tag#id / tag.class. */
function selectorToRegex(sel) {
  const s = String(sel).trim();
  const attr = s.match(/^\[([a-z-]+)(?:=["']?([^"\]]+)["']?)?\]$/i);
  if (attr) return new RegExp('<' + '[a-z]+\\b(?=[^>]*\\b' + attr[1] + '(?:=["\']?' + (attr[2] || '') + '["\']?))[^>]*>([\\s\\S]*?)<\\/[a-z]+>', 'i');
  const tagId = s.match(/^([a-z0-9]+)?#([\w-]+)$/i);
  if (tagId) return new RegExp('<' + (tagId[1] || '[a-z]+') + '\\b[^>]*\\bid=["\']' + tagId[2] + '["\'][^>]*>([\\s\\S]*?)<\\/' + (tagId[1] || '[a-z]+') + '>', 'i');
  const tagCls = s.match(/^([a-z0-9]+)?\.([\w-]+)$/i);
  if (tagCls) return new RegExp('<' + (tagCls[1] || '[a-z]+') + '\\b[^>]*\\bclass=["\'][^"\']*\\b' + tagCls[2] + '\\b[^"\']*["\'][^>]*>([\\s\\S]*?)<\\/' + (tagCls[1] || '[a-z]+') + '>', 'i');
  if (/^[a-z0-9]+$/i.test(s)) return new RegExp('<' + s + '\\b[^>]*>([\\s\\S]*?)<\\/' + s + '>', 'i');
  return null;
}

export function findRegion(html, map, opts = {}) {
  const minWords = Number(opts.minWords) || 60;
  const chain = [];
  const configured = map && map.content && map.content.region;
  if (configured) chain.push(configured);
  for (const s of DEFAULT_CHAIN) if (!chain.includes(s)) chain.push(s);

  for (const sel of chain) {
    const re = selectorToRegex(sel);
    if (!re) continue;
    const m = String(html).match(re);
    if (!m) continue;
    const inner = m[1];
    const words = countWords(htmlToText(inner));
    if (words >= minWords) {
      return { selector: sel, html: inner, words, source: sel === configured ? 'map' : 'fallback' };
    }
  }

  // measured fallback: the deepest element that carries the most visible text
  const candidates = [...String(html).matchAll(/<(section|div|article|td)\b[^>]*>([\s\S]{400,20000}?)<\/\1>/gi)]
    .map((m) => ({ tag: m[1], html: m[2], words: countWords(htmlToText(m[2])) }))
    .sort((a, b) => b.words - a.words);
  if (candidates.length) {
    return { selector: 'auto:' + candidates[0].tag, html: candidates[0].html, words: candidates[0].words, source: 'auto' };
  }
  return { selector: 'body', html: html, words: countWords(htmlToText(html)), source: 'body' };
}

export function regionMetrics(html, map) {
  const region = findRegion(html, map);
  const m = measure(region.html);
  return Object.assign({}, m, { region: region.selector, source: region.source, regionHtml: region.html });
}

export default { findRegion, regionMetrics, selectorToRegex };
