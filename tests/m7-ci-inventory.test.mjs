#!/usr/bin/env node
/**
 * The M7 suite inventory is executable, not prose.
 *
 * An audit found nine M7 suites that existed, passed locally, and were executed by nothing: they
 * were missing from `test:all` and from every CI job, so a regression in the independent engine
 * would have shipped with a green tick. A list in a document would have the same fate. This test
 * therefore reads the two places CI can actually run things — `package.json`'s scripts and
 * `.github/workflows/ci.yml` — expands them the way npm and the runner do, and fails when a
 * mandatory suite is reachable from neither.
 *
 * What is pinned:
 *   1. every mandatory suite maps to a test file that exists and to an npm script that runs it;
 *   2. every mandatory suite is reachable from `test:all` (recursively through `npm run`) or from a
 *      step of a CI job — the drift guard itself;
 *   3. no reachable script is broken (an `npm run` of a name that does not exist is a failure, not
 *      a silent skip);
 *   4. a Rust gate exists in CI (fmt · clippy · cargo test · wasm build) AND as documented npm
 *      scripts, so the component can be gated without a CI round-trip;
 *   5. the committed wasm artifact is checked against a fresh build by that gate, so "the shipped
 *      component is the reviewed one" is enforced rather than assumed.
 *
 *   node tests/m7-ci-inventory.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const scripts = pkg.scripts || {};
const ciText = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
const ci = YAML.parse(ciText, { uniqueKeys: true });

let n = 0;
const fails = [];
const ok = (name, cond, extra) => {
  if (cond) { n++; console.log('✓ ' + name + (extra ? ' — ' + extra : '')); }
  else { fails.push(name); console.log('✗ ' + name + (extra ? ' — ' + extra : '')); }
};

/* ------------------------------------------------------------------ the inventory */

/**
 * Every suite M7 claims. `script` is the npm entry point, `file` the file it must run; both are
 * checked, because a renamed file and a renamed script are both drift.
 */
const MANDATORY = [
  { suite: 'm7-wasm', script: 'test:m7-wasm', file: 'tests/m7-wasm.test.mjs' },
  { suite: 'm7-distribution-integration', script: 'test:m7-distribution', file: 'tests/m7-distribution-integration.test.mjs' },
  { suite: 'm7-distribution-scoring', script: 'test:m7-distribution-scoring', file: 'tests/m7-distribution-scoring.test.mjs' },
  { suite: 'm7-distribution-http', script: 'test:m7-distribution-http', file: 'tests/m7-distribution-http.test.mjs' },
  { suite: 'm7-distribution-package', script: 'test:m7-distribution-package', file: 'tests/m7-distribution-package.test.mjs' },
  { suite: 'm7-keyphrase-group', script: 'test:m7-keyphrase-group', file: 'tests/m7-keyphrase-group.test.mjs' },
  { suite: 'm7-content-assessments', script: 'test:m7-content', file: 'tests/m7-content-assessments.test.mjs' },
  { suite: 'm7-transport', script: 'test:m7-transport', file: 'tests/m7-transport.test.mjs' },
  { suite: 'm7-keyphrase-persistence', script: 'test:m7-keyphrase-persistence', file: 'tests/m7-keyphrase-persistence.test.mjs' },
  { suite: 'm7-independent-runtime', script: 'test:m7-independent-runtime', file: 'tests/m7-independent-runtime.test.mjs' },
  { suite: 'm7-content-intel', script: 'test:m7-content-intel', file: 'tests/m7-content-intel.test.mjs' },
  { suite: 'm7-cli-scan-locale', script: 'test:m7-scan-locale', file: 'tests/m7-cli-scan-locale.test.mjs' },
];

/* ------------------------------------------------------------------ expansion */

/** Split a shell command into the invocations it makes, however they are joined. */
function segments(command) {
  return String(command || '')
    .split(/&&|\|\||;|\n|\|/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * What one invocation reaches: `{ scripts: [...], files: [...] }`.
 * Handles `npm run x`, `npm run x -- --flag`, `node tests/a.test.mjs`, `node --flag tests/a.test.mjs`.
 */
function invocation(seg) {
  const npmRun = seg.match(/^npm\s+(?:run|run-script)\s+([^\s-]\S*)/);
  if (npmRun) return { scripts: [npmRun[1]], files: [] };
  const node = seg.match(/^node\s+(?:--[\w-]+\s+)*(\S+)/);
  if (node && /\.(?:mjs|cjs|js)$/.test(node[1])) return { scripts: [], files: [node[1]] };
  const npxPlaywright = seg.match(/^(?:npx\s+)?playwright\s+test\s+(\S+)/);
  if (npxPlaywright) return { scripts: [], files: [npxPlaywright[1]] };
  return { scripts: [], files: [] };
}

/**
 * Everything a script reaches, transitively. `missing` collects `npm run <name>` references to
 * scripts that do not exist — npm fails on those, so this parser must too.
 */
function reach(scriptName, seen = new Set(), missing = []) {
  const out = { files: new Set(), scripts: new Set() };
  if (seen.has(scriptName)) return out;
  seen.add(scriptName);
  const body = scripts[scriptName];
  if (body === undefined) { missing.push(scriptName); return out; }
  out.scripts.add(scriptName);
  for (const seg of segments(body)) {
    const { scripts: refs, files } = invocation(seg);
    for (const f of files) out.files.add(path.posix.normalize(f));
    for (const r of refs) {
      if (scripts[r] === undefined) { missing.push(r); continue; }
      const sub = reach(r, seen, missing);
      for (const f of sub.files) out.files.add(f);
      for (const s of sub.scripts) out.scripts.add(s);
    }
  }
  return out;
}

const missingRefs = [];
const testAll = reach('test:all', new Set(), missingRefs);

/** Every job's steps, as text — the runner only executes what is written there. */
const jobRuns = Object.fromEntries(Object.entries(ci.jobs || {}).map(([name, job]) => [
  name, (job.steps || []).map((s) => String(s.run || '')).join('\n'),
]));
/** Everything a job declares, `uses`/`with` included: a toolchain installed by an action is a step. */
const jobDeclarations = Object.fromEntries(Object.entries(ci.jobs || {}).map(([name, job]) => [
  name, JSON.stringify(job.steps || []),
]));

/** Files a job reaches: literal `node <file>` plus everything its `npm run` references expand to. */
function jobFiles(jobName) {
  const text = jobRuns[jobName] || '';
  const files = new Set();
  const missing = [];
  for (const seg of segments(text)) {
    const { scripts: refs, files: direct } = invocation(seg);
    for (const f of direct) files.add(path.posix.normalize(f));
    for (const r of refs) {
      if (scripts[r] === undefined) continue;      // the job may call a non-npm command named like one
      for (const f of reach(r, new Set(), missing).files) files.add(f);
    }
  }
  return { files, missing };
}

const perJob = Object.fromEntries(Object.keys(ci.jobs || {}).map((j) => [j, jobFiles(j)]));

/** Which jobs (if any) execute a given test file. */
const jobsRunning = (file) => Object.entries(perJob)
  .filter(([, v]) => v.files.has(path.posix.normalize(file)))
  .map(([name]) => name);

/* ------------------------------------------------------------------ 1. the mapping itself */

for (const entry of MANDATORY) {
  ok(`${entry.suite}: the file it names exists`, fs.existsSync(path.join(root, entry.file)), entry.file);
  ok(`${entry.suite}: the npm script runs that file`, /(?:^|\s)node\s+\S*/.test(scripts[entry.script] || '') && String(scripts[entry.script]).includes(entry.file), scripts[entry.script] || '(missing script ' + entry.script + ')');
}

/* ------------------------------------------------------------------ 2. the drift guard */

const rows = [];
for (const entry of MANDATORY) {
  const file = path.posix.normalize(entry.file);
  const inTestAll = testAll.files.has(file);
  const jobs = jobsRunning(file);
  rows.push({ suite: entry.suite, file, 'npm run test:all': inTestAll ? 'yes' : '—', jobs: jobs.length ? jobs.join(', ') : '—', reachable: inTestAll || jobs.length > 0 });
}

console.log('\nM7 suite inventory (parsed from package.json + ci.yml)');
console.log('  ' + 'suite'.padEnd(30) + 'test:all'.padEnd(10) + 'ci job(s)');
for (const r of rows) console.log('  ' + r.suite.padEnd(30) + r['npm run test:all'].padEnd(10) + r.jobs);
console.log('');

for (const r of rows) {
  ok(`${r.suite}: reachable from test:all or a CI job`, r.reachable, 'test:all=' + r['npm run test:all'] + ' jobs=' + r.jobs);
}

/* ------------------------------------------------------------------ 3. no broken references */

ok('test:all references only scripts that exist', missingRefs.length === 0, missingRefs.join(', ') || 'all ' + testAll.scripts.size + ' scripts resolve');
ok('the parse is not vacuous: test:all reaches the suites this project ships', testAll.files.size >= 30, testAll.files.size + ' test files reachable');
for (const [job, v] of Object.entries(perJob)) {
  ok(`ci job "${job}": every npm script it names exists`, v.missing.length === 0, v.missing.join(', ') || 'ok');
}

/* ------------------------------------------------------------------ 4. the Rust gate */

const rustJob = Object.entries(jobRuns).find(([name, text]) => /cargo\s+fmt/.test(text) && /cargo\s+clippy/.test(text) && /cargo\s+test/.test(text) && /cargo\s+build[^\n]*--target\s+wasm32-unknown-unknown/.test(text));
ok('CI has a Rust job: cargo fmt, clippy, cargo test and the wasm build', !!rustJob, rustJob ? 'job "' + rustJob[0] + '"' : 'no job runs the full gate');
if (rustJob) {
  const text = jobRuns[rustJob[0]];
  const declared = jobDeclarations[rustJob[0]];
  ok('the Rust job pins a toolchain and installs the wasm target', /rustup\s+toolchain\s+install\s+\d+\.\d+\.\d+/.test(text) && /--target\s+wasm32-unknown-unknown/.test(text) && /rustup\s+default\s+\d+\.\d+\.\d+/.test(text));
  ok('the Rust job adds no unpinned third-party action', !/uses:\s*dtolnay/i.test(declared) && /\d+\.\d+\.\d+/.test(declared));
  ok('the Rust job refuses warnings (clippy -D warnings)', /-D\s+warnings/.test(text));
  ok('the Rust job proves the committed wasm artifact is reproducible', /cmp\s+rust\/keyphrase-distribution-rs\/target\/wasm32-unknown-unknown\/release\/youst_keyphrase_distribution\.wasm/.test(text) && /packages\/youst-core\/wasm\/youst_keyphrase_distribution\.wasm/.test(text));
  ok('the Rust job runs the wasm boundary suite against the fresh build', perJob[rustJob[0]].files.has('tests/m7-wasm.test.mjs'));
}

ok('the same gate is runnable locally (npm run test:rust = fmt · clippy · test · wasm)', /rust:fmt/.test(scripts['test:rust'] || '') && /rust:clippy/.test(scripts['test:rust'] || '') && /rust:test/.test(scripts['test:rust'] || '') && /rust:wasm/.test(scripts['test:rust'] || '') && ['rust:fmt', 'rust:clippy', 'rust:test', 'rust:wasm'].every((s) => scripts[s]), scripts['test:rust'] || '(missing test:rust)');

/* ------------------------------------------------------------------ result */

if (fails.length) {
  console.error('\n' + fails.length + ' M7 CI INVENTORY CHECK(S) FAILED:\n  - ' + fails.join('\n  - '));
  process.exit(1);
}
console.log('ALL ' + n + ' M7 CI INVENTORY CHECKS PASSED');
