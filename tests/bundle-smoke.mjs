/**
 * Bundle smoke test: the built IIFE must define window.Youst and do real work inside a bare VM
 * context (no Node globals, no filesystem, no wasm).
 *
 * What the bundle is now: the dependency-free helpers — head-tag reading and writing, the content
 * root, localisation, Arabic text handling. What it is NOT: an analysis engine. The only analyser is
 * the Rust/WASM component, which needs `fs` and a compiled artifact, so it cannot live in a browser
 * bundle; the editor calls it over the API instead. `analyze` therefore refuses with a message, and
 * this test pins both halves: the helpers work, and no second engine shipped.
 *
 *   node tests/bundle-smoke.mjs      (run npm run build first)
 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundle = path.join(root, 'dist', 'youst-engine.js');

if (!fs.existsSync(bundle)) { console.error('missing ' + bundle + ' — run npm run build'); process.exit(1); }
const code = fs.readFileSync(bundle, 'utf8');

const sandbox = { window: {}, console, Date, Math, JSON, setTimeout, clearTimeout };
sandbox.globalThis = sandbox;
sandbox.self = sandbox.window;

let error = null;
try { vm.runInNewContext(code, sandbox, { filename: 'youst-engine.js' }); } catch (e) { error = e; }
if (error) { console.error('BUNDLE THREW AT LOAD: ' + error.message); process.exit(1); }

const api = sandbox.window.Youst;
if (!api) { console.error('window.Youst is undefined after loading the bundle'); process.exit(1); }

const checks = [];
const required = ['readFields', 'patchHtml', 'pickMeta', 'contentRoot', 'stripToText', 'translateText', 'hintFor', 'measureTitleWidth'];
const missing = required.filter((k) => typeof api[k] !== 'function');
checks.push(['every helper is exported' + (missing.length ? ' (missing ' + missing.join(',') + ')' : ''), missing.length === 0]);

const html = '<!doctype html><html lang="ar" dir="rtl"><head><title>سوق المنتجات المصرية</title>'
  + '<meta name="description" content="وصف"><meta name="keywords" content="منتجات مصرية"></head>'
  + '<body><main><h1>سوق المنتجات المصرية</h1><p>نص عربي كافٍ للتحليل داخل المتصفح.</p></main></body></html>';

checks.push(['meta title read', api.pickMeta(html).title === 'سوق المنتجات المصرية']);
checks.push(['readFields reads the markup', api.readFields(html).title === 'سوق المنتجات المصرية']);
checks.push(['contentRoot keeps <main> and drops the head', api.contentRoot(html).includes('<h1>') && !api.contentRoot(html).includes('<title>')]);
checks.push(['stripToText yields visible text only', api.stripToText('<p>a <b>b</b></p>') === 'a b']);
checks.push(['patchHtml rewrites a field', api.patchHtml(html, { title: 'عنوان جديد' }).html.includes('<title>عنوان جديد</title>')]);
checks.push(['localisation works', api.translateText("<a href='https://example.org/x'>Keyphrase density</a>: The keyphrase was found 4 times.", 'ar').includes('كثافة العبارة')]);
checks.push(['no pixels without a document', api.measureTitleWidth('x') === null]);

// A second engine in the bundle is exactly what removing the vendor package was meant to prevent.
let refused = '';
try { api.analyze(html, { keyword: 'منتجات مصرية' }); } catch (e) { refused = e.message; }
checks.push(['analysis is refused, naming the supported path', /analysis runs on the server/i.test(refused) && /\/analysis/.test(refused)]);
checks.push(['the bundle is helpers only, not a vendored engine (' + Math.round(code.length / 1024) + 'KB)', code.length < 200 * 1024]);

let failed = 0;
for (const [name, ok] of checks) { console.log((ok ? '  ok   ' : '  FAIL ') + name); if (!ok) failed++; }

console.log('\nbundle ' + Math.round(code.length / 1024) + 'KB · ' + Object.keys(api).length + ' helpers');
console.log(failed ? 'BUNDLE SMOKE FAILED' : 'BUNDLE SMOKE OK');
process.exit(failed ? 1 : 0);
