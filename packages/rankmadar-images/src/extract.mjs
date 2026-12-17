/**
 * HTML → the images a page actually declares.
 *
 * This is a *reader*, not a browser: it walks the document's `<img>`, `<picture><source>` and
 * social-image `<meta>` tags and reports exactly what the markup says. Three details matter and are
 * each the reason for a separate field:
 *
 *   • `alt: null` means the attribute is ABSENT; `alt: ''` means it is present and empty. Those are
 *     different findings ("missing alt" vs "empty alt"), so the extractor must not collapse them.
 *   • `data-src`/`data-lazy-src` are reported as `lazy: true` — a page that ships lazy images really
 *     does declare no usable `src`, and saying so is more useful than reporting no image at all.
 *   • `role="presentation"` and `aria-hidden="true"` are carried through, because they are the only
 *     evidence in the markup that an image is decorative and an empty alt is therefore correct.
 *
 * Nothing here resolves URLs, fetches anything, or decides whether an alt is good — the resolver is
 * `discover.mjs` and the opinions are `assess.mjs`.
 */

const INERT = [
  /<!--[\s\S]*?-->/g,
  /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,
  /<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,
  /<noscript\b[^>]*>[\s\S]*?<\/noscript\s*>/gi,
  /<template\b[^>]*>[\s\S]*?<\/template\s*>/gi,
];

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', hellip: '\u2026',
  mdash: '\u2014', ndash: '\u2013', laquo: '\u00ab', raquo: '\u00bb', copy: '\u00a9',
};

/** Decode the entities that can change an alt's meaning (or make two identical alts look different). */
export function decodeEntities(value) {
  return String(value == null ? '' : value)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => safeFromCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeFromCode(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (m, name) => (name.toLowerCase() in NAMED_ENTITIES ? NAMED_ENTITIES[name.toLowerCase()] : m));
}

function safeFromCode(code) {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
  try { return String.fromCodePoint(code); } catch { return ''; }
}

/** Collapse whitespace and strip control characters — the text form used for every comparison. */
export function cleanText(value, max = 500) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/**
 * Walk tags of one name, tolerating a `>` inside a quoted attribute value (`alt="a > b"`).
 * Starkly better than `/<img[^>]*>/i` for real-world HTML, and it never needs a parser dependency.
 * Yields `[index, attributeSource]`, so document order survives the multi-pass extraction.
 */
function* tagAttributesAt(html, name) {
  const re = new RegExp('<' + name + '\\b', 'gi');
  let match;
  while ((match = re.exec(html))) {
    const start = match.index;
    let i = re.lastIndex;
    let quote = null;
    let raw = '';
    for (; i < html.length; i++) {
      const ch = html[i];
      if (quote) {
        if (ch === quote) quote = null;
        raw += ch;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; raw += ch; continue; }
      if (ch === '>') break;
      raw += ch;
    }
    yield [start, raw];
    re.lastIndex = i;
  }
}

function* tagAttributes(html, name) {
  for (const entry of tagAttributesAt(html, name)) yield entry[1];
}

const ATTR = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** Attribute source (`src="a.jpg" alt="x"`) → a lower-cased map; a boolean attribute maps to ''. */
export function parseAttributes(source) {
  const out = {};
  ATTR.lastIndex = 0;
  let m;
  while ((m = ATTR.exec(String(source || '')))) {
    const key = m[1].toLowerCase();
    if (key in out) continue;
    const value = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '';
    out[key] = decodeEntities(value);
  }
  return out;
}

/** The first URL of a `srcset` value (`a.webp 1x, b.webp 2x` → `a.webp`). */
export function firstSrcsetUrl(srcset) {
  const first = String(srcset == null ? '' : srcset).split(',')[0] || '';
  return first.trim().split(/\s+/)[0] || '';
}

/** Every candidate URL in a `srcset`, in order. */
export function srcsetUrls(srcset) {
  return String(srcset == null ? '' : srcset)
    .split(',')
    .map((part) => part.trim().split(/\s+/)[0])
    .filter(Boolean);
}

const DECORATIVE_ROLES = new Set(['presentation', 'none']);

function decorativeOf(attrs) {
  const aria = String(attrs['aria-hidden'] || '').toLowerCase() === 'true';
  const role = String(attrs.role || '').toLowerCase();
  return aria || DECORATIVE_ROLES.has(role);
}

/**
 * Every image a document declares.
 *
 * @param {string} html
 * @param {{ pageUrl?: string }} [options]
 * @returns {{ images: object[], counts: object, strings: number }}
 */
export function extractImages(html, { pageUrl = '/' } = {}) {
  let doc = String(html == null ? '' : html);
  for (const pattern of INERT) doc = doc.replace(pattern, ' ');

  const collected = [];
  const push = (at, image) => { collected.push({ at, image }); };

  // <picture> first: its <source> elements are the responsive candidates for the <img> inside it,
  // and the block is removed afterwards so the plain <img> pass cannot count the same element twice.
  const pictureRe = /<picture\b[^>]*>([\s\S]*?)<\/picture\s*>/gi;
  const blocks = [];
  let pm;
  while ((pm = pictureRe.exec(doc))) {
    const inner = pm[1];
    const sources = [...tagAttributes(inner, 'source')]
      .map(parseAttributes)
      .filter((a) => a.srcset || a['data-srcset'])
      .map((a) => ({ srcset: a.srcset || a['data-srcset'] || '', type: a.type || null, media: a.media || null }));
    const imgRaw = [...tagAttributes(inner, 'img')];
    blocks.push({ at: pm.index, sources, imgRaw });
  }
  // Blank the block out with same-length filler: the attribute text is gone (so the plain <img> pass
  // cannot see it twice) but every later index stays where it was in the original document.
  if (blocks.length) doc = doc.replace(pictureRe, (match) => ' '.repeat(match.length));

  for (const block of blocks) {
    const attrs = block.imgRaw.length ? parseAttributes(block.imgRaw[0]) : {};
    const src = (attrs.src || attrs['data-src'] || attrs['data-lazy-src'] || firstSrcsetUrl(attrs.srcset || attrs['data-srcset']) || '').trim();
    if (!src) continue;
    push(block.at, {
      source: 'img',
      src,
      alt: attrs.alt !== undefined ? cleanText(attrs.alt) : null,
      title: attrs.title !== undefined ? cleanText(attrs.title) : null,
      width: attrs.width !== undefined ? String(attrs.width).trim() : null,
      height: attrs.height !== undefined ? String(attrs.height).trim() : null,
      loading: attrs.loading || null,
      srcset: attrs.srcset || attrs['data-srcset'] || null,
      sizes: attrs.sizes || null,
      role: attrs.role || null,
      ariaHidden: attrs['aria-hidden'] || null,
      decorative: decorativeOf(attrs),
      lazy: !attrs.src && !!(attrs['data-src'] || attrs['data-lazy-src']),
      pictureSources: block.sources,
    });
  }

  for (const [at, raw] of tagAttributesAt(doc, 'img')) {
    const attrs = parseAttributes(raw);
    const src = (attrs.src || attrs['data-src'] || attrs['data-lazy-src'] || firstSrcsetUrl(attrs.srcset || attrs['data-srcset']) || '').trim();
    if (!src) continue;
    push(at, {
      source: 'img',
      src,
      alt: attrs.alt !== undefined ? cleanText(attrs.alt) : null,
      title: attrs.title !== undefined ? cleanText(attrs.title) : null,
      width: attrs.width !== undefined ? String(attrs.width).trim() : null,
      height: attrs.height !== undefined ? String(attrs.height).trim() : null,
      loading: attrs.loading || null,
      srcset: attrs.srcset || attrs['data-srcset'] || null,
      sizes: attrs.sizes || null,
      role: attrs.role || null,
      ariaHidden: attrs['aria-hidden'] || null,
      decorative: decorativeOf(attrs),
      lazy: !attrs.src && !!(attrs['data-src'] || attrs['data-lazy-src']),
      pictureSources: [],
    });
  }

  for (const [at, raw] of tagAttributesAt(doc, 'meta')) {
    const attrs = parseAttributes(raw);
    const key = String(attrs.property || attrs.name || '').toLowerCase();
    const social = key === 'og:image' ? 'og:image' : key === 'twitter:image' ? 'twitter:image' : null;
    if (social && attrs.content) {
      push(at, Object.assign({ source: social, title: null, width: null, height: null, loading: null,
        srcset: null, sizes: null, role: null, ariaHidden: null, decorative: false, lazy: false, pictureSources: [] },
      { src: attrs.content.trim(), alt: null }));
    } else if ((key === 'og:image:alt' || key === 'twitter:image:alt') && attrs.content != null) {
      // Pair the alt with the most recent image of the same flavour, in document order.
      const flavour = key.startsWith('og:') ? 'og:image' : 'twitter:image';
      for (let i = collected.length - 1; i >= 0; i--) {
        if (collected[i].image.source === flavour && collected[i].image.alt === null) {
          collected[i].image.alt = cleanText(attrs.content);
          break;
        }
      }
    }
  }

  const images = collected
    .sort((a, b) => a.at - b.at)
    .map((entry, index) => Object.assign({ order: index }, entry.image));

  const counts = {
    total: images.length,
    img: images.filter((i) => i.source === 'img').length,
    og: images.filter((i) => i.source === 'og:image').length,
    twitter: images.filter((i) => i.source === 'twitter:image').length,
    decorative: images.filter((i) => i.decorative).length,
    missingAlt: images.filter((i) => i.alt === null).length,
    emptyAlt: images.filter((i) => i.alt === '').length,
    picture: blocks.length,
  };
  return { images, counts, pageUrl };
}

/** Guard rails for a record write: a page record is metadata, not a media archive. */
export const MAX_STORED_IMAGES = 200;
export const MAX_STORED_SRC = 1024;

/**
 * The form an image takes inside a page record (`record.images`).
 *
 * Only what an assessment needs, only JSON-safe values, no parse-time noise (`order`, `srcset`
 * sizes, `pictureSources` are re-derivable from the file). `alt` keeps the null/'' distinction.
 */
export function toStoredImage(image) {
  const src = cleanText(image && image.src, MAX_STORED_SRC);
  if (!src) return null;
  const num = (v) => {
    if (v == null) return null;
    const n = Number(String(v).replace(/px$/i, '').trim());
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  };
  return {
    src,
    alt: image.alt === null || image.alt === undefined ? null : cleanText(image.alt),
    title: image.title ? cleanText(image.title, 300) : null,
    width: num(image.width),
    height: num(image.height),
    role: image.source === 'og:image' || image.source === 'twitter:image' ? image.source : 'img',
    decorative: image.decorative === true,
  };
}

/** `extractImages` → the storable list, capped, with a count of what was dropped. */
export function storedImagesFrom(html) {
  const { images } = extractImages(html);
  const stored = [];
  for (const image of images) {
    const one = toStoredImage(image);
    if (!one) continue;
    stored.push(one);
    if (stored.length >= MAX_STORED_IMAGES) break;
  }
  return { images: stored, dropped: Math.max(0, images.length - stored.length) };
}

export default { extractImages, parseAttributes, decodeEntities, cleanText, firstSrcsetUrl, srcsetUrls, toStoredImage, storedImagesFrom, MAX_STORED_IMAGES };
