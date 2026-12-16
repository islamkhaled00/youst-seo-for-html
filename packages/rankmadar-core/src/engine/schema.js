/**
 * Static JSON-LD generator (Yoast-style @graph): Organization · WebSite · WebPage · BreadcrumbList · Article · Person.
 * Deterministic: the same input always yields the same bytes, so re-running never produces diffs.
 * Written to <head> as <script type="application/ld+json" id="rankmadar-schema">; other JSON-LD blocks are left alone.
 */

const PAGE_TYPES = ['WebPage', 'AboutPage', 'ContactPage', 'CollectionPage', 'ItemPage', 'FAQPage', 'ProfilePage'];
const ARTICLE_TYPES = ['Article', 'NewsArticle', 'BlogPosting', 'TechArticle'];
const SCRIPT_RE = /[ \t]*<script\b[^>]*\bid=["']rankmadar-schema["'][^>]*>[\s\S]*?<\/script>[ \t]*\r?\n?/i;

const stripTags = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

function absolute(origin, u) {
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith('//')) return 'https:' + u;
  return origin.replace(/\/$/, '') + (u.startsWith('/') ? u : '/' + u);
}

/** Authors referenced by author boxes in the article body (data-rankmadar-author="id"). */
function authorsInHtml(html, authors) {
  const ids = [];
  const re = /data-rankmadar-author=["']([\w-]+)["']/g; let m;
  while ((m = re.exec(html)) !== null) if (!ids.includes(m[1])) ids.push(m[1]);
  return ids.map((id) => (authors || []).find((a) => a.id === id)).filter(Boolean);
}

/**
 * @param {object} p
 *  site:   { url, name, logo, orgType: 'Organization'|'Person', sameAs: [] }
 *  urlPath: '/factories/abc/'          page path
 *  title, description, ogImage, lang, h1, canonical
 *  pageType, articleType, breadcrumbTitle
 *  authors: [{id,name,role,image,links}] used on this page
 *  published, modified: ISO strings read from the page (never invented)
 *  nameForPath: (path) => string|null   human name for breadcrumb ancestors
 */
function buildSchema(p) {
  const site = p.site || {};
  if (!site.url) throw new Error('site.url is required (set it in Schema → Site settings)');
  const origin = new URL(site.url).origin;
  const pageUrl = p.canonical ? absolute(origin, p.canonical) : origin + (p.urlPath || '/');
  const lang = (p.lang || '').trim() || undefined;
  const graph = [];
  const orgId = origin + '/#organization';
  const siteId = origin + '/#website';
  const pageId = pageUrl + '#webpage';
  const crumbId = pageUrl + '#breadcrumb';
  const imageId = pageUrl + '#primaryimage';

  if (site.name) {
    const org = { '@type': site.orgType === 'Person' ? 'Person' : 'Organization', '@id': orgId, name: site.name, url: origin + '/' };
    if (site.logo) {
      const logo = absolute(origin, site.logo);
      org.logo = { '@type': 'ImageObject', '@id': origin + '/#logo', url: logo, contentUrl: logo, caption: site.name };
      org.image = { '@id': origin + '/#logo' };
    }
    if (Array.isArray(site.sameAs) && site.sameAs.length) org.sameAs = site.sameAs.filter((u) => /^https?:\/\//i.test(u));
    graph.push(org);
  }

  const web = { '@type': 'WebSite', '@id': siteId, url: origin + '/' };
  if (site.name) web.name = site.name;
  if (site.name) web.publisher = { '@id': orgId };
  if (lang) web.inLanguage = lang;
  graph.push(web);

  const pageType = PAGE_TYPES.includes(p.pageType) ? p.pageType : 'WebPage';
  const page = { '@type': pageType, '@id': pageId, url: pageUrl, name: p.title || p.h1 || '', isPartOf: { '@id': siteId } };
  if (p.description) page.description = p.description;
  if (lang) page.inLanguage = lang;
  if (p.published) page.datePublished = p.published;
  if (p.modified) page.dateModified = p.modified;
  if (p.ogImage) {
    const img = absolute(origin, p.ogImage);
    page.primaryImageOfPage = { '@id': imageId };
    page.image = { '@id': imageId };
    graph.push({ '@type': 'ImageObject', '@id': imageId, url: img, contentUrl: img, inLanguage: lang });
  }
  page.breadcrumb = { '@id': crumbId };
  page.potentialAction = [{ '@type': 'ReadAction', target: [pageUrl] }];
  graph.push(page);

  // Breadcrumbs from the URL path (ancestors named via nameForPath when the site has an index page there).
  const segs = (p.urlPath || '/').split('/').filter(Boolean);
  const items = [{ name: site.homeName || 'Home', url: origin + '/' }];
  let acc = '';
  segs.forEach((s, i) => {
    acc += '/' + s;
    const last = i === segs.length - 1;
    const isFile = /\.html?$/i.test(s);
    const href = origin + acc + (last && isFile ? '' : '/');
    const nice = decodeURIComponent(s).replace(/\.html?$/i, '').replace(/[-_]+/g, ' ');
    const name = last ? (p.breadcrumbTitle || p.title || nice) : ((p.nameForPath && p.nameForPath(acc + '/')) || nice);
    if (!(last && /^index$/i.test(nice))) items.push({ name, url: href });
  });
  graph.push({
    '@type': 'BreadcrumbList', '@id': crumbId,
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: it.url })),
  });

  const people = (p.authors || []).map((a) => {
    const person = { '@type': 'Person', '@id': origin + '/#/schema/person/' + a.id, name: a.name };
    if (a.role) person.jobTitle = a.role;
    if (a.image) person.image = { '@type': 'ImageObject', url: absolute(origin, a.image), caption: a.name };
    if (a.bio) person.description = a.bio;
    const links = (a.links || []).map((l) => l.url).filter((u) => /^https?:\/\//i.test(u));
    if (links.length) person.sameAs = links;
    return person;
  });
  people.forEach((x) => graph.push(x));

  if (ARTICLE_TYPES.includes(p.articleType)) {
    const art = {
      '@type': p.articleType, '@id': pageUrl + '#article', isPartOf: { '@id': pageId }, mainEntityOfPage: { '@id': pageId },
      headline: p.h1 || p.title || '',
    };
    if (people.length) art.author = people.length === 1 ? { '@id': people[0]['@id'] } : people.map((x) => ({ '@id': x['@id'] }));
    if (site.name) art.publisher = { '@id': orgId };
    if (p.published) art.datePublished = p.published;
    if (p.modified) art.dateModified = p.modified;
    if (p.ogImage) art.image = { '@id': imageId };
    if (lang) art.inLanguage = lang;
    graph.push(art);
  }

  return { '@context': 'https://schema.org', '@graph': graph.map(compact) };
}

function compact(o) { Object.keys(o).forEach((k) => { if (o[k] === undefined || o[k] === '') delete o[k]; }); return o; }

/** Insert/replace our own block; never touches other ld+json scripts. Same input → identical output. */
function applySchema(html, schemaObj) {
  const eol = /\r\n/.test(html) ? '\r\n' : '\n';
  const json = JSON.stringify(schemaObj, null, 2).replace(/<\//g, '<\\/').replace(/\n/g, eol);
  const block = '<script type="application/ld+json" id="rankmadar-schema">' + eol + json + eol + '</script>' + eol;
  if (SCRIPT_RE.test(html)) return html.replace(SCRIPT_RE, () => block);
  if (!/<\/head>/i.test(html)) return html;
  return html.replace(/<\/head>/i, () => block + '</head>');
}

function removeSchema(html) { return html.replace(SCRIPT_RE, ''); }
function hasSchema(html) { return SCRIPT_RE.test(html); }

/** Read dates the page itself declares (Open Graph article tags / <time>); we never invent dates. */
function readDates(html) {
  const meta = (name) => (String(html).match(new RegExp('<meta\\b[^>]*(?:property|name)=["\']' + name + '["\'][^>]*content=["\']([^"\']+)["\']', 'i')) || [])[1];
  return { published: meta('article:published_time'), modified: meta('article:modified_time') };
}

module.exports = { buildSchema, applySchema, removeSchema, hasSchema, authorsInHtml, readDates, stripTags, PAGE_TYPES, ARTICLE_TYPES };
