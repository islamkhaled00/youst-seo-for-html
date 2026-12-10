/**
 * Head-tag writer tests — the safety rules that decide whether a page may be written at all.
 *   node tests/patch.test.mjs
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { patchHtml, readFields } = require('../engine/patch.js');

let pass = 0;
const fails = [];
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fails.push(name + (extra ? ' → ' + extra : '')); console.log('  FAIL ' + name + (extra ? ' → ' + extra : '')); }
};
const eq = (name, a, b) => ok(name, a === b, 'got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b));

const PAGE = '<!doctype html>\n<html lang="ar" dir="rtl">\n<head>\n<meta charset="utf-8">\n' +
  '<title>عنوان قديم</title>\n' +
  '<meta name="description" content="وصف قديم">\n' +
  '<meta name="robots" content="index,follow">\n' +
  '<link rel="canonical" href="https://x.test/old/">\n' +
  '<meta property="og:title" content="og قديم">\n' +
  '  <link rel="stylesheet" href="/a.css">\n</head>\n<body><main><h1>عنوان</h1><p>نص</p></main></body>\n</html>\n';

console.log('\n[1] no change → byte-identical');
const same = patchHtml(PAGE, {});
eq('unchanged html', same.html, PAGE);
eq('no changes reported', same.changes.length, 0);

console.log('\n[2] update existing tags in place');
const up = patchHtml(PAGE, { title: 'عنوان جديد', description: 'وصف جديد', canonical: 'https://x.test/new/' });
eq('title replaced', /<title>عنوان جديد<\/title>/.test(up.html), true);
eq('description replaced', /name="description" content="وصف جديد"/.test(up.html), true);
eq('canonical replaced', /rel="canonical" href="https:\/\/x\.test\/new\/"/.test(up.html), true);
eq('old values gone', up.html.includes('عنوان قديم') || up.html.includes('وصف قديم') || up.html.includes('/old/'), false);
eq('body untouched', up.html.slice(up.html.indexOf('<body')).trim(), PAGE.slice(PAGE.indexOf('<body')).trim());
eq('other tags untouched', up.html.includes('<link rel="stylesheet" href="/a.css">'), true);
eq('CRLF style preserved (LF here)', up.html.includes('\r\n'), false);

console.log('\n[3] insert missing tags once');
const sparse = '<html><head><title>t</title></head><body>x</body></html>';
const ins = patchHtml(sparse, { description: 'd', ogTitle: 'o' });
eq('description inserted once', (ins.html.match(/name="description"/g) || []).length, 1);
eq('og:title inserted once', (ins.html.match(/property="og:title"/g) || []).length, 1);
eq('inserted inside head', ins.html.indexOf('<meta name="description"') < ins.html.indexOf('</head>'), true);
eq('first patch only', ins.changes.filter((c) => c.startsWith('+')).length, 2);

console.log('\n[4] duplicates collapse to one');
const dup = '<html><head><title>t</title><meta name="description" content="a"><meta name="description" content="b"></head><body>x</body></html>';
const dedup = patchHtml(dup, { description: 'c' });
eq('one description left', (dedup.html.match(/name="description"/g) || []).length, 1);
eq('value is the new one', /content="c"/.test(dedup.html), true);

console.log('\n[5] attribute order and quoting are tolerated');
const reordered = '<html><head><title>t</title><meta content="x" name="description"></head><body>x</body></html>';
const fixed = patchHtml(reordered, { description: 'y' });
eq('content-first tag updated', /content="y"/.test(fixed.html), true);
eq('still one description', (fixed.html.match(/name="description"/g) || []).length, 1);

console.log('\n[6] CRLF and BOM survive');
const crlf = '\uFEFF' + PAGE.replace(/\n/g, '\r\n');
const outCrlf = patchHtml(crlf, { title: 'جديد' }).html;
eq('BOM kept', outCrlf.charCodeAt(0), 0xFEFF);
eq('CRLF kept', outCrlf.includes('\r\n'), true);
eq('no bare LF introduced', /[^\r]\n/.test(outCrlf.replace(/\r\n/g, '')), false);

console.log('\n[7] readFields round-trips what patchHtml writes');
const fields = readFields(up.html);
eq('title read back', fields.title, 'عنوان جديد');
eq('description read back', fields.description, 'وصف جديد');
eq('canonical read back', fields.canonical, 'https://x.test/new/');
eq('robots read back', fields.robots, 'index,follow');
eq('ogTitle read back', fields.ogTitle, 'og قديم');

console.log('\n[8] page without <head> is refused, not guessed');
const headless = patchHtml('<html><body>x</body></html>', { title: 't' });
eq('error is explicit', headless.error, 'no <head> element');
eq('html returned untouched', headless.html, '<html><body>x</body></html>');
eq('nothing reported as changed', headless.changes.length, 0);

console.log('\n[9] idempotent second pass');
const twice = patchHtml(up.html, { title: 'عنوان جديد', description: 'وصف جديد', canonical: 'https://x.test/new/' });
eq('second pass changes nothing', twice.html, up.html);

console.log('\n' + (fails.length ? 'FAILED ' + fails.length + ' / ' + (pass + fails.length) : 'ALL ' + pass + ' CHECKS PASSED'));
if (fails.length) process.exit(1);
