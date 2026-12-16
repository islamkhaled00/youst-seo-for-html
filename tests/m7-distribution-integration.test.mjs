#!/usr/bin/env node
/**
 * The independent Rust assessment is what the analyser returns.
 *
 * This file used to test a translation seam: the vendor engine produced its own verdict, and the
 * Rust value was attached on top of it. The vendor engine is gone, so there is nothing to attach to
 * — the Rust assessment IS the analysis. What is pinned here is that the verdict survives the whole
 * way into the analyser result: its state, its score, its engine, its wording, and the fact that a
 * finding appears once and only once.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeIndependent } from '@rankmadar/core';
import { loadDistributionWasm } from '../packages/rankmadar-core/src/lib/keyphrase-distribution-wasm.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('\u2713', name); };

const filler = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the audit record travelling with the goods so every delivery can be traced.';
const body = (kp, hits = 6, size = 8) => Array.from({ length: size }, (_, i) => (i < hits ? `${kp} line ${i} \u2014 ${filler}` : `Line ${i} \u2014 ${filler}`)).join('\n\n');
const OPTIONS = {
  keyphrase: 'PET bottles',
  title: 'PET bottles for export | Alfa',
  description: 'Food-grade PET bottles made in Egypt for European bottlers, with full traceability.',
  lang: 'en',
};

const instance = await loadDistributionWasm(path.join(root, 'packages/rankmadar-core/wasm/rankmadar_keyphrase_distribution.wasm'));

await ok('the artifact loads once and exposes the boundary', async () => {
  assert.ok(instance.exports.youst_assess);
  assert.ok(instance.exports.youst_content);
  assert.ok(instance.exports.youst_score);
});

await ok('English: the analyser result carries the Rust assessment', async () => {
  const res = await analyzeIndependent({ ...OPTIONS, content: body('PET bottles') });
  assert.equal(res.distribution.state, 'even', JSON.stringify(res.distribution));
  assert.equal(res.distribution.engine, 'rust-wasm');
  assert.ok(res.distribution.score >= 80);
  assert.equal(res.premium.keyphraseDistributionSource, 'rust-wasm');
  assert.equal(res.premium.keyphraseDistribution, true, 'the feature reports that it produced a verdict');
  assert.equal(res.engine, 'rust-wasm');
});

await ok('the recommendation is ours: no third-party link or brand', async () => {
  const res = await analyzeIndependent({ ...OPTIONS, content: body('PET bottles') });
  assert.doesNotMatch(res.distribution.recommendation, /yoa\.st|yoast/i, res.distribution.recommendation);
  assert.match(res.distribution.recommendation, /distributed|section|paragraph/i);
});

await ok('Arabic: the assessment and its advice are Arabic', async () => {
  // Long enough to pass the applicability threshold: a short text would answer 'not_applicable' before the keyphrase distribution could even be judged.
  const f = '\u0627\u0644\u0645\u0635\u0646\u0639 \u064a\u0648\u0631\u0651\u062f \u0639\u0628\u0648\u0627\u062a \u0645\u0639\u062a\u0645\u062f\u0629 \u0625\u0644\u0649 \u0623\u0648\u0631\u0648\u0628\u0627\u060c \u0648\u0643\u0644 \u062f\u0641\u0639\u0629 \u062a\u064f\u0631\u0627\u062c\u064e\u0639 \u0642\u0628\u0644 \u0627\u0644\u0634\u062d\u0646 \u0645\u0646 \u0627\u0644\u0625\u0633\u0643\u0646\u062f\u0631\u064a\u0629\u060c \u0648\u064a\u064f\u062d\u0641\u0638 \u0633\u062c\u0644 \u0627\u0644\u0645\u0631\u0627\u062c\u0639\u0629 \u0645\u0639 \u0627\u0644\u0628\u0636\u0627\u0639\u0629 \u062d\u062a\u0649 \u064a\u0645\u0643\u0646 \u062a\u062a\u0628\u0639 \u0643\u0644 \u0634\u062d\u0646\u0629 \u0648\u0643\u0644 \u0637\u0644\u0628 \u064a\u0635\u0644 \u0625\u0644\u0649 \u0627\u0644\u0645\u064a\u0646\u0627\u0621 \u0641\u064a \u0645\u0648\u0639\u062f\u0647.';
  const ar = Array.from({ length: 8 }, (_, i) => (i < 6 ? `\u0632\u062c\u0627\u062c\u0627\u062a \u0628\u0644\u0627\u0633\u062a\u064a\u0643\u064a\u0629 \u0633\u0637\u0631 ${i} \u2014 ${f}` : `\u0633\u0637\u0631 ${i} \u2014 ${f}`)).join('\n\n');
  const res = await analyzeIndependent({ content: ar, keyphrase: '\u0632\u062c\u0627\u062c\u0627\u062a \u0628\u0644\u0627\u0633\u062a\u064a\u0643\u064a\u0629', title: '\u0632\u062c\u0627\u062c\u0627\u062a \u0628\u0644\u0627\u0633\u062a\u064a\u0643\u064a\u0629 \u0644\u0644\u062a\u0635\u062f\u064a\u0631', lang: 'ar' });
  assert.equal(res.distribution.state, 'even', JSON.stringify(res.distribution));
  assert.match(res.distribution.recommendation, /[\u0600-\u06FF]/, 'Arabic advice expected');
  assert.equal(res.direction, 'rtl');
});

await ok('missing keyphrase: not applicable stays distinct from missing', async () => {
  const missing = await analyzeIndependent({ ...OPTIONS, content: body(''), keyphrase: 'recycling' });
  const short = await analyzeIndependent({ ...OPTIONS, content: 'PET bottles\n\nToo short.' });
  assert.equal(missing.distribution.state, 'missing');
  assert.equal(missing.distribution.applicable, true);
  assert.equal(short.distribution.state, 'not_applicable');
  assert.equal(short.distribution.applicable, false);
});

await ok('one verdict per check: the distribution is reported once, never as a check row too', async () => {
  const res = await analyzeIndependent({ ...OPTIONS, content: body('PET bottles') });
  assert.equal(Object.keys(res).filter((k) => k === 'distribution').length, 1, 'exactly one distribution field');
  const ids = [...res.checks.seo, ...res.checks.readability].map((c) => c.id);
  assert.equal(ids.includes('keyphraseDistribution'), false, 'the verdict must not be duplicated inside checks: ' + ids.join(','));
  assert.ok(ids.includes('keyphrase:PET bottles'), 'the keyphrase group still reports its own row');
  assert.equal(new Set(ids).size, ids.length, 'no assessment appears twice');
});

console.log('\nALL ' + n + ' INTEGRATION CHECKS PASSED');
