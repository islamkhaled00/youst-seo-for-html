/**
 * Live crawl — what the server actually returns, not what the files say.
 *
 * A file audit cannot see a 404 caused by the hosting layer, a redirect chain
 * added by a CDN, or a page blocked by the WAF. This walks the sitemap and
 * records status / redirects / time-to-first-byte for every URL.
 *
 *   node cli/crawl.mjs --site E:/_rankmadar_site_out --base http://127.0.0.1:4757 --limit 200 --jobs 8
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const SITE = path.resolve(String(opt('site', '.')));
const BASE = String(opt('base', '')).replace(/\/$/, '');
const LIMIT = Number(opt('limit', 0));
const JOBS = Math.max(1, Math.min(Number(opt('jobs', 6)), 24));
const OUT = String(opt('out', 'reports/crawl.json'));

if (!BASE) { console.error('usage: node cli/crawl.mjs --base http://host[:port] [--site dir] [--limit N] [--jobs 6]'); process.exit(2); }

/** URLs from sitemaps/ (falls back to the built pages). */
function sitemapUrls(site) {
  const dir = path.join(site, 'sitemaps');
  const urls = [];
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      if (!/\.xml$/i.test(f)) continue;
      const xml = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) urls.push(m[1]);
    }
  }
  return [...new Set(urls)];
}

const urls = sitemapUrls(SITE).slice(0, LIMIT || undefined);
if (!urls.length) { console.error('لا توجد URLs (مجلد sitemaps غير موجود)'); process.exit(2); }

const rows = [];
let cursor = 0;
const t0 = Date.now();

async function worker() {
  while (cursor < urls.length) {
    const abs = urls[cursor++];
    const target = BASE + new URL(abs).pathname + new URL(abs).search;
    const chain = [];
    let res, start = Date.now(), ttfb = 0;
    try {
      let url = target;
      for (let hop = 0; hop < 6; hop++) {
        res = await fetch(url, { redirect: 'manual', headers: { 'user-agent': 'RankMadarCrawl/1.0' } });
        if (ttfb === 0) ttfb = Date.now() - start;
        const loc = res.headers.get('location');
        if ([301, 302, 303, 307, 308].includes(res.status) && loc) { chain.push({ from: url, to: new URL(loc, url).toString(), status: res.status }); url = new URL(loc, url).toString(); continue; }
        break;
      }
      const len = Number(res.headers.get('content-length') || 0);
      rows.push({ url: new URL(abs).pathname, status: res.status, ttfb, ms: Date.now() - start, chain, bytes: len, type: res.headers.get('content-type') || '', robots: res.headers.get('x-robots-tag') || '' });
    } catch (e) {
      rows.push({ url: new URL(abs).pathname, error: e.message, ms: Date.now() - start, chain });
    }
  }
}

await Promise.all(Array.from({ length: JOBS }, worker));

const byStatus = {};
for (const r of rows) { const k = r.error ? 'error' : String(r.status); byStatus[k] = (byStatus[k] || 0) + 1; }
const bad = rows.filter((r) => r.error || r.status >= 400);
const slow = [...rows].filter((r) => !r.error).sort((a, b) => b.ttfb - a.ttfb).slice(0, 10);
const chains = rows.filter((r) => r.chain && r.chain.length);
const avg = (k) => Math.round(rows.reduce((s, r) => s + (r[k] || 0), 0) / rows.length);

const out = {
  at: new Date().toISOString(), base: BASE, urls: urls.length, concurrency: JOBS,
  ms: Date.now() - t0, byStatus, avgTtfb: avg('ttfb'), avgBytes: avg('bytes'),
  broken: bad.length, redirectChains: chains.length, slow, bad: bad.slice(0, 50), chains: chains.slice(0, 20), rows,
};
fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.writeFileSync(path.resolve(OUT), JSON.stringify(out, null, 1) + '\n', 'utf8');

console.log('urls        :', urls.length, '(' + out.ms + 'ms · jobs ' + JOBS + ')');
console.log('statuses    :', JSON.stringify(byStatus));
console.log('avg ttfb    :', out.avgTtfb + 'ms · avg bytes', out.avgBytes);
console.log('broken      :', bad.length, '· redirect chains', chains.length);
if (slow.length) console.log('slowest     :', slow.slice(0, 3).map((r) => r.url + ' ' + r.ttfb + 'ms').join(' · '));
console.log('report      :', path.resolve(OUT));
