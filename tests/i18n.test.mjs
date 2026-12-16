/**
 * Localisation coverage — run with: npm run test:i18n
 *
 * The old version of this test harvested the vendor engine's English messages and checked that the
 * Arabic glossary translated every one of them. That engine is gone: the analyser now answers in the
 * requested language itself, so the coverage question changed from "was every vendor string
 * translated" to "is every string the user sees in their language". The corpus is generated here, so
 * the test needs no built site and no harvested artifact.
 *
 * The glossary is still exercised: `translateText` and `hintFor` remain part of the public API (the
 * admin UI labels and the editor hints go through them), so their guarantees — links and numbers
 * survive, unknown text is kept verbatim, English mode is untouched — are still pinned.
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { translateText, hintFor } = require('../engine/i18n.js');
import { analyzeIndependent } from '@rankmadar/core';

let pass = 0;
const fails = [];
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fails.push(name + (extra ? ' → ' + extra : '')); console.log('  FAIL ' + name + (extra ? ' → ' + extra : '')); }
};

/* ---------------------------------------------------------------- corpus */
const AR = 'المصنع يورّد عبوات معتمدة إلى أوروبا، وكل دفعة تُراجَع قبل الشحن من الإسكندرية، ويُحفظ سجل المراجعة مع البضاعة حتى يمكن تتبع كل شحنة.';
const EN = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the record travelling with the goods.';

/** Deterministic pages of deliberately varied shape, so every finding is exercised at least once. */
function fixtures(lang) {
  const out = [];
  for (let i = 1; i <= 10; i++) {
    const ar = lang === 'ar';
    const kp = ar ? 'عبوات بلاستيكية' : 'PET bottles';
    const line = ar ? AR : EN;
    const hits = i % 4;                 // 0..3 paragraphs carry the keyphrase
    const size = 2 + (i % 7);           // 2..8 paragraphs, so short pages appear too
    const content = Array.from({ length: size }, (_, k) => `${k < hits ? kp + ' ' : ''}${ar ? 'سطر' : 'Line'} ${k} — ${line}`).join('\n\n');
    out.push({
      lang,
      options: {
        content, keyphrase: kp,
        title: ar ? (i % 3 ? 'عبوات بلاستيكية للتصدير' : '') : (i % 3 ? 'PET bottles for export' : ''),
        description: i % 5 ? (ar ? 'عبوات معتمدة بجودة غذائية للتصدير إلى أوروبا.' : 'Certified food-grade containers for export to Europe.') : '',
        lang,
      },
    });
  }
  return out;
}

const AR_FIXTURES = fixtures('ar');
const EN_FIXTURES = fixtures('en');
const arResults = [];
for (const f of AR_FIXTURES) arResults.push(await analyzeIndependent(f.options));
const enResults = [];
for (const f of EN_FIXTURES) enResults.push(await analyzeIndependent(f.options));

const arTexts = arResults.flatMap((r) => [
  ...r.checks.seo.map((c) => c.text), ...r.checks.readability.map((c) => c.text),
  ...r.recommendations.map((x) => x.text), r.distribution.recommendation,
]).filter(Boolean);
const enTexts = enResults.flatMap((r) => [
  ...r.checks.seo.map((c) => c.text), ...r.checks.readability.map((c) => c.text),
  ...r.recommendations.map((x) => x.text), r.distribution.recommendation,
]).filter(Boolean);

console.log('\n[1] an Arabic request produces Arabic copy');
ok('corpus is not trivial', arTexts.length > 100, arTexts.length + ' strings over ' + arResults.length + ' pages');
const notArabic = arTexts.filter((t) => !/[\u0600-\u06FF]/.test(t));
ok('every string carries Arabic', notArabic.length === 0, notArabic.slice(0, 3).join(' || '));
const latinSentences = arTexts.filter((t) => {
  const w = (t.match(/[A-Za-z]{4,}/g) || []).filter((x) => !/^(PET|HDPE|SEO|HTML|URL|FAQ|OG)$/.test(x));
  return w.length > 2;                 // a product name is fine, a sentence is not
});
ok('no English sentence leaks into Arabic copy', latinSentences.length === 0, latinSentences.slice(0, 2).join(' || '));

console.log('\n[2] an English request produces English copy');
ok('corpus is not trivial', enTexts.length > 100, enTexts.length + ' strings');
ok('no Arabic leaks into English copy', !enTexts.some((t) => /[\u0600-\u06FF]/.test(t)));
ok('the same finding is worded per request', arResults[3].distribution.recommendation !== enResults[3].distribution.recommendation);

console.log('\n[3] the glossary still protects links and numbers where it is used');
const t1 = translateText("<a href='https://example.org/guide' target='_blank'>Keyphrase density</a>: The keyphrase was found 4 times. This is great!", 'ar');
ok('href kept', t1.includes("href='https://example.org/guide'"), t1);
ok('number kept', t1.includes('4'), t1);
ok('label translated', t1.includes('كثافة العبارة'), t1);
ok('message translated', t1.includes('وُجدت العبارة'), t1);

const t2 = translateText("<a href='https://example.org/length' target='_blank'>Meta description length</a>: The meta description is too short (under 120 characters). Up to 156 characters are available.", 'ar');
ok('two numbers kept', t2.includes('120') && t2.includes('156'), t2);
ok('the second link kept', t2.includes("href='https://example.org/length'"), t2);

console.log('\n[4] unknown text falls back to the source text, not to nothing');
const unknown = "<a href='https://example.org/x'>Keyphrase density</a>: A message nobody has seen before.";
const t3 = translateText(unknown, 'ar');
ok('label still translated', t3.includes('كثافة العبارة'), t3);
ok('unknown message kept verbatim', t3.includes('A message nobody has seen before.'), t3);
ok('english mode is untouched', translateText(unknown, 'en') === unknown);

console.log('\n[5] editor hints answer, and stay silent for ids they do not know');
// The glossary is keyed by the historical check ids (it is a label map, not an analyser). The API
// asks for a hint and falls back to the finding's own text when it gets nothing, so "empty" is a
// valid answer — inventing a hint for an unknown id would be the bug.
for (const id of ['keyphraseLength', 'introductionKeyword', 'keyphraseDistribution', 'singleH1']) {
  const hint = hintFor(id, 'ar');
  ok('hint for ' + id + ' is a string', typeof hint === 'string' && hint.length > 0, hint);
}
ok('an Arabic hint is Arabic', /[\u0600-\u06FF]/.test(hintFor('keyphraseLength', 'ar')), hintFor('keyphraseLength', 'ar'));
ok('an English hint is not Arabic', !/[\u0600-\u06FF]/.test(hintFor('keyphraseLength', 'en')), hintFor('keyphraseLength', 'en'));
ok('an unknown id answers with an empty string instead of throwing', hintFor('no-such-check', 'ar') === '', JSON.stringify(hintFor('no-such-check', 'ar')));

console.log('\n' + (fails.length ? 'FAILED ' + fails.length + ' / ' + (pass + fails.length) : 'ALL ' + pass + ' CHECKS PASSED'));
if (fails.length) process.exit(1);
