#!/usr/bin/env node
/**
 * Benchmark for the independent distribution component — absolute WASM numbers only.
 *
 * There is no equivalent standalone JavaScript implementation of this assessment, so nothing
 * here claims a speedup: the report gives latency distributions and throughput for the
 * component as shipped.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wasmPath = path.join(root, 'rust/rankmadar-keyphrase-distribution/dist/rankmadar_keyphrase_distribution.wasm');
if (!fs.existsSync(wasmPath)) { console.error('SKIPPED — no wasm artifact'); process.exit(3); }
const bytes = fs.readFileSync(wasmPath);

const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const ms = (ns) => +(ns / 1e6).toFixed(3);

function makeAssessor(instance) {
  const api = instance.exports;
  return (text, keyphrase, lang) => {
    const payload = Buffer.from([text, keyphrase, lang].join('\u0000'), 'utf8');
    const inPtr = api.youst_alloc(payload.length);
    new Uint8Array(api.memory.buffer, inPtr, payload.length).set(payload);
    const outPtr = api.youst_assess(inPtr, payload.length);
    const len = new DataView(api.memory.buffer).getUint32(outPtr, true);
    const body = Buffer.from(new Uint8Array(api.memory.buffer, outPtr + 4, len)).toString('utf8');
    api.youst_free(outPtr, 4 + len);
    api.youst_free(inPtr, payload.length);
    return body;
  };
}

const enPara = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the record travelling with the goods.';
const arPara = 'المصنع يورّد عبوات معتمدة إلى أوروبا، وكل دفعة تُراجَع قبل الشحن من الإسكندرية، ويُحفظ سجل المراجعة مع البضاعة حتى يمكن تتبع كل شحنة.';
const doc = (para, kp, n) => Array.from({ length: n }, (_, i) => `${kp} ${i} — ${para}`).join('\n\n');

const corpora = {
  'en-short': { text: doc(enPara, 'PET bottles', 3), kp: 'PET bottles', lang: 'en' },
  'en-long': { text: doc(enPara, 'PET bottles', 40), kp: 'PET bottles', lang: 'en' },
  'ar-short': { text: doc(arPara, 'زجاجات بلاستيكية', 3), kp: 'زجاجات بلاستيكية', lang: 'ar' },
  'ar-long': { text: doc(arPara, 'زجاجات بلاستيكية', 40), kp: 'زجاجات بلاستيكية', lang: 'ar' },
  'mixed': { text: doc(enPara, 'PET bottles', 10) + '\n\n' + doc(arPara, 'زجاجات بلاستيكية', 10), kp: 'PET bottles', lang: 'en' },
};

const t0 = process.hrtime.bigint();
const { instance } = await WebAssembly.instantiate(bytes, {});
const coldNs = Number(process.hrtime.bigint() - t0);
const assess = makeAssessor(instance);

// warm-up
for (let i = 0; i < 200; i++) assess(corpora['en-short'].text, corpora['en-short'].kp, 'en');

const rows = [];
for (const [name, c] of Object.entries(corpora)) {
  const runs = 2000;
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const s = process.hrtime.bigint();
    assess(c.text, c.kp, c.lang);
    samples.push(Number(process.hrtime.bigint() - s));
  }
  rows.push({ case: name, bytes: Buffer.byteLength(c.text), calls: runs, p50: ms(pct(samples, 50)), p95: ms(pct(samples, 95)), p99: ms(pct(samples, 99)) });
}

const batch = (nDocs, multi = false) => {
  const docs = Array.from({ length: nDocs }, (_, i) => (multi && i % 2 ? corpora['ar-long'] : corpora['en-long']));
  const s = process.hrtime.bigint();
  for (const d of docs) assess(d.text, d.kp, d.lang);
  const elapsed = Number(process.hrtime.bigint() - s);
  return { docs: nDocs, total_ms: ms(elapsed), per_doc_ms: ms(elapsed / nDocs), docs_per_sec: Math.round(nDocs / (elapsed / 1e9)) };
};

console.log('artifact_bytes ' + bytes.length);
console.log('cold_init_ms ' + ms(coldNs));
console.log(JSON.stringify(rows, null, 2));
console.log(JSON.stringify([batch(100), batch(1000), batch(1000, true)], null, 2));
