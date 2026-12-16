#!/usr/bin/env node
/**
 * M6: a real Next.js application, a real production build, raw HTTP HTML.
 *
 * App Router (generateMetadata, dynamic [slug]) + Pages Router (getServerSideProps and
 * getStaticProps with revalidate) are built and started, then the *served* HTML is read
 * with a plain HTTP GET — no browser, no hydration, no client JavaScript.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '@rankmadar/store';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
if (!fs.existsSync(nextBin) || process.env.RANKMADAR_SKIP_NEXT === '1') {
  console.error('SKIPPED — next is not installed in this workspace');
  process.exit(3);
}
const nextVersion = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'next', 'package.json'), 'utf8')).version;
const reactVersion = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'react', 'package.json'), 'utf8')).version;

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-next-'));
const APP = path.join(W, 'app');
const DATA = path.join(W, 'data');
fs.cpSync(path.join(root, 'tests/fixtures/next-m6'), APP, { recursive: true });
fs.mkdirSync(DATA, { recursive: true });
const link = path.join(APP, 'node_modules');
try { fs.symlinkSync(path.join(root, 'node_modules'), link, 'junction'); }
catch { fs.symlinkSync(path.join(root, 'node_modules'), link); }

const env = Object.assign({}, process.env, {
  RANKMADAR_STORE: DATA, RANKMADAR_WEBSITE: 'web_m6', RANKMADAR_BASE: 'https://m6.test',
  NEXT_TELEMETRY_DISABLED: '1',
});

const store = await openStore(DATA);
await store.putSiteSettings('web_m6', {
  name: 'Beta Site', baseUrl: 'https://m6.test', sep: ' | ',
  templates: { page: { title: '%%title%% %%sep%% %%sitename%%' } },
  defaults: { description: 'Default description for the M6 site.', robots: 'index,follow' },
});
const HOSTILE = {
  '@context': 'https://schema.org',
  '@type': 'Product',
  name: 'Bottles </script><script>alert(1)</script>',
  description: 'Ampersands & <b>bold</b> \u2028 line separators',
};
await store.put({ id: 'm6_nx1', websiteId: 'web_m6', url: '/product/bottles/', contentType: 'page', slug: 'bottles', schema: HOSTILE }, { actor: 'seed' });
await store.put({ id: 'm6_nx2', websiteId: 'web_m6', url: '/legacy/manual/', contentType: 'page', slug: 'manual', title: 'Written by a human', states: { title: 'override' } }, { actor: 'seed' });
await store.put({ id: 'm6_nx3', websiteId: 'web_m6', url: '/about/', contentType: 'page', slug: 'about' }, { actor: 'seed' });
await store.close();

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); });
});

let server = null;
const raw = async (url) => {
  const res = await fetch('http://127.0.0.1:' + server.port + url, { headers: { 'user-agent': 'curl/8.0' } });
  return { status: res.status, html: await res.text() };
};
const titleOf = (html) => (html.match(/<title[^>]*>([^<]*)<\/title>/) || [])[1];
const count = (html, re) => (html.match(re) || []).length;

try {
  await ok('a real Next.js production build succeeds (App Router + Pages Router)', async () => {
    const r = spawnSync(process.execPath, [nextBin, 'build', '.'], { cwd: APP, env, encoding: 'utf8' });
    assert.equal(r.status, 0, 'next build failed:\n' + (r.stdout || '') + (r.stderr || ''));
    assert.match(r.stdout, /Compiled successfully/);
    assert.ok(fs.existsSync(path.join(APP, '.next', 'prerender-manifest.json')));
    console.log('  next ' + nextVersion + ' · react ' + reactVersion);
  });

  await ok('the built app starts and serves the App Router route', async () => {
    server = { port: await freePort() };
    server.child = spawn(process.execPath, [nextBin, 'start', '-p', String(server.port)], { cwd: APP, env, stdio: 'ignore' });
    for (let i = 0; i < 60; i++) {
      try { const r = await raw('/about/'); if (r.status === 200) break; } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    const r = await raw('/product/bottles/');
    assert.equal(r.status, 200, 'App Router page must answer 200');
  });

  await ok('App Router: resolved title, description, canonical, robots and og in the raw HTML', async () => {
    const { html } = await raw('/product/bottles/');
    assert.equal(titleOf(html), 'Beta Site', 'template with no page title composes the site name');
    assert.equal(count(html, /<title[^>]*>/g), 1, 'exactly one <title>');
    assert.match(html, /<meta name="description" content="Default description for the M6 site\."/);
    assert.match(html, /<link rel="canonical" href="https:\/\/m6\.test\/product\/bottles\/"/);
    assert.match(html, /<meta name="robots" content="index, follow"/);
    assert.match(html, /<meta property="og:title" content="Beta Site"/);
    assert.equal(count(html, /rel="canonical"/g), 1, 'no duplicated canonical');
  });

  await ok('Pages Router (SSR): the human override reaches the raw HTML', async () => {
    const { status, html } = await raw('/legacy/manual/');
    assert.equal(status, 200);
    assert.equal(titleOf(html), 'Written by a human');
    assert.match(html, /<link rel="canonical" href="https:\/\/m6\.test\/legacy\/manual\/"/);
    assert.match(html, /content="Default description for the M6 site\."/);
  });

  await ok('SSG + ISR: a statically generated page carries the resolved metadata', async () => {
    const { status, html } = await raw('/about/');
    assert.equal(status, 200);
    assert.equal(titleOf(html), 'Beta Site');
    assert.match(html, /content="Default description for the M6 site\."/);
    const manifest = JSON.parse(fs.readFileSync(path.join(APP, '.next', 'prerender-manifest.json'), 'utf8'));
    assert.ok(manifest.routes['/about'], 'the page is prerendered');
    assert.equal(manifest.routes['/about'].initialRevalidateSeconds, 30, 'ISR revalidate would be honoured');
  });

  await ok('changed settings reach a dynamic route with no rebuild (restart the server only)', async () => {
    const s2 = await openStore(DATA);
    await s2.putSiteSettings('web_m6', { name: 'Beta Renamed', baseUrl: 'https://m6.test', sep: ' | ', templates: { page: { title: '%%sitename%% %%sep%% %%title%%' } }, defaults: { description: 'Renamed default.', robots: 'index,follow' } });
    await s2.close();
    // The JSON adapter keeps its state in memory, so the server is restarted — but the
    // Next build output is untouched: no rebuild is needed for metadata to change.
    const builtAt = fs.statSync(path.join(APP, '.next', 'prerender-manifest.json')).mtimeMs;
    server.child.kill('SIGKILL');
    server = { port: await freePort() };
    server.child = spawn(process.execPath, [nextBin, 'start', '-p', String(server.port)], { cwd: APP, env, stdio: 'ignore' });
    for (let i = 0; i < 60; i++) {
      try { const r = await raw('/about/'); if (r.status === 200) break; } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    assert.equal(fs.statSync(path.join(APP, '.next', 'prerender-manifest.json')).mtimeMs, builtAt, 'no rebuild happened');
    const { html } = await raw('/product/bottles/');
    assert.equal(titleOf(html), 'Beta Renamed', 'the dynamic route re-reads settings: ' + titleOf(html));
    assert.match(html, /content="Renamed default\."/);
  });

  await ok('structured data is a real ld+json script, escaped, and never a <meta>', async () => {
    const { html } = await raw('/product/bottles/');
    assert.equal(count(html, /<script type="application\/ld\+json">/g), 1, 'exactly one JSON-LD script');
    assert.equal(count(html, /(name|property)="application\/ld\+json"/g), 0, 'JSON-LD must not be a meta tag');
    const body = (html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1] || '';
    const parsed = JSON.parse(body.replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\u0026/g, '&').replace(/\\u2028/g, '\u2028'));
    assert.equal(parsed['@type'], 'Product');
    assert.match(parsed.name, /alert\(1\)/);
    assert.ok(body.includes('\\u003c/script\\u003e') || !body.includes('</script>'), 'the payload must not contain a literal closing tag');
    assert.equal(count(html, /<script>alert\(1\)<\/script>/g), 0, 'no injected script element');
    assert.equal(count(html, /<script/g), count(html, /<\/script>/g), 'every script tag is balanced');
  });

  await ok('no SEO tag is emitted twice and nothing depends on client JavaScript', async () => {
    const { html } = await raw('/product/bottles/');
    for (const re of [/<title[^>]*>/g, /name="description"/g, /rel="canonical"/g, /name="robots"/g]) {
      assert.equal(count(html, re), 1, 'duplicated tag: ' + re);
    }
    assert.ok(!/<script[^>]*>document\.title/.test(html), 'metadata must not be set from the client');
  });
} finally {
  if (server && server.child) { try { server.child.kill('SIGKILL'); } catch {} }
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' REAL NEXT.JS CHECKS PASSED · next ' + nextVersion + ' · react ' + reactVersion);
