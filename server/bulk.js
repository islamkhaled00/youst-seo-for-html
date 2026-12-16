/**
 * Bulk page pipeline. One page in → { html, changes } out. Pure (no fs), so it is unit-testable and the
 * server can run it as a dry-run (plan) or for real (apply) with identical results.
 *
 * rules = {
 *   head: { titleTemplate, descTemplate, onlyMissing, robots, canonical, ogFromSeo },
 *   body: { find, replace, regex, authorId, authorPlacement, fillAlt },
 *   schema: true|false
 * }
 * Template variables (Yoast-style): %%title%% %%h1%% %%sitename%% %%sep%% %%excerpt%% %%slug%%
 */
const path = require('node:path');
const { patchHtml, readFields } = require('../engine/patch.js');
const { buildSchema, applySchema, authorsInHtml, readDates, stripTags } = require('../engine/schema.js');

/** Same region rule as the server: lone <article>, else lone <main>, else <body>. Returns inner offsets. */
function findRegion(html) {
  const lower = html.toLowerCase();
  const tryTag = (tag, single) => {
    const opens = [...html.matchAll(new RegExp('<' + tag + '\\b[^>]*>', 'gi'))];
    if (!opens.length || (single && opens.length > 1)) return null;
    const start = opens[0].index + opens[0][0].length;
    const end = lower.lastIndexOf('</' + tag + '>');
    return end < start ? null : { tag, start, end };
  };
  return tryTag('article', true) || tryTag('main', true) || tryTag('body', true);
}

function excerpt(regionHtml, max = 155) {
  const m = regionHtml.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
  const t = stripTags(m ? m[1] : regionHtml);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 60)).trim();
}

function fillTemplate(tpl, vars) {
  return String(tpl).replace(/%%(\w+)%%/g, (_, k) => (vars[k] != null ? vars[k] : '')).replace(/\s+/g, ' ').replace(/(\s*[|\-–—·]\s*)+$/, '').trim();
}

function urlPathFor(rel) { return '/' + rel.replace(/(^|\/)index\.html?$/i, '$1'); }

const altFromSrc = (src) => decodeURIComponent(String(src).split(/[?#]/)[0].split('/').pop() || '').replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim();

/**
 * @param {string} html
 * @param {object} ctx { rel, site, authors, nameForPath }
 */
function processPage(html, rules, ctx) {
  const changes = [];
  let out = html;
  const r = rules || {};
  const urlPath = urlPathFor(ctx.rel);

  // ---- body operations (offsets computed on the untouched file) ----
  if (r.body) {
    const reg = findRegion(out);
    if (reg) {
      let inner = out.slice(reg.start, reg.end); const before = inner;
      const b = r.body;
      if (b.find) {
        let re;
        try { re = b.regex ? new RegExp(b.find, 'g') : new RegExp(b.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'); }
        catch (e) { throw new Error('bad regex: ' + e.message); }
        inner = inner.replace(re, () => b.replace || '');
        if (inner !== before) changes.push('body:replace');
      }
      if (b.fillAlt) {
        let n = 0;
        inner = inner.replace(/<img\b([^>]*?)(\/?)>/gi, (all, attrs, slash) => {
          if (/\balt\s*=/i.test(attrs)) return all;
          const src = (attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i) || [])[1];
          const alt = src ? altFromSrc(src) : '';
          if (!alt) return all; n++;
          return '<img' + attrs + ' alt="' + alt.replace(/"/g, '&quot;') + '"' + slash + '>';
        });
        if (n) changes.push('body:alt×' + n);
      }
      if (b.authorId && ctx.boxFor) {
        const a = (ctx.authors || []).find((x) => x.id === b.authorId);
        if (a && !new RegExp('data-rankmadar-author=["\']' + a.id + '["\']').test(inner)) {
          inner = inner.replace(/\s*$/, '') + '\n' + ctx.boxFor(a) + '\n';
          changes.push('body:author+' + a.id);
        }
      }
      if (inner !== before) out = out.slice(0, reg.start) + inner + out.slice(reg.end);
    }
  }

  // ---- head fields ----
  const reg2 = findRegion(out);
  const regionHtml = reg2 ? out.slice(reg2.start, reg2.end) : '';
  const cur = readFields(out);
  const h1 = stripTags((regionHtml.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
  // Re-running a template must not stack "| Site" again: strip a suffix we may have added earlier.
  const sep0 = (ctx.site && ctx.site.sep) || '|', name0 = (ctx.site && ctx.site.name) || '';
  let baseTitle = stripTags(cur.title || '');
  if (name0) {
    const suffix = new RegExp('(\\s*' + sep0.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*' + name0.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')+\\s*$');
    baseTitle = baseTitle.replace(suffix, '').trim() || baseTitle;
  }
  const vars = {
    title: baseTitle, h1, sitename: (ctx.site && ctx.site.name) || '', sep: (ctx.site && ctx.site.sep) || '|',
    excerpt: excerpt(regionHtml), slug: urlPath.replace(/^\/|\/$/g, '').split('/').pop() || '',
  };
  const fields = {};
  if (r.head) {
    const h = r.head;
    const setIf = (key, val) => {
      if (val == null || val === '') return;
      if (h.onlyMissing && cur[key]) return;
      if (cur[key] !== val) fields[key] = val;
    };
    if (h.titleTemplate) setIf('title', fillTemplate(h.titleTemplate, vars));
    if (h.descTemplate) setIf('description', fillTemplate(h.descTemplate, vars));
    if (h.robots) setIf('robots', h.robots);
    if (h.canonical && ctx.site && ctx.site.url) setIf('canonical', new URL(ctx.site.url).origin + urlPath);
    if (h.ogFromSeo) {
      const t = fields.title || cur.title, d = fields.description || cur.description;
      setIf('ogTitle', t); setIf('ogDescription', d);
      setIf('twitterTitle', t); setIf('twitterDescription', d);
      if (!cur.twitterCard) fields.twitterCard = 'summary_large_image';
      if (ctx.site && ctx.site.url) setIf('ogUrl', new URL(ctx.site.url).origin + urlPath);
    }
  }
  if (Object.keys(fields).length) {
    const res = patchHtml(out, fields);
    if (res.error) { changes.push('skip:' + res.error); return { html, changes, skipped: res.error }; }
    if (res.html !== out) { out = res.html; changes.push(...Object.keys(fields).map((k) => '~' + k)); }
  }

  // ---- schema ----
  if (r.schema) {
    const f = readFields(out);
    const reg3 = findRegion(out);
    const body = reg3 ? out.slice(reg3.start, reg3.end) : '';
    const dates = readDates(out);
    const sch = buildSchema({
      site: ctx.site, urlPath, title: stripTags(f.title || ''), description: f.description || '', ogImage: f.ogImage || '',
      canonical: f.canonical || '', lang: (out.match(/<html[^>]*\blang=["']([^"']+)["']/i) || [])[1] || '',
      h1: stripTags((body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || ''),
      pageType: f.schemaPageType, articleType: f.schemaArticleType, breadcrumbTitle: f.breadcrumbTitle,
      authors: authorsInHtml(body, ctx.authors), nameForPath: ctx.nameForPath, published: dates.published, modified: dates.modified,
    });
    const next = applySchema(out, sch);
    if (next !== out) { out = next; changes.push('schema'); }
  }
  return { html: out, changes };
}

module.exports = { processPage, fillTemplate, findRegion, excerpt, urlPathFor };
