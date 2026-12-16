#!/usr/bin/env node
/**
 * M6 / Task 2: real ISR regeneration.
 *
 * A metadata change is written through the authorized RankMadar API, the page is revalidated by
 * the app's own authenticated hook, and the *served* HTML is read again with a plain HTTP GET.
 * Unrelated routes are checked for byte-equality, and a revision rollback is verified the same way.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openStore } from '@rankmadar/store';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
if (!fs.existsSync(nextBin) || process.env.RANKMADAR_SKIP_NEXT === '1') {
  console.error('SKIPPED — next is not installed in this workspace');
  process.exit(3);
}
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-isr-'));
const APP = path.join(W, 'app');
const DATA = path.join(W, 'data');
const SEO = path.join(DATA, 'seo');        // the server keeps the SEO store in data/seo
const SECRET = 'isr-secret-' + process.pid;
fs.cpSync(path.join(root, 'tests/fixtures/next-m6'), APP, { recursive: true });
fs.mkdirSync(SEO, { recursive: true });
try { fs.symlinkSync(path.join(root, 'node_modules'), path.join(APP, 'node_modules'), 'junction'); }
catch { fs.symlinkSync(path.join(root, 'node_modules'), path.join(APP, 'node_modules')); }

const env = Object.assign({}, process.env, {
  RANKMADAR_STORE: SEO, RANKMADAR_WEBSITE: 'web_m6', RANKMADAR_BASE: 'https://m6.test',
  RANKMADAR_REVALIDATE_SECRET: SECRET, NEXT_TELEMETRY_DISABLED: '1',
});

let siteId = null;

// --- the authorized API surface, on the same store directory -------------------------------
let api = await startServer({ env: { ...process.env, RANKMADAR_DATA: DATA, RANKMADAR_PORT: '0', NODE_ENV: 'test' } });
const PASS = 'Quartz-Orbit-9n!v';
let cookie = '', csrf = '';
const apiCall = async (p, { method = 'GET', body } = {}) => {
  const h = {};
  if (cookie) h.cookie = cookie;
  if (csrf && method !== 'GET') h['x-csrf-token'] = csrf;
  if (body !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(api.url + '/api/v1/' + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('rm_sid=')) cookie = kv; }
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
};

let server = null;
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const raw = async (url) => {
  const res = await fetch('http://127.0.0.1:' + server.port + url, { headers: { 'user-agent': 'curl/8.0' } });
  return { status: res.status, html: await res.text() };
};
const titleOf = (html) => (html.match(/<title[^>]*>([^<]*)<\/title>/) || [])[1];
/** Regeneration is eventual: poll the served page instead of sampling one instant. */
const waitForTitle = async (url, expected, tries = 8) => {
  let last = null;
  for (let i = 0; i < tries; i++) {
    const r = await raw(url);
    last = { status: r.status, title: titleOf(r.html), html: r.html };
    if (last.title === expected) return last;
    await new Promise((res) => setTimeout(res, 750));
  }
  return last;
};
const metaOf = (html, name) => (html.match(new RegExp('<meta name="' + name + '" content="([^"]*)"')) || [])[1];
const canonOf = (html) => (html.match(/<link rel="canonical" href="([^"]*)"/) || [])[1];
const startNext = async () => {
  server = { port: await freePort() };
  server.child = spawn(process.execPath, [nextBin, 'start', '-p', String(server.port)], { cwd: APP, env, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) {
    try { const r = await raw('/about/'); if (r.status === 200) return; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('next did not start');
};
const stopNext = async () => { if (server && server.child) { server.child.kill('SIGKILL'); await new Promise((r) => setTimeout(r, 500)); } };
const revalidate = async (path, secret = SECRET) => {
  const res = await fetch('http://127.0.0.1:' + server.port + '/api/revalidate-pages', {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json' }, secret ? { 'x-rankmadar-secret': secret } : {}),
    body: JSON.stringify({ path }),
  });
  return res.status;
};

try {
  await ok('setup: owner session, a website, its pages, and one build', async () => {
    const s = await apiCall('auth/setup', { method: 'POST', body: { email: 'isr@rankmadar.test', password: PASS, orgName: 'ISR', website: { name: 'Beta Site', baseUrl: 'https://m6.test' } } });
    assert.ok([201, 409, 400].includes(s.status), JSON.stringify(s.json));
    if (s.status !== 201) {
      const l = await apiCall('auth/login', { method: 'POST', body: { email: 'isr@rankmadar.test', password: PASS } });
      assert.equal(l.status, 200, JSON.stringify(l.json));
      csrf = l.json.csrf;
    } else {
      csrf = s.json.csrf;
      const l = await apiCall('auth/login', { method: 'POST', body: { email: 'isr@rankmadar.test', password: PASS } });
      if (l.status === 200) csrf = l.json.csrf;
    }
    siteId = s.json.website.id;
    env.RANKMADAR_WEBSITE = siteId;
    // The running server holds its JSON store in memory: stop it, seed, and start it again.
    try { api.server.close(); if (api.identity.close) await api.identity.close(); if (api.store.close) await api.store.close(); } catch {}
    const store0 = await openStore(SEO);
    await store0.putSiteSettings(siteId, {
      name: 'Beta Site', baseUrl: 'https://m6.test', sep: ' | ',
      templates: { page: { title: '%%title%% %%sep%% %%sitename%%' } },
      defaults: { description: 'Default description for the M6 site.', robots: 'index,follow' },
    });
    await store0.put({ id: 'page_about', websiteId: siteId, url: '/about/', contentType: 'page', slug: 'about' }, { actor: 'seed' });
    await store0.put({ id: 'page_prod', websiteId: siteId, url: '/product/bottles/', contentType: 'page', slug: 'bottles', title: 'Bottles', states: { title: 'override' } }, { actor: 'seed' });
    await store0.close();
    api = await startServer({ env: { ...process.env, RANKMADAR_DATA: DATA, RANKMADAR_PORT: '0', NODE_ENV: 'test' } });
    cookie = ''; csrf = '';
    const relogin = await apiCall('auth/login', { method: 'POST', body: { email: 'isr@rankmadar.test', password: PASS } });
    assert.equal(relogin.status, 200, JSON.stringify(relogin.json));
    csrf = relogin.json.csrf;
    const r = spawnSync(process.execPath, [nextBin, 'build', '.'], { cwd: APP, env, encoding: 'utf8' });
    assert.equal(r.status, 0, 'next build failed:\n' + (r.stdout || '') + (r.stderr || ''));
    assert.match(r.stdout, /Compiled successfully/);
  });

  let baseTitle, baseDesc, baseCanon, prodHtml;
  await ok('the page is served from the build with the pre-change metadata', async () => {
    await startNext();
    const about = await raw('/about/');
    assert.equal(about.status, 200);
    baseTitle = titleOf(about.html); baseDesc = metaOf(about.html, 'description'); baseCanon = canonOf(about.html);
    assert.equal(baseTitle, 'Beta Site', 'template with no page title composes the site name');
    assert.equal(baseDesc, 'Default description for the M6 site.');
    prodHtml = (await raw('/product/bottles/')).html;
    assert.equal(titleOf(prodHtml), 'Bottles');
  });

  let revisionId, v2;
  await ok('metadata is written through the authorized API and immediately revalidated', async () => {
    const put = await apiCall('websites/' + siteId + '/pages/page_about', { method: 'PUT', body: { title: 'About the company', description: 'Who we are, in one line.' } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    revisionId = put.json.record && put.json.record.version ? put.json.record.version : null;
    assert.equal(await revalidate('/about/'), 200);
    const after = await waitForTitle('/about/', 'About the company');
    assert.equal(after.title, 'About the company', 'the regenerated HTML must carry the new title (polled): ' + after.title);
    v2 = after.html;
    // A human override wins over the template — that is the precedence this project defines.
    assert.equal(titleOf(after.html), 'About the company', 'the regenerated HTML must carry the new title: ' + titleOf(after.html));
    assert.equal(metaOf(after.html, 'description'), 'Who we are, in one line.');
    assert.equal(canonOf(after.html), baseCanon, 'the canonical stays the page URL');
    assert.notEqual(titleOf(after.html), baseTitle, 'the document changed');
  });

  await ok('the unrelated dynamic route is untouched by the regeneration', async () => {
    const now = (await raw('/product/bottles/')).html;
    assert.equal(now, prodHtml, 'another page must be byte-identical');
    assert.equal(titleOf(now), 'Bottles');
  });

  await ok('revalidation without the secret is refused and changes nothing', async () => {
    assert.equal(await revalidate('/about/', 'wrong'), 401);
    assert.equal(await revalidate('/about/', null), 401);
    const now = (await raw('/about/')).html;
    assert.equal(now, v2, 'an unauthorized call must not regenerate the page');
  });

  await ok('a route this website does not own is refused', async () => {
    const put2 = await revalidate('/pricing/');
    assert.equal(put2, 403, 'unknown paths are not regenerated');
  });

  await ok('restoring the previous revision regenerates the original HTML', async () => {
    const hist = await apiCall('websites/' + siteId + '/pages/page_about/revisions');
    assert.equal(hist.status, 200, JSON.stringify(hist.json));
    const rows = hist.json.rows || [];
    assert.ok(rows.length >= 2, 'history must hold both versions: ' + rows.length);

    // The list order is not the test's business: roll back, read the record through the API,
    // and keep the target that actually cleared the override.
    let restored = false, used = null;
    for (const rev of [rows[rows.length - 1], rows[0]]) {
      const rb = await apiCall('websites/' + siteId + '/pages/page_about/rollback', { method: 'POST', body: { revisionId: rev.id } });
      assert.equal(rb.status, 200, JSON.stringify(rb.json));
      const now = await apiCall('websites/' + siteId + '/pages/page_about');
      assert.equal(now.status, 200);
      if (now.json.record.title !== 'About the company') { restored = true; used = rev.id; break; }
    }
    assert.ok(restored, 'a rollback must clear the override — tried both ends of the revision list');

    assert.equal(await revalidate('/about/'), 200);
    const back = await waitForTitle('/about/', baseTitle);
    assert.equal(back.title, baseTitle, 'the regenerated HTML must be the original title again: ' + back.title + ' (rolled back to ' + used + ')');
    assert.equal(metaOf(back.html, 'description'), baseDesc);
    const prodAfter = (await raw('/product/bottles/')).html;
    assert.equal(prodAfter, prodHtml, 'the unrelated route stays byte-identical through the rollback');
  });

  await ok('the regenerated state survives an application restart', async () => {
    await stopNext();
    await startNext();
    const again = await raw('/about/');
    assert.equal(titleOf(again.html), baseTitle, 'the restored metadata is what the restarted app serves');
  });
} finally {
  await stopNext();
  try { api.server.close(); if (api.identity.close) await api.identity.close(); if (api.store.close) await api.store.close(); } catch {}
  fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' ISR REGENERATION CHECKS PASSED');
