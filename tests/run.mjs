/**
 * Engine contract tests — run with: npm test
 *
 * One analyser, no framework, no mocks: the independent Rust/WASM component on real Arabic and
 * English copy. These assertions used to pin the vendor engine's shape (its 28 check ids, its
 * five-way `rate()` table, its per-check `titleWidth`, its separate `arabic` layer). That engine is
 * gone, so the same ground is covered against the contract the product actually ships: a populated
 * check collection with ratings, actionable recommendations, distribution states, localised
 * wording, real measurements, and identical output for identical input.
 */
import { analyzeIndependent, pickMeta, contentRoot, stripToText } from '@rankmadar/core';

let pass = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fails.push(name + (extra ? ' → ' + extra : '')); console.log('  FAIL ' + name + (extra ? ' → ' + extra : '')); }
}
function eq(name, actual, expected) { ok(name, actual === expected, 'got ' + actual + ', want ' + expected); }

/* ---------------------------------------------------------------- fixtures */
const FILLER = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the audit record travelling with the goods.';
const body = (kp, n, hits) => Array.from({ length: n }, (_, i) => `${i < hits ? kp + ' ' : ''}Line ${i} — ${FILLER}`).join('\n\n');

const OPTIONS = {
  keyphrase: 'PET bottles',
  title: 'PET bottles for export',
  description: 'Food-grade PET bottles with full traceability.',
  permalink: 'https://madeinegyptgate.com/pet-bottles/',
  slug: 'pet-bottles',
  lang: 'en',
};

const r = await analyzeIndependent({ ...OPTIONS, content: body('PET bottles', 8, 6) });
const weak = await analyzeIndependent({ ...OPTIONS, content: body('', 8, 0), keyphrase: 'recycling', title: 'Packaging' });
const shortDoc = await analyzeIndependent({ ...OPTIONS, content: 'PET bottles.\n\nToo short.' });

const AR_BODY = Array.from({ length: 8 }, (_, i) =>
  `${i < 6 ? 'زجاجات بلاستيكية ' : ''}سطر ${i} — المصنع يورّد عبوات معتمدة إلى أوروبا، وكل دفعة تُراجَع قبل الشحن من الإسكندرية.`).join('\n\n');
const ar = await analyzeIndependent({
  content: AR_BODY, keyphrase: 'زجاجات بلاستيكية', title: 'زجاجات بلاستيكية للتصدير',
  description: 'عبوات معتمدة بجودة غذائية للتصدير.', lang: 'ar', permalink: 'https://madeinegyptgate.com/ar/',
});

console.log('\n[1] the check collection is populated and well formed');
const all = [...r.checks.seo, ...r.checks.readability];
ok('seo checks present', r.checks.seo.length >= 9, r.checks.seo.length);
ok('readability checks present', r.checks.readability.length >= 1, r.checks.readability.length);
ok('every check has an id', all.every((c) => typeof c.id === 'string' && c.id.length > 0));
ok('ids are unique inside a collection, so one finding is one row',
  new Set(all.map((c) => c.id)).size === all.length, all.map((c) => c.id).join(','));
ok('every check carries text', all.every((c) => typeof c.text === 'string' && c.text.trim().length > 0));
ok('every check declares hasScore', all.every((c) => typeof c.hasScore === 'boolean'));
ok('every check names its engine', all.every((c) => c.source === 'rust-wasm'), [...new Set(all.map((c) => c.source))].join(','));
ok('the keyphrase row is present for the analysed phrase', r.checks.seo.some((c) => c.id === 'keyphrase:PET bottles'));

console.log('\n[2] ratings are the three traffic lights, never a vendor score');
const ratings = new Set(all.map((c) => c.rating));
for (const v of ratings) ok('rating "' + v + '" is a known verdict', ['good', 'ok', 'bad'].includes(v));
ok('a scored subset exists', all.some((c) => c.hasScore), 'no scored check at all');
ok('a well-optimised page earns at least one green', all.some((c) => c.rating === 'good'));
ok('a page without the keyphrase earns a red on its keyphrase row',
  weak.checks.seo.find((c) => c.id === 'keyphrase:recycling').rating === 'bad');
ok('a page without the keyphrase earns a red on the distribution verdict',
  weak.distribution.state === 'missing' && weak.distribution.score === 0);

console.log('\n[3] scores come from the Rust scorer, not from a vendor aggregate');
for (const k of ['seo', 'readability']) {
  ok(k + ' score is 0..100', r.scores[k] >= 0 && r.scores[k] <= 100, r.scores[k]);
}
eq('scoring source', r.scoring.source, 'rust-score');
eq('no legacy check contributes', r.scoring.legacyContributions, false);
ok('the scored contributions are reported', r.scoring.seo.counted.length > 0, JSON.stringify(r.scoring.seo.counted));
ok('the score says nothing is excluded silently', Array.isArray(r.scoring.seo.excluded));
ok('the answer names the engine', r.engine === 'rust-wasm' && r.notes.includes('independent-engine'));

console.log('\n[4] the distribution verdict distinguishes its four states');
eq('even', r.distribution.state, 'even');
ok('even is scored above 80', r.distribution.score >= 80, r.distribution.score);
ok('even means the keyphrase is spread over most regions without one dominating',
  r.distribution.regionsWithHit >= Math.ceil(r.distribution.regionsTotal / 2) && r.distribution.busiestShare <= 30,
  r.distribution.regionsWithHit + '/' + r.distribution.regionsTotal + ' regions · busiest ' + r.distribution.busiestShare + '%');
eq('missing', weak.distribution.state, 'missing');
ok('missing is applicable and scores zero', weak.distribution.applicable === true && weak.distribution.score === 0);
eq('not_applicable for a text below the threshold', shortDoc.distribution.state, 'not_applicable');
ok('not_applicable is excluded from the verdict, not failed', shortDoc.distribution.applicable === false);
ok('the verdict is delivered once, outside the checks collection',
  !all.some((c) => c.id === 'keyphraseDistribution'), 'a duplicate distribution row leaked into checks');

console.log('\n[5] recommendations are actionable and plain');
ok('recommendations are an array', Array.isArray(r.recommendations));
ok('every recommendation has an id and text',
  r.recommendations.every((x) => x.id && typeof x.text === 'string' && x.text.trim().length > 0));
ok('recommendation ids are check ids', r.recommendations.every((x) => all.some((c) => c.id === x.id) || x.id === 'keyphraseDistribution'),
  r.recommendations.map((x) => x.id).join(','));
ok('no vendor link survives in the text',
  r.recommendations.every((x) => !/<a\s|yoa\.st/i.test(x.text)));
ok('a missing keyphrase is the first thing to fix',
  weak.recommendations[0] && weak.recommendations[0].id === 'keyphraseDistribution',
  JSON.stringify(weak.recommendations[0]));

console.log('\n[6] one engine, two languages');
eq('Arabic direction', ar.direction, 'rtl');
eq('English direction', r.direction, 'ltr');
const arTexts = [...ar.checks.seo, ...ar.checks.readability].map((c) => c.text).join(' ');
ok('Arabic requests get Arabic findings', /[\u0600-\u06FF]/.test(arTexts));
ok('Arabic requests get no English finding', !/[A-Za-z]{4,}/.test(arTexts.replace(/PET|HDPE|SEO|HTML|URL/g, '')), arTexts.slice(0, 120));
ok('Arabic recommendations are Arabic', ar.recommendations.every((x) => /[\u0600-\u06FF]/.test(x.text)));
ok('Arabic distribution advice is Arabic', /[\u0600-\u06FF]/.test(ar.distribution.recommendation));
const enTexts = all.map((c) => c.text).join(' ');
ok('English requests get no Arabic finding', !/[\u0600-\u06FF]/.test(enTexts));
ok('the same finding is worded per language', r.distribution.recommendation !== ar.distribution.recommendation);

console.log('\n[7] the page helpers read markup, they do not analyse it');
const page = '<!doctype html><html><head><title>عنوان الصفحة</title>'
  + '<meta name="description" content="وصف تجريبي للصفحة"><meta name="robots" content="noindex">'
  + '<link rel="canonical" href="https://x.test/a"></head><body><header>H</header><main><h1>عنوان</h1><p>نص</p></main></body></html>';
const meta = pickMeta(page);
eq('title', meta.title, 'عنوان الصفحة');
eq('description', meta.description, 'وصف تجريبي للصفحة');
eq('canonical', meta.canonical, 'https://x.test/a');
eq('robots', meta.robots, 'noindex');
eq('main root extracted', contentRoot(page).includes('<h1>'), true);
eq('script removed', contentRoot('<body><script>x()</script><p>نص</p></body>').includes('<script'), false);
eq('visible text only', stripToText('<p>a <b>b</b></p>'), 'a b');

console.log('\n[8] measurements are counted, not guessed');
ok('word count is real', r.measurements.wordCount > 150, r.measurements.wordCount);
ok('the content block agrees with it', r.content.words === r.measurements.wordCount);
ok('sentences and paragraphs are counted', r.measurements.sentenceCount >= 8 && r.measurements.paragraphCount >= 8,
  r.measurements.sentenceCount + ' sentences · ' + r.measurements.paragraphCount + ' paragraphs');
ok('readability score is a number for a long page', typeof r.scores.readability === 'number', r.scores.readability);
eq('short text is short', shortDoc.measurements.wordCount, 4);

console.log('\n[9] same input, same output');
const again = await analyzeIndependent({ ...OPTIONS, content: body('PET bottles', 8, 6) });
eq('byte-identical on a second run', JSON.stringify(again), JSON.stringify(r));
ok('no accumulated state leaks into a different page',
  (await analyzeIndependent({ ...OPTIONS, content: body('', 4, 0), keyphrase: 'recycling' })).scores.seo <= r.scores.seo);

console.log('\n' + (fails.length ? 'FAILED ' + fails.length + ' / ' + (pass + fails.length) : 'ALL ' + pass + ' CHECKS PASSED'));
if (fails.length) { for (const f of fails) console.log(' - ' + f); process.exit(1); }
