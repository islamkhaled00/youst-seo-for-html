#!/usr/bin/env node
/**
 * rankmadar cross — the checks that need the whole site, not one page.
 *
 *   node cli/cross-audit.mjs --site E:/_rankmadar_site_out [--out reports/cross.json]
 *                            [--threshold 0.8] [--max-compare 1200] [--no-near]
 */
import fs from 'node:fs';
import path from 'node:path';
import { crossAudit } from '../lib/cross.mjs';
import { loadMap } from '../lib/map.mjs';
import { listSitePages } from '../lib/page-row.mjs';
import { scanParallel } from '../lib/parallel.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const SITE = path.resolve(String(opt('site', '')));
if (!SITE || !fs.existsSync(SITE)) { console.error('usage: node cli/cross-audit.mjs --site <built-site> [--out file.json]'); process.exit(2); }
const OUT = String(opt('out', 'reports/cross-audit.json'));
const t0 = Date.now();
const stats = {};
const JOBS = Number(opt('jobs', 0));
const NO_CACHE = !!opt('no-cache', false);
const map = loadMap(SITE).map;
const rows = JOBS > 1
  ? await scanParallel(SITE, listSitePages(SITE), map, { shingles: !opt('no-near', false) }, JOBS)
  : null;
const res = crossAudit(SITE, {
  threshold: Number(opt('threshold', 0.8)),
  maxCompare: Number(opt('max-compare', 1200)),
  shingles: !opt('no-near', false),
  near: opt('near', false),
  stats,
  map,
  rows,
  cache: !NO_CACHE,
});
res.ms = Date.now() - t0;
fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.writeFileSync(path.resolve(OUT), JSON.stringify(res, null, 2) + '\n', 'utf8');

const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : '0%');
console.log('pages                  :', res.pages, '(' + res.ms + 'ms · cache hits ' + (stats.hits || 0) + '/' + ((stats.hits || 0) + (stats.misses || 0)) + (JOBS > 1 ? ' · jobs ' + JOBS : '') + ')');
console.log('duplicate titles       :', res.duplicateTitles, 'groups ·', res.duplicateTitlePages, 'pages', pct(res.duplicateTitlePages, res.pages));
console.log('duplicate descriptions :', res.duplicateDescriptions, 'groups ·', res.duplicateDescriptionPages, 'pages', pct(res.duplicateDescriptionPages, res.pages));
console.log('missing descriptions   :', res.emptyDescriptions);
console.log('near-duplicate pairs   :', res.nearDuplicates);
console.log('orphan pages           :', res.orphans, pct(res.orphans, res.pages));
console.log('hreflang not reciprocal:', res.hreflangBroken);
console.log('images without alt     :', res.imagesNoAlt, 'of', res.images);
console.log('written                :', path.resolve(OUT));
