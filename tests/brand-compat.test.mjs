#!/usr/bin/env node
/**
 * The compatibility surface, one test per kept legacy name.
 *
 * Every identifier that was renamed has exactly one test here that proves the OLD spelling still
 * reaches the product. If a fallback is removed, a test fails — the audit cannot rot silently.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/m2.mjs';
import { loadConfig } from '../server/config.mjs';
import {
  envGet, legacyEnvInUse, ENV_WARNED, SESSION_COOKIE, SESSION_COOKIE_LEGACY,
  STORE_JSON, STORE_JSON_LEGACY, IDENTITY_JSON, IDENTITY_JSON_LEGACY, DATA_DIR, DATA_DIR_LEGACY,
  INSTALL_DIR, INSTALL_DIR_LEGACY, WASM_ARTIFACT, WASM_ARTIFACT_LEGACY, ROUTE_PREFIX, ROUTE_PREFIX_LEGACY,
  storageFile, dataDirFor, installDirFor,
} from '@rankmadar/brand';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-brand-'));

/* ---------------------------------------------------------------- 1. env */

await ok('env: RANKMADAR_* is read, and YOUST_* still configures the server', () => {
  assert.equal(envGet('PORT', { RANKMADAR_PORT: '5001' }), '5001');
  assert.equal(envGet('PORT', { YOUST_PORT: '5002' }), '5002');
  assert.equal(envGet('PORT', { RANKMADAR_PORT: '5001', YOUST_PORT: '5002' }), '5001', 'canonical wins');
  assert.equal(envGet('PORT', {}), undefined);
  assert.ok(legacyEnvInUse().includes('YOUST_PORT'));
  assert.ok(ENV_WARNED.has('YOUST_PORT'), 'a legacy read warns exactly once');
});

await ok('env: the whole legacy configuration block still loads', () => {
  const legacyOnly = {
    YOUST_PORT: '4799', YOUST_HOST: '0.0.0.0', YOUST_DATA: './legacy-data', YOUST_STORAGE: './legacy-seo.db',
    YOUST_PUBLIC_URL: 'https://legacy.example', YOUST_ALLOWED_ORIGINS: 'https://legacy.example',
    YOUST_MULTI_INSTANCE: '0', YOUST_SMTP_URL: 'smtp://x', YOUST_ALLOW_PRIVATE: '0',
  };
  const cfg = loadConfig(legacyOnly);
  assert.equal(cfg.port, 4799);
  assert.equal(cfg.host, '0.0.0.0');
  assert.equal(cfg.dataDir, './legacy-data');
  assert.equal(cfg.storageKind, 'sqlite');
  assert.equal(cfg.publicUrl, 'https://legacy.example');
  assert.deepEqual(cfg.allowedOrigins, ['https://legacy.example']);
  assert.equal(cfg.mailConfigured, true);
});

await ok('env: production validation names the canonical variables', () => {
  const cfg = loadConfig({ NODE_ENV: 'production' });
  const text = cfg.problems.join('\n');
  assert.match(text, /RANKMADAR_PUBLIC_URL/);
  assert.doesNotMatch(text, /YOUST_/, 'operator-facing errors must not tell anyone to set the old name');
});

/* ---------------------------------------------------------------- 2. cookie */

const dir = tmp();
process.env.RANKMADAR_DATA = path.join(dir, 'data');
process.env.NODE_ENV = 'test';

const srv = await startServer({ env: { ...process.env, RANKMADAR_DATA: path.join(dir, 'data'), RANKMADAR_PORT: '0', NODE_ENV: 'test' } });
const base = srv.url;
const PASS = 'Secur3-Gateway-Fox-2026';
const EMAIL = 'owner@brand.test';

const post = async (p, body, cookie) => fetch(base + '/api/v1/' + p, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body || {}),
});
const get = async (p, cookie) => fetch(base + '/api/v1/' + p, { headers: cookie ? { cookie } : {} });

await srv.identity.register ? null : null;

await ok('cookie: a fresh login sets rm_sid and never yse_sid', async () => {
  // First-run setup creates the owner account this test logs in with.
  const setup = await post('auth/setup', { email: EMAIL, password: PASS, name: 'Owner', orgName: 'Brand test', website: { name: 'Brand', baseUrl: 'https://brand.test' } });
  assert.equal(setup.status, 201, 'first-run setup: ' + setup.status + ' ' + (await setup.text()).slice(0, 160));
  const login = await post('auth/login', { email: EMAIL, password: PASS });
  assert.ok(login.ok, 'login must succeed: ' + login.status + ' ' + (await login.text()).slice(0, 200));
  const raw = login.headers.getSetCookie ? login.headers.getSetCookie() : [login.headers.get('set-cookie')];
  const joined = raw.join('|');
  assert.ok(joined.includes(SESSION_COOKIE + '='), 'canonical cookie issued');
  assert.ok(!joined.includes(SESSION_COOKIE_LEGACY + '='), 'the old cookie is never issued');
});

await ok('cookie: a session presented under yse_sid is revoked, and replaying it fails', async () => {
  const login = await post('auth/login', { email: EMAIL, password: PASS });
  assert.ok(login.ok);
  const raw = (login.headers.getSetCookie ? login.headers.getSetCookie() : [login.headers.get('set-cookie')]).join('; ');
  const token = (raw.match(/rm_sid=([^;]+)/) || [])[1];
  assert.ok(token, 'a session token was issued');

  const asNew = await get('auth/me', 'rm_sid=' + token);
  assert.equal(asNew.status, 200, 'the canonical cookie works');

  // The same token, under the pre-rename cookie name: not accepted, and revoked on sight.
  const asLegacy = await get('websites', SESSION_COOKIE_LEGACY + '=' + token);
  assert.equal(asLegacy.status, 401, 'a legacy cookie must not authenticate');
  const cleared = (asLegacy.headers.getSetCookie ? asLegacy.headers.getSetCookie() : [asLegacy.headers.get('set-cookie')]).join('|');
  assert.match(cleared, /rm_sid=;/, 'the browser is told to drop the old cookie');

  const me = await get('auth/me', SESSION_COOKIE_LEGACY + '=' + token);
  assert.equal((await me.json()).user, null, 'the session is not attached to the request');

  const replayLegacy = await get('websites', SESSION_COOKIE_LEGACY + '=' + token);
  assert.equal(replayLegacy.status, 401, 'replay of the legacy cookie is rejected');
  const replayNew = await get('websites', 'rm_sid=' + token);
  assert.equal(replayNew.status, 401, 'the session itself was revoked by the rotation, not merely renamed');
});

/* ---------------------------------------------------------------- 3. storage */

await ok('storage: the JSON store reads youst-seo.json and writes rankmadar-seo.json', async () => {
  const { JsonStore } = await import('@rankmadar/store');
  const d = tmp();
  const legacy = { schemaVersion: 1, site: { name: 'L' }, pages: { p1: { id: 'p1', url: '/x', websiteId: 'w1' } }, revisions: [], sites: {}, websites: {} };
  fs.writeFileSync(path.join(d, STORE_JSON_LEGACY), JSON.stringify(legacy));

  const store = new JsonStore({ dir: d });
  await store.open();
  assert.ok(store.get('p1'), 'the legacy file was opened');
  await store.put(Object.assign({}, store.get('p1'), { title: 'saved' }));
  assert.ok(fs.existsSync(path.join(d, STORE_JSON)), 'the next write lands under the new name');
  assert.ok(fs.existsSync(path.join(d, STORE_JSON_LEGACY)), 'the old file is left in place');
});

await ok('storage: the identity store reads youst-identity.json and writes the new name', async () => {
  const { IdentityStore } = await import('@rankmadar/auth');
  const d = tmp();
  const legacy = { schemaVersion: 1, orgs: [{ id: 'org_a', name: 'A' }], websites: [], users: [], memberships: [], sessions: [], apiKeys: [], invites: [], resets: [], audit: [], settings: {} };
  fs.writeFileSync(path.join(d, IDENTITY_JSON_LEGACY), JSON.stringify(legacy));
  const s = await IdentityStore.open({ dir: d });
  assert.equal(s.state.orgs[0].id, 'org_a', 'the legacy identity document was read');
  await s.persist();
  assert.ok(fs.existsSync(path.join(d, IDENTITY_JSON)), 'persisted under the canonical name');
  assert.ok(fs.existsSync(path.join(d, IDENTITY_JSON_LEGACY)), 'the old document is kept');
});

await ok('storage: the SQLite store adopts youst-seo.db by copying, not by moving', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { SqliteStore } = await import('@rankmadar/store');
  const d = tmp();
  const legacyPath = path.join(d, 'youst-seo.db');
  const db = new DatabaseSync(legacyPath);
  db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE pages (id TEXT PRIMARY KEY, url TEXT, json TEXT NOT NULL); CREATE TABLE revisions (id TEXT PRIMARY KEY, page_id TEXT, seq INTEGER, at TEXT, json TEXT NOT NULL);');
  db.prepare('INSERT INTO meta VALUES (?,?)').run('site', JSON.stringify({ name: 'L' }));
  db.prepare('INSERT INTO pages (id,url,json) VALUES (?,?,?)').run('p1', '/x', JSON.stringify({ id: 'p1', url: '/x', websiteId: 'w1' }));
  db.close();

  const store = new SqliteStore({ dir: d });
  await store.open();
  assert.ok(store.get('p1'), 'the legacy database opened');
  assert.ok(fs.existsSync(path.join(d, 'rankmadar-seo.db')), 'the canonical database now exists');
  assert.ok(fs.existsSync(legacyPath), 'the old database was not moved or deleted');
  await store.close();
});

await ok('storage: the data directory and install directory adopt an existing legacy one', () => {
  const d = tmp();
  assert.equal(dataDirFor(d).dir, path.join(d, DATA_DIR), 'a clean directory gets the canonical name');
  fs.mkdirSync(path.join(d, DATA_DIR_LEGACY));
  assert.equal(dataDirFor(d).dir, path.join(d, DATA_DIR_LEGACY), 'an existing legacy directory is used');
  assert.equal(dataDirFor(d).legacy, true);

  const root = tmp();
  assert.equal(installDirFor(root).dir, path.join(root, INSTALL_DIR));
  fs.mkdirSync(path.join(root, INSTALL_DIR_LEGACY));
  assert.equal(installDirFor(root).dir, path.join(root, INSTALL_DIR_LEGACY));
});

await ok('storage: storageFile reports which name it found', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, STORE_JSON_LEGACY), '{}');
  const r = storageFile(d, 'store-json');
  assert.equal(r.legacy, true);
  assert.equal(path.basename(r.file), STORE_JSON_LEGACY);
  fs.writeFileSync(path.join(d, STORE_JSON), '{}');
  const c = storageFile(d, 'store-json');
  assert.equal(c.legacy, false, 'the canonical file wins once it exists');
});

/* ------------------------------------------------------- 4. wasm / routes / bins */

await ok('wasm: the loader accepts the pre-rename artefact name and symbols', async () => {
  assert.equal(WASM_ARTIFACT, 'rankmadar_keyphrase_distribution.wasm');
  assert.equal(WASM_ARTIFACT_LEGACY, 'youst_keyphrase_distribution.wasm');
  const { assessDistribution } = await import('@rankmadar/core/lib/keyphrase-distribution-wasm.mjs');
  // A stand-in instance that exports only the legacy symbols: exactly what the shipped artefact has.
  const calls = [];
  const instance = {
    exports: {
      memory: new WebAssembly.Memory({ initial: 1 }),
      youst_alloc: (n) => { calls.push('alloc'); return 0; },
      youst_assess: () => { calls.push('assess'); const ptr = 1024; const dv = new DataView(instance.exports.memory.buffer); dv.setUint32(ptr, 0, true); return ptr; },
      youst_free: () => { calls.push('free'); },
    },
  };
  const r = assessDistribution(instance, { text: 'a b c', keyphrase: 'a' });
  assert.equal(r.engine, 'rust-wasm');
  assert.deepEqual(calls.slice(0, 2), ['alloc', 'assess'], 'the legacy symbols were used');
});

await ok('routes: both /__rankmadar and the legacy /__youst prefix are served by the plugin server', async () => {
  const { spawn } = await import('node:child_process');
  const site = tmp();
  fs.writeFileSync(path.join(site, 'index.html'), '<html><head><title>x</title></head><body>hi</body></html>');
  // A random port in a fixed band collided on CI (another job held it) and a 6 s poll was too short for a
  // cold runner, so the assertion fired while the server was still booting. Ask the OS for a free port,
  // keep the child's stderr for the failure message, and allow a realistic start-up budget.
  const { createServer } = await import('node:net');
  const port = await new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
  let childErr = '';
  const child = spawn(process.execPath, [path.join(process.cwd(), 'server/serve.mjs'), '--site', site, '--port', String(port)], { stdio: ['ignore', 'ignore', 'pipe'] });
  child.stderr.on('data', (b) => { childErr += String(b).slice(0, 2000); });
  try {
    let up = false;
    for (let i = 0; i < 200 && !up; i++) {
      await new Promise((r) => setTimeout(r, 100));
      if (child.exitCode !== null) break;
      up = await fetch(`http://127.0.0.1:${port}/` + ROUTE_PREFIX + '/admin.js').then(() => true).catch(() => false);
    }
    assert.ok(up, 'the plugin server started on port ' + port + ' (exit=' + child.exitCode + ') ' + childErr.trim().slice(0, 400));
    for (const [label, prefix] of [['canonical', ROUTE_PREFIX], ['legacy', ROUTE_PREFIX_LEGACY]]) {
      const js = await fetch(`http://127.0.0.1:${port}/` + prefix + '/admin.js');
      assert.equal(js.status, 200, label + ' admin bundle answers');
      const changes = await fetch(`http://127.0.0.1:${port}/` + prefix + '/api/changes');
      assert.equal(changes.status, 200, label + ' api prefix answers');
    }
    // The page is still served, and gets the canonical script tags injected.
    const page = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.match(page, /\/__rankmadar\//, 'injected markup uses the canonical prefix');
    // The pre-rename opt-out flag is still honoured.
    const optedOut = await (await fetch(`http://127.0.0.1:${port}/?noyoust`)).text();
    assert.doesNotMatch(optedOut, /__rankmadar\/launcher\.js/, '?noyoust still disables the overlay');
  } finally {
    child.kill();
  }
});

await ok('cli: `rankmadar` is canonical and `youst` is installed as the same program', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'packages/rankmadar-cli/package.json'), 'utf8'));
  assert.equal(pkg.name, '@rankmadar/cli');
  assert.equal(pkg.bin.rankmadar, './bin/rankmadar.mjs');
  assert.equal(pkg.bin.youst, './bin/rankmadar.mjs', 'the deprecated alias points at the same entry point');
  const root = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
  assert.equal(root.name, 'rankmadar');
  assert.ok(root.bin.youst && root.bin.rankmadar);
});

await srv.server.close();
console.log('\nALL ' + n + ' BRAND COMPATIBILITY CHECKS PASSED');
