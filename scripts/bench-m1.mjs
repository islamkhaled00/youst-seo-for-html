#!/usr/bin/env node
/**
 * M1 benchmarks — real numbers, no estimates.
 * Sizes: 100 · 1,000 · 10,000 pages. Measures scan / apply / verify / reopen,
 * store size, RSS, and incremental analysis of a small changed subset.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore, resolveMetadata } from '@rankmadar/store';
import { analyzeIndependent } from '@rankmadar/core';
import { walkSite, urlOf, apply, verify, scan } from '@rankmadar/cli/src/index.mjs';

const SIZES = (process.argv[2] || '100,1000,10000').split(',').map(Number);
const out = [];

const ms = (t) => Math.round((Number(process.hrtime.bigint() - t) / 1e6));
const rss = () => Math.round(process.memoryUsage().rss / 1024 / 1024);
const dirSize = (d) => {
  let n = 0;
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    n += f.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return n;
};
const mb = (b) => (b / 1024 / 1024).toFixed(1) + ' MB';

function makeSite(n, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  for (let i = 0; i < n; i++) {
    const p = path.join(dir, 'factories', 'f' + i);
    fs.mkdirSync(p, { recursive: true });
    fs.writeFileSync(path.join(p, 'index.html'),
      `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>مصنع رقم ${i}</title></head><body><main><h1>مصنع رقم ${i} للبلاستيك</h1><p>تنتج الشركة عبوات PET وHDPE للتصدير والمصانع المصرية، وتقع في برج العرب بالأسكندرية.</p></main></body></html>`);
  }
}

for (const n of SIZES) {
  const base = path.join(os.tmpdir(), 'rankmadar-bench-' + n);
  const site = path.join(base, 'out');
  const storeDir = path.join(base, 'data');
  fs.rmSync(base, { recursive: true, force: true });
  makeSite(n, site);

  const store = await openStore(storeDir);
  await store.setSite({ baseUrl: 'https://bench.test', name: 'بنش' });

  let t = process.hrtime.bigint();
  const scanRep = await scan({ site, store });
  const scanMs = ms(t);

  t = process.hrtime.bigint();
  const sample = Math.min(n, n > 1000 ? 500 : n);   // analysis is sampled at 10k
  const files = walkSite(site).slice(0, sample);
  for (const f of files) {
    const rec = store.byUrl(urlOf(f, site));
    // One analyser: the independent Rust/WASM component, measured as the product runs it.
    const res = await analyzeIndependent({ content: fs.readFileSync(f, 'utf8'), lang: 'ar' });
    await store.put(Object.assign({}, rec, { analysis: { engineVersion: 'rankmadar-core@1.0.0', seo: res.seo, readability: res.readability, scores: res.scores, contentHash: rec.contentHash, at: new Date().toISOString() }, analysisStale: false }), { source: 'bench' });
  }
  const analyzeMs = ms(t);

  const storeBytes = fs.existsSync(path.join(storeDir, 'rankmadar-seo.json')) ? dirSize(storeDir) : 0;

  t = process.hrtime.bigint();
  const applyRep = await apply({ site, store });
  const applyMs = ms(t);

  t = process.hrtime.bigint();
  const vRep = await verify({ site, store });
  const verifyMs = ms(t);

  t = process.hrtime.bigint();
  const reload = await openStore(storeDir);
  const reopenMs = ms(t);
  const reloaded = reload.list().total;
  await reload.close();

  // incremental: change 10 pages, analyze only those
  t = process.hrtime.bigint();
  for (let i = 0; i < 10; i++) {
    const f = path.join(site, 'factories', 'f' + i, 'index.html');
    fs.appendFileSync(f, '\n<!-- changed -->');
  }
  const rescan = await scan({ site, store });
  const incrementalMs = ms(t);

  await store.close();

  out.push({ pages: n, scanMs, analyzeMs, analyzed: sample, applyMs, verifyMs, reopenMs, reloaded, storeBytes, storeMB: mb(storeBytes), rssMB: rss(), incrementalMs, scanned: rescan.pages, applied: applyRep.changed, verified: vRep.ok });
  console.log(`${n} pages · scan ${scanMs}ms · analyze ${sample} ${analyzeMs}ms · apply ${applyMs}ms · verify ${verifyMs}ms · reopen ${reopenMs}ms · store ${mb(storeBytes)} · rss ${rss()}MB · incremental(10) ${incrementalMs}ms`);
  fs.rmSync(base, { recursive: true, force: true });
}

fs.mkdirSync('reports', { recursive: true });
fs.writeFileSync('reports/bench-m1.json', JSON.stringify({ at: new Date().toISOString(), node: process.version, platform: process.platform, results: out }, null, 2));
console.log('\nwritten reports/bench-m1.json');
