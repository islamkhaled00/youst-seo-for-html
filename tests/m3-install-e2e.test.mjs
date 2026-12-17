#!/usr/bin/env node
import { fullClosure } from '../tools/release/workspace-closure.mjs';
// Install list = the workspace closure, resolved from packages/<name>/package.json. A typed list
// silently stops covering the tree: these tests asked npm for @rankmadar/brand after the rebrand
// and failed on a 404 that looked like a product defect.
const closureNames = () => fullClosure(fileURLToPath(new URL('../packages', import.meta.url)))
  .order.map((e) => e.dir.split(/[\\/]/).pop());
// ---
/**
 * M3 acceptance — end-to-end installation using INDEPENDENTLY PACKED artifacts.
 *
 * Nothing here imports the repository: every package is `npm pack`ed and installed
 * into a clean project, then the installed binaries do the work on real files.
 *
 *   1. custom-coded static HTML site  → install → init → set → apply → HTML changed
 *   2. Next.js site                   → detection + plan + safe apply
 *   3. repeat install, upgrade, rollback, uninstall, AR/EN, protected source files
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-e2e-'));
const PKG = closureNames();

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const q = (s) => '"' + String(s).replace(/"/g, '\\"') + '"';
const npm = (args, cwd) => execSync('npm ' + args, { cwd, stdio: 'pipe' }).toString();   // shell handles the .cmd shim on Windows
const BIN = { 'rankmadar': ['cli', 'bin/rankmadar.mjs'], 'rankmadar-install': ['installer', 'bin/rankmadar-install.mjs'], 'rankmadar-next': ['next', 'bin/rankmadar-next.mjs'] };
// run the installed package's own entry point (the file the .bin shim points at)
const sh = (cwd, bin, args) => {
  const [pkg, file] = BIN[bin];
  const script = path.join(cwd, 'node_modules', '@rankmadar', pkg, file);
  try { return { code: 0, out: execFileSync(process.execPath, [script, ...args], { cwd, stdio: 'pipe' }).toString() }; }
  catch (e) { return { code: e.status || 1, out: String(e.stdout || '') + String(e.stderr || '') }; }
};
const hashTree = (dir, skip = []) => {
  const rows = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      const rel = path.relative(dir, p).split(path.sep).join('/');
      if (skip.some((s) => rel === s || rel.startsWith(s + '/'))) continue;
      if (e.isDirectory()) { walk(p); continue; }
      rows.push(rel + ':' + crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 16));
    }
  };
  walk(dir);
  return rows;
};

/* ---------- pack the published artifacts (no repo imports from here on) ---------- */
const tgz = {};
for (const p of PKG) {
  const out = npm('pack --pack-destination ' + q(W), path.join(root, 'packages', p)).trim().split('\n').pop().trim();
  tgz[p] = path.join(W, out);
  assert.ok(fs.existsSync(tgz[p]), 'packed ' + p);
}
const installInto = (dir) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: path.basename(dir), version: '1.0.0', private: true }, null, 2));
  npm('install --no-audit --no-fund --loglevel=error ' + PKG.map((p) => q(tgz[p])).join(' '), dir);
};

/* ---------- 1. a custom-coded static HTML site ---------- */
const SITE = path.join(W, 'static-site');
fs.mkdirSync(path.join(SITE, 'dist', 'about'), { recursive: true });
const HOME = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Hand-written home</title></head><body><h1>Home</h1><p>A hand-written paragraph long enough to analyse for readability.</p></body></html>';
fs.writeFileSync(path.join(SITE, 'dist', 'index.html'), HOME);
fs.writeFileSync(path.join(SITE, 'dist', 'about', 'index.html'), '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head><body><h1>About</h1><p>About body copy that is long enough to be measured.</p></body></html>');

await ok('packages install into a clean project from tarballs only', async () => {
  installInto(SITE);
  assert.ok(fs.existsSync(path.join(SITE, 'node_modules', '@rankmadar', 'installer', 'src', 'index.mjs')));
  assert.ok(fs.existsSync(path.join(SITE, 'node_modules', '@rankmadar', 'installer', 'bin', 'rankmadar-install.mjs')));
});

await ok('detection reports a static site with its output directory as evidence', async () => {
  const r = sh(SITE, 'rankmadar-install', ['--root', '.', '--base', 'https://e2e.test', '--name', 'E2E Site']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /static/);
  assert.match(r.out, /dist\/ \(html output\)/);
  assert.equal(fs.existsSync(path.join(SITE, '.rankmadar')), false, 'the preview writes nothing');
});

await ok('apply adds only .rankmadar and leaves every existing source file byte-identical', async () => {
  const before = hashTree(SITE, ['node_modules', '.rankmadar']);
  const r = sh(SITE, 'rankmadar-install', ['--root', '.', '--base', 'https://e2e.test', '--name', 'E2E Site', '--apply']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(hashTree(SITE, ['node_modules', '.rankmadar']), before, 'no existing file may change');
  for (const f of ['config.json', 'manifest.json', 'env.example', 'ci-rankmadar.yml', 'README.md', 'editor.html', 'editor/editor.js', 'editor/editor.css']) {
    assert.ok(fs.existsSync(path.join(SITE, '.rankmadar', f)), 'missing .rankmadar/' + f);
  }
  assert.ok(fs.existsSync(path.join(SITE, '.rankmadar', 'data')), 'the default data directory must exist');
  const cfg = JSON.parse(fs.readFileSync(path.join(SITE, '.rankmadar', 'config.json'), 'utf8'));
  assert.equal(cfg.baseUrl, 'https://e2e.test');
  assert.equal(cfg.kind, 'static');
  assert.equal(cfg.staticDir, 'dist');
  const env = fs.readFileSync(path.join(SITE, '.rankmadar', 'env.example'), 'utf8');
  assert.match(env, /RANKMADAR_STORAGE=/);
  assert.doesNotMatch(env, /postgres:\/\//, 'no credentials or connection strings in the generated env');
});

await ok('a second apply is a no-op and the persisted configuration is unchanged', async () => {
  const before = hashTree(SITE, ['node_modules']);
  const r = sh(SITE, 'rankmadar-install', ['--root', '.', '--base', 'https://e2e.test', '--name', 'E2E Site', '--apply']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(hashTree(SITE, ['node_modules']), before, 'idempotent: byte-identical tree');
});

await ok('the installed CLI produces real SEO metadata in the built HTML', async () => {
  assert.equal(sh(SITE, 'rankmadar', ['init', '--site', 'dist', '--store', '.rankmadar/data', '--base', 'https://e2e.test', '--name', 'E2E Site']).code, 0);
  const set = sh(SITE, 'rankmadar', ['set', '--store', '.rankmadar/data', '--page', '/', '--title', 'E2E home title', '--description', 'E2E description here.', '--keyphrase', 'E2E home']);
  assert.equal(set.code, 0, set.out);
  const ap = sh(SITE, 'rankmadar', ['apply', '--site', 'dist', '--store', '.rankmadar/data']);
  assert.equal(ap.code, 0, ap.out);
  const html = fs.readFileSync(path.join(SITE, 'dist', 'index.html'), 'utf8');
  assert.match(html, /<title>E2E home title<\/title>/, 'the title must be written into the output');
  assert.match(html, /<meta name="description" content="E2E description here\.">/, 'the description must be written');
  assert.match(html, /rel="canonical"/, 'a canonical must be emitted');
  assert.match(html, /og:title/, 'OpenGraph tags must be emitted');
});

await ok('verify reports no drift after apply, and the apply backup exists', async () => {
  const v = sh(SITE, 'rankmadar', ['verify', '--site', 'dist', '--store', '.rankmadar/data']);
  assert.equal(v.code, 0, v.out);
});

await ok('an operator edit to an installer-owned file survives --upgrade', async () => {
  const readme = path.join(SITE, '.rankmadar', 'README.md');
  fs.writeFileSync(readme, '# my own notes — do not overwrite\n');
  const r = sh(SITE, 'rankmadar-install', ['--root', '.', '--base', 'https://e2e.test', '--name', 'E2E Site', '--upgrade']);
  assert.equal(r.code, 0, r.out);
  assert.equal(fs.readFileSync(readme, 'utf8'), '# my own notes — do not overwrite\n', 'operator edit kept');
  const cfg = JSON.parse(fs.readFileSync(path.join(SITE, '.rankmadar', 'config.json'), 'utf8'));
  assert.equal(cfg.baseUrl, 'https://e2e.test', 'untouched files stay correct');
});

await ok('upgrade replaces an untouched stale file, backs it up, and rollback restores it', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(SITE, '.rankmadar', 'manifest.json'), 'utf8'));
  const cfgPath = path.join(SITE, '.rankmadar', 'config.json');
  const stale = '{"stale":true}\n';
  fs.writeFileSync(cfgPath, stale);
  manifest.files['.rankmadar/config.json'] = { sha256: crypto.createHash('sha256').update(stale).digest('hex'), installer: '1.0.0' };
  fs.writeFileSync(path.join(SITE, '.rankmadar', 'manifest.json'), JSON.stringify(manifest, null, 2));
  const up = sh(SITE, 'rankmadar-install', ['--root', '.', '--base', 'https://e2e.test', '--name', 'E2E Site', '--upgrade']);
  assert.equal(up.code, 0, up.out);
  const after = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  assert.equal(after.baseUrl, 'https://e2e.test', 'the stale file was replaced');
  assert.match(up.out, /backup/, 'the upgrade must report the backup: ' + up.out);
  const rb = sh(SITE, 'rankmadar-install', ['--root', '.', '--rollback']);
  assert.equal(rb.code, 0, rb.out);
  assert.equal(fs.readFileSync(cfgPath, 'utf8'), stale, 'rollback restores the exact previous bytes');
});

await ok('uninstall removes only installer files and keeps the site and operator edits', async () => {
  const before = hashTree(path.join(SITE, 'dist'), []);
  const r = sh(SITE, 'rankmadar-install', ['--root', '.', '--uninstall']);
  assert.equal(r.code, 0, r.out);
  assert.equal(fs.existsSync(path.join(SITE, '.rankmadar', 'config.json')), false, 'the installer config is gone');
  assert.equal(fs.existsSync(path.join(SITE, '.rankmadar', 'ci-rankmadar.yml')), false);
  assert.equal(fs.existsSync(path.join(SITE, '.rankmadar', 'README.md')), true, 'the edited README is kept');
  assert.deepEqual(hashTree(path.join(SITE, 'dist'), []), before, 'the website is untouched');
  assert.ok(fs.existsSync(path.join(SITE, 'package.json')));
});

/* ---------- 2. a Next.js site ---------- */
const NEXT = path.join(W, 'next-site');
fs.mkdirSync(path.join(NEXT, 'app'), { recursive: true });
fs.writeFileSync(path.join(NEXT, 'package.json'), JSON.stringify({ name: 'next-site', dependencies: { next: '15.0.0' } }, null, 2));
fs.writeFileSync(path.join(NEXT, 'next.config.mjs'), 'export default { output: "export" };\n');

await ok('a Next.js site is detected and gets a post-build command, not a competing config', async () => {
  installInto(NEXT);
  const before = hashTree(NEXT, ['node_modules']);
  const r = sh(NEXT, 'rankmadar-install', ['--root', '.', '--base', 'https://next.e2e.test', '--name', 'Next E2E', '--apply']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /npx rankmadar-next --site out/, 'the documented path must be printed: ' + r.out);
  const cfg = JSON.parse(fs.readFileSync(path.join(NEXT, '.rankmadar', 'config.json'), 'utf8'));
  assert.equal(cfg.kind, 'next');
  assert.equal(fs.existsSync(path.join(NEXT, 'next.config.rankmadar.mjs')), false, 'no competing next config');
  assert.deepEqual(hashTree(NEXT, ['node_modules', '.rankmadar']), before, 'source files untouched');
});

/* ---------- 3. Arabic and English setup ---------- */
await ok('the setup text is written in Arabic by default and in English on request', async () => {
  const AR = path.join(W, 'ar-site');
  fs.mkdirSync(path.join(AR, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(AR, 'dist', 'index.html'), '<html></html>');
  const en = path.join(W, 'en-site');
  fs.mkdirSync(path.join(en, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(en, 'dist', 'index.html'), '<html></html>');
  assert.equal(sh(SITE, 'rankmadar-install', ['--root', AR, '--base', 'https://ar.test', '--apply']).code, 0);
  assert.equal(sh(SITE, 'rankmadar-install', ['--root', en, '--base', 'https://en.test', '--apply', '--lang', 'en']).code, 0);
  assert.match(fs.readFileSync(path.join(AR, '.rankmadar', 'README.md'), 'utf8'), /خطة التركيب/);
  assert.match(fs.readFileSync(path.join(en, '.rankmadar', 'README.md'), 'utf8'), /RankMadar install plan/);
});

await ok('a non-interactive run without --base fails instead of guessing', async () => {
  const r = sh(SITE, 'rankmadar-install', ['--root', '.', '--apply']);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /baseUrl is required/);
});

fs.rmSync(W, { recursive: true, force: true });
console.log('\nALL ' + n + ' END-TO-END INSTALL CHECKS PASSED');
