#!/usr/bin/env node
/**
 * RankMadar SEO — write the SEO fields into a static HTML page.
 *
 *   node cli/apply.mjs <page.html> --title "..." --description "..." --canonical "https://..." \
 *        [--robots "index,follow"] [--og-title "..."] [--og-description "..."] [--og-image "..."] \
 *        [--dry-run] [--no-backup]
 *
 * Safety: writes only the <head>, keeps one <page>.html.bak the first time, refuses to write when
 * nothing changes, and prints a unified diff of the head region.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { patchHtml, readFields } = require('../engine/patch.js');

const argv = process.argv.slice(2);
const file = argv.find((a) => !a.startsWith('--'));
const flag = (name) => {
  const i = argv.indexOf('--' + name);
  if (i === -1) return undefined;
  const next = argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
};

if (!file || !fs.existsSync(file)) {
  console.error('usage: node cli/apply.mjs <page.html> [--title "..."] [--description "..."] [--dry-run]');
  process.exit(2);
}

const MAP = {
  title: 'title',
  description: 'description',
  canonical: 'canonical',
  robots: 'robots',
  'og-title': 'ogTitle',
  'og-description': 'ogDescription',
  'og-image': 'ogImage',
  'og-url': 'ogUrl',
  'twitter-title': 'twitterTitle',
  'twitter-description': 'twitterDescription',
  'twitter-image': 'twitterImage',
};

const fields = {};
for (const [flagName, key] of Object.entries(MAP)) {
  const v = flag(flagName);
  if (typeof v === 'string') fields[key] = v;
}

if (!Object.keys(fields).length) {
  console.error('no fields given. Known flags: ' + Object.keys(MAP).map((k) => '--' + k).join(' '));
  process.exit(2);
}

const before = fs.readFileSync(file, 'utf8');
const result = patchHtml(before, fields);

if (result.error) {
  console.error('refused: ' + result.error);
  process.exit(1);
}

if (result.html === before) {
  console.log('no change — file left untouched (' + file + ')');
  process.exit(0);
}

const headOf = (html) => (html.match(/<head\b[\s\S]*?<\/head>/i) || [''])[0];
const a = headOf(before).split(/\r?\n/);
const b = headOf(result.html).split(/\r?\n/);
const removed = a.filter((line) => !b.includes(line) && line.trim());
const added = b.filter((line) => !a.includes(line) && line.trim());

console.log('file      : ' + file);
console.log('changed   : ' + result.changes.join(', '));
for (const line of removed) console.log('- ' + line.trim());
for (const line of added) console.log('+ ' + line.trim());

if (flag('dry-run')) {
  console.log('\ndry run — nothing written. Re-run without --dry-run to apply.');
  process.exit(0);
}

if (!flag('no-backup')) {
  const bak = file + '.bak';
  if (!fs.existsSync(bak)) {
    fs.copyFileSync(file, bak);
    console.log('backup    : ' + path.basename(bak));
  } else {
    console.log('backup    : ' + path.basename(bak) + ' already exists (kept the first copy)');
  }
}

fs.writeFileSync(file, result.html, 'utf8');
const after = readFields(fs.readFileSync(file, 'utf8'));
console.log('written   : ' + Buffer.byteLength(result.html, 'utf8') + ' bytes');
console.log('read back : title="' + (after.title || '').slice(0, 60) + '" desc=' + (after.description || '').length + ' chars canonical=' + (after.canonical || '—'));
