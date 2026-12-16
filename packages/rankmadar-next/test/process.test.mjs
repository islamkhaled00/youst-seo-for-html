import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { processPage, processOutput } from '../src/index.mjs';

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

/* ---------- one page in isolation ---------- */
const bare = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title></title></head>
<body><main><h1>مصنع العبوات البلاستيكية</h1>
<p>شركة تنتج عبوات PET وHDPE في برج العرب وتصدّر للمصانع.</p></main></body></html>`;

ok('missing title is filled from the H1, not invented', () => {
  const r = processPage(bare, { url: '/factories/a/', base: 'https://example.test' });
  assert.ok(r.html.includes('<title>مصنع العبوات البلاستيكية</title>'), r.html.match(/<title>[^<]*/)[0]);
  assert.ok(r.changed.includes('title'));
});

ok('missing description is derived from the page text, capped at 158', () => {
  const r = processPage(bare, { url: '/factories/a/', base: 'https://example.test' });
  const m = r.html.match(/<meta name="description" content="([^"]*)"/);
  assert.ok(m, 'description added');
  assert.ok(m[1].length > 20 && m[1].length <= 158, 'length ' + m[1].length);
  assert.ok(m[1].includes('عبوات'));
});

ok('canonical + OG + twitter are added once, from base + url', () => {
  const r = processPage(bare, { url: '/factories/a/', base: 'https://example.test' });
  assert.equal((r.html.match(/rel="canonical"/g) || []).length, 1);
  assert.ok(r.html.includes('href="https://example.test/factories/a/"'));
  for (const t of ['og:title', 'og:description', 'og:type', 'og:url', 'twitter:card']) assert.ok(r.html.includes(t), t);
});

ok('existing values are never overwritten by default', () => {
  const html = '<html><head><title>الأصلي</title><meta name="description" content="وصف أصلي"><link rel="canonical" href="https://x.test/keep/"></head><body><h1>آخر</h1></body></html>';
  const r = processPage(html, { url: '/x/', base: 'https://example.test' });
  assert.ok(r.html.includes('<title>الأصلي</title>'));
  assert.ok(r.html.includes('وصف أصلي'));
  assert.ok(r.html.includes('https://x.test/keep/'));
  assert.deepEqual(r.changed.sort(), ['og:description', 'og:title', 'og:type', 'og:url', 'twitter:card'],
    'only the missing social tags: ' + r.changed.join(','));
});

ok('overwrite:true replaces the values on request', () => {
  const html = '<html><head><title>قديم</title></head><body><h1>جديد</h1></body></html>';
  const r = processPage(html, { url: '/x/', base: 'https://example.test', overwrite: true });
  assert.ok(r.html.includes('<title>جديد</title>'));
});

ok('schema:true adds one WebPage block, not a graph', () => {
  const r = processPage(bare, { url: '/factories/a/', base: 'https://example.test', schema: true });
  const blocks = [...r.html.matchAll(/application\/ld\+json/g)].length;
  assert.equal(blocks, 1);
  const json = JSON.parse(r.html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(json['@type'], 'WebPage');
  assert.equal(json.url, 'https://example.test/factories/a/');
});

ok('a page without <head> is skipped, never corrupted', () => {
  const r = processPage('<p>fragment</p>', { base: 'https://x.test' });
  assert.equal(r.html, '<p>fragment</p>');
  assert.deepEqual(r.changed, []);
});

/* ---------- whole output ---------- */
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-next-'));
for (const p of ['', 'factories/a', 'about']) fs.mkdirSync(path.join(out, p), { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), bare);
fs.writeFileSync(path.join(out, 'factories/a/index.html'), bare.replace('مصنع العبوات البلاستيكية', 'مصنع آخر'));
fs.writeFileSync(path.join(out, 'about/index.html'), '<html><head><title>موجود</title><meta name="description" content="وصف موجود"><link rel="canonical" href="https://example.test/about/"></head><body><h1>عن</h1></body></html>');

ok('processOutput fills pages, writes sitemap and an idempotent report', () => {
  const r1 = processOutput(out, { base: 'https://example.test' });
  assert.equal(r1.pages, 3);
  // every page gains the missing social tags; the complete page keeps its own title/description
  assert.equal(r1.changed, 3);
  const about = fs.readFileSync(path.join(out, 'about/index.html'), 'utf8');
  assert.ok(about.includes('<title>موجود</title>'), 'existing title kept');
  assert.ok(about.includes('وصف موجود'), 'existing description kept');
  assert.ok(fs.existsSync(path.join(out, 'sitemap.xml')));
  const sm = fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8');
  assert.equal((sm.match(/<url>/g) || []).length, 3);
  assert.ok(sm.includes('https://example.test/factories/a/'));
  assert.ok(fs.existsSync(path.join(out, 'rankmadar-report.json')));

  const r2 = processOutput(out, { base: 'https://example.test' });
  assert.equal(r2.changed, 0, 'second run must change nothing');
});

console.log('\nALL ' + n + ' CHECKS PASSED');
