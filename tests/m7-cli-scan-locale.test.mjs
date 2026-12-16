#!/usr/bin/env node
/**
 * Regression test for the two audit blockers (`.hermes/workflow/04_audit/audit.md`, D1 and D2).
 *
 * D1 — `cli/scan.mjs` flattened the page before analysis, so the keyphrase distribution verdict
 *      (weight 2.0) was always `not_applicable` and the score was inflated: a page that never
 *      mentions its keyphrase sorted *above* the page that does (77 vs 77 on the audit's fixture,
 *      where the analysis path says 43 vs 66).
 * D2 — the CLI analysed English pages with Arabic thresholds: `init --locale en` was accepted and
 *      discarded and the store default `locale: 'ar'` outranked `<html lang="en">`, so readability
 *      came out 70 with an Arabic recommendation instead of 40 with an English one.
 *
 * Every check below fails on the commit before the fix and passes after it. The numbers printed are
 * the real scores from the shipped commands, not expectations copied from a document.
 *
 *   node tests/m7-cli-scan-locale.test.mjs
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { format } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-scan-locale-'));
const SITE = path.join(W, 'out');

let pass = 0;
const fails = [];
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name + (extra ? ' — ' + extra : '')); }
  else { fails.push(name); console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

/* ---------------------------------------------------------------- fixtures */

// Six paragraphs, ~42 words each (252 words), so the distribution verdict applies: it needs both
// >= 150 words and >= 2 regions. Each paragraph carries the keyphrase exactly once, which is the
// textbook "even" distribution.
const WITH_KEY = [
  'Our plant ships PET bottles to bottlers across Europe every week of the year, and each container leaves the yard only after the quality team signs the release form for that shift.',
  'Every batch of PET bottles leaves the production line only after a certified independent lab completes the audit, and the signed report travels with the goods to the customer.',
  'Buyers of PET bottles receive a full traceability record together with the delivery paperwork, so a supermarket inspector can trace a single unit back to the mould that made it.',
  'The PET bottles are packed on pallets that are sealed, weighed and photographed before loading, and the photographs are archived for eighteen months in the shipping office.',
  'Warehouses store the PET bottles in dry bays kept between fifteen and twenty five degrees, because a warm bay softens the neck finish and the filling line then rejects the unit.',
  'Each order of PET bottles reaches the port of Alexandria within four working days, where a broker clears the customs file before the vessel sails for Marseille on Friday evening.',
];
// Same structure and length, the keyphrase never appears: the score must be *lower* than above.
const NO_KEY = WITH_KEY.map((p) => p.split('PET bottles').join('sealed containers'));

const AR = [
  'يشحن مصنعنا العبوات البلاستيكية إلى مصانع التعبئة في أوروبا كل أسبوع، ولا تخرج أي شحنة من الساحة إلا بعد أن يوقّع فريق الجودة على نموذج الإفراج الخاص بالوردية.',
  'كل دفعة من العبوات البلاستيكية تخرج من خط الإنتاج بعد أن يكمل معمل مستقل معتمد المراجعة، ويسافر التقرير الموقّع مع البضاعة إلى العميل في نفس الشحنة.',
  'يتلقى المشترون سجل تتبع كامل مع أوراق التسليم لكل شحنة، فيستطيع مفتش السوبر ماركت تتبع عبوة واحدة حتى القالب الذي صنعها في المصنع.',
  'تُعبأ العبوات البلاستيكية على منصات خشبية تُختم وتُوزن وتُصوّر قبل التحميل، وتُحفظ الصور لمدة ثمانية عشر شهراً في مكتب الشحن بالمصنع.',
  'تُحفظ العبوات البلاستيكية في مخازن جافة بدرجة حرارة معتدلة طوال العام، لأن الحرارة العالية تُليّن فتحة العبوة فترفض خط التعبئة الوحدة بالكامل.',
  'تصل كل شحنة من العبوات البلاستيكية إلى ميناء الإسكندرية خلال أربعة أيام عمل، حيث يخلّص الوسيط الملف الجمركي قبل أن تبحر السفينة إلى مرسيليا مساء الجمعة.',
];

const EN_DESC = 'Certified containers shipped from Alexandria with a full audit trail for every batch that leaves the yard.';
const AR_TITLE = 'عبوات معتمدة لمصانع التعبئة الأوروبية';
const AR_DESC = 'عبوات معتمدة تُشحن من الإسكندرية مع سجل مراجعة كامل لكل دفعة تخرج من المصنع.';

// Sentences of 21–24 words: long for English (> 20 words) and not long for Arabic (> 25). That
// page is what "readability reflects English thresholds" is measured on: 40 in English, 90 in
// Arabic, from the same text.
const OPENINGS = ['Bottlers', 'Audits', 'Traceability', 'Records', 'Buyers', 'Deliveries', 'Quality', 'Documentation', 'Inspectors', 'Pallets'];
const THRESHOLD_SENTENCES = OPENINGS.map((w, i) =>
  `${w} confirm the batch number and the seal number against the delivery note before the pallets leave the yard on evening shift ${i + 1}.`);

const page = ({ title, description, paras, lang = 'en' }) => `<!DOCTYPE html>
<html${lang ? ` lang="${lang}"` : ''}>
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="https://fixture.test/p/">
</head>
<body>
<h1>${title}</h1>
<main>
${paras.map((p) => `<p>${p}</p>`).join('\n')}
</main>
</body>
</html>`;

const FIXTURES = {
  // /with/ carries the keyphrase once per paragraph; /none/ never mentions it.
  with: { title: 'PET bottles for European bottlers', description: EN_DESC, paras: WITH_KEY },
  none: { title: 'Certified packaging for European bottlers', description: EN_DESC, paras: NO_KEY },
  // /ar/ declares its language; /arnolang/ declares nothing, so the recorded locale must decide.
  ar: { title: AR_TITLE, description: AR_DESC, paras: AR, lang: 'ar' },
  arnolang: { title: AR_TITLE, description: AR_DESC, paras: AR, lang: '' },
  // /thresholds/ is long-sentence-only in English and clean in Arabic: the per-language proof.
  thresholds: { title: 'Sentence length thresholds', description: EN_DESC, paras: [0, 2, 4, 6, 8].map((i) => [THRESHOLD_SENTENCES[i], THRESHOLD_SENTENCES[i + 1]].join(' ')) },
};
for (const [dir, spec] of Object.entries(FIXTURES)) {
  fs.mkdirSync(path.join(SITE, dir), { recursive: true });
  fs.writeFileSync(path.join(SITE, dir, 'index.html'), page(spec));
}

/* ---------------------------------------------------------------- helpers */

const KEYPHRASE = 'PET bottles';

/** Run the real batch scanner on a folder and return its rows keyed by file. */
function scanFolder(folder, args = ['--keyword', KEYPHRASE, '--locale', 'en']) {
  const out = path.join(W, 'scan-' + path.basename(folder) + '-' + Date.now());
  const r = spawnSync(process.execPath, [path.join(root, 'cli', 'scan.mjs'), folder, '--out', out, '--workers', '1', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('cli/scan.mjs exited ' + r.status + '\n' + r.stdout + '\n' + r.stderr);
  const file = fs.readdirSync(out).filter((f) => f.startsWith('scan-') && f.endsWith('.json'))[0];
  const report = JSON.parse(fs.readFileSync(path.join(out, file), 'utf8'));
  const rows = {};
  for (const row of report.rows) rows[row.file] = row;
  return { report, rows, stdout: r.stdout };
}

/** Run `rankmadar` in-process, capturing what it prints (the CLI output is part of the contract). */
async function rankmadar(cli, argv) {
  const lines = [];
  const realLog = console.log;
  const realError = console.error;
  console.log = (...a) => lines.push(format(...a));
  console.error = (...a) => lines.push(format(...a));
  try {
    const code = await cli.main(argv);
    return { code, out: lines.join('\n') };
  } finally {
    console.log = realLog;
    console.error = realError;
  }
}

const storeDump = (storePath) => JSON.parse(fs.readFileSync(path.join(storePath, 'rankmadar-seo.json'), 'utf8'));
const recordAt = (storePath, url) => Object.values(storeDump(storePath).pages).find((p) => p.url === url);

const cli = await import(pathToFileURL(path.join(root, 'packages/rankmadar-cli/src/index.mjs')).href);
const core = await import(pathToFileURL(path.join(root, 'packages/rankmadar-core/src/index.mjs')).href);

/* ---------------------------------------------------------------- [1] D1 */

console.log('\n[1] the page keeps its paragraphs, so the distribution verdict applies');
const withScan = scanFolder(path.join(SITE, 'with'));

const textOfPage = core.htmlToText(page(FIXTURES.with));
ok('the analysis text has one line per paragraph (6 paragraphs + title + h1)',
  (textOfPage.match(/\n/g) || []).length >= 6, JSON.stringify(textOfPage.slice(0, 40)) + '…');

const withRow = withScan.rows['index.html'];
ok('cli/scan.mjs reports the distribution verdict at all', withRow && 'distribution' in withRow,
  withRow ? JSON.stringify({ seoScore: withRow.seoScore, distribution: withRow.distribution, language: withRow.language }) : 'no row');
ok('distribution is `even`, not `not_applicable`', withRow && withRow.distribution === 'even',
  withRow && withRow.distribution);

// The extraction the scanner used to feed the engine: one line, one region, verdict dropped.
const flattened = core.stripToText(WITH_KEY.map((p) => `<p>${p}</p>`).join(''));
ok('paragraph structure survives stripToText too (block tags become newlines)',
  (flattened.match(/\n/g) || []).length >= 5, (flattened.match(/\n/g) || []).length + ' newlines');

/* ---------------------------------------------------------------- [2] D1 */

console.log('\n[2] scan and the analysis path agree about the same page');
const STORE_PARITY = path.join(W, 'store-parity');
const initParity = await rankmadar(cli, ['init', '--site', SITE, '--store', STORE_PARITY, '--base', 'https://cli.test', '--locale', 'en']);
ok('init succeeds', initParity.code === 0, 'exit ' + initParity.code);
// The analysis path takes the keyphrase from the record, so give it the same one the scan used.
for (const url of ['/with/', '/none/']) {
  await rankmadar(cli, ['set', '--site', SITE, '--store', STORE_PARITY, '--page', url, '--keyphrase', KEYPHRASE]);
}
const analyzed = await rankmadar(cli, ['analyze', '--site', SITE, '--store', STORE_PARITY]);
ok('analyze succeeds', analyzed.code === 0, 'exit ' + analyzed.code);

const TOLERANCE = 2; // points of seo score for the same page, same content, same keyphrase
for (const [url, dir] of [['/with/', 'with'], ['/none/', 'none']]) {
  const stored = recordAt(STORE_PARITY, url);
  const scanned = scanFolder(path.join(SITE, dir)).rows['index.html'];
  const delta = Math.abs(scanned.seoScore - stored.analysis.scores.seo);
  ok('scan and analyze agree on the seo score for ' + dir,
    delta <= TOLERANCE,
    'scan ' + scanned.seoScore + ' · analyze ' + stored.analysis.scores.seo + ' · Δ' + delta + ' (tolerance ±' + TOLERANCE + ')');
  ok('scan and analyze agree on the distribution state for ' + dir,
    scanned.distribution === stored.analysis.distribution.state,
    scanned.distribution + ' vs ' + stored.analysis.distribution.state);
}

/* ---------------------------------------------------------------- [3] D1 */

console.log('\n[3] a page that never mentions its keyphrase scores lower than one that does');
const noneScan = scanFolder(path.join(SITE, 'none'));
const noneRow = noneScan.rows['index.html'];
ok('the page without the keyphrase is `missing`', noneRow && noneRow.distribution === 'missing',
  noneRow && noneRow.distribution);
ok('its score is strictly lower than the page with the keyphrase',
  noneRow && withRow && noneRow.seoScore < withRow.seoScore,
  'without keyphrase ' + (noneRow && noneRow.seoScore) + ' < with keyphrase ' + (withRow && withRow.seoScore));
ok('the same ordering holds on the analysis path',
  recordAt(STORE_PARITY, '/none/').analysis.scores.seo < recordAt(STORE_PARITY, '/with/').analysis.scores.seo,
  recordAt(STORE_PARITY, '/none/').analysis.scores.seo + ' < ' + recordAt(STORE_PARITY, '/with/').analysis.scores.seo);

/* ---------------------------------------------------------------- [4] D2 */

console.log('\n[4] init --locale is persisted, and an English page is scored in English');
const STORE_EN = path.join(W, 'store-en');
const initEn = await rankmadar(cli, ['init', '--site', SITE, '--store', STORE_EN, '--base', 'https://cli.test', '--locale', 'en']);
ok('init --locale en exits 0', initEn.code === 0, 'exit ' + initEn.code);
ok('the locale given at init is persisted on the site record',
  storeDump(STORE_EN).site.locale === 'en', 'site.locale = ' + JSON.stringify(storeDump(STORE_EN).site.locale));
ok('the store no longer hardcodes `ar` onto a new record',
  recordAt(STORE_EN, '/with/').locale !== 'ar', 'record.locale = ' + JSON.stringify(recordAt(STORE_EN, '/with/').locale));

const enAnalyzed = await rankmadar(cli, ['analyze', '--site', SITE, '--store', STORE_EN]);
ok('analyze exits 0', enAnalyzed.code === 0, 'exit ' + enAnalyzed.code);
const enRec = recordAt(STORE_EN, '/with/');
ok('the English page is analysed as English', enRec.analysis.language === 'en',
  'language ' + enRec.analysis.language + ' (' + enRec.analysis.languageSource + ')');
ok('the chosen language is visible in the CLI output', /language\s*:/.test(enAnalyzed.out) && /\/with\/ · en/.test(enAnalyzed.out),
  enAnalyzed.out.split('\n').filter((l) => /language|\/with\//.test(l)).join(' | '));

const readabilityText = (rec) => (rec.analysis.readability || []).map((r) => r.text).join(' ');
const hasArabic = (s) => /[\u0600-\u06FF]/.test(String(s || ''));
ok('the readability finding on the English page is in English, not Arabic',
  !hasArabic(readabilityText(enRec)) && /[A-Za-z]{4,}/.test(readabilityText(enRec)),
  JSON.stringify(readabilityText(enRec).slice(0, 80)));

// English thresholds are stricter (a sentence is long above 20 words, 25 in Arabic), so the same
// text must score lower in English than in Arabic: that is the gap the audit measured (70 vs 40).
const thresholdText = core.htmlToText(page(FIXTURES.thresholds));
const enScores = await core.analyzeIndependent({ content: thresholdText, keyphrase: 'batch number', title: FIXTURES.thresholds.title, lang: 'en' });
const arScores = await core.analyzeIndependent({ content: thresholdText, keyphrase: 'batch number', title: FIXTURES.thresholds.title, lang: 'ar' });
const thresholdRec = recordAt(STORE_EN, '/thresholds/');
ok('the same page scores lower in English than in Arabic',
  enScores.scores.readability < arScores.scores.readability,
  'en ' + enScores.scores.readability + ' < ar ' + arScores.scores.readability);
ok('the CLI stored the English-threshold readability, not the Arabic one',
  thresholdRec.analysis.scores.readability === enScores.scores.readability,
  'stored ' + thresholdRec.analysis.scores.readability + ' · en ' + enScores.scores.readability + ' · ar ' + arScores.scores.readability);

/* ---------- the other direction: init --locale ar on an Arabic page ---------- */

const STORE_AR = path.join(W, 'store-ar');
await rankmadar(cli, ['init', '--site', SITE, '--store', STORE_AR, '--base', 'https://cli.test', '--locale', 'ar']);
const arAnalyzed = await rankmadar(cli, ['analyze', '--site', SITE, '--store', STORE_AR]);
ok('analyze exits 0 on the Arabic run', arAnalyzed.code === 0, 'exit ' + arAnalyzed.code);
const arRec = recordAt(STORE_AR, '/ar/');
ok('the Arabic page is analysed as Arabic', arRec.analysis.language === 'ar',
  'language ' + arRec.analysis.language + ' (' + arRec.analysis.languageSource + ')');
ok('the site locale recorded by init --locale ar is used for a page that declares nothing',
  recordAt(STORE_AR, '/arnolang/').analysis.language === 'ar',
  'language ' + recordAt(STORE_AR, '/arnolang/').analysis.language + ' (' + recordAt(STORE_AR, '/arnolang/').analysis.languageSource + ')');

/* ---------------------------------------------------------------- [5] */

console.log('\n[5] an Arabic page keeps Arabic output under --locale ar');
ok('the Arabic page gets Arabic findings', hasArabic(readabilityText(arRec)),
  JSON.stringify(readabilityText(arRec).slice(0, 80)));
ok('no English recommendation leaks onto the Arabic page',
  !/[A-Za-z]{4,}/.test(readabilityText(arRec).replace(/PET|HDPE|SEO|HTML|URL/g, '')),
  JSON.stringify(readabilityText(arRec).slice(0, 120)));
ok('the page still declares its own language when it is the engine-supported one',
  recordAt(STORE_AR, '/ar/').analysis.languageSource === 'document',
  recordAt(STORE_AR, '/ar/').analysis.languageSource);

/* ---------- a value the engine cannot honour must fail, not be ignored ---------- */

const badLocale = await rankmadar(cli, ['init', '--site', SITE, '--store', path.join(W, 'store-bad'), '--locale', 'klingon']);
ok('an unusable --locale fails loudly instead of being discarded', badLocale.code === 2,
  'exit ' + badLocale.code + ' · ' + badLocale.out.split('\n')[0]);

/* ---------------------------------------------------------------- report */

console.log('');
console.log('numbers (real command output, not expectations):');
console.log('  scan     /with/ seo ' + withRow.seoScore + ' · ' + withRow.distribution + ' · language ' + withRow.language);
console.log('  scan     /none/ seo ' + noneRow.seoScore + ' · ' + noneRow.distribution);
console.log('  analyze  /with/ seo ' + recordAt(STORE_PARITY, '/with/').analysis.scores.seo + ' · ' + recordAt(STORE_PARITY, '/with/').analysis.distribution.state);
console.log('  analyze  /none/ seo ' + recordAt(STORE_PARITY, '/none/').analysis.scores.seo + ' · ' + recordAt(STORE_PARITY, '/none/').analysis.distribution.state);
console.log('  en page  language ' + enRec.analysis.language + ' (' + enRec.analysis.languageSource + ') · readability ' + enRec.analysis.scores.readability);
console.log('  ar page  language ' + arRec.analysis.language + ' (' + arRec.analysis.languageSource + ') · readability ' + arRec.analysis.scores.readability);

fs.rmSync(W, { recursive: true, force: true });
console.log('\n' + (fails.length ? 'FAILED ' + fails.length + ' / ' + (pass + fails.length) : 'ALL ' + pass + ' CHECKS PASSED'));
if (fails.length) { for (const f of fails) console.log(' - ' + f); process.exit(1); }
