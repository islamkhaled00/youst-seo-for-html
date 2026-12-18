#!/usr/bin/env node
/**
 * RankMadar SEO — plugin server for static HTML sites ("install like a WordPress plugin").
 *
 *   node server/serve.mjs --site E:/my-site [--port 4747]
 *
 * - serves the site folder; the overlay <script> is injected into HTML responses ON THE FLY
 *   (files on disk are never touched until you press Save);
 * - Save writes <head> tags (patchHtml) and/or the article body, with a .bak of the bytes it replaced;
 * - uploads (author photos, images) go to <site>/assets/rankmadar/; author profiles live in
 *   <site>/rankmadar-data/authors.json;
 * - binds to 127.0.0.1 only and every write needs the per-run token injected into the overlay.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { envGet } from '@rankmadar/brand';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(here, '..');
const { patchHtml, readFields } = require('../engine/patch.js');
const { processPage } = require('./bulk.js');
const { stripTags } = require('../engine/schema.js');
const { fetchPage } = await import('../lib/fetch-page.mjs');
const { crossAudit } = await import('../lib/cross.mjs');
const arText = require('../engine/ar.js');
const { regionMetrics } = await import('../lib/content-region.mjs');
const { measurePage } = await import('../lib/render-text.mjs');
const { loadMap } = await import('../lib/map.mjs');
// STUDIO-2: the write path below is shared with the contract route — one atomic writer, one backup
// layout, one allowlist sanitiser. `server/serve.mjs` is the overlay's legacy save; it must not have
// a second, weaker implementation of the same three rules.
const publish = await import('./publish.mjs');
const { loadWidths, widthOf, verdict } = await import('../lib/title-width.mjs');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const SITE = path.resolve(opt('site', args[0] && !args[0].startsWith('--') ? args[0] : '.'));
const PORT = Number(opt('port', 4747));
const TOKEN = crypto.randomBytes(16).toString('hex');
const API = '/__rankmadar/';
// The route namespace the overlay, the editor and the WP snippet were injected with. It stays
// mounted so a page cached with the old prefix keeps talking to this server.
const API_LEGACY = '/__youst/';
const apiPrefixOf = (pathname) => [API, API_LEGACY].find((p) => pathname.startsWith(p)) || null;
const MAX_BODY = 8 * 1024 * 1024;

if (!fs.existsSync(SITE) || !fs.statSync(SITE).isDirectory()) {
  console.error('site folder not found: ' + SITE);
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8', '.pdf': 'application/pdf',
};
const IMG_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };

/* ------------------------------------------------------------ helpers */

const send = (res, code, body, type) => {
  res.writeHead(code, { 'Content-Type': type || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
};
const json = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json; charset=utf-8');

/** Resolve a URL path to a file inside SITE (or null). Blocks traversal. */
function resolveInSite(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath.split('?')[0].split('#')[0]); } catch { return null; }
  const abs = path.resolve(SITE, '.' + path.posix.normalize('/' + p));
  if (abs !== SITE && !abs.startsWith(SITE + path.sep)) return null;
  return abs;
}

function pageFileFor(urlPath) {
  const abs = resolveInSite(urlPath);
  if (!abs) return null;
  const cands = [];
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) cands.push(path.join(abs, 'index.html'), path.join(abs, 'index.htm'));
  else cands.push(abs, abs + '.html');
  return cands.find((c) => fs.existsSync(c) && fs.statSync(c).isFile() && /\.html?$/i.test(c)) || null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * Editable article region: <article> (only if there is exactly one), else <main>, else <body>.
 * Returns offsets of the INNER html so the rest of the file stays byte-identical.
 */
export function findRegion(html) {
  const tryTag = (tag, single) => {
    const open = new RegExp('<' + tag + '\\b[^>]*>', 'gi');
    const opens = [...html.matchAll(open)];
    if (!opens.length || (single && opens.length > 1)) return null;
    const start = opens[0].index + opens[0][0].length;
    const closeIdx = html.toLowerCase().lastIndexOf('</' + tag + '>');
    if (closeIdx < start) return null;
    return { tag, start, end: closeIdx };
  };
  return tryTag('article', true) || tryTag('main', true) || tryTag('body', true);
}

/**
 * Every write keeps a `.bak` holding exactly the bytes it replaced — and a versioned copy under
 * `.bak/<sha256>-<iso>.html` so the second write cannot destroy the first one's original. The write
 * itself is the shared atomic one (`server/publish.mjs`): temp file, fsync, rename.
 *
 * The `.bak` is refreshed on each write rather than made once: a `.bak` left behind by an earlier
 * edit is not the file this save replaced, and "restore the original" would then silently revert the
 * page to a version this write never touched.
 */
function writeWithBackup(file, content) {
  const before = fs.readFileSync(file);
  let versioned = null;
  try {
    versioned = publish.writeVersionedBackup(file, before);       // .bak/<sha>-<iso>.html + <file>.bak
  } catch {
    fs.copyFileSync(file, file + '.bak');                          // never lose the legacy copy
  }
  publish.writeFileAtomic(file, content);
  logChange({ file: path.relative(SITE, file).split(path.sep).join('/'), action: 'write', bytes: Buffer.byteLength(content, 'utf8') });
  return versioned;
}

/* ---- change log: who changed what, when (last 500) ---- */
function dataFile(name) { const d = path.join(SITE, 'rankmadar-data'); fs.mkdirSync(d, { recursive: true }); return path.join(d, name); }
function readList(name) { try { return JSON.parse(fs.readFileSync(dataFile(name), 'utf8')) || []; } catch { return []; } }
function makeLog(name, cap) {
  return (entry) => {
    const list = readList(name);
    list.push(Object.assign({ at: new Date().toISOString() }, entry));
    while (list.length > cap) list.shift();
    try { fs.writeFileSync(dataFile(name), JSON.stringify(list, null, 1)); } catch { /* disk full — never block a save */ }
  };
}
const logChange = makeLog('changes.json', 500);
const log404 = makeLog('404.json', 500);

function listPages(limit = 20000) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= limit) return;
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'rankmadar-data') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.html?$/i.test(e.name)) out.push(p);
    }
  };
  walk(SITE);
  return out.map((f) => {
    const rel = path.relative(SITE, f).split(path.sep).join('/');
    return { file: rel, url: '/' + rel.replace(/(^|\/)index\.html?$/i, '$1') };
  });
}

const authorsFile = () => path.join(SITE, 'rankmadar-data', 'authors.json');
const readAuthors = () => { try { return JSON.parse(fs.readFileSync(authorsFile(), 'utf8')); } catch { return { authors: [] }; } };



/* ------------------------------------------------------------ per-page SEO meta (keyphrase etc.) + page index */
const seoFile = () => path.join(SITE, 'rankmadar-data', 'seo.json');
const readSeoAll = () => { try { return JSON.parse(fs.readFileSync(seoFile(), 'utf8')); } catch { return {}; } };
function cleanSeo(d) {
  return {
    keyphrase: String(d.keyphrase || '').slice(0, 200),
    synonyms: String(d.synonyms || '').slice(0, 400),
    related: (Array.isArray(d.related) ? d.related : []).map((x) => String(x).slice(0, 200)).filter(Boolean).slice(0, 5),
  };
}
function writeSeo(urlKey, d) {
  const all = readSeoAll(); const c = cleanSeo(d);
  if (!c.keyphrase && !c.synonyms && !c.related.length) delete all[urlKey]; else all[urlKey] = c;
  fs.mkdirSync(path.dirname(seoFile()), { recursive: true });
  fs.writeFileSync(seoFile(), JSON.stringify(all, null, 2));
}

/* ---- product pages authored in the panel (source of truth for cli/build-products.mjs) ---- */
const prodFile = () => path.join(SITE, 'rankmadar-data', 'products.json');
function readProds() { try { return JSON.parse(fs.readFileSync(prodFile(), 'utf8')) || {}; } catch (e) { return {}; } }
function writeProds(all) {
  fs.mkdirSync(path.dirname(prodFile()), { recursive: true });
  fs.writeFileSync(prodFile(), JSON.stringify(all, null, 2));
}

/* ---- media library ---- */
const mediaFile = () => path.join(SITE, 'rankmadar-data', 'media.json');
function readMedia() {
  try { return JSON.parse(fs.readFileSync(mediaFile(), 'utf8')) || {}; } catch (e) { return {}; }
}
function writeMediaMeta(url, patch) {
  const key = String(url || '');
  if (!/^\/assets\/rankmadar\/[^/]+$/.test(key)) return null;
  const all = readMedia();
  all[key] = { alt: String((patch && patch.alt) || '').slice(0, 300), title: String((patch && patch.title) || '').slice(0, 200), caption: String((patch && patch.caption) || '').slice(0, 300), updated: Date.now() };
  fs.mkdirSync(path.dirname(mediaFile()), { recursive: true });
  fs.writeFileSync(mediaFile(), JSON.stringify(all, null, 2));
  return all[key];
}
function mediaList() {
  const dir = path.join(SITE, 'assets', 'rankmadar');
  const meta = readMedia();
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      const rel = '/' + path.relative(SITE, p).split(path.sep).join('/');
      const st = fs.statSync(p);
      out.push({ url: rel, name: e.name, size: st.size, mtime: st.mtimeMs, mime: MIME[path.extname(p).toLowerCase()] || 'application/octet-stream', alt: (meta[rel] || {}).alt || '', title: (meta[rel] || {}).title || '', caption: (meta[rel] || {}).caption || '' });
    }
  };
  walk(dir);
  out.sort((a, b) => b.mtime - a.mtime);
  return out;
}
const MEDIA_TYPES = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif',
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
};
const urlKeyOf = (file) => '/' + path.relative(SITE, file).split(path.sep).join('/').replace(/(^|\/)index\.html?$/i, '$1');

/** First term of the page's own meta keywords — the WordPress-equivalent default focus keyphrase. */
const metaKeywords = (html) => {
  const m = String(html).match(/<meta\s+[^>]*name=["']keywords["'][^>]*content=["']([^"']*)["']/i);
  if (!m) return '';
  return m[1].split(/[,،]/).map((s) => s.trim()).filter(Boolean)[0] || '';
};

const readHead = (file, bytes = 24576) => {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    fs.closeSync(fd);
    return buf.slice(0, n).toString('utf8');
  } catch (e) { return ''; }
};

let pagesCache = { at: 0, data: null };
const pagesIndexFile = () => path.join(SITE, 'rankmadar-data', 'pages-index.json');

function buildPagesInfo() {
  const seo = readSeoAll(); const pages = listPages(20000); const titles = {};
  let maxMtime = 0;
  const rows = pages.map((pg) => {
    const abs = path.join(SITE, pg.file);
    try { const st = fs.statSync(abs); if (st.mtimeMs > maxMtime) maxMtime = st.mtimeMs; } catch (e) { /* skip */ }
    const html = readHead(abs);
    const f = html ? readFields(html) : {};
    const h1 = stripTags((html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
    const segs = pg.url.split('/').filter(Boolean);
    const section = pg.url.endsWith('/') ? (segs[0] || '') : (segs.length > 1 ? segs[0] : '');
    const kw = metaKeywords(html);
    let sector = '', sectorLabel = '';
    if (pg.url.indexOf('/factories/') === 0) {
      const sc = html.match(/<li><a href="\/factories\/([^"\/]+)\/">([^<]+)<\/a><\/li>/);
      if (sc) { sector = sc[1]; sectorLabel = sc[2]; }
    } else if (pg.url.indexOf('/projects/') === 0) {
      const sc = html.match(/<dt>\s*القطاع\s*<\/dt>\s*<dd[^>]*>([\s\S]{0,120}?)<\/dd>/);
      if (sc) sectorLabel = stripTags(sc[1]);
    }
    if (/(^|\/)index\.html?$/i.test(pg.file) && segs.length === 1) titles[segs[0]] = h1 || stripTags(f.title || '').split(/\s[|\-–—]\s/)[0];
    return { url: pg.url, file: pg.file, title: stripTags(f.title || '') || h1 || pg.file, h1, hasDescription: !!f.description, section, keyphrase: (seo[pg.url] || {}).keyphrase || kw, keyphraseSource: (seo[pg.url] || {}).keyphrase ? 'saved' : (kw ? 'meta' : ''), hasBackup: fs.existsSync(abs + '.bak'), sector, sectorLabel };
  });
  const sections = {};
  rows.forEach((r) => { sections[r.section] = r.section ? (titles[r.section] || r.section) : 'الصفحات'; });
  const data = { pages: rows, sections };
  try {
    fs.mkdirSync(path.dirname(pagesIndexFile()), { recursive: true });
    fs.writeFileSync(pagesIndexFile(), JSON.stringify({ v: 3, at: Date.now(), maxMtime, data }));
  } catch (e) { /* read-only site: keep in memory */ }
  pagesCache = { at: Date.now(), data };
  return data;
}

function pagesInfo() {
  if (pagesCache.data && Date.now() - pagesCache.at < 300000) return pagesCache.data;
  // reuse the on-disk index when no page changed since it was built (stat-only check is cheap)
  try {
    const idx = JSON.parse(fs.readFileSync(pagesIndexFile(), 'utf8'));
    const pages = listPages(20000);
    let maxMtime = 0;
    for (const pg of pages) { try { const st = fs.statSync(path.join(SITE, pg.file)); if (st.mtimeMs > maxMtime) maxMtime = st.mtimeMs; } catch (e) { /* skip */ } }
    if (idx && idx.v === 3 && idx.data && idx.maxMtime === maxMtime && pages.length === idx.data.pages.length) {
      pagesCache = { at: Date.now(), data: idx.data };
      return idx.data;
    }
  } catch (e) { /* no index yet */ }
  return buildPagesInfo();
}

/* ------------------------------------------------------------ site config, author box, bulk */
const siteFile = () => path.join(SITE, 'rankmadar-data', 'site.json');
const readSite = () => { try { return JSON.parse(fs.readFileSync(siteFile(), 'utf8')); } catch { return { url: '', name: '', sep: '|', logo: '', orgType: 'Organization', sameAs: [] }; } };
const escA = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Must stay byte-identical to authorBox() in overlay/overlay.js (minus contenteditable). */
function boxFor(a) {
  const links = (a.links || []).map((l) => '<a href="' + escA(l.url) + '" rel="noopener" style="margin-inline-end:10px">' + escA(l.label || l.url) + '</a>').join('');
  const img = a.image ? '<img src="' + escA(a.image) + '" alt="' + escA(a.name) + '" width="72" height="72" loading="lazy" style="width:72px;height:72px;border-radius:50%;object-fit:cover;flex:0 0 72px">' : '';
  return '<aside class="rankmadar-author" data-rankmadar-author="' + escA(a.id) + '" itemscope itemtype="https://schema.org/Person" style="display:flex;gap:14px;align-items:flex-start;border:1px solid #e3e3e3;border-radius:10px;padding:14px;margin:28px 0;background:#fafafa">' +
    img + '<div><strong itemprop="name" style="font-size:1.05em">' + escA(a.name) + '</strong>' +
    (a.role ? '<div itemprop="jobTitle" style="color:#666;font-size:.9em">' + escA(a.role) + '</div>' : '') +
    (a.bio ? '<p itemprop="description" style="margin:.5em 0">' + escA(a.bio) + '</p>' : '') +
    (links ? '<div style="font-size:.9em">' + links + '</div>' : '') + '</div></aside>';
}

function makeCtx(rel, scope) {
  const pages = listPages();
  const names = {};
  for (const pg of pages) {
    if (!/(^|\/)index\.html?$/i.test(pg.file)) continue;
    if (scope && !matchScope(pg.file, scope)) continue;
    try {
      const h = fs.readFileSync(path.join(SITE, pg.file), 'utf8');
      const h1 = (h.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
      const t = (h.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
      names[pg.url] = stripTags(h1 || (t || '').split(/\s[|\-–—]\s/)[0]);
    } catch { /* ignore unreadable pages */ }
  }
  return { rel, site: readSite(), authors: readAuthors().authors || [], boxFor, nameForPath: (u) => names[u] || null };
}

function matchScope(rel, scope) {
  const sc = scope || {};
  const url = urlOf(rel);
  if (sc.prefix && !url.startsWith(sc.prefix)) return false;
  if (sc.include && !new RegExp(sc.include).test(url)) return false;
  if (sc.exclude && new RegExp(sc.exclude).test(url)) return false;
  return true;
}
const urlOf = (rel) => '/' + rel.replace(/(^|\/)index\.html?$/i, '$1');

function bulk(data, apply) {
  const rules = { head: data.head, body: data.body, schema: !!data.schema };
  if (rules.schema && !readSite().url) throw new Error('حدّد رابط الموقع (site url) في «إعدادات الموقع» أولاً');
  const rows = []; let written = 0, unchanged = 0, skipped = 0;
  const shared = makeCtx('', data.scope);
  for (const pg of listPages()) {
    if (!matchScope(pg.file, data.scope)) continue;
    const file = path.join(SITE, pg.file);
    let size; try { size = fs.statSync(file).size; } catch { continue; }
    if (size > 3 * 1024 * 1024) { skipped++; rows.push({ url: pg.url, changes: ['skip:>3MB'] }); continue; }
    const html = fs.readFileSync(file, 'utf8');
    let res;
    try { res = processPage(html, rules, Object.assign({}, shared, { rel: pg.file })); }
    catch (e) { throw new Error(pg.url + ': ' + e.message); }
    if (res.skipped) { skipped++; rows.push({ url: pg.url, changes: res.changes }); continue; }
    if (res.html === html) { unchanged++; continue; }
    const before = readFields(html), after = readFields(res.html);
    rows.push({ url: pg.url, changes: res.changes, title: [before.title, after.title], description: [before.description, after.description] });
    if (apply) { writeWithBackup(file, res.html); written++; }
  }
  return { applied: !!apply, changed: rows.filter((r) => !(r.changes[0] || '').startsWith('skip')).length, written, unchanged, skipped, rows: rows.slice(0, 400), truncated: rows.length > 400 };
}

/* ------------------------------------------------------------ API */

/* ---- redirect manager: read/append the site's _redirects file ---- */
function redirectsFile() { return path.join(SITE, '_redirects'); }
function readRedirects() {
  const f = redirectsFile();
  if (!fs.existsSync(f)) return { file: '_redirects', rules: [] };
  const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
  const rules = [];
  lines.forEach((line, i) => {
    const t = line.trim();
    if (!t || t.startsWith('#')) return;
    const p = t.split(/\s+/);
    if (p.length < 2) return;
    rules.push({ line: i + 1, from: p[0], to: p[1], status: Number(p[2]) || 301 });
  });
  return { file: '_redirects', rules };
}
function redirectProblems(rules) {
  const byFrom = new Map(rules.map((r) => [r.from, r]));
  const out = [];
  for (const r of rules) {
    if (!/^\//.test(r.from)) out.push({ from: r.from, problem: 'المصدر يجب أن يبدأ بـ /' });
    if (!/^(\/|https?:\/\/)/.test(r.to)) out.push({ from: r.from, problem: 'الهدف يجب أن يكون مساراً أو رابطاً كاملاً' });
    if (r.from === r.to) out.push({ from: r.from, problem: 'يحوّل إلى نفسه' });
    const seen = new Set([r.from]);
    let cur = r.to, hops = 0;
    while (byFrom.has(cur) && hops < 10) {
      if (seen.has(cur)) { out.push({ from: r.from, problem: 'حلقة تحويلات' }); break; }
      seen.add(cur); cur = byFrom.get(cur).to; hops++;
      if (hops >= 3) { out.push({ from: r.from, problem: 'سلسلة أطول من 3 تحويلات' }); break; }
    }
  }
  return out;
}

/* ---- internal-link suggestions from the page index ---- */
function linkSuggest(targetPath, limit = 8) {
  const target = pageFileFor(targetPath || '/');
  if (!target) return { error: 'page not found' };
  const html = fs.readFileSync(target, 'utf8');
  const f = readFields(html);
  const words = new Set(arText.normalize((f.title || '') + ' ' + (f.description || '')).split(' ').filter((w) => w.length > 2));
  const seg = '/' + String(targetPath).replace(/^\//, '').split('/')[0] + '/';
  const out = [];
  for (const pg of listPages(4000)) {
    if (!pg.url.startsWith(seg) || pg.url === targetPath) continue;
    if (!/(^|\/)index\.html?$/i.test(pg.file)) continue;
    let h; try { h = fs.readFileSync(path.join(SITE, pg.file), 'utf8'); } catch { continue; }
    const rf = readFields(h);
    if (!rf.title) continue;
    const tw = arText.normalize(rf.title + ' ' + (rf.description || '')).split(' ');
    let hit = 0;
    for (const w of tw) if (words.has(w)) hit++;
    if (!hit) continue;
    out.push({ url: pg.url, title: rf.title, score: hit, anchor: rf.title.slice(0, 60) });
    if (out.length > 400) break;
  }
  out.sort((a, b) => b.score - a.score);
  return { target: targetPath, suggestions: out.slice(0, limit) };
}

async function api(req, res, url) {
  const prefix = apiPrefixOf(url.pathname);
  const route = url.pathname.slice(prefix.length);

  if (req.method === 'GET') {
    if (route === 'admin') {
      const html = fs.readFileSync(path.join(pkgRoot, 'admin', 'index.html'), 'utf8');
      return send(res, 200, html, MIME['.html']);
    }
    if (route === 'admin.css') return send(res, 200, fs.readFileSync(path.join(pkgRoot, 'admin', 'admin.css')), MIME['.css']);
    if (route === 'admin.js') {
      const js = fs.readFileSync(path.join(pkgRoot, 'admin', 'admin.js'), 'utf8').replace('__RANKMADAR_TOKEN__', TOKEN);
      return send(res, 200, js, MIME['.js']);
    }
    if (route === 'launcher.js') return send(res, 200, fs.readFileSync(path.join(pkgRoot, 'overlay', 'launcher.js')), MIME['.js']);
    if (route === 'api/pages-info') return json(res, 200, pagesInfo());
    if (route === 'api/seo-meta-all') return json(res, 200, readSeoAll());
    if (route === 'engine.js') return send(res, 200, fs.readFileSync(path.join(pkgRoot, 'dist', 'youst-engine.js')), MIME['.js']);
    if (route === 'api/page') {
      const file = pageFileFor(url.searchParams.get('path') || '/');
      if (!file) return json(res, 404, { error: 'page not found' });
      const html = fs.readFileSync(file, 'utf8');
      const region = findRegion(html);
      const rm = (() => { try { return regionMetrics(html, loadMap(SITE).map); } catch { return null; } })();
      const tw = (() => {
        try {
          const st = loadWidths(SITE);
          const w = widthOf(st, url.searchParams.get('path') || '/');
          return { px: w.px, chars: w.chars, measured: w.measured, max: st.max, verdict: verdict(w.px, st.max).label, at: st.at };
        } catch { return null; }
      })();
      return json(res, 200, {
        file: path.relative(SITE, file).split(path.sep).join('/'),
        fields: readFields(html),
        region: region ? { tag: region.tag, html: html.slice(region.start, region.end) } : null,
        metrics: rm ? { words: rm.words, wordsRaw: rm.wordsRaw, hiddenWords: rm.hiddenWords, hiddenRatio: rm.hiddenRatio, region: rm.region, source: rm.source, pageWords: (() => { try { return measurePage(html).pageWords; } catch { return null; } })() } : null,
        titleWidth: tw,
        lang: (html.match(/<html[^>]*\blang=["']([^"']+)["']/i) || [])[1] || '',
        dir: (html.match(/<html[^>]*\bdir=["']([^"']+)["']/i) || [])[1] || '',
        hasBackup: fs.existsSync(file + '.bak'),
        seo: (function () {
          const saved = readSeoAll()[urlKeyOf(file)] || {};
          const kw = saved.keyphrase || metaKeywords(html);
          return { keyphrase: kw, synonyms: saved.synonyms || '', related: saved.related || [], source: saved.keyphrase ? 'saved' : (kw ? 'meta' : '') };
        })(),
        prods: readProds()[urlKeyOf(file)] || [],
      });
    }
    if (route === 'api/pages') return json(res, 200, { pages: listPages() });
    if (route === 'api/media') return json(res, 200, { media: mediaList(), count: mediaList().length });
    if (route === 'api/projects') {
      const info = pagesInfo();
      const rows = info.pages.filter((p) => /^\/projects\/[^/]+\/$/.test(p.url));
      const counts = {}; rows.forEach((r) => { const k = r.sectorLabel || ''; if (k) counts[k] = (counts[k] || 0) + 1; });
      return json(res, 200, {
        count: rows.length,
        sectors: Object.keys(counts).sort((a, b) => counts[b] - counts[a]).map((k) => ({ slug: k, label: k, count: counts[k] })),
        rows: rows.map((r) => ({ url: r.url, file: r.file, title: r.title, keyphrase: r.keyphrase, hasDescription: r.hasDescription, sectorLabel: r.sectorLabel })),
      });
    }
    if (route === 'api/products') {
      const info = pagesInfo();
      const rows = info.pages.filter((p) => /^\/industrial_products\/[^/]+\/$/.test(p.url))
        .map((r) => ({ url: r.url, file: r.file, title: r.title, keyphrase: r.keyphrase, hasDescription: r.hasDescription, kind: 'page' }));
      // products authored in the panel that have no page yet (drafts) belong to the same type
      const have = new Set(rows.map((r) => r.title));
      const wordsOf = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
      for (const [company, list] of Object.entries(readProds())) {
        for (const p of list) {
          if (have.has(p.name)) continue;
          rows.push({ url: null, company, title: p.title || p.name, keyphrase: p.keyphrase || '', hasDescription: !!p.desc, kind: 'draft', words: wordsOf(p.desc) });
        }
      }
      rows.sort((a, b) => (a.kind === 'draft' ? 0 : 1) - (b.kind === 'draft' ? 0 : 1));
      return json(res, 200, { count: rows.length, rows });
    }
    if (route === 'api/factories') {
      const info = pagesInfo();
      const rows = info.pages.filter((p) => /^\/factories\/[^/]+\/$/.test(p.url));
      const counts = {}; const labels = {};
      rows.forEach((r) => { const k = r.sector || ''; counts[k] = (counts[k] || 0) + 1; if (r.sectorLabel) labels[r.sector] = r.sectorLabel; });
      return json(res, 200, {
        count: rows.length,
        sectors: Object.keys(counts).filter(Boolean).sort((a, b) => counts[b] - counts[a]).map((k) => ({ slug: k, label: labels[k] || k, count: counts[k] })),
        rows: rows.map((r) => ({ url: r.url, file: r.file, title: r.title, h1: r.h1, keyphrase: r.keyphrase, sector: r.sector, sectorLabel: r.sectorLabel, hasDescription: r.hasDescription, hasBackup: r.hasBackup })),
      });
    }
    if (route === 'api/page-scan') {
      // one page's raw html for site-wide scanning in the browser (engine runs client-side)
      const file = pageFileFor(url.searchParams.get('path') || '/');
      if (!file) return json(res, 404, { error: 'page not found' });
      return json(res, 200, { html: fs.readFileSync(file, 'utf8') });
    }
    if (route === 'api/authors') return json(res, 200, readAuthors());
    if (route === 'api/site') return json(res, 200, readSite());
    if (route === 'api/redirects') { const r = readRedirects(); return json(res, 200, Object.assign(r, { problems: redirectProblems(r.rules), notFound: readList('404.json').slice(-100) })); }
    if (route === 'api/changes') return json(res, 200, { changes: readList('changes.json').slice(-200).reverse() });
    if (route === 'api/link-suggest') return json(res, 200, linkSuggest(url.searchParams.get('path') || '/', Number(url.searchParams.get('limit')) || 8));
    if (route === 'api/fetch') {
      try { const r = await fetchPage(url.searchParams.get('url') || '', { timeout: 12000, allowPrivate: envGet('ALLOW_PRIVATE') === '1' }); return json(res, 200, r); }
      catch (e) { return json(res, 502, { error: e.message }); }
    }
    if (route === 'api/psi') {
      const f = path.join(pkgRoot, 'reports', 'cwv.json');
      if (!fs.existsSync(f)) return json(res, 200, { configured: false, hint: 'شغّل: node cli/psi.mjs --key <PSI key> --origin https://site' });
      try {
        const d = JSON.parse(fs.readFileSync(f, 'utf8'));
        const m = (d.field && d.field.metrics) || {};
        const pick = (c) => { const e = Object.entries(m).find(([, v]) => v.code === c); return e ? { p75: e[1].p75, rating: e[1].rating } : null; };
        return json(res, 200, { configured: true, at: d.at, origin: d.origin, LCP: pick('LCP'), CLS: pick('CLS'), INP: pick('INP'), lab: d.lab ? d.lab.scores : null, error: d.fieldError || null });
      } catch (e) { return json(res, 500, { error: e.message }); }
    }
    if (route === 'api/crawl') {
      const f = path.join(pkgRoot, 'reports', 'crawl.json');
      if (!fs.existsSync(f)) return json(res, 200, { configured: false, hint: 'شغّل: node cli/crawl.mjs --base https://site' });
      try {
        const d = JSON.parse(fs.readFileSync(f, 'utf8'));
        return json(res, 200, { configured: true, at: d.at, base: d.base, urls: d.urls, byStatus: d.byStatus, broken: d.broken, chains: d.redirectChains, avgTtfb: d.avgTtfb, samples: (d.bad || []).slice(0, 10) });
      } catch (e) { return json(res, 500, { error: e.message }); }
    }
    if (route === 'api/gsc') {
      const f = path.join(pkgRoot, 'reports', 'gsc.json');
      if (!fs.existsSync(f)) return json(res, 200, { configured: false, hint: 'شغّل: node cli/gsc.mjs --key key.json --property https://site/ --site <dir> --inspect 25' });
      try {
        const d = JSON.parse(fs.readFileSync(f, 'utf8'));
        const verdicts = {};
        for (const r of d.inspect || []) { const k = r.verdict || (r.error ? 'error' : 'unknown'); verdicts[k] = (verdicts[k] || 0) + 1; }
        return json(res, 200, { configured: true, at: d.at, property: d.property, verdicts, inspected: (d.inspect || []).length, sitemaps: (d.sitemaps || []).length, rows: d.analytics ? d.analytics.rows.length : 0 });
      } catch (e) { return json(res, 500, { error: e.message }); }
    }
    if (route === 'api/schema') {
      const cached = path.join(pkgRoot, 'reports', 'schema.json');
      const stale = !fs.existsSync(cached) || (() => { try { return JSON.parse(fs.readFileSync(cached, 'utf8')).site !== SITE; } catch { return true; } })();
      if (url.searchParams.get('run') === '1' || stale) {
        const { schemaAudit } = await import('../lib/schema-validate.mjs');
        const r = schemaAudit(SITE);
        fs.mkdirSync(path.dirname(cached), { recursive: true });
        fs.writeFileSync(cached, JSON.stringify(r, null, 2));
        return json(res, 200, r);
      }
      return json(res, 200, JSON.parse(fs.readFileSync(cached, 'utf8')));
    }
    if (route === 'api/title-width') {
      const st = loadWidths(SITE);
      const list = Object.entries(st.pages || {});
      const over = list.filter(([, v]) => v.px > (st.max || 600));
      const near = list.filter(([, v]) => v.px > (st.max || 600) * 0.93 && v.px <= (st.max || 600));
      return json(res, 200, {
        at: st.at, font: st.font, max: st.max || 600, measured: list.length,
        over: over.length, near: near.length,
        samples: over.slice(0, 10).map(([u, v]) => ({ url: u, px: v.px, chars: v.chars })),
      });
    }
    if (route === 'api/cross') {
      const cached = path.join(pkgRoot, 'reports', 'cross-audit.json');
      const stale = !fs.existsSync(cached) || (() => { try { return JSON.parse(fs.readFileSync(cached, 'utf8')).site !== SITE; } catch { return true; } })();
      if (url.searchParams.get('run') === '1' || stale) {
        const r = crossAudit(SITE, { maxCompare: 300 });
        fs.mkdirSync(path.dirname(cached), { recursive: true });
        fs.writeFileSync(cached, JSON.stringify(r, null, 2));
        return json(res, 200, r);
      }
      return json(res, 200, JSON.parse(fs.readFileSync(cached, 'utf8')));
    }
    if (route === 'api/schema-preview') {
      const file = pageFileFor(url.searchParams.get('path') || '/');
      if (!file) return json(res, 404, { error: 'page not found' });
      try {
        const rel = path.relative(SITE, file).split(path.sep).join('/');
        const html = fs.readFileSync(file, 'utf8');
        const r = processPage(html, { schema: true }, makeCtx(rel));
        const m = r.html.match(/<script type="application\/ld\+json" id="rankmadar-schema">([\s\S]*?)<\/script>/);
        return json(res, 200, { schema: m ? JSON.parse(m[1]) : null });
      } catch (e) { return json(res, 422, { error: e.message }); }
    }
  }

  if (req.method === 'POST') {
    if (req.headers['x-rankmadar-token'] !== TOKEN && req.headers['x-youst-token'] !== TOKEN) return json(res, 403, { error: 'bad token' });
    let data;
    try { data = JSON.parse((await readBody(req)).toString('utf8') || '{}'); } catch (e) { return json(res, 400, { error: 'bad json' }); }

    if (route === 'api/save') {
      const file = pageFileFor(data.path || '/');
      if (!file) return json(res, 404, { error: 'page not found' });
      const original = fs.readFileSync(file, 'utf8');
      let html = original;
      const changes = [];
      let writeRegion = null;

      // 1) body first (offsets are computed on the untouched file), then head tags
      if (typeof data.body === 'string') {
        // The explicit marker wins; the legacy article/main element is the fallback this overlay has
        // always used. The body is sanitised through the shared allowlist before it can reach disk.
        const marked = publish.resolveRegion(html, { region: String(data.region || ''), selector: '' });
        const region = marked.ok
          ? { tag: marked.tag, start: marked.contentStart, end: marked.contentEnd, name: marked.name }
          : (() => { const legacy = findRegion(html); return legacy ? Object.assign(legacy, { name: legacy.tag }) : null; })();
        if (!region) return json(res, 422, { error: 'no editable region (data-rm-region, or one article/main element)' });
        const body = publish.sanitizeRegionHtml(data.body);
        if (html.slice(region.start, region.end) !== body) {
          html = html.slice(0, region.start) + body + html.slice(region.end);
          changes.push('body:' + (region.name || region.tag));
          writeRegion = region.name || region.tag;
        }
      }
      if (data.fields && typeof data.fields === 'object') {
        const r = patchHtml(html, data.fields);
        if (r.error) return json(res, 422, { error: r.error });
        html = r.html;
        changes.push(...r.changes);
      }
      if (data.schema) {
        try {
          const rel = path.relative(SITE, file).split(path.sep).join('/');
          const r = processPage(html, { schema: true }, makeCtx(rel));
          if (r.html !== html) { html = r.html; changes.push('schema'); }
        } catch (e) { return json(res, 422, { error: e.message }); }
      }
      if (data.seo && typeof data.seo === 'object') {
        const before = JSON.stringify(readSeoAll()[urlKeyOf(file)] || null);
        writeSeo(urlKeyOf(file), data.seo);
        if (JSON.stringify(readSeoAll()[urlKeyOf(file)] || null) !== before) changes.push('keyphrase');
      }
      if (html === original) return json(res, 200, { written: false, changes });
      const versioned = writeWithBackup(file, html);
      return json(res, 200, { written: true, changes, region: writeRegion, backup: path.basename(file) + '.bak', versioned: versioned && versioned.name });
    }

    if (route === 'api/site') {
      const sc = {
        url: /^https?:\/\/[^/\s]+/i.test(String(data.url || '')) ? new URL(data.url).origin : '',
        name: String(data.name || '').slice(0, 120), sep: String(data.sep || '|').slice(0, 3), logo: String(data.logo || '').slice(0, 500),
        orgType: data.orgType === 'Person' ? 'Person' : 'Organization',
        sameAs: (Array.isArray(data.sameAs) ? data.sameAs : []).map(String).filter((u) => /^https?:\/\//i.test(u)).slice(0, 12),
      };
      fs.mkdirSync(path.dirname(siteFile()), { recursive: true });
      fs.writeFileSync(siteFile(), JSON.stringify(sc, null, 2));
      return json(res, 200, sc);
    }

    if (route === 'api/redirects') {
      const from = String(data.from || '').trim();
      const to = String(data.to || '').trim();
      const status = [301, 302, 410].includes(Number(data.status)) ? Number(data.status) : 301;
      if (!/^\//.test(from)) return json(res, 422, { error: 'المصدر يجب أن يبدأ بـ /' });
      if (status !== 410 && !/^(\/|https?:\/\/)/.test(to)) return json(res, 422, { error: 'الهدف غير صالح' });
      const current = readRedirects();
      if (current.rules.some((r) => r.from === from)) return json(res, 409, { error: 'يوجد تحويل لهذا المسار بالفعل' });
      const next = current.rules.concat([{ from, to: status === 410 ? '' : to, status }]);
      const problems = redirectProblems(next);
      if (problems.some((p) => p.from === from)) return json(res, 422, { error: problems.filter((p) => p.from === from).map((p) => p.problem).join(' · ') });
      const f = redirectsFile();
      if (fs.existsSync(f)) fs.copyFileSync(f, f + '.bak');
      fs.appendFileSync(f, '\r\n' + from + (status === 410 ? '' : ' ' + to) + ' ' + status);
      logChange({ file: '_redirects', action: 'redirect', from, to, status });
      return json(res, 200, { ok: true, rules: readRedirects().rules });
    }

    if (route === 'api/rollback') {
      const rel = String(data.file || '');
      const file = path.join(SITE, rel);
      if (!file.startsWith(SITE) || !fs.existsSync(file + '.bak')) return json(res, 404, { error: 'لا توجد نسخة أصلية لهذا الملف' });
      // Version what is being replaced before putting the old bytes back: a rollback is itself
      // reversible, and it lands atomically (temp + fsync + rename). The bytes to restore are read
      // FIRST: the versioned backup refreshes `.bak` to the current content.
      const restoring = fs.readFileSync(file + '.bak');
      const versioned = publish.writeVersionedBackup(file, fs.readFileSync(file));
      publish.writeFileAtomic(file, restoring);
      logChange({ file: rel, action: 'rollback', versioned: versioned && versioned.name });
      return json(res, 200, { ok: true, file: rel, versioned: versioned && versioned.name });
    }

    if (route === 'api/bulk-plan' || route === 'api/bulk-apply') {
      try { return json(res, 200, bulk(data, route === 'api/bulk-apply')); }
      catch (e) { return json(res, 422, { error: e.message }); }
    }

    if (route === 'api/restore') {
      const file = pageFileFor(data.path || '/');
      if (!file || !fs.existsSync(file + '.bak')) return json(res, 404, { error: 'no backup' });
      const restoring = fs.readFileSync(file + '.bak');
      const versioned = publish.writeVersionedBackup(file, fs.readFileSync(file));
      publish.writeFileAtomic(file, restoring);
      return json(res, 200, { restored: true, versioned: versioned && versioned.name });
    }

    if (route === 'api/upload') {
      const m = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(data.dataUrl || ''));
      if (!m) return json(res, 400, { error: 'unreadable file' });
      const mime = m[1].toLowerCase();
      const ext = MEDIA_TYPES[mime];
      if (!ext) return json(res, 400, { error: 'unsupported type: ' + mime });
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 10 * 1024 * 1024) return json(res, 413, { error: 'max 10MB' });
      const base = String(data.name || 'file').replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/[^\x20-\x7E]/g, '').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'file';
      const name = base + '-' + crypto.randomBytes(3).toString('hex') + ext;
      const dir = path.join(SITE, 'assets', 'rankmadar');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, name), buf);
      const url = '/assets/rankmadar/' + name;
      writeMediaMeta(url, { alt: '', title: String(data.name || '').replace(/\.[^.]+$/, '').slice(0, 120), caption: '' });
      return json(res, 200, { url, name, size: buf.length, mime });
    }

    if (route === 'api/product-save') {
      const company = String(data.company || '');
      if (!/^\/factories\/[^/]+\/$/.test(company)) return json(res, 400, { error: 'bad company url' });
      const all = readProds();
      const list = Array.isArray(all[company]) ? all[company] : [];
      const id = String(data.id || '').slice(0, 120) || 'p' + crypto.randomBytes(4).toString('hex');
      const rec = {
        id,
        name: String(data.name || '').slice(0, 200),
        title: String(data.title || '').slice(0, 200),
        desc: String(data.desc || '').slice(0, 6000),
        keyphrase: String(data.keyphrase || '').slice(0, 200),
        slug: String(data.slug || '').replace(/[^a-z0-9-]/gi, '').slice(0, 60),
        updated: Date.now(),
      };
      const i = list.findIndex((x) => x.id === id);
      if (i >= 0) list[i] = rec; else list.push(rec);
      all[company] = list;
      writeProds(all);
      return json(res, 200, { ok: true, product: rec, company });
    }

    if (route === 'api/product-del') {
      const all = readProds(); const company = String(data.company || ''); const id = String(data.id || '');
      if (Array.isArray(all[company])) { all[company] = all[company].filter((x) => x.id !== id); if (!all[company].length) delete all[company]; writeProds(all); }
      return json(res, 200, { ok: true });
    }

    if (route === 'api/media-meta') {
      if (!/^\/assets\/rankmadar\/[^/]+$/.test(String(data.url || ''))) return json(res, 400, { error: 'bad url' });
      const saved = writeMediaMeta(data.url, data);
      return saved ? json(res, 200, { ok: true, meta: saved }) : json(res, 400, { error: 'bad url' });
    }

    if (route === 'api/media-del') {
      const url = String(data.url || '');
      if (!/^\/assets\/rankmadar\/[^/]+$/.test(url)) return json(res, 400, { error: 'bad url' });
      const file = path.join(SITE, url.replace(/^\//, ''));
      const meta = readMedia(); delete meta[url];
      fs.mkdirSync(path.dirname(mediaFile()), { recursive: true });
      fs.writeFileSync(mediaFile(), JSON.stringify(meta, null, 2));
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return json(res, 200, { deleted: true });
    }

    if (route === 'api/authors') {
      const list = Array.isArray(data.authors) ? data.authors : null;
      if (!list) return json(res, 400, { error: 'authors[] required' });
      const clean = list.slice(0, 200).map((a) => ({
        id: String(a.id || crypto.randomBytes(4).toString('hex')).replace(/[^\w-]/g, ''),
        name: String(a.name || '').slice(0, 120),
        role: String(a.role || '').slice(0, 120),
        bio: String(a.bio || '').slice(0, 1200),
        image: String(a.image || '').slice(0, 500),
        links: (Array.isArray(a.links) ? a.links : []).slice(0, 8).map((l) => ({
          label: String(l.label || '').slice(0, 40),
          url: /^https?:\/\//i.test(String(l.url || '')) ? String(l.url).slice(0, 500) : '',
        })).filter((l) => l.url),
      }));
      fs.mkdirSync(path.dirname(authorsFile()), { recursive: true });
      fs.writeFileSync(authorsFile(), JSON.stringify({ authors: clean }, null, 2));
      return json(res, 200, { authors: clean });
    }
  }
  return json(res, 404, { error: 'unknown route' });
}

/* ------------------------------------------------------------ site */

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (apiPrefixOf(url.pathname)) return await api(req, res, url);

    let file = pageFileFor(url.pathname);
    let isPage = !!file;
    if (!file) {
      const abs = resolveInSite(url.pathname);
      if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) file = abs;
    }
    if (!file) {
      // log only page-like misses (no extension) — asset noise would flood the list
      if (!/\.[a-z0-9]{2,5}$/i.test(url.pathname)) log404({ url: url.pathname, ref: req.headers.referer || '' });
      return send(res, 404, 'Not found');
    }

    if (isPage && !('norankmadar' in Object.fromEntries(url.searchParams)) && !('noyoust' in Object.fromEntries(url.searchParams))) {
      let html = fs.readFileSync(file, 'utf8');
      const tag = '<script src="' + API + 'engine.js"></script><script src="' + API + 'launcher.js" defer></script>';
      html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, tag + '</body>') : html + tag;
      return send(res, 200, html, MIME['.html']);
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    send(res, 500, 'Server error: ' + e.message);
  }
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, '127.0.0.1', () => {
    console.log('RankMadar SEO plugin → http://127.0.0.1:' + PORT + '/   (site: ' + SITE + ')');
    console.log('Open any page and press the Y button. Add ?norankmadar to a URL to view it without the plugin.');
  });
}
export { server, TOKEN };
