/**
 * STUDIO-2 — content publishing: the single place that writes a page's body.
 *
 * `docs/STUDIO-CONTRACTS.md` §1 is the specification. Ten rules, all enforced here or in the route
 * that calls this module:
 *
 *   1. region, never the document — see `resolveRegion()`: an explicit `data-rm-region="<name>"`
 *      wrapper, else the site's configured selector, else a refusal. There is no "biggest element"
 *      fallback and no empty-editable guess: `lib/content-region.mjs` (the analyser) is allowed to
 *      guess where the text is; a writer is not.
 *   2. validate before writing — `planPublish()` re-parses the produced document, requires the region
 *      to exist exactly once, compares the prefix AND suffix bytes with the original and re-sanitises
 *      the body to prove the sanitiser is idempotent for it. A failed validation returns a refusal
 *      and no file is opened for writing.
 *   3. allowlist sanitiser — `sanitizeRegionHtml()`, applied to the incoming body and again to the
 *      produced region (the "way out").
 *   4. atomic write — `writeFileAtomic()`: `<file>.rm-tmp-<pid>` in the same directory, `fsync`,
 *      then `rename` over the original. A crash leaves either the old file or the new one.
 *   5. versioned backups — `writeVersionedBackup()`: `.bak/<sha256>-<iso>.html` next to the file,
 *      never overwritten, plus the legacy `<file>.bak` the earlier save path already produced.
 *   6. optimistic concurrency — `ifMatch` is the file's own revision (`sha256:<hex>` of its bytes);
 *      a mismatch is a refusal with the current revision, and nothing is written.
 *   7. audit + revision — the route records `{actor, site, page, file, region, bytes, backup,
 *      revision, timestamp}` in the store as a revision (json, sqlite and postgres all persist the
 *      revision's JSON, so the audit travels with it).
 *   8. authorisation — the route walks session → role → tenant → site membership → page→site →
 *      realpath-inside-root; the path primitives are `resolveInsideRoot()`/`safeRelativePath()` from
 *      `packages/rankmadar-images/src/security.mjs`, reused rather than re-implemented.
 *   9. non-writable integrations — `writabilityOf()` maps nextjs/ssr/ssg/cms to a 501 with a
 *      `mechanism` naming what to use instead. Nothing is ever claimed as published.
 *  10. response — `{written, revision, backup, region, bytesBefore, bytesAfter,
 *      unchangedOutsideRegion}`.
 *
 * Byte fidelity: the document is spliced as BYTES (prefix buffer + sanitised body + suffix buffer),
 * so a file with a BOM, CRLF line endings or Arabic text outside the region comes back identical
 * outside the region. Character offsets from the parser are converted to byte offsets with
 * `Buffer.byteLength` before any splice.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isSafeUrl } from '../packages/rankmadar-auth/src/sanitize.mjs';
import { resolveInsideRoot } from '../packages/rankmadar-images/src/security.mjs';

/* ------------------------------------------------------------------ the allowlist ---- */

/**
 * Rule 3. The elements a page body may contain, each with the ONLY attributes it may carry.
 * Anything not listed is removed: an element that is not here is unwrapped (its children are kept)
 * unless it is in DROP_WITH_CONTENT, in which case the whole subtree goes. `<script>`, `<style>`,
 * every `on*` handler, `javascript:`, `vbscript:` and `data:` (except the four image types) can
 * therefore not appear in the output — they are not "cleaned", they are not representable.
 *
 * `table/thead/tbody/tr/th/td` keep no attributes on purpose: the contract lists none, and
 * `colspan`/`rowspan`/`style` on a cell are exactly how a body smuggles layout back in.
 */
export const ALLOWED = Object.freeze({
  h1: [], h2: [], h3: [], h4: [], h5: [], h6: [],
  p: [], ul: [], ol: [], li: [], strong: [], em: [], u: [], s: [],
  a: ['href', 'rel', 'target', 'title'],
  img: ['src', 'alt', 'title', 'width', 'height'],
  figure: [], figcaption: [], blockquote: [],
  table: [], thead: [], tbody: [], tr: [], th: [], td: [],
  br: [], hr: [], code: [], pre: [],
});

/** Elements that never have content. Emitted as `<br>`, `<hr>`, `<img …>`. */
export const VOID = Object.freeze(new Set(['br', 'hr', 'img']));

/**
 * Elements whose CONTENT is not markup (so the tokeniser must not parse tags inside them).
 * All of them are also dropped with their content, which is what makes `<script>` a removal rather
 * than a text leak.
 */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'plaintext', 'noscript']);

/**
 * Dropped together with everything inside them. Two different reasons, one list:
 *   • active/passive content that must not survive even as text: script, style, iframe, object,
 *     embed, svg (an SVG is a document with script hooks, not an image), form controls;
 *   • document furniture that cannot be a body region: head, title, link, meta, base.
 * Benign unknown wrappers (`div`, `span`, `section`, `font`, …) are unwrapped instead, so a
 * customer's markup shape does not silently lose a paragraph.
 */
const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed', 'applet', 'svg', 'math',
  'form', 'select', 'option', 'optgroup', 'textarea', 'button', 'input', 'label', 'fieldset',
  'link', 'meta', 'base', 'title', 'head', 'html', 'canvas', 'audio', 'video', 'source', 'track',
  'map', 'area', 'dialog', 'slot', 'frame', 'frameset', 'noframes', 'marquee', 'blink',
]);

/** A region must be an element inside the document, never the document itself. */
const DOCUMENT_TAGS = new Set(['html', 'head', 'body']);

/* ------------------------------------------------------------------ tokeniser ---- */

const NAME_START = /^<([a-zA-Z][a-zA-Z0-9:-]*)/;
const NAME_CLOSE = /^<\/([a-zA-Z][a-zA-Z0-9:-]*)/;

/** Index just past the `>` that closes the tag starting at `from`, honouring quoted values. */
function tagEnd(html, from) {
  let quote = '';
  for (let i = from + 1; i < html.length; i++) {
    const c = html[i];
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '>') return i + 1;
  }
  return -1;
}

/** `class="a b" href=/x` → Map(name → {name, value}). Values are decoded only on use. */
function parseAttributes(tagText) {
  const attrs = new Map();
  const body = tagText.replace(/^<[a-zA-Z][^\s/>]*/, '').replace(/\/?>$/, '');
  const re = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(body))) {
    const name = m[1].toLowerCase();
    const value = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '';
    if (!attrs.has(name)) attrs.set(name, { name, value });
  }
  return attrs;
}

/**
 * Flat token stream with byte-independent character offsets:
 *   open {name, attrs, start, end, selfClosing} | close {name, start, end}
 *   text {start, end} | raw {name, start, end} | comment | decl
 * Comments and declarations are tokens so the sanitiser can drop them and the region finder can
 * ignore them (a `<!-- <div> -->` must not open an element).
 */
function tokens(html) {
  const out = [];
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { if (i < n) out.push({ type: 'text', start: i, end: n }); break; }
    if (lt > i) out.push({ type: 'text', start: i, end: lt });

    if (html.startsWith('<!--', lt)) {
      const close = html.indexOf('-->', lt + 4);
      const end = close < 0 ? n : close + 3;
      out.push({ type: 'comment', start: lt, end });
      i = end; continue;
    }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      const end = tagEnd(html, lt);
      const stop = end < 0 ? n : end;
      out.push({ type: 'decl', start: lt, end: stop });
      i = stop; continue;
    }
    const close = NAME_CLOSE.exec(html.slice(lt, lt + 64));
    if (close) {
      const end = tagEnd(html, lt);
      const stop = end < 0 ? n : end;
      out.push({ type: 'close', name: close[1].toLowerCase(), start: lt, end: stop });
      i = stop; continue;
    }
    const open = NAME_START.exec(html.slice(lt, lt + 64));
    if (!open) {
      // A bare '<' that starts no tag: text, not markup.
      out.push({ type: 'text', start: lt, end: lt + 1 });
      i = lt + 1; continue;
    }
    const end = tagEnd(html, lt);
    if (end < 0) { out.push({ type: 'text', start: lt, end: n }); break; }
    const name = open[1].toLowerCase();
    const text = html.slice(lt, end);
    const selfClosing = /\/\s*>$/.test(text) || VOID.has(name);
    out.push({ type: 'open', name, attrs: parseAttributes(text), start: lt, end, selfClosing });
    i = end;
    if (RAW_TEXT.has(name) && !selfClosing) {
      const closer = new RegExp('</' + name + '\\s*>', 'i').exec(html.slice(i));
      const closeStart = closer ? i + closer.index : n;
      if (closeStart > i) out.push({ type: 'raw', name, start: i, end: closeStart });
      if (closer) {
        const closeEnd = closeStart + closer[0].length;
        out.push({ type: 'close', name, start: closeStart, end: closeEnd });
        i = closeEnd;
      } else i = n;
    }
  }
  return out;
}

/**
 * Every element of the document with the offsets a byte-exact splice needs.
 * `contentStart`/`contentEnd` bracket the INNER html; `openStart`/`closeEnd` bracket the whole
 * element. An unmatched close tag is ignored; an unclosed open element runs to the end of the file
 * (`closed: false`) and is never chosen as a write target.
 */
export function elements(html) {
  const toks = tokens(html);
  const found = [];
  const stack = [];
  for (const t of toks) {
    if (t.type === 'open') {
      if (t.selfClosing) {
        found.push({ name: t.name, attrs: t.attrs, openStart: t.start, openEnd: t.end, contentStart: t.end, contentEnd: t.end, closeEnd: t.end, selfClosing: true, closed: true });
        continue;
      }
      stack.push({ name: t.name, attrs: t.attrs, openStart: t.start, openEnd: t.end, selfClosing: false });
      continue;
    }
    if (t.type !== 'close') continue;
    let k = -1;
    for (let j = stack.length - 1; j >= 0; j--) if (stack[j].name === t.name) { k = j; break; }
    if (k < 0) continue;                                  // stray close tag
    const [open] = stack.splice(k, stack.length - k);       // implicitly closes the inner ones
    found.push(Object.assign({}, open, { contentStart: open.openEnd, contentEnd: t.start, closeEnd: t.end, closed: true }));
  }
  for (const open of stack) {
    found.push(Object.assign({}, open, { contentStart: open.openEnd, contentEnd: html.length, closeEnd: html.length, closed: false }));
  }
  return found.sort((a, b) => a.openStart - b.openStart);
}

/* ------------------------------------------------------------------ sanitiser ---- */

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', tab: '\t', newline: '\n', colon: ':', sol: '/', lpar: '(', rpar: ')' };

/** Decode the entity forms that can hide a scheme (`&#106;avascript:`, `java&Tab;script:`). */
function decodeEntities(value) {
  return String(value == null ? '' : value)
    .replace(/&#x([0-9a-f]+);?/gi, (m, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    })
    .replace(/&#(\d+);?/g, (m, dec) => {
      const n = Number(dec);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    })
    .replace(/&([a-z]+);/gi, (m, name) => (NAMED[name.toLowerCase()] !== undefined ? NAMED[name.toLowerCase()] : m));
}

function escapeText(text) {
  // Only '<' can start markup. '>' and '&' are left alone so an existing `&amp;` stays one entity
  // and a second pass is a no-op (idempotence is a contract requirement, not a nicety).
  return String(text).replace(/</g, '&lt;');
}

function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** True when a URL may survive in `href`/`src`. `data:` is image-only, and only four types. */
export function isSafeLink(raw, key = 'href') {
  const value = String(raw == null ? '' : raw).trim();
  if (!value) return false;
  // What the browser would see: entities decoded, control characters and spaces removed, lowercased.
  const probe = decodeEntities(value).replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
  if (probe.startsWith('javascript:') || probe.startsWith('vbscript:')) return false;
  if (probe.startsWith('data:')) {
    return key === 'src' && /^data:image\/(png|jpeg|webp|avif)[;,]/i.test(decodeEntities(value).replace(/[\u0000-\u0020\u007f]+/g, ''));
  }
  if (probe.startsWith('file:') || probe.startsWith('blob:') || probe.startsWith('filesystem:')) return false;
  if (value.startsWith('#') || value.startsWith('?')) return true;      // in-page reference
  if (value.startsWith('//')) return true;                             // protocol-relative, not a scheme
  return isSafeUrl(value, { allowRelative: true });
}

function cleanAttributes(name, attrs) {
  const allow = ALLOWED[name] || [];
  const kept = new Map();
  for (const key of allow) {
    if (!attrs.has(key) || kept.has(key)) continue;
    const raw = attrs.get(key).value;
    let value = decodeEntities(raw);
    if (key === 'href' || key === 'src') {
      if (!isSafeLink(raw, key)) continue;
    } else if (key === 'target') {
      value = value.trim().toLowerCase();
      if (value !== '_blank' && value !== '_self') continue;
    } else if (key === 'width' || key === 'height') {
      value = value.trim();
      if (!/^\d{1,4}$/.test(value) || Number(value) <= 0) continue;
    } else if (key === 'rel') {
      value = value.toLowerCase().split(/\s+/).filter((t) => REL_TOKENS.has(t)).join(' ');
      if (!value) continue;
    } else {
      value = value.trim();
    }
    kept.set(key, value);
  }
  // A new tab must not get a handle on the opener, whatever the caller sent.
  if (name === 'a' && kept.get('target') === '_blank') {
    const rel = new Set(String(kept.get('rel') || '').split(' ').filter(Boolean));
    rel.add('noopener'); rel.add('noreferrer');
    kept.set('rel', [...rel].sort().join(' '));
  }
  // Serialise in the allowlist's own order: the output does not depend on the input's attribute order.
  return allow.filter((k) => kept.has(k)).map((k) => ' ' + k + '="' + escapeAttr(kept.get(k)) + '"').join('');
}

const REL_TOKENS = new Set(['noopener', 'noreferrer', 'nofollow', 'ugc', 'sponsored', 'external', 'author', 'tag', 'bookmark', 'alternate', 'next', 'prev', 'help', 'license']);

/**
 * Rule 3, both directions. Allowlist in, allowlist out: an element that is not in ALLOWED cannot be
 * emitted, and an attribute that is not in its entry cannot be emitted. The function is a fixed
 * point by construction (its output contains only allowlisted tags, allowlisted attributes, decoded
 * text with no '<', and canonically ordered attributes), which is what `planPublish` asserts.
 */
export function sanitizeRegionHtml(input) {
  const html = String(input == null ? '' : input);
  const toks = tokens(html);
  const out = [];
  const open = [];                 // allowed elements waiting for their close
  const dropping = [];             // elements dropped with their whole subtree

  for (const t of toks) {
    if (dropping.length) {
      const top = dropping[dropping.length - 1];
      if (t.type === 'open' && t.name === top.name && !t.selfClosing) top.depth++;
      else if (t.type === 'close' && t.name === top.name) { top.depth--; if (top.depth <= 0) dropping.pop(); }
      continue;
    }
    if (t.type === 'text') { const text = html.slice(t.start, t.end); if (text) out.push(escapeText(text)); continue; }
    if (t.type === 'raw' || t.type === 'comment' || t.type === 'decl') continue;

    if (t.type === 'open') {
      if (DROP_WITH_CONTENT.has(t.name)) {
        if (!t.selfClosing) dropping.push({ name: t.name, depth: 1 });
        continue;
      }
      if (!Object.prototype.hasOwnProperty.call(ALLOWED, t.name)) continue;   // unwrap, keep children
      out.push('<' + t.name + cleanAttributes(t.name, t.attrs) + '>');
      if (VOID.has(t.name) || t.selfClosing) continue;
      open.push(t.name);
      continue;
    }

    // close
    if (!Object.prototype.hasOwnProperty.call(ALLOWED, t.name) || VOID.has(t.name)) continue;
    const k = open.lastIndexOf(t.name);
    if (k < 0) continue;                                  // close tag with no open: dropped
    for (let j = open.length - 1; j >= k; j--) out.push('</' + open[j] + '>');
    open.length = k;
  }
  for (let j = open.length - 1; j >= 0; j--) out.push('</' + open[j] + '>');
  return out.join('');
}

/* ------------------------------------------------------------------ region resolution ---- */

function attrValue(el, name) {
  const a = el && el.attrs && el.attrs.get(name);
  return a === undefined ? null : a.value;
}

/** `main`, `#content`, `.post`, `[data-rm-region]`, `[data-rm-region="main"]`, `main#x.y[…]`. */
function selectorMatcher(selector) {
  const s = String(selector || '').trim();
  if (!s || s.length > 200) return null;
  if (/[\s>+~,]/.test(s)) return null;                    // one compound selector only
  const m = /^([a-zA-Z][a-zA-Z0-9-]*)?((?:[#.][\w-]+|\[[^\]]*\])*)$/.exec(s);
  if (!m) return null;
  const tag = m[1] ? m[1].toLowerCase() : '';
  const parts = [...String(m[2] || '').matchAll(/([#.])([\w-]+)|\[([^\]=]+)(?:=\s*["']?([^"'\]]*)["']?)?\]/g)];
  if (!tag && !parts.length) return null;
  return (el) => {
    if (tag && el.name !== tag) return false;
    for (const p of parts) {
      if (p[1] === '#') { if (String(attrValue(el, 'id') || '') !== p[2]) return false; continue; }
      if (p[1] === '.') { if (!String(attrValue(el, 'class') || '').split(/\s+/).includes(p[2])) return false; continue; }
      const name = String(p[3]).toLowerCase();
      if (!el.attrs.has(name)) return false;
      const want = p[4];
      if (want !== undefined && want !== '' && String(attrValue(el, name)) !== want) return false;
    }
    return true;
  };
}

/**
 * Rule 1 — where may this file be written?
 *
 *   explicit `data-rm-region="<name>"` in the target file
 *     → the site's configured selector
 *       → refuse (`ENoRegionWritable`).
 *
 * Exactly one match is required at every step. More than one marked region with no name, or a name
 * that several elements carry, is a refusal: choosing one of them would be a guess about which
 * paragraph the author meant, and this write replaces real bytes.
 */
export function resolveRegion(html, { region = '', selector = '' } = {}) {
  const els = elements(html).filter((el) => el.closed && !el.selfClosing);
  const marked = els.filter((el) => el.attrs.has('data-rm-region'));
  const names = marked.map((el) => String(attrValue(el, 'data-rm-region') || '').trim());
  const want = String(region || '').trim();
  let hit = null;
  let source = '';

  if (want) {
    const hits = marked.filter((el, i) => names[i].toLowerCase() === want.toLowerCase());
    if (hits.length > 1) {
      return { ok: false, code: 'ENoRegionWritable', reason: `more than one element is marked data-rm-region="${want}" (${hits.length}); a region must be unique` };
    }
    if (hits.length === 1) { hit = hits[0]; source = 'data-rm-region'; }
    else if (marked.length) {
      return { ok: false, code: 'ENoRegionWritable', reason: `the file marks ${marked.length} region(s) (${names.map((n) => n || 'unnamed').join(', ')}) and none is named "${want}"` };
    }
  } else if (marked.length === 1) {
    hit = marked[0];
    source = 'data-rm-region';
  } else if (marked.length > 1) {
    return { ok: false, code: 'ENoRegionWritable', reason: `the file marks ${marked.length} regions; name the one to write with target.region` };
  }

  const configured = String(selector || '').trim();
  if (!hit && configured) {
    const matcher = selectorMatcher(configured);
    if (!matcher) {
      return { ok: false, code: 'ENoRegionWritable', reason: `the configured selector "${configured}" is not a single supported selector (tag, #id, .class or [attr="value"])` };
    }
    const hits = els.filter(matcher);
    if (hits.length !== 1) {
      return { ok: false, code: 'ENoRegionWritable', reason: `the configured selector "${configured}" matched ${hits.length} elements; a region must match exactly once` };
    }
    hit = hits[0];
    source = 'selector';
  }

  if (!hit) {
    return { ok: false, code: 'ENoRegionWritable', reason: 'no writable region: the file has no data-rm-region element and the site has no content-region selector configured' };
  }
  if (DOCUMENT_TAGS.has(hit.name)) {
    return { ok: false, code: 'ENoRegionWritable', reason: `<${hit.name}> is the document, not a region: mark the writable part with data-rm-region` };
  }

  const name = hit.attrs.has('data-rm-region')
    ? (String(attrValue(hit, 'data-rm-region')).trim() || hit.name)
    : (configured || hit.name);
  return {
    ok: true,
    name,
    tag: hit.name,
    source,
    selector: configured,
    openStart: hit.openStart,
    openEnd: hit.openEnd,
    contentStart: hit.contentStart,
    contentEnd: hit.contentEnd,
    closeEnd: hit.closeEnd,
    inner: html.slice(hit.contentStart, hit.contentEnd),
  };
}

/* ------------------------------------------------------------------ hashing / revisions ---- */

export function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** The file's own revision — the value `ifMatch` must equal. */
export function fileRevision(data) {
  return 'sha256:' + sha256(data);
}

/** Accept `sha256:<hex>`, `"sha256:<hex>"`, `W/"…"` and a bare 64-char hex digest. */
export function normaliseIfMatch(value) {
  let s = String(value == null ? '' : value).trim();
  if (!s) return '';
  s = s.replace(/^W\//i, '').replace(/^"+|"+$/g, '');
  if (/^sha256:/i.test(s)) s = s.slice(7);
  s = s.trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(s) ? 'sha256:' + s : s;
}

/* ------------------------------------------------------------------ planning (rule 2) ---- */

/**
 * Rule 2's assertions, on their own so they can be tested without a filesystem: given the original
 * document, a produced document and the sanitised body, is the produced document the contract's?
 *
 * It is exported because the validation is the part a reviewer wants to see fail: a guard that only
 * runs where the splice happens is a guard nobody can prove.
 */
export function validateProduced({ original, produced, body, region = '', selector = '' }) {
  const source = String(original == null ? '' : original);
  const next = String(produced == null ? '' : produced);
  const clean = String(body == null ? '' : body);

  const first = resolveRegion(source, { region, selector });
  if (!first.ok) return first;
  const again = resolveRegion(next, { region, selector });
  if (!again.ok) {
    return { ok: false, code: 'EVALID', reason: 'the produced document no longer has exactly one writable region: ' + again.reason };
  }
  if (again.tag !== first.tag || again.name !== first.name) {
    return { ok: false, code: 'EVALID', reason: `the produced document resolves a different region (<${again.tag}> "${again.name}") than the original (<${first.tag}> "${first.name}")` };
  }
  // Everything outside the region must be byte-identical to the original…
  const prefixOk = next.slice(0, again.contentStart) === source.slice(0, first.contentStart);
  const suffixOk = next.slice(again.contentEnd) === source.slice(first.contentEnd);
  if (!prefixOk || !suffixOk) {
    return { ok: false, code: 'EVALID', reason: `the write would change bytes outside the region (prefix ${prefixOk ? 'identical' : 'changed'}, suffix ${suffixOk ? 'identical' : 'changed'})` };
  }
  // …what is inside it must be exactly the sanitised body…
  if (next.slice(again.contentStart, again.contentEnd) !== clean) {
    return { ok: false, code: 'EVALID', reason: 'the region in the produced document is not the sanitised body (the markup around it shifted)' };
  }
  // Rule 3's "on the way out": the sanitiser applied to what is about to be written changes nothing.
  if (sanitizeRegionHtml(next.slice(again.contentStart, again.contentEnd)) !== clean) {
    return { ok: false, code: 'EVALID', reason: 'the produced region is not a fixed point of the sanitiser, so the file on disk would not be reproducible from the request' };
  }
  // …and the region element itself must not have moved.
  if (again.contentStart !== first.contentStart || again.contentEnd !== first.contentStart + clean.length) {
    return { ok: false, code: 'EVALID', reason: 'the region element itself moved; only its inner content may change' };
  }
  return { ok: true, region: first.name, regionTag: first.tag, regionSource: first.source, contentStart: again.contentStart, contentEnd: again.contentEnd, unchangedOutsideRegion: true };
}

/**
 * Produce the next file content for one region, and PROVE it is what the contract says.
 *
 * Returns `{ok:true, produced, region, bytesBefore, bytesAfter, unchangedOutsideRegion:true}` or a
 * refusal. Nothing is written here: validation happens on strings, and a refusal never reaches the
 * filesystem.
 */
export function planPublish({ original, body, region = '', selector = '' }) {
  const source = String(original == null ? '' : original);
  const first = resolveRegion(source, { region, selector });
  if (!first.ok) return first;

  // Rule 3, way in.
  const clean = sanitizeRegionHtml(body);
  // Rule 2: idempotence — the sanitiser must be a fixed point for this body, not just run once.
  const twice = sanitizeRegionHtml(clean);
  if (twice !== clean) {
    return { ok: false, code: 'EVALID', reason: 'the sanitiser is not idempotent for this body: a second pass changed it, so the stored bytes could not be reproduced' };
  }

  // Splice on BYTES so multibyte text (Arabic, emoji) before and after the region is untouched.
  const prefixBytes = Buffer.from(source.slice(0, first.contentStart), 'utf8');
  const suffixBytes = Buffer.from(source.slice(first.contentEnd), 'utf8');
  const bodyBytes = Buffer.from(clean, 'utf8');
  const producedBuffer = Buffer.concat([prefixBytes, bodyBytes, suffixBytes]);
  const produced = producedBuffer.toString('utf8');

  // Rule 2, way out: re-parse and compare (see validateProduced).
  const check = validateProduced({ original: source, produced, body: clean, region, selector });
  if (!check.ok) return check;

  return {
    ok: true,
    produced,
    producedBuffer,
    region: first.name,
    regionTag: first.tag,
    regionSource: first.source,
    regionContent: clean,
    bytesBefore: Buffer.byteLength(source, 'utf8'),
    bytesAfter: producedBuffer.length,
    regionBytesBefore: Buffer.byteLength(first.inner, 'utf8'),
    regionBytesAfter: bodyBytes.length,
    unchangedOutsideRegion: check.unchangedOutsideRegion,
    removedBySanitiser: clean !== String(body == null ? '' : body),
  };
}

/* ------------------------------------------------------------------ atomic write (rule 4) ---- */

const TMP_SUFFIX = '.rm-tmp-';

/** `<file>.rm-tmp-<pid>`: same directory, so the rename is a same-volume metadata operation. */
export function tempPathFor(file) {
  return file + TMP_SUFFIX + process.pid;
}

/**
 * `rename` over the target. On Windows a file that a reader has open can make this fail with
 * EPERM/EBUSY/EACCES for a few milliseconds; the rename is retried briefly, and if it still fails
 * the ORIGINAL is untouched and the temp file is removed — the caller is told the write did not
 * happen instead of being handed a half-written page.
 */
function renameWithRetry(from, to, attempts = 8, waitMs = 12) {
  const transient = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);
  const sleep = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no SAB: skip the pause */ } };
  let last = null;
  for (let i = 0; i < attempts; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      last = e;
      if (!transient.has(e.code)) break;
      sleep(waitMs);
    }
  }
  throw last;
}

/**
 * Write `data` to `file` atomically: temp file in the same directory, `fsync` the data, `rename`
 * over the original, then `fsync` the directory so the rename itself is durable.
 *
 * A crash before the rename leaves the ORIGINAL byte-for-byte intact (the temp file is garbage that
 * the next write reuses); a crash after it leaves the new file. There is no window in which the file
 * holds half a document.
 */
export function writeFileAtomic(file, data) {
  const tmp = tempPathFor(file);
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, buf, 0, buf.length, 0);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    renameWithRetry(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* the temp file is the only casualty */ }
    throw e;
  }
  try {
    const dir = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  } catch { /* Windows cannot fsync a directory handle; the rename is still atomic there */ }
  return { temp: tmp, bytes: buf.length };
}

/** Remove stale temp files a crashed earlier process left for this target. Never the target itself. */
export function cleanStaleTemps(file) {
  const dir = path.dirname(file);
  const base = path.basename(file) + TMP_SUFFIX;
  let removed = 0;
  let entries = [];
  try { entries = fs.readdirSync(dir); } catch { return 0; }
  for (const name of entries) {
    if (!name.startsWith(base)) continue;
    if (name === base + process.pid) continue;
    try { fs.unlinkSync(path.join(dir, name)); removed++; } catch { /* someone else may own it */ }
  }
  return removed;
}

/* ------------------------------------------------------------------ backups (rule 5) ---- */

export function backupDir(file) {
  return path.join(path.dirname(file), '.bak');
}

/**
 * `.bak/<sha256-of-previous-content>-<iso>.html`.
 *
 * The timestamp is ISO-8601 with `:` replaced by `-` (Windows cannot create a file whose name holds
 * a colon — `2026-12-18T12:34:56.789Z` is not a legal NTFS name). It stays sortable and unambiguous,
 * and the exact ISO value is returned in the audit record. The legacy `<file>.bak` is refreshed on
 * every write, exactly as the older save path has always done, so an existing operator habit
 * ("restore the .bak") keeps working.
 */
export function stampFor(at = new Date()) {
  const d = at instanceof Date ? at : new Date(at);
  return (Number.isNaN(d.getTime()) ? new Date() : d).toISOString().replace(/:/g, '-');
}

export function writeVersionedBackup(file, previous, at = new Date()) {
  const buf = Buffer.isBuffer(previous) ? previous : Buffer.from(String(previous), 'utf8');
  const dir = backupDir(file);
  fs.mkdirSync(dir, { recursive: true });
  const digest = sha256(buf);
  const stamp = stampFor(at);
  let name = digest + '-' + stamp + '.html';
  let abs = path.join(dir, name);
  for (let n = 2; fs.existsSync(abs) && n < 1000; n++) {
    name = digest + '-' + stamp + '-' + n + '.html';
    abs = path.join(dir, name);
  }
  const fd = fs.openSync(abs, 'wx');            // 'wx': never overwrite an existing backup
  try {
    fs.writeSync(fd, buf, 0, buf.length, 0);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  // The legacy sibling. A failure here must not lose the versioned copy, so it is not fatal.
  let legacy = null;
  try {
    legacy = path.basename(file) + '.bak';
    fs.copyFileSync(abs, file + '.bak');
  } catch { legacy = null; }
  return {
    name: '.bak/' + name,
    abs,
    legacy,
    sha256: digest,
    at: (at instanceof Date ? at : new Date(at)).toISOString(),
    bytes: buf.length,
  };
}

const BACKUP_NAME = /^[a-f0-9]{64}-[0-9A-Za-z.:-]+\.html$/;

/** Newest first. Only the module's own naming pattern, so nothing else in `.bak/` is offered. */
export function listBackups(file) {
  const dir = backupDir(file);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((n) => BACKUP_NAME.test(n)).sort().reverse();
}

/** Resolve a backup name to a path inside this file's own `.bak/` — never anywhere else. */
export function resolveBackup(file, backup) {
  const raw = String(backup == null ? '' : backup).trim();
  const name = raw.replace(/^\.bak[\\/]/, '');
  if (!BACKUP_NAME.test(name)) return { ok: false, code: 'EVALID', reason: 'a backup is a name of the form <sha256>-<iso>.html' };
  const dir = backupDir(file);
  const abs = path.resolve(dir, name);
  if (path.dirname(abs) !== path.resolve(dir)) return { ok: false, code: 'EVALID', reason: 'the backup name leaves .bak/' };
  if (!fs.existsSync(abs)) return { ok: false, code: 'ENOTFOUND', reason: 'no such backup for this file' };
  return { ok: true, abs, name, rel: '.bak/' + name };
}

/* ------------------------------------------------------------------ the file write ---- */

/**
 * Resolve a target file inside a registered site root. Reuses the image surface's primitives:
 * decode → reject `..`/absolute/NUL → lexical containment → `realpath` containment (symlink escape).
 * A page file must be HTML: this route writes documents, not scripts.
 */
export function resolveTargetFile({ root, file }) {
  const resolved = resolveInsideRoot(root, file, { mustExist: true });
  if (!resolved.ok) return resolved;
  let stat = null;
  try { stat = fs.statSync(resolved.abs); } catch { return { ok: false, code: 'ENOENT', reason: 'the target file cannot be read' }; }
  if (!stat.isFile()) return { ok: false, code: 'EVALID', reason: 'the target is not a regular file' };
  if (!/\.html?$/i.test(resolved.abs)) return { ok: false, code: 'EVALID', reason: 'the target must be an .html/.htm document' };
  return { ok: true, abs: resolved.abs, rel: resolved.rel };
}

/** Read a page file as bytes and decode it as UTF-8 (the encoding the writer emits). */
export function readPageFile(abs) {
  const bytes = fs.readFileSync(abs);
  return { bytes, text: bytes.toString('utf8'), revision: fileRevision(bytes), size: bytes.length };
}

/**
 * The whole publish, on one file. Authorisation, tenant scope and the store audit happen in the
 * route; everything that touches the disk happens here.
 *
 * @returns refusal `{ok:false, code, reason, currentRevision?}` or
 *          success `{ok:true, written, revision, previousRevision, backup, region, rec}`
 */
export function publishToFile({ file, body, region = '', selector = '', ifMatch = '', at = new Date(), dryRun = false }) {
  const before = readPageFile(file);
  const expected = normaliseIfMatch(ifMatch);
  if (!expected) {
    return { ok: false, code: 'EPreconditionRequired', status: 428, reason: 'ifMatch is required: send the revision GET returned', currentRevision: before.revision };
  }
  if (expected !== before.revision) {
    return { ok: false, code: 'EConflict', status: 409, reason: 'the file changed since ifMatch was issued', currentRevision: before.revision };
  }

  const plan = planPublish({ original: before.text, body, region, selector });
  if (!plan.ok) return Object.assign({ status: 422 }, plan);
  if (dryRun) {
    return {
      ok: true, written: false, dryRun: true,
      revision: before.revision, previousRevision: before.revision,
      backup: null, region: plan.region, regionTag: plan.regionTag, regionSource: plan.regionSource,
      bytesBefore: before.size, bytesAfter: plan.bytesAfter,
      regionBytesBefore: plan.regionBytesBefore, regionBytesAfter: plan.regionBytesAfter,
      unchangedOutsideRegion: true, regionContent: plan.regionContent,
    };
  }

  cleanStaleTemps(file);
  // 5 first: the bytes we are about to replace are preserved before anything is replaced.
  const backup = writeVersionedBackup(file, before.bytes, at);
  let write;
  try {
    write = writeFileAtomic(file, plan.producedBuffer);            // 4
  } catch (e) {
    return { ok: false, code: 'EWRITE', status: 500, reason: 'the atomic write failed; the original file is intact', backup: backup.name };
  }

  const after = readPageFile(file);
  // The file on disk is the document that was validated — not merely one that resembles it.
  if (after.text !== plan.produced) {
    return { ok: false, code: 'EWRITE', status: 500, reason: 'the written file does not match the validated document', backup: backup.name };
  }
  return {
    ok: true,
    written: true,
    dryRun: false,
    revision: after.revision,
    previousRevision: before.revision,
    backup: backup.name,
    backupAbs: backup.abs,
    legacyBackup: backup.legacy,
    region: plan.region,
    regionTag: plan.regionTag,
    regionSource: plan.regionSource,
    bytesBefore: before.size,
    bytesAfter: after.size,
    regionBytesBefore: plan.regionBytesBefore,
    regionBytesAfter: plan.regionBytesAfter,
    unchangedOutsideRegion: true,
    removedBySanitiser: plan.removedBySanitiser,
    temp: write.temp,
  };
}

/**
 * `POST …/content/restore`: put a previous version back. Versioned first (the state being replaced
 * is itself backed up), then atomically — so a restore is as crash-safe and as reversible as a
 * publish, and it is audited by the route like one.
 */
export function restoreBackupToFile({ file, backup = '', region = '', selector = '', at = new Date() }) {
  const found = resolveBackup(file, backup);
  if (!found.ok) return Object.assign({ status: found.code === 'ENOTFOUND' ? 404 : 422 }, found);
  const before = readPageFile(file);
  const bytes = fs.readFileSync(found.abs);
  const text = bytes.toString('utf8');

  // A backup was produced by this module, but it is still re-validated: a restore that puts a
  // document back together without a region would leave the page unpublishable.
  const check = resolveRegion(text, { region, selector });
  if (!check.ok) return Object.assign({ status: 422 }, check);

  cleanStaleTemps(file);
  const versioned = writeVersionedBackup(file, before.bytes, at);
  let write;
  try {
    write = writeFileAtomic(file, bytes);
  } catch {
    return { ok: false, code: 'EWRITE', status: 500, reason: 'the atomic restore failed; the current file is intact', backup: versioned.name };
  }
  const after = readPageFile(file);
  return {
    ok: true,
    restored: true,
    file,
    region: check.name,
    regionTag: check.tag,
    backup: found.rel,
    backupBytes: bytes.length,
    previousRevision: before.revision,
    revision: after.revision,
    bytesBefore: before.size,
    bytesAfter: after.size,
    unchangedOutsideRegion: false,           // a restore reverts the whole document, by definition
    versioned,
    temp: write.temp,
  };
}

/* ------------------------------------------------------------------ integrations (rule 9) ---- */

/**
 * Rule 9. A page that is not a static HTML file cannot be published by writing a file, and the API
 * says so with a 501 and a `mechanism` that names what to use instead. It never claims publication.
 */
export const NON_WRITABLE = Object.freeze({
  nextjs: {
    mechanism: 'nextjs-build-and-revalidate',
    message: 'this page is rendered by Next.js: edit the page source (or its CMS) and run the Next.js build/revalidation. RankMadar does not write Next.js output.',
  },
  ssr: {
    mechanism: 'ssr-content-source',
    message: 'this page is server-rendered per request: publish through the application\'s content source. There is no static file to rewrite.',
  },
  ssg: {
    mechanism: 'static-site-generator-build',
    message: 'this page is produced by a static site generator: edit the content/source file and rebuild the site. RankMadar does not write generated output.',
  },
  cms: {
    mechanism: 'cms-api',
    message: 'this page is managed by a CMS: publish through the CMS API. RankMadar does not write CMS-managed pages.',
  },
});

const WRITABLE_KINDS = new Set(['', 'static', 'static-html', 'html', 'file']);

export function writabilityOf(kind) {
  const k = String(kind == null ? '' : kind).trim().toLowerCase();
  if (WRITABLE_KINDS.has(k)) return { writable: true, kind: k || 'static-html' };
  if (NON_WRITABLE[k]) return { writable: false, kind: k, mechanism: NON_WRITABLE[k].mechanism, message: NON_WRITABLE[k].message };
  return {
    writable: false,
    kind: k,
    mechanism: 'unknown-integration',
    message: `the integration "${k}" has no file-writing mechanism in RankMadar; publish through that integration instead.`,
  };
}

/**
 * The integration kind of a page: what the RECORDS declare, else what the caller says.
 *
 * Declared first on purpose. A site registered as `nextjs` must not become writable because a
 * request annotated its target `static-html` — the declaration is the operator's, the annotation is
 * the client's, and rule 9 errs on the side of refusing.
 */
export function integrationKindOf({ target, page, site, settings } = {}) {
  const pickKind = (...values) => {
    for (const v of values) {
      const s = String(v == null ? '' : v).trim();
      if (s) return s;
    }
    return '';
  };
  const defaults = (settings && settings.defaults) || {};
  return pickKind(
    page && (page.integration || page.kind),
    site && (site.integration || site.kind || site.platform),
    settings && settings.integration,
    defaults.integration || defaults.platform,
    target && target.kind,
  );
}

/** The site's configured content-region selector, if the operator set one. */
export function configuredRegionOf({ site, settings } = {}) {
  const defaults = (settings && settings.defaults) || {};
  for (const v of [settings && settings.region, settings && settings.contentRegion, site && site.region, site && site.contentRegion, defaults.region, defaults.contentRegion]) {
    const s = String(v == null ? '' : v).trim();
    if (s) return s;
  }
  return '';
}

export default {
  ALLOWED, VOID, sanitizeRegionHtml, resolveRegion, elements, isSafeLink,
  planPublish, validateProduced, publishToFile, restoreBackupToFile, resolveTargetFile, readPageFile,
  writeFileAtomic, writeVersionedBackup, listBackups, resolveBackup, backupDir,
  sha256, fileRevision, normaliseIfMatch, stampFor, tempPathFor, cleanStaleTemps,
  writabilityOf, integrationKindOf, configuredRegionOf, NON_WRITABLE,
};
