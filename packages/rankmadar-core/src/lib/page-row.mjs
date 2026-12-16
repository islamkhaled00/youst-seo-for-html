/**
 * One page → one row. Single place that knows how to read a built page,
 * so the serial scan, the cache and the worker pool all agree.
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalize } from '../engine/ar.js';
import { findRegion } from './content-region.mjs';
import { measure } from './render-text.mjs';

export const SKIP_DIRS = new Set(['assets', 'img', 'media', 'fonts', 'data', '_seo', '__rankmadar', 'rankmadar-data', 'downloads']);

export function listSitePages(site) {
  const pages = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name.toLowerCase()) && !e.name.startsWith('.')) walk(path.join(dir, e.name)); continue; }
      if (/^index\.html?$/i.test(e.name)) pages.push(path.join(dir, e.name));
    }
  })(site);
  return pages;
}

export function shinglesOf(text, size = 3, maxWords = 700) {
  const w = normalize(text).split(' ').filter(Boolean).slice(0, maxWords);
  const set = new Set();
  for (let i = 0; i + size <= w.length; i++) set.add(w.slice(i, i + size).join(' '));
  return set;
}

export function pageRow(file, site, map, opts = {}) {
  const h = fs.readFileSync(file, 'utf8');
  const url = '/' + path.relative(site, file).split(path.sep).join('/').replace(/(^|\/)index\.html?$/i, '$1');
  const head = (h.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i) || [])[1] || '';
  const body = (h.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i) || [])[1] || h;
  const title = (head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
  const desc = (head.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)/i) || [])[1] || '';
  const links = [...body.matchAll(/<a\b[^>]*href=["']([^"']+)["']/gi)].map((m) => m[1]);
  const internal = links.filter((u) => u.startsWith('/') || u.startsWith('#')).map((u) => u.split('#')[0]).filter(Boolean);
  const text = body.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const hreflang = [...head.matchAll(/<link[^>]*hreflang=["']([^"']+)["'][^>]*href=["']([^"']+)["']/gi)].map((m) => ({ lang: m[1], href: m[2] }));
  let m = { words: 0, hiddenWords: 0 };
  try { m = measure(findRegion(h, map).html); } catch { /* keep zeros */ }

  return {
    file, url, title, desc,
    tKey: normalize(title), dKey: normalize(desc),
    words: text ? text.split(' ').length : 0,
    contentWords: m.words,
    hiddenWords: m.hiddenWords,
    noindex: /noindex/i.test((head.match(/<meta[^>]*name=["']robots["'][^>]*content=["']([^"']*)/i) || [])[1] || ''),
    canonical: (head.match(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)/i) || [])[1] || '',
    internal, hreflang,
    shingles: opts.shingles === false ? null : shinglesOf(text, opts.shingleSize || 3, opts.maxWords || 700),
    images: (body.match(/<img\b[^>]*>/gi) || []).length,
    noAlt: (body.match(/<img\b(?![^>]*\balt=["'][^"']+["'])[^>]*>/gi) || []).length,
  };
}

export default { pageRow, listSitePages, shinglesOf };
