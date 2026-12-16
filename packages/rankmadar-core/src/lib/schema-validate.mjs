/**
 * JSON-LD validator — does the structured data actually qualify?
 *
 * Counting `@type` proves a block exists, not that Google can use it. Each rich
 * result type has required properties; missing one means no rich result, no
 * matter how pretty the JSON looks.
 */
import fs from 'node:fs';
import path from 'node:path';

const REQUIRED = {
  Organization: ['name', 'url'],
  LocalBusiness: ['name', 'address'],
  Store: ['name', 'address'],
  Restaurant: ['name', 'address'],
  Product: ['name', 'image'],
  Offer: ['price', 'priceCurrency'],
  AggregateOffer: ['lowPrice', 'priceCurrency'],
  Article: ['headline', 'image', 'datePublished', 'author'],
  NewsArticle: ['headline', 'image', 'datePublished', 'author'],
  BlogPosting: ['headline', 'image', 'datePublished', 'author'],
  BreadcrumbList: ['itemListElement'],
  WebSite: ['name', 'url'],
  WebPage: ['name'],
  ProfilePage: ['mainEntity'],
  FAQPage: ['mainEntity'],
  Event: ['name', 'startDate', 'location'],
  JobPosting: ['title', 'datePosted', 'hiringOrganization'],
  VideoObject: ['name', 'thumbnailUrl', 'uploadDate'],
};

const LD = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
export function extractLd(html) {
  const blocks = [];
  for (const m of String(html).matchAll(LD)) {
    const raw = m[1].trim();
    try {
      const data = JSON.parse(raw);
      blocks.push({ ok: true, data });
    } catch (e) {
      blocks.push({ ok: false, error: e.message, raw: raw.slice(0, 200) });
    }
  }
  return blocks;
}

function nodesOf(data) {
  const out = [];
  const push = (n) => { if (n && typeof n === 'object') out.push(n); };
  if (Array.isArray(data)) data.forEach(push);
  else if (data && Array.isArray(data['@graph'])) data['@graph'].forEach(push);
  else push(data);
  return out;
}

function typeList(node) {
  const t = node['@type'];
  return Array.isArray(t) ? t : t ? [String(t)] : [];
}

/** Validate one page. Returns {types, issues, valid}. */
export function validateLd(html) {
  const blocks = extractLd(html);
  const issues = [];
  const types = [];
  let nodes = 0;

  for (const b of blocks) {
    if (!b.ok) { issues.push({ type: '(parse)', missing: ['JSON صالح'], fatal: true, error: b.error }); continue; }
    for (const node of nodesOf(b.data)) {
      nodes++;
      for (const t of typeList(node)) {
        types.push(t);
        const req = REQUIRED[t];
        if (!req) continue;
        const missing = req.filter((k) => {
          const v = node[k];
          return v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
        });
        if (missing.length) issues.push({ type: t, missing });
      }
    }
  }
  return { blocks: blocks.length, nodes, types, issues, valid: issues.length === 0 };
}

export function schemaAudit(site, opts = {}) {
  const SKIP = new Set(['assets', 'img', 'media', 'fonts', 'data', '_seo', '__rankmadar', 'rankmadar-data', 'downloads']);
  const pages = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!SKIP.has(e.name.toLowerCase()) && !e.name.startsWith('.')) walk(path.join(dir, e.name)); continue; }
      if (/^index\.html?$/i.test(e.name)) pages.push(path.join(dir, e.name));
    }
  })(site);

  const byType = {};
  const bad = [];
  let pagesWithLd = 0, pagesWithout = 0, pagesInvalidJson = 0;

  for (const f of pages) {
    const url = '/' + path.relative(site, f).split(path.sep).join('/').replace(/(^|\/)index\.html?$/i, '$1');
    let html;
    try { html = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const r = validateLd(html);
    if (!r.blocks) { pagesWithout++; continue; }
    pagesWithLd++;
    if (r.issues.some((i) => i.fatal)) pagesInvalidJson++;
    for (const t of r.types) {
      const rec = byType[t] || (byType[t] = { pages: 0, missing: {} });
      rec.pages++;
    }
    for (const i of r.issues) {
      if (i.fatal) continue;
      const rec = byType[i.type] || (byType[i.type] = { pages: 0, missing: {} });
      for (const k of i.missing) rec.missing[k] = (rec.missing[k] || 0) + 1;
    }
    if (r.issues.length) bad.push({ url, issues: r.issues.slice(0, 4) });
  }

  return { at: new Date().toISOString(), site, pages: pages.length, pagesWithLd, pagesWithout, pagesInvalidJson, byType, samples: bad.slice(0, 25) };
}

export default { validateLd, schemaAudit, extractLd };
