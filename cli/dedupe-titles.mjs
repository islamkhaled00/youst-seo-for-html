#!/usr/bin/env node
/**
 * Deduplicate <title> / meta description across pages.
 *
 * Shortening long titles (or a bad template) collapses several pages onto the
 * same string. This pass makes them unique deterministically: it appends a short
 * disambiguator taken from the page's own slug, never invents facts.
 *
 *   node cli/dedupe-titles.mjs --site E:/_rankmadar_site_out           # dry run
 *   node cli/dedupe-titles.mjs --site E:/_rankmadar_site_out --apply
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalize } from '../engine/ar.js';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const SITE = path.resolve(String(opt('site', '')));
const APPLY = !!opt('apply', false);
const MAXT = Number(opt('max-title', 60));
const MAXD = Number(opt('max-desc', 160));
if (!SITE || !fs.existsSync(SITE)) { console.error('usage: node cli/dedupe-titles.mjs --site <built-site> [--apply]'); process.exit(2); }

const SKIP = new Set(['assets', 'img', 'media', 'fonts', 'data', '_seo', '__rankmadar', 'rankmadar-data', 'downloads']);
const pages = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name.toLowerCase()) && !e.name.startsWith('.')) walk(path.join(dir, e.name)); continue; }
    if (/^index\.html?$/i.test(e.name)) pages.push(path.join(dir, e.name));
  }
})(SITE);

const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const urlOf = (f) => '/' + path.relative(SITE, f).split(path.sep).join('/').replace(/(^|\/)index\.html?$/i, '$1');
const truncate = (s, max) => {
  const t = String(s).trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return (at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[،,\-–—|:]\s*$/, '').trim();
};

const rows = [];
for (const f of pages) {
  let html; try { html = fs.readFileSync(f, 'utf8'); } catch { continue; }
  const head = (html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i) || [])[1] || '';
  const t = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const d = head.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["'][^>]*>/i);
  if (!t) continue;
  rows.push({
    file: f, url: urlOf(f),
    title: t[1].trim(), titleTag: t[0],
    desc: d ? d[1] : '', descTag: d ? d[0] : '',
  });
}

function humanSlug(url) {
  const seg = url.split('/').filter(Boolean).pop() || '';
  return decodeURIComponent(seg).replace(/[-_]+/g, ' ').replace(/\d{6,}/g, '').trim();
}

const groups = new Map();
for (const r of rows) {
  const k = normalize(r.title);
  if (!k) continue;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}

let changed = 0, titles = 0, descs = 0;

/* descriptions first-class too: two pages must not promise the same snippet */
const dGroups = new Map();
for (const r of rows) {
  const k = normalize(r.desc || '');
  if (!k) continue;
  if (!dGroups.has(k)) dGroups.set(k, []);
  dGroups.get(k).push(r);
}
for (const list of dGroups.values()) {
  if (list.length < 2) continue;
  list.sort((a, b) => a.url.length - b.url.length);
  for (let i = 1; i < list.length; i++) {
    const r = list[i];
    if (!r.desc || !r.descTag) continue;
    const suffix = humanSlug(r.url);
    let desc = truncate(suffix ? r.desc + ' — ' + suffix : r.desc, MAXD);
    if (normalize(desc) === normalize(list[0].desc) || normalize(desc) === normalize(r.desc)) desc = truncate(r.desc, MAXD - 4) + ' · ' + (i + 1);
    if (desc !== r.desc) {
      let html = fs.readFileSync(r.file, 'utf8');
      html = html.replace(r.descTag, '<meta name="description" content="' + escAttr(desc) + '">');
      if (APPLY) {
        const bak = r.file + '.bak';
        if (!fs.existsSync(bak)) fs.copyFileSync(r.file, bak);
        const tmp = r.file + '.rankmadar-tmp';
        fs.writeFileSync(tmp, html);
        fs.renameSync(tmp, r.file);
      }
      descs++; changed++;
    }
  }
}

for (const list of groups.values()) {
  if (list.length < 2) continue;
  // keep the shortest URL as the canonical owner of the plain title
  list.sort((a, b) => a.url.length - b.url.length);
  for (let i = 1; i < list.length; i++) {
    const r = list[i];
    const suffix = humanSlug(r.url);
    let title = truncate(suffix ? r.title + ' — ' + suffix : r.title, MAXT);
    if (normalize(title) === normalize(list[0].title) || normalize(title) === normalize(r.title)) {
      // last resort: a numbered disambiguator, still readable and deterministic
      const base = truncate(r.title, MAXT - 4);
      title = base + ' · ' + (i + 1);
    }
    if (normalize(title) !== normalize(r.title)) {
      let html = fs.readFileSync(r.file, 'utf8');
      html = html.replace(r.titleTag, '<title>' + escAttr(title) + '</title>');
      if (r.desc && r.descTag) {
        const desc = truncate(r.desc, MAXD);
        if (desc !== r.desc) { html = html.replace(r.descTag, '<meta name="description" content="' + escAttr(desc) + '">'); descs++; }
      }
      if (APPLY) {
        const bak = r.file + '.bak';
        if (!fs.existsSync(bak)) fs.copyFileSync(r.file, bak);
        const tmp = r.file + '.rankmadar-tmp';
        fs.writeFileSync(tmp, html);
        fs.renameSync(tmp, r.file);
      }
      titles++; changed++;
    }
  }
}

console.log((APPLY ? 'APPLIED' : 'DRY RUN') + ' — duplicate groups ' + [...groups.values()].filter((g) => g.length > 1).length +
  ' · titles to change ' + titles + ' · descriptions trimmed ' + descs + ' · files touched ' + changed);
