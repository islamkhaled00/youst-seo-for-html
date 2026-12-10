import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ar = require('../engine/ar.js');
const { analyze } = require('../engine/entry.js');

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

ok('normalise: hamza / taa marbuta / yaa / tashkeel / tatweel', () => {
  assert.equal(ar.normalize('أبكو المتحدة للعبوات'), ar.normalize('ابكو المتحده للعبوات'));
  assert.equal(ar.normalize('شَرِكَةٌ'), 'شركه');
  assert.equal(ar.normalize('مصطفى'), 'مصطفي');
  assert.equal(ar.normalize('مصنـــع'), 'مصنع');
  assert.equal(ar.normalize('  بلاستيك، وعبوات!  '), 'بلاستيك وعبوات');
});

ok('countPhrase respects word boundaries (no substring false positives)', () => {
  const t = 'نصنع عبوات بلاستيكية وعبوات معدنية';
  assert.equal(ar.countPhrase(t, 'عبوات'), 2);
  assert.equal(ar.countPhrase(t, 'عبوات بلاستيكية'), 1);
  assert.equal(ar.countPhrase(t, 'بلاستي'), 0);
  assert.equal(ar.countPhrase(t, 'أبكو'), 0);
});

ok('countPhrase matches a keyword written in another hamza form', () => {
  const t = 'شركة أبكو المتحدة تنتج العبوات';
  assert.equal(ar.countPhrase(t, 'ابكو'), 1);
  assert.equal(ar.hasPhrase(t, 'ابكو المتحدة'), true);
});

ok('density uses word counts, not characters', () => {
  const t = 'عبوات ' + 'كلمة '.repeat(98); // 99 words, 1 hit
  const d = ar.density(t, 'عبوات');
  assert.equal(d, 1.01);
  assert.equal(ar.density('', 'عبوات'), 0);
});

ok('estimateWidthPx grows with length and stays a positive integer', () => {
  const a = ar.estimateWidthPx('محولات كهربائية', 20);
  const b = ar.estimateWidthPx('محولات كهربائية من تو إم إلكتريك — توزيع وتصنيع', 20);
  assert.ok(a > 0 && b > a);
  assert.equal(Number.isInteger(b), true);
});

ok('arabicChecks: keyword written differently still passes the found/intro checks', () => {
  const html = '<h2>عن المنشأة</h2><p>شركة ابكو المتحده للعبوات تنتج عبوات بلاستيكية.</p>' +
    '<h3>المنتجات</h3><h3>الأسواق</h3>';
  const items = ar.arabicChecks(html, { keyword: 'أبكو المتحدة للعبوات', title: 'أبكو المتحدة للعبوات | صنع في مصر', description: 'أبكو المتحدة للعبوات في برج العرب' });
  const by = (id) => items.find((x) => x.id === id);
  assert.equal(by('ar/keyphraseFound').rating, 'good');
  assert.equal(by('ar/keyphraseInIntro').rating, 'good');
  assert.equal(by('ar/keyphraseInTitle').rating, 'good');
  assert.equal(by('ar/keyphraseInDescription').rating, 'good');
  assert.equal(by('ar/keyphraseInSubheadings').rating, 'ok');
  assert.ok(by('ar/keyphraseDensity').text.includes('%'));
});

ok('arabicChecks: absent keyword is reported as bad, not silent', () => {
  const items = ar.arabicChecks('<p>نص عن شيء آخر تماماً ولا علاقة له.</p>', { keyword: 'محولات كهربائية' });
  assert.equal(items.find((x) => x.id === 'ar/keyphraseFound').rating, 'bad');
  assert.equal(items.find((x) => x.id === 'ar/keyphraseDensity').rating, 'bad');
});

ok('analyze() returns the arabic block for ar pages and omits it for en', () => {
  const html = '<html lang="ar" dir="rtl"><head><title>أبكو المتحدة للعبوات</title>' +
    '<meta name="description" content="عبوات بلاستيكية من أبكو"><link rel="canonical" href="https://x.test/a/"></head>' +
    '<body><main><h1>أبكو المتحدة للعبوات</h1><p>شركة أبكو المتحدة تنتج عبوات بلاستيكية في برج العرب.</p>' +
    '<h2>المنتجات</h2><p>عبوات PET وHDPE.</p></main></body></html>';
  const r = analyze(html, { keyword: 'ابكو المتحدة للعبوات', locale: 'ar', permalink: 'https://x.test/a/' });
  assert.ok(Array.isArray(r.arabic) && r.arabic.length >= 4, 'arabic items present');
  assert.ok(r.arabic.every((x) => /^ar\//.test(x.id)));
  const en = analyze(html, { keyword: 'abco', locale: 'en' });
  assert.deepEqual(en.arabic, []);
});

console.log('\nALL ' + n + ' CHECKS PASSED');
