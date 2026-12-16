#!/usr/bin/env node
/**
 * Proof that the new measurement changes numbers — on real pages, not opinion.
 *
 * For N pages it compares:
 *   old  = text of <main> with tags stripped (what the tool used to count)
 *   new  = visible text of the resolved content region (render-text.mjs)
 * and reports how many pages change their thin-page verdict at 300 words.
 *
 *   node cli/measure-proof.mjs --site E:/_rankmadar_site_out --limit 50
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadMap } from '../lib/map.mjs';
import { findRegion } from '../lib/content-region.mjs';
import { measure, measurePage } from '../lib/render-text.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const SITE = path.resolve(String(opt('site', '')));
const LIMIT = Number(opt('limit', 50));
const OUT = String(opt('out', 'reports/measure-proof.json'));
if (!SITE || !fs.existsSync(SITE)) { console.error('usage: node cli/measure-proof.mjs --site <site> [--limit 50]'); process.exit(2); }

const map = loadMap(SITE).map;
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (files.length >= LIMIT && files.length > 0) return;
    if (e.isDirectory()) { if (!/^(assets|img|media|fonts|data|_seo|__rankmadar|rankmadar-data|downloads)$/i.test(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name)); continue; }
    if (/^index\.html?$/i.test(e.name) && /factories/i.test(dir)) { files.push(path.join(dir, e.name)); if (files.length >= LIMIT) return; }
  }
})(SITE);

// old behaviour: strip tags inside <main>, count every token
function oldCount(html) {
  const m = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const seg = m ? m[1] : html;
  return seg.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
}

const rows = [];
let thinOld = 0, thinNew = 0, flippedToThin = 0, flippedToRich = 0, regionFromMap = 0;
let sumOld = 0, sumNew = 0, sumHidden = 0;

for (const f of files) {
  const html = fs.readFileSync(f, 'utf8');
  const url = '/' + path.relative(SITE, f).split(path.sep).join('/').replace(/(^|\/)index\.html?$/i, '$1');
  const old = oldCount(html);
  const region = findRegion(html, map);
  const m = measure(region.html);
  const pg = measurePage(html);
  if (region.source === 'map') regionFromMap++;
  sumOld += old; sumNew += m.words; sumHidden += m.hiddenWords;
  if (old < 300) thinOld++;
  if (m.words < 300) thinNew++;
  if (old >= 300 && m.words < 300) flippedToThin++;
  if (old < 300 && m.words >= 300) flippedToRich++;
  rows.push({ url, old, new: m.words, pageWords: pg.pageWords, hidden: m.hiddenWords, delta: m.words - old, ratio: m.hiddenRatio, region: region.selector, source: region.source });
}

const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : '0%');
const avg = (a) => (rows.length ? Math.round(a / rows.length) : 0);
const worst = [...rows].sort((a, b) => b.hidden - a.hidden).slice(0, 5);

const summary = {
  at: new Date().toISOString(), site: SITE, pages: rows.length,
  avgOld: avg(sumOld), avgNew: avg(sumNew), avgHidden: avg(sumHidden),
  thinOld, thinNew, flippedToThin, flippedToRich, regionFromMap,
  worst,
  rows,
};
fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.writeFileSync(path.resolve(OUT), JSON.stringify(summary, null, 1) + '\n', 'utf8');

console.log('pages                :', rows.length);
console.log('avg words (old→new)  :', avg(sumOld), '→', avg(sumNew), '(' + (avg(sumOld) ? ((100 * (avg(sumNew) - avg(sumOld))) / avg(sumOld)).toFixed(1) + '%' : '—') + ')');
console.log('hidden words / page  :', avg(sumHidden));
console.log('thin pages (<300)    :', thinOld, '→', thinNew, '· crossed down', flippedToThin, '· crossed up', flippedToRich);
console.log('region came from map :', regionFromMap + '/' + rows.length);
console.log('worst hidden pages   :');
for (const w of worst) console.log('  ', w.url, '· hidden', w.hidden, '(' + (w.ratio * 100).toFixed(0) + '%)');
console.log('report:', path.resolve(OUT));
