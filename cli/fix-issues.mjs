#!/usr/bin/env node
/**
 * rankmadar fix — the mechanical fixes found by the audit, applied deterministically.
 *
 * Every fix is rule-based and reversible: one .bak per page, a change log, and a
 * report of exactly what was touched. It never invents text: derived descriptions
 * come from the page's own title/first sentence, alts from the file name.
 *
 *   node cli/fix-issues.mjs --site E:/_rankmadar_site_out            # dry run (report only)
 *   node cli/fix-issues.mjs --site E:/_rankmadar_site_out --apply    # write with .bak
 *   ... --only noindex,title,desc,h1,alt,hreflang,canonical,og,dims
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadWidths, widthOf, charBudget } from '../lib/title-width.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const SITE = path.resolve(String(opt('site', '')));
const APPLY = !!opt('apply', false);
const ONLY = String(opt('only', 'noindex,title,desc,canonical,og,h1,alt,hreflang')).split(',').map((s) => s.trim()).filter(Boolean);
const OUT = String(opt('out', 'reports/fix-report.json'));
if (!SITE || !fs.existsSync(SITE)) { console.error('usage: node cli/fix-issues.mjs --site <built-site> [--apply]'); process.exit(2); }
const on = (k) => ONLY.includes(k);

const SKIP = new Set(['assets', 'img', 'media', 'fonts', 'data', '_seo', '__rankmadar', 'rankmadar-data', 'downloads', 'node_modules']);
const pages = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name.toLowerCase()) && !e.name.startsWith('.')) walk(path.join(dir, e.name)); continue; }
    if (/^index\.html?$/i.test(e.name)) pages.push(path.join(dir, e.name));
  }
})(SITE);

const urlOf = (f) => '/' + path.relative(SITE, f).split(path.sep).join('/').replace(/(^|\/)index\.html?$/i, '$1');
const all = new Set(pages.map(urlOf));
const widths = loadWidths(SITE);
/** Tooling and auth pages are never "content" — no H1/OG/desc fixes there. */
const TOOLING = /^\/(en\/)?(admin|seo-admin|seo-team|login|offline|rfq|search|panel|export|api|__rankmadar)(\/|$)/i;

/* ---------- helpers ---------- */
const strip = (h) => String(h).replace(/<(script|style|noscript|nav|aside|header|footer)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const decode = (s) => String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function headOf(h) { const m = h.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i); return m ? m[1] : ''; }
function bodyOf(h) { const m = h.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i); return m ? m[1] : h; }
function mainOf(h) { const m = h.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i); return m ? m[1] : ''; }

function truncate(text, max) {
  const s = String(text || '').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return (at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[،,\-–—|:]\s*$/, '').trim();
}

/** Remove whole trailing segments (" | site", " – sector") while the string stays ≥ 25 chars. */
function shortenTitle(title, max) {
  let t = title.trim();
  const parts = t.split(/\s+([|–—\-·])\s+/);
  while (t.length > max && parts.length >= 3) {
    parts.splice(parts.length - 2, 2);
    const next = parts.join(' ').trim();
    if (next.length < 25) break;
    t = next;
  }
  return t.length > max ? truncate(t, max) : t;
}

const IMG_EXT = /\.(png|jpe?g|webp|gif)$/i;
function altFromName(src) {
  const base = String(src).split(/[?#]/)[0].split('/').pop() || '';
  return decode(base.replace(IMG_EXT, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim());
}

/** Read intrinsic size from the first bytes of an image (PNG/JPEG/GIF/WebP). */
function imageSize(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(32);
    fs.readSync(fd, buf, 0, 32, 0);
    fs.closeSync(fd);
    if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf.slice(0, 3).toString() === 'GIF') return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') {
      const kind = buf.slice(12, 16).toString();
      if (kind === 'V8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    }
    const f = fs.readFileSync(file);
    for (let i = 2; i < f.length - 9;) {
      if (f[i] !== 0xff) { i++; continue; }
      const marker = f[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { h: f.readUInt16BE(i + 5), w: f.readUInt16BE(i + 7) };
      i += 2 + f.readUInt16BE(i + 2);
    }
    return null;
  } catch { return null; }
}

/* ---------- per-page pass ---------- */
const report = { at: new Date().toISOString(), site: SITE, applied: APPLY, pages: pages.length, fixed: {}, samples: {} };
const bump = (k, n = 1) => { report.fixed[k] = (report.fixed[k] || 0) + n; };
const sample = (k, v) => { (report.samples[k] = report.samples[k] || []); if (report.samples[k].length < 8) report.samples[k].push(v); };

let changedFiles = 0;
for (const file of pages) {
  const url = urlOf(file);
  let html;
  try { html = fs.readFileSync(file, 'utf8'); } catch { continue; }
  const before = html;
  if (TOOLING.test(url)) continue;
  let head = headOf(html);
  const body = bodyOf(html);
  const main = mainOf(html);
  const pageText = strip(main || body);

  const titleM = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  let title = titleM ? decode(strip(titleM[1])) : '';
  const descM = head.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["'][^>]*>/i);
  let desc = descM ? decode(descM[1]) : '';
  const robotsM = head.match(/<meta[^>]*name=["']robots["'][^>]*content=["']([^"']*)["'][^>]*>/i);
  const canonicalM = head.match(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']*)["'][^>]*>/i);
  const siteUrl = (canonicalM ? canonicalM[1] : '').replace(/\/[^/]*$/, '') || '';

  /* 1) noindex — open only on real entity pages that pass a quality gate.
        Archive-ish sections (/tender-item/, /news/, /offers/) keep their noindex:
        they are lists of imported items, not unique landing pages. */
  if (on('noindex') && robotsM && /noindex/i.test(robotsM[1])) {
    const words = pageText.split(/\s+/).filter(Boolean).length;
    const entity = /^\/(en\/)?(factories|products|projects)\//.test(url);
    const ok = entity && desc.length >= 70 && words >= 120 && !!canonicalM;
    if (ok) {
      head = head.replace(robotsM[0], '<meta name="robots" content="index,follow,max-image-preview:large">');
      bump('noindexOpened'); sample('noindexOpened', url);
    } else {
      bump(entity ? 'noindexKeptThin' : 'noindexKeptArchive'); sample(entity ? 'noindexKeptThin' : 'noindexKeptArchive', url + ' (' + words + 'w/' + desc.length + 'd)');
    }
  }

  /* 2) long titles — judged in pixels when a measurement exists, in characters otherwise */
  if (on('title')) {
    const w = widthOf(widths, url);
    const over = w.measured ? w.px > 600 : title.length > 60;
    if (over) {
      const budget = w.measured ? (charBudget(w.px, title.length) || 60) : 60;
      const next = shortenTitle(title, budget);
      if (next && next !== title) {
        head = head.replace(titleM[0], '<title>' + escAttr(next) + '</title>');
        bump(w.measured ? 'titleShortenedPx' : 'titleShortened');
        sample('titleShortened', url + (w.measured ? ' (' + w.px + 'px→' + budget + ' حرف)' : ''));
        title = next;
      }
    }
  }

  /* 3) long descriptions */
  if (on('desc') && desc.length > 160) {
    const next = truncate(desc, 158);
    if (next !== desc) {
      head = head.replace(descM[0], '<meta name="description" content="' + escAttr(next) + '">');
      bump('descShortened'); sample('descShortened', url);
      desc = next;
    }
  }

  /* 4) missing description — derived from the page's own first sentence */
  if (on('desc') && !desc) {
    const firstSentence = (pageText.split(/(?<=[.!؟])\s/)[0] || pageText).trim();
    const derived = truncate((title ? title.split(/\s[|–—]\s/)[0] + ' — ' : '') + firstSentence, 156);
    if (derived.length >= 40) {
      head = head.replace('</head>', '<meta name="description" content="' + escAttr(derived) + '">\n</head>');
      bump('descFilled'); sample('descFilled', url);
      desc = derived;
    }
  }

  /* 5) canonical */
  if (on('canonical') && !canonicalM && /^https?:/i.test(siteUrl)) {
    head = head.replace('</head>', '<link rel="canonical" href="' + escAttr(siteUrl + url) + '">\n</head>');
    bump('canonicalAdded'); sample('canonicalAdded', url);
  }

  /* 6) Open Graph */
  if (on('og') && title && !/property=["']og:title["']/i.test(head)) {
    const og = [
      '<meta property="og:title" content="' + escAttr(title) + '">',
      desc ? '<meta property="og:description" content="' + escAttr(desc) + '">' : '',
      '<meta property="og:type" content="website">',
      '<meta property="og:url" content="' + escAttr((siteUrl || '') + url) + '">',
    ].filter(Boolean).join('\n');
    head = head.replace('</head>', og + '\n</head>');
    bump('ogAdded'); sample('ogAdded', url);
  }

  /* 7) H1 hygiene is applied to the whole document (see below) — extra <h1>s
        often live outside <main> (hero blocks, sidebars). */

  /* 8) images (whole document, not just <main>): alt from file name, size from the header */
  // applied at the end, on the final HTML, so header/logo images are covered too

  /* 9) hreflang — add the pair only when the twin page really exists */
  if (on('hreflang') && !/hreflang=/i.test(head) && /^https?:/i.test(siteUrl)) {
    const isEn = url.startsWith('/en/');
    const twin = isEn ? url.slice(3) : '/en' + url;
    if (all.has(twin) && all.has(isEn ? url.slice(3) : url)) {
      const arPath = isEn ? url.slice(3) : url;
      const links = [
        '<link rel="alternate" hreflang="ar-EG" href="' + escAttr(siteUrl + arPath) + '">',
        '<link rel="alternate" hreflang="en" href="' + escAttr(siteUrl + '/en' + arPath) + '">',
        '<link rel="alternate" hreflang="x-default" href="' + escAttr(siteUrl + arPath) + '">',
      ].join('\n');
      head = head.replace('</head>', links + '\n</head>');
      bump('hreflangAdded'); sample('hreflangAdded', url);
    }
  }

  if (head !== headOf(html)) html = html.replace(headOf(html), head);

  /* 7) H1 hygiene on the final document: keep the first, demote the rest;
        if there is none and the page has real text, insert one from the title. */
  if (on('h1')) {
    const count = (html.match(/<h1\b/gi) || []).length;
    if (count > 1) {
      let i = 0;
      html = html.replace(/<h1\b([^>]*)>([\s\S]*?)<\/h1>/gi, (m) => (i++ === 0 ? m : m.replace(/^<h1/i, '<h2').replace(/<\/h1>$/i, '</h2>')));
      bump('h1Demoted', count - 1); sample('h1Demoted', url);
    } else if (count === 0 && title && pageText.split(/\s+/).filter(Boolean).length >= 80 && main) {
      html = html.replace(/(<main\b[^>]*>)/i, '$1\n<h1>' + escAttr(title.split(/\s[|–—]\s/)[0]) + '</h1>');
      bump('h1Inserted'); sample('h1Inserted', url);
    }
  }

  /* images last, on the final document */
  if (on('alt') || on('dims')) {
    html = html.replace(/<img\b[^>]*>/gi, (tag) => {
      let t = tag;
      // a previous pass may have left two alt attributes — keep the first non-empty one
      const alts = [...t.matchAll(/\salt=["']([^"']*)["']/gi)];
      if (alts.length > 1) {
        const keep = alts.find((m) => m[1].trim()) || alts[0];
        let seen = false;
        t = t.replace(/\salt=["'][^"']*["']/gi, (m) => {
          if (!seen && m.trim() === keep[0].trim()) { seen = true; return m; }
          if (!seen && m === alts[0][0]) { seen = true; return ' alt="' + escAttr(keep[1]) + '"'; }
          return '';
        });
        bump('altDeduped');
      }
      const srcM = t.match(/\bsrc=["']([^"']+)["']/i);
      if (on('alt')) {
        const empty = t.match(/\balt=["']\s*["']/i);
        if (!/\balt=/i.test(t)) {
          const alt = altFromName(srcM ? srcM[1] : '');
          if (alt) { t = t.replace(/<img\b/i, '<img alt="' + escAttr(alt) + '"'); bump('altAdded'); sample('altAdded', url); }
        } else if (empty) {
          const alt = altFromName(srcM ? srcM[1] : '');
          if (alt) { t = t.replace(empty[0], ' alt="' + escAttr(alt) + '"'); bump('altFilled'); }
        }
      }
      if (on('dims') && !/\bwidth=["']\d+/i.test(t) && srcM) {
        const rel = decode(srcM[1]).replace(/^\//, '').split(/[?#]/)[0];
        const abs = path.join(SITE, rel);
        const dim = fs.existsSync(abs) ? imageSize(abs) : null;
        if (dim && dim.w && dim.h) { t = t.replace(/<img\b/i, '<img width="' + dim.w + '" height="' + dim.h + '"'); bump('dimsAdded'); }
      }
      return t;
    });
  }

  if (html !== before) {
    changedFiles++;
    if (APPLY) {
      const bak = file + '.bak';
      if (!fs.existsSync(bak)) fs.copyFileSync(file, bak);
      const tmp = file + '.rankmadar-tmp';
      fs.writeFileSync(tmp, html);
      fs.renameSync(tmp, file);
    }
  }
}

report.changedFiles = changedFiles;
fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.writeFileSync(path.resolve(OUT), JSON.stringify(report, null, 2) + '\n', 'utf8');

console.log((APPLY ? 'APPLIED' : 'DRY RUN') + ' — pages ' + report.pages + ' · files to change ' + changedFiles);
for (const [k, v] of Object.entries(report.fixed)) console.log('  ' + k.padEnd(18), v);
console.log('report: ' + path.resolve(OUT));
