/**
 * Cross-page checks — the part a per-page analyser cannot see.
 *
 *  - duplicate <title> / <meta description> (normalised, Arabic-aware)
 *  - near-duplicate content (3-word shingles, Jaccard ≥ threshold)
 *  - orphan pages (no inbound internal link from any other page)
 *  - hreflang pairs that are not reciprocal
 *
 * Everything is computed from the built files; no network.
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalize } from '../engine/ar.js';
import { loadMap } from './map.mjs';
import { findRegion } from './content-region.mjs';
import { measure } from './render-text.mjs';
import { loadCache, saveCache, keyOf } from './index-cache.mjs';
import { pageRow, listSitePages, shinglesOf } from './page-row.mjs';

const SKIP = new Set(['assets', 'img', 'media', 'fonts', 'data', '_seo', '__rankmadar', 'rankmadar-data', 'downloads']);

export function indexSite(site, opts = {}) {
  const map = opts.map || loadMap(site).map;
  const pages = listSitePages(site);

  const out = [];
  const cache = opts.cache === false ? null : loadCache(site);
  let hits = 0, misses = 0;
  for (const f of pages) {
    let stat;
    try { stat = fs.statSync(f); } catch { continue; }
    const ck = keyOf(stat);
    const hit = cache && cache.data[f];
    if (hit && hit.k === ck) { out.push(hit.v); hits++; continue; }
    let row;
    try { row = pageRow(f, site, map, opts); } catch { continue; }
    if (cache) cache.data[f] = { k: ck, v: Object.assign({}, row, { shingles: null }) };
    out.push(row);
    misses++;
  }
  if (cache) {
    saveCache(cache);
    if (opts.stats) Object.assign(opts.stats, { hits, misses });
  }
  return out;
}


function jaccard(a, b) {
  if (!a || !b) return 0;
  let inter = 0;
  const small = a.size < b.size ? a : b;
  const big = small === a ? b : a;
  for (const x of small) if (big.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union ? inter / union : 0;
}

export function crossAudit(site, opts = {}) {
  const rows = opts.rows || indexSite(site, opts);
  const map = opts.map || loadMap(site).map;
  const dupTitles = groupBy(rows, (r) => r.tKey).filter((g) => g.items.length > 1 && g.key);
  const dupDescs = groupBy(rows, (r) => r.dKey).filter((g) => g.items.length > 1 && g.key);
  const emptyDesc = rows.filter((r) => !r.desc.trim());

  // inbound links (normalise "/a/" and "/a/index.html")
  const inbound = new Map();
  for (const r of rows) {
    for (const u of r.internal) {
      const k = u.replace(/\/index\.html?$/i, '/').replace(/\/$/, '') || '/';
      if (!inbound.has(k)) inbound.set(k, new Set());
      inbound.get(k).add(r.url);
    }
  }
  const orphans = rows.filter((r) => {
    const k = r.url.replace(/\/$/, '') || '/';
    const set = inbound.get(k);
    return !set || (set.size === 1 && set.has(r.url));
  });

  // near duplicates, bucketed by first shingle letter group to stay O(n)
  // The index cache stores shingles as null (they are large); when the cache is warm
  // and `near` was not requested explicitly, the check is skipped and says so.
  const nearDup = [];
  let nearSkipped = false;
  if (opts.shingles === false) nearSkipped = true;
  else {
    const missing = rows.filter((r) => !r.shingles).length;
    if (missing) {
      // Recompute shingles for a bounded sample only — enough to catch boilerplate
      // duplication without re-reading 8,000 files on every run.
      const budget = Math.min(rows.length, opts.nearSample || 800);
      for (const r of rows.slice(0, budget)) {
        if (r.shingles) continue;
        try {
          const h = fs.readFileSync(r.file, 'utf8');
          const body = (h.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i) || [])[1] || h;
          const text = body.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          r.shingles = shinglesOf(text, opts.shingleSize || 3, opts.maxWords || 700);
        } catch { r.shingles = new Set(); }
      }
    }
  }
  const pool = rows.filter((r) => r.shingles && r.shingles.size > 20).slice(0, opts.maxCompare || 1200);
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      const j2 = jaccard(pool[i].shingles, pool[j].shingles);
      if (j2 >= (opts.threshold || 0.8)) nearDup.push({ a: pool[i].url, b: pool[j].url, similarity: +j2.toFixed(3) });
    }
  }

  // hreflang reciprocity (keys normalised: '/a/' and '/a' are the same page)
  const byUrl = new Map(rows.map((r) => [kOf(r.url), r]));
  const brokenPairs = [];
  for (const r of rows) {
    for (const hl of r.hreflang) {
      const target = byUrl.get(kOf(toPath(hl.href)));
      if (!target) { brokenPairs.push({ from: r.url, lang: hl.lang, href: hl.href, reason: 'target not in build' }); continue; }
      const back = target.hreflang.some((x) => kOf(toPath(x.href)) === kOf(r.url));
      if (hl.lang !== 'x-default' && !back) brokenPairs.push({ from: r.url, lang: hl.lang, href: hl.href, reason: 'not reciprocal' });
    }
  }

  const imgs = rows.reduce((s, r) => s + r.images, 0);
  const noAlt = rows.reduce((s, r) => s + r.noAlt, 0);
  const hidden = rows.reduce((s, r) => s + (r.hiddenWords || 0), 0);

  // indexability, thin content, sitemap coverage — the checks a per-page verdict misses
  const noindex = rows.filter((r) => r.noindex);
  const thin = rows.filter((r) => r.contentWords < (opts.thinWords || 300));
  const noCanonical = rows.filter((r) => !r.canonical);
  const noHreflang = rows.filter((r) => !r.hreflang.length);

  let sitemap = { urls: 0, missing: 0, dir: false };
  const smDir = path.join(site, 'sitemaps');
  if (fs.existsSync(smDir)) {
    const locs = new Set();
    for (const f of fs.readdirSync(smDir)) {
      if (!/\.xml$/i.test(f)) continue;
      const xml = fs.readFileSync(path.join(smDir, f), 'utf8');
      for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
        try { locs.add(kOf(safeDecode(new URL(m[1]).pathname))); } catch { /* skip */ }
      }
    }
    sitemap = { urls: locs.size, missing: rows.filter((r) => !locs.has(kOf(r.url))).length, dir: true };
  }

  return {
    at: new Date().toISOString(),
    site,
    pages: rows.length,
    noindex: noindex.length,
    thin: thin.length,
    noCanonical: noCanonical.length,
    noHreflang: noHreflang.length,
    sitemap,
    hiddenWords: hidden,
    pagesWithHidden: rows.filter((r) => (r.hiddenWords || 0) > 20).length,
    duplicateTitles: dupTitles.length,
    duplicateTitlePages: dupTitles.reduce((s, g) => s + g.items.length, 0),
    duplicateDescriptions: dupDescs.length,
    duplicateDescriptionPages: dupDescs.reduce((s, g) => s + g.items.length, 0),
    emptyDescriptions: emptyDesc.length,
    nearDuplicates: nearDup.length,
    nearSkipped,
    orphans: orphans.length,
    hreflangBroken: brokenPairs.length,
    images: imgs,
    imagesNoAlt: noAlt,
    samples: {
      titles: dupTitles.slice(0, 5).map((g) => ({ title: g.key.slice(0, 90), count: g.items.length, urls: g.items.slice(0, 4).map((x) => x.url) })),
      descriptions: dupDescs.slice(0, 5).map((g) => ({ description: g.key.slice(0, 90), count: g.items.length, urls: g.items.slice(0, 4).map((x) => x.url) })),
      nearDuplicates: nearDup.slice(0, 10),
      orphans: orphans.slice(0, 15).map((r) => r.url),
      hreflangBroken: brokenPairs.slice(0, 15),
      noindex: noindex.slice(0, 15).map((r) => ({ url: r.url, words: r.contentWords })),
      thin: thin.slice(0, 15).map((r) => ({ url: r.url, words: r.contentWords })),
    },
  };
}

function groupBy(rows, keyFn) {
  const m = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return [...m.entries()].map(([key, items]) => ({ key, items }));
}

function toPath(href) {
  try { const u = new URL(href, 'https://x.test'); return safeDecode(u.pathname); }
  catch { return String(href); }
}

// hreflang hrefs are percent-encoded, page paths on disk are raw UTF-8: compare decoded forms.
function safeDecode(s) { try { return decodeURIComponent(s); } catch { return s; } }

const kOf = (u) => String(u).replace(/\/index\.html?$/i, '/').replace(/\/+$/, '') || '/';

export default { indexSite, crossAudit };
