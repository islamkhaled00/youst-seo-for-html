#!/usr/bin/env node
/**
 * M4 editor — HTTP contract: shell, self-hosted assets, CSRF handshake, analysis,
 * save/rollback, permissions and conflicts. The browser acceptance run drives the
 * same endpoints through the UI; this suite is the part CI can execute headless.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m4http-'));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const srv = await startServer({ env: { ...process.env, RANKMADAR_DATA: path.join(dir, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' } });

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const PASS = 'Quartz-Orbit-9n!v';
const EMAIL = 'm4@rankmadar.test';
let cookie = '', csrf = '', site = '';
const post = async (p, body, extra = {}) => {
  const headers = Object.assign({ 'content-type': 'application/json' }, extra);
  if (body !== undefined) {}
  if (cookie) headers.cookie = cookie;
  const res = await fetch(srv.url + '/api/v1/' + p, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('rm_sid=')) cookie = kv; }
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json, headers: res.headers };
};
const call = async (p, { method = 'GET', headers = {}, body } = {}) => {
  const h = Object.assign({}, headers);
  if (cookie) h.cookie = cookie;
  if (csrf && method !== 'GET') h['x-csrf-token'] = csrf;
  if (body !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(srv.url + '/api/v1/' + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json, headers: res.headers };
};
const page = (wid, pid) => '/websites/' + wid + '/pages/' + pid;

try {
  await ok('the editor shell is served with language, direction and self-hosted assets', async () => {
    const ar = await fetch(srv.url + '/editor?lang=ar');
    assert.equal(ar.status, 200);
    const html = await ar.text();
    assert.match(html, /<html lang="ar" dir="rtl">/);
    assert.match(html, /\/__rankmadar\/editor\/editor\.css/);
    assert.match(html, /\/__rankmadar\/editor\/editor\.js/);
    assert.doesNotMatch(html, /https?:\/\/(?!127\.0\.0\.1)/, 'no third-party asset may be referenced');
    const en = await (await fetch(srv.url + '/editor?lang=en')).text();
    assert.match(en, /<html lang="en" dir="ltr">/);
  });

  await ok('CSS and JS are served from the package with correct types; nothing else is', async () => {
    for (const [name, type] of [['editor.css', 'text/css'], ['editor.js', 'application/javascript']]) {
      const r = await fetch(srv.url + '/__rankmadar/editor/' + name);
      assert.equal(r.status, 200, name);
      assert.match(r.headers.get('content-type') || '', new RegExp(type));
      assert.equal(r.headers.get('cache-control'), 'no-cache', 'an upgraded editor must not come from a stale cache');
      assert.ok((await r.text()).length > 500, name + ' is not empty');
    }
    assert.equal((await fetch(srv.url + '/__rankmadar/editor/../src/index.mjs')).status, 404);
    assert.equal((await fetch(srv.url + '/__rankmadar/editor/nope.js')).status, 404);
  });

  await ok('an anonymous visitor gets no CSRF token; a session gets its own', async () => {
    const anon = await (await fetch(srv.url + '/api/v1/auth/state')).json();
    assert.equal(anon.requiresAuth, true);
    assert.equal(anon.csrf, null);
    const s = await post('auth/setup', { email: EMAIL, password: PASS, orgName: 'M4', website: { name: 'M4 site' } });
    assert.equal(s.status, 201, JSON.stringify(s.json));
    site = s.json.website.id;
    const l = await post('auth/login', { email: EMAIL, password: PASS });
    assert.equal(l.status, 200, JSON.stringify(l.json));
    csrf = l.json.csrf;
    const authed = await (await fetch(srv.url + '/api/v1/auth/state', { headers: { cookie } })).json();
    assert.equal(authed.requiresAuth, false);
    assert.equal(typeof authed.csrf, 'string');
    assert.equal(authed.csrf, csrf, 'the boot token must be the session token');
  });

  await ok('analysis on the seeded page returns scores, checks and recommendations', async () => {
    await srv.store.put({ id: 'page_m4', websiteId: site, url: '/m4', title: 'M4 page', keyphrase: 'seo editor', content: '<h1>SEO editor</h1><p>An embedded SEO editor with live analysis, previews and revisions. It analyses the content you are writing right now.</p>' }, { actor: 'seed' });
    const r = await call(page(site, 'page_m4') + '/analysis', { method: 'POST', body: { content: '<h1>SEO editor</h1><p>An embedded SEO editor with live analysis.</p>', keyphrase: 'seo editor', lang: 'en' } });
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 200));
    // Ten independent findings, of which the distribution verdict is delivered as `distribution`
    // with its own row, so nine carry the checks collection.
    assert.ok(r.json.checks.seo.length >= 9, 'checks, got ' + r.json.checks.seo.length);
    assert.ok(r.json.distribution && r.json.distribution.engine === 'rust-wasm');
    assert.equal(r.json.direction, 'ltr');
  });

  await ok('save persists the slug too, and creates exactly one revision', async () => {
    const before = await call(page(site, 'page_m4'));
    const v = before.json.record.version;
    const r = await call(page(site, 'page_m4'), { method: 'PUT', headers: { 'if-match': '"v' + v + '"' }, body: { title: 'Saved from the editor', slug: 'saved-from-editor', description: 'A saved description.' } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const after = await call(page(site, 'page_m4'));
    assert.equal(after.json.record.title, 'Saved from the editor');
    assert.equal(after.json.record.slug, 'saved-from-editor');
    const revs = await call(page(site, 'page_m4') + '/revisions');
    assert.equal(revs.json.rows.length, 2, 'save must add one revision');
  });

  await ok('a stale If-Match is refused with 409 and nothing changes', async () => {
    const stale = await call(page(site, 'page_m4'), { method: 'PUT', headers: { 'if-match': '"v1"' }, body: { title: 'stale write' } });
    assert.equal(stale.status, 409, JSON.stringify(stale.json));
    const now = await call(page(site, 'page_m4'));
    assert.equal(now.json.record.title, 'Saved from the editor');
  });

  await ok('rollback creates a new revision instead of rewriting history', async () => {
    const revs = await call(page(site, 'page_m4') + '/revisions');
    const oldest = revs.json.rows[revs.json.rows.length - 1].id;
    const rb = await call(page(site, 'page_m4') + '/rollback', { method: 'POST', body: { revisionId: oldest } });
    assert.equal(rb.status, 200, JSON.stringify(rb.json));
    const after = await call(page(site, 'page_m4'));
    assert.equal(after.json.record.title, 'M4 page');
    const revs2 = await call(page(site, 'page_m4') + '/revisions');
    assert.equal(revs2.json.rows.length, 3, 'rollback is a new revision');
  });

  await ok('an API key without analysis.run or metadata.edit is refused, and never crashes', async () => {
    const k = await call('api-keys', { method: 'POST', body: { name: 'reader', permissions: ['metadata.read'] } });
    assert.equal(k.status, 201, JSON.stringify(k.json));
    const a = await fetch(srv.url + '/api/v1' + page(site, 'page_m4') + '/analysis', { method: 'POST', headers: { authorization: 'Bearer ' + k.json.plaintext, 'content-type': 'application/json' }, body: JSON.stringify({ content: '<p>x</p>' }) });
    assert.equal(a.status, 403);
    const w = await fetch(srv.url + '/api/v1' + page(site, 'page_m4'), { method: 'PUT', headers: { authorization: 'Bearer ' + k.json.plaintext, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'nope' }) });
    assert.equal(w.status, 403);
    const human = await fetch(srv.url + '/api/v1/auth/sessions', { headers: { authorization: 'Bearer ' + k.json.plaintext } });
    assert.equal(human.status, 403, 'human-only routes answer 403 for a key, never 500');
    assert.equal((await human.json()).error.code, 'HUMAN_SESSION_REQUIRED');
  });

  await ok('a foreign website is 404 for analysis and for writes', async () => {
    const a = await call('/websites/web_foreign/pages/page_m4/analysis', { method: 'POST', body: { content: '<p>x</p>' } });
    assert.equal(a.status, 404);
    const w = await call('/websites/web_foreign/pages/page_m4', { method: 'PUT', body: { title: 'x' } });
    assert.equal(w.status, 404);
  });

  await ok('analysis never writes: version and revision count are untouched', async () => {
    const before = await call(page(site, 'page_m4'));
    const revsBefore = await call(page(site, 'page_m4') + '/revisions');
    await call(page(site, 'page_m4') + '/analysis', { method: 'POST', body: { content: '<h1>SEO editor</h1><p>text</p>', keyphrase: 'seo editor' } });
    const after = await call(page(site, 'page_m4'));
    const revsAfter = await call(page(site, 'page_m4') + '/revisions');
    assert.equal(after.json.record.version, before.json.record.version);
    assert.equal(revsAfter.json.rows.length, revsBefore.json.rows.length);
  });

  await ok('the shell itself carries no tenant data', async () => {
    const html = await (await fetch(srv.url + '/editor')).text();
    assert.doesNotMatch(html, /M4 page|Saved from the editor/, 'the served shell must contain no page content');
  });
} finally {
  try { srv.server.close(); await srv.identity.close(); await srv.store.close(); } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' EDITOR HTTP CHECKS PASSED');
