#!/usr/bin/env node
/**
 * M6 / security row 18 on PostgreSQL — the two-organization fixture, under youst_runtime.
 *
 * Reuses the tenant-http fixtures (real organizations, websites, users, memberships) so the
 * cross-tenant column is exercised against real rows instead of guessed ids, then runs the
 * authorization matrix: anonymous, read-only, wrong website, and cross-tenant.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
{
  const u = new URL(url);
  const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.YOUST_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|tenant)($|_)/i.test(db))) {
    console.log('REFUSED — needs YOUST_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'youst-row18pg-'));
execFileSync(process.execPath, [path.join(root, 'packages/youst-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
const { openStore } = await import(path.join(root, 'packages/youst-store/src/index.mjs'));
const { hashPassword } = await import(path.join(root, 'packages/youst-auth/src/password.mjs'));
const { apiRoutes } = await import(path.join(root, 'server/api-v1.mjs'));
const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const admin = new Pool({ connectionString: url, max: 2 });

for (const t of ['audit_logs', 'login_attempts', 'sessions', 'password_resets', 'invitations', 'api_keys', 'memberships', 'websites', 'organizations', 'users']) await admin.query('TRUNCATE ' + t + ' RESTART IDENTITY CASCADE');
await admin.query('DELETE FROM security_settings');
await admin.query("INSERT INTO organizations (id,name) VALUES ('org_a','A'),('org_b','B')");
await admin.query("INSERT INTO websites (id,org_id,name,base_url) VALUES ('web_a','org_a','A','https://a.test'),('web_b','org_b','B','https://b.test')");
for (const [id, email] of [['usr_a', 'a@tenant.test'], ['usr_b', 'b@tenant.test']]) {
  await admin.query("INSERT INTO users (id,email,name,password_hash,status) VALUES ($1,$2,'U',$3,'active')", [id, email, hashPassword('Quartz-Orbit-9n!v')]);
}
await admin.query("INSERT INTO memberships (id,user_id,org_id,website_id,role) VALUES ('m_a','usr_a','org_a','web_a','website_admin'),('m_b','usr_b','org_b','web_b','website_admin')");

const store = await openStore(url);
await store.put({ id: 'page_a', websiteId: 'web_a', url: '/a/', title: 'A title', slug: 'a', contentType: 'page' }, { actor: 'seed' });
await store.put({ id: 'page_b', websiteId: 'web_b', url: '/b/', title: 'B title', slug: 'b', contentType: 'page' }, { actor: 'seed' });
if (store.close) await store.close();
execFileSync(process.execPath, [path.join(root, 'scripts/apply-seo-rls.mjs')], { env: Object.assign({}, process.env, { DATABASE_URL: url }), stdio: 'ignore' });

const boot = { YOUST_DATA: work, YOUST_STORAGE: process.env.DATABASE_URL_RUNTIME || url, YOUST_IDENTITY: 'postgres', YOUST_ENSURECHEMA: '0' };
const server = await new Promise((resolve, reject) => {
  const p = spawn(process.execPath, [path.join(root, 'tests/helpers/http-server-child.mjs')], { env: Object.assign({}, process.env, boot) });
  let out = '';
  p.stdout.on('data', (d) => {
    out += d;
    const line = out.split('\n').find((l) => l.trim().startsWith('{'));
    if (line) resolve({ proc: p, url: JSON.parse(line).url });
  });
  p.on('exit', (c) => reject(new Error('child exited ' + c + ' :: ' + out.slice(0, 200))));
  setTimeout(() => reject(new Error('timeout')), 30000);
});

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const PERM_KEY = { 'Quartz-Orbit-9n!v': null };
const login = async (email) => {
  const r = await fetch(server.url + '/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Quartz-Orbit-9n!v' }) });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], csrf: j.csrf };
};
const call = async (p, { method = 'GET', body, key, session } = {}) => {
  const h = {};
  if (session && session.cookie) h.cookie = session.cookie;
  if (session && session.csrf && method !== 'GET') h['x-csrf-token'] = session.csrf;
  if (key) h.authorization = 'Bearer ' + key;
  if (body !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(server.url + '/api/v1/' + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
};
const fill = (p, ids = {}) => p.replace(/:([a-zA-Z]+)/g, (_, k) => ids[k] ?? 'missing_id');

try {
  await ok('two real organizations are bootstrapped and both users can log in under youst_runtime', async () => {
    const A = await login('a@tenant.test');
    const B = await login('b@tenant.test');
    assert.ok(A.cookie && B.cookie);
    const meA = await call('auth/me', { session: A });
    assert.equal(meA.json.user.email, 'a@tenant.test');
    const meB = await call('auth/me', { session: B });
    assert.equal(meB.json.user.email, 'b@tenant.test');
    globalThis.S = { A, B };
  });

  const routes = apiRoutes();
  const guarded = routes.filter((r) => r.permission !== null);
  const widRoutes = guarded.filter((r) => r.path.includes(':wid'));

  await ok('anonymous callers are refused on every guarded route', async () => {
    const bad = [];
    for (const r of guarded) {
      const res = await call(fill(r.path, { wid: 'web_a', pid: 'page_a' }), { method: r.method, body: r.method === 'GET' ? undefined : {} });
      if (res.status !== 401) bad.push(r.method + ' ' + r.path + ' → ' + res.status);
    }
    assert.deepEqual(bad, [], 'routes not denying anonymous callers:\n  ' + bad.join('\n  '));
  });

  await ok('tenant B can read and write its own website', async () => {
    const B = globalThis.S.B;
    const read = await call('websites/web_b/pages/page_b', { session: B });
    assert.equal(read.status, 200, JSON.stringify(read.json));
    assert.equal(read.json.record.title, 'B title');
    const write = await call('websites/web_b/pages/page_b', { method: 'PUT', session: B, body: { title: 'B updated by B' } });
    assert.equal(write.status, 200, JSON.stringify(write.json));
  });

  await ok('tenant B is refused on tenant A resources — real rows, real runtime role', async () => {
    const B = globalThis.S.B;
    const bad = [];
    for (const r of widRoutes) {
      const res = await call(fill(r.path, { wid: 'web_a', pid: 'page_a' }), { method: r.method, session: B, body: r.method === 'GET' ? undefined : { title: 'x', name: 'x' } });
      if (![403, 404].includes(res.status)) bad.push(r.method + ' ' + r.path + ' → ' + res.status);
    }
    assert.deepEqual(bad, [], 'cross-tenant access allowed on:\n  ' + bad.join('\n  '));
  });

  await ok('tenant A is refused on tenant B resources (both directions)', async () => {
    const A = globalThis.S.A;
    const bad = [];
    for (const r of widRoutes) {
      const res = await call(fill(r.path, { wid: 'web_b', pid: 'page_b' }), { method: r.method, session: A, body: r.method === 'GET' ? undefined : { title: 'x', name: 'x' } });
      if (![403, 404].includes(res.status)) bad.push(r.method + ' ' + r.path + ' → ' + res.status);
    }
    assert.deepEqual(bad, [], 'reverse cross-tenant access allowed on:\n  ' + bad.join('\n  '));
  });

  await ok('a read-only API key cannot write, and refused writes leave no revision', async () => {
    const A = globalThis.S.A;
    const k = await call('api-keys', { method: 'POST', session: A, body: { name: 'reader', permissions: ['metadata.read', 'website.read'] } });
    assert.equal(k.status, 201, JSON.stringify(k.json));
    const before = (await admin.query('SELECT count(*)::int AS c FROM youst_revisions')).rows[0].c;
    const bad = [];
    for (const r of guarded.filter((x) => x.method !== 'GET' && !x.path.endsWith('/settings/preview'))) {
      const res = await call(fill(r.path, { wid: 'web_a', pid: 'page_a' }), { method: r.method, key: k.json.plaintext, body: {} });
      if (res.status !== 403) bad.push(r.method + ' ' + r.path + ' → ' + res.status);
    }
    const after = (await admin.query('SELECT count(*)::int AS c FROM youst_revisions')).rows[0].c;
    assert.deepEqual(bad, [], 'writes allowed for a read-only key:\n  ' + bad.join('\n  '));
    assert.equal(after, before, 'refused writes must not add revisions');
  });

  await ok('the runtime role cannot read another organization rows even if authorization is bypassed', async () => {
    const runtime = new Pool({ connectionString: process.env.DATABASE_URL_RUNTIME || url, max: 1 });
    const client = await runtime.connect();
    try {
      await client.query("SELECT set_config('app.org_ids', 'org_a', true)");
      const r = await client.query('SELECT id FROM youst_pages WHERE website_id = $1', ['web_b']);
      assert.equal(r.rowCount, 0, 'RLS must hide the other tenant: ' + r.rowCount);
      const own = await client.query('SELECT id FROM youst_pages WHERE website_id = $1', ['web_a']);
      assert.ok(own.rowCount >= 1, 'RLS must still show our own rows');
    } finally { client.release(); await runtime.end(); }
  });
} finally {
  try { server.proc.kill('SIGKILL'); } catch {}
  await admin.end();
  fs.rmSync(work, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' POSTGRES AUTHORIZATION CHECKS PASSED (row 18, youst_runtime)');
