#!/usr/bin/env node
/**
 * The independent engine is the ONLY analysis path — proven, not asserted.
 *
 * This suite used to prove that the vendor engine was unreachable in the product's default path
 * while remaining available behind a switch. The switch and the package are both gone now, so the
 * claims inverted: `yoastseo` must not exist anywhere — not in the dependency tree, not in the
 * lockfile, not on disk, not in a source file, not behind an environment variable — and the one
 * analyser must still answer with real values in every one of those worlds.
 *
 * Every probe runs in a fresh process, because module resolution happens once per process. Where a
 * resolution hook is used it is real: `--import tests/helpers/block-yoast-hooks.mjs` refuses the
 * specifier for CommonJS `require` and for ESM `import` alike, and probe 0 shows the refusal working
 * so that nothing below is vacuous.
 *
 * What is pinned:
 *   1. the package is absent from package.json (root and @rankmadar/core), from package-lock.json, from
 *      node_modules, and from every source file that could execute it;
 *   2. the API answers with independent VALUES (not merely HTTP 200) when the specifier is blocked;
 *   3. the same API answers identically with no hooks at all — no resolver trick is keeping it alive;
 *   4. RANKMADAR_LEGACY_ENGINE=1 changes nothing: the switch that used to select the vendor engine is
 *      gone, so the same input gives byte-identical output and no answer claims a legacy source;
 *   5. `@rankmadar/core` exports no `analyzePage`/`loadLegacyEngine` and loads no vendor module;
 *   6. the CLI's own `analyze` stores a rust-wasm analysis, with the runtime that produced it named.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hooks = path.join(root, 'tests/helpers/block-yoast-hooks.mjs');
const PKG = path.join(root, 'node_modules/yoastseo');
const __file = fileURLToPath(import.meta.url);
const url = (rel) => JSON.stringify(pathToFileURL(path.join(root, rel)).href);

/* ------------------------------------------------------------------ probes */

/** Start a server, log in, analyse one page, print the answer as one JSON line. */
const API_PROBE = `
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { startServer } = await import(${url('server/m2.mjs')});
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'indep-'));
const env = { ...process.env, RANKMADAR_DATA: path.join(W, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' };
const srv = await startServer({ env });
let cookie = '', csrf = '';
const call = async (p, o = {}) => {
  const h = {}; if (cookie) h.cookie = cookie;
  if (csrf && o.method && o.method !== 'GET') h['x-csrf-token'] = csrf;
  if (o.body) h['content-type'] = 'application/json';
  const r = await fetch(srv.url + '/api/v1/' + p, { method: o.method || 'GET', headers: h, body: o.body ? JSON.stringify(o.body) : undefined });
  for (const c of (r.headers.getSetCookie ? r.headers.getSetCookie() : [])) { const kv = c.split(';')[0]; if (kv.startsWith('rm_sid=')) cookie = kv; }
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
].join(String.fromCharCode(10, 10));   // two newlines: one per paragraph, no escapes to nest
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
  texts: j.checks && j.checks.seo ? j.checks.seo.map((c) => c.text) : [],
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
const core = await import('@rankmadar/core');
const out = {
  afterImport: cacheHits(),
  exports: Object.keys(core).length,
  legacyExports: ['analyzePage', 'analyzePageAsync', 'loadLegacyEngine', 'loadLegacyEngineAsync'].filter((k) => k in core),
};
out.readFields = core.readFields('<html><head><title>From markup</title></head></html>').title;
out.patch = core.patchHtml('<html><head><title>old</title></head><body></body></html>', { title: 'New title' }).html.includes('<title>New title</title>');
out.hint = typeof core.analysisHint('keyphraseDistribution', 'en');
const res = await core.analyzeIndependent({
  content: 'Bottlers in Europe receive certified containers every week. Audits happen before each batch leaves. Traceability follows the goods to the dock.',
  keyphrase: 'PET bottles', title: 'PET bottles for export', description: 'Food-grade PET bottles with full traceability.', lang: 'en',
});
out.independent = { engine: res.engine, source: res.scoring.source, seo: res.scores.seo, readability: res.scores.readability, seoChecks: res.checks.seo.length, readChecks: res.checks.readability.length, distribution: res.distribution.engine };
// The removed path must be absent, and calling it must fail instead of returning an empty
// assessment list.
out.legacy = typeof core.analyzePage;
try { core.analyzePage('<html><body><p>text</p></body></html>'); out.legacyCall = 'returned'; }
catch (e) { out.legacyCall = (e.code || e.name || 'Error') + ': ' + String(e.message).slice(0, 60); }
out.afterLegacyCall = cacheHits();
console.log(JSON.stringify(out));
`;

/** Run the CLI's own `analyze` command on a throwaway site and read back what it stored. */
const CLI_PROBE = `
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { main } = await import(${url('packages/rankmadar-cli/src/index.mjs')});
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
const dump = JSON.parse(fs.readFileSync(path.join(STORE, 'rankmadar-seo.json'), 'utf8'));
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
const apiBare = (env = {}) => run(['--input-type=module', '-e', API_PROBE], { env: { ...process.env, ...env } });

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
  assert.ok(res.texts.length === res.ids.length && res.texts.every((t) => typeof t === 'string' && t.trim()), label + ': every row carries its text');
}

/* Source files that could execute the vendor package. Docs and notices are deliberately excluded:
 * they keep the historical mentions, and a comment cannot require() anything. */
const SOURCE_GLOBS = /\.(mjs|cjs|js|jsx|ts|tsx)$/;
const SKIP_DIRS = new Set(['node_modules', '.git', 'reports', 'artifacts', 'docs', 'dist', 'proof', 'app']);
function sourceFiles(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (SKIP_DIRS.has(e.name)) continue; sourceFiles(path.join(dir, e.name), acc); }
    else if (SOURCE_GLOBS.test(e.name)) acc.push(path.join(dir, e.name));
  }
  return acc;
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

/* 1 — the dependency is gone from every declaration */
ok('no package.json declares yoastseo, and the lockfile does not contain it', () => {
  const manifests = ['package.json', 'packages/rankmadar-core/package.json'];
  for (const rel of manifests) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      assert.equal(Object.prototype.hasOwnProperty.call(pkg[field] || {}, 'yoastseo'), false, rel + ' still declares it in ' + field);
    }
  }
  const lock = fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8');
  assert.equal(/yoastseo/.test(lock), false, 'package-lock.json still knows the package');
  assert.equal(fs.existsSync(PKG), false, 'node_modules/yoastseo exists — the tree was not reinstalled clean');
});

ok('no source file can execute yoastseo', () => {
  const offenders = [];
  for (const dir of ['engine', 'server', 'cli', 'lib', 'scripts', 'packages', 'tests']) {
    for (const file of sourceFiles(path.join(root, dir))) {
      const text = fs.readFileSync(file, 'utf8');
      // The test helpers name the specifier on purpose (they refuse to resolve it), and so does
      // this file: it must be able to prove the refusal, which means spelling the specifier.
      if (/tests[\\/]helpers[\\/]block-yoast/.test(file)) continue;
      if (path.resolve(file) === path.resolve(__file)) continue;
      if (/(require\(|from\s+|import\()\s*['"]yoastseo(\/|['"])/.test(text)) offenders.push(path.relative(root, file));
    }
  }
  assert.deepEqual(offenders, [], 'files that resolve the vendor package: ' + offenders.join(', '));
});

/* 2 — resolution blocked, API still answers with values */
ok('API analysis returns independent values with yoastseo blocked at resolution', () => {
  assertIndependent(apiWithHooks(), 'hooks');
});

/* 3 — no hooks at all: the same answer, so no resolver trick is keeping it alive */
ok('API analysis returns independent values in a plain process, with no hooks', () => {
  const clean = apiBare();
  assertIndependent(clean, 'plain');
  assert.deepEqual(clean.scores, apiWithHooks().scores, 'the blocked and unblocked runs must agree');
});

/* 4 — the switch that used to select the vendor engine is gone: it changes nothing */
ok('RANKMADAR_LEGACY_ENGINE=1 no longer selects anything — the answer is byte-identical', () => {
  const plain = apiBare();
  const flagged = apiBare({ RANKMADAR_LEGACY_ENGINE: '1' });
  assertIndependent(flagged, 'legacy-switch');
  assert.deepEqual(flagged.scores, plain.scores, 'the switch must not change a score');
  assert.deepEqual(flagged.ids, plain.ids, 'the switch must not change the collection');
  assert.equal(flagged.scoring.note, plain.scoring.note, 'the switch must not change the scoring note');
  assert.doesNotMatch(String(flagged.scoring.note), /legacy checks are still computed/i, 'no answer may claim legacy contributions');
});

/* 5 — the public entrypoint: one analyser, and the removed path fails loudly */
ok('@rankmadar/core exports no legacy analyser and loads no vendor module', () => {
  const res = run(['--input-type=module', '-e', PUBLIC_PROBE]);
  assert.equal(res.afterImport, 0, '@rankmadar/core must load no yoastseo module, loaded ' + res.afterImport);
  assert.deepEqual(res.legacyExports, [], 'these exports must be gone: ' + res.legacyExports.join(', '));
  assert.equal(res.legacy, 'undefined', 'analyzePage must not be exported at all, got ' + res.legacy);
  assert.match(res.legacyCall, /not a function|ERR_MODULE_NOT_FOUND/, 'calling the removed path must fail: ' + res.legacyCall);
  assert.equal(res.afterLegacyCall, 0, 'nothing may be loaded when the removed path is called');
  assert.equal(res.readFields, 'From markup', 'readFields must keep working');
  assert.equal(res.patch, true, 'patchHtml must keep working');
  assert.equal(res.hint, 'string', 'analysisHint must keep working');
  assert.equal(res.independent.engine, 'rust-wasm');
  assert.equal(res.independent.source, 'rust-score');
  assert.ok(res.independent.seo >= 0 && res.independent.seo <= 100, 'seo score in 0..100: ' + res.independent.seo);
  assert.ok(res.independent.seoChecks >= 9 && res.independent.readChecks >= 1, 'public analyzer returns populated checks');
});

/* 6 — the CLI stores the independent analysis */
ok('rankmadar analyze stores a rust-wasm analysis and needs no yoastseo to do it', () => {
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
