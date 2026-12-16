import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ar = require('../engine/ar.js');
import { analyzeIndependent, stripToText } from '@rankmadar/core';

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

/*
 * The analyser has one shape for both languages: the findings carry the requested language, and
 * there is no bolt-on `arabic` collection. This replaces the old assertion that a vendor-specific
 * Arabic layer existed — the behaviour it protected (Arabic in, Arabic out, English in, English
 * out, RTL declared) is what is pinned here.
 */
const AR_CONTENT = stripToText('<h1>أبكو المتحدة للعبوات</h1>'
  + '<p>شركة أبكو المتحدة تنتج عبوات بلاستيكية في برج العرب، وتورّد عبوات PET وHDPE لمصانع الأغذية.'
  + ' ويعمل المصنع على ثلاثة خطوط إنتاج، ويصدّر إلى عدة دول عربية وأفريقية.</p>'
  + '<h2>المنتجات</h2><p>عبوات PET وHDPE وأغطية بلاستيكية بدرجات غذائية، مع شهادات جودة معتمدة.</p>');

const arOut = await analyzeIndependent({
  content: AR_CONTENT, keyphrase: 'ابكو المتحدة للعبوات', title: 'أبكو المتحدة للعبوات | صنع في مصر',
  description: 'أبكو المتحدة للعبوات في برج العرب: عبوات PET وHDPE بجودة غذائية.', lang: 'ar',
});
const enOut = await analyzeIndependent({
  content: AR_CONTENT, keyphrase: 'abco united', title: 'Abco United for packaging',
  description: 'Abco United makes PET and HDPE bottles in Borg El Arab.', lang: 'en',
});
const textsOf = (r) => [...r.checks.seo, ...r.checks.readability].map((x) => x.text).join(' ');

ok('the analyser answers an Arabic page in Arabic, with no separate arabic layer', () => {
  assert.equal(arOut.direction, 'rtl');
  assert.deepEqual(arOut.checks.arabic, [], 'the independent contract has no bolt-on Arabic array');
  assert.match(textsOf(arOut), /[\u0600-\u06FF]/, 'Arabic findings expected');
  assert.match(arOut.distribution.recommendation, /[\u0600-\u06FF]/, 'Arabic distribution advice expected');
});

ok('the same content analysed as English is English and left-to-right', () => {
  assert.equal(enOut.direction, 'ltr');
  assert.doesNotMatch(textsOf(enOut), /[\u0600-\u06FF]/, 'English findings expected');
  assert.notEqual(textsOf(arOut), textsOf(enOut), 'the wording must follow the request, not the content');
});

console.log('\nALL ' + n + ' CHECKS PASSED');
