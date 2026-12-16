import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeIndependent, readFields, contentRoot, stripToText } from '@rankmadar/core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
let n = 0; const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

/* Fixture: one Arabic factory page whose values we know exactly. */
const site = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-verify-'));
fs.mkdirSync(path.join(site, 'factories/demo'), { recursive: true });
const TITLE = 'أبكو المتحدة للعبوات البلاستيكية في برج العرب';
const DESC = 'أبكو المتحدة للعبوات: مصنع عبوات PET وHDPE في المنطقة الصناعية الرابعة ببرج العرب، توريد للمصانع والتصدير.';
const url = '/factories/demo/';
const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>${TITLE}</title>
<meta name="description" content="${DESC}">
<link rel="canonical" href="https://example.test${url}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta property="og:title" content="${TITLE}">
<meta property="og:description" content="${DESC}">
<meta property="og:type" content="website">
<meta property="og:url" content="https://example.test${url}">
</head><body><header>H</header><main>
<h1>أبكو المتحدة للعبوات البلاستيكية</h1>
<p>شركة أبكو المتحدة تنتج عبوات بلاستيكية في برج العرب، وتورّد عبوات PET وHDPE لمصانع الأغذية والمشروبات.</p>
<h2>المنتجات</h2><p>عبوات PET وHDPE وأغطية بلاستيكية بدرجات غذائية.</p>
<img src="/img/x.png" alt="عبوات بلاستيكية">
</main><footer>F</footer></body></html>`;
fs.writeFileSync(path.join(site, 'factories/demo/index.html'), html);

await ok('engine reads the page exactly as written (title/description/canonical)', async () => {
  const f = readFields(html);
  assert.equal(f.title, TITLE);
  assert.equal(f.description, DESC);
  assert.equal(f.canonical, 'https://example.test' + url);
  assert.equal(f.robots.includes('index'), true);
});

await ok('analysis returns findings in Arabic, from the one engine, on the real page', async () => {
  const r = await analyzeIndependent({
    content: stripToText(contentRoot(html)), keyphrase: 'أبكو المتحدة للعبوات', title: TITLE, description: DESC,
    permalink: 'https://example.test' + url, lang: 'ar',
  });
  assert.equal(r.engine, 'rust-wasm', 'the analysis must name its engine');
  assert.ok(r.checks.seo.length >= 9, 'seo items: ' + r.checks.seo.length);
  assert.ok(r.checks.readability.length >= 1, 'readability items: ' + r.checks.readability.length);
  // A short page may have nothing scored — that must read as "unavailable", never as a pass.
  for (const k of ['seo', 'readability']) {
    const v = r.scores[k];
    assert.ok(v === null || (typeof v === 'number' && v >= 0 && v <= 100), k + ' score: ' + v);
    assert.ok(v !== null || r.scores[k + 'State'] === 'unavailable', k + ' must declare itself unavailable, got ' + r.scores[k + 'State']);
  }
  assert.equal(r.direction, 'rtl');
  const texts = [...r.checks.seo, ...r.checks.readability].map((x) => x.text).join(' ');
  assert.match(texts, /[\u0600-\u06FF]/, 'Arabic findings expected');
  const bad = [...r.checks.seo, ...r.checks.readability].filter((x) => x.rating === 'bad').map((x) => x.id);
  assert.ok(!bad.includes('keyphrase:أبكو المتحدة للعبوات'), 'keyphrase must be found: ' + bad.join(','));
  assert.ok(!bad.includes('title'), 'the title carries the keyphrase: ' + bad.join(','));
  assert.ok(r.distribution && r.distribution.engine === 'rust-wasm', 'the distribution verdict is present');
});

await ok('a page that really lacks the keyphrase is reported as bad (no false pass)', async () => {
  const other = html.replace(/أبكو المتحدة للعبوات/g, 'شركة أخرى').replace(/عبوات بلاستيكية/g, 'منتجات معدنية');
  // Long enough for the distribution verdict to apply: a short text would be "not applicable",
  // which is a different answer from "the keyphrase is missing from a page that could rank".
  // The verdict needs regions, and a region is a paragraph: repeat the copy as separate lines.
  const one = stripToText(contentRoot(other));
  const long = Array.from({ length: 8 }, () => one).join('\n\n');
  const r = await analyzeIndependent({
    content: long, keyphrase: 'عبوات بلاستيكية', title: 'شركة أخرى', lang: 'ar',
  });
  assert.equal(r.distribution.state, 'missing', JSON.stringify(r.distribution));
  assert.equal(r.checks.seo.find((x) => x.id.startsWith('keyphrase:')).rating, 'bad');
});

/* ---------- API write path ---------- */
const PORT = 4793;
const proc = spawn(process.execPath, [path.join(root, 'server/serve.mjs'), '--site', site, '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
const base = 'http://127.0.0.1:' + PORT + '/__rankmadar/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 50; i++) { try { const r = await fetch(base + 'api/site'); if (r.ok) break; } catch { /* wait */ } await wait(120); }

await ok('api/page returns the same values the file has', async () => {
  const r = await (await fetch(base + 'api/page?path=' + encodeURIComponent(url))).json();
  assert.equal(r.fields.title, TITLE);
  assert.equal(r.fields.description, DESC);
  assert.equal(r.lang, 'ar');
  assert.equal(r.dir, 'rtl');
});

await ok('saving a new title writes the file, keeps a .bak, and the API reads it back', async () => {
  const js = await (await fetch(base + 'admin.js')).text();
  const TOKEN = (js.match(/TOKEN\s*=\s*['"]([a-f0-9]+)['"]/i) || [])[1];
  const NEW = 'أبكو المتحدة — عبوات بلاستيكية في برج العرب';
  const res = await fetch(base + 'api/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-rankmadar-token': TOKEN },
    body: JSON.stringify({ path: url, fields: { title: NEW } }),
  });
  assert.ok([200, 201].includes(res.status), 'apply status ' + res.status);
  const onDisk = fs.readFileSync(path.join(site, 'factories/demo/index.html'), 'utf8');
  assert.ok(onDisk.includes(NEW), 'new title written');
  assert.ok(fs.existsSync(path.join(site, 'factories/demo/index.html.bak')), '.bak created');
  const back = await (await fetch(base + 'api/page?path=' + encodeURIComponent(url))).json();
  assert.equal(back.fields.title, NEW);
});

proc.kill();
await wait(200);
fs.rmSync(site, { recursive: true, force: true });

console.log('\nALL ' + n + ' CHECKS PASSED');
