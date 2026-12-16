/**
 * Sitemap generation from stored records — deterministic, offline, no clock of its own.
 *
 * Output is a pure function of the records passed in: `lastmod` comes from the record's own
 * `modifiedAt`, never from "now", so the same store always produces the same bytes (that is what
 * makes the fixtures in tests/fixtures/m10 meaningful).
 *
 * Rules, all of them visible in `entriesFor`:
 *   • a record with no `url` is not in the sitemap
 *   • a record whose status is not `published` is not in the sitemap
 *   • a record with `noindex` in its robots directive is not in the sitemap (a noindex page that is
 *     listed is a contradiction Search Console reports as an error)
 *   • a record canonicalised to another host is not in the sitemap (Google ignores it anyway)
 *
 * Extensions: the image extension IS implementable, because the record already stores `og.image`
 * (see packages/rankmadar-adapters/src/next.mjs). News and video are NOT: the record has no publication
 * date and no video metadata, so emitting them would mean inventing values. Documented in
 * docs/INTEGRATIONS.md; the builders here simply do not have a news/video mode.
 */
export const SITEMAP_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
export const IMAGE_NS = 'http://www.google.com/schemas/sitemap-image/1.1';
/** Protocol limit is 50 000 URLs / 50 MB uncompressed per file. */
export const DEFAULT_MAX_URLS = 50000;
export const DEFAULT_PART_PATTERN = (i) => 'sitemap-' + i + '.xml';

export function xmlEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** baseUrl + path → absolute URL. An input that is already absolute is returned untouched. */
export function absoluteUrl(baseUrl, path) {
  const raw = String(path == null ? '' : path).trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  const base = String(baseUrl || '').replace(/\/+$/, '');
  if (!base) return null;
  const p = raw.startsWith('/') ? raw : '/' + raw;
  return base + p;
}

const hostOf = (u) => String(u || '').toLowerCase().replace(/^https?:\/\//i, '').split('/')[0];

/** robots may be a string directive ('noindex,follow'), an array of directives, or an object. */
export function isNoindex(record) {
  const robots = record && record.robots;
  if (!robots) return false;
  const parts = Array.isArray(robots) ? robots : String(robots).split(/[,\s]+/);
  if (parts.some((p) => String(p).trim().toLowerCase() === 'noindex')) return true;
  const flags = record.states || {};
  return flags.index === 'noindex';
}

/** ISO datetime for `<lastmod>`; null when the record has no usable timestamp (element omitted). */
export function lastmodOf(record) {
  const raw = record && record.modifiedAt;
  if (!raw) return null;
  const t = Date.parse(raw);
  if (Number.isNaN(t)) return null;
  return new Date(t).toISOString();
}

function imagesOf(record, baseUrl) {
  const og = (record && record.og) || {};
  const list = Array.isArray(og.image) ? og.image : (og.image ? [og.image] : []);
  return list.map((src) => absoluteUrl(baseUrl, src)).filter(Boolean);
}

/**
 * Stored records → sitemap entries, sorted by URL so the output never depends on object order.
 * @returns {{entries: Array<{loc, lastmod, images}>, excluded: Array<{url, reason}>}}
 */
export function entriesFor({ records = [], baseUrl = '', images = false, excludeNoindex = true, excludeUnpublished = true, excludeCanonicalised = true } = {}) {
  const seen = new Set();
  const entries = [];
  const excluded = [];
  const siteHost = hostOf(baseUrl);

  for (const record of records) {
    if (!record || !record.url) { excluded.push({ url: (record && record.url) || null, reason: 'no_url' }); continue; }
    const loc = absoluteUrl(baseUrl, record.url);
    if (!loc) { excluded.push({ url: record.url, reason: 'no_base_url' }); continue; }
    if (excludeNoindex && isNoindex(record)) { excluded.push({ url: loc, reason: 'noindex' }); continue; }
    if (excludeUnpublished && record.status && record.status !== 'published') { excluded.push({ url: loc, reason: 'status_' + record.status }); continue; }
    if (excludeCanonicalised && record.canonical && /^https?:\/\//i.test(record.canonical) && siteHost && hostOf(record.canonical) !== siteHost) {
      excluded.push({ url: loc, reason: 'canonicalised_elsewhere' });
      continue;
    }
    if (seen.has(loc)) { excluded.push({ url: loc, reason: 'duplicate' }); continue; }
    seen.add(loc);
    const entry = { loc, lastmod: lastmodOf(record) };
    if (images) {
      const imgs = imagesOf(record, baseUrl);
      if (imgs.length) entry.images = imgs;
    }
    entries.push(entry);
  }

  entries.sort((a, b) => (a.loc < b.loc ? -1 : a.loc > b.loc ? 1 : 0));
  return { entries, excluded };
}

function urlBlock(entry, images) {
  const lines = ['  <url>', '    <loc>' + xmlEscape(entry.loc) + '</loc>'];
  if (entry.lastmod) lines.push('    <lastmod>' + xmlEscape(entry.lastmod) + '</lastmod>');
  if (images && entry.images && entry.images.length) {
    lines.push('    <image:image>');
    for (const src of entry.images) lines.push('      <image:loc>' + xmlEscape(src) + '</image:loc>');
    lines.push('    </image:image>');
  }
  lines.push('  </url>');
  return lines.join('\n');
}

/** One `<urlset>` document. */
export function buildUrlset({ entries = [], images = false } = {}) {
  const open = '<urlset xmlns="' + SITEMAP_NS + '"' + (images ? ' xmlns:image="' + IMAGE_NS + '"' : '') + '>';
  const body = entries.map((e) => urlBlock(e, images)).join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + open + '\n'
    + (body ? body + '\n' : '')
    + '</urlset>\n';
}

/** One `<sitemapindex>` document referencing `parts` ({loc, lastmod}). */
export function buildIndex({ parts = [] } = {}) {
  const body = parts.map((p) => {
    const lines = ['  <sitemap>', '    <loc>' + xmlEscape(p.loc) + '</loc>'];
    if (p.lastmod) lines.push('    <lastmod>' + xmlEscape(p.lastmod) + '</lastmod>');
    lines.push('  </sitemap>');
    return lines.join('\n');
  }).join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<sitemapindex xmlns="' + SITEMAP_NS + '">\n'
    + (body ? body + '\n' : '')
    + '</sitemapindex>\n';
}

/** Newest lastmod across a chunk — the index's `<lastmod>` for that file. */
function newest(entries) {
  let max = null;
  for (const e of entries) if (e.lastmod && (!max || e.lastmod > max)) max = e.lastmod;
  return max;
}

/**
 * Decide urlset vs index and build the documents.
 *
 * @param {{records:object[], baseUrl:string, maxUrls?:number, images?:boolean,
 *          index?:'auto'|'always'|'never', partPattern?:(i:number)=>string,
 *          excludeNoindex?:boolean, excludeUnpublished?:boolean, excludeCanonicalised?:boolean}} options
 * @returns {{kind:'urlset'|'index', xml:string, parts:Array<{filename,loc,xml,count,lastmod}>,
 *            count:number, excluded:Array<{url,reason}>}}
 */
export function buildSitemaps({ records = [], baseUrl = '', maxUrls = DEFAULT_MAX_URLS, images = false, index = 'auto', partPattern = DEFAULT_PART_PATTERN, excludeNoindex = true, excludeUnpublished = true, excludeCanonicalised = true } = {}) {
  if (!String(baseUrl || '').trim()) throw Object.assign(new Error('buildSitemaps: baseUrl is required for absolute <loc> values'), { code: 'EVALID' });
  if (!(maxUrls > 0)) throw Object.assign(new Error('buildSitemaps: maxUrls must be positive'), { code: 'EVALID' });
  const { entries, excluded } = entriesFor({ records, baseUrl, images, excludeNoindex, excludeUnpublished, excludeCanonicalised });

  const chunks = [];
  for (let i = 0; i < entries.length; i += maxUrls) chunks.push(entries.slice(i, i + maxUrls));
  if (!chunks.length) chunks.push([]);

  const wantIndex = index === 'always' || (index !== 'never' && chunks.length > 1);

  if (!wantIndex) {
    const xml = buildUrlset({ entries: chunks[0], images });
    return { kind: 'urlset', xml, parts: [{ filename: null, loc: null, xml, count: chunks[0].length, lastmod: newest(chunks[0]) }], count: entries.length, excluded };
  }

  const base = String(baseUrl).replace(/\/+$/, '');
  const parts = chunks.map((chunk, i) => {
    const filename = partPattern(i + 1);
    return { filename, loc: base + '/' + filename, xml: buildUrlset({ entries: chunk, images }), count: chunk.length, lastmod: newest(chunk) };
  });
  return { kind: 'index', xml: buildIndex({ parts }), parts, count: entries.length, excluded };
}

export default { buildSitemaps, buildUrlset, buildIndex, entriesFor, absoluteUrl, xmlEscape, lastmodOf, isNoindex, SITEMAP_NS, IMAGE_NS, DEFAULT_MAX_URLS };
