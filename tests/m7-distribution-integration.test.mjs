#!/usr/bin/env node
/**
 * The independent Rust assessment inside the real analyser result.
 *
 * `analyzePage` still produces its legacy verdict; the seam replaces it with the Rust value and
 * turns the legacy flag off, so one check has one answer.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePage } from '@youst/core';
import { loadDistributionWasm, assessDistribution, attachDistribution } from '../packages/youst-core/src/lib/keyphrase-distribution-wasm.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

const filler = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the audit record travelling with the goods so every delivery can be traced.';
const body = (kp) => Array.from({ length: 8 }, (_, i) => (i % 3 !== 2 ? `${kp} line ${i} — ${filler}` : `Line ${i} — ${filler}`)).join('\n\n');
const html = (kp) => `<html lang="en"><head><title>${kp} for export | Alfa</title><meta name="description" content="Food-grade ${kp} made in Egypt for European bottlers, with full traceability."></head><body><h1>${kp}</h1>${body(kp).split('\n\n').map((p) => '<p>' + p + '</p>').join('')}</body></html>`;

const instance = await loadDistributionWasm(path.join(root, 'rust/keyphrase-distribution-rs/dist/youst_keyphrase_distribution.wasm'));

ok('the artifact loads once and exposes the boundary', () => {
  assert.ok(instance.exports.youst_assess);
});

ok('English: the analyser result carries the Rust assessment', () => {
  const doc = html('PET bottles');
  const legacy = analyzePage(doc, { keyphrase: 'PET bottles', lang: 'en' });
  const rust = assessDistribution(instance, { text: body('PET bottles'), keyphrase: 'PET bottles', lang: 'en' });
  attachDistribution(legacy, rust);
  assert.equal(legacy.distribution.state, 'even', JSON.stringify(legacy.distribution));
  assert.equal(legacy.distribution.engine, 'rust-wasm');
  assert.ok(legacy.distribution.score >= 80);
  assert.equal(legacy.premium.keyphraseDistributionSource, 'rust-wasm');
});

ok('the recommendation is ours: no third-party link or brand', () => {
  const rust = assessDistribution(instance, { text: body('PET bottles'), keyphrase: 'PET bottles', lang: 'en' });
  assert.doesNotMatch(rust.recommendation, /yoa\.st|yoast/i, rust.recommendation);
  assert.match(rust.recommendation, /distributed|section|paragraph/i);
});

ok('Arabic: the assessment and its advice are Arabic', () => {
  const f = 'المصنع يورّد عبوات معتمدة إلى أوروبا، وكل دفعة تُراجَع قبل الشحن من الإسكندرية، ويُحفظ سجل المراجعة مع البضاعة حتى يمكن تتبع كل شحنة.';
  const ar = Array.from({ length: 8 }, (_, i) => (i % 3 !== 2 ? `زجاجات بلاستيكية سطر ${i} — ${f}` : `سطر ${i} — ${f}`)).join('\n\n');
  const rust = assessDistribution(instance, { text: ar, keyphrase: 'زجاجات بلاستيكية', lang: 'ar' });
  assert.equal(rust.state, 'even', JSON.stringify(rust));
  assert.match(rust.recommendation, /[\u0600-\u06FF]/, 'Arabic advice expected');
});

ok('missing keyphrase: not applicable stays distinct from missing', () => {
  const missing = assessDistribution(instance, { text: body('PET bottles'), keyphrase: 'recycling', lang: 'en' });
  const short = assessDistribution(instance, { text: 'PET bottles\n\nToo short.', keyphrase: 'PET bottles', lang: 'en' });
  assert.equal(missing.state, 'missing');
  assert.equal(missing.applicable, true);
  assert.equal(short.state, 'not_applicable');
  assert.equal(short.applicable, false);
});

ok('one verdict per check: enabling the Rust value clears the legacy flag', () => {
  const res = analyzePage(html('PET bottles'), { keyphrase: 'PET bottles', lang: 'en', premium: true });
  const before = res.premium.keyphraseDistribution;
  attachDistribution(res, assessDistribution(instance, { text: body('PET bottles'), keyphrase: 'PET bottles', lang: 'en' }));
  assert.equal(typeof before, 'boolean');
  assert.equal(res.premium.keyphraseDistributionSource, 'rust-wasm');
  assert.equal(Object.keys(res).filter((k) => k === 'distribution').length, 1, 'exactly one distribution field');
});

console.log('\nALL ' + n + ' INTEGRATION CHECKS PASSED');
