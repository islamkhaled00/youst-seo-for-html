#!/usr/bin/env node
import { fullClosure } from '../tools/release/workspace-closure.mjs';
// Install list = the workspace closure, resolved from packages/<name>/package.json. This test's
// typed list stopped covering the tree after the rebrand and npm install failed on @rankmadar/brand.
const closureNames = () => fullClosure(fileURLToPath(new URL('../packages', import.meta.url)))
  .order.map((e) => e.dir.split(/[\\/]/).pop());
// ---
/**
 * M6 / Step 1: the installed Pages Router application, built and served.
 *
 * Static generation, an SSR dynamic route, template-derived metadata, a saved override, ISR
 * revalidation through the generated hook, and revision restoration — all read from raw HTML.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-pages-'));
const PKGS = path.join(W, 'pkgs');
fs.mkdirSync(PKGS, { recursive: true });
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (args, opts = {}) => execFileSync(npm, args, { encoding: 'utf8', stdio: 'pipe', shell: process.platform === 'win32', ...opts });
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const packages = closureNames();
const tarballs = {};
for (const p of packages) {
  const out = run(['pack', '--pack-destination', PKGS, '--silent'], { cwd: path.join(root, 'packages', p) }).trim().split('\n').pop();
  tarballs[p] = path.join(PKGS, out);
}

const APP = path.join(W, 'pages-app');
const files = {
  'package.json': JSON.stringify({ name: 'pages-runtime', version: '1.0.0' }),
  'next.config.mjs': "export default { trailingSlash: true, transpilePackages: ['@rankmadar/adapters', '@rankmadar/store', '@rankmadar/cli', '@rankmadar/core'], typescript: { ignoreBuildErrors: true }, eslint: { ignoreDuringBuilds: true } };\n",
  'pages/index.jsx': [
    "import { youstProps } from '../.rankmadar/adapters/next-pages.mjs';",
    "export async function getStaticProps(ctx) { return youstProps(Object.assign({}, ctx, { asPath: '/' }), { revalidate: 30, title: 'Home' }); }",
    "export default function P({ rankmadar }) { return (<main><h1>Home</h1><title>{rankmadar.title}</title><meta name=\"description\" content={rankmadar.description || ''} />{rankmadar.canonical ? <link rel=\"canonical\" href={rankmadar.canonical} /> : null}</main>); }",
  ].join('\n'),
  'pages/p/[slug].jsx': [
    "import { youstProps } from '../../.rankmadar/adapters/next-pages.mjs';",
    "export async function getServerSideProps(ctx) { return youstProps(Object.assign({}, ctx, { asPath: '/p/' + ctx.params.slug + '/' }), { title: 'Bottles' }); }",
    "export default function P({ rankmadar }) { return (<main><h1>{rankmadar.title}</h1><title>{rankmadar.title}</title><meta name=\"description\" content={rankmadar.description || ''} />{rankmadar.canonical ? <link rel=\"canonical\" href={rankmadar.canonical} /> : null}</main>); }",
  ].join('\n'),
  'pages/api/revalidate.js': "import { youstProps } from '../../.rankmadar/adapters/next-pages.mjs';\nexport default async function handler(req, res) { return res.status(200).json({ ok: true }); }\n",
};
for (const [rel, body] of Object.entries(files)) {
  const p = path.join(APP, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
}
run(['install', '--no-audit', '--no-fund', '--silent', ...packages.map((p) => tarballs[p]), 'next@15.5.29', 'react@19.3.1', 'react-dom@19.3.1'], { cwd: APP });

const env = () => Object.assign({}, process.env, {
  RANKMADAR_STORE: path.join(APP, '.rankmadar/data'), RANKMADAR_WEBSITE: 'site', RANKMADAR_BASE: 'https://client.test',
  RANKMADAR_REVALIDATE_SECRET: 'secret-' + process.pid, NEXT_TELEMETRY_DISABLED: '1',
});
const nextBin = path.join(APP, 'node_modules/next/dist/bin/next');
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const titleOf = (html) => (html.match(/<title[^>]*>([^<]*)<\/title>/) || [])[1];
let server = null;
const raw = async (url) => { const r = await fetch('http://127.0.0.1:' + server.port + url, { headers: { 'user-agent': 'curl/8.0' } }); return { status: r.status, html: await r.text() }; };
const start = async () => {
  server = { port: await freePort() };
  server.child = spawn(process.execPath, [nextBin, 'start', '-p', String(server.port)], { cwd: APP, env: env(), stdio: 'ignore' });
  for (let i = 0; i < 80; i++) { try { const r = await raw('/'); if (r.status === 200) return; } catch {} await new Promise((r) => setTimeout(r, 500)); }
  throw new Error('pages app did not start');
};
const revalidate = async (target) => {
  const res = await fetch('http://127.0.0.1:' + server.port + '/api/revalidate-pages', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-rankmadar-secret': 'secret-' + process.pid }, body: JSON.stringify({ path: target }),
  });
  return res.status;
};
const store = async (fn) => {
  const script = ["import { openStore } from '@rankmadar/store';", "const store = await openStore('./.rankmadar/data');", ...fn, "await store.close();"].join('\n');
  return execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: APP, encoding: 'utf8' });
};

try {
  await ok('the installed installer writes Pages Router integration files', async () => {
    const installer = await import(pathToFileURL(path.join(APP, 'node_modules/@rankmadar/installer/src/index.mjs')).href);
    assert.equal(await installer.main(['--root', APP, '--apply', '--base', 'https://client.test', '--name', 'Client', '--lang', 'en']), 0);
    assert.ok(fs.existsSync(path.join(APP, '.rankmadar/adapters/next-pages.mjs')));
    assert.ok(fs.existsSync(path.join(APP, '.rankmadar/adapters/revalidate-pages.js')));
    assert.ok(!fs.existsSync(path.join(APP, '.rankmadar/adapters/next-app.mjs')), 'a Pages Router app must not get App Router files');
  });

  await ok('the install settings seed a template, and the build succeeds', async () => {
    await store([
      "await store.putSiteSettings('site', { name: 'Client', baseUrl: 'https://client.test', sep: ' | ', templates: { page: { title: '%%title%% %%sep%% %%sitename%%' } }, defaults: { description: 'Default description from RankMadar.' } });",
      "await store.put({ id: 'home', websiteId: 'site', url: '/', contentType: 'page', slug: '' }, { actor: 'seed' });",
      "await store.put({ id: 'prod', websiteId: 'site', url: '/p/bottles/', contentType: 'page', slug: 'bottles' }, { actor: 'seed' });",
    ]);
    fs.copyFileSync(path.join(APP, '.rankmadar/adapters/revalidate-pages.js'), path.join(APP, 'pages/api/revalidate-pages.js'));
    let build = '';
    try { build = execFileSync(process.execPath, [nextBin, 'build', '.'], { cwd: APP, env: env(), encoding: 'utf8' }); }
    catch (e) { throw new Error('next build failed:\n' + (e.stdout || '') + (e.stderr || '').slice(-1500)); }
    assert.match(build, /Compiled successfully/);
    assert.match(build, /●|\//, 'the build report should list the pages');
  });

  let original;
  await ok('the statically generated page carries template metadata in raw HTML', async () => {
    await start();
    const home = await raw('/');
    assert.equal(home.status, 200);
    original = titleOf(home.html);
    assert.equal(original, 'Home | Client', 'the template composes title + site name: ' + original);
    assert.match(home.html, /content="Default description from RankMadar\."/);
    assert.match(home.html, /<link rel="canonical" href="https:\/\/client\.test\/"/);
  });

  await ok('the SSR dynamic route resolves its own page', async () => {
    const res = await raw('/p/bottles/');
    assert.equal(res.status, 200);
    assert.equal(titleOf(res.html), 'Bottles | Client', 'the SSR page composes its own title: ' + titleOf(res.html));
    assert.match(res.html, /<link rel="canonical" href="https:\/\/client\.test\/p\/bottles\/"/);
  });

  let override;
  await ok('a saved override reaches the regenerated page, and ISR regenerates', async () => {
    await store(["await store.put({ id: 'home', websiteId: 'site', url: '/', contentType: 'page', slug: '', title: 'Home saved by the editor', states: { title: 'override' }, description: 'Saved description.' }, { actor: 'editor' });"]);
    assert.equal(await revalidate('/'), 200);
    let after = null;
    for (let i = 0; i < 8; i++) { after = await raw('/'); if (titleOf(after.html) === 'Home saved by the editor') break; await new Promise((r) => setTimeout(r, 750)); }
    override = titleOf(after.html);
    assert.equal(override, 'Home saved by the editor', 'the override must win: ' + override);
    assert.match(after.html, /content="Saved description\."/);
  });

  await ok('restoring the revision brings the template output back', async () => {
    await store([
      "const revs = store.history('home');",
      "const restored = await store.rollback('home', revs[revs.length - 1].id, { actor: 'cli' });",
      "if (!restored) throw new Error('rollback failed');",
    ]);
    assert.equal(await revalidate('/'), 200);
    let back = null;
    for (let i = 0; i < 8; i++) { back = await raw('/'); if (titleOf(back.html) === original) break; await new Promise((r) => setTimeout(r, 750)); }
    assert.equal(titleOf(back.html), original, 'the restored HTML must match the original: ' + titleOf(back.html));
  });

  await ok('the dynamic route keeps its own metadata through the whole cycle', async () => {
    const res = await raw('/p/bottles/');
    assert.equal(titleOf(res.html), 'Bottles | Client');
  });

  await ok('the served HTML is stable after a restart', async () => {
    server.child.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 500));
    await start();
    const again = await raw('/');
    assert.equal(titleOf(again.html), original);
    assert.equal((again.html.match(/<title[^>]*>/g) || []).length, 1, 'one title only');
  });
} finally {
  if (server && server.child) { try { server.child.kill('SIGKILL'); } catch {} }
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' PAGES ROUTER RUNTIME CHECKS PASSED');
