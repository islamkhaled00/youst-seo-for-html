#!/usr/bin/env node
/**
 * rankmadar schema — are the rich results actually eligible?
 *
 *   node cli/schema-check.mjs --site E:/_rankmadar_site_out [--out reports/schema.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { schemaAudit } from '../lib/schema-validate.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const SITE = path.resolve(String(opt('site', '')));
if (!SITE || !fs.existsSync(SITE)) { console.error('usage: node cli/schema-check.mjs --site <site> [--out file.json]'); process.exit(2); }
const OUT = String(opt('out', 'reports/schema.json'));

const r = schemaAudit(SITE);
fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.writeFileSync(path.resolve(OUT), JSON.stringify(r, null, 2) + '\n', 'utf8');

console.log('pages            :', r.pages, '· with JSON-LD', r.pagesWithLd, '· without', r.pagesWithout, '· invalid JSON', r.pagesInvalidJson);
const rows = Object.entries(r.byType).sort((a, b) => b[1].pages - a[1].pages).slice(0, 12);
for (const [t, v] of rows) {
  const missing = Object.entries(v.missing || {}).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => k + '×' + n).join(', ');
  console.log('  ' + t.padEnd(18), String(v.pages).padStart(5), missing ? '· ناقص: ' + missing : '· كامل ✓');
}
if (r.samples.length) {
  console.log('أمثلة ناقصة:');
  for (const s of r.samples.slice(0, 5)) console.log('  ' + s.url, '·', s.issues.map((i) => i.type + '[' + i.missing.join('/') + ']').join(' '));
}
console.log('report:', path.resolve(OUT));
