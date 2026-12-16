#!/usr/bin/env node
/**
 * rankmadar gsc — what Google actually did with the pages.
 *
 *   node cli/gsc.mjs --key key.json --property https://madeinegyptgate.com/ --inspect 25
 *   node cli/gsc.mjs --key key.json --property sc-domain:example.com --sitemaps
 *
 * Reads nothing from the site: this is Google's own state, the one thing a file
 * audit cannot know.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadKey, getToken, inspectUrl, sitemaps, searchAnalytics } from '../lib/gsc.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const KEY = String(opt('key', ''));
const PROPERTY = String(opt('property', ''));
const SITE = String(opt('site', ''));
const LIMIT = Number(opt('inspect', 0));
const OUT = String(opt('out', 'reports/gsc.json'));
if (!PROPERTY) { console.error('usage: node cli/gsc.mjs --property https://site/ [--key key.json] [--inspect N] [--site built-dir]'); process.exit(2); }

const t0 = Date.now();
const key = loadKey(KEY || undefined);
const token = await getToken(key);

const report = { at: new Date().toISOString(), property: PROPERTY, sitemaps: [], inspect: [], analytics: null };

try { report.sitemaps = await sitemaps(token, PROPERTY); } catch (e) { report.sitemapError = e.message; }

const urls = [];
if (LIMIT) {
  if (SITE && fs.existsSync(SITE)) {
    const files = [];
    (function walk(dir) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (files.length >= LIMIT) return;
        if (e.isDirectory()) { if (!/^(assets|img|media|fonts|data|_seo|__rankmadar|rankmadar-data|downloads)$/i.test(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name)); continue; }
        if (/^index\.html?$/i.test(e.name) && /factories/i.test(dir)) { files.push(path.join(dir, e.name)); if (files.length >= LIMIT) return; }
      }
    })(path.resolve(SITE));
    const base = PROPERTY.replace(/\/$/, '');
    for (const f of files) {
      const rel = path.relative(path.resolve(SITE), f).split(path.sep).join('/').replace(/(^|\/)index\.html?$/i, '$1');
      urls.push(base + '/' + rel.replace(/^\//, ''));
    }
  } else {
    console.error('--inspect يحتاج --site لتوليد قائمة الروابط');
  }
}

for (const u of urls) {
  try { report.inspect.push(await inspectUrl(token, PROPERTY, u)); }
  catch (e) { report.inspect.push({ url: u, error: e.message }); }
}

try { report.analytics = await searchAnalytics(token, PROPERTY, { rowLimit: 50 }); } catch (e) { report.analyticsError = e.message; }

fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.writeFileSync(path.resolve(OUT), JSON.stringify(report, null, 2) + '\n', 'utf8');

const byVerdict = {};
for (const r of report.inspect) byVerdict[r.verdict || r.error || '—'] = (byVerdict[r.verdict || r.error || '—'] || 0) + 1;
console.log('property   :', PROPERTY, '(' + (Date.now() - t0) + 'ms)');
console.log('sitemaps   :', report.sitemaps.length, report.sitemapError ? '· ' + report.sitemapError : '');
if (LIMIT) console.log('inspected  :', report.inspect.length, '·', JSON.stringify(byVerdict));
if (report.analytics) console.log('analytics  :', report.analytics.start, '→', report.analytics.end, '·', report.analytics.rows.length, 'صف');
console.log('report     :', path.resolve(OUT));
