#!/usr/bin/env node
/**
 * Keyphrase Distribution contributes to the SEO aggregate exactly once.
 *
 * The engine aggregates before the Rust verdict exists, so without rescoring the legacy check
 * keeps its weight and the Rust score carries none. These checks pin the correction.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePage } from '@youst/core';
import engineEntry from '../packages/youst-core/src/engine/entry.js';
const { aggregate } = engineEntry;
import { loadDistributionWasm, assessDistribution, attachDistribution, rescoreWithDistribution } from '../packages/youst-core/src/lib/keyphrase-distribution-wasm.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const para = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the record travelling with the goods.';
const body = (kp, n, hits) => Array.from({ length: n }, (_, i) => `${i < hits ? kp + ' ' : ''}Line ${i} — ${para}`).join('\n\n');
const html = (kp, n, hits) => `<html lang="en"><head><title>${kp} for export | Alfa</title><meta name="description" content="Food-grade ${kp} made in Egypt for European bottlers with traceability."></head><body><h1>${kp}</h1>${body(kp, n, hits).split('\n\n').map((p) => `<p>${p}</p>`).join('')}</body></html>`;

const instance = await loadDistributionWasm(path.join(root, 'rust/keyphrase-distribution-rs/dist/youst_keyphrase_distribution.wasm'));
const run = (kp, n, hits, lang = 'en') => {
  const res = analyzePage(html(kp, n, hits), { keyphrase: kp, lang, premium: true });
  const verdict = assessDistribution(instance, { text: body(kp, n, hits), keyphrase: kp, lang });
  const before = res.scores.seo;
  attachDistribution(res, verdict);
  rescoreWithDistribution(res, aggregate, verdict);
  return { res, verdict, before };
};

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

ok('the legacy check is gone after replacement, so its weight cannot survive', () => {
  const { res } = run('PET bottles', 8, 6);
  const ids = Object.values(res.seo).map((c) => c && c.id);
  assert.equal(ids.includes('keyphraseDistribution'), false, 'legacy check ids: ' + ids.join(','));
});

ok('one authoritative contribution: the Rust score moves the aggregate', () => {
  const even = run('PET bottles', 8, 6);
  const none = run('PET bottles', 8, 0);          // missing keyphrase → Rust score 0
  assert.equal(even.verdict.state, 'even');
  assert.equal(none.verdict.state, 'missing');
  assert.ok(even.res.scores.seo > none.res.scores.seo, `even ${even.res.scores.seo} vs missing ${none.res.scores.seo}`);
});

ok('not applicable is out of the denominator, not a zero', () => {
  const short = run('PET bottles', 1, 1);
  const { res, verdict } = short;
  assert.equal(verdict.applicable, false);
  const remaining = Object.values(res.seo).filter((c) => c && Number.isFinite(c.score));
  assert.equal(Object.keys(res.seo).length, remaining.length, 'no synthetic contributor was added');
  assert.equal(res.scores.seo, aggregate(remaining));
  assert.ok(res.scores.seo >= 0);
});

ok('no double counting: the aggregate equals a single pass over the remaining checks', () => {
  const { res, verdict } = run('PET bottles', 8, 6);
  const remaining = Object.values(res.seo).filter((c) => c && Number.isFinite(c.score));
  assert.equal(res.scores.seo, aggregate([...remaining, { score: verdict.score, rating: 'good' }]));
});

ok('stays inside 0–100 in both languages, including the hostile cases', () => {
  for (const [kp, lang] of [['PET bottles', 'en'], ['زجاجات بلاستيكية', 'ar']]) {
    for (const [npar, hits] of [[1, 0], [3, 1], [8, 8], [8, 0]]) {
      const { res } = run(kp, npar, hits, lang);
      assert.ok(res.scores.seo >= 0 && res.scores.seo <= 100, `${lang} ${npar}/${hits} → ${res.scores.seo}`);
    }
  }
});

ok('the fallback path cannot masquerade as Rust success', () => {
  const res = analyzePage(html('PET bottles', 8, 6), { keyphrase: 'PET bottles', lang: 'en', premium: true });
  assert.equal(res.distribution, undefined, 'no verdict without the component');
  assert.equal(Object.values(res.seo).map((c) => c.id).includes('keyphraseDistribution'), true, 'legacy check still present when nothing replaced it');
});

console.log('\nALL ' + n + ' SCORING CHECKS PASSED');
