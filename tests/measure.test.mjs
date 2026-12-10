import assert from 'node:assert/strict';
import { measure, measurePage, countWords, htmlToText } from '../lib/render-text.mjs';
import { findRegion, regionMetrics } from '../lib/content-region.mjs';

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

const page = (body) => `<html lang="ar"><head><title>t</title></head><body><header>رأس</header>${body}<footer>تذييل</footer></body></html>`;

ok('hidden attribute is excluded, aria-hidden text is kept (it is still rendered)', () => {
  const html = '<div><p>ظاهر</p><p hidden>نص مخفي تماماً</p><p aria-hidden="true">نص مرئي لقارئ الشاشة</p></div>';
  const t = htmlToText(html, { dropChrome: false });
  assert.ok(t.includes('ظاهر'));
  assert.equal(t.includes('تماماً'), false, 'hidden block must be gone');
  assert.ok(t.includes('قارئ الشاشة'), 'aria-hidden block must stay');
});

ok('inline display:none and closed <details> are excluded; open details stays', () => {
  const html = '<div style="display:none">مطموس</div><details><summary>ملخص</summary>مغلق</details><details open><summary>مفتوح</summary>ظاهر</details>';
  const t = htmlToText(html, { dropChrome: false });
  assert.equal(t.includes('مطموس'), false);
  assert.equal(t.includes('مغلق'), false);
  assert.ok(t.includes('ظاهر'));
});

ok('measure separates visible from raw and reports the hidden ratio', () => {
  const html = '<main><p>' + 'كلمة '.repeat(80) + '</p><p hidden>' + 'مخفي '.repeat(20) + '</p></main>';
  const m = measure(html);
  assert.equal(m.words, 80);
  assert.equal(m.wordsRaw, 100);
  assert.equal(m.hiddenWords, 20);
  assert.ok(m.hiddenRatio > 0.15 && m.hiddenRatio < 0.25);
});

ok('countWords ignores punctuation-only tokens and normalises Arabic variants', () => {
  assert.equal(countWords('عبوات، بلاستيكية! (PET) 2024'), 4);
  assert.equal(countWords('أبكو المتحدة'), countWords('ابكو المتحده'));
});

ok('findRegion honours the map selector and reports its source', () => {
  const html = page('<div class="brand">شعار</div><main><h1>عنوان</h1><p>' + 'نص '.repeat(120) + '</p></main>');
  const r = findRegion(html, { content: { region: 'main' } });
  assert.equal(r.selector, 'main');
  assert.equal(r.source, 'map');
  assert.ok(r.words >= 120);
});

ok('findRegion falls back when the mapped selector is wrong or too thin', () => {
  const html = page('<div class="content"><p>' + 'نص طويل '.repeat(150) + '</p></div><main><p>قصير</p></main>');
  const r = findRegion(html, { content: { region: '#nope' } });
  assert.equal(r.source, 'fallback');
  assert.ok(r.words >= 100, 'picked a region with real text');
});

ok('regionMetrics exposes region + page words together', () => {
  const html = page('<main><p>' + 'نص '.repeat(90) + '</p></main>');
  const m = regionMetrics(html, { content: { region: 'main' } });
  const pg = measurePage(html);
  assert.equal(m.words, 90);
  assert.ok(pg.pageWords > m.words, 'page counts chrome too');
  assert.equal(m.region, 'main');
});

console.log('\nALL ' + n + ' CHECKS PASSED');
