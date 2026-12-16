#!/usr/bin/env node
/**
 * The CI workflow is code: it must parse (no duplicate keys, no broken blocks) and it must
 * actually run the PostgreSQL acceptance steps it claims to run.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, '.github/workflows/rankmadar-ci.yml');
const text = fs.readFileSync(file, 'utf8');
const doc = YAML.parse(text, { uniqueKeys: true });   // duplicate keys are an error here

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

ok('the workflow parses with unique keys', () => {
  assert.ok(doc.jobs && Object.keys(doc.jobs).length >= 3, 'jobs: ' + Object.keys(doc.jobs));
});

ok('every step is either a run or a uses, and every run step is non-empty', () => {
  for (const [name, job] of Object.entries(doc.jobs)) {
    assert.ok(Array.isArray(job.steps), name + ' has no steps');
    job.steps.forEach((s, i) => {
      assert.ok(s.name || s.uses || s.run, name + ' step ' + i + ' has no name/uses/run');
      if ('run' in s) assert.ok(String(s.run).trim().length > 0, name + ' step ' + i + ' has an empty run');
      if ('env' in s) assert.equal(typeof s.env, 'object', name + ' step ' + i + ' env must be a mapping');
    });
  }
});

ok('the PostgreSQL job runs the acceptance suites this project claims', () => {
  const runs = doc.jobs.postgres.steps.map((s) => String(s.run || '')).join('\n');
  for (const cmd of ['m2-two-server.test.mjs', 'm5-apply-pg.test.mjs', 'm6-row18-pg.test.mjs']) {
    assert.ok(runs.includes(cmd), 'the postgres job must run ' + cmd);
  }
});

ok('if the row-18 matrix is wired, it carries both database URLs and the admin env', () => {
  const step = doc.jobs.postgres.steps.find((s) => String(s.run || '').includes('m6-row18-pg.test.mjs'));
  assert.ok(step, 'the row-18 PostgreSQL matrix must be wired');
  assert.ok(/DATABASE_URL="/.test(step.run), 'needs DATABASE_URL');
  assert.ok(/DATABASE_URL_RUNTIME="/.test(step.run), 'needs DATABASE_URL_RUNTIME');
  assert.ok(step.env && step.env.ADMIN_URL, 'needs ADMIN_URL in env');
});

console.log('\nALL ' + n + ' WORKFLOW CHECKS PASSED');
