#!/usr/bin/env node
/**
 * M11 / S19-A — packaging acceptance for the release candidate.
 *
 *   node tests/m11-packaging.test.mjs
 *
 * Nothing here trusts a report. The tarballs are built, then opened (tools/release/tar.mjs), then
 * installed into fresh projects outside this repository and exercised through the installed copies
 * only. The suite also proves the verifier can fail: a package built without the wasm artifact and
 * a package that ships a `yoastseo` directory are both constructed and must be refused — by the
 * release verifier and, for the wasm, by the analyzer itself (ENOWASM).
 *
 * Exit code 0 only when every claim below is backed by bytes on disk or a real exit code.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { buildRelease, verifyTarball, REPO } from '../tools/release/build.mjs';
import { verifyInstall, stripRust } from '../tools/release/verify-install.mjs';
import { npmTry } from '../tools/release/npm.mjs';
import { readTarball } from '../tools/release/tar.mjs';

const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m11-packaging-'));
const REPO_ROOT = path.resolve(REPO);
const outsideRepo = (p) => !(path.resolve(p) === REPO_ROOT || path.resolve(p).startsWith(REPO_ROOT + path.sep));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const WIN = process.platform === 'win32';

const results = [];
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

console.log('M11 / S19-A packaging acceptance');
console.log('  repo    ' + REPO_ROOT);
console.log('  work    ' + W + (outsideRepo(W) ? ' (outside the repository)' : ' (INSIDE THE REPOSITORY)'));

assert.ok(outsideRepo(W), 'the test work dir must be outside the repository');

const DIST1 = path.join(W, 'dist');
const DIST2 = path.join(W, 'dist-again');
const MANIFEST = path.join(W, 'MANIFEST.json');
const CHECKSUMS = path.join(W, 'CHECKSUMS.txt');
const REPO_WASM = path.join(REPO_ROOT, 'packages', 'rankmadar-core', 'wasm', 'rankmadar_keyphrase_distribution.wasm');

let built = null;
let again = null;
let report = null;

await step('the release builds: 11 workspace tarballs + the root tarball', () => {
  built = buildRelease({ outDir: DIST1, manifestPath: MANIFEST, checksumsPath: CHECKSUMS, log: () => {} });
  assert.equal(built.ok, true, 'build reported problems: ' + built.manifest.verification.tarballs.problems.join(' | '));
  // One tarball per workspace package plus exactly one root tarball. The count is derived from the
  // workspace itself instead of a literal: `@rankmadar/brand` was added during the rebrand and this
  // assertion, written for eleven packages, failed on a correct build for the wrong reason.
  const workspaceDirs = fs.readdirSync(path.join(REPO, 'packages'), { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(REPO, 'packages', e.name, 'package.json')))
    .length;
  assert.equal(built.artifacts.length, workspaceDirs + 1,
    `expected ${workspaceDirs + 1} artifacts (${workspaceDirs} packages + root), got ${built.artifacts.length}`);
  assert.equal(built.manifest.totals.workspace, workspaceDirs);
  assert.equal(built.manifest.totals.root, 1);
  assert.ok(fs.existsSync(MANIFEST), 'MANIFEST.json was not written');
  assert.ok(fs.existsSync(CHECKSUMS), 'CHECKSUMS.txt was not written');
});

await step('the manifest matches the workspace inventory in both directions', () => {
  // Independent of the build: read `packages/*/package.json` and the release manifest separately, then
  // compare name and version. A package that disappears from the filesystem must fail here even if the
  // build also stopped emitting it — otherwise the same omission hides in the manifest and in every
  // installation test that consumes the manifest.
  const declared = new Map();
  for (const d of fs.readdirSync(path.join(REPO, 'packages'), { withFileTypes: true })) {
    const pj = path.join(REPO, 'packages', d.name, 'package.json');
    if (!d.isDirectory() || !fs.existsSync(pj)) continue;
    const m = JSON.parse(fs.readFileSync(pj, 'utf8'));
    declared.set(m.name, m.version);
  }
  const rootManifest = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  const shipped = new Map(built.manifest.artifacts.filter((a) => a.scope === 'workspace').map((a) => [a.name, a.version]));
  const missing = [...declared.keys()].filter((n) => !shipped.has(n));
  const extra = [...shipped.keys()].filter((n) => !declared.has(n));
  assert.deepEqual(missing, [], 'packages on disk that the release manifest forgot: ' + missing.join(', '));
  assert.deepEqual(extra, [], 'manifest entries with no package on disk: ' + extra.join(', '));
  for (const [name, version] of declared) {
    assert.equal(shipped.get(name), version, name + ': manifest version differs from its package.json');
  }
  const rootArtifact = built.manifest.artifacts.filter((a) => a.scope === 'root');
  assert.equal(rootArtifact.length, 1, 'exactly one root artifact must be shipped');
  assert.equal(rootArtifact[0].name, rootManifest.name, 'the root artifact is not the root package');
  assert.equal(rootArtifact[0].version, rootManifest.version, 'the root artifact version is wrong');
  assert.ok(declared.size >= 12, 'the workspace shrank unexpectedly: ' + declared.size + ' packages');
});

await step('every manifest entry matches the tarball on disk (size + sha256)', () => {
  for (const a of built.manifest.artifacts) {
    const file = path.resolve(path.dirname(MANIFEST), a.path);
    assert.ok(fs.existsSync(file), 'missing artifact ' + a.file);
    const buf = fs.readFileSync(file);
    assert.equal(buf.length, a.bytes, a.file + ': size in the manifest is wrong');
    assert.equal(sha256(buf), a.sha256, a.file + ': sha256 in the manifest is wrong');
    assert.ok(a.bytes > 1000, a.file + ' is suspiciously small');
    assert.ok(/^[0-9a-f]{64}$/.test(a.sha256), a.file + ': sha256 is not a sha256');
  }
  const names = built.manifest.artifacts.map((a) => a.name);
  assert.equal(new Set(names).size, names.length, 'duplicate package names in the manifest');
});

await step('CHECKSUMS.txt is sha256sum-compatible and verifies', () => {
  const lines = fs.readFileSync(CHECKSUMS, 'utf8').trim().split('\n').filter(Boolean);
  // Derive the expected inventory from the workspace manifests and the release manifest — never from a
  // literal. Every expected artifact must have exactly one line, nothing may be missing, duplicated or
  // unexpected, and each line must agree with the file on disk.
  const expected = new Set();
  for (const d of fs.readdirSync(path.join(REPO, 'packages'), { withFileTypes: true })) {
    if (!d.isDirectory() || !fs.existsSync(path.join(REPO, 'packages', d.name, 'package.json'))) continue;
    const m = JSON.parse(fs.readFileSync(path.join(REPO, 'packages', d.name, 'package.json'), 'utf8'));
    expected.add(m.name.replace('@rankmadar/', 'rankmadar-') + '-' + m.version + '.tgz');
  }
  const rootManifest = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  expected.add(rootManifest.name.replace('@rankmadar/', 'rankmadar-') + '-' + rootManifest.version + '.tgz');
  const listed = lines.map((l) => l.split('  ')[1].split('/').pop());
  assert.equal(new Set(listed).size, listed.length, 'duplicate entries in CHECKSUMS.txt');
  assert.deepEqual([...expected].sort(), listed.slice().sort(),
    'CHECKSUMS.txt does not match the workspace inventory (missing: ' +
    [...expected].filter((f) => !listed.includes(f)).join(', ') + ' · unexpected: ' +
    listed.filter((f) => !expected.has(f)).join(', ') + ')');
  for (const a of built.manifest.artifacts) {
    const line = lines.find((l) => l.endsWith('  ' + a.path));
    assert.ok(line, 'no checksum line for ' + a.path);
    assert.equal(line.split('  ')[0], a.sha256, 'checksum line disagrees with the manifest for ' + a.file);
  }
  const sha = spawnSync('sha256sum', ['-c', 'CHECKSUMS.txt'], { cwd: path.dirname(CHECKSUMS), encoding: 'utf8' });
  if (sha.error && sha.error.code === 'ENOENT') {
    console.log('    (sha256sum is not installed here — the lines were compared by hand above)');
  } else {
    assert.equal(sha.status, 0, 'sha256sum -c failed: ' + (sha.stdout || '') + (sha.stderr || ''));
  }
});

await step('the shipped WASM artifact is inside the tarballs, byte-identical to the committed one', () => {
  const repoWasm = fs.readFileSync(REPO_WASM);
  const repoSha = sha256(repoWasm);
  const core = built.manifest.artifacts.find((a) => a.name === '@rankmadar/core');
  const root = built.manifest.artifacts.find((a) => a.scope === 'root');
  for (const a of [core, root]) {
    assert.ok(a, 'missing artifact ' + (a && a.name));
    assert.ok(a.wasm, a.file + ' carries no wasm artifact');
    assert.equal(a.wasm.sha256, repoSha, a.file + ': wasm sha256 differs from the committed artifact');
    assert.equal(a.wasm.bytes, repoWasm.length, a.file + ': wasm size differs from the committed artifact');
    assert.ok(a.wasm.bytes > 100000, a.file + ': the wasm artifact is too small to be real');
  }
  assert.deepEqual(built.manifest.verification.tarballs.wasm.presentIn.sort(), ['@rankmadar/core', 'rankmadar']);
});

await step('no tarball ships a yoastseo path, and no install-time script needs the Rust toolchain', () => {
  for (const a of built.manifest.artifacts) {
    assert.equal(a.yoastseoPaths, 0, a.file + ' ships yoastseo paths');
    const check = verifyTarball(path.resolve(path.dirname(MANIFEST), a.path));
    assert.equal(check.ok, true, a.file + ': ' + check.problems.join(' | '));
    assert.equal(check.yoastseo.length, 0, a.file + ': ' + check.yoastseo.join(','));
    assert.deepEqual(check.installScripts, [], a.file + ' declares install-time scripts: ' + check.installScripts.join(','));
  }
  assert.equal(built.manifest.verification.tarballs.noYoastseo, true);
  assert.equal(built.manifest.verification.tarballs.lifecycleScriptsRequireRust, false);
});

await step('packing is reproducible: a second build yields identical bytes, even with untracked junk in the tree', () => {
  // The F5 defect: the root source bundle used to be packed from the working tree, so any untracked
  // leftover (a build directory, a scratch file, a reports folder) silently changed its digest and
  // the committed checksum could not be reproduced from the commit. A stray file that no .gitignore
  // rule matches is dropped in the repository for the duration of this build; all 12 digests must
  // still match the first build.
  const stray = path.join(REPO_ROOT, '.s21-untracked-leftover.txt');
  const strayBig = path.join(REPO_ROOT, 'release', '.leftover-tarball.tgz');
  fs.writeFileSync(stray, 'untracked leftovers must never enter the source bundle\n'.repeat(50));
  fs.writeFileSync(strayBig, Buffer.alloc(64 * 1024, 7));
  try {
    again = buildRelease({ outDir: DIST2, manifestPath: path.join(W, 'MANIFEST-again.json'), checksumsPath: path.join(W, 'CHECKSUMS-again.txt'), log: () => {} });
  } finally {
    fs.rmSync(stray, { force: true });
    fs.rmSync(strayBig, { force: true });
  }
  const byFile = new Map(again.manifest.artifacts.map((a) => [a.file, a.sha256]));
  for (const a of built.manifest.artifacts) {
    const other = byFile.get(a.file);
    assert.ok(other, 'the second build is missing ' + a.file);
    assert.equal(other, a.sha256, a.file + ' is not reproducible');
  }
});

/**
 * The distribution-content contract (owner decision: self-contained standalone root package).
 *
 * Expected root contents = canonical tracked source files at the commit
 *                         + explicitly approved bundled runtime packages under node_modules/@rankmadar/
 *                         + nothing else. Release metadata is excluded so the digest cannot depend on itself.
 *
 * The predicate below is the whole contract, exported through `checkBundle` so the negative tests at the
 * end of this file can mutate one thing at a time and prove the check actually fails. Excluding the entire
 * node_modules directory would defeat the purpose: the bundled packages are exactly what a customer runs.
 */
function checkBundle({ inside, tracked, bundled, bundledManifests, repoPath }) {
  const problems = [];
  const allowedBundled = new Set();
  for (const short of bundled) {
    const prefix = 'node_modules/@rankmadar/' + short + '/';
    for (const p of inside) if (p.startsWith(prefix)) allowedBundled.add(p);
  }
  const allowed = new Set([...tracked, ...allowedBundled]);
  const unexpected = inside.filter((p) => !allowed.has(p));
  if (unexpected.length) problems.push('unexpected paths in the bundle: ' + unexpected.slice(0, 6).join(', '));
  for (const short of bundled) {
    const prefix = 'node_modules/@rankmadar/' + short + '/';
    if (!inside.some((p) => p === prefix + 'package.json')) problems.push('bundled package @rankmadar/' + short + ' has no manifest');
  }
  const notBundled = inside.filter((p) => p.startsWith('node_modules/') && !p.startsWith('node_modules/@rankmadar/'));
  if (notBundled.length) problems.push('non-approved node_modules content: ' + notBundled.slice(0, 5).join(', '));
  for (const [short, manifest] of Object.entries(bundledManifests)) {
    if (!manifest) { problems.push('no source manifest for bundled @rankmadar/' + short); continue; }
    const at = 'node_modules/@rankmadar/' + short + '/';
    if (!inside.includes(at + 'package.json')) continue;
    const main = manifest.main || (manifest.exports && manifest.exports['.'] && manifest.exports['.'].default);
    if (main && !inside.includes(at + String(main).replace(/^\.\//, ''))) {
      problems.push('@rankmadar/' + short + ': declared entry ' + main + ' is missing from the bundle');
    }
    for (const name of ['name', 'version']) {
      if (!manifest[name]) problems.push('@rankmadar/' + short + ': source manifest has no ' + name);
    }
    const hasLicense = inside.some((p) => p === at + 'LICENSE' || p === at + 'LICENSE.md');
    if (manifest.license && !hasLicense) problems.push('@rankmadar/' + short + ': declared under ' + manifest.license + ' but ships no license notice');
    // scoped to THIS package: the tracked repository has its own *.test.* files, and they are
    // legitimately part of the source bundle — only a bundled package must not carry tests.
    const own = inside.filter((p) => p.startsWith(at));
    if (own.some((p) => p.startsWith(at + 'tests/') || /(\.test|_test|spec)\.[cm]?[jt]s$/.test(p))) problems.push('@rankmadar/' + short + ': development tests are bundled');
    if (inside.some((p) => p.startsWith(at + '.env') || p.endsWith('PRIVATE KEY'))) problems.push('@rankmadar/' + short + ': a secret-shaped file is bundled');
  }
  if (repoPath && inside.some((p) => p.includes(repoPath))) problems.push('source repository path leaked into the bundle');
  return problems;
}

await step('the root distribution carries exactly the approved contents — tracked source plus the bundled runtime packages', () => {
  const rootArtifact = built.manifest.artifacts.find((a) => a.scope === 'root');
  const bundle = built.manifest.build.rootBundle;
  assert.ok(bundle && bundle.commit, 'the manifest does not say which commit the source bundle came from');
  assert.equal(bundle.commit, built.manifest.build.git.sha, 'the source bundle was not taken from the commit being built');
  const tar = readTarball(path.resolve(path.dirname(MANIFEST), rootArtifact.path));
  const inside = tar.entries.map((e) => e.path.replace(/^package\//, '')).filter(Boolean);
  const tracked = execFileSync('git', ['ls-tree', '-r', '--name-only', bundle.commit], { cwd: REPO_ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  const rootManifest = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  const bundled = (rootManifest.bundledDependencies || []).map((d) => d.split('/')[1]);
  assert.ok(bundled.length >= 12, 'the root package does not declare its internal runtime packages as bundled');
  const bundledManifests = {};
  for (const short of bundled) {
    const p = path.join(REPO, 'packages', 'rankmadar-' + short, 'package.json');
    bundledManifests[short] = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
  }
  const problems = checkBundle({ inside, tracked, bundled, bundledManifests, repoPath: REPO_ROOT.replace(/\\/g, '/') });
  assert.deepEqual(problems, [], problems.join(' | '));
  // the wasm artifact and the release-metadata exclusions are still required
  assert.ok(inside.some((p) => p.endsWith('rankmadar_keyphrase_distribution.wasm')), 'the source bundle lost the wasm artifact');
  for (const excluded of ['release/MANIFEST.json', 'release/CHECKSUMS.txt', 'release/verify-report.json']) {
    assert.ok(!inside.includes(excluded), excluded + ' is inside the bundle — its digest would depend on itself');
  }
  // negative mutation tests: the contract must bite when one thing changes
  const mutate = (fn) => {
    const copy = { inside: [...inside], tracked: [...tracked], bundled: [...bundled], bundledManifests, repoPath: REPO_ROOT.replace(/\\/g, '/') };
    fn(copy);
    return checkBundle(copy);
  };
  assert.ok(mutate((c) => c.inside.push('node_modules/lodash/index.js')).length, 'an unexpected node_modules file did not fail verification');
  assert.ok(mutate((c) => c.inside.push('junk/leftover.txt')).length, 'an unexpected tracked-tree path did not fail verification');
  assert.ok(mutate((c) => { c.bundled = [...c.bundled, 'nonexistent']; }).length, 'a missing bundled package did not fail verification');
  assert.ok(mutate((c) => { c.bundledManifests = { ...c.bundledManifests, core: { ...c.bundledManifests.core, main: 'src/does-not-exist.mjs' } }; }).length, 'a broken entry point did not fail verification');
  assert.ok(mutate((c) => { c.inside = c.inside.filter((p) => p !== 'node_modules/@rankmadar/core/package.json'); }).length, 'a bundled package without a manifest did not fail verification');
});

await step('the cross-platform claim is backed by a pinned line-ending rule for every extension that ships', () => {
  // The reason a Windows build and a Linux build of the same commit can produce different tarballs is
  // CRLF: core.autocrlf rewrites text files on checkout, and `git archive` converts them too. Every
  // extension that ends up inside a package must therefore be pinned to LF in .gitattributes, and the
  // manifest must state that only the CONTENT is platform-neutral (the gzip layer comes from the
  // runtime's zlib, so byte-identity also needs the same Node/npm build).
  const claim = built.manifest.build.reproducibility.crossPlatform;
  assert.equal(claim.contentIdentical, true, 'the manifest does not state the cross-platform content property');
  assert.match(claim.why, /zlib/, 'the manifest must say why .tgz byte-identity is not claimed across runtimes');
  assert.ok(!/claimed: *true/.test(JSON.stringify(claim)), 'byte-identity of the .tgz is not established across platforms and must not be claimed');
  const attrs = fs.readFileSync(path.join(REPO_ROOT, '.gitattributes'), 'utf8').replace(/\r/g, '');
  const pinned = new Set([...attrs.matchAll(/^\*\.([a-z0-9]+) text eol=lf$/gim)].map((m) => m[1].toLowerCase()));
  // A binary asset cannot be "pinned to LF" — that would corrupt it. What must be declared, for every
  // extension that ships, is EITHER `text eol=lf` OR `binary`, so no extension is left to git's
  // guesswork (core.autocrlf and `git archive` conversions differ between a Windows and a Linux host).
  const binary = new Set([...attrs.matchAll(/^\*\.([a-z0-9]+) binary$/gim)].map((m) => m[1].toLowerCase()));
  const shipped = new Set();
  for (const a of built.manifest.artifacts.filter((x) => x.scope === 'workspace')) {
    const tar = readTarball(path.resolve(path.dirname(MANIFEST), a.path));
    for (const entry of tar.entries) {
      if (entry.type !== 'file') continue;
      const ext = /\.([a-z0-9]+)$/i.exec(entry.path);
      if (ext) shipped.add(ext[1].toLowerCase());
    }
  }
  const unpinned = [...shipped].filter((ext) => ext !== 'wasm' && !pinned.has(ext) && !binary.has(ext));
  assert.deepEqual(unpinned, [], 'shipped extensions declared neither LF nor binary (their tarballs differ across platforms): ' + unpinned.join(', '));
});

await step('no shipped tarball carries CRLF inside a text entry (an artifact must not depend on the build host)', () => {
  // F8: the artifacts used to be packed from the working tree, so a Windows checkout embedded CRLF and
  // ten of twelve tarballs differed from a Linux rebuild by that alone — the checksums then verified only
  // on the machine that produced them. Byte-level gate, because a pinned extension list did not catch it.
  const offenders = [];
  for (const a of built.manifest.artifacts) {
    const tar = readTarball(path.resolve(path.dirname(MANIFEST), a.path));
    for (const entry of tar.entries) {
      if (entry.type !== 'file') continue;
      const bytes = tar.read(entry.path);
      if (!bytes || !bytes.length) continue;
      if (bytes.subarray(0, 8000).includes(0)) continue; // binary payload (wasm/png/ico): \r\n is data, not a line ending
      if (bytes.includes(Buffer.from('\r\n'))) offenders.push(a.path + '!' + entry.path);
    }
  }
  assert.deepEqual(offenders.slice(0, 5), [], 'CRLF inside text entries: ' + offenders.slice(0, 5).join(', '));
});

await step('a tarball with the wasm loader and no artifact is refused by the verifier', () => {
  const coreTarball = path.resolve(path.dirname(MANIFEST), built.manifest.artifacts.find((a) => a.name === '@rankmadar/core').path);
  const broken = path.join(W, 'negative', 'no-wasm');
  fs.mkdirSync(broken, { recursive: true });
  const tar = readTarball(coreTarball);
  for (const entry of tar.entries) {
    if (entry.type !== 'file' || /rankmadar_keyphrase_distribution\.wasm$/.test(entry.path)) continue;
    const target = path.join(broken, entry.path.replace(/^package\//, ''));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, tar.read(entry.path));
  }
  const out = path.join(W, 'negative', 'tarballs');
  fs.mkdirSync(out, { recursive: true });
  const packed = npmTry(['pack', '--json', '--pack-destination', out.split(path.sep).join('/')], { cwd: broken });
  assert.equal(packed.status, 0, 'the wasm-less fixture could not be packed: ' + packed.stderr.slice(-400));
  const file = path.join(out, JSON.parse(packed.stdout)[0].filename);
  const check = verifyTarball(file, { expectWasm: 'package/wasm/rankmadar_keyphrase_distribution.wasm' });
  assert.equal(check.ok, false, 'the verifier accepted a tarball without the wasm artifact');
  assert.ok(check.problems.some((p) => /wasm/i.test(p)), 'the refusal does not name the wasm: ' + check.problems.join(' | '));
  assert.equal(check.wasm, null, 'the verifier claims a wasm artifact that is not there');
});

await step('a tarball that ships a yoastseo directory is refused by the verifier', () => {
  const fixture = path.join(W, 'negative', 'with-yoastseo');
  fs.mkdirSync(path.join(fixture, 'src'), { recursive: true });
  fs.writeFileSync(path.join(fixture, 'package.json'), JSON.stringify({ name: '@rankmadar/fake', version: '1.0.0', type: 'module', exports: { '.': './src/index.mjs' } }, null, 2));
  fs.writeFileSync(path.join(fixture, 'src', 'index.mjs'), 'export const ok = true;\n');
  fs.mkdirSync(path.join(fixture, 'node_modules', 'yoastseo'), { recursive: true });
  fs.writeFileSync(path.join(fixture, 'node_modules', 'yoastseo', 'index.js'), 'module.exports = {};\n');
  // npm never packs node_modules, so the fixture carries the directory where the rule looks: inside.
  fs.writeFileSync(path.join(fixture, '.npmignore'), '\n');
  const out = path.join(W, 'negative', 'tarballs2');
  fs.mkdirSync(out, { recursive: true });
  // The fake directory is packed by copying it into `vendor/` — the verifier must catch any path
  // segment named yoastseo wherever it sits, so this is a faithful test of the rule.
  fs.mkdirSync(path.join(fixture, 'vendor'), { recursive: true });
  fs.cpSync(path.join(fixture, 'node_modules', 'yoastseo'), path.join(fixture, 'vendor', 'yoastseo'), { recursive: true });
  const packed = npmTry(['pack', '--json', '--pack-destination', out.split(path.sep).join('/')], { cwd: fixture });
  assert.equal(packed.status, 0, 'the yoastseo fixture could not be packed: ' + packed.stderr.slice(-400));
  const file = path.join(out, JSON.parse(packed.stdout)[0].filename);
  const check = verifyTarball(file);
  assert.equal(check.ok, false, 'the verifier accepted a tarball that ships yoastseo');
  assert.ok(check.yoastseo.length > 0 && check.problems.some((p) => /yoastseo/i.test(p)), 'the refusal does not name yoastseo: ' + check.problems.join(' | '));
});

await step('a clean install outside the repository passes every proof (analyzer, wasm, no yoastseo, no Rust)', () => {
  report = verifyInstall({
    tarballsDir: DIST1,
    work: path.join(W, 'install'),
    manifestPath: MANIFEST,
    log: () => {},
  });
  assert.equal(report.ok, true, 'failed checks: ' + report.failed.join(' | '));
  assert.equal(report.workDirOutsideRepo, true, 'the install was verified inside the repository');
  assert.ok(report.checks.length >= 30, 'suspiciously few checks: ' + report.checks.length);
  const manifestAfter = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  assert.equal(manifestAfter.verification.install.status, report.status, 'the manifest does not record the install result');
  assert.equal(manifestAfter.verification.install.checksPassed, report.checks.length);
  // Real breakages are reported, never swallowed: whatever failed to load must be named in the report.
  for (const v of report.defects) assert.ok(v.id && v.detail, 'a defect entry must say what and why');
});

await step('the installed copy proves: analyzer runs, wasm present, yoastseo absent, cargo/rustc unused', () => {
  const checks = new Map(report.checks.map((c) => [c.name, c]));
  const must = [
    'npm install of the workspace tarballs exits 0',
    'node_modules/yoastseo does not exist',
    'package-lock.json does not mention yoastseo',
    'the WASM artifact is installed at @rankmadar/core/wasm',
    'installed WASM sha256 matches the committed artifact',
    'no cargo/rustc is resolvable in the environment the analyzer runs in',
    'the packaged analyzer runs with cargo/rustc removed from PATH',
    'the analysis comes from the Rust/WASM engine',
    'the same input yields the same result twice',
    'CLI `init` exits 0 from the installed copy',
    'CLI `analyze` exits 0 with the WASM engine',
    'CLI `export` exits 0 and wrote a backup',
    'the installer applies from the installed copy',
    'the SDK registers a plugin and runs its hook',
    'the integrations vault encrypts and decrypts a secret from the installed copy',
    'the GitHub PR metadata proposal rewrites a page from the installed copy (patch.js through @rankmadar/core)',
    'no shipped package fails to load from the installed copy (no monorepo-relative imports)',
    'the editor serves its page and assets from the installed copy',
    'the release verifier refuses a tarball with the wasm loader and no artifact',
    'an installed package without the wasm artifact is rejected by the analyzer with ENOWASM',
  ];
  for (const name of must) {
    assert.ok(checks.has(name), 'the install report no longer contains: ' + name);
    assert.equal(checks.get(name).ok, true, 'check failed: ' + name + ' → ' + JSON.stringify(checks.get(name).detail).slice(0, 300));
  }
  // The analysis really is the Rust engine on the customer page, and its numbers are in range.
  assert.equal(report.analysis.engine, 'rust-wasm');
  assert.ok(report.analysis.checks.seo >= 9 && report.analysis.checks.readability >= 1, JSON.stringify(report.analysis.checks));
  assert.ok(report.analysis.words > 100, 'the page was not read: ' + report.analysis.words + ' words');
});

await step('the packaging gate is green on a host that has no Rust toolchain at all', () => {
  // F4: the gate used to REQUIRE cargo/rustc on PATH so that stripping them would be "meaningful".
  // A clean host has no Rust — that is the product's claim — so the whole install verification is
  // run again against a PATH with no Rust resolver in it, and must come out green.
  const rustFree = stripRust(process.env).env;
  const noRust = verifyInstall({
    tarballsDir: DIST1,
    work: path.join(W, 'install-no-rust'),
    env: rustFree,
    log: () => {},
  });
  assert.equal(noRust.env.rustOnHost, false, 'the modelled host still resolved cargo/rustc');
  assert.equal(noRust.ok, true, 'failed checks on a Rust-free host: ' + noRust.failed.join(' | '));
  for (const name of [
    'no cargo/rustc is resolvable in the environment the analyzer runs in',
    'the packaged analyzer runs with cargo/rustc removed from PATH',
    'the analysis comes from the Rust/WASM engine',
    'CLI `init` exits 0 from the installed copy',
    'CLI `analyze` exits 0 with the WASM engine',
    'every package the RC supports answers a real call from the installed copy (store/auth/next/adapters/cli/editor/sdk/integrations/github)',
  ]) {
    const check = noRust.checks.find((c) => c.name === name);
    assert.ok(check, 'the no-Rust report no longer contains: ' + name);
    assert.equal(check.ok, true, 'without Rust: ' + name + ' → ' + JSON.stringify(check.detail).slice(0, 300));
  }
});

await step('signing is marked PENDING and checksums are the only integrity record', () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  assert.equal(manifest.signing.status, 'PENDING', 'the release claims a signature it does not have');
  assert.ok(/no signing key/i.test(manifest.signing.reason), 'signing must say why it is pending');
  assert.equal(manifest.checksums.algorithm, 'sha256');
  assert.ok(manifest.checksums.file.endsWith('CHECKSUMS.txt'));
  assert.ok(!/BEGIN (PGP|SIGNED) MESSAGE/.test(fs.readFileSync(CHECKSUMS, 'utf8')), 'a signature was invented in CHECKSUMS.txt');
});

const failed = results.filter((r) => !r.ok);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' packaging checks passed');
if (failed.length) {
  console.log('FAILURES:');
  for (const f of failed) console.log('  - ' + f.name + ' — ' + (f.error && f.error.message ? f.error.message.split('\n')[0] : f.error));
  console.log('work dir kept for inspection: ' + W);
  process.exit(1);
}
if (report && report.defects.length) {
  console.log('\nRECORDED DEFECTS (not hidden, not fixed in this session):');
  for (const d of report.defects) console.log('  - ' + d.id + ' — ' + d.detail + ' (' + d.error + ')');
}
console.log('artifact dir: ' + DIST1);
process.exit(0);
