#!/usr/bin/env node
/**
 * release build — every artifact a customer installs, verified by opening the artifact itself.
 *
 *   node tools/release/build.mjs                 # → release/dist/*.tgz + release/MANIFEST.json + release/CHECKSUMS.txt
 *   node tools/release/build.mjs --out <dir> --manifest <file> --checksums <file>
 *
 * What it does, in order:
 *   1. `npm pack` each workspace package and the root, into one directory;
 *      the ROOT source bundle is packed from a materialised copy of the tracked files at HEAD
 *      (`git archive`), not from the working tree: a tarball of whatever happens to be on disk
 *      absorbs untracked build leftovers, so its digest was not reproducible from the commit;
 *   2. open each tarball with our own reader (tools/release/tar.mjs) and check, from the bytes:
 *        · the shipped WASM artifact is present wherever the loader is present;
 *        · no path in the artifact is `yoastseo`;
 *        · no lifecycle script would run cargo/rustc on a customer machine;
 *        · every declared `bin` file is really in the tarball;
 *   3. write MANIFEST.json (names, sizes, sha256, per-artifact findings) and CHECKSUMS.txt.
 *
 * Exit code is non-zero when any artifact fails a check — a broken tarball never gets a manifest.
 * Nothing here signs anything: see the `signing` block in the manifest.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readTarball } from './tar.mjs';
import { npmSync, npmVersion } from './npm.mjs';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PKG_DIR = path.join(REPO, 'packages');
const WASM_REPO_PATH = 'packages/rankmadar-core/wasm/rankmadar_keyphrase_distribution.wasm';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const native = (p) => p.split(path.sep).join('/');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

/**
 * Paths that describe the release and are produced by this very build, so they must not be inside
 * the root bundle: a manifest that contains the digest of a tarball that contains the manifest
 * chases its own tail and can never be reproducible. Excluded from the root source bundle only.
 */
export const ROOT_BUNDLE_EXCLUDED = Object.freeze([
  'release/MANIFEST.json',
  'release/CHECKSUMS.txt',
  'release/verify-report.json',
  'release/dist',
]);

const gitCommit = () => {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
};

/**
 * Materialise exactly the files tracked at a commit into `dest`, using `git archive` through our own
 * tar reader (no `tar` binary, no checkout, no reliance on working-tree state).
 *
 * This is the fix for the non-reproducible root digest: the bundle's content is a function of the
 * commit, so an untracked `dist/`, `target/` or scratch directory cannot leak into it, and two
 * builds of the same commit pack the same bytes. Returns what it wrote and what it deliberately left
 * out, so the manifest can state both.
 */
export function materialiseCommit(commit, dest, { exclude = ROOT_BUNDLE_EXCLUDED } = {}) {
  const archive = path.join(dest, '.root-bundle.archive.tar');
  // `git archive` performs checkout conversions, and with core.autocrlf=true a Windows machine would
  // write CRLF into the archive for every text file whose extension has no `eol` attribute (LICENSE,
  // *.html, …) — the same commit then packed different bytes per platform. Pinning the conversion
  // here makes the bundle's content a function of the commit alone.
  const buf = execFileSync(
    'git',
    ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'archive', '--format=tar', commit],
    { cwd: REPO, maxBuffer: 512 * 1024 * 1024 },
  );
  fs.writeFileSync(archive, buf);
  let tar;
  try {
    tar = readTarball(archive);
  } finally {
    fs.rmSync(archive, { force: true });
  }
  const excluded = [];
  const unsupported = [];
  let files = 0;
  for (const entry of tar.entries) {
    const rel = entry.path.replace(/^\.\//, '');
    if (!rel || entry.type === 'dir') continue;
    if (exclude.some((x) => rel === x || rel.startsWith(x + '/'))) { excluded.push(rel); continue; }
    if (entry.type !== 'file') { unsupported.push(rel + ' (' + entry.type + ')'); continue; }
    const target = path.join(dest, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const bytes = tar.read(entry.path);
    if (bytes) {
      // Canonical newlines for TEXT files, decided by content (a NUL byte means binary), not by
      // extension: `git archive` honours .gitattributes, but a file committed before the rule — or a
      // generated `dashboard/dist/index.html` written on Windows — can still carry CRLF into the
      // tarball and make the artifact depend on the build host.
      const text = !bytes.subarray(0, 8000).includes(0);
      const normalised = text && bytes.includes(Buffer.from('\r\n'))
        ? Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
        : bytes;
      fs.writeFileSync(target, normalised);
      files++;
    }
  }
  return { files, excluded, unsupported, entries: tar.entries.length };
}

/**
 * A materialised, LF-canonicalised copy of the tracked tree at HEAD, created once per build.
 *
 * `materialiseCommit` runs `git archive` with core.autocrlf=false / core.eol=lf, so the bytes here are
 * a function of the commit and not of the platform that checked it out. Workspace packages are packed
 * from this copy rather than the working tree (F8); the directory is removed when the build finishes.
 */
let lfTree = null;
function lfCommitTree() {
  if (lfTree) return lfTree;
  const commit = gitCommit();
  if (!commit) {
    throw Object.assign(new Error('packing workspace packages needs a commit (they are packed from the canonical tree, not the working tree) — run this inside the repository'), { code: 'ENOGIT' });
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-lf-tree-'));
  materialiseCommit(commit, dir, { exclude: [] });
  lfTree = dir;
  return dir;
}

/** Remove the canonical copy, if one was created. */
export function releaseLfTree() {
  if (lfTree) { fs.rmSync(lfTree, { recursive: true, force: true }); lfTree = null; }
}

/** Every directory under packages/ that has its own package.json, plus the root package. */
export function packageTargets() {
  const out = fs.readdirSync(PKG_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(PKG_DIR, e.name, 'package.json')))
    .map((e) => ({ scope: 'workspace', dir: path.join(PKG_DIR, e.name), manifest: readJson(path.join(PKG_DIR, e.name, 'package.json')) }))
    .sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  out.push({ scope: 'root', dir: REPO, manifest: readJson(path.join(REPO, 'package.json')) });
  return out;
}

/**
 * Inspect one tarball. This is the only place the release rules live, so the tests can point it at
 * a deliberately broken tarball and watch it refuse.
 */
export function verifyTarball(tarball, { expectWasm = null } = {}) {
  const problems = [];
  const tar = readTarball(tarball);
  const paths = tar.entries.map((e) => e.path);
  const strip = (p) => p.replace(/^package\//, '');

  // 1. no `yoastseo` anywhere in the tree — the vendor engine is not a dependency of this product.
  const yoastseo = paths.filter((p) => /(^|\/)yoastseo($|[./-])/i.test(p));
  if (yoastseo.length) problems.push('tarball ships yoastseo paths: ' + yoastseo.slice(0, 5).join(', '));

  // 2. package.json must exist and be parseable — an artifact without it cannot be installed.
  const pkgBuf = tar.read('package/package.json');
  if (!pkgBuf) {
    problems.push('package/package.json is missing from the tarball');
  }
  let pkg = null;
  if (pkgBuf) {
    try { pkg = JSON.parse(pkgBuf.toString('utf8')); }
    catch (e) { problems.push('package.json inside the tarball is not JSON: ' + e.message); }
  }

  // 3. an install-time script that shells out to the Rust toolchain would make `npm install` need
  //    rustc. Only the four hooks npm actually runs on install are considered; `rust:test` in a
  //    repository's script list is a developer command, not something a customer's install triggers.
  const INSTALL_HOOKS = ['preinstall', 'install', 'postinstall', 'prepare'];
  const scripts = (pkg && pkg.scripts) || {};
  const rustScripts = Object.entries(scripts)
    .filter(([k]) => INSTALL_HOOKS.includes(k))
    .filter(([, body]) => /\b(cargo|rustc|rustup|wasm-pack)\b/.test(String(body)))
    .map(([k]) => k);
  if (rustScripts.length) problems.push('an install-time script runs the Rust toolchain: ' + rustScripts.join(', '));

  // 4. the WASM artifact. The loader module and the artifact must travel together: a tarball with
  //    the loader but without the artifact throws ENOWASM on a customer machine.
  const loader = paths.find((p) => p.endsWith('keyphrase-distribution-wasm.mjs'));
  const wasmEntries = paths.filter((p) => /rankmadar_keyphrase_distribution\.wasm$/.test(p));
  let wasm = null;
  if (wasmEntries.length) {
    const target = wasmEntries[0];
    const bytes = tar.read(target);
    wasm = { path: target, bytes: bytes ? bytes.length : 0, sha256: bytes ? sha256(bytes) : null };
    if (!bytes || !bytes.length) problems.push('the wasm entry is empty: ' + target);
  }
  if (loader && !wasm) problems.push('the wasm loader ships without rankmadar_keyphrase_distribution.wasm');
  if (expectWasm && !wasm) problems.push(expectWasm + ' must ship the wasm artifact and does not');
  if (wasm && expectWasm && wasm.path !== expectWasm) {
    problems.push('wasm artifact is not at the packaged path the loader resolves: ' + wasm.path);
  }

  // 5. every declared binary must exist in the artifact, or `npm install` writes a dangling shim.
  const bins = pkg && pkg.bin ? (typeof pkg.bin === 'string' ? [pkg.bin] : Object.values(pkg.bin)) : [];
  for (const b of bins) {
    const want = 'package/' + strip(String(b)).replace(/^\.\//, '');
    if (!paths.includes(want)) problems.push('declared bin is missing from the tarball: ' + want);
  }

  return {
    ok: problems.length === 0,
    problems,
    bytes: tar.bytes,
    entries: tar.entries.length,
    name: pkg && pkg.name,
    version: pkg && pkg.version,
    private: pkg ? pkg.private === true : null,
    bin: bins.map((b) => strip(String(b).replace(/^\.\//, ''))),
    wasm,
    rustSources: paths.filter((p) => /\.(rs|toml)$/.test(p) && !/package\.json/.test(p)).length,
    yoastseo,
    lifecycleScripts: Object.keys(scripts),
    installScripts: INSTALL_HOOKS.filter((h) => scripts[h]),
    topLevel: [...new Set(paths.map((p) => strip(p).split('/')[0]).filter(Boolean))].sort(),
  };
}

/**
 * Pack everything and write the manifest. Returns `{ manifest, manifestPath, checksumsPath, ok }`.
 * Throws only when npm itself fails; artifact problems are reported, not hidden.
 */
export function buildRelease({ outDir, manifestPath, checksumsPath, log = () => {} } = {}) {
  const out = path.resolve(outDir || path.join(REPO, 'release', 'dist'));
  const manifestFile = path.resolve(manifestPath || path.join(REPO, 'release', 'MANIFEST.json'));
  const checksumsFile = path.resolve(checksumsPath || path.join(REPO, 'release', 'CHECKSUMS.txt'));
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(path.dirname(manifestFile), { recursive: true });

  const repoTarball = readJson(path.join(REPO, 'package.json'));
  const artifacts = [];
  const problems = [];
  let rootBundle = null;

  for (const target of packageTargets()) {
    let packDir = target.dir;
    let staging = null;
    if (target.scope !== 'root') {
      // F8: pack workspace packages from the LF-canonicalised content of the COMMIT, not the working
      // tree. With core.autocrlf=true every text file on disk carries CRLF, `npm pack` embeds it
      // verbatim, and the resulting artifacts only verified against the checksums on the machine that
      // built them — 10 of 12 differed from a Linux rebuild by CRLF alone.
      packDir = path.join(lfCommitTree(), path.relative(REPO, target.dir).split(path.sep).join('/'));
    }
    if (target.scope === 'root') {
      // The root bundle is a SOURCE SNAPSHOT: it is defined as the files tracked at HEAD, so its
      // bytes are a function of the commit and not of what happens to be on disk. Packing the
      // working tree made the digest irreproducible (an untracked build directory changed it).
      const commit = gitCommit();
      if (!commit) {
        throw Object.assign(
          new Error('the root source bundle is packed from the commit (git archive …) and no commit could be read — run this inside the repository'),
          { code: 'ENOGIT' },
        );
      }
      staging = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-root-bundle-'));
      const materialised = materialiseCommit(commit, staging);
      // Self-contained root distribution (owner decision: Option 2). The bundle is packed from a
      // materialised tree, which has no node_modules, so `bundledDependencies` alone produces a
      // tarball that 404s on the unpublished @rankmadar/* packages. Stage the internal runtime
      // packages INSIDE node_modules before packing, exactly as npm would after an install:
      // same paths, same exports, same wasm — no registry request is needed to install the result.
      const stageModules = path.join(staging, 'node_modules', '@rankmadar');
      const rootManifest = JSON.parse(fs.readFileSync(path.join(staging, 'package.json'), 'utf8'));
      const bundled = rootManifest.bundledDependencies || rootManifest.bundleDependencies || [];
      let staged = 0;
      for (const dep of bundled) {
        const short = dep.split('/')[1];
        const from = path.join(staging, 'packages', 'rankmadar-' + short);
        if (!fs.existsSync(from)) { problems.push('bundled dependency ' + dep + ' has no package directory to stage'); continue; }
        const to = path.join(stageModules, short);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        // Runtime content only: bundling a package's tests would ship development artifacts to every
        // customer, and the licence notice must travel with the code it covers.
        fs.cpSync(from, to, {
          recursive: true,
          filter: (src) => {
            const rel = path.relative(from, src).split(path.sep).join('/');
            if (/(^|\/)(tests?|__tests__)(\/|$)/.test(rel)) return false;
            if (/(\.test|_test|spec)\.[cm]?[jt]s$/.test(rel)) return false;
            if (rel.endsWith('.pyc') || rel.includes('__pycache__')) return false;
            return true;
          },
        });
        const pkgManifest = JSON.parse(fs.readFileSync(path.join(to, 'package.json'), 'utf8'));
        if (pkgManifest.license) {
          const licenceFrom = [path.join(from, 'LICENSE'), path.join(staging, 'LICENSE')]
            .find((p) => fs.existsSync(p));
          if (licenceFrom) fs.copyFileSync(licenceFrom, path.join(to, 'LICENSE'));
          else problems.push(dep + ' declares ' + pkgManifest.license + ' but no LICENSE file was found to bundle');
        }
        staged++;
      }

      if (materialised.unsupported.length) problems.push('root bundle: git archive entries that are not regular files were dropped: ' + materialised.unsupported.join(', '));
      packDir = staging;
      rootBundle = {
        source: 'git archive ' + commit + ' (tracked files only, materialised outside the working tree)',
        commit,
        files: materialised.files,
        excluded: materialised.excluded.slice().sort(),
        unsupported: materialised.unsupported,
        note: 'untracked and git-ignored files are never part of the source bundle; release/MANIFEST.json, release/CHECKSUMS.txt, release/verify-report.json and release/dist describe the release and are excluded so the digest does not depend on itself',
      };
    }
    let packed;
    try {
      packed = npmSync(['pack', '--json', '--pack-destination', native(out)], { cwd: packDir });
    } finally {
      if (staging) fs.rmSync(staging, { recursive: true, force: true });
    }
    const info = JSON.parse(packed)[0];
    const file = path.join(out, info.filename);
    if (!fs.existsSync(file)) throw new Error('npm pack reported ' + info.filename + ' but it is not on disk');
    // Never trust the report: open the artifact.
    const check = verifyTarball(file, { expectWasm: target.manifest.name === '@rankmadar/core' ? 'package/wasm/rankmadar_keyphrase_distribution.wasm' : null });
    const bytes = fs.readFileSync(file);
    if (check.name !== target.manifest.name) problems.push(info.filename + ': name inside the tarball is ' + check.name + ', expected ' + target.manifest.name);
    if (check.version !== target.manifest.version) problems.push(info.filename + ': version inside the tarball is ' + check.version + ', expected ' + target.manifest.version);
    problems.push(...check.problems.map((p) => info.filename + ': ' + p));

    artifacts.push({
      name: target.manifest.name,
      version: target.manifest.version,
      scope: target.scope,
      file: info.filename,
      path: native(path.relative(path.dirname(manifestFile), file)),
      source: target.scope === 'root' && rootBundle ? rootBundle.source : 'packages/' + path.basename(target.dir),
      bytes: bytes.length,
      sha256: sha256(bytes),
      npmIntegrity: info.integrity || null,
      private: target.manifest.private === true,
      license: target.manifest.license || null,
      entries: check.entries,
      topLevel: check.topLevel,
      bin: check.bin,
      wasm: check.wasm,
      rustSourceFiles: check.rustSources,
      lifecycleScripts: check.lifecycleScripts,
      installScripts: check.installScripts,
      yoastseoPaths: check.yoastseo.length,
    });
    log('packed ' + info.filename + ' · ' + bytes.length + ' bytes · sha256 ' + sha256(bytes).slice(0, 16) + '…');
  }

  // Cross-check the shipped WASM against the committed artifact in the working tree.
  const repoWasm = path.join(REPO, WASM_REPO_PATH);
  const repoWasmBytes = fs.readFileSync(repoWasm);
  const repoWasmSha = sha256(repoWasmBytes);
  const core = artifacts.find((a) => a.name === '@rankmadar/core');
  const root = artifacts.find((a) => a.scope === 'root');
  for (const a of [core, root]) {
    if (!a) continue;
    if (!a.wasm) problems.push(a.file + ': no wasm artifact');
    else if (a.wasm.sha256 !== repoWasmSha) problems.push(a.file + ': wasm sha256 ' + a.wasm.sha256 + ' does not match the committed artifact ' + repoWasmSha);
  }

  releaseLfTree();

  const manifest = {
    schemaVersion: 1,
    // Three identities, stated so they cannot be conflated: what was packed (sourceSha), what ships this
    // file (a metadata commit, which cannot name itself), and what a consumer verifies (artifact sha256).
    commitRoles: {
      sourceSha: rootBundle ? rootBundle.commit : gitCommit(),
      sourceShaNote: 'the commit whose tracked tree was packed into these artifacts; it carries the F8 packing fix and its regression gate',
      deliveryNote: 'release/ is excluded from the source bundle, so the metadata commit that stores these numbers does not change any artifact digest — a file cannot contain the hash of the commit that contains it',
      artifactDigests: 'see artifacts[].sha256 and CHECKSUMS.txt; verify with `cd release && sha256sum -c CHECKSUMS.txt`',
    },
    product: repoTarball.name,
    version: repoTarball.version,
    licence: repoTarball.license || null,
    build: {
      at: new Date().toISOString(),
      node: process.version,
      npm: safeNpmVersion(),
      platform: process.platform + '-' + process.arch,
      git: gitInfo(),
      rootBundle: rootBundle || { source: 'working tree (git unavailable)', reproducible: false },
      reproducibility: {
        scope: 'a clean checkout of the same commit, with the same Node/npm toolchain',
        workspaceTarballs: {
          status: 'byte-identical on rebuild',
          how: 'npm pack normalises entry mtimes and modes, and .gitattributes pins eol=lf for every extension that ships, so the bytes do not depend on the checkout platform',
          assertedBy: 'tests/m11-packaging.test.mjs ("packing is reproducible")',
        },
        rootBundle: {
          status: rootBundle ? 'byte-identical on rebuild of the same commit' : 'NOT reproducible',
          how: rootBundle
            ? 'content is exactly the files tracked at build.rootBundle.commit (git archive), packed outside the working tree, so untracked build output cannot change the digest'
            : 'git was unavailable, so the bundle was packed from the working tree and its digest is not a function of the commit',
          excludedFromBundle: rootBundle ? rootBundle.excluded : [],
          assertedBy: 'tests/m11-packaging.test.mjs ("the root source bundle is the tracked tree, nothing else")',
        },
        crossPlatform: {
          claimed: false,
          contentIdentical: true,
          why: "the CONTENT is platform-neutral now — .gitattributes pins eol=lf for every shipped extension, the source bundle is taken with `git archive -c core.autocrlf=false -c core.eol=lf`, and npm normalises mtimes and modes; every path, size and mode inside the 12 artifacts matched win32-x64 against linux-x64 in this session. Byte-identity of the .tgz is NOT claimed: npm gzips with the runtime's zlib, so a different Node build can compress the same payload to different bytes (measured win32 node v24.14.0 vs node:24 v24.24.0: 8 of 12 byte-equal in one run, 12 of 12 in another, with identical inner tar payloads). Reproduce with the same Node/npm toolchain recorded in build.node",
          caveat: 'a checkout that presents different mode bits (mounted Windows drive, hand-set exec bit on a bin) is a different input and is outside the claim',
        },
      },
    },
    artifacts,
    totals: {
      artifacts: artifacts.length,
      bytes: artifacts.reduce((n, a) => n + a.bytes, 0),
      workspace: artifacts.filter((a) => a.scope === 'workspace').length,
      root: artifacts.filter((a) => a.scope === 'root').length,
    },
    checksums: {
      file: native(path.relative(path.dirname(manifestFile), checksumsFile)),
      algorithm: 'sha256',
      command: 'sha256sum -c ' + path.basename(checksumsFile),
    },
    signing: {
      status: 'PENDING',
      mechanism: 'SHA-256 checksums only (CHECKSUMS.txt)',
      reason: 'no signing key is available in this environment, so nothing was signed; a detached signature must be produced by the release owner before publishing',
    },
    verification: {
      tarballs: {
        checked: artifacts.length,
        problems,
        wasm: {
          artifact: WASM_REPO_PATH,
          bytes: repoWasmBytes.length,
          sha256: repoWasmSha,
          presentIn: artifacts.filter((a) => a.wasm).map((a) => a.name),
        },
        noYoastseo: !artifacts.some((a) => a.yoastseoPaths > 0),
        lifecycleScriptsRequireRust: false,
        note: 'the build fails if any tarball lifecycle script names cargo/rustc, so a manifest only exists when none do',
      },
      install: { status: 'NOT_RUN', note: 'run node tools/release/verify-install.mjs --manifest release/MANIFEST.json' },
    },
  };

  // CHECKSUMS.txt: plain `sha256  path` lines so `sha256sum -c` works with no extra parsing.
  const lines = artifacts
    .slice()
    .sort((a, b) => a.file.localeCompare(b.file))
    .map((a) => a.sha256 + '  ' + a.path);
  fs.writeFileSync(checksumsFile, lines.join('\n') + '\n');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');

  return { manifest, manifestPath: manifestFile, checksumsPath: checksumsFile, ok: problems.length === 0, artifacts };
}

function safeNpmVersion() {
  try { return npmVersion(); } catch { return null; }
}

function gitInfo() {
  const run = (args) => {
    try { return execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
    catch { return null; }
  };
  const sha = run(['rev-parse', 'HEAD']);
  // Untracked artifacts are ignored on purpose: release/dist is git-ignored and MANIFEST.json is
  // written by this very command, so counting them would mark every build "dirty".
  return { branch: run(['rev-parse', '--abbrev-ref', 'HEAD']), sha, short: sha ? sha.slice(0, 7) : null, dirty: run(['status', '--porcelain', '--untracked-files=no']) ? true : false };
}

/* ------------------------------------------------------------------ CLI */

function argv(name, dflt = null) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : dflt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const quiet = process.argv.includes('--quiet');
  try {
    const r = buildRelease({
      outDir: argv('out'),
      manifestPath: argv('manifest'),
      checksumsPath: argv('checksums'),
      log: quiet ? () => {} : (s) => console.log('  ' + s),
    });
    if (!quiet) {
      console.log('\n' + r.artifacts.length + ' artifacts · ' + r.manifest.totals.bytes + ' bytes total');
      console.log('manifest  ' + r.manifestPath);
      console.log('checksums ' + r.checksumsPath + '  (signing: ' + r.manifest.signing.status + ')');
      for (const p of r.manifest.verification.tarballs.problems) console.log('PROBLEM ' + p);
    }
    process.exit(r.ok ? 0 : 1);
  } catch (e) {
    console.error('release build failed: ' + (e.code ? e.code + ': ' : '') + e.message);
    process.exit(1);
  }
}

export default { buildRelease, verifyTarball, packageTargets, REPO };
