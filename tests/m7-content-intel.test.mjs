#!/usr/bin/env node
/**
 * Deterministic Arabic + English content intelligence — real fixtures, real numbers.
 *
 * What this suite pins down:
 *   - sentence/paragraph segmentation on Arabic punctuation (، ؛ ؟ ۔) and on Latin . ! ?
 *     without breaking "e.g." or "3.5"
 *   - terms/phrases/topics with AR + EN stop words and light Arabic stemming
 *   - coverage per paragraph and per section
 *   - repeated paragraphs inside one document
 *   - the site-wide functions over an array of already-fetched pages
 *   - and, most importantly, the STATE of every finding: a fact about the supplied data is
 *     'confirmed', an inference is 'heuristic', a check that had no inventory is 'needs_site',
 *     a check that cannot apply is 'not_applicable', and an unimplemented one is 'unsupported'.
 *
 * No network, no clock, no randomness: the module under test uses none of them either.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const MOD = pathToFileURL(path.join(here, '..', 'packages/rankmadar-core/src/lib/content-intel.mjs')).href;
const ci = await import(MOD);

let n = 0;
const ok = (name, fn) => {
  fn();
  n++;
  console.log('\u2713', name);
};

const byId = (findings, id) => {
  const f = findings.find((x) => x.id === id);
  assert.ok(f, 'missing finding ' + id + ' in ' + findings.map((x) => x.id).join(','));
  return f;
};

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

const EN_ABBREV = 'The line runs at 3.5 metres per second, and the crew checks every bottle, e.g. the cap torque, before boxing. '
  + 'Output reached 12.75 million units last quarter. Did the audit pass? Yes, the audit passed without findings!';

const AR_PARAGRAPHS = [
  'تُشحن العبوات المعتمدة إلى أوروبا كل أسبوع، وكل دفعة تُراجَع قبل الشحن من الإسكندرية.',
  'وتُحفظ سجلات المراجعة مع البضاعة حتى يمكن تتبع كل شحنة بدقة۔ هل تغطي العبوات جميع الأسواق؟ نعم، تغطي العبوات أسواق أوروبا والخليج.',
  'تُصنع العبوات من بلاستيك معاد تدويره، وكل العبوات تحمل رمز إعادة التدوير. كما تخضع العبوات لاختبار الضغط قبل الشحن.',
].join('\n\n');

const MIXED = 'تُشحن العبوات إلى الميناء كل يوم. This English paragraph explains the export process in detail with several words.';

const PET_A = 'PET bottle export drives the Alexandria plant forward. PET bottle export grew again this year for us. '
  + 'Our PET bottle export line runs daily without stops. The team audits every PET bottle export batch before shipping.';
const PET_B = 'PET bottle export is the core of our production work. We measure PET bottle export quality weekly in the lab. '
  + 'PET bottle export pricing changed in March this year. Every PET bottle export order is documented twice.';

const NEAR_A = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited by the quality team before it leaves the warehouse in Alexandria with a printed record.';
const NEAR_B = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited by the quality team before it leaves the warehouse in Cairo with a printed record.';

const FAR = 'The catalogue lists spare parts for the filling line, including nozzles, seals and pressure gauges, with prices in Egyptian pounds.';

const PARA_ONE = 'The warehouse team audits every batch of certified containers before it leaves the site in Alexandria.';
const PARA_NEAR = 'The warehouse team audits every batch of certified containers before it leaves the site in Cairo.';

const ALLOWED_STATES = new Set(['confirmed', 'heuristic', 'needs_site', 'not_applicable', 'unsupported']);

const assertStates = (findings) => {
  for (const f of findings) {
    assert.ok(ALLOWED_STATES.has(f.state), 'finding ' + f.id + ' has an unknown state: ' + f.state);
    assert.equal(typeof f.detail, 'string');
    assert.ok(f.detail.length > 0, 'finding ' + f.id + ' has no detail');
  }
};

// ---------------------------------------------------------------------------
// segmentation
// ---------------------------------------------------------------------------

ok('English: "e.g." and decimals do not split a sentence', () => {
  const s = ci.segmentSentences(EN_ABBREV);
  assert.equal(s.length, 4, JSON.stringify(s, null, 1));
  assert.match(s[0], /e\.g\. the cap torque/, 'the abbreviation must stay inside the sentence');
  assert.match(s[1], /12\.75 million units/, 'the decimal must not be split');
  assert.ok(s[2].endsWith('?'));
  assert.ok(s[3].endsWith('!'));
});

ok('English: initials and titles do not split, a real full stop does', () => {
  assert.deepEqual(ci.segmentSentences('J. Smith wrote the report. It was short.').length, 2);
  assert.equal(ci.segmentSentences('Dr. Smith arrived and left with the team.').length, 1);
  // document the known limit instead of hiding it: "5 p.m." never ends a sentence here
  assert.equal(ci.segmentSentences('The shift ended at 5 p.m. and the gate closed.').length, 1);
});

ok('Arabic: 3 paragraphs and 6 sentences, with ، and ؛ never splitting', () => {
  const r = ci.analyzeContent(AR_PARAGRAPHS, { keyphrase: 'العبوات' });
  assert.equal(r.lang, 'ar');
  assert.equal(r.inventory.paragraphs, 3);
  assert.equal(r.inventory.sentences, 6, JSON.stringify(ci.segmentSentences(AR_PARAGRAPHS), null, 1));
  const s = ci.segmentSentences(AR_PARAGRAPHS);
  for (const sent of s) {
    assert.doesNotMatch(sent, /[،؛]$/, 'an Arabic comma or semicolon must never end a sentence: ' + sent);
  }
  assert.ok(s.some((x) => /نعم/.test(x) && /الخليج/.test(x)), 'the comma after نعم must not split the clause');
  assert.ok(s.some((x) => x.endsWith('؟')), 'the Arabic question mark must end a sentence');
});

ok('Arabic: the full stop ۔ and the question mark ؟ both terminate', () => {
  const s = ci.segmentSentences('وتُحفظ سجلات المراجعة بدقة۔ هل تغطي العبوات جميع الأسواق؟');
  assert.equal(s.length, 2, JSON.stringify(s));
  assert.match(s[0], /بدقة/);
  assert.doesNotMatch(s[0], /هل/);
  assert.match(s[1], /الأسواق/);
});

ok('language detection: Arabic, English, mixed and no-letters', () => {
  const ar = ci.detectLanguage(AR_PARAGRAPHS);
  assert.equal(ar.lang, 'ar');
  assert.equal(ar.script.latin, 0);
  assert.equal(ar.confidence, 1);
  assert.equal(ci.detectLanguage(EN_ABBREV).lang, 'en');
  const mixed = ci.detectLanguage(MIXED);
  assert.equal(mixed.lang, 'mixed');
  assert.ok(mixed.script.arabic > 0 && mixed.script.latin > 0);
  assert.deepEqual(ci.detectLanguage('123 ... 456').lang, 'unknown');
  assert.equal(ci.detectLanguage('').lang, 'unknown');
});

ok('mixed content is analysed, not rejected', () => {
  const r = ci.analyzeContent(MIXED);
  assert.equal(r.lang, 'mixed');
  assert.ok(r.terms.some((t) => /^[\u0600-\u06FF]/.test(t.term)), 'an Arabic term survives');
  assert.ok(r.terms.some((t) => /^[A-Za-z]/.test(t.term)), 'an English term survives');
  assertStates(r.findings);
});

ok('empty content yields no claims', () => {
  assert.deepEqual(ci.segmentParagraphs(''), []);
  assert.deepEqual(ci.segmentSentences('   \n\n '), []);
  const r = ci.analyzeContent('');
  assert.equal(r.state, 'not_applicable');
  for (const f of r.findings) {
    assert.ok(['not_applicable', 'unsupported'].includes(f.state), f.id + ' -> ' + f.state);
  }
  assert.match(byId(r.findings, 'content/segmentation').detail, /empty/i);
  assert.deepEqual(r.terms, []);
  assert.deepEqual(r.repeats, []);
  const digitsOnly = ci.analyzeContent('123 456 789 … !!!');
  assert.equal(digitsOnly.state, 'not_applicable', 'numbers and punctuation are not analysable content');
  assert.match(byId(digitsOnly.findings, 'content/segmentation').detail, /no words/);
  assert.equal(ci.similarity('', ''), 0);
  assert.equal(ci.similarity(null, undefined), 0);
  assert.equal(ci.similarity(PARA_ONE, PARA_ONE), 1);
});

// ---------------------------------------------------------------------------
// terms, phrases, topics
// ---------------------------------------------------------------------------

ok('Arabic terms: light prefix stemming unifies العبوات and وكل is a stop word', () => {
  const r = ci.analyzeContent(AR_PARAGRAPHS, { keyphrase: 'العبوات' });
  const top = r.terms[0];
  assert.equal(top.term, 'العبوات');
  assert.equal(top.stem, 'عبوات');
  assert.equal(top.count, 6, JSON.stringify(r.terms.slice(0, 3)));
  assert.equal(top.tfPct, 10);
  const stems = new Set(r.terms.map((t) => t.stem));
  for (const stop of ['من', 'الى', 'كل', 'هذا', 'وكل', 'ي']) {
    assert.ok(!stems.has(stop), 'stop word survived as a term: ' + stop);
  }
  assert.ok(!r.terms.some((t) => t.term === 'وكل'), 'a prefixed conjunction must not become a term');
});

ok('English terms drop stop words and keep one stem per word family', () => {
  const r = ci.analyzeContent(EN_ABBREV);
  const stems = new Set(r.terms.map((t) => t.stem));
  for (const stop of ['the', 'and', 'is', 'to', 'with', 'before', 'every']) {
    assert.ok(!stems.has(stop), 'stop word survived: ' + stop);
  }
  const audit = r.terms.find((t) => t.stem === 'audit');
  assert.ok(audit, 'audit must be a term: ' + JSON.stringify(r.terms));
  assert.equal(audit.count, 2);
  assert.equal(r.terms.find((t) => t.stem === 'pass').count, 2, 'passed/pass share a stem');
});

ok('phrases are repeating 2- and 3-term n-grams', () => {
  const ar = ci.extractPhrases(AR_PARAGRAPHS);
  const before = ar.phrases.find((p) => p.phrase === 'قبل الشحن');
  assert.ok(before, JSON.stringify(ar.phrases));
  assert.equal(before.count, 2);
  for (const p of ar.phrases) {
    assert.ok(p.words >= 2 && p.words <= 3);
    assert.ok(p.count >= 2, 'a phrase must repeat to be reported');
  }
});

ok('a repeating 3-term phrase hides its contained 2-term phrase', () => {
  const r = ci.analyzeContent([PET_A, PET_B].join('\n\n'));
  const phrases = r.phrases.map((p) => p.phrase.toLowerCase());
  assert.ok(phrases.includes('pet bottle export'), JSON.stringify(phrases));
  assert.ok(!phrases.includes('pet bottle'), 'the contained 2-gram repeats exactly as often, so it is noise');
  assert.equal(r.phrases[0].words, 3);
  assert.equal(r.phrases[0].count, 8);
});

ok('topics are ranked by repeat weight and declared heuristic', () => {
  const r = ci.analyzeContent([PET_A, PET_B].join('\n\n'));
  assert.ok(r.topics.length > 0);
  assert.equal(r.topics[0].kind, 'phrase');
  assert.match(r.topics[0].topic.toLowerCase(), /pet bottle export/);
  const f = byId(r.findings, 'content/topics');
  assert.equal(f.state, 'heuristic');
  assert.match(f.detail, /ranked by repeat weight, not by meaning/);
});

// ---------------------------------------------------------------------------
// coverage
// ---------------------------------------------------------------------------

ok('coverage: a supplied keyphrase covers every paragraph (100%)', () => {
  const r = ci.analyzeContent(AR_PARAGRAPHS, { keyphrase: 'العبوات' });
  assert.equal(r.coverage.primaryPhrase, 'العبوات');
  assert.equal(r.coverage.covered, 3);
  assert.equal(r.coverage.pct, 100);
  assert.equal(byId(r.findings, 'content/coverage').state, 'confirmed');
  assert.equal(r.coverage.byTerm[0].term, 'العبوات');
  assert.deepEqual(r.coverage.byTerm[0].paragraphs, [0, 1, 2]);
});

ok('coverage: 2 of 3 paragraphs is reported as 66.7%, not rounded to a pass', () => {
  const doc = [
    'PET bottle export drives the plant. The team audits every PET bottle order.',
    'Quality control inspects the seals and the caps on the filling line every morning.',
    'PET bottle export paperwork is filed by the logistics desk each evening.',
  ].join('\n\n');
  const r = ci.analyzeContent(doc, { keyphrase: 'PET bottle' });
  assert.equal(r.coverage.paragraphs, 3);
  assert.equal(r.coverage.covered, 2);
  assert.equal(r.coverage.pct, 66.7);
  assert.match(byId(r.findings, 'content/coverage').detail, /2 of 3 paragraphs \(66\.7%\)/);
});

ok('coverage: markdown headings become sections and terms are mapped to them', () => {
  const doc = '# Export\n\nPET bottle export drives the plant. Every PET bottle export order is documented.\n\n'
    + '## Quality\n\nThe quality team audits each PET bottle export batch. Audits happen weekly.';
  const r = ci.analyzeContent(doc, { keyphrase: 'PET bottle export' });
  assert.deepEqual(r.sections.map((s) => s.name), ['Export', 'Quality']);
  assert.equal(r.coverage.sections.length, 2);
  assert.equal(r.coverage.sections[0].pct, 100);
  const row = r.coverage.byTerm.find((t) => t.term.toLowerCase() === 'export');
  assert.ok(row, JSON.stringify(r.coverage.byTerm));
  assert.deepEqual(row.sections, ['Export', 'Quality']);
});

ok('coverage without a keyphrase says the phrase was derived, not supplied', () => {
  const r = ci.analyzeContent(EN_ABBREV);
  const f = byId(r.findings, 'content/coverage');
  assert.equal(f.state, 'confirmed');
  assert.match(f.detail, /derived from the content, not supplied by the caller/);
  assert.ok(r.coverage.pct > 0);
});

ok('an explicit sections[] input is honoured', () => {
  const r = ci.analyzeContent({
    content: 'ignored when sections are supplied',
    sections: [
      { name: 'Intro', text: 'PET bottle export planning happens in January every year.' },
      { id: 'body', text: 'The quality team audits each PET bottle export batch.' },
    ],
  });
  assert.deepEqual(r.sections.map((s) => s.name), ['Intro', 'body']);
  assert.equal(r.coverage.primaryPhrase, 'PET bottle export');
  assert.equal(r.coverage.pct, 100);
  assert.deepEqual(r.coverage.sections.map((s) => s.name), ['Intro', 'body']);
});

ok('stop words are script-appropriate and the Arabic semicolon never splits', () => {
  const ar = ci.stopWords('ar');
  const en = ci.stopWords('en');
  assert.ok(ar.includes('من'), 'Arabic list has من');
  assert.ok(!ar.includes('the'), 'the Arabic list must not carry English stop words');
  assert.ok(en.includes('the') && !en.includes('من'), 'and the other way round');
  assert.ok(en.includes('every'), 'a function word that used to slip through as a term');
  const s = ci.segmentSentences('شُحنت العبوات؛ ثم غادرت الحاوية الميناء. وصلت إلى أوروبا.');
  assert.equal(s.length, 2, JSON.stringify(s));
  assert.match(s[0], /؛/);
});

// ---------------------------------------------------------------------------
// repeated paragraphs inside one document
// ---------------------------------------------------------------------------

ok('an identical paragraph inside one document is confirmed', () => {
  const r = ci.analyzeContent([PARA_ONE, PARA_ONE].join('\n\n'));
  assert.equal(r.repeats.length, 1);
  assert.equal(r.repeats[0].state, 'confirmed');
  assert.equal(r.repeats[0].similarity, 1);
  const f = byId(r.findings, 'content/repeated-paragraphs');
  assert.equal(f.state, 'confirmed');
  assert.equal(f.count, 1);
});

ok('a near-duplicate paragraph inside one document is heuristic', () => {
  const r = ci.analyzeContent([PARA_ONE, PARA_NEAR].join('\n\n'));
  const pair = r.repeats.find((x) => x.a === 0 && x.b === 1);
  assert.ok(pair, JSON.stringify(r.repeats));
  assert.equal(pair.state, 'heuristic');
  assert.ok(pair.similarity >= 0.6, 'similarity ' + pair.similarity);
  const f = byId(r.findings, 'content/repeated-paragraphs');
  assert.equal(f.state, 'heuristic', 'a lexical near-duplicate is an inference, never a fact');
  assert.match(f.detail, /lexical near-duplicate/);
});

ok('one paragraph cannot contain a repeated paragraph', () => {
  const f = byId(ci.analyzeContent(PARA_ONE).findings, 'content/repeated-paragraphs');
  assert.equal(f.state, 'not_applicable');
  assert.match(f.detail, /at least 2 paragraphs/);
});

// ---------------------------------------------------------------------------
// malformed input
// ---------------------------------------------------------------------------

ok('null / undefined / wrong type / empty object are refused, never thrown', () => {
  for (const bad of [null, undefined, 123, {}, [], ['a'], true, () => {}]) {
    const r = ci.analyzeContent(bad);
    assert.equal(r.state, 'not_applicable', 'input ' + String(bad));
    assert.equal(byId(r.findings, 'content/terms').state, 'not_applicable');
    assert.match(byId(r.findings, 'content/terms').detail, /content/);
  }
  assert.match(ci.analyzeContent(null).findings[0].detail, /null/);
  assert.match(ci.analyzeContent(123).findings[0].detail, /number/);
  assert.deepEqual(ci.extractTerms(null).terms, []);
  assert.deepEqual(ci.extractPhrases(undefined).phrases, []);
  assert.deepEqual(ci.segmentSentences(null), []);
});

ok('HTML content is stripped and block boundaries are kept', () => {
  const r = ci.analyzeContent({ html: '<h2>Export</h2><p>PET bottle export drives the plant every week.</p><p>The quality team audits the seals.</p>' });
  assert.ok(r.inventory.paragraphs >= 2, JSON.stringify(r.inventory));
  assert.doesNotMatch(r.terms.map((t) => t.term).join(' '), /<|>|&nbsp;/);
  assert.equal(r.lang, 'en');
});

// ---------------------------------------------------------------------------
// honesty surface
// ---------------------------------------------------------------------------

ok('every state is one of the five, with a detail, in both reports', () => {
  const single = ci.analyzeContent(AR_PARAGRAPHS, { keyphrase: 'العبوات' });
  assertStates(single.findings);
  const site = ci.analyzeSite([
    { url: '/pet/', title: 'PET bottle export', description: 'A', content: PET_A, links: ['/pet-export/'] },
    { url: '/pet-export/', title: 'PET bottle export', description: 'A', content: PET_B, links: ['/pet/'] },
  ]);
  assertStates(site.findings);
  assert.deepEqual(ci.STATES, ['confirmed', 'heuristic', 'needs_site', 'not_applicable', 'unsupported']);
});

ok('semantic similarity is declared unsupported instead of faked', () => {
  const single = byId(ci.analyzeContent(EN_ABBREV).findings, 'content/semantic-similarity');
  assert.equal(single.state, 'unsupported');
  assert.match(single.detail, /not implemented/);
  const site = byId(ci.analyzeSite([{ url: '/a/', content: PET_A }, { url: '/b/', content: PET_B }]).findings, 'site/semantic-similarity');
  assert.equal(site.state, 'unsupported');
});

ok('the limits are exported so nobody has to guess them', () => {
  assert.ok(Array.isArray(ci.LIMITS) && ci.LIMITS.length >= 8);
  const all = ci.LIMITS.join(' ');
  assert.match(all, /lexical/);
  assert.match(all, /prefix-only/);
  assert.match(all, /not semantic/);
});

// ---------------------------------------------------------------------------
// site-wide: missing inventory
// ---------------------------------------------------------------------------

ok('an empty or missing inventory never produces a site claim', () => {
  for (const bad of [[], null, undefined, 'x', 42, {}]) {
    const r = ci.analyzeSite(bad);
    assert.equal(r.state, 'needs_site', 'input ' + String(bad));
    for (const f of r.findings) {
      if (f.id === 'site/semantic-similarity') { assert.equal(f.state, 'unsupported'); continue; }
      assert.equal(f.state, 'needs_site', f.id);
      assert.equal(f.count, 0);
    }
    assert.match(byId(r.findings, 'site/duplicate-titles').detail, /at least 2 pages/);
  }
  assert.match(byId(ci.analyzeSite([]).findings, 'site/inventory').detail, /inventory is empty/);
});

ok('a single page cannot answer a site-wide question', () => {
  const r = ci.analyzeSite([{ url: '/a/', title: 'Only page', description: 'd', content: PET_A, links: ['/a/'] }]);
  assert.equal(r.state, 'needs_site');
  for (const id of ['site/duplicate-titles', 'site/duplicate-descriptions', 'site/duplicate-content', 'site/near-duplicate-content', 'site/similar-content', 'site/keyword-cannibalization', 'site/orphan-pages', 'site/cornerstone-hints']) {
    const f = byId(r.findings, id);
    assert.equal(f.state, 'needs_site', id);
    assert.match(f.detail, /needs at least 2 pages/);
  }
  assert.deepEqual(r.duplicateTitles, []);
  assert.deepEqual(r.orphans, []);
});

ok('non-object entries are counted, never trusted', () => {
  const r = ci.analyzeSite([null, undefined, 5, 'x', { url: '/a/' }]);
  assert.equal(r.state, 'needs_site');
  assert.equal(r.pages, 5);
  assert.equal(r.usablePages, 1);
  assert.equal(r.ignoredEntries, 4);
  assert.match(byId(r.findings, 'site/inventory').detail, /ignored/);
});

// ---------------------------------------------------------------------------
// site-wide: real findings
// ---------------------------------------------------------------------------

const SITE = [
  { url: '/', title: 'Home', description: 'Home page of the plant', content: PET_A, links: ['/a/', '/b/'] },
  { url: '/a/', title: 'Same title', description: 'Same description', content: PET_A + ' One extra line about pallets.', links: ['/b/'] },
  { url: '/b/', title: 'Same title', description: 'Same description', content: PET_B, links: ['/'] },
  { url: '/c/', title: 'Orphan page', description: 'Nobody links here', content: FAR, links: [] },
];

ok('two pages with the same title and description are confirmed duplicates', () => {
  const r = ci.analyzeSite(SITE);
  const t = byId(r.findings, 'site/duplicate-titles');
  assert.equal(t.state, 'confirmed');
  assert.equal(t.count, 1);
  assert.equal(t.items[0].key, 'same title');
  assert.equal(t.items[0].count, 2);
  assert.deepEqual(t.items[0].urls, ['/a/', '/b/']);

  const d = byId(r.findings, 'site/duplicate-descriptions');
  assert.equal(d.state, 'confirmed');
  assert.equal(d.count, 1);
  assert.deepEqual(d.items[0].urls, ['/a/', '/b/']);
  assert.equal(r.state, 'confirmed');
});

ok('unique titles are reported as a confirmed zero, not as a guess', () => {
  const r = ci.analyzeSite([
    { url: '/a/', title: 'Alpha', content: PET_A },
    { url: '/b/', title: 'Beta', content: PET_B },
  ]);
  const t = byId(r.findings, 'site/duplicate-titles');
  assert.equal(t.state, 'confirmed');
  assert.equal(t.count, 0);
  assert.match(t.detail, /no two pages share a title/);
});

ok('missing titles are not_applicable, not "no duplicates found"', () => {
  const r = ci.analyzeSite([{ url: '/a/', content: PET_A }, { url: '/b/', content: PET_B }]);
  const t = byId(r.findings, 'site/duplicate-titles');
  assert.equal(t.state, 'not_applicable');
  assert.match(t.detail, /no page supplied a title/);
  assert.equal(byId(r.findings, 'site/duplicate-descriptions').state, 'not_applicable');
});

ok('identical content is a confirmed duplicate pair', () => {
  const r = ci.analyzeSite([
    { url: '/x/', title: 'X', content: PET_A },
    { url: '/y/', title: 'Y', content: PET_A },
    { url: '/z/', title: 'Z', content: FAR },
  ]);
  const f = byId(r.findings, 'site/duplicate-content');
  assert.equal(f.state, 'confirmed');
  assert.equal(f.count, 1);
  assert.deepEqual(r.duplicateContent[0].urls, ['/x/', '/y/']);
  assert.equal(r.duplicateContent[0].state, 'confirmed');
});

ok('near-duplicate content is heuristic, with the measured similarity', () => {
  const r = ci.analyzeSite([
    { url: '/x/', title: 'X', description: 'a', content: NEAR_A },
    { url: '/y/', title: 'Y', description: 'b', content: NEAR_B },
  ]);
  const f = byId(r.findings, 'site/near-duplicate-content');
  assert.equal(f.state, 'heuristic', 'lexical overlap is an inference, not a fact');
  assert.equal(f.count, 1);
  assert.equal(r.nearDuplicateContent.length, 1);
  assert.deepEqual([r.nearDuplicateContent[0].a, r.nearDuplicateContent[0].b], ['/x/', '/y/']);
  assert.ok(r.nearDuplicateContent[0].similarity >= 0.75);
  assert.equal(r.nearDuplicateContent[0].state, 'heuristic');
  assert.deepEqual(r.duplicateContent, [], 'a one-word change is not an identical copy');
});

ok('the weaker similarity band is reported separately', () => {
  const a = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited by the quality team before it leaves the warehouse in Alexandria with a printed record.';
  const b = 'The plant ships certified containers to bottlers across Europe every month, and each batch is inspected by the quality team before it leaves the warehouse in Alexandria with a printed record.';
  const r = ci.analyzeSite([{ url: '/x/', title: 'X', content: a }, { url: '/y/', title: 'Y', content: b }]);
  const f = byId(r.findings, 'site/similar-content');
  assert.equal(f.state, 'heuristic');
  assert.equal(r.similarContent.length, 1);
  assert.ok(r.similarContent[0].similarity >= 0.45 && r.similarContent[0].similarity < 0.75, String(r.similarContent[0].similarity));
  assert.deepEqual(r.nearDuplicateContent, []);
});

ok('keyword cannibalization is a candidate, never a verdict', () => {
  const r = ci.analyzeSite([
    { url: '/pet/', title: 'PET bottle export', description: 'A', content: PET_A },
    { url: '/pet-export/', title: 'PET export guide', description: 'B', content: PET_B },
  ]);
  const f = byId(r.findings, 'site/keyword-cannibalization');
  assert.equal(f.state, 'heuristic');
  assert.equal(f.count, 1);
  assert.match(f.detail, /candidate/);
  const pair = r.cannibalization[0];
  assert.equal(pair.state, 'heuristic');
  assert.equal(pair.primary, 'pet bottle export');
  assert.deepEqual(pair.shared, ['PET bottle export']);
  assert.deepEqual([pair.a, pair.b], ['/pet-export/', '/pet/']);
});

ok('orphans come from a real link graph and are confirmed by it', () => {
  const r = ci.analyzeSite(SITE);
  const f = byId(r.findings, 'site/orphan-pages');
  assert.equal(f.state, 'confirmed');
  assert.equal(f.count, 1);
  assert.deepEqual(r.orphans, ['/c/']);
  assert.match(f.detail, /links coming from pages outside this inventory are not visible here/);
  assert.equal(r.linkEdges, 4, 'edges: / -> a,b ; a -> b ; b -> / ; c none');
  assert.equal(r.linkEdges, byId(r.findings, 'site/cornerstone-hints').edges, 'the finding and the summary must agree');
});

ok('cornerstone hints point at the most linked page', () => {
  const r = ci.analyzeSite(SITE);
  const f = byId(r.findings, 'site/cornerstone-hints');
  assert.equal(f.state, 'heuristic');
  assert.deepEqual(r.cornerstone[0], { url: '/b/', inbound: 2, state: 'heuristic' });
  assert.equal(r.cornerstone.every((c) => c.inbound > 0), true);
  assert.match(f.detail, /most internally linked/);
});

ok('without link data the link checks say they need the site, not that pages are orphans', () => {
  const r = ci.analyzeSite([{ url: '/a/', title: 'A', content: PET_A }, { url: '/b/', title: 'B', content: PET_B }]);
  for (const id of ['site/orphan-pages', 'site/cornerstone-hints']) {
    const f = byId(r.findings, id);
    assert.equal(f.state, 'needs_site', id);
    assert.match(f.detail, /internal links were supplied for 0/);
  }
  assert.deepEqual(r.orphans, []);
});

ok('relative and absolute internal links resolve to the same page', () => {
  const r = ci.analyzeSite([
    { url: '/a/', title: 'A', content: PET_A, internal: ['/b/'] },
    { url: '/b/', title: 'B', content: PET_B, internal: ['https://site.test/a/'] },
    { url: '/c/', title: 'C', content: FAR, internal: [] },
  ]);
  assert.deepEqual(r.orphans, ['/c/']);
  assert.equal(r.cornerstone.length, 2);
});

ok('document frequency is counted across the inventory', () => {
  const r = ci.analyzeSite(SITE);
  const bottle = r.termDocumentFrequency.find((t) => t.stem === 'bottle');
  assert.ok(bottle, JSON.stringify(r.termDocumentFrequency));
  assert.equal(bottle.df, 3, 'bottle appears on /, /a/ and /b/');
  for (const row of r.termDocumentFrequency) assert.ok(row.df > 1);
});

// ---------------------------------------------------------------------------
// determinism and scale
// ---------------------------------------------------------------------------

ok('same input -> byte-identical output (single page and site)', () => {
  const a1 = JSON.stringify(ci.analyzeContent(AR_PARAGRAPHS, { keyphrase: 'العبوات' }));
  const a2 = JSON.stringify(ci.analyzeContent(AR_PARAGRAPHS, { keyphrase: 'العبوات' }));
  assert.equal(a1, a2);
  const s1 = JSON.stringify(ci.analyzeSite(SITE));
  const s2 = JSON.stringify(ci.analyzeSite(SITE));
  assert.equal(s1, s2);
  assert.equal(JSON.stringify(ci.extractTerms(EN_ABBREV)), JSON.stringify(ci.extractTerms(EN_ABBREV)));
});

ok('500 pages are analysed well under a second', () => {
  const syl = ['ka', 'lo', 'mi', 'ra', 'su', 'te', 'vo', 'ni', 'pa', 'du', 'ge', 'ho', 'za', 'bi', 'fe', 'qu', 'xo', 'ya', 'je', 'wo'];
  const word = (i, k) => syl[(i * (k + 3) + k * 7) % syl.length] + syl[(i + k * 11) % syl.length] + syl[(i * 3 + k) % syl.length];
  const mk = (i) => 'Page ' + i + ' documents ' + word(i, 1) + ' ' + word(i, 2) + ' at unit ' + i + '. '
    + 'The ' + word(i, 3) + ' crew tracked ' + word(i, 4) + ' during shift ' + (i % 9) + '. '
    + word(i, 5) + ' ' + word(i, 6) + ' rose after ' + word(i, 7) + '. '
    + 'Local staff logged ' + word(i, 8) + ' ' + word(i, 9) + ' in week ' + (i % 17) + '.';
  const big = Array.from({ length: 500 }, (_, i) => ({
    url: '/p' + i + '/', title: 'Page ' + i, description: 'Description ' + i, content: mk(i), links: ['/p' + ((i + 1) % 500) + '/'],
  }));
  const t0 = performance.now();
  const r = ci.analyzeSite(big);
  const ms = performance.now() - t0;
  assert.equal(r.pages, 500);
  assert.equal(r.state, 'confirmed');
  assert.equal(r.orphans.length, 0, 'a ring of internal links leaves no orphan');
  assert.equal(r.duplicateTitles.length, 0);
  assert.ok(ms < 1000, '500 pages took ' + Math.round(ms) + 'ms, which is not well under a second');
  console.log('   500 pages in ' + Math.round(ms) + 'ms');
  const again = ci.analyzeSite(big);
  assert.equal(JSON.stringify(r), JSON.stringify(again), 'a large inventory must be deterministic too');
});

console.log('\nALL ' + n + ' CHECKS PASSED');
