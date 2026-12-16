#!/usr/bin/env node
/**
 * M3: the Plugin SDK wired into the host — a plugin can veto a metadata write,
 * and a plugin that cannot load stops the process instead of running half-armed.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-plugin-host-'));
const pluginDir = path.join(work, 'plugins', 'title-guard');
fs.mkdirSync(pluginDir, { recursive: true });
fs.writeFileSync(path.join(pluginDir, 'rankmadar-plugin.json'), JSON.stringify({
  name: 'title-guard', version: '1.0.0', main: 'index.mjs',
  hooks: ['metadata:validate'], permissions: ['metadata.read'], order: 5,
}, null, 2));
fs.writeFileSync(path.join(pluginDir, 'index.mjs'),
  "export const handlers = { 'metadata:validate': async (p) => (String((p.fields || {}).title || '').includes('FORBIDDEN') ? { ok: false, reason: 'forbidden title' } : { ok: true }) };\n");

const env = {
  ...process.env,
  RANKMADAR_DATA: path.join(work, 'data'),
  RANKMADAR_PORT: '0',
  NODE_ENV: 'test',
  RANKMADAR_PLUGIN_DIRS: pluginDir,
  RANKMADAR_PLUGIN_PERMISSIONS: 'metadata.read',
};

const { startServer } = await import((await import('node:url')).pathToFileURL(path.join(root, 'server/m2.mjs')).href);
let srv;
const out = [];
const origLog = console.log;
console.log = (...a) => { out.push(a.join(' ')); origLog(...a); };
srv = await startServer({ env });

let n = 0;
const ok = async (name, fn) => { await fn(); n++; origLog('✓', name); };
const PASS = 'Plugin-Host-9t!v';
const EMAIL = 'plugins@rankmadar.test';

let cookie = '';
const remember = (res) => {
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('rm_sid=')) cookie = kv; }
};
const call = async (method, p, { body, csrf } = {}) => {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  if (csrf) headers['x-csrf-token'] = csrf;
  const res = await fetch(srv.url + '/api/v1/' + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  remember(res);
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json, headers: res.headers };
};

let siteId, csrf;
try {
  await ok('the server loads the plugin from the configured directory', async () => {
    assert.ok(out.some((l) => l.includes('[plugins] loaded 1')), 'startup must report the loaded plugin: ' + out.join(' | '));
  });

  await ok('setup + login establish a session and a website', async () => {
    const s = await call('POST', 'auth/setup', { body: { email: EMAIL, password: PASS, orgName: 'Plugins', website: { name: 'P' } } });
    assert.equal(s.status, 201, JSON.stringify(s.json));
    siteId = s.json.website && s.json.website.id;
    assert.ok(siteId, 'setup must return the website id');
    const l = await call('POST', 'auth/login', { body: { email: EMAIL, password: PASS } });
    assert.equal(l.status, 200, JSON.stringify(l.json));
    csrf = l.json.csrf;
    assert.ok(cookie, 'login must set the session cookie');
  });

  await ok('a plugin veto blocks the write and nothing changes', async () => {
    await srv.store.put({ id: 'page_p1', websiteId: siteId, url: '/p1', title: 'Base title' }, { actor: 'seed' });
    const before = srv.store.get('page_p1');
    const r = await call('PUT', 'websites/' + siteId + '/pages/page_p1', { body: { title: 'FORBIDDEN title' }, csrf });
    assert.equal(r.status, 400, JSON.stringify(r.json));
    assert.equal(r.json.error.code, 'EVALID');
    assert.match(r.json.error.message, /title-guard/);
    const after = srv.store.get('page_p1');
    assert.equal(after.title, before.title, 'the record must not change');
    assert.equal(after.version, before.version, 'no revision may be created by a vetoed write');
  });

  await ok('the same write passes when the plugin approves it', async () => {
    const before = srv.store.get('page_p1');
    const r = await call('PUT', 'websites/' + siteId + '/pages/page_p1', { body: { title: 'Approved title' }, csrf });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const after = srv.store.get('page_p1');
    assert.equal(after.title, 'Approved title');
    assert.equal(after.version, before.version + 1, 'an approved write bumps exactly one version');
  });

  await ok('a plugin that cannot load stops the server instead of running half-armed', async () => {
    const bad = path.join(work, 'plugins', 'broken');
    fs.mkdirSync(bad, { recursive: true });
    fs.writeFileSync(path.join(bad, 'rankmadar-plugin.json'), JSON.stringify({ name: 'X', version: '1', main: 'index.mjs', hooks: ['nope'] }));
    const child = spawn(process.execPath, [path.join(root, 'tests/helpers/http-server-child.mjs')], {
      env: { ...env, RANKMADAR_DATA: path.join(work, 'data-bad'), RANKMADAR_PLUGIN_DIRS: bad },
    });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    const code = await new Promise((res) => child.on('exit', res));
    assert.notEqual(code, 0, 'a broken plugin must fail startup');
    assert.match(err, /refused/, 'the reason must be printed: ' + err.slice(0, 200));
  });
} finally {
  try { srv.server.close(); } catch {}
  try { if (srv.identity && srv.identity.close) await srv.identity.close(); } catch {}
  try { if (srv.store && srv.store.close) await srv.store.close(); } catch {}
  fs.rmSync(work, { recursive: true, force: true });
  console.log = origLog;
}
origLog('\nALL ' + n + ' PLUGIN HOST CHECKS PASSED');
