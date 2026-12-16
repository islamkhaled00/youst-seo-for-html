#!/usr/bin/env node
/**
 * install verification — the release candidate is installed where a customer would install it:
 * a brand-new npm project OUTSIDE this repository, with no link back to the workspace, and then
 * exercised through the installed copies only.
 *
 *   node tools/release/verify-install.mjs                       # uses release/dist
 *   node tools/release/verify-install.mjs --tarballs <dir> --work <outside-dir>
 *   node tools/release/verify-install.mjs --manifest release/MANIFEST.json   # records the result
 *
 * What is proven, all of it from the installed tree and via real process exit codes:
 *   · npm resolves the workspace tarballs into real directories (not symlinks into the repo);
 *   · no `yoastseo` anywhere in the installed tree or the lockfile;
 *   · the WASM artifact is on disk, with the same sha256 as the committed artifact;
 *   · the analyzer runs — twice, deterministically — with cargo/rustc removed from PATH; the child
 *     environment is asserted to have no Rust resolver, whether the host had one to remove or
 *     never had one at all. A clean host with no Rust toolchain is the environment this gate must
 *     pass in: requiring Rust here would certify the opposite of the product's claim;
 *   · the CLI (init → analyze → export), the installer (plan → apply), the plugin SDK, the editor
 *     and every other shipped package load and answer from the installed copy;
 *   · the root source tarball installs on its own and carries the same wasm + adapters.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { npmTry } from './npm.mjs';
import { readTarball } from './tar.mjs';
import { verifyTarball } from './build.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WIN = process.platform === 'win32';
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const native = (p) => p.split(path.sep).join('/');

const insideRepo = (p) => {
  const r = path.resolve(REPO);
  const t = path.resolve(p);
  return t === r || t.startsWith(r + path.sep);
};

function argv(name, dflt = null) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : dflt;
}

/** PATH without the Rust toolchain, and proof of what was removed. */
export function stripRust(env = process.env) {
  const key = Object.keys(env).find((k) => /^path$/i.test(k)) || 'PATH';
  const sep = path.delimiter;
  const removed = [];
  const kept = String(env[key] || '').split(sep).filter((entry) => {
    if (!entry) return false;
    if (/(^|[\\/])\.?cargo([\\/]|$)|rustup|rust-anything|\.rustup/i.test(entry)) { removed.push(entry); return false; }
    return true;
  });
  const clean = Object.assign({}, env, { [key]: kept.join(sep) });
  for (const k of ['CARGO_HOME', 'RUSTUP_HOME', 'RUSTFLAGS', 'RUSTC', 'CARGO']) delete clean[k];
  return { env: clean, removed, path: clean[key] };
}

function which(name, env) {
  const r = spawnSync(WIN ? 'where' : 'which', [name], { env, encoding: 'utf8' });
  return { found: r.status === 0, out: String(r.stdout || '').trim().split('\n')[0] || null };
}

/**
 * The Rust-independence gate, on its own so a test can point it at a clean host cheaply.
 *
 * Rust being installed is NOT a requirement: the product ships a WASM artifact precisely so a
 * customer never needs cargo. So there are two honest cases and both must pass —
 *   · the host has cargo/rustc → the strip removes them and the chain proves they are gone;
 *   · the host has none             → nothing to remove, and the analysis below still runs, which is
 *                                    the stronger proof.
 * The only failing case is a PATH from which a present toolchain was NOT removed.
 */
export function rustGate(env = process.env) {
  const before = { cargo: which('cargo', env), rustc: which('rustc', env) };
  const rustOnHost = before.cargo.found || before.rustc.found;
  const stripped = stripRust(env);
  const after = { cargo: which('cargo', stripped.env), rustc: which('rustc', stripped.env) };
  const checks = [
    {
      name: 'no cargo/rustc is resolvable in the environment the analyzer runs in',
      ok: !after.cargo.found && !after.rustc.found,
      detail: {
        rustOnHost,
        presentBefore: { cargo: before.cargo.found, rustc: before.rustc.found },
        removedFromPath: stripped.removed,
        note: rustOnHost
          ? 'a toolchain was on the host and is provably gone from the analyzer environment'
          : 'the host has no Rust toolchain at all — the required state for a customer machine',
      },
    },
  ];
  return { checks, env: stripped.env, before, after, rustOnHost, removed: stripped.removed };
}

/** Run a script with the packaged node binary, in the installed project, and capture the truth. */
function runNode(scriptArgs, { cwd, env, timeout = 120000 } = {}) {
  const r = spawnSync(process.execPath, scriptArgs, { cwd, env, encoding: 'utf8', timeout });
  return { status: r.status, stdout: String(r.stdout || ''), stderr: String(r.stderr || ''), error: r.error ? String(r.error.message) : null };
}

function writeFile(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function walk(dir, onEntry, depth = 0) {
  if (depth > 12) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (onEntry(p, e) === false) continue;
    if (e.isDirectory()) walk(p, onEntry, depth + 1);
  }
}

const PROOF_ANALYZE = String.raw`
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { analyzeIndependent, pickMeta, contentRoot, stripToText } from '@rankmadar/core';

const FILLER = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the audit record travelling with the goods.';
const body = Array.from({ length: 9 }, (_, i) => '<p>' + (i < 6 ? 'PET bottles ' : '') + 'Line ' + i + ' — ' + FILLER + '</p>').join('\n');
const html = '<!doctype html><html lang="en"><head><title>PET bottles for export</title>' +
  '<meta name="description" content="Food-grade PET bottles with full traceability for European bottlers.">' +
  '<link rel="canonical" href="https://client.test/pet-bottles/"></head>' +
  '<body><main><h1>PET bottles for export</h1>' + body + '</main></body></html>';

const meta = pickMeta(html);
const text = stripToText(contentRoot(html));
const options = {
  content: text, title: meta.title, description: meta.description, keyphrase: 'PET bottles',
  slug: 'pet-bottles', lang: 'en', permalink: 'https://client.test/pet-bottles/',
};
const a = await analyzeIndependent(options);
const b = await analyzeIndependent(options);
const wasm = path.resolve('node_modules/@rankmadar/core/wasm/rankmadar_keyphrase_distribution.wasm');
const buf = fs.readFileSync(wasm);
process.stdout.write(JSON.stringify({
  engine: a.engine,
  scores: a.scores,
  checks: { seo: a.checks.seo.length, readability: a.checks.readability.length },
  ratings: [...new Set([...a.checks.seo, ...a.checks.readability].map((c) => c.rating))].sort(),
  distribution: a.distribution ? a.distribution.state : null,
  deterministic: JSON.stringify(a.scores) === JSON.stringify(b.scores) && JSON.stringify(a.checks) === JSON.stringify(b.checks),
  words: text.split(/\s+/).filter(Boolean).length,
  meta: { title: meta.title, canonical: meta.canonical || null },
  wasm: { path: wasm, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') },
}));
`;

const PROOF_MODULES = String.raw`
import path from 'node:path';
import crypto from 'node:crypto';
const out = {};
const fail = (name, e) => { out[name] = { ok: false, error: (e && (e.code || e.message)) || String(e) }; };

try {
  const { openStore } = await import('@rankmadar/store');
  const store = await openStore(path.join(process.cwd(), 'verify-store'));
  await store.setSite({ name: 'Client', baseUrl: 'https://client.test' });
  await store.put({ url: '/pet-bottles/', slug: 'pet-bottles', title: 'PET bottles' });
  const listed = store.list();
  out.store = { ok: true, pages: listed.total, title: store.byUrl('/pet-bottles/').title, schemaVersion: store.state.schemaVersion };
  await store.close();
} catch (e) { fail('store', e); }

try {
  const auth = await import('@rankmadar/auth');
  out.auth = { ok: true, roles: Object.keys(auth.ROLES).length, ownerEdits: auth.can('platform_owner', 'metadata.edit'), viewerEdits: auth.can('viewer', 'metadata.edit') };
} catch (e) { fail('auth', e); }

try {
  const integ = await import('@rankmadar/integrations');
  const robots = integ.buildRobotsTxt({
    settings: { groups: [{ userAgent: ['*'], rules: [{ type: 'disallow', path: '/admin' }] }], sitemaps: ['https://client.test/sitemap.xml'] },
    baseUrl: 'https://client.test',
  });
  // The vault is the surface that broke first (it imports @rankmadar/auth/mfa): prove the crypto really
  // round-trips from the installed copies, not just that the module loaded.
  const vaultModule = await import('@rankmadar/integrations/vault');
  const vault = vaultModule.createVault({ port: vaultModule.memoryPort(), key: crypto.randomBytes(32) });
  await vault.put({ tenantId: 't1', websiteId: 'w1', kind: 'psi_api_key', value: 'secret-123' });
  const fetched = await vault.get({ tenantId: 't1', websiteId: 'w1', kind: 'psi_api_key' });
  out.integrations = {
    ok: true,
    robotsHasSitemap: /Sitemap:/i.test(robots),
    states: Object.keys(integ.STATES).length,
    vaultRoundTrip: fetched && fetched.value === 'secret-123',
    encrypted: vault.encrypted,
  };
} catch (e) { fail('integrations', e); }

try {
  const next = await import('@rankmadar/next');
  const page = next.processPage('<html><head><title>Hi</title></head><body><h1>Pet bottles</h1><p>A sentence about bottles.</p></body></html>', { url: '/', base: 'https://client.test' });
  out.next = { ok: true, htmlBytes: page.html.length, changed: Array.isArray(page.changed) ? page.changed.length : -1 };
} catch (e) { fail('next', e); }

try {
  const adapters = await import('@rankmadar/adapters');
  out.adapters = { ok: true, contract: adapters.CONTRACT_VERSION, names: adapters.ADAPTER_NAMES.length, factory: typeof adapters.createMetadataSource };
} catch (e) { fail('adapters', e); }

try {
  const github = await import('@rankmadar/github');
  const cfg = await import('@rankmadar/github/config');
  // metadata.mjs is the module that imports @rankmadar/core/engine/patch.js: a real proposal proves the
  // patch helper is reachable through the package specifier from an installed copy, not just that
  // the import statement parsed.
  const md = await import('@rankmadar/github/metadata');
  const longTitle = 'x'.repeat(80);
  const proposal = md.proposeMetadata({ source: '<html><head><title>' + longTitle + '</title></head><body><h1>PET bottles for export</h1><p>Food-grade bottles with traceability.</p></body></html>' });
  out.github = {
    ok: true,
    integration: typeof github.createGithubIntegration,
    configExports: Object.keys(cfg).length,
    proposalChanged: Array.isArray(proposal.changed) ? proposal.changed.length : -1,
  };
} catch (e) { fail('github', e); }

try {
  const cli = await import('@rankmadar/cli');
  out.cli = { ok: true, main: typeof cli.main, analyze: typeof cli.analyze, scan: typeof cli.scan };
} catch (e) { fail('cli', e); }

try {
  const editor = await import('@rankmadar/editor');
  const page = editor.editorHtml({ lang: 'en' });
  const js = editor.editorAsset('editor.js');
  const css = editor.editorAsset('editor.css');
  out.editor = { ok: true, version: editor.EDITOR_VERSION, assets: editor.EDITOR_ASSETS.length, pageBytes: page.length, jsBytes: js.length, cssBytes: css.length, pageHasMount: /rankmadar|editor/i.test(page) };
} catch (e) { fail('editor', e); }

try {
  const sdk = await import('@rankmadar/plugin-sdk');
  const registry = sdk.createRegistry({ allowedPermissions: ['metadata.read'] });
  registry.register({
    name: 'seo-notes', version: '1.0.0', main: 'index.mjs',
    hooks: ['analysis:afterRun'], permissions: ['metadata.read'],
    handlers: { 'analysis:afterRun': () => ({ noted: true }) },
  });
  const ran = await registry.run('analysis:afterRun', { page: { url: '/pet-bottles/' } });
  out.sdk = { ok: true, registered: registry.list().length, ran: ran.length, ranOk: !!(ran[0] && ran[0].ok), hooks: registry.hooks().length };
} catch (e) { fail('sdk', e); }

process.stdout.write(JSON.stringify(out));
`;

const PROOF_NO_WASM = String.raw`
import { analyzeIndependent } from '@rankmadar/core';
try {
  await analyzeIndependent({ content: 'PET bottles shipped weekly. '.repeat(40), title: 'PET bottles', description: 'x', keyphrase: 'PET bottles', slug: 'x', lang: 'en', permalink: 'https://x.test/' });
  process.stdout.write(JSON.stringify({ threw: false, code: null }));
} catch (e) {
  process.stdout.write(JSON.stringify({ threw: true, code: e.code || null, message: e.message }));
}
`;

/* ------------------------------------------------------------------ checks */

function makeChecks() {
  const checks = [];
  const add = (name, ok, detail = null) => { checks.push({ name, ok: !!ok, detail }); return ok; };
  return { checks, add };
}

export function verifyInstall({ tarballsDir, work, manifestPath = null, env = process.env, log = () => {} }) {
  const tarballs = path.resolve(tarballsDir || path.join(REPO, 'release', 'dist'));
  if (!fs.existsSync(tarballs)) throw Object.assign(new Error('no tarball directory: ' + tarballs + ' (run node tools/release/build.mjs first)'), { code: 'ENOTARBALLS' });

  const workDir = path.resolve(work || path.join(os.tmpdir(), 'rankmadar-rc-verify-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex')));
  if (insideRepo(workDir)) throw Object.assign(new Error('the verification project must live OUTSIDE the repository: ' + workDir), { code: 'EINSIDEREPO' });
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });

  const manifest = manifestPath && fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;
  const files = fs.readdirSync(tarballs).filter((f) => f.endsWith('.tgz')).sort();
  if (!files.length) throw Object.assign(new Error('no tarballs in ' + tarballs), { code: 'ENOTARBALLS' });

  const artifacts = files.map((f) => {
    const full = path.join(tarballs, f);
    const buf = fs.readFileSync(full);
    const pkg = readTarball(full).read('package/package.json');
    const meta = pkg ? JSON.parse(pkg.toString('utf8')) : {};
    return { file: f, path: full, bytes: buf.length, sha256: sha256(buf), name: meta.name || null, version: meta.version || null, isRoot: Array.isArray(meta.workspaces) || (meta.dependencies && Object.values(meta.dependencies).some((v) => String(v).startsWith('file:'))) };
  });
  const rootArtifacts = artifacts.filter((a) => a.isRoot);
  const workspaceArtifacts = artifacts.filter((a) => !a.isRoot);

  const { checks, add } = makeChecks();
  const defects = [];
  // Declared here because finish() runs on the early-return path too, before the Rust gate below.
  let rustOnHost = null;
  let rustBefore = null;
  log('work dir      ' + workDir);
  log('tarballs      ' + artifacts.length + ' (' + workspaceArtifacts.length + ' workspace + ' + rootArtifacts.length + ' root)');

  // 0. every artifact matches the manifest, when one is given
  if (manifest) {
    const byFile = new Map((manifest.artifacts || []).map((a) => [a.file, a]));
    const mismatched = artifacts.filter((a) => !byFile.has(a.file) || byFile.get(a.file).sha256 !== a.sha256);
    add('installed tarballs match MANIFEST.json sha256', mismatched.length === 0, mismatched.map((a) => a.file));
  }

  /* ---- customer project: workspace tarballs, no workspace field ---- */
  const customer = path.join(workDir, 'customer');
  writeFile(path.join(customer, 'package.json'), JSON.stringify({ name: 'rankmadar-rc-customer', version: '0.0.0', private: true, description: 'throwaway project outside the RankMadar repository' }, null, 2) + '\n');

  const installArgs = ['install', '--no-audit', '--no-fund', ...workspaceArtifacts.map((a) => a.path)];
  const install = npmTry(installArgs, { cwd: customer });
  add('npm install of the workspace tarballs exits 0', install.status === 0, install.status === 0 ? null : install.stderr.slice(-800));
  if (install.status !== 0) return finish({ checks, workDir, artifacts, customer, manifestPath });

  const nodeModules = path.join(customer, 'node_modules');
  const scoped = fs.existsSync(path.join(nodeModules, '@rankmadar')) ? fs.readdirSync(path.join(nodeModules, '@rankmadar')).sort() : [];
  add('all workspace packages are installed', scoped.length === workspaceArtifacts.length, scoped);

  const installedCore = path.join(nodeModules, '@rankmadar', 'core');
  const realCore = fs.realpathSync(installedCore);
  add('the installed copy is a real directory, not a link into the repository', !insideRepo(realCore) && realCore.startsWith(workDir), native(realCore));

  // 1. yoastseo must not exist in the tree, in the lockfile, or in any package's manifest
  const yoastHits = [];
  walk(nodeModules, (p, e) => { if (/^yoastseo($|[.-])/i.test(e.name)) yoastHits.push(native(path.relative(customer, p))); });
  const lock = path.join(customer, 'package-lock.json');
  const lockHasYoast = fs.existsSync(lock) && /yoastseo/i.test(fs.readFileSync(lock, 'utf8'));
  add('node_modules/yoastseo does not exist', !fs.existsSync(path.join(nodeModules, 'yoastseo')) && yoastHits.length === 0, yoastHits);
  add('package-lock.json does not mention yoastseo', !lockHasYoast, lockHasYoast ? 'lockfile mentions it' : null);

  // 2. the WASM artifact is on disk with the committed digest
  const wasmPath = path.join(installedCore, 'wasm', 'rankmadar_keyphrase_distribution.wasm');
  const wasmBuf = fs.existsSync(wasmPath) ? fs.readFileSync(wasmPath) : null;
  const expectedWasm = manifest && manifest.verification && manifest.verification.tarballs && manifest.verification.tarballs.wasm
    ? manifest.verification.tarballs.wasm.sha256.replace(/^sha256:/, '') : null;
  add('the WASM artifact is installed at @rankmadar/core/wasm', !!wasmBuf && wasmBuf.length > 100000, wasmBuf ? wasmBuf.length + ' bytes' : 'missing');
  if (wasmBuf && expectedWasm) add('installed WASM sha256 matches the committed artifact', sha256(wasmBuf) === expectedWasm, { got: sha256(wasmBuf), want: expectedWasm });

  // 3. nothing in the tree needs the Rust toolchain at install time
  const rustInstallScripts = [];
  walk(nodeModules, (p, e) => {
    if (e.name !== 'package.json' || p.includes(path.sep + 'node_modules' + path.sep + 'node_modules')) return false;
    try {
      const pkg = JSON.parse(fs.readFileSync(p, 'utf8'));
      for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) {
        if (pkg.scripts && pkg.scripts[hook] && /\b(cargo|rustc|rustup|wasm-pack)\b/.test(String(pkg.scripts[hook]))) rustInstallScripts.push(native(path.relative(customer, p)) + ':' + hook);
      }
    } catch { /* a package.json we cannot parse is not ours to police here */ }
    return true;
  });
  add('no installed package runs the Rust toolchain at install time', rustInstallScripts.length === 0, rustInstallScripts);

  /* ---- the stripped-PATH environment ---- */
  // Rust on the host is NOT required (see rustGate): the gate is that the analyzer's environment
  // has no cargo/rustc resolver, which holds both when a toolchain was stripped and when the host
  // never had one. `env` lets a test model a clean Linux host on a machine that has Rust.
  const gate = rustGate(env);
  const stripped = { env: gate.env, removed: gate.removed };
  rustBefore = gate.before;
  rustOnHost = gate.rustOnHost;
  for (const c of gate.checks) add(c.name, c.ok, c.detail);

  // 4. the analyzer, twice, deterministic, through the packaged module, with no Rust on PATH
  writeFile(path.join(customer, 'verify', 'analyze.mjs'), PROOF_ANALYZE);
  const analyze = runNode([path.join(customer, 'verify', 'analyze.mjs')], { cwd: customer, env: stripped.env });
  add('the packaged analyzer runs with cargo/rustc removed from PATH', analyze.status === 0, analyze.status === 0 ? null : (analyze.stderr || analyze.error || '').slice(-800));
  let analysis = null;
  try { analysis = JSON.parse(analyze.stdout.trim()); } catch { analysis = null; }
  if (analysis) {
    add('the analysis comes from the Rust/WASM engine', analysis.engine === 'rust-wasm', analysis.engine);
    add('the check collection is populated', analysis.checks.seo >= 9 && analysis.checks.readability >= 1, analysis.checks);
    add('scores are real numbers in range', [analysis.scores.seo, analysis.scores.readability].every((n) => Number.isFinite(n) && n >= 0 && n <= 100), analysis.scores);
    add('the same input yields the same result twice', analysis.deterministic === true);
    add('the page was read from real HTML (title + words)', !!analysis.meta.title && analysis.words > 100, { title: analysis.meta.title, words: analysis.words });
    if (wasmBuf) add('the wasm the analyzer loaded is the installed artifact', analysis.wasm.sha256 === sha256(wasmBuf), { analyzer: analysis.wasm.path });
  } else {
    add('the analyzer produced a parseable JSON result', false, analyze.stdout.slice(-400));
  }

  // 5. CLI from the installed copy: init → analyze → export (same stripped PATH)
  const site = path.join(workDir, 'site');
  // real content so the analysis is not thin
  const FILLER = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the audit record travelling with the goods.';
  for (const [slug, kp] of [['', 'PET bottles export'], ['products/', 'PET bottles export']]) {
    const paras = Array.from({ length: 9 }, (_, i) => '<p>' + (i < 6 ? kp + ' ' : '') + FILLER + '</p>').join('\n');
    writeFile(path.join(site, slug, 'index.html'),
      '<!doctype html><html lang="en"><head><title>' + kp + '</title><meta name="description" content="Food-grade PET bottles with full traceability."></head>'
      + '<body><main><h1>' + kp + '</h1>' + paras + '</main></body></html>');
  }

  const cliBin = path.join(nodeModules, '@rankmadar', 'cli', 'bin', 'rankmadar.mjs');
  const dataDir = path.join(workDir, 'data');
  const init = runNode([cliBin, 'init', '--site', site, '--store', dataDir, '--base', 'https://client.test', '--locale', 'en'], { cwd: customer, env: stripped.env });
  add('CLI `init` exits 0 from the installed copy', init.status === 0, init.status === 0 ? null : (init.stderr || '').slice(-600));
  add('CLI `init` wrote a store', fs.existsSync(path.join(dataDir, 'rankmadar-seo.json')));
  const analyzeCli = runNode([cliBin, 'analyze', '--site', site, '--store', dataDir], { cwd: customer, env: stripped.env });
  add('CLI `analyze` exits 0 with the WASM engine', analyzeCli.status === 0 && /analyzed 2/.test(analyzeCli.stdout), analyzeCli.stdout.trim().split('\n')[0] || analyzeCli.stderr.slice(-400));
  const exportFile = path.join(workDir, 'backup', 'seo.json');
  fs.mkdirSync(path.dirname(exportFile), { recursive: true });
  const exportRun = runNode([cliBin, 'export', '--store', dataDir, '--file', exportFile], { cwd: customer, env: stripped.env });
  add('CLI `export` exits 0 and wrote a backup', exportRun.status === 0 && fs.existsSync(exportFile), exportRun.status === 0 ? null : (exportRun.stderr || '').slice(-400));
  if (fs.existsSync(exportFile)) {
    const dump = JSON.parse(fs.readFileSync(exportFile, 'utf8'));
    const recs = Object.values(dump.pages || {});
    add('the backup holds both seeded pages with a stored analysis', Object.keys(dump.pages || {}).length === 2 && recs.every((r) => r.analysis && r.analysis.engine === 'rust-wasm'), Object.keys(dump.pages || {}).length);
  }
  add('npm created CLI shims in node_modules/.bin', fs.existsSync(path.join(nodeModules, '.bin', WIN ? 'rankmadar.cmd' : 'rankmadar')));

  // 6. installer from the installed copy, on a throwaway static site
  const app = path.join(workDir, 'app');
  writeFile(path.join(app, 'package.json'), JSON.stringify({ name: 'customer-site', version: '1.0.0', private: true }, null, 2) + '\n');
  writeFile(path.join(app, 'out', 'index.html'), '<!doctype html><html lang="en"><head><title>Home</title></head><body><h1>Home</h1></body></html>\n');
  const installerBin = path.join(nodeModules, '@rankmadar', 'installer', 'bin', 'rankmadar-install.mjs');
  const inst = runNode([installerBin, '--root', app, '--base', 'https://client.test', '--apply', '--json'], { cwd: customer, env: stripped.env });
  add('the installer applies from the installed copy', inst.status === 0 && fs.existsSync(path.join(app, '.rankmadar', 'manifest.json')), inst.status === 0 ? null : (inst.stderr || '').slice(-600));
  if (fs.existsSync(path.join(app, '.rankmadar', 'manifest.json'))) {
    const m = JSON.parse(fs.readFileSync(path.join(app, '.rankmadar', 'manifest.json'), 'utf8'));
    add('the installer recorded what it wrote', Object.keys(m.files || {}).length >= 6, Object.keys(m.files || {}).length);
  }
  add('the installer left the customer package.json byte-identical', fs.readFileSync(path.join(app, 'package.json'), 'utf8') === JSON.stringify({ name: 'customer-site', version: '1.0.0', private: true }, null, 2) + '\n');

  // 7. SDK + editor + every other package, from the installed copy
  writeFile(path.join(customer, 'verify', 'modules.mjs'), PROOF_MODULES);
  const modules = runNode([path.join(customer, 'verify', 'modules.mjs')], { cwd: customer, env: stripped.env });
  add('every shipped package loads from the installed copy', modules.status === 0, modules.status === 0 ? null : (modules.stderr || '').slice(-800));
  let mods = null;
  try { mods = JSON.parse(modules.stdout.trim()); } catch { mods = null; }
  if (mods) {
    // Packages the release candidate actually supports installing. Every one of them is required:
    // @rankmadar/integrations and @rankmadar/github used to be excused here as a "defect", which is exactly
    // how two unusable packages reached a release candidate. They import their siblings through
    // bare package specifiers now, so a failure here is a blocker, not a footnote.
    const REQUIRED = ['store', 'auth', 'next', 'adapters', 'cli', 'editor', 'sdk', 'integrations', 'github'];
    const broken = Object.entries(mods).filter(([, v]) => !v || v.ok !== true).map(([k]) => k);
    const brokenRequired = broken.filter((k) => REQUIRED.includes(k));
    const brokenOptional = broken.filter((k) => !REQUIRED.includes(k));
    add('every package the RC supports answers a real call from the installed copy (' + REQUIRED.join('/') + ')', brokenRequired.length === 0, brokenRequired.map((k) => ({ package: k, error: mods[k] && mods[k].error })));
    add('no shipped package fails to load from the installed copy (no monorepo-relative imports)', broken.length === 0, broken.map((k) => ({ package: k, error: mods[k] && mods[k].error })));
    for (const k of brokenOptional) {
      defects.push({
        id: 'package-not-usable:' + k,
        severity: 'blocker for that package',
        package: k,
        error: mods[k] && mods[k].error,
        detail: 'packed and installed, but importing it from node_modules fails',
      });
    }
    add('the store round-trips a page from the installed copy', mods.store && mods.store.ok === true && mods.store.pages === 1 && mods.store.title === 'PET bottles', mods.store);
    add('the integrations vault encrypts and decrypts a secret from the installed copy', !!mods.integrations && mods.integrations.vaultRoundTrip === true && mods.integrations.encrypted === true, mods.integrations);
    add('the GitHub PR metadata proposal rewrites a page from the installed copy (patch.js through @rankmadar/core)', !!mods.github && mods.github.proposalChanged > 0, mods.github);
    add('the SDK registers a plugin and runs its hook', mods.sdk && mods.sdk.registered === 1 && mods.sdk.ranOk === true, mods.sdk);
    add('the editor serves its page and assets from the installed copy', mods.editor && mods.editor.pageBytes > 300 && mods.editor.jsBytes > 1000 && mods.editor.cssBytes > 100, mods.editor);
  } else {
    add('the module proof produced parseable JSON', false, modules.stdout.slice(-400));
  }

  // 8. a tarball without the wasm artifact must be refused by the analyzer, not silently scored
  const brokenPkg = path.join(workDir, 'broken', 'core-no-wasm');
  fs.mkdirSync(brokenPkg, { recursive: true });
  const coreTar = readTarball(workspaceArtifacts.find((a) => a.name === '@rankmadar/core').path);
  for (const entry of coreTar.entries) {
    if (entry.type !== 'file' || /rankmadar_keyphrase_distribution\.wasm$/.test(entry.path)) continue;
    // package.json is copied verbatim: the probe must differ from a good install ONLY by the
    // missing artifact, otherwise it proves nothing about the artifact.
    writeFile(path.join(brokenPkg, entry.path.replace(/^package\//, '')), coreTar.read(entry.path));
  }
  const brokenPacked = path.join(workDir, 'broken', 'tarballs');
  fs.mkdirSync(brokenPacked, { recursive: true });
  const brokenPack = npmTry(['pack', '--json', '--pack-destination', native(brokenPacked)], { cwd: brokenPkg });
  const brokenFile = brokenPack.status === 0 ? path.join(brokenPacked, JSON.parse(brokenPack.stdout)[0].filename) : null;
  const noWasmProject = path.join(workDir, 'no-wasm');
  writeFile(path.join(noWasmProject, 'package.json'), JSON.stringify({ name: 'no-wasm-probe', version: '0.0.0', private: true }, null, 2) + '\n');
  const noWasmInstall = brokenFile ? npmTry(['install', '--no-audit', '--no-fund', brokenFile], { cwd: noWasmProject }) : { status: 1, stderr: 'the wasm-less tarball could not be packed' };
  writeFile(path.join(noWasmProject, 'probe.mjs'), PROOF_NO_WASM);
  const probe = runNode([path.join(noWasmProject, 'probe.mjs')], { cwd: noWasmProject, env: stripped.env });
  let probeOut = null;
  try { probeOut = JSON.parse(probe.stdout.trim()); } catch { probeOut = null; }
  add('an installed package without the wasm artifact is rejected by the analyzer with ENOWASM', noWasmInstall.status === 0 && !!probeOut && probeOut.threw === true && probeOut.code === 'ENOWASM', probeOut || probe.stderr.slice(-300));
  // The verifier used by the build must also refuse that tarball, before any install happens.
  if (brokenFile) {
    const check = verifyTarball(brokenFile, { expectWasm: 'package/wasm/rankmadar_keyphrase_distribution.wasm' });
    add('the release verifier refuses a tarball with the wasm loader and no artifact', check.ok === false && check.problems.some((p) => /wasm/i.test(p)), check.problems);
  }

  // 9. the root source tarball installs on its own
  if (rootArtifacts.length) {
    const rootProject = path.join(workDir, 'root-source');
    writeFile(path.join(rootProject, 'package.json'), JSON.stringify({ name: 'root-probe', version: '0.0.0', private: true }, null, 2) + '\n');
    const r = npmTry(['install', '--no-audit', '--no-fund', rootArtifacts[0].path], { cwd: rootProject });
    add('the root tarball installs in a clean project', r.status === 0, r.status === 0 ? null : r.stderr.slice(-800));
    const rootWasm = path.join(rootProject, 'node_modules', 'rankmadar', 'packages', 'rankmadar-core', 'wasm', 'rankmadar_keyphrase_distribution.wasm');
    add('the root tarball carries the same wasm artifact', fs.existsSync(rootWasm) && sha256(fs.readFileSync(rootWasm)) === sha256(fs.readFileSync(path.join(REPO, 'packages/rankmadar-core/wasm/rankmadar_keyphrase_distribution.wasm'))));
    add('the root tarball has no yoastseo in its tree', !fs.existsSync(path.join(rootProject, 'node_modules', 'yoastseo')) && !fs.existsSync(path.join(rootProject, 'node_modules', 'rankmadar', 'node_modules', 'yoastseo')));
  }

  return finish({ checks, workDir, artifacts, customer, manifestPath, analysis, defects });

  function finish({ checks, workDir, artifacts, customer, manifestPath, analysis = null, defects = [] }) {
    const ok = checks.every((c) => c.ok);
    const report = {
      ok,
      status: ok ? (defects.length ? 'VERIFIED_WITH_DEFECTS' : 'VERIFIED') : 'FAILED',
      at: new Date().toISOString(),
      node: process.version,
      platform: process.platform + '-' + process.arch,
      repo: native(REPO),
      workDir: native(workDir),
      workDirOutsideRepo: !insideRepo(workDir),
      tarballs: artifacts.map((a) => ({ file: a.file, name: a.name, version: a.version, bytes: a.bytes, sha256: a.sha256 })),
      env: {
        rustOnPathBefore: rustBefore,
        rustOnHost,
        rustRemovedFromPath: stripped.removed,
      },
      checks,
      failed: checks.filter((c) => !c.ok).map((c) => c.name),
      defects,
      analysis: analysis ? { engine: analysis.engine, scores: analysis.scores, checks: analysis.checks, words: analysis.words } : null,
    };
    writeFile(path.join(workDir, 'verify-report.json'), JSON.stringify(report, null, 2) + '\n');
    if (manifestPath) {
      // A copy of the evidence travels with the manifest: the temp work dir is disposable, the
      // report that justifies `verification.install` is not.
      writeFile(path.join(path.dirname(manifestPath), 'verify-report.json'), JSON.stringify(report, null, 2) + '\n');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      manifest.verification = manifest.verification || {};
      manifest.verification.install = {
        status: report.status,
        at: report.at,
        workDirOutsideRepo: report.workDirOutsideRepo,
        workDir: report.workDir,
        node: report.node,
        platform: report.platform,
        tarballsInstalled: artifacts.length,
        checksPassed: checks.filter((c) => c.ok).length,
        checksTotal: checks.length,
        failed: report.failed,
        defects,
        rustOnPathBefore: { cargo: rustBefore.cargo.found, rustc: rustBefore.rustc.found },
        rustRemovedFromPath: stripped.removed.length,
        command: 'node tools/release/verify-install.mjs',
        evidence: native(path.join(workDir, 'verify-report.json')),
      };
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    }
    return report;
  }
}

/* ------------------------------------------------------------------ CLI */

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const json = process.argv.includes('--json');
  try {
    const report = verifyInstall({
      tarballsDir: argv('tarballs'),
      work: argv('work'),
      manifestPath: argv('manifest'),
      log: json ? () => {} : (s) => console.log('  ' + s),
    });
    if (json) console.log(JSON.stringify(report, null, 2));
    else {
      let n = 0;
      for (const c of report.checks) {
        n += c.ok ? 1 : 0;
        console.log((c.ok ? '  ok   ' : '  FAIL ') + c.name + (c.ok || c.detail == null ? '' : ' → ' + JSON.stringify(c.detail).slice(0, 400)));
      }
      console.log('\n' + n + '/' + report.checks.length + ' checks · work dir ' + report.workDir);
      for (const d of report.defects) console.log('DEFECT: ' + d.id + ' — ' + d.detail + (d.error ? ' (' + d.error + ')' : ''));
      if (!report.ok) for (const f of report.failed) console.log('FAILED: ' + f);
      console.log('status: ' + report.status);
    }
    process.exit(report.ok ? 0 : 1);
  } catch (e) {
    console.error('install verification failed: ' + (e.code ? e.code + ': ' : '') + e.message);
    process.exit(1);
  }
}

export default { verifyInstall, stripRust, rustGate };
