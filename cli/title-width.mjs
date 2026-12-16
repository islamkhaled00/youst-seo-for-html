#!/usr/bin/env node
/**
 * Real title width — measured in a browser, not estimated from characters.
 *
 * Yoast judges the SEO title in pixels (≈600px at 20px Arial), because "60
 * characters" is a different width in Arabic than in Latin. This walks every
 * page, measures its <title> with canvas metrics, and writes a map the editor
 * and the server can read.
 *
 *   node cli/title-width.mjs --site E:/_rankmadar_site_out            # all pages
 *   node cli/title-width.mjs --site ... --limit 200 --font "20px Arial"
 */
import fs from 'node:fs';
import path from 'node:path';
import { withBrowser, measureTitleWidths } from '../lib/cdp.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const SITE = path.resolve(String(opt('site', '')));
const LIMIT = Number(opt('limit', 0));
const FONT = String(opt('font', '20px Arial, sans-serif'));
const MAX = Number(opt('max', 600));
const OUT = String(opt('out', 'rankmadar-data/title-width.json'));
if (!SITE || !fs.existsSync(SITE)) { console.error('usage: node cli/title-width.mjs --site <site> [--limit N] [--font "..."]'); process.exit(2); }

const SKIP = new Set(['assets', 'img', 'media', 'fonts', 'data', '_seo', '__rankmadar', 'rankmadar-data', 'downloads']);
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name.toLowerCase()) && !e.name.startsWith('.')) walk(path.join(dir, e.name)); continue; }
    if (/^index\.html?$/i.test(e.name)) files.push(path.join(dir, e.name));
  }
})(SITE);

/** Decode the entities that change length (`&amp;` → `&`), so chars match what a reader sees. */
const decodeLen = (s) => String(s)
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');

const pages = [];
for (const f of files) {
  let html; try { html = fs.readFileSync(f, 'utf8'); } catch { continue; }
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) continue;
  const url = '/' + path.relative(SITE, f).split(path.sep).join('/').replace(/(^|\/)index\.html?$/i, '$1');
  const title = m[1].replace(/\s+/g, ' ').trim();
  pages.push({ url, title: decodeLen(title), chars: decodeLen(title).length });
  if (LIMIT && pages.length >= LIMIT) break;
}

const t0 = Date.now();
const widths = await withBrowser(async (api) => measureTitleWidths(api, pages.map((p) => p.title), FONT));
const measuredAt = new Date().toISOString();

const map = {};
let over = 0, near = 0, okCount = 0;
const overSamples = [];
pages.forEach((p, i) => {
  const px = widths[i];
  map[p.url] = { px, chars: p.chars, title: p.title };
  if (px > MAX) { over++; if (overSamples.length < 12) overSamples.push({ url: p.url, px, chars: p.chars }); }
  else if (px > MAX * 0.93) near++;
  else okCount++;
});

const outFile = path.isAbsolute(OUT) ? OUT : path.join(SITE, OUT);
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({ at: measuredAt, site: SITE, font: FONT, max: MAX, pages: map }, null, 0));

const pct = (a) => ((100 * a) / pages.length).toFixed(1) + '%';
console.log('pages measured :', pages.length, '(' + (Date.now() - t0) + 'ms, font ' + FONT + ')');
console.log('width > ' + MAX + 'px   :', over, '(' + pct(over) + ')');
console.log('width 558–' + MAX + 'px :', near, '(' + pct(near) + ')');
console.log('width within   :', okCount, '(' + pct(okCount) + ')');
console.log('written        :', outFile);
if (overSamples.length) {
  console.log('أمثلة تتجاوز الحد:');
  for (const s of overSamples) console.log('  ' + s.url, '·', s.px + 'px ·', s.chars + ' حرف');
}
