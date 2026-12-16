#!/usr/bin/env node
/**
 * M5 (first increment): website settings + content-type templates.
 * Precedence is proven end to end: override → source → template → site default.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m5-'));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const srv = await startServer({ env: { ...process.env, RANKMADAR_DATA: path.join(dir, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' } });

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const PASS = 'Quartz-Orbit-9n!v';
let cookie = '', csrf = '', site = '';
const call = async (p, { method = 'GET', body, key } = {}) => {
  const h = {};
  if (cookie) h.cookie = cookie;
  if (csrf && method !== 'GET') h['x-csrf-token'] = csrf;
  if (key) h.authorization = 'Bearer ' + key;
  if (body !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(srv.url + '/api/v1/' + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('rm_sid=')) cookie = kv; }
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
};

try {
  await ok('setup + login, then a page with no title at all', async () => {
    const s = await call('auth/setup', { method: 'POST', body: { email: 'm5@rankmadar.test', password: PASS, orgName: 'M5', website: { name: 'Alfa Plastics', baseUrl: 'https://m5.test' } } });
    assert.equal(s.status, 201, JSON.stringify(s.json));
    site = s.json.website.id;
    const l = await call('auth/login', { method: 'POST', body: { email: 'm5@rankmadar.test', password: PASS } });
    assert.equal(l.status, 200, JSON.stringify(l.json));
    csrf = l.json.csrf;
    await srv.store.put({ id: 'page_plain', websiteId: site, url: '/plain', contentType: 'page', slug: 'plain' }, { actor: 'seed' });
    await srv.store.put({ id: 'page_product', websiteId: site, url: '/product', contentType: 'product', slug: 'widget' }, { actor: 'seed' });
  });

  await ok('settings default to empty and require website.read', async () => {
    const r = await call('websites/' + site + '/settings');
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(r.json.settings.templates, {});
    assert.equal(r.json.settings.name, 'Alfa Plastics');
  });

  await ok('a title template is validated: unknown placeholders are refused', async () => {
    const bad = await call('websites/' + site + '/settings', { method: 'PUT', body: { templates: { page: { title: '%%nope%% x' } } } });
    assert.equal(bad.status, 400, JSON.stringify(bad.json));
    const badType = await call('websites/' + site + '/settings', { method: 'PUT', body: { templates: { 'not a type!': { title: 'x' } } } });
    assert.equal(badType.status, 400);
  });

  await ok('templates and defaults are stored and returned', async () => {
    const r = await call('websites/' + site + '/settings', { method: 'PUT', body: {
      templates: { page: { title: '%%title%% %%sep%% %%sitename%%', description: '%%excerpt%%' } },
      defaults: { description: 'Default description for every page.', robots: 'index,follow' },
    } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.settings.templates.page.title, '%%title%% %%sep%% %%sitename%%');
    const back = await call('websites/' + site + '/settings');
    assert.equal(back.json.settings.defaults.description, 'Default description for every page.');
  });

  await ok('the separator is a persisted setting, not a hardcoded dash', async () => {
    const r = await call('websites/' + site + '/settings', { method: 'PUT', body: { sep: ' | ' } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.settings.sep, ' | ');
    const back = await call('websites/' + site + '/settings');
    assert.equal(back.json.settings.sep, ' | ');
    const tooLong = await call('websites/' + site + '/settings', { method: 'PUT', body: { sep: '123456' } });
    assert.equal(tooLong.status, 400, 'a six-character separator is refused');
  });

  await ok('the preview endpoint uses the same resolver and persists nothing', async () => {
    const before = (await call('websites/' + site + '/settings')).json.settings;
    const r = await call('websites/' + site + '/settings/preview', { method: 'POST', body: { name: 'Preview Name', sep: ' | ', templates: { page: { title: '%%title%% %%sep%% %%sitename%%' } }, sample: { contentType: 'page', slug: 'x' } } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.preview.title.value, 'Preview Name', 'empty title + separator must not leave a dangling pipe: ' + JSON.stringify(r.json.preview.title));
    assert.equal(r.json.preview.title.state, 'template');
    const after = (await call('websites/' + site + '/settings')).json.settings;
    assert.deepEqual(after, before, 'the preview must not write');
    const denied = await call('websites/web_foreign/settings/preview', { method: 'POST', body: {} });
    assert.equal(denied.status, 404, 'no preview across tenants');
  });

  await ok('a page without a title resolves through the template (with the site name)', async () => {
    const r = await call('websites/' + site + '/pages/page_plain');
    assert.equal(r.status, 200);
    const res = r.json.resolved;
    assert.equal(res.title.state, 'template', JSON.stringify(res.title));
    assert.match(res.title.value, /Alfa Plastics/, 'the site name must be rendered into the template: ' + res.title.value);
    assert.equal(res.title.value, 'Alfa Plastics', 'no dangling separator when the title is empty: ' + JSON.stringify(res.title.value));
    assert.equal(res.description.state, 'site', 'no excerpt → the site default applies: ' + JSON.stringify(res.description));
    assert.equal(res.description.value, 'Default description for every page.');
  });

  await ok('an explicit page override still wins over the template', async () => {
    await srv.store.put({ id: 'page_override', websiteId: site, url: '/override', contentType: 'page', title: 'Hand-written title', states: { title: 'override' } }, { actor: 'seed' });
    const r = await call('websites/' + site + '/pages/page_override');
    assert.equal(r.json.resolved.title.value, 'Hand-written title');
    assert.equal(r.json.resolved.title.state, 'override');
  });

  await ok('a content-type template only applies to its own type', async () => {
    const r = await call('websites/' + site + '/pages/page_product');
    assert.notEqual(r.json.resolved.title.state, 'template', 'the product page has no product template: ' + JSON.stringify(r.json.resolved.title));
  });

  await ok('only website.manage may change settings; a read key is refused', async () => {
    const k = await call('api-keys', { method: 'POST', body: { name: 'reader', permissions: ['website.read', 'metadata.read'] } });
    assert.equal(k.status, 201, JSON.stringify(k.json));
    const denied = await call('websites/' + site + '/settings', { method: 'PUT', key: k.json.plaintext, body: { name: 'hacked' } });
    assert.equal(denied.status, 403, JSON.stringify(denied.json));
    const read = await call('websites/' + site + '/settings', { key: k.json.plaintext });
    assert.equal(read.status, 200);
  });

  await ok('another tenant cannot read or change these settings', async () => {
    const get = await call('websites/web_foreign/settings');
    assert.equal(get.status, 404);
    const put = await call('websites/web_foreign/settings', { method: 'PUT', body: { name: 'x' } });
    assert.equal(put.status, 404);
  });

  await ok('settings survive a restart and the resolved title still uses the template', async () => {
    const s2 = await startServer({ env: { ...process.env, RANKMADAR_DATA: path.join(dir, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' } });
    try {
      const r = await fetch(s2.url + '/api/v1/websites/' + site + '/pages/page_plain', { headers: { cookie } });
      const j = await r.json();
      assert.match(j.resolved.title.value, /Alfa Plastics/);
      const st = await fetch(s2.url + '/api/v1/websites/' + site + '/settings', { headers: { cookie } });
      assert.equal((await st.json()).settings.templates.page.title, '%%title%% %%sep%% %%sitename%%');
    } finally {
      try { s2.server.close(); } catch {}
      try { if (s2.identity && s2.identity.close) await s2.identity.close(); } catch {}
      try { if (s2.store && s2.store.close) await s2.store.close(); } catch {}
    }
  });
} finally {
  try { srv.server.close(); await srv.identity.close(); await srv.store.close(); } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' SETTINGS/TEMPLATE CHECKS PASSED');
