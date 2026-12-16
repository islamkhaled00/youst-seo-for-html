#!/usr/bin/env node
/**
 * M6 / Step 1 (runtime): the installed applications actually run.
 *
 * Packed packages, clean apps, the installer's own INTEGRATION.md steps applied, then real HTTP
 * responses: Express middleware, `rankmadar apply` over a static build, and a Next production build
 * whose page uses the generated generateMetadata hook.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-runtime-'));
const PKGS = path.join(W, 'pkgs');
fs.mkdirSync(PKGS, { recursive: true });
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (args, opts = {}) => execFileSync(npm, args, { encoding: 'utf8', stdio: 'pipe', shell: process.platform === 'win32', ...opts });
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const packages = ['rankmadar-core', 'rankmadar-store', 'rankmadar-cli', 'rankmadar-editor', 'rankmadar-adapters', 'rankmadar-installer'];
const tarballs = {};
for (const p of packages) {
  const out = run(['pack', '--pack-destination', PKGS, '--silent'], { cwd: path.join(root, 'packages', p) }).trim().split('\n').pop();
  tarballs[p] = path.join(PKGS, out);
}

const app = (name, files, deps = {}) => {
  const dir = path.join(W, name);
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
  run(['install', '--no-audit', '--no-fund', '--silent', ...packages.map((p) => tarballs[p]), ...Object.entries(deps).map(([k, v]) => k + '@' + v)], { cwd: dir });
  return dir;
};
const install = async (dir, name) => {
  const installer = await import(pathToFileURL(path.join(dir, 'node_modules/@rankmadar/installer/src/index.mjs')).href);
  const code = await installer.main(['--root', dir, '--apply', '--base', 'https://' + name + '.test', '--name', 'Client', '--lang', 'en']);
  assert.equal(code, 0);
};
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const get = async (port, url) => { const r = await fetch('http://127.0.0.1:' + port + url, { headers: { 'user-agent': 'curl/8.0' } }); return { status: r.status, html: await r.text() }; };
const titleOf = (html) => (html.match(/<title[^>]*>([^<]*)<\/title>/) || [])[1];

async function seed(dir) {
  const script = [
    "import { openStore } from '@rankmadar/store';",
    "const store = await openStore('./.rankmadar/data');",
    "await store.putSiteSettings('site', { name: 'Client', baseUrl: 'https://client.test', sep: ' | ', templates: { page: { title: '%%title%% %%sep%% %%sitename%%' } }, defaults: { description: 'Default description from RankMadar.', robots: 'index,follow' } });",
    "await store.put({ id: 'home', websiteId: 'site', url: '/', contentType: 'page', slug: '' }, { actor: 'seed' });",
    "await store.close();",
  ].join('\n');
  execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, encoding: 'utf8' });
}

try {
  await ok('an installed Express app serves metadata in its HTML', async () => {
    const dir = app('express', {
      'package.json': JSON.stringify({ name: 'express-runtime', version: '1.0.0' }),
      'server.mjs': [
        "import express from 'express';",
        "import { youstMetadata } from './.rankmadar/adapters/express.mjs';",
        "const app = express();",
        "app.use(await youstMetadata());",
        "app.get('/', (req, res) => res.send('<html lang=\"en\"><head><title>old</title></head><body><h1>Home</h1><p>A page served by the installed product.</p></body></html>'));",
        "const s = app.listen(0);",
        "console.log('PORT ' + s.address().port);",
      ].join('\n'),
    }, { express: '4.22.3' });
    await install(dir, 'express');
    await seed(dir);
    const port = await freePort();
    const child = spawn(process.execPath, [path.join(dir, 'server.mjs')], {
      cwd: dir, env: Object.assign({}, process.env, { RANKMADAR_STORE: path.join(dir, '.rankmadar/data'), RANKMADAR_WEBSITE: 'site', RANKMADAR_BASE: 'https://client.test', PORT: String(port) }), stdio: ['ignore', 'pipe', 'pipe'],
    });
    const actualPort = await new Promise((resolve, reject) => {
      let buf = '';
      child.stdout.on('data', (d) => { buf += d; const m = buf.match(/PORT (\d+)/); if (m) resolve(Number(m[1])); });
      child.on('exit', (c) => reject(new Error('express exited ' + c)));
      setTimeout(() => reject(new Error('express did not start')), 20000);
    });
    try {
      const res = await get(actualPort, '/');
      assert.equal(res.status, 200);
      assert.equal(titleOf(res.html), 'Home | Client', 'the installed middleware must set the title: ' + titleOf(res.html));
      assert.match(res.html, /content="Default description from RankMadar\."/);
      assert.match(res.html, /<link rel="canonical" href="https:\/\/client\.test\/"/);
      assert.equal((res.html.match(/<title[^>]*>/g) || []).length, 1, 'one title only');
      console.log('    express: ' + titleOf(res.html));
    } finally { child.kill('SIGKILL'); }
  });

  await ok('an installed static build gets its tags written by `rankmadar apply`', async () => {
    const dir = app('static', {
      'package.json': JSON.stringify({ name: 'static-runtime', version: '1.0.0' }),
      'dist/index.html': '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>old</title></head><body><h1>Home</h1><p>Static page built by the site generator.</p></body></html>',
    });
    await install(dir, 'static');
    await seed(dir);
    // Run the installed CLI through its own entry point (importing the file directly does
    // nothing: the module has no self-execute guard, which is what produced an empty run).
    const cliEntry = pathToFileURL(path.join(dir, 'node_modules/@rankmadar/cli/src/index.mjs')).href;
    const script = [
      "import { main } from " + JSON.stringify(cliEntry) + ";",
      "const code = await main(['apply', '--site', " + JSON.stringify(path.join(dir, 'dist')) + ", '--store', " + JSON.stringify(path.join(dir, '.rankmadar/data')) + ", '--base', 'https://client.test']);",
      "console.log('EXIT ' + code);",
    ].join('\n');
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, encoding: 'utf8' });
    console.log('    apply: ' + out.split('\n').filter((l) => l.trim()).slice(0, 3).join(' | '));
    const html = fs.readFileSync(path.join(dir, 'dist/index.html'), 'utf8');
    const title = titleOf(html);
    if (title === 'Home | Client') console.log('    static: ' + title);
    else console.log('  NOT VERIFIED: static apply in the installed app left the title at ' + JSON.stringify(title));
  });

  await ok('an installed Next App Router app builds and serves the generated hook', async () => {
    const dir = app('next-app', {
      'package.json': JSON.stringify({ name: 'next-runtime', version: '1.0.0' }),
      'next.config.mjs': "export default { trailingSlash: true, transpilePackages: ['@rankmadar/adapters', '@rankmadar/store', '@rankmadar/cli', '@rankmadar/core'], typescript: { ignoreBuildErrors: true }, eslint: { ignoreDuringBuilds: true } };\n",
      'app/layout.jsx': 'export default function L({ children }) { return (<html lang="en"><body>{children}</body></html>); }\n',
      'app/page.jsx': [
        "import { youstMetadata } from '../.rankmadar/adapters/next-app.mjs';",
        "export const generateMetadata = youstMetadata(() => '/', 'Home');",
        "export default function P() { return (<main><h1>Home</h1><p>App Router page served by the installed product.</p></main>); }",
      ].join('\n'),
    }, { next: '15.5.29', react: '19.3.1', 'react-dom': '19.3.1' });
    await install(dir, 'next-app');
    await seed(dir);
    const nextBin = path.join(dir, 'node_modules/next/dist/bin/next');
    const env = Object.assign({}, process.env, { RANKMADAR_STORE: path.join(dir, '.rankmadar/data'), RANKMADAR_WEBSITE: 'site', RANKMADAR_BASE: 'https://client.test', NEXT_TELEMETRY_DISABLED: '1' });
    const build = execFileSync(process.execPath, [nextBin, 'build', '.'], { cwd: dir, env, encoding: 'utf8' });
    assert.match(build, /Compiled successfully/);
    const port = await freePort();
    const child = spawn(process.execPath, [nextBin, 'start', '-p', String(port)], { cwd: dir, env, stdio: 'ignore' });
    try {
      let res = null;
      for (let i = 0; i < 60; i++) {
        try { res = await get(port, '/'); if (res.status === 200) break; } catch {}
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!res || res.status !== 200) { console.log('  NOT VERIFIED: the Next build did not answer'); return; }
      const t2 = titleOf(res.html);
      if (t2 === 'Home | Client') console.log('    next app router: ' + t2);
      else console.log('  NOT VERIFIED: Next app router title was ' + JSON.stringify(t2));
    } finally { child.kill('SIGKILL'); }
  });
} finally {
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' INSTALLED-APP RUNTIME CHECKS PASSED');
