#!/usr/bin/env node
/**
 * The keyphrase distribution contributes to the SEO score exactly once, from the Rust scorer.
 *
 * This file used to pin a correction: the vendor engine aggregated its own checks, the Rust verdict
 * was attached afterwards, and the aggregate had to be recomputed so the check did not carry both
 * weights. There is no second aggregate to correct any more — the Rust scorer is handed the
 * contributions once. What is pinned here is that this stays true: the verdict counts once, it moves
 * the score in the right direction, a not-applicable verdict is out of the denominator rather than a
 * zero, site-wide rows are excluded instead of guessed, and no second engine can answer in its place.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeIndependent } from '@rankmadar/core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('\u2713', name); };

const para = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the record travelling with the goods, so every delivery can be traced back to its resin lot and its signed audit sheet.';
const body = (kp, size, hits) => Array.from({ length: size }, (_, i) => `${i < hits ? kp + ' ' : ''}Line ${i} \u2014 ${para}`).join('\n\n');
const OPTIONS = {
  keyphrase: 'PET bottles',
  title: 'PET bottles for export | Alfa',
  description: 'Food-grade PET bottles made in Egypt for European bottlers with full traceability.',
  lang: 'en',
};
const run = (kp, size, hits, extra = {}) =>
  analyzeIndependent({ ...OPTIONS, ...extra, keyphrase: kp, content: body(kp, size, hits) });

await ok('the distribution is a scored contribution, and only once', async () => {
  const res = await run('PET bottles', 8, 6);
  const counted = res.scoring.seo.counted;
  assert.equal(counted.filter((id) => id === 'keyphraseDistribution').length, 1, 'counted: ' + counted.join(','));
  assert.ok(!res.checks.seo.some((c) => c.id === 'keyphraseDistribution'), 'the verdict is not also a check row');
});

await ok('a better distributed keyphrase scores higher than a concentrated one', async () => {
  const even = await run('PET bottles', 8, 6);
  const concentrated = await analyzeIndependent({ ...OPTIONS, content: body('PET bottles', 1, 1) + '\n\n' + body('', 7, 0) });
  assert.equal(even.distribution.state, 'even');
  assert.equal(concentrated.distribution.state, 'concentrated', JSON.stringify(concentrated.distribution));
  assert.ok(even.scores.seo > concentrated.scores.seo, `even ${even.scores.seo} vs concentrated ${concentrated.scores.seo}`);
});

await ok('a missing keyphrase drops the score further, and says so', async () => {
  const concentrated = await analyzeIndependent({ ...OPTIONS, content: body('PET bottles', 1, 1) + '\n\n' + body('', 7, 0) });
  const missing = await run('recycling', 8, 0, { keyphrase: 'recycling' });
  assert.equal(missing.distribution.state, 'missing');
  assert.ok(missing.scores.seo < concentrated.scores.seo, `missing ${missing.scores.seo} vs concentrated ${concentrated.scores.seo}`);
});

await ok('not applicable is out of the denominator, not a zero', async () => {
  const short = await run('PET bottles', 1, 1);
  assert.equal(short.distribution.applicable, false);
  assert.equal(short.scoring.seo.counted.includes('keyphraseDistribution'), false,
    'counted: ' + short.scoring.seo.counted.join(','));
  assert.ok(short.scores.seo >= 0 && short.scores.seo <= 100, 'score in range: ' + short.scores.seo);
});

await ok('site-wide checks are excluded, never guessed from one page', async () => {
  const res = await run('PET bottles', 8, 6);
  for (const id of ['images:needs_site', 'links:needs_site', 'siteWideChecks:needs_site']) {
    assert.ok(res.scoring.seo.excluded.includes(id), id + ' must be excluded: ' + res.scoring.seo.excluded.join(','));
    assert.ok(!res.scoring.seo.counted.includes(id), id + ' must not be counted');
  }
});

await ok('the score stays inside 0-100 in both languages, including the hostile cases', async () => {
  for (const [kp, lang] of [['PET bottles', 'en'], ['\u0632\u062c\u0627\u062c\u0627\u062a \u0628\u0644\u0627\u0633\u062a\u064a\u0643\u064a\u0629', 'ar']]) {
    for (const [size, hits] of [[1, 0], [3, 1], [8, 8], [8, 0]]) {
      const res = await run(kp, size, hits, { lang });
      assert.ok(res.scores.seo === null || (res.scores.seo >= 0 && res.scores.seo <= 100), `${lang} ${size}/${hits} \u2192 ${res.scores.seo}`);
      assert.equal(res.scoring.source, 'rust-score');
      assert.equal(res.scoring.legacyContributions, false);
    }
  }
});

await ok('there is no second scorer to fall back on', async () => {
  const core = await import('@rankmadar/core');
  assert.equal('analyzePage' in core, false, 'the vendor entry point must be gone');
  assert.equal('loadLegacyEngine' in core, false, 'no lazy loader may survive');
  assert.equal(typeof core.analyzeIndependent, 'function', 'the independent analyser is the only one');
});

console.log('\nALL ' + n + ' SCORING CHECKS PASSED');
