#!/usr/bin/env node
import { fullClosure } from '../tools/release/workspace-closure.mjs';
// Install list = the workspace closure, resolved from packages/<name>/package.json. A typed list
// silently stops covering the tree: these tests asked npm for @rankmadar/brand after the rebrand
// and failed on a 404 that looked like a product defect.
const closureNames = () => fullClosure(fileURLToPath(new URL('../packages', import.meta.url)))
  .order.map((e) => e.dir.split(/[\\/]/).pop());
// ---
/**
 * M6: real Express, real packages.
 *
 * The RankMadar packages are packed into tarballs and extracted into a fresh application's
 * node_modules — no symlink back to the development repository — then a real express@4 +
 * compression server serves static, dynamic and non-HTML routes over HTTP.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import zlib from 'node:zlib';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-express-'));
const APP = path.join(W, 'app');
const PKGS = path.join(W, 'pkgs');
const DATA = path.join(W, 'data');
for (const d of [APP, PKGS, path.join(APP, 'node_modules', '@rankmadar'), DATA]) fs.mkdirSync(d, { recursive: true });

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe', shell: process.platform === 'win32', ...opts });

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

// --- 1. pack the real artifacts and extract them into the app ------------------------------
const packages = closureNames();
const tarballs = {};
for (const p of packages) {
  const out = run(npm, ['pack', '--pack-destination', PKGS, '--silent'], { cwd: path.join(root, 'packages', p) }).trim().split('\n').pop();
  tarballs[p] = path.join(PKGS, out);
  assert.ok(fs.existsSync(tarballs[p]), 'missing tarball for ' + p);
}
// Install the packed artifacts exactly as a customer would: npm, from tarballs.
function pkgDir(p) { return path.join(APP, 'node_modules', '@rankmadar', p.replace('rankmadar-', '')); }
const installArgs = ['install', '--no-audit', '--no-fund', '--silent', 'express@4', 'compression@1.7.4',
  ...packages.map((p) => tarballs[p])];
run(npm, installArgs, { cwd: APP });
for (const p of packages) {
  const manifest = JSON.parse(fs.readFileSync(path.join(pkgDir(p), 'package.json'), 'utf8'));
  assert.equal(manifest.name, '@rankmadar/' + p.replace('rankmadar-', ''), 'unexpected package: ' + manifest.name);
  assert.ok(fs.existsSync(path.join(pkgDir(p), 'src')), p + ' must ship its sources');
}


const expressVersion = JSON.parse(fs.readFileSync(path.join(APP, 'node_modules', 'express', 'package.json'), 'utf8')).version;

// --- 2. seed a store the running server will read ------------------------------------------
const { openStore } = await import(pathToFileURL(path.join(APP, 'node_modules', '@rankmadar', 'store', 'src', 'index.mjs')).href);
const store = await openStore(DATA);
await store.putSiteSettings('web_ex', {
  name: 'شركة الفا للبلاستيك', baseUrl: 'https://ex.test', sep: ' | ',
  templates: { page: { title: '%%title%% %%sep%% %%sitename%%' } },
  defaults: { description: 'وصف افتراضي عربي لكل الصفحات.', robots: 'index,follow' },
});
await store.put({ id: 'ex_1', websiteId: 'web_ex', url: '/blog/bottles/', contentType: 'page', slug: 'bottles', title: 'زجاجات PET معتمدة', states: { title: 'override' } }, { actor: 'seed' });
await store.put({ id: 'ex_3', websiteId: 'web_ex', url: '/end/bottles/', contentType: 'page', slug: 'bottles', title: 'زجاجات PET معتمدة', states: { title: 'override' } }, { actor: 'seed' });
await store.put({ id: 'ex_4', websiteId: 'web_ex', url: '/static/', contentType: 'page', slug: 'static' }, { actor: 'seed' });
await store.put({ id: 'ex_2', websiteId: 'web_ex', url: '/blog/hostile/', contentType: 'page', slug: 'hostile', title: '"><script>alert(1)</script>', states: { title: 'override' } }, { actor: 'seed' });
await store.close();

// --- 3. a real Express application ---------------------------------------------------------
fs.writeFileSync(path.join(APP, 'server.mjs'), `
import express from 'express';
import compression from 'compression';
import { openStore } from '@rankmadar/store';
import { createMetadataSource, expressMetadata } from '@rankmadar/adapters';

const store = await openStore(process.env.RANKMADAR_STORE);
// Simulate a database that goes away while the server keeps running.
const broken = process.env.RANKMADAR_BREAK_STORE === '1'
  ? new Proxy(store, { get(t, k) { if (k === 'byUrl' || k === 'settingsFor' || k === 'get' || k === 'byUrlTenant') return () => { throw new Error('store down'); }; const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } })
  : store;
const source = createMetadataSource({ store: broken, websiteId: 'web_ex', baseUrl: 'https://ex.test', ttlMs: 0,
  onError: (e) => console.error('[rankmadar] ' + e.message) });
const app = express();
app.use(compression({ threshold: 0 }));  // compress even the small fixture page: compression must still compose with rewriting
app.use(expressMetadata({ source }));

const page = (h1, extra = '') => '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>قديم</title></head><body><h1>' + h1 + '</h1><p>نص عربي للصفحة، طويل بما يكفي ليُعتبر مقتطفاً.</p>' + extra + '</body></html>';

app.get('/blog/:slug/', (req, res) => res.send(page('زجاجات')));
app.get('/end/:slug/', (req, res) => res.end(page('نهاية')));
app.get('/static/', (req, res) => res.send(page('ثابت')));
app.get('/api/json', (req, res) => res.json({ ok: true }));
app.get('/api/text', (req, res) => { res.type('text/plain'); res.send('not html <html>'); });
app.get('/health', (req, res) => res.send('ok'));

const server = app.listen(0, () => console.log('PORT ' + server.address().port));
`);

let child = null;
const start = async () => {
  const port = await new Promise((resolve) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  child = spawn(process.execPath, [path.join(APP, 'server.mjs')], {
    cwd: APP, env: Object.assign({}, process.env, { RANKMADAR_STORE: DATA, RANKMADAR_PORT: String(port), NODE_ENV: 'production' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (d) => process.env.RANKMADAR_DEBUG ? process.stderr.write('[server] ' + d) : null);
  const ready = await new Promise((resolve) => {
    let buf = '';
    const onData = (d) => { buf += d.toString(); const m = buf.match(/PORT (\d+)/); if (m) resolve(Number(m[1])); };
    child.stdout.on('data', onData);
    setTimeout(() => resolve(null), 15000);
  });
  assert.ok(ready, 'express app did not start');
  return ready;
};
let port = await start();
const get = async (url, headers = {}) => {
  const res = await fetch('http://127.0.0.1:' + port + url, { headers: Object.assign({ 'user-agent': 'curl/8.0' }, headers) });
  const body = await res.text();
  return { status: res.status, headers: res.headers, body };
};
const count = (s, re) => (s.match(re) || []).length;
const titleOf = (html) => (html.match(/<title[^>]*>([^<]*)<\/title>/) || [])[1];

try {
  await ok('express ' + expressVersion + ' serves a dynamic route with resolved metadata (res.send)', async () => {
    const r = await get('/blog/bottles/');
    assert.equal(r.status, 200);
    assert.equal(titleOf(r.body), 'زجاجات PET معتمدة', 'the Arabic override must survive: ' + titleOf(r.body));
    assert.match(r.body, /content="وصف افتراضي عربي لكل الصفحات\."/);
    assert.match(r.body, /<link rel="canonical" href="https:\/\/ex\.test\/blog\/bottles\/"/);
    assert.match(r.body, /dir="rtl"/, 'the document keeps its own attributes');
  });

  await ok('res.end() is rewritten too, and only once', async () => {
    const r = await get('/end/bottles/');
    if (process.env.RANKMADAR_DEBUG) console.log('  /end/ status', r.status, 'ct', r.headers.get('content-type'), 'len', r.body.length, JSON.stringify(r.body.slice(0, 120)));
    assert.equal(r.status, 200);
    assert.equal(count(r.body, /<title[^>]*>/g), 1, 'exactly one title');
    assert.equal(count(r.body, /rel="canonical"/g), 1);
    assert.match(r.body, /<title[^>]*>زجاجات PET معتمدة<\/title>/, titleOf(r.body));
  });

  await ok('static routes work and non-HTML responses are untouched', async () => {
    const stat = await get('/static/');
    assert.equal(stat.status, 200);
    assert.match(stat.body, /<title[^>]*>ثابت \| شركة الفا للبلاستيك<\/title>/, 'template composed: ' + titleOf(stat.body));
    const json = await get('/api/json');
    assert.equal(json.body, '{"ok":true}');
    assert.match(json.headers.get('content-type') || '', /application\/json/);
    const text = await get('/api/text');
    assert.equal(text.body, 'not html <html>', 'text/plain must pass through byte-identically');
  });

  await ok('content-length matches the body and compression still negotiates', async () => {
    const plain = await get('/blog/bottles/', { 'accept-encoding': 'identity' });
    assert.equal(Number(plain.headers.get('content-length')), Buffer.byteLength(plain.body), 'content-length must match the rewritten body');
    const gz = await get('/blog/bottles/', { 'accept-encoding': 'gzip' });
    assert.match(gz.headers.get('content-encoding') || '', /gzip|br/, 'compression middleware must still apply');
    assert.equal(gz.status, 200);
  });

  await ok('hostile metadata is escaped, never injected as markup', async () => {
    const r = await get('/blog/hostile/');
    if (process.env.RANKMADAR_DEBUG) {
      const i = r.body.indexOf('alert');
      console.log('  hostile body:', JSON.stringify(r.body.slice(Math.max(0, i - 120), i + 120)));
    }
    assert.equal(r.status, 200);
    assert.equal(count(r.body, /<script>alert\(1\)<\/script>/g), 0, 'no injected script element');
    assert.match(titleOf(r.body) || '', /&lt;script&gt;alert\(1\)&lt;\/script&gt;|<script>/, 'the value is escaped in the title: ' + titleOf(r.body));
    assert.equal(count(r.body, /<title[^>]*>/g), 1);
  });

  await ok('a store that cannot be read never breaks the page', async () => {
    child.kill('SIGKILL');
    process.env.RANKMADAR_BREAK_STORE = '1';            // the store starts failing mid-flight
    port = await start();
    const r = await get('/blog/bottles/');
    assert.equal(r.status, 200, 'the page must still be served');
    assert.match(r.body, /زجاجات/, 'with its original content');
    assert.match(r.body, /<title>قديم<\/title>/, 'the untouched original title is served');
    assert.equal(count(r.body, /<title[^>]*>/g), 1);
  });
} finally {
  if (child) { try { child.kill('SIGKILL'); } catch {} }
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' REAL EXPRESS CHECKS PASSED · express ' + expressVersion + ' · packed artifacts');
