#!/usr/bin/env node
/**
 * rankmadar cwv — Google's field data for the site.
 *
 *   node cli/psi.mjs --key AIza... --origin https://madeinegyptgate.com
 *   node cli/psi.mjs --key AIza... --url https://.../factories/abco-.../ --psi
 */
import fs from 'node:fs';
import path from 'node:path';
import { crux, pageSpeed } from '../lib/psi.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const KEY = String(opt('key', ''));
const ORIGIN = String(opt('origin', ''));
const URL_ = String(opt('url', ''));
const OUT = String(opt('out', 'reports/cwv.json'));
if (!ORIGIN && !URL_) { console.error('usage: node cli/psi.mjs --key K --origin https://site  [--url page --psi]'); process.exit(2); }

const report = { at: new Date().toISOString(), origin: ORIGIN || null, url: URL_ || null };
try {
  report.field = await crux({ origin: ORIGIN || undefined, url: URL_ || undefined, key: KEY || undefined });
} catch (e) {
  report.fieldError = e.message + (e.status === 404 ? ' (لا توجد بيانات ميدانية كافية لهذا الأصل)' : '');
}
if (URL_ && opt('psi', false)) {
  try { report.lab = await pageSpeed({ url: URL_, key: KEY || undefined }); }
  catch (e) { report.labError = e.message; }
}

fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.writeFileSync(path.resolve(OUT), JSON.stringify(report, null, 2) + '\n', 'utf8');

if (report.field) {
  console.log('source      : CrUX (مستخدمون حقيقيون) ·', report.field.kind);
  for (const [name, m] of Object.entries(report.field.metrics)) {
    console.log('  ' + name.padEnd(6), 'p75', String(m.p75).padStart(8), '·', m.rating, '(' + m.good + '% جيد)');
  }
} else console.log('field       :', report.fieldError);
if (report.lab) console.log('lab         : perf', report.lab.scores.performance, '· seo', report.lab.scores.seo, '· LCP', Math.round(report.lab.lab.LCP || 0) + 'ms');
console.log('report      :', path.resolve(OUT));
