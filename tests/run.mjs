/**
 * Engine tests — run with: npm test
 * No framework, no mocks: real yoastseo on real Arabic fixtures.
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const engine = require('../engine/entry.js');

const SEO_IDS = [
  'introductionKeyword', 'keyphraseLength', 'keyphraseDensity', 'metaDescriptionKeyword',
  'metaDescriptionLength', 'subheadingsKeyword', 'textCompetingLinks', 'images',
  'altTextLength', 'duplicateAltText', 'redundantPhraseInAltText', 'nonDescriptiveAltText',
  'keyphraseStuffingInAltText', 'textLength', 'externalLinks', 'keyphraseInSEOTitle',
  'internalLinks', 'slugKeyword', 'functionWordsInKeyphrase', 'singleH1',
];
const READ_IDS = [
  'subheadingsTooLong', 'textParagraphTooLong', 'textSentenceLength', 'textTransitionWords',
  'passiveVoice', 'textPresence', 'sentenceBeginnings',
];

let pass = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fails.push(name + (extra ? ' → ' + extra : '')); console.log('  FAIL ' + name + (extra ? ' → ' + extra : '')); }
}
function eq(name, actual, expected) { ok(name, actual === expected, 'got ' + actual + ', want ' + expected); }

/* ---------------------------------------------------------------- fixtures */
const sample = [
  '<h1>سوق المنتجات المصرية</h1>',
  '<p>يجمع سوق المنتجات المصرية منتجات المصانع الوطنية في مكان واحد. ويمكن للمشتري تصفح المنتجات حسب القطاع والمحافظة.</p>',
  '<h2>لماذا تشتري منتجات مصرية</h2>',
  '<p>تتميز المنتجات المصرية بقربها من السوق وقدرتها على التوريد بكميات كبيرة. كما أن المصانع المصرية تعمل على تحديث خطوط الإنتاج.</p>',
  '<p>ومع ذلك، يظل البحث عن المورد المناسب صعباً على كثير من المشترين. ولذلك تعرض المنصة ملفاً لكل مصنع يوضح منتجاته وقطاعه ومحافظته.</p>',
  '<img src="img/product.jpg" alt="منتج مصري معروض في السوق">',
  '<p><a href="https://example.org/standard">اقرأ معايير الجودة</a> قبل الشراء.</p>',
].join('\n');

const options = {
  keyword: 'منتجات مصرية',
  title: 'سوق المنتجات المصرية — مصانع وموردون',
  description: 'سوق إلكتروني للمنتجات المصرية: اشتر من مصانع وموردين في محافظات مصر، واطلب عرض سعر لكميتك مباشرة من المصنع.',
  slug: 'market',
  permalink: 'https://madeinegyptgate.com/market.html',
  locale: 'ar',
};

console.log('\n[1] check inventory (same engine ids as WordPress)');
const r = engine.analyze(sample, options, { premium: true });
const ids = [...r.seo, ...r.readability].map((x) => x.id);
for (const id of SEO_IDS) ok('seo:' + id, ids.includes(id));
for (const id of READ_IDS) ok('readability:' + id, ids.includes(id));
ok('total >= 28 checked', ids.length >= 28, ids.length);
console.log('  info: ' + ids.length + ' assessments ran, ' + r.notes.length + ' registration notes');

console.log('\n[2] rating table (exact copy of Yoast)');
eq('rate(-1)', engine.rate(-1), 'error');
eq('rate(0)', engine.rate(0), 'feedback');
eq('rate(1)', engine.rate(1), 'bad');
eq('rate(4)', engine.rate(4), 'bad');
eq('rate(5)', engine.rate(5), 'ok');
eq('rate(7)', engine.rate(7), 'ok');
eq('rate(8)', engine.rate(8), 'good');
eq('rate(-10000)', engine.rate(-10000), 'bad');
eq('rate(-50)', engine.rate(-50), 'bad');
eq('rate(9,false)', engine.rate(9, false), 'feedback');

console.log('\n[3] overall score stays sane');
ok('seo score is 0..100', r.scores.seo >= 0 && r.scores.seo <= 100, r.scores.seo);
ok('readability score is 0..100', r.scores.readability >= 0 && r.scores.readability <= 100, r.scores.readability);
ok('raw engine score may be negative (documented deviation)', typeof r.scores.seoEngine === 'number', r.scores.seoEngine);

console.log('\n[4] textTitle wired from the H1');
const titleCheck = r.seo.find((x) => x.id === 'textTitleAssessment');
ok('textTitle present with premium', !!titleCheck);
ok('title check is good when an H1 exists', titleCheck && titleCheck.rating === 'good', titleCheck && titleCheck.text);

console.log('\n[5] browser-only inputs are declared, not invented');
eq('titleWidth is null outside a browser', r.titleWidth, null);
const widthCheck = r.seo.find((x) => x.id === 'titleWidth');
ok('width check is dropped, not faked, in a terminal', widthCheck === undefined, widthCheck && widthCheck.text);
ok('the drop is reported as a note', r.notes.some((n) => n.startsWith('titleWidth')), r.notes.join(' | '));

console.log('\n[6] meta extraction');
const page = '<!doctype html><html><head><title>عنوان الصفحة</title>' +
  '<meta name="description" content="وصف تجريبي للصفحة"><meta name="robots" content="noindex">' +
  '<link rel="canonical" href="https://x.test/a"></head><body><main><h1>عنوان</h1><p>نص</p></main></body></html>';
const meta = engine.pickMeta(page);
eq('title', meta.title, 'عنوان الصفحة');
eq('description', meta.description, 'وصف تجريبي للصفحة');
eq('canonical', meta.canonical, 'https://x.test/a');
eq('robots', meta.robots, 'noindex');
eq('main root extracted', engine.contentRoot(page).includes('<h1>'), true);
eq('script removed', engine.contentRoot('<body><script>x()</script><p>نص</p></body>').includes('<script'), false);

console.log('\n[7] word count is real');
ok('words > 30', r.content.words > 30, r.content.words);

console.log('\n' + (fails.length ? 'FAILED ' + fails.length + ' / ' + (pass + fails.length) : 'ALL ' + pass + ' CHECKS PASSED'));
if (fails.length) { for (const f of fails) console.log(' - ' + f); process.exit(1); }
