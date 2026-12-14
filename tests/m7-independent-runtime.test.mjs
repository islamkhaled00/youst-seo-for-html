#!/usr/bin/env node
/**
 * The independent engine must be authoritative with `yoastseo` unreachable — and the legacy path
 * must fail honestly when it is gone.
 *
 * Every probe runs in a fresh process, because the point is module resolution, which happens once
 * per process. The blocking is real, not simulated:
 *   • `--import tests/helpers/block-yoast-hooks.mjs` registers resolve hooks that refuse `yoastseo`
 *     for both ESM `import` and CommonJS `require` (the legacy engine requires it from CJS);
 *   • the physical-absence case renames `node_modules/yoastseo`, so even a resolver that bypassed
 *     the hooks would find nothing on disk.
 *
 * What is pinned here:
 *   1. the API answers with independent values (not merely HTTP 200) in both blocked worlds;
 *   2. importing `@youst/core` loads no `yoastseo` at all, and `analyzePage` is the only export
 *      that does — on first call;
 *   3. the public entrypoint exposes `analyzeIndependent` and produces real rust-score numbers;
 *   4. the legacy path (YOUST_LEGACY_ENGINE=1) has NO fallback: with the package absent it fails
 *      with MODULE_NOT_FOUND naming engine/entry.js, and with the package present it returns a
 *      different (legacy) collection. The earlier "legacy still answered" observation was an
 *      artefact of `startServer({ env })` not touching `process.env` — pinned by probe 4c.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hooks = path.join(root, 'tests/helpers/block-yoast-hooks.mjs');
const PKG = path.join(root, 'node_modules/yoastseo');
const PARKED = PKG + '.parked';
const url = (rel) => JSON.stringify(pathToFileURL(path.join(root, rel)).href);

/* ------------------------------------------------------------------ probes */

/** Start a server, log in, analyse one page, print the answer as one JSON line. */
const API_PROBE = `
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { startServer } = await import(${url('server/m2.mjs')});
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'indep-'));
// The env object is configuration (paths, ports, plugins). It is NOT merged into process.env, so
// the YOUST_LEGACY_ENGINE switch is only real when it is set on the process that runs this file.
const env = { ...process.env, YOUST_DATA: path.join(W, 'data'), YOUST_PORT: '0', NODE_ENV: 'test' };
if (process.env.PROBE_ENV_LEGACY === '1') env.YOUST_LEGACY_ENGINE = '1';
const srv = await startServer({ env });
let cookie = '', csrf = '';
const call = async (p, o = {}) => {
  const h = {}; if (cookie) h.cookie = cookie;
  if (csrf && o.method && o.method !== 'GET') h['x-csrf-token'] = csrf;
  if (o.body) h['content-type'] = 'application/json';
  const r = await fetch(srv.url + '/api/v1/' + p, { method: o.method || 'GET', headers: h, body: o.body ? JSON.stringify(o.body) : undefined });
  for (const c of (r.headers.getSetCookie ? r.headers.getSetCookie() : [])) { const kv = c.split(';')[0]; if (kv.startsWith('yse_sid=')) cookie = kv; }
  let j = null; try { j = await r.json(); } catch {}
  return { s: r.status, j };
};
const PASS = 'Quartz-Orbit-9n!v';
const st = await call('auth/setup', { method: 'POST', body: { email: 'i@i.test', password: PASS, orgName: 'I', website: { name: 'I', baseUrl: 'https://i.test' } } });
const wid = st.j.website.id;
const l = await call('auth/login', { method: 'POST', body: { email: 'i@i.test', password: PASS } });
csrf = l.j.csrf;
await srv.store.put({ id: 'p1', websiteId: wid, url: '/p/', contentType: 'page', slug: 'p', content: 'x' }, { actor: 'seed' });
// Long enough (>= 150 words) for the distribution verdict to apply: a scored, applicable verdict
// is real evidence, whereas "not_applicable" would let a broken engine pass.
const text = [
  'PET bottles leave the line only after a wash, a rinse and a vision check, and each batch keeps a code that ties it back to the resin lot.',
  'Bottlers in Europe receive certified containers every week, and the paperwork travels with the pallet instead of following it by mail.',
  'Food grade PET bottles are stored away from sunlight, because heat shifts the wall thickness and the preform test then fails.',
  'Audits happen before each batch leaves the dock, and the auditor signs the sheet that the customer keeps for five years in the archive.',
  'Recycled PET bottles are blended with virgin resin only when the customer accepts the blend in writing before the order is confirmed.',
  'Every shipment carries a certificate that names the resin grade, the food grade PET bottles count and the destination port for the customs file.',
  'The plant runs three shifts, and the night shift repeats the same checks so a container never waits overnight without a signed sheet.',
  'Customers in Cairo and Alexandria collect their pallets at the loading bay, and the driver signs for the count before the gate closes.',
].join('\\n\\n');
const r = await call('websites/' + wid + '/pages/p1/analysis', { method: 'POST', body: { content: text, keyphrase: 'PET bottles', lang: 'en', title: 'PET bottles for export', description: 'Food-grade PET bottles with full traceability.' } });
const j = r.j || {};
console.log(JSON.stringify({
  status: r.s,
  error: j.error ? j.error.code : null,
  scores: j.scores || null,
  scoring: j.scoring ? { source: j.scoring.source, note: j.scoring.note, legacyContributions: j.scoring.legacyContributions } : null,
  distribution: j.distribution ? { engine: j.distribution.engine, applicable: j.distribution.applicable, state: j.distribution.state, score: j.distribution.score } : null,
  checks: j.checks ? Object.fromEntries(Object.keys(j.checks).map((k) => [k, (j.checks[k] || []).length])) : null,
  ids: j.checks && j.checks.seo ? j.checks.seo.map((c) => c.id) : [],
  notes: j.notes || null,
  keyphrases: Array.isArray(j.keyphrases) ? j.keyphrases.length : null,
  contentAssessments: Array.isArray(j.contentAssessments) ? j.contentAssessments.length : null,
}));
try { srv.server.close(); if (srv.store.close) await srv.store.close(); } catch {}
`;

/** Import the public entrypoint and the independent analyser directly. */
const PUBLIC_PROBE = `
import { createRequire } from 'node:module';
const require = createRequire(${JSON.stringify(pathToFileURL(path.join(root, 'package.json')).href)});
const cacheHits = () => Object.keys(require.cache).filter((k) => /[\\\\/]yoastseo[\\\\/]/.test(k)).length;
const core = await import('@youst/core');
const out = { afterImport: cacheHits(), exports: Object.keys(core).length };
out.readFields = core.readFields('<html><head><title>From markup</title></head></html>').title;
out.patch = core.patchHtml('<html><head><title>old</title></head><body></body></html>', { title: 'New title' }).html.includes('<title>New title</title>');
out.hint = typeof core.analysisHint('keyphraseDistribution', 'en');
const res = await core.analyzeIndependent({
  content: 'Bottlers in Europe receive certified containers every week. Audits happen before each batch leaves. Traceability follows the goods to the dock.',
  keyphrase: 'PET bottles', title: 'PET bottles for export', description: 'Food-grade PET bottles with full traceability.', lang: 'en',
});
out.independent = { engine: res.engine, source: res.scoring.source, seo: res.scores.seo, readability: res.scores.readability, seoChecks: res.checks.seo.length, readChecks: res.checks.readability.length, distribution: res.distribution.engine };
try { core.analyzePage('<html><body><p>text</p></body></html>'); out.legacy = 'loaded'; }
catch (e) { out.legacy = e.code || e.message; }
out.afterLegacyCall = cacheHits();
console.log(JSON.stringify(out));
`;

/** Run the CLI's own `analyze` command on a throwaway site and read back what it stored. */
const CLI_PROBE = `
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { main } = await import(${url('packages/youst-cli/src/index.mjs')});
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-indep-'));
const SITE = path.join(W, 'out');
const STORE = path.join(W, 'data');
const paras = [
  'PET bottles leave the line only after a wash, a rinse and a vision check, and each batch keeps a code that ties it back to the resin lot.',
  'Bottlers in Europe receive certified containers every week, and the paperwork travels with the pallet instead of following it by mail.',
  'Food grade PET bottles are stored away from sunlight, because heat shifts the wall thickness and the preform test then fails.',
  'Audits happen before each batch leaves the dock, and the auditor signs the sheet that the customer keeps for five years in the archive.',
  'Recycled PET bottles are blended with virgin resin only when the customer accepts the blend in writing before the order is confirmed.',
  'Every shipment carries a certificate that names the resin grade, the food grade PET bottles count and the destination port for the customs file.',
  'The plant runs three shifts, and the night shift repeats the same checks so a container never waits overnight without a signed sheet.',
  'Customers in Cairo and Alexandria collect their pallets at the loading bay, and the driver signs for the count before the gate closes.',
];
fs.mkdirSync(path.join(SITE, 'p'), { recursive: true });
fs.writeFileSync(path.join(SITE, 'p', 'index.html'),
  '<!DOCTYPE html><html lang="en"><head><title>PET bottles for export</title>'
  + '<meta name="description" content="Food-grade PET bottles with full traceability."></head>'
  + '<body><h1>PET bottles for export</h1><p>' + paras.join('</p><p>') + '</p></body></html>');
await main(['init', '--site', SITE, '--store', STORE, '--base', 'https://cli.test']);
await main(['set', '--store', STORE, '--page', '/p/', '--keyphrase', 'PET bottles']);
const code = await main(['analyze', '--site', SITE, '--store', STORE]);
const dump = JSON.parse(fs.readFileSync(path.join(STORE, 'youst-seo.json'), 'utf8'));
const rec = Object.values(dump.pages).find((p) => p.url === '/p/');
const a = (rec && rec.analysis) || {};
console.log(JSON.stringify({
  code,
  engine: a.engine,
  source: a.scoring && a.scoring.source,
  legacyContributions: a.scoring && a.scoring.legacyContributions,
  seoScore: a.scores && a.scores.seo,
  readScore: a.scores && a.scores.readability,
  seo: (a.seo || []).length,
  readability: (a.readability || []).length,
  dist: a.distribution && a.distribution.engine,
  words: a.words,
}));
`;

/* ------------------------------------------------------------------ runner */
const parse = (out) => {
  const line = out.trim().split('\n').filter((l) => l.trim().startsWith('{')).pop();
  return JSON.parse(line);
};
const run = (args, { env = process.env } = {}) =>
  parse(execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8', env, maxBuffer: 32 * 1024 * 1024 }));

const apiWithHooks = () => run(['--import', pathToFileURL(hooks).href, '--input-type=module', '-e', API_PROBE]);
const apiBare = (env) => run(['--input-type=module', '-e', API_PROBE], { env: { ...process.env, ...env } });

/** Every independent answer must look independent — values, not just a status code. */
function assertIndependent(res, label) {
  assert.equal(res.status, 200, label + ': analysis must answer → ' + JSON.stringify(res).slice(0, 300));
  assert.equal(res.scoring && res.scoring.source, 'rust-score', label + ': scores must come from rust-score');
  assert.equal(res.scoring.legacyContributions, false, label + ': legacy checks must not contribute');
  assert.equal(res.distribution && res.distribution.engine, 'rust-wasm', label + ': distribution must come from the wasm engine');
  assert.ok(res.distribution.applicable, label + ': a keyphrase is present, so the verdict applies');
  for (const k of ['seo', 'readability']) {
    const s = res.scores[k];
    assert.equal(typeof s.score, 'number', label + ': ' + k + ' score must be a number, got ' + JSON.stringify(s));
    assert.ok(s.score >= 0 && s.score <= 100, label + ': ' + k + ' score in 0..100, got ' + s.score);
    assert.equal(s.source, 'rust-score', label + ': ' + k + ' score source');
  }
  assert.ok(res.checks.seo >= 9, label + ': seo checks populated, got ' + res.checks.seo);
  assert.ok(res.checks.readability >= 1, label + ': readability checks populated, got ' + res.checks.readability);
  // The distribution verdict is delivered once, as `distribution` — never again as a check row.
  assert.ok(!res.ids.includes('keyphraseDistribution'), label + ': the distribution verdict must not repeat inside checks');
  assert.ok(res.keyphrases >= 1, label + ': the keyphrase group is populated');
  assert.ok(res.contentAssessments >= 9, label + ': the content rows are populated');
  assert.ok((res.notes || []).includes('independent-engine'), label + ': the answer says which engine produced it');
}

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

/* 0 — the block itself must be real: an inert hook would make every check below vacuous */
ok('the blocking hook refuses yoastseo for CommonJS require and for ESM import', () => {
  const raw = (args) => execFileSync(process.execPath, ['--import', pathToFileURL(hooks).href, ...args], { cwd: root, encoding: 'utf8' }).trim();
  const cjs = raw(['-e', "try { require('yoastseo'); console.log('RESOLVED'); } catch (e) { console.log('BLOCKED ' + e.code); }"]);
  assert.equal(cjs, 'BLOCKED BLOCKED_LEGACY_IMPORT', 'CommonJS require must be refused, got: ' + cjs);
  const esm = raw(['--input-type=module', '-e', "try { await import('yoastseo'); console.log('RESOLVED'); } catch (e) { console.log('BLOCKED ' + e.code); }"]);
  assert.equal(esm, 'BLOCKED BLOCKED_LEGACY_IMPORT', 'ESM import must be refused, got: ' + esm);
});

/* 1 — ESM + CommonJS resolution blocked by hooks */
ok('API analysis returns independent values with yoastseo blocked at resolution', () => {
  assertIndependent(apiWithHooks(), 'hooks');
});

/* 2 — package physically absent */
// Recover from an interrupted earlier run that left the package parked.
if (!fs.existsSync(PKG) && fs.existsSync(PARKED)) fs.renameSync(PARKED, PKG);
let parked = false;
if (fs.existsSync(PKG)) { fs.renameSync(PKG, PARKED); parked = true; }
try {
  ok('API analysis returns independent values with node_modules/yoastseo renamed away', () => {
    assertIndependent(apiBare(), 'absent');
  });

  /* 3 — public entrypoint: lazy, and the independent analyser is real */
  ok('importing @youst/core loads no yoastseo; analyzePage is what loads it', () => {
    // Run with the package present so the cache count is meaningful, not vacuous.
    fs.renameSync(PARKED, PKG);
    try {
      const res = run(['--input-type=module', '-e', PUBLIC_PROBE]);
      assert.equal(res.afterImport, 0, '@youst/core must not require yoastseo at import time, loaded ' + res.afterImport + ' module(s)');
      assert.equal(res.legacy, 'loaded', 'analyzePage must still work when the package is installed');
      assert.ok(res.afterLegacyCall > 0, 'analyzePage must be the call that loads the legacy engine');
      assert.equal(res.readFields, 'From markup', 'readFields must keep working');
      assert.equal(res.patch, true, 'patchHtml must keep working');
      assert.equal(res.hint, 'string', 'analysisHint must keep working');
      assert.equal(res.independent.engine, 'rust-wasm');
      assert.equal(res.independent.source, 'rust-score');
      assert.ok(res.independent.seo >= 0 && res.independent.seo <= 100, 'seo score in 0..100: ' + res.independent.seo);
      assert.ok(res.independent.seoChecks >= 9 && res.independent.readChecks >= 1, 'public analyzer returns populated checks');
    } finally { fs.renameSync(PKG, PARKED); }
  });

  ok('with yoastseo absent the public entrypoint imports and analyses, and analyzePage fails loudly', () => {
    const res = run(['--import', pathToFileURL(hooks).href, '--input-type=module', '-e', PUBLIC_PROBE]);
    assert.equal(res.afterImport, 0, 'no yoastseo may be loaded');
    assert.equal(res.legacy, 'BLOCKED_LEGACY_IMPORT', 'analyzePage must not invent a result without the package, got ' + res.legacy);
    assert.equal(res.independent.engine, 'rust-wasm');
    assert.equal(res.independent.source, 'rust-score');
    assert.ok(res.independent.seoChecks >= 9, 'checks populated without yoastseo');
  });

  /* 4a — the legacy path has no fallback: it fails with the real resolution error */
  ok('YOUST_LEGACY_ENGINE=1 fails with MODULE_NOT_FOUND when yoastseo is absent (no silent fallback)', () => {
    const res = apiBare({ YOUST_LEGACY_ENGINE: '1' });
    assert.equal(res.status, 500, 'the legacy switch must fail, not answer: ' + JSON.stringify(res).slice(0, 300));
    assert.equal(res.error, 'MODULE_NOT_FOUND', 'the failure must be the missing dependency, got ' + res.error);
  });

  /* 4c — why the earlier run "still answered": the env object never reaches process.env */
  ok('startServer({ env }) does not set process.env, so a switch passed that way is inert', () => {
    assertIndependent(apiBare({ PROBE_ENV_LEGACY: '1' }), 'env-object-only');
  });
} finally {
  if (parked && fs.existsSync(PARKED)) fs.renameSync(PARKED, PKG);
}

/* 4b — with the package present the legacy branch really is a different engine */
ok('with yoastseo present, YOUST_LEGACY_ENGINE=1 answers from the legacy engine (comparison only)', () => {
  const res = apiBare({ YOUST_LEGACY_ENGINE: '1' });
  assert.equal(res.status, 200, JSON.stringify(res).slice(0, 300));
  assert.ok(res.checks && res.checks.seo > 9, 'the legacy collection is larger than the independent one: ' + JSON.stringify(res).slice(0, 400));
  assert.match(String(res.scoring && res.scoring.note), /Legacy checks/i, 'the legacy answer must say the checks are legacy');
  assert.ok(!(res.notes || []).includes('independent-engine'), 'the legacy answer must not claim to be the independent engine');
});

/* 5 — the CLI analyses with the independent engine, with yoastseo blocked at resolution */
ok('youst analyze stores a rust-wasm analysis and needs no yoastseo to do it', () => {
  const res = parse(execFileSync(process.execPath, ['--import', pathToFileURL(hooks).href, '--input-type=module', '-e', CLI_PROBE], {
    cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  }));
  assert.equal(res.code, 0, 'analyze must succeed: ' + JSON.stringify(res));
  assert.equal(res.engine, 'rust-wasm', 'the stored analysis must name the independent engine');
  assert.equal(res.source, 'rust-score', 'the stored scores must come from rust-score');
  assert.equal(res.legacyContributions, false, 'no legacy check may contribute to the stored score');
  assert.ok(res.seoScore >= 0 && res.seoScore <= 100, 'stored seo score in 0..100: ' + res.seoScore);
  assert.ok(res.seo >= 9, 'stored seo checks populated: ' + res.seo);
  assert.ok(res.readability >= 1, 'stored readability checks populated: ' + res.readability);
  assert.equal(res.dist, 'rust-wasm', 'the stored distribution came from the wasm engine');
  assert.ok(res.words >= 150, 'the stored analysis counted the page, got ' + res.words);
});

console.log('\nALL ' + n + ' INDEPENDENT RUNTIME CHECKS PASSED');
