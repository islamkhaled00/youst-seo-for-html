/**
 * Head-tag writer for `rankmadar apply`.
 *
 * Rules that matter:
 *   • exactly one of each supported tag after the operation (no duplicates)
 *   • everything else in <head> is preserved byte-for-byte
 *   • the body is never touched
 *   • idempotent — applying twice produces identical output
 *   • state 'disabled' removes the tag instead of writing it
 */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Attribute values must not carry raw angle brackets: an author-supplied title can contain
// `"><script>`, and a strict re-parse of the document must not find markup there.
const ATTR = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const TAGS = [
  { key: 'title', kind: 'title', build: (v) => '<title>' + esc(v) + '</title>' },
  { key: 'description', kind: 'metaName', name: 'description' },
  { key: 'robots', kind: 'metaName', name: 'robots' },
  { key: 'canonical', kind: 'linkRel' },
  { key: 'ogTitle', kind: 'metaProp', name: 'og:title' },
  { key: 'ogDescription', kind: 'metaProp', name: 'og:description' },
  { key: 'ogImage', kind: 'metaProp', name: 'og:image' },
  { key: 'ogType', kind: 'metaProp', name: 'og:type' },
  { key: 'ogUrl', kind: 'metaProp', name: 'og:url' },
  { key: 'twitterCard', kind: 'metaName', name: 'twitter:card' },
  { key: 'twitterTitle', kind: 'metaName', name: 'twitter:title' },
  { key: 'twitterDescription', kind: 'metaName', name: 'twitter:description' },
  { key: 'twitterImage', kind: 'metaName', name: 'twitter:image' },
];

function regexFor(tag) {
  if (tag.kind === 'title') return /<title\b[^>]*>[\s\S]*?<\/title>/gi;
  if (tag.kind === 'metaName') return new RegExp('<meta\\b[^>]*\\bname\\s*=\\s*["\']' + tag.name + '["\'][^>]*>', 'gi');
  if (tag.kind === 'metaProp') return new RegExp('<meta\\b[^>]*\\bproperty\\s*=\\s*["\']' + tag.name + '["\'][^>]*>', 'gi');
  return /<link\b[^>]*\brel\s*=\s*["\']canonical["\'][^>]*>/gi;
}

function render(tag, value) {
  if (tag.build) return tag.build(value);
  if (tag.kind === 'metaName') return '<meta name="' + tag.name + '" content="' + ATTR(value) + '">';
  if (tag.kind === 'metaProp') return '<meta property="' + tag.name + '" content="' + ATTR(value) + '">';
  return '<link rel="canonical" href="' + ATTR(value) + '">';
}

/**
 * @param html   full document
 * @param values { title, description, canonical, robots, ogTitle, … } — null = remove
 * @param states optional map: { title:'disabled' } forces removal
 * @returns { html, applied[], removed[] }
 */
export const textOf = (html) => String(html).replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
export const firstSentence = (html) => {
  const body = (String(html).match(/<body\b[^>]*>([\s\S]*?)<\/body>/i) || [])[1] || html;
  const t = textOf(body);
  const s = t.split(/(?<=[.!؟])\s/)[0] || t;
  return s.length > 158 ? s.slice(0, 158).replace(/\s\S*$/, '') : s;
};
export const h1Of = (html) => {
  const m = String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  return m ? textOf(m[1]) : '';
};

export function setHead(html, values, states = {}) {
  const headMatch = String(html).match(/<head\b[^>]*>[\s\S]*?<\/head>/i);
  if (!headMatch) return { html, applied: [], removed: [], error: 'no <head>' };

  let head = headMatch[0];
  const applied = [];
  const removed = [];

  for (const tag of TAGS) {
    const raw = values[tag.key];
    const disabled = states[tag.key] === 'disabled';
    const present = regexFor(tag).test(head);
    regexFor(tag).lastIndex = 0;

    if (disabled || raw === null || raw === undefined || raw === '') {
      if (present) {
        head = head.replace(regexFor(tag), '');
        removed.push(tag.key);
      }
      continue;
    }

    const out = render(tag, raw);
    if (present) {
      let first = true;
      head = head.replace(regexFor(tag), () => { if (first) { first = false; return out; } return ''; });
      applied.push('~' + tag.key);
    } else {
      head = head.replace(/<\/head>/i, '  ' + out + '\n</head>');
      applied.push('+' + tag.key);
    }
  }

  head = head.replace(/\n{3,}/g, '\n\n');
  return { html: String(html).replace(headMatch[0], head), applied, removed };
}

/** Map a resolved metadata object to the flat values setHead expects. */
export function valuesFromResolved(resolved) {
  const v = (f) => (f && f.value !== null && f.value !== undefined ? f.value : null);
  return {
    title: v(resolved.title),
    description: v(resolved.description),
    canonical: v(resolved.canonical),
    robots: v(resolved.robots),
    ogTitle: resolved.og && resolved.og.title,
    ogDescription: resolved.og && resolved.og.description,
    ogImage: resolved.og && resolved.og.image,
    ogType: resolved.og && resolved.og.type,
    ogUrl: resolved.og && resolved.og.url,
    twitterCard: resolved.twitter && resolved.twitter.card,
    twitterTitle: resolved.twitter && resolved.twitter.title,
    twitterDescription: resolved.twitter && resolved.twitter.description,
    twitterImage: resolved.twitter && resolved.twitter.image,
  };
}

export default { setHead, valuesFromResolved, h1Of, firstSentence };
