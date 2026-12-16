#!/usr/bin/env node
/**
 * rankmadar-next — run the post-build pass on any static export.
 *
 *   rankmadar-next --site out --base https://example.com [--schema] [--overwrite] [--no-sitemap]
 */
import { processOutput } from '../src/index.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const site = String(opt('site', 'out'));
const base = String(opt('base', ''));

if (!base) { console.error('usage: rankmadar-next --site out --base https://example.com [--schema] [--overwrite]'); process.exit(2); }

const r = processOutput(site, {
  base,
  schema: !!opt('schema', false),
  overwrite: !!opt('overwrite', false),
  sitemap: opt('no-sitemap', false) ? false : true,
});
console.log('pages   :', r.pages);
console.log('changed :', r.changed);
console.log('sitemap :', r.sitemap ? 'written' : 'skipped');
if (r.files.length) for (const f of r.files.slice(0, 10)) console.log('  ' + f.url, '·', f.changed.join(', '));
process.exit(0);
