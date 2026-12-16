#!/usr/bin/env node
/**
 * M6 / Step 1: packed installation.
 *
 * The RankMadar packages are packed with npm pack, installed as tarballs into clean applications,
 * and the installer is executed from the installed package (`@rankmadar/installer`), not from this
 * workspace. Each application must resolve the adapters from its own node_modules.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-packed-'));
const PKGS = path.join(W, 'pkgs');
fs.mkdirSync(PKGS, { recursive: true });
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (args, opts = {}) => execFileSync(npm, args, { encoding: 'utf8', stdio: 'pipe', shell: process.platform === 'win32', ...opts });

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const packages = ['rankmadar-brand', 'rankmadar-core', 'rankmadar-store', 'rankmadar-cli', 'rankmadar-editor', 'rankmadar-adapters', 'rankmadar-installer'];
const tarballs = {};
for (const p of packages) {
  const out = run(['pack', '--pack-destination', PKGS, '--silent'], { cwd: path.join(root, 'packages', p) }).trim().split('\n').pop();
  tarballs[p] = path.join(PKGS, out);
  assert.ok(fs.existsSync(tarballs[p]), 'no tarball for ' + p);
}

/** A clean application: its own package.json, no link to this repository. */
function app(name, files) {
  const dir = path.join(W, name);
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
  run(['install', '--no-audit', '--no-fund', '--silent', ...packages.map((p) => tarballs[p])], { cwd: dir });
  return dir;
}

const repoTarballRefs = (dir) => {
  const nm = path.join(dir, 'node_modules');
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      // node_modules/.bin holds legitimate symlinks to installed binaries on POSIX;
      // only links pointing at *packages* would prove a workspace dependency.
      if (e.isSymbolicLink()) { if (!p.includes(path.sep + '.bin' + path.sep)) out.push(p); continue; }
      if (e.isDirectory() && !p.includes('node_modules' + path.sep + 'node_modules')) {
        if (fs.existsSync(path.join(p, 'node_modules'))) continue;
        walk(p);
      }
    }
  };
  walk(nm);
  return out;
};

const APPS = {
  'next-app': {
    'package.json': JSON.stringify({ name: 'app-router-app', version: '1.0.0', dependencies: { next: '15.5.29' } }),
    'next.config.mjs': 'export default { trailingSlash: true };\n',
    'app/layout.jsx': 'export default function L({ children }) { return <html><body>{children}</body></html>; }\n',
    'app/page.jsx': 'export default function P() { return <main>home</main>; }\n',
  },
  'next-pages': {
    'package.json': JSON.stringify({ name: 'pages-router-app', version: '1.0.0', dependencies: { next: '15.5.29' } }),
    'pages/index.jsx': 'export default function P() { return <main>home</main>; }\n',
  },
  express: {
    'package.json': JSON.stringify({ name: 'express-app', version: '1.0.0', dependencies: { express: '4.22.3' } }),
    'server.mjs': "import express from 'express';\nconst app = express();\napp.get('/', (req, res) => res.send('<html><head><title>old</title></head><body><h1>Home</h1></body></html>'));\napp.listen(0, () => console.log('listening'));\n",
  },
  static: {
    'package.json': JSON.stringify({ name: 'static-app', version: '1.0.0' }),
    'dist/index.html': '<html><head><title>old</title></head><body><h1>Home</h1></body></html>',
  },
};

const installed = {};
try {
  await ok('five packages pack and install into clean applications', async () => {
    for (const [name, files] of Object.entries(APPS)) {
      installed[name] = app(name, files);
      assert.ok(fs.existsSync(path.join(installed[name], 'node_modules/@rankmadar/installer/package.json')));
      assert.ok(fs.existsSync(path.join(installed[name], 'node_modules/@rankmadar/adapters/package.json')));
      const links = repoTarballRefs(installed[name]);
      assert.deepEqual(links, [], name + ' depends on a link instead of the package: ' + links.join(','));
    }
  });

  await ok('the installer runs from the installed package and detects each framework', async () => {
    const kinds = {};
    for (const [name, dir] of Object.entries(installed)) {
      const installer = await import(pathToFileURL(path.join(dir, 'node_modules/@rankmadar/installer/src/index.mjs')).href);
      const code = await installer.main(['--root', dir, '--apply', '--base', 'https://' + name + '.test', '--name', 'Client ' + name, '--lang', 'en']);
      assert.equal(code, 0, 'installer failed for ' + name);
      const config = JSON.parse(fs.readFileSync(path.join(dir, '.rankmadar/config.json'), 'utf8'));
      kinds[name] = config.kind;
    }
    assert.equal(kinds['next-app'], 'next-app');
    assert.equal(kinds['next-pages'], 'next-pages');
    assert.equal(kinds.express, 'express');
    assert.equal(kinds.static, 'static');
  });

  await ok('the generated integration files match the framework and never touch the app source', async () => {
    const has = (dir, rel) => fs.existsSync(path.join(installed[dir], '.rankmadar', rel));
    assert.ok(has('next-app', 'adapters/next-app.mjs'));
    assert.ok(has('next-app', 'adapters/revalidate-app.js'));
    assert.ok(!has('next-app', 'adapters/next-pages.mjs'), 'an App Router app must not get Pages Router files');
    assert.ok(has('next-pages', 'adapters/next-pages.mjs'));
    assert.ok(has('next-pages', 'adapters/revalidate-pages.js'));
    assert.ok(!has('next-pages', 'adapters/next-app.mjs'));
    assert.ok(has('express', 'adapters/express.mjs'));
    assert.ok(!has('express', 'adapters/next-app.mjs'));
    assert.ok(has('next-app', 'INTEGRATION.md'));
    for (const [name, files] of Object.entries(APPS)) {
      for (const rel of Object.keys(files)) {
        if (rel === 'package.json') continue;
        assert.equal(fs.readFileSync(path.join(installed[name], rel), 'utf8'), files[rel], name + '/' + rel + ' was modified');
      }
    }
  });

  await ok('the installed app resolves the adapters from its own node_modules', async () => {
    for (const [name, dir] of Object.entries(installed)) {
      const out = execFileSync(process.execPath, ['-e', "import('@rankmadar/adapters').then(m=>console.log(Object.keys(m).includes('createMetadataSource') ? 'ok' : 'missing'))"], { cwd: dir, encoding: 'utf8' });
      assert.equal(out.trim(), 'ok', name + ' cannot import @rankmadar/adapters: ' + out);
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'node_modules/@rankmadar/adapters/package.json'), 'utf8'));
      assert.equal(pkg.name, '@rankmadar/adapters');
    }
  });

  await ok('the generated source is runnable against a real store in the installed app', async () => {
    const dir = installed.express;
    const script = [
      "import { openStore } from '@rankmadar/store';",
      "import { createMetadataSource } from '@rankmadar/adapters';",
      "const store = await openStore('./.rankmadar/data');",
      "await store.putSiteSettings('site', { name: 'Client', baseUrl: 'https://express.test', sep: ' | ', templates: { page: { title: '%%title%% %%sep%% %%sitename%%' } }, defaults: { description: 'd' } });",
      "await store.put({ id: 'p1', websiteId: 'site', url: '/', contentType: 'page', slug: '' }, { actor: 'seed' });",
      "const src = createMetadataSource({ store, websiteId: 'site', baseUrl: 'https://express.test' });",
      "const r = await src.resolve({ url: '/', generated: { title: 'Home' } });",
      "console.log(r && r.title && r.title.value);",
      "await store.close();",
    ].join('\n');
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, encoding: 'utf8' });
    assert.equal(out.trim(), 'Home | Client', 'the installed packages must resolve metadata: ' + out);
  });

  await ok('uninstalling from the installed package leaves the application runnable', async () => {
    const dir = installed.static;
    const installer = await import(pathToFileURL(path.join(dir, 'node_modules/@rankmadar/installer/src/index.mjs')).href);
    const code = await installer.main(['--root', dir, '--uninstall']);
    assert.equal(code, 0);
    assert.ok(!fs.existsSync(path.join(dir, '.rankmadar/adapters')));
    assert.ok(fs.existsSync(path.join(dir, 'dist/index.html')));
  });
} finally {
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' PACKAGED INSTALLATION CHECKS PASSED');
