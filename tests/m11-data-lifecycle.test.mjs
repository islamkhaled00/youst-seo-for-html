#!/usr/bin/env node
/**
 * M11 / S19-B — data lifecycle acceptance, executed, not described.
 *
 *   node tests/m11-data-lifecycle.test.mjs
 *
 * Everything here runs against real files and real exit codes, from the packages a customer
 * installs (fresh npm project outside the repository) and the release tooling in this checkout:
 *
 *   install        the installer writes .rankmadar/ and touches nothing of the customer's
 *   initialise     `rankmadar init` seeds a JSON store and a SQLite store from the built site
 *   upgrade        a pre-versioned store and a legacy export are migrated, incrementally
 *   backup         logical (`rankmadar export`) and physical (copy) backups, with digests
 *   restore        into a fresh, empty directory — JSON and SQLite must answer identically
 *   rollback       a revision is restored as a new revision, history is never rewritten
 *   uninstall      installer files removed, customer files byte-identical, data purged only on --purge
 *   readiness      store type + migration state, from the store and from a live HTTP probe
 *   postgres       exercised when a server is reachable, reported as CI-bound when it is not
 *
 * The customer's own source files are hashed before anything runs and re-checked after every step.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { buildRelease, REPO } from '../tools/release/build.mjs';
import { npmTry } from '../tools/release/npm.mjs';

const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m11-lifecycle-'));
const REPO_ROOT = path.resolve(REPO);
const outsideRepo = (p) => !(path.resolve(p) === REPO_ROOT || path.resolve(p).startsWith(REPO_ROOT + path.sep));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sha256File = (f) => sha256(fs.readFileSync(f));

const results = [];
const ciBound = [];
async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('  ✓ ' + name);
  } catch (e) {
    results.push({ name, ok: false, error: e });
    console.log('  ✗ ' + name + ' — ' + (e && e.message ? e.message.split('\n')[0] : e));
    if (process.env.RANKMADAR_TEST_VERBOSE) console.log(e.stack);
  }
}

function argv(name, dflt = null) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : dflt;
}

const write = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); };
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** Hash every file under `dir` (customer source), relative to it. */
function hashTree(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out[path.relative(dir, p).split(path.sep).join('/')] = sha256File(p);
    }
  };
  walk(dir);
  return out;
}

function diffHashes(before, after) {
  const changed = [];
  for (const [k, v] of Object.entries(before)) if (after[k] !== v) changed.push(k + (after[k] === undefined ? ' (deleted)' : ' (modified)'));
  for (const k of Object.keys(after)) if (before[k] === undefined) changed.push(k + ' (added)');
  return changed;
}

console.log('M11 / S19-B data lifecycle acceptance');
console.log('  repo    ' + REPO_ROOT);
console.log('  work    ' + W);
assert.ok(outsideRepo(W), 'the test work dir must be outside the repository');

/* ---------------------------------------------------------------- build + install */

let tarballDir = argv('tarballs', null);
if (!tarballDir) {
  const built = buildRelease({ outDir: path.join(W, 'dist'), manifestPath: path.join(W, 'MANIFEST.json'), checksumsPath: path.join(W, 'CHECKSUMS.txt'), log: () => {} });
  assert.equal(built.ok, true, 'the release must build cleanly before its lifecycle can be tested');
  tarballDir = path.join(W, 'dist');
}

const customer = path.join(W, 'customer');
write(path.join(customer, 'package.json'), JSON.stringify({ name: 'rankmadar-lifecycle-customer', version: '0.0.0', private: true }, null, 2) + '\n');
// Which tarballs does a customer install? Ask the release manifest instead of guessing from names.
// The old filter excluded every file whose name matched /rankmadar/ — written when the workspace was
// called youst-* — so after the rebrand it selected NOTHING, installed an empty tree, and every later
// step failed with a module-resolution error that had nothing to do with the real cause.
const manifestFile = [path.join(W, 'MANIFEST.json'), path.join(path.dirname(tarballDir), 'MANIFEST.json')]
  .find((f) => fs.existsSync(f));
assert.ok(manifestFile, 'no release manifest next to the tarballs: the installer cannot know what to install');
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
const absent = manifest.artifacts.filter((a) => !fs.existsSync(path.resolve(path.dirname(manifestFile), a.path)));
assert.deepEqual(absent.map((a) => a.path), [], 'the manifest lists artifacts that are not on disk');
const tarballs = manifest.artifacts.filter((a) => a.scope === 'workspace')
  .map((a) => path.resolve(path.dirname(manifestFile), a.path));
assert.ok(tarballs.length >= 12, 'the customer install needs every workspace package, got ' + tarballs.length);
assert.ok(tarballs.every((t) => !/rankmadar-\d/.test(path.basename(t)) || /rankmadar-[a-z-]+-\d/.test(path.basename(t))),
  'the root tarball must not be installed as a workspace dependency: ' + tarballs.join(', '));
const install = npmTry(['install', '--no-audit', '--no-fund', ...tarballs], { cwd: customer });
assert.equal(install.status, 0, 'installing the tarballs failed: ' + install.stderr.slice(-800));

const bin = (...p) => path.join(customer, 'node_modules', '@rankmadar', ...p);
// Regression: an empty selection used to slip through and produce a confusing loader error later.
for (const [pkg, file] of [['cli', 'bin/rankmadar.mjs'], ['installer', 'bin/rankmadar-install.mjs']]) {
  const target = path.join(customer, 'node_modules', '@rankmadar', pkg, file);
  assert.ok(fs.existsSync(target), 'the installed customer is missing @rankmadar/' + pkg + '/' + file);
}
assert.ok(fs.existsSync(path.join(customer, 'node_modules', '@rankmadar', 'core', 'wasm')), 'the installed customer is missing the wasm artifact');
const YOUST = bin('cli', 'bin', 'rankmadar.mjs');
const INSTALLER = bin('installer', 'bin', 'rankmadar-install.mjs');
const READY_TOOL = path.join(REPO_ROOT, 'tools', 'release', 'ready.mjs');

function run(args, { cwd = customer, env = process.env, timeout = 120000 } = {}) {
  const r = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout });
  return { status: r.status, stdout: String(r.stdout || ''), stderr: String(r.stderr || ''), error: r.error ? r.error.message : null };
}
const rankmadar = (args) => run([YOUST, ...args]);
const installer = (args) => run([INSTALLER, ...args]);

/* ---------------------------------------------------------------- the customer app */

const APP = path.join(W, 'app');
const SRC = path.join(APP, 'src');
const OUT = path.join(APP, 'out');
const FILLER = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the audit record travelling with the goods.';
const page = (title, kp) => '<!doctype html><html lang="en"><head><title>' + title + '</title>'
  + '<meta name="description" content="Food-grade PET bottles with full traceability."></head><body><main><h1>' + title + '</h1>'
  + Array.from({ length: 9 }, (_, i) => '<p>' + (i < 6 ? kp + ' ' : '') + FILLER + '</p>').join('\n') + '</main></body></html>';

write(path.join(APP, 'package.json'), JSON.stringify({ name: 'customer-site', version: '1.2.0', private: true, scripts: { build: 'echo build' } }, null, 2) + '\n');
write(path.join(APP, 'README.md'), '# Customer site\n\nOwned by the customer. The installer must never touch this file.\n');
write(path.join(SRC, 'index.html'), page('PET bottles export', 'PET bottles'));
write(path.join(SRC, 'products', 'index.html'), page('PET bottles catalogue', 'PET bottles'));
write(path.join(SRC, 'assets', 'site.css'), ':root{--ink:#111}\n');
write(path.join(OUT, 'index.html'), page('PET bottles export', 'PET bottles'));
write(path.join(OUT, 'products', 'index.html'), page('PET bottles catalogue', 'PET bottles'));

const customerBefore = hashTree(APP);
const sourceBefore = hashTree(SRC);

const DATA = path.join(APP, '.rankmadar', 'data');
const JSON_STORE = DATA;                                  // a directory → rankmadar-seo.json
const SQLITE_STORE = path.join(DATA, 'seo.db');
const BACKUPS = path.join(APP, 'backups');

let manifestAfterInstall = null;
let jsonPages = null;

/* ---------------------------------------------------------------- 1. install */

await step('installer applies additively and records every file it wrote', () => {
  const r = installer(['--root', APP, '--base', 'https://client.test', '--name', 'Customer', '--lang', 'en', '--apply', '--json']);
  assert.equal(r.status, 0, 'installer exited ' + r.status + ': ' + (r.stderr || r.stdout).slice(-500));
  const manifestPath = path.join(APP, '.rankmadar', 'manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'no .rankmadar/manifest.json');
  manifestAfterInstall = readJson(manifestPath);
  assert.ok(Object.keys(manifestAfterInstall.files).length >= 6, 'the manifest lists ' + Object.keys(manifestAfterInstall.files).length + ' files');
  assert.ok(fs.existsSync(path.join(APP, '.rankmadar', 'config.json')), 'no config.json');
  assert.ok(fs.existsSync(path.join(APP, '.rankmadar', 'editor.html')), 'no editor.html');
  assert.ok(fs.existsSync(path.join(APP, '.rankmadar', 'editor', 'editor.js')), 'no editor assets');
  assert.equal(readJson(path.join(APP, '.rankmadar', 'config.json')).baseUrl, 'https://client.test');
});

await step('the installer changed no customer file', () => {
  const changed = diffHashes(customerBefore, hashTree(APP)).filter((c) => !c.startsWith('.rankmadar/'));
  assert.deepEqual(changed, [], 'the installer touched: ' + changed.join(', '));
});

/* ---------------------------------------------------------------- 2. initialise */

const outBeforeAnalyze = hashTree(OUT);

await step('initialise a JSON store and seed the built pages', () => {
  const r = rankmadar(['init', '--site', OUT, '--store', JSON_STORE, '--base', 'https://client.test', '--locale', 'en']);
  assert.equal(r.status, 0, 'rankmadar init exited ' + r.status + ': ' + (r.stderr || r.stdout).slice(-500));
  const report = JSON.parse(r.stdout);
  assert.equal(report.pages, 2, 'seeded ' + report.pages + ' pages');
  const store = readJson(path.join(JSON_STORE, 'rankmadar-seo.json'));
  assert.equal(store.schemaVersion, 1);
  assert.equal(Object.keys(store.pages).length, 2);
  jsonPages = store.pages;
});

await step('initialise a SQLite store from the same site', () => {
  const r = rankmadar(['init', '--site', OUT, '--store', SQLITE_STORE, '--base', 'https://client.test', '--locale', 'en']);
  assert.equal(r.status, 0, 'rankmadar init (sqlite) exited ' + r.status + ': ' + (r.stderr || r.stdout).slice(-500));
  assert.ok(fs.existsSync(SQLITE_STORE), 'no sqlite file was created');
  assert.ok(fs.statSync(SQLITE_STORE).size > 0, 'the sqlite file is empty');
});

await step('analyze stores a rust-wasm analysis for every page, in both stores', () => {
  for (const [label, store] of [['json', JSON_STORE], ['sqlite', SQLITE_STORE]]) {
    const r = rankmadar(['analyze', '--site', OUT, '--store', store]);
    assert.equal(r.status, 0, label + ': rankmadar analyze exited ' + r.status + ': ' + (r.stderr || r.stdout).slice(-400));
    assert.match(r.stdout, /analyzed 2/, label + ': ' + r.stdout.split('\n')[0]);
  }
  const store = readJson(path.join(JSON_STORE, 'rankmadar-seo.json'));
  const recs = Object.values(store.pages);
  assert.equal(recs.length, 2);
  for (const rec of recs) {
    assert.ok(rec.analysis, 'page ' + rec.url + ' has no analysis');
    assert.equal(rec.analysis.engine, 'rust-wasm');
    assert.equal(rec.analysisStale, false);
  }
});

await step('the customer source and build output are still byte-identical after init + analyze', () => {
  assert.deepEqual(diffHashes(sourceBefore, hashTree(SRC)), [], 'the customer source changed');
  assert.deepEqual(diffHashes(outBeforeAnalyze, hashTree(OUT)), [], 'scan/analyze wrote into the build output');
});

/* ---------------------------------------------------------------- 3. upgrade an older store shape */

await step('a pre-versioned store is upgraded in place without losing its data', () => {
  const legacyStore = path.join(W, 'legacy', 'old-seo.json');
  write(legacyStore, JSON.stringify({
    schemaVersion: 0,
    version: 0,
    site: { id: 'site', name: 'Legacy', baseUrl: 'https://legacy.test', defaults: {}, templates: {} },
    pages: {
      'legacy-page-1': {
        id: 'legacy-page-1', url: '/index.html', slug: 'index', title: 'Legacy home title',
        description: 'Legacy description', keyphrase: 'legacy phrase', contentType: 'page',
        version: 1, createdAt: '2024-01-01T00:00:00.000Z', modifiedAt: '2024-01-01T00:00:00.000Z',
        states: { title: 'source' }, origin: 'legacy', analysis: null, analysisStale: true,
      },
    },
  }, null, 2));

  // Readiness must report the migration state, not a bare "ok".
  const before = run([READY_TOOL, '--store', legacyStore]);
  assert.equal(before.status, 1, 'readiness said ready for a store that predates the versioned shape');
  const beforeJson = JSON.parse(before.stdout);
  assert.equal(beforeJson.schema.state, 'needs-upgrade', JSON.stringify(beforeJson.schema));
  assert.equal(beforeJson.schema.onDisk, 0);
  assert.equal(beforeJson.schema.expected, 1);
  assert.equal(beforeJson.schema.migrations, 1);

  // A file that predates even the version field is named as a legacy shape, not silently upgraded.
  const shapeless = path.join(W, 'legacy', 'shapeless.json');
  write(shapeless, JSON.stringify({ pages: { a: { id: 'a', url: '/', title: 'x' } } }));
  const shapelessReady = run([READY_TOOL, '--store', shapeless]);
  assert.equal(shapelessReady.status, 1);
  assert.equal(JSON.parse(shapelessReady.stdout).schema.state, 'legacy-shape');

  const r = rankmadar(['set', '--page', '/index.html', '--title', 'Set by the new release', '--store', legacyStore]);
  assert.equal(r.status, 0, 'rankmadar set exited ' + r.status + ': ' + (r.stderr || r.stdout).slice(-400));

  const after = readJson(legacyStore);
  assert.equal(after.schemaVersion, 1, 'the store still records version ' + after.schemaVersion);
  const rec = Object.values(after.pages)[0];
  assert.equal(rec.title, 'Set by the new release');
  assert.equal(rec.description, 'Legacy description', 'the upgrade dropped a field it did not know about');
  assert.ok(Array.isArray(after.revisions) && after.revisions.length >= 1, 'the upgrade wrote no revision');
  assert.equal(rec.analysisStale, true, 'stale analysis must stay marked stale');

  const ready = run([READY_TOOL, '--store', legacyStore]);
  assert.equal(ready.status, 0, 'the upgraded store is not ready: ' + ready.stdout.slice(0, 300));
  assert.equal(JSON.parse(ready.stdout).schema.state, 'current');
});

await step('a legacy export (unversioned pages array) is migrated with a reported outcome', () => {
  const legacyExport = path.join(W, 'legacy', 'legacy-export.json');
  write(legacyExport, JSON.stringify({
    pages: [
      { url: '/index.html', slug: 'index', title: 'Exported home', description: 'Exported description', keyphrase: 'exported phrase' },
      { url: '/products/index.html', slug: 'products', title: 'Exported catalogue', description: 'Catalogue description', keyphrase: 'exported phrase' },
    ],
  }, null, 2));
  const target = path.join(W, 'legacy', 'migrated');
  const r = rankmadar(['init', '--site', OUT, '--store', target, '--from', legacyExport, '--base', 'https://client.test']);
  assert.equal(r.status, 0, 'rankmadar init --from exited ' + r.status + ': ' + (r.stderr || r.stdout).slice(-500));
  assert.match(r.stdout, /migrated: 2/, 'migration report: ' + r.stdout.slice(0, 200));
  const store = readJson(path.join(target, 'rankmadar-seo.json'));
  const titles = Object.values(store.pages).map((p) => p.title).filter(Boolean).sort();
  assert.deepEqual(titles, ['Exported catalogue', 'Exported home'], 'titles after migration: ' + titles.join(', '));
});

/* ---------------------------------------------------------------- 4. backup */

await step('logical backup: `rankmadar export` writes a complete, reloadable dump', () => {
  fs.mkdirSync(BACKUPS, { recursive: true });
  for (const [label, store, file] of [
    ['json', JSON_STORE, path.join(BACKUPS, 'json-backup.json')],
    ['sqlite', SQLITE_STORE, path.join(BACKUPS, 'sqlite-backup.json')],
  ]) {
    const r = rankmadar(['export', '--store', store, '--file', file]);
    assert.equal(r.status, 0, label + ': rankmadar export exited ' + r.status + ': ' + (r.stderr || r.stdout).slice(-400));
    assert.ok(fs.existsSync(file), label + ': no backup file');
    const dump = readJson(file);
    assert.equal(dump.schemaVersion, 1);
    assert.equal(Object.keys(dump.pages).length, 2, label + ': backup holds ' + Object.keys(dump.pages).length + ' pages');
    assert.ok(Object.values(dump.pages).every((p) => p.analysis && p.analysis.engine === 'rust-wasm'), label + ': the backup lost the analyses');
    assert.ok(fs.statSync(file).size > 1000, label + ': the backup is too small to hold two analyses');
  }
});

await step('physical backup: the store files can be copied while nothing is writing', () => {
  const jsonCopy = path.join(BACKUPS, 'rankmadar.copied.json');
  fs.copyFileSync(path.join(JSON_STORE, 'rankmadar-seo.json'), jsonCopy);
  assert.equal(sha256File(jsonCopy), sha256File(path.join(JSON_STORE, 'rankmadar-seo.json')), 'the copied JSON store differs from the original');
  const dbCopy = path.join(BACKUPS, 'seo.copied.db');
  fs.copyFileSync(SQLITE_STORE, dbCopy);
  assert.equal(sha256File(dbCopy), sha256File(SQLITE_STORE), 'the copied SQLite store differs from the original');
  // and the copy is readable as a store, not just bytes
  const r = rankmadar(['history', '--store', jsonCopy]);
  assert.equal(r.status, 0, 'the copied store could not be opened: ' + (r.stderr || '').slice(-300));
});

/* ---------------------------------------------------------------- 5. restore into a fresh directory */

let restoredJson = null;
let restoredSqlite = null;

await step('restore the JSON backup into an empty directory and prove the pages came back', () => {
  const target = path.join(W, 'restore', 'json');
  fs.mkdirSync(target, { recursive: true });
  assert.deepEqual(fs.readdirSync(target), [], 'the restore target was not empty');
  const r = rankmadar(['import', '--file', path.join(BACKUPS, 'json-backup.json'), '--store', target]);
  assert.equal(r.status, 0, 'rankmadar import exited ' + r.status + ': ' + (r.stderr || r.stdout).slice(-400));
  assert.match(r.stdout, /imported 2/);
  restoredJson = readJson(path.join(target, 'rankmadar-seo.json'));
  const original = readJson(path.join(JSON_STORE, 'rankmadar-seo.json'));
  const shape = (s) => Object.values(s.pages).map((p) => [p.url, p.title, p.description, p.keyphrase, p.analysis && p.analysis.engine, p.analysis && p.analysis.scores && p.analysis.scores.seo].join('|')).sort();
  assert.deepEqual(shape(restoredJson), shape(original), 'the restored store does not match the backup');
});

await step('restore the SQLite backup into a fresh database and compare it with the JSON restore', () => {
  const target = path.join(W, 'restore', 'seo.db');
  const r = rankmadar(['import', '--file', path.join(BACKUPS, 'sqlite-backup.json'), '--store', target]);
  assert.equal(r.status, 0, 'rankmadar import (sqlite) exited ' + r.status + ': ' + (r.stderr || r.stdout).slice(-400));
  assert.ok(fs.existsSync(target));
  const back = rankmadar(['export', '--store', target, '--file', path.join(W, 'restore', 'sqlite-restored.json')]);
  assert.equal(back.status, 0);
  restoredSqlite = readJson(path.join(W, 'restore', 'sqlite-restored.json'));
  const shape = (s) => Object.values(s.pages).map((p) => [p.url, p.title, p.keyphrase, p.analysis && p.analysis.scores && p.analysis.scores.seo].join('|')).sort();
  assert.deepEqual(shape(restoredSqlite), shape(restoredJson), 'SQLite and JSON restores disagree');
});

/* ---------------------------------------------------------------- 6. write, apply, verify, rollback */

await step('metadata written through the CLI is applied to the build output, not to the source', () => {
  const before = hashTree(OUT);
  const set = rankmadar(['set', '--page', '/', '--title', 'PET bottles for export — customer approved', '--description', 'Approved description for the home page.', '--store', JSON_STORE]);
  assert.equal(set.status, 0, 'rankmadar set exited ' + set.status + ': ' + (set.stderr || set.stdout).slice(-400));
  const applied = rankmadar(['apply', '--site', OUT, '--store', JSON_STORE]);
  assert.equal(applied.status, 0, 'rankmadar apply exited ' + applied.status + ': ' + (applied.stderr || applied.stdout).slice(-400));
  assert.match(applied.stdout, /APPLIED/);
  const outIndex = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
  assert.match(outIndex, /PET bottles for export — customer approved/, 'the approved title is not in the built page');
  assert.match(outIndex, /Approved description for the home page\./);
  const changed = diffHashes(before, hashTree(OUT));
  assert.ok(changed.includes('index.html (modified)'), 'the home page was not rewritten: ' + changed.join(', '));
  // `apply` resolves metadata for every page it is pointed at; what it must NEVER do is write
  // outside the directory it was given, and that is what the next assertion proves.
  assert.deepEqual(diffHashes(sourceBefore, hashTree(SRC)), [], 'apply wrote into the customer source');
  const verify = rankmadar(['verify', '--site', OUT, '--store', JSON_STORE]);
  assert.equal(verify.status, 0, 'rankmadar verify exited ' + verify.status + ': ' + (verify.stdout || verify.stderr).slice(-400));
  assert.match(verify.stdout, /VERIFIED/);
});

let revisionBeforeChange = null;

await step('a revision is rolled back as a new revision, never by rewriting history', () => {
  const storeFile = path.join(JSON_STORE, 'rankmadar-seo.json');
  const homeId = Object.values(readJson(storeFile).pages).find((p) => p.url === '/').id;
  const homeRevs = readJson(storeFile).revisions.filter((r) => r.pageId === homeId && (r.next || {}).url === '/');
  assert.ok(homeRevs.length >= 1, 'no revision recorded for the home page');
  // `rollback --rev X` restores the state that existed after revision X, so pick the last good one.
  const good = homeRevs[homeRevs.length - 1];
  revisionBeforeChange = good.id;
  const previousTitle = (good.next || {}).title;
  assert.equal(previousTitle, 'PET bottles for export — customer approved');

  const set = rankmadar(['set', '--page', '/', '--title', 'A title that will be rolled back', '--store', JSON_STORE]);
  assert.equal(set.status, 0, 'rankmadar set exited ' + set.status + ': ' + (set.stderr || set.stdout).slice(-400));
  assert.equal(Object.values(readJson(storeFile).pages).find((p) => p.url === '/').title, 'A title that will be rolled back');

  const revs = readJson(storeFile).revisions.length;
  const rollback = rankmadar(['rollback', '--page', '/', '--rev', revisionBeforeChange, '--store', JSON_STORE]);
  assert.equal(rollback.status, 0, 'rankmadar rollback exited ' + rollback.status + ': ' + (rollback.stderr || rollback.stdout).slice(-400));
  const after = readJson(storeFile);
  const home = Object.values(after.pages).find((p) => p.url === '/');
  assert.equal(home.title, previousTitle, 'the rollback did not restore the previous title');
  assert.equal(after.revisions.length, revs + 1, 'the rollback must append a revision (history is append-only)');
  const last = after.revisions[after.revisions.length - 1];
  assert.equal(last.pageId, home.id);
  assert.match(String(last.source || last.op || ''), /rollback/);
  const hist = rankmadar(['history', '--page', '/', '--store', JSON_STORE]);
  assert.equal(hist.status, 0);
  assert.ok(hist.stdout.trim().split('\n').length >= 2, 'history shows ' + hist.stdout.trim().split('\n').length + ' rows');
});

/* ---------------------------------------------------------------- 7. readiness */

let serverHandle = null;
let readyWithServer = null;

await step('readiness reports the store type and schema state for JSON and SQLite', () => {
  const json = run([READY_TOOL, '--store', JSON_STORE]);
  assert.equal(json.status, 0, 'json store not ready: ' + json.stdout.slice(0, 400));
  const j = JSON.parse(json.stdout);
  assert.equal(j.store.kind, 'json');
  assert.equal(j.schema.state, 'current');
  assert.equal(j.schema.onDisk, j.schema.expected);

  const sqlite = run([READY_TOOL, '--store', SQLITE_STORE]);
  assert.equal(sqlite.status, 0, 'sqlite store not ready: ' + sqlite.stdout.slice(0, 400));
  const s = JSON.parse(sqlite.stdout);
  assert.equal(s.store.kind, 'sqlite');
  assert.equal(s.schema.state, 'current');
  assert.ok(s.store.pages === 2, 'sqlite readiness reports ' + s.store.pages + ' pages');
  assert.ok(Array.isArray(s.store.tables) && s.store.tables.includes('pages') && s.store.tables.includes('revisions'), 'sqlite tables: ' + (s.store.tables || []).join(','));
});

await step('a live server answers /healthz, /api/v1/ready and /readyz with the real storage kind', async () => {
  const port = await freePort();
  const dataDir = path.join(W, 'server-data');
  fs.mkdirSync(dataDir, { recursive: true });
  const child = spawn(process.execPath, [path.join(REPO_ROOT, 'server', 'm2.mjs')], {
    cwd: REPO_ROOT,
    env: Object.assign({}, process.env, { RANKMADAR_PORT: String(port), RANKMADAR_DATA: dataDir, RANKMADAR_STORAGE: 'json', RANKMADAR_IDENTITY: 'json', NODE_ENV: 'test' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverHandle = child;
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the server did not start within 20s')), 20000);
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += String(d);
      const m = buf.match(/listening on (http:\/\/[^\s·]+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    child.stderr.on('data', (d) => { buf += String(d); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error('the server exited (' + code + '): ' + buf.slice(-500))); });
  });

  const get = async (p) => {
    const r = await fetch(url + p, { signal: AbortSignal.timeout(5000) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const health = await get('/healthz');
  assert.equal(health.status, 200, '/healthz answered ' + health.status);
  assert.equal(health.body.status, 'ok');
  const ready = await get('/api/v1/ready');
  assert.equal(ready.status, 200, '/api/v1/ready answered ' + ready.status + ': ' + JSON.stringify(ready.body));
  assert.equal(ready.body.ready, true);
  assert.equal(ready.body.storage, 'json', 'the API reports storage ' + ready.body.storage);
  assert.equal(ready.body.checks.seoStore, true);
  const readyz = await get('/readyz');
  assert.equal(readyz.status, 200, '/readyz answered ' + readyz.status);

  // The release tool must agree with the running server, and report the migration state the API cannot.
  const combined = run([READY_TOOL, '--store', JSON_STORE, '--url', url]);
  assert.equal(combined.status, 0, 'combined readiness not ready: ' + combined.stdout.slice(0, 600));
  readyWithServer = JSON.parse(combined.stdout);
  assert.equal(readyWithServer.server.ready.status, 200);
  assert.equal(readyWithServer.server.healthz.status, 200);
  assert.equal(readyWithServer.schema.state, 'current');
  assert.equal(readyWithServer.store.kind, 'json');
});

await step('the server is stopped and the port is released', async () => {
  assert.ok(serverHandle, 'no server to stop');
  const pid = serverHandle.pid;
  serverHandle.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 500));
  let alive = true;
  try { process.kill(pid, 0); } catch { alive = false; }
  if (alive) { try { serverHandle.kill('SIGKILL'); } catch { /* already gone */ } }
  await new Promise((resolve) => setTimeout(resolve, 200));
  let stillAlive = true;
  try { process.kill(pid, 0); } catch { stillAlive = false; }
  assert.equal(stillAlive, false, 'the server process is still running');
  serverHandle = null;
});

/* ---------------------------------------------------------------- 8. PostgreSQL */

await step('PostgreSQL: exercised if a server is reachable, otherwise stated as CI-bound', async () => {
  const reachable = await tcpProbe('127.0.0.1', 5432);
  if (!reachable) {
    ciBound.push('postgresql: no server on 127.0.0.1:5432 — the PostgreSQL adapter, pg_dump backup and restore run in CI only (job "real postgres")');
    console.log('    CI-BOUND: no PostgreSQL server reachable on 127.0.0.1:5432 — not exercised locally');
    const probe = run([READY_TOOL, '--store', 'postgres://127.0.0.1:5432/rankmadar']);
    assert.equal(probe.status, 1, 'readiness must not claim a reachable database');
    assert.equal(JSON.parse(probe.stdout).store.state, 'unreachable');
    return;
  }
  // A reachable server: the CLI needs the driver, which is not a dependency of the packages.
  const pg = npmTry(['install', '--no-audit', '--no-fund', 'pg'], { cwd: customer });
  assert.equal(pg.status, 0, 'could not install the pg driver: ' + pg.stderr.slice(-400));
  const url = process.env.RANKMADAR_PG_URL || 'postgres://postgres@127.0.0.1:5432/youst_m11';
  const init = rankmadar(['init', '--site', OUT, '--store', url, '--base', 'https://client.test', '--locale', 'en']);
  assert.equal(init.status, 0, 'rankmadar init (postgres) exited ' + init.status + ': ' + (init.stderr || init.stdout).slice(-600));
  const analyze = rankmadar(['analyze', '--site', OUT, '--store', url]);
  assert.equal(analyze.status, 0, 'rankmadar analyze (postgres) exited ' + analyze.status + ': ' + (analyze.stderr || analyze.stdout).slice(-600));
  const backup = rankmadar(['export', '--store', url, '--file', path.join(BACKUPS, 'postgres-backup.json')]);
  assert.equal(backup.status, 0);
  const fresh = path.join(W, 'restore', 'pg.json');
  const restore = rankmadar(['import', '--file', path.join(BACKUPS, 'postgres-backup.json'), '--store', fresh]);
  assert.equal(restore.status, 0);
  assert.equal(Object.keys(readJson(fresh).pages).length, 2);
});

/* ---------------------------------------------------------------- 9. uninstall */

// The installer's contract is about the files it wrote and the files it did not touch. Pin the
// customer's own files (source, package.json, README) and the product's current build output so a
// single byte changed by uninstall is caught.
const PINNED = ['package.json', 'README.md', 'src/index.html', 'src/products/index.html', 'src/assets/site.css'];
const pinnedBefore = Object.fromEntries(PINNED.map((p) => [p, sha256File(path.join(APP, p))]));
const outBeforeUninstall = hashTree(OUT);
const backupsBeforeUninstall = hashTree(BACKUPS);
const pinnedNow = () => Object.fromEntries(PINNED.map((p) => {
  const f = path.join(APP, p);
  return [p, fs.existsSync(f) ? sha256File(f) : 'MISSING'];
}));

await step('uninstall removes installer files, keeps the data unless --purge, and touches no customer file', () => {
  const dataBefore = hashTree(DATA);
  const r = installer(['--root', APP, '--uninstall', '--json']);
  assert.equal(r.status, 0, 'uninstall exited ' + r.status + ': ' + (r.stderr || r.stdout).slice(-400));
  const out = JSON.parse(r.stdout);
  assert.ok(out.removed.length >= 6, 'uninstall removed ' + out.removed.length + ' files');
  assert.deepEqual(out.refused, [], 'uninstall refused to remove: ' + JSON.stringify(out.refused));
  assert.equal(fs.existsSync(path.join(APP, '.rankmadar', 'config.json')), false, 'config.json survived');
  assert.equal(fs.existsSync(path.join(APP, '.rankmadar', 'editor.html')), false, 'editor.html survived');
  assert.equal(fs.existsSync(path.join(APP, '.rankmadar', 'manifest.json')), false, 'manifest.json survived');
  // data is not installer inventory: it stays unless the operator asks for a purge
  assert.deepEqual(diffHashes(dataBefore, hashTree(DATA)), [], 'uninstall modified or removed the SEO data');
  assert.ok(fs.existsSync(path.join(JSON_STORE, 'rankmadar-seo.json')), 'the JSON store was removed without --purge');
  assert.ok(fs.existsSync(SQLITE_STORE), 'the SQLite store was removed without --purge');
  // customer files and build output, untouched
  assert.deepEqual(pinnedNow(), pinnedBefore, 'uninstall changed a customer file');
  assert.deepEqual(diffHashes(sourceBefore, hashTree(SRC)), [], 'uninstall touched the customer source');
  assert.deepEqual(diffHashes(outBeforeUninstall, hashTree(OUT)), [], 'uninstall touched the build output');
  assert.deepEqual(diffHashes(backupsBeforeUninstall, hashTree(BACKUPS)), [], 'uninstall touched the customer backups');
  assert.ok(fs.existsSync(path.join(customer, 'node_modules', '@rankmadar', 'cli')), 'uninstall removed installed packages');
});

await step('uninstall --purge removes the whole .rankmadar directory and leaves customer files byte-identical', () => {
  const r = installer(['--root', APP, '--uninstall', '--purge', '--json']);
  assert.equal(r.status, 0, 'purge exited ' + r.status + ': ' + (r.stderr || r.stdout).slice(-400));
  assert.equal(fs.existsSync(path.join(APP, '.rankmadar')), false, '.rankmadar survived a purge');
  assert.deepEqual(pinnedNow(), pinnedBefore, 'the purge changed a customer file');
  assert.deepEqual(diffHashes(sourceBefore, hashTree(SRC)), [], 'the purge touched the customer source');
  assert.deepEqual(diffHashes(outBeforeUninstall, hashTree(OUT)), [], 'the purge touched the build output');
  assert.deepEqual(diffHashes(backupsBeforeUninstall, hashTree(BACKUPS)), [], 'the purge touched the customer backups');
  assert.ok(fs.existsSync(path.join(BACKUPS, 'json-backup.json')), 'the customer backup directory was deleted');
  assert.ok(fs.existsSync(path.join(APP, 'README.md')), 'README.md was deleted');
  assert.ok(fs.existsSync(path.join(OUT, 'index.html')), 'the build output was deleted');
  // and the data is really gone, which is what --purge means
  const readyAfter = run([READY_TOOL, '--store', JSON_STORE]);
  assert.equal(readyAfter.status, 1, 'readiness claims the purged store is ready');
  assert.equal(JSON.parse(readyAfter.stdout).store.state, 'empty');
});

/* ---------------------------------------------------------------- summary */

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}

function tcpProbe(host, port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port, timeout: 1200 });
    socket.on('connect', () => { socket.destroy(); resolve(true); });
    socket.on('timeout', () => { socket.destroy(); resolve(false); });
    socket.on('error', () => resolve(false));
  });
}

const failed = results.filter((r) => !r.ok);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' lifecycle steps passed');
if (ciBound.length) {
  console.log('CI-BOUND (not executed here):');
  for (const c of ciBound) console.log('  - ' + c);
}
if (failed.length) {
  console.log('FAILURES:');
  for (const f of failed) console.log('  - ' + f.name + ' — ' + (f.error && f.error.message ? f.error.message.split('\n')[0] : f.error));
  console.log('work dir kept for inspection: ' + W);
  process.exit(1);
}
console.log('work dir: ' + W + ' (customer app: ' + APP + ')');
process.exit(0);
