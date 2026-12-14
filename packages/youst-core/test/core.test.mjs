import assert from 'node:assert/strict';
import * as core from '../src/index.mjs';

let n = 0; const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><title>مصنع العبوات البلاستيكية | منصة صنع في مصر</title>
<meta name="description" content="شركة تنتج عبوات PET وHDPE في برج العرب وتصدّر للمصانع المصرية والعربية بخبرة تتجاوز عشرين عاماً في التعبئة والتغليف.">
<link rel="canonical" href="https://madeinegyptgate.com/factories/abco/"><meta name="robots" content="index,follow"></head>
<body><h1>مصنع العبوات البلاستيكية</h1><main><p>تنتج الشركة عبوات PET وHDPE.</p><h2>المنتجات</h2><p>عبوات بلاستيكية للعصائر.</p></main></body></html>`;

await ok('analyzeIndependent returns checks with identifiers, ratings and a score', async () => {
  // The package no longer exposes a vendor analyser: one engine, one result shape.
  assert.equal('analyzePage' in core, false, 'the vendor entry point must be gone');
  const r = await core.analyzeIndependent({ content: core.stripToText(core.contentRoot(html)), keyphrase: 'عبوات بلاستيكية', title: 'مصنع العبوات البلاستيكية', lang: 'ar' });
  assert.equal(r.engine, 'rust-wasm');
  assert.ok(Array.isArray(r.checks.seo) && r.checks.seo.length >= 9, 'seo checks: ' + (r.checks.seo || []).length);
  assert.ok(r.checks.seo.every((c) => c.id && c.rating), 'each check has id + rating');
  assert.ok(r.checks.seo.some((c) => /title/i.test(c.id)), 'has a title check');
  assert.equal(r.direction, 'rtl');
});

await ok('readFields gives back what is actually in the markup', () => {
  const f = core.readFields(html);
  assert.ok(f.title.includes('العبوات'));
  assert.ok(f.description.length > 40);
  assert.equal(f.canonical, 'https://madeinegyptgate.com/factories/abco/');
});

await ok('arabic layer matches prefixes correctly', () => {
  assert.ok(core.arabic.countPhrase('ننتج عبوات بلاستيكية', 'عبوات') >= 1);
  assert.equal(core.arabic.countPhrase('ننتج بلاستيكية', 'عبوات'), 0);
});

await ok('measure returns visible-word counts (not raw HTML)', () => {
  const m = core.measure(html);
  assert.ok(m.words > 5 && m.words < 60, 'words: ' + m.words);
});

await ok('patchHtml writes a field and keeps the rest intact', () => {
  const { html: out, changes } = core.patchHtml(html, { description: 'وصف جديد للاختبار' });
  assert.ok(changes.some((c) => c.includes('description')), 'changes: ' + changes.join(','));
  assert.ok(out.includes('وصف جديد للاختبار'));
  assert.ok(out.includes('<h1>مصنع العبوات البلاستيكية</h1>'));
  assert.ok(out.includes('canonical'));
});

console.log('\nALL ' + n + ' CHECKS PASSED');
