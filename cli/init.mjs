#!/usr/bin/env node
/**
 * rankmadar init — describe any static site for the editor, without editing code.
 *
 * Reads the built HTML on disk, derives: the domain (from <link rel=canonical>),
 * the sections (first URL segment, with page counts), which template markers
 * exist (fact table, product cards, intro paragraph, region), and writes
 * `rankmadar.map.json`. The editor and the server read that file.
 *
 *   node cli/init.mjs --site E:/_rankmadar_site_out [--out rankmadar.map.json] [--dry]
 */
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_MAP } from '../lib/map.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const SITE = path.resolve(String(opt('site', '')));
const OUT = String(opt('out', 'rankmadar.map.json'));
const DRY = !!opt('dry', false);
if (!SITE || !fs.existsSync(SITE)) { console.error('usage: node cli/init.mjs --site <built-site> [--out rankmadar.map.json]'); process.exit(2); }

const SKIP = new Set(DEFAULT_MAP.pages.skip.map((s) => s.toLowerCase()));
const pages = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name.toLowerCase()) && !e.name.startsWith('.')) walk(path.join(dir, e.name)); continue; }
    if (/^index\.html?$/i.test(e.name)) pages.push(path.join(dir, e.name));
  }
})(SITE);

const urlOf = (f) => '/' + path.relative(SITE, f).split(path.sep).join('/').replace(/(^|\/)index\.html?$/i, '$1');
const seg = (u) => (u.split('/').filter(Boolean)[0] || '(root)');

const stat = { pages: pages.length, domain: '', langs: new Set(), markers: {}, segs: {} };
for (const f of pages) {
  let h = '';
  try { h = fs.readFileSync(f, 'utf8'); } catch { continue; }
  const s = seg(urlOf(f));
  const rec = stat.segs[s] || (stat.segs[s] = { pages: 0, dl: 0, prod: 0, facts: 0, lead: 0, h1: 0, schema: 0, title: 0, desc: 0, canon: 0 });
  rec.pages++;
  if (!stat.domain) { const m = h.match(/<link[^>]*rel=["']canonical["'][^>]*href=["'](https?:\/\/[^\/"']+)/i); if (m) stat.domain = m[1]; }
  const lm = h.match(/<html[^>]*lang=["']([a-z-]+)/i); if (lm) stat.langs.add(lm[1].toLowerCase());
  if (/<dl\b/i.test(h)) rec.dl++;
  if (/<article[^>]*class="[^"]*\bprod\b/i.test(h)) rec.prod++;
  if (/class="[^"]*\bsx-facts\b/i.test(h)) rec.facts++;
  if (/<p[^>]*class="[^"]*\blead\b/i.test(h) || /data-seo="intro"/.test(h)) rec.lead++;
  if (/<h1\b/i.test(h)) rec.h1++;
  if (/application\/ld\+json/i.test(h)) rec.schema++;
  if (/<title[^>]*>\s*\S/i.test(h)) rec.title++;
  if (/name=["']description["']/i.test(h)) rec.desc++;
  if (/rel=["']canonical["']/i.test(h)) rec.canon++;
  for (const [k, re] of Object.entries({
    main: /<main\b/i, dl: /<dl\b/i, prod: /<article[^>]*class="[^"]*\bprod\b/i,
    facts: /class="[^"]*\bsx-facts\b/i, lead: /<p[^>]*class="[^"]*\blead\b/i,
    breadcrumb: /BreadcrumbList/, hreflang: /hreflang=/i,
  })) stat.markers[k] = (stat.markers[k] || 0) + (re.test(h) ? 1 : 0);
}

const segs = Object.entries(stat.segs).sort((a, b) => b[1].pages - a[1].pages);
const big = segs.filter(([, v]) => v.pages >= 3 && v.pages / stat.pages >= 0.002);

const LABELS = { factories: 'بيانات المصنع', products: 'بيانات المنتج', projects: 'بيانات المشروع', market: 'السوق', articles: 'مقال', blog: 'مقال', events: 'فعالية', awards: 'جائزة', en: 'English' };
const types = {};
for (const [name, v] of big) {
  if (name === '(root)') continue;
  const kind = v.prod ? 'item' : v.facts ? 'facts' : v.dl ? 'table' : 'page';
  types[name] = {
    path: '/' + name + '/',
    label: LABELS[name] || name,
    kind,
    markers: { table: v.dl > 0, item: v.prod > 0, facts: v.facts > 0, intro: v.lead > 0 },
    pages: v.pages,
  };
}

const map = JSON.parse(JSON.stringify(DEFAULT_MAP));
map.site.url = stat.domain || '';
map.site.lang = (stat.langs.values().next().value || 'ar');
map.site.dir = map.site.lang.startsWith('ar') || map.site.lang.startsWith('he') ? 'rtl' : 'ltr';
map.types = types;
map.detected = {
  at: new Date().toISOString(),
  site: SITE,
  pages: stat.pages,
  languages: [...stat.langs],
  markers: stat.markers,
  sections: segs.slice(0, 15).map(([k, v]) => ({ section: k, pages: v.pages, table: v.dl, item: v.prod, facts: v.facts, intro: v.lead, h1: v.h1, schema: v.schema })),
};

const text = JSON.stringify(map, null, 2) + '\n';
if (!DRY) fs.writeFileSync(path.resolve(OUT), text, 'utf8');

console.log('site      :', SITE);
console.log('pages     :', stat.pages);
console.log('domain    :', map.site.url || '(no canonical found)');
console.log('languages :', [...stat.langs].join(', '), '· dir', map.site.dir);
console.log('markers   :', Object.entries(stat.markers).map(([k, v]) => k + '=' + v).join(' · '));
console.log('sections  :');
for (const [k, v] of big) console.log('  /' + (k === '(root)' ? '' : k + '/'), '· pages', v.pages, v.prod ? '· item' : '', v.facts ? '· facts' : '', v.dl ? '· dl' : '', v.lead ? '· intro' : '');
console.log(DRY ? '(dry run — nothing written)' : 'written   : ' + path.resolve(OUT));
