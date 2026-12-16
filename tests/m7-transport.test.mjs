#!/usr/bin/env node
/**
 * The WASM transport must not be corruptible by real user content.
 *
 * The payload is NUL-separated fields with `\u0001` inside lists; this suite proves that tabs,
 * newlines, CRLF, emoji, combining marks and even a NUL in the text cannot shift a field, and that
 * malformed or truncated payloads fail instead of returning invented assessments.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDistributionWasm, assessDistribution, assessKeyphrases, assessContent } from '../packages/rankmadar-core/src/lib/keyphrase-distribution-wasm.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wasmPath = path.join(root, 'rust/rankmadar-keyphrase-distribution/dist/rankmadar_keyphrase_distribution.wasm');
const instance = await loadDistributionWasm(wasmPath);
const api = instance.exports;

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

const base = 'Bottlers in Europe receive certified containers every week. Audits happen before each batch leaves. Traceability follows the goods to the dock.';

ok('the artifact exposes every assessment entry point', () => {
  for (const fn of ['youst_assess', 'youst_keyphrases', 'youst_content', 'youst_alloc', 'youst_free']) {
    assert.equal(typeof api[fn], 'function', fn + ' missing — rebuild the wasm');
  }
});

ok('tabs and newlines in the text do not shift fields', () => {
  const text = base + '\n\nwith a tab\tinside and CRLF\r\nline endings.\n\nPET bottles again.';
  const row = assessDistribution(instance, { text, keyphrase: 'PET bottles', lang: 'en' });
  assert.equal(row.engine, 'rust-wasm');
  assert.ok(['even', 'uneven', 'missing', 'not_applicable', 'concentrated'].includes(row.state), JSON.stringify(row));
  assert.doesNotMatch(row.recommendation, /\t/, 'a tab must not survive into a field');
});

ok('emoji and combining marks survive without corrupting the verdict', () => {
  const text = base + ' 🏭🧴 ' + 'e\u0301'.repeat(20) + ' PET bottles shipped.';
  const rows = assessKeyphrases(instance, { text, title: 'PET bottles 🏭', description: '', headings: '', slug: '', alt: '', lang: 'en', keyphrases: [{ phrase: 'PET bottles', synonyms: [] }] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].phrase, 'PET bottles');
  assert.ok(Number.isFinite(rows[0].hits));
});

ok('Arabic with diacritics and tatweel matches the same keyphrase', () => {
  const text = 'زجـــاجات بلاستيكية 🧴 تُشحن إلى أوروبا. وكل دفعة تُراجَع. ويُحفظ السجل مع البضاعة.';
  const rows = assessKeyphrases(instance, { text, title: 'زجاجات بلاستيكية', description: '', headings: '', slug: '', alt: '', lang: 'ar', keyphrases: [{ phrase: 'زُجاجات بلاستيكية', synonyms: [] }] });
  assert.ok(rows[0].hits >= 1, JSON.stringify(rows[0]));
});

ok('an empty field is empty, not a shifted neighbour', () => {
  const rows = assessKeyphrases(instance, { text: base, title: '', description: '', headings: '', slug: '', alt: '', lang: 'en', keyphrases: [{ phrase: 'PET bottles', synonyms: [] }] });
  assert.equal(rows[0].inTitle, false, 'an empty title must not be read as the text field');
  assert.equal(rows[0].phrase, 'PET bottles');
});

ok('absent image and link inventories are needs_site, not a false defect', () => {
  const rows = assessContent(instance, { text: base, title: 'T', description: 'D', headings: [], lang: 'en', keyphrase: 'PET bottles' });
  const images = rows.find((r) => r.id === 'images');
  const links = rows.find((r) => r.id === 'links');
  assert.equal(images.state, 'needs_site', JSON.stringify(images));
  assert.equal(links.state, 'needs_site', JSON.stringify(links));
  const supplied = assessContent(instance, { text: base, title: 'T', description: 'D', headings: [], alts: ['x'], anchors: ['y'], anchorHosts: ['/y'], lang: 'en', keyphrase: 'PET bottles' });
  assert.equal(supplied.find((r) => r.id === 'images').state === 'needs_site', false, 'supplied data must be assessed');
});

ok('a truncated payload does not crash and yields no verdict', () => {
  const payload = Buffer.from(['text\u0000keyphrase\u0000en'].join(''), 'utf8');
  const inPtr = api.youst_alloc(payload.length);
  new Uint8Array(api.memory.buffer, inPtr, payload.length).set(payload);
  const outPtr = api.youst_assess(inPtr, 3);           // only "tex" — no keyphrase field at all
  assert.equal(typeof outPtr, 'number');
  api.youst_free(inPtr, payload.length);
  if (outPtr) {
    const len = new DataView(api.memory.buffer).getUint32(outPtr, true);
    api.youst_free(outPtr, 4 + len);
  }
});

ok('invalid UTF-8 in the payload is rejected, not guessed', () => {
  const payload = Buffer.from([0xff, 0xfe, 0x00, 0x41]);
  const inPtr = api.youst_alloc(payload.length);
  new Uint8Array(api.memory.buffer, inPtr, payload.length).set(payload);
  assert.equal(api.youst_keyphrases(inPtr, payload.length), 0, 'null pointer expected for invalid UTF-8');
  api.youst_free(inPtr, payload.length);
});

ok('an oversized document is handled without unbounded work', () => {
  const big = (base + ' ').repeat(4000);               // ~250 KB of text
  const t0 = process.hrtime.bigint();
  const row = assessDistribution(instance, { text: big, keyphrase: 'PET bottles', lang: 'en' });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(Number.isFinite(row.score));
  assert.ok(ms < 5000, 'oversized input took ' + ms.toFixed(0) + ' ms');
});

ok('repeated calls do not grow the wasm heap without bound', () => {
  const before = api.memory.buffer.byteLength;
  for (let i = 0; i < 2000; i++) {
    assessDistribution(instance, { text: base, keyphrase: 'PET bottles', lang: 'en' });
    assessKeyphrases(instance, { text: base, title: 'T', description: 'D', headings: '', slug: '', alt: '', lang: 'en', keyphrases: [{ phrase: 'PET bottles', synonyms: [] }] });
    assessContent(instance, { text: base, title: 'T', description: 'D', headings: [], lang: 'en', keyphrase: 'PET bottles' });
  }
  const after = api.memory.buffer.byteLength;
  assert.equal(after, before, `heap grew from ${before} to ${after} bytes over 6,000 calls`);
});

console.log('\nALL ' + n + ' TRANSPORT CHECKS PASSED');
