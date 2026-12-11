/**
 * Head-tag writer for static HTML pages.
 *
 * Rules (see docs/limits.md):
 *  - only the <head> is touched; the rest of the document stays byte-identical;
 *  - an existing tag is updated in place, a missing tag is inserted before </head>;
 *  - duplicate tags of the same field collapse to one;
 *  - no fields changed → the returned HTML equals the input exactly (so `apply` can skip writing);
 *  - CRLF and a UTF-8 BOM are preserved.
 */

const FIELDS = [
  { key: 'title', kind: 'title' },
  { key: 'description', kind: 'meta', attr: 'name', value: 'description', tag: 'meta name="description"' },
  { key: 'robots', kind: 'meta', attr: 'name', value: 'robots', tag: 'meta name="robots"' },
  { key: 'canonical', kind: 'link', tag: 'link rel="canonical"' },
  { key: 'ogTitle', kind: 'meta', attr: 'property', value: 'og:title', tag: 'meta property="og:title"' },
  { key: 'ogDescription', kind: 'meta', attr: 'property', value: 'og:description', tag: 'meta property="og:description"' },
  { key: 'ogImage', kind: 'meta', attr: 'property', value: 'og:image', tag: 'meta property="og:image"' },
  { key: 'ogUrl', kind: 'meta', attr: 'property', value: 'og:url', tag: 'meta property="og:url"' },
  { key: 'twitterCard', kind: 'meta', attr: 'name', value: 'twitter:card', tag: 'meta name="twitter:card"' },
  { key: 'twitterTitle', kind: 'meta', attr: 'name', value: 'twitter:title', tag: 'meta name="twitter:title"' },
  { key: 'twitterDescription', kind: 'meta', attr: 'name', value: 'twitter:description', tag: 'meta name="twitter:description"' },
  { key: 'twitterImage', kind: 'meta', attr: 'name', value: 'twitter:image', tag: 'meta name="twitter:image"' },
  { key: 'schemaPageType', kind: 'meta', attr: 'name', value: 'youst:schema-page-type', tag: 'meta name="youst:schema-page-type"' },
  { key: 'schemaArticleType', kind: 'meta', attr: 'name', value: 'youst:schema-article-type', tag: 'meta name="youst:schema-article-type"' },
  { key: 'breadcrumbTitle', kind: 'meta', attr: 'name', value: 'youst:breadcrumb-title', tag: 'meta name="youst:breadcrumb-title"' },
];

const escapeAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const escapeText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

function attrPattern(attr, value) {
  // name="description" in either order, single or double quotes
  return new RegExp('\\s' + attr + '\\s*=\\s*(["\'])' + value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\1', 'i');
}

function metaRegex(attr, value) {
  return new RegExp('<meta\\b[^>]*\\b' + attr + '\\s*=\\s*(["\'])' + value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\1[^>]*>', 'gi');
}

function setContentAttr(tag, content) {
  if (/\bcontent\s*=\s*("([^"]*)"|'([^']*)')/i.test(tag)) {
    return tag.replace(/\bcontent\s*=\s*("([^"]*)"|'([^']*)')/i, 'content="' + escapeAttr(content) + '"');
  }
  return tag.replace(/\s*\/?>$/, ' content="' + escapeAttr(content) + '">');
}

function patchMeta(head, field, content, changes) {
  const re = metaRegex(field.attr, field.value);
  const found = head.match(re) || [];
  if (found.length === 0) {
    changes.push('+' + field.tag);
    return head.replace(/<\/head>/i, '  <' + field.tag + ' content="' + escapeAttr(content) + '">\n</head>');
  }
  let first = true;
  changes.push('~' + field.tag);
  return head.replace(re, (tag) => {
    if (!first) return '';           // collapse duplicates
    first = false;
    return setContentAttr(tag, content);
  });
}

function patchHtml(html, fields) {
  const changes = [];
  const headMatch = String(html).match(/<head\b[\s\S]*?<\/head>/i);
  if (!headMatch) return { html, changes: [], error: 'no <head> element' };

  let head = headMatch[0];

  if (fields.title !== undefined && fields.title !== null) {
    const re = /<title\b[^>]*>[\s\S]*?<\/title>/i;
    if (re.test(head)) { head = head.replace(re, '<title>' + escapeText(fields.title) + '</title>'); changes.push('~title'); }
    else { head = head.replace(/<\/head>/i, '  <title>' + escapeText(fields.title) + '</title>\n</head>'); changes.push('+title'); }
  }

  for (const field of FIELDS) {
    if (field.kind === 'title') continue;
    const value = fields[field.key];
    if (value === undefined || value === null) continue;

    if (field.kind === 'link') {
      const re = /<link\b[^>]*rel\s*=\s*(["'])canonical\1[^>]*>/i;
      if (re.test(head)) {
        head = head.replace(re, (tag) => /\bhref\s*=/i.test(tag)
          ? tag.replace(/\bhref\s*=\s*("([^"]*)"|'([^']*)')/i, 'href="' + escapeAttr(value) + '"')
          : tag.replace(/\s*\/?>$/, ' href="' + escapeAttr(value) + '">'));
        changes.push('~' + field.tag);
      } else {
        head = head.replace(/<\/head>/i, '  <link rel="canonical" href="' + escapeAttr(value) + '">\n</head>');
        changes.push('+' + field.tag);
      }
      continue;
    }

    head = patchMeta(head, field, value, changes);
  }

  const out = String(html).replace(headMatch[0], head);
  return { html: out, changes };
}

const META_MAP = {
  'description': 'description',
  'robots': 'robots',
  'og:title': 'ogTitle',
  'og:description': 'ogDescription',
  'og:image': 'ogImage',
  'og:url': 'ogUrl',
  'twitter:card': 'twitterCard',
  'twitter:title': 'twitterTitle',
  'twitter:description': 'twitterDescription',
  'twitter:image': 'twitterImage',
  'youst:schema-page-type': 'schemaPageType',
  'youst:schema-article-type': 'schemaArticleType',
  'youst:breadcrumb-title': 'breadcrumbTitle',
};

function readFields(html) {
  const s = String(html);
  const out = {
    title: null, description: null, robots: null, canonical: null,
    ogTitle: null, ogDescription: null, ogImage: null, ogUrl: null,
    twitterCard: null, twitterTitle: null, twitterDescription: null, twitterImage: null,
    schemaPageType: null, schemaArticleType: null, breadcrumbTitle: null,
  };

  const t = s.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (t) out.title = t[1];

  const readAttr = (attrs, name) => {
    const re = new RegExp('\\b' + name + '\\s*=\\s*(["\'])([\\s\\S]*?)\\1', 'i');
    const m = attrs.match(re);
    return m ? m[2] : null;
  };

  const metaRe = /<meta\b([^>]*?)\/?>/gi;
  let m;
  while ((m = metaRe.exec(s)) !== null) {
    const attrs = m[1];
    const content = readAttr(attrs, 'content');
    if (content === null) continue;
    const key = readAttr(attrs, 'name') || readAttr(attrs, 'property');
    if (!key) continue;
    const field = META_MAP[key.toLowerCase()];
    if (field && out[field] === null) out[field] = content;
  }

  const linkRe = /<link\b([^>]*?)\/?>/gi;
  while ((m = linkRe.exec(s)) !== null) {
    const rel = readAttr(m[1], 'rel');
    if (rel && rel.toLowerCase() === 'canonical') {
      const href = readAttr(m[1], 'href');
      if (href !== null) { out.canonical = href; break; }
    }
  }

  return out;
}

module.exports = { patchHtml, readFields, FIELDS };
