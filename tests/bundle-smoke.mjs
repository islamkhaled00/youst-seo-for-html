/**
 * Bundle smoke test: the built IIFE must define window.Youst and analyse HTML inside a bare
 * VM context (no Node globals). Catches the class of breakage where a computed require() makes
 * esbuild emit code that throws at load time — the page then silently has no engine.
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

const required = ['analyze', 'rate', 'measureTitleWidth', 'pickMeta', 'contentRoot'];
const missing = required.filter((k) => typeof api[k] !== 'function');
if (missing.length) { console.error('missing exports: ' + missing.join(', ')); process.exit(1); }

const html = '<!doctype html><html><head><title>سوق المنتجات المصرية</title>' +
  '<meta name="description" content="وصف"><meta name="keywords" content="منتجات مصرية"></head>' +
  '<body><main><h1>سوق المنتجات المصرية</h1><p>نص عربي كافٍ للتحليل داخل المتصفح.</p></main></body></html>';

let result;
try {
  result = api.analyze(html, { keyword: 'منتجات مصرية', locale: 'ar', permalink: 'https://x.test/market/' }, { premium: true });
} catch (e) {
  console.error('analyze() threw inside the VM: ' + e.message);
  process.exit(1);
}

const checks = [];
checks.push(['meta title read', result.meta.title === 'سوق المنتجات المصرية']);
checks.push(['assessments ran', result.seo.length >= 20]);
checks.push(['score in range', result.scores.seo >= 0 && result.scores.seo <= 100]);
checks.push(['no pixels in a VM (document absent)', result.titleWidth === null]);

let failed = 0;
for (const [name, ok] of checks) { console.log((ok ? '  ok   ' : '  FAIL ') + name); if (!ok) failed++; }

console.log('\nbundle ' + Math.round(code.length / 1024) + 'KB · ' + result.seo.length + ' SEO checks · ' + result.readability.length + ' readability checks');
console.log(failed ? 'BUNDLE SMOKE FAILED' : 'BUNDLE SMOKE OK');
process.exit(failed ? 1 : 0);
