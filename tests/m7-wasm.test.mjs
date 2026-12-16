#!/usr/bin/env node
/**
 * WebAssembly integration — the Rust assessment called from Node with no bindgen toolchain.
 *
 * The module speaks a plain C ABI: allocate, write NUL-separated fields, call, read a
 * length-prefixed payload. Arabic and English are exercised through that boundary.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wasmPath = path.join(root, 'rust/rankmadar-keyphrase-distribution/target/wasm32-unknown-unknown/release/rankmadar_keyphrase_distribution.wasm');
if (!fs.existsSync(wasmPath)) {
  console.error('SKIPPED — the wasm artifact is not built (cargo build --release --target wasm32-unknown-unknown)');
  process.exit(3);
}
const bytes = fs.readFileSync(wasmPath);
const { instance } = await WebAssembly.instantiate(bytes, {});
const api = instance.exports;

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

function assess(text, keyphrase, lang) {
  const payload = Buffer.from([text, keyphrase, lang].join('\u0000'), 'utf8');
  const ptr = api.youst_alloc(payload.length);
  new Uint8Array(api.memory.buffer, ptr, payload.length).set(payload);
  const out = api.youst_assess(ptr, payload.length);
  const view = new DataView(api.memory.buffer);
  const len = view.getUint32(out, true);
  const body = Buffer.from(new Uint8Array(api.memory.buffer, out + 4, len)).toString('utf8');
  api.youst_free(out, 4 + len);
  api.youst_free(ptr, payload.length);
  const [state, score, withHit, total, busiest, hits, words, recommendation] = body.split('\u0000');
  return { state, score: Number(score), regionsWithHit: Number(withHit), regionsTotal: Number(total), busiestShare: Number(busiest), hits: Number(hits), words: Number(words), recommendation };
}

const filler = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the audit record travelling with the goods so every delivery can be traced back.';
const english = ['Container export', ...Array.from({ length: 8 }, (_, i) => (i % 3 !== 2 ? `PET bottles line ${i} — ${filler}` : `Line ${i} — ${filler}`))].join('\n\n');
const arabicFiller = 'المصنع يورّد عبوات معتمدة إلى أوروبا، وكل دفعة تُراجَع قبل الشحن من الإسكندرية، ويُحفظ سجل المراجعة مع البضاعة حتى يمكن تتبع كل شحنة إلى خط الإنتاج.';
const arabic = ['برنامج تصدير العبوات', ...Array.from({ length: 8 }, (_, i) => (i % 3 !== 2 ? `زجاجات بلاستيكية سطر ${i} — ${arabicFiller}` : `سطر ${i} — ${arabicFiller}`))].join('\n\n');

ok('the wasm module exports the analysis boundary', () => {
  for (const fn of ['youst_alloc', 'youst_free', 'youst_assess', 'memory']) assert.ok(api[fn], 'missing export ' + fn);
});

ok('English content is assessed through wasm', () => {
  const r = assess(english, 'PET bottles', 'en');
  assert.equal(r.state, 'even', JSON.stringify(r));
  assert.ok(r.score >= 80, 'score ' + r.score);
  assert.ok(r.regionsTotal >= 5);
  assert.match(r.recommendation, /distributed/i);
});

ok('Arabic content is assessed through wasm', () => {
  const r = assess(arabic, 'زجاجات بلاستيكية', 'ar');
  assert.equal(r.state, 'even', JSON.stringify(r));
  assert.match(r.recommendation, /توزيعاً/);
});

ok('a missing keyphrase is reported, not scored', () => {
  const r = assess(english, 'recycling', 'en');
  assert.equal(r.state, 'missing');
  assert.equal(r.score, 0);
});

ok('short content is not applicable', () => {
  const r = assess('PET bottles\n\nToo short to judge.', 'PET bottles', 'en');
  assert.equal(r.state, 'not_applicable');
});

ok('Unicode beyond Arabic survives the boundary', () => {
  const r = assess(english, 'PET bottles 🇪🇬', 'en');
  assert.equal(r.state, 'missing', 'an emoji keyphrase simply is not present');
});

console.log('\nALL ' + n + ' WASM INTEGRATION CHECKS PASSED · artifact ' + bytes.length + ' bytes');
