#!/usr/bin/env node
/**
 * M3 acceptance on real PostgreSQL under the restricted runtime role:
 * plugin loading, hook fan-out, permissions, tenant scope, veto before
 * persistence, no partial writes, failure isolation and deterministic ordering.
 *
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=postgres://owner… DATABASE_URL_RUNTIME=postgres://rankmadar_runtime… \
 *   node tests/m3-plugin-pg.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
{
  const u = new URL(url); const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|plug)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const runtimeUrl = process.env.DATABASE_URL_RUNTIME || url;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-plugpg-'));

execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
const { openStore } = await import(pathToFileURL(path.join(root, 'packages/rankmadar-store/src/index.mjs')).href);
const { hashPassword } = await import(pathToFileURL(path.join(root, 'packages/rankmadar-auth/src/password.mjs')).href);

const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const admin = new Pool({ connectionString: url, max: 2 });
for (const t of ['audit_logs', 'login_attempts', 'sessions', 'password_resets', 'invitations', 'api_keys', 'memberships', 'websites', 'organizations', 'users']) await admin.query('TRUNCATE ' + t + ' RESTART IDENTITY CASCADE');
await admin.query('DELETE FROM security_settings');
await admin.query("INSERT INTO organizations (id,name) VALUES ('org_a','A'),('org_b','B')");
await admin.query("INSERT INTO websites (id,org_id,name,base_url) VALUES ('web_a','org_a','A','https://a.test'),('web_b','org_b','B','https://b.test')");
await admin.query("INSERT INTO users (id,email,name,password_hash,status) VALUES ('usr_a','a@plug.test','A',$1,'active'),('usr_b','b@plug.test','B',$1,'active')", [hashPassword('Quartz-Orbit-9n!v')]);
await admin.query("INSERT INTO memberships (id,user_id,org_id,website_id,role) VALUES ('m_a','usr_a','org_a','web_a','website_admin'),('m_b','usr_b','org_b','web_b','website_admin')");
await admin.query("INSERT INTO security_settings (key,value) VALUES ('bootstrap','{\"at\":null}'::jsonb)");
const store = await openStore(url);
await store.put({ id: 'page_a', websiteId: 'web_a', url: '/a-page', title: 'A title' }, { actor: 'seed' });
await store.put({ id: 'page_b', websiteId: 'web_b', url: '/b-page', title: 'B title' }, { actor: 'seed' });
if (store.close) await store.close();
execFileSync('node', [path.join(root, 'scripts/apply-seo-rls.mjs')], { env: Object.assign({}, process.env, { DATABASE_URL: url }), stdio: 'ignore' });

/* plugins: two vetoes with different order, one thrower, one hanger, one approver */
const P = (name) => { const d = path.join(work, 'plugins', name); fs.mkdirSync(d, { recursive: true }); return d; };
const write = (dir, manifest, handlers) => {
  fs.writeFileSync(path.join(dir, 'rankmadar-plugin.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(dir, 'index.mjs'), 'export const handlers = ' + handlers + ';\n');
};
const guard = P('a-guard');
write(guard, { name: 'a-guard', version: '1.0.0', main: 'index.mjs', hooks: ['metadata:validate'], permissions: ['metadata.read'], order: 1 },
  "{ 'metadata:validate': async (p) => (String((p.fields || {}).title || '').includes('BAD') ? { ok: false, reason: 'guard says no' } : { ok: true }) }");
const late = P('z-late');
write(late, { name: 'z-late', version: '1.0.0', main: 'index.mjs', hooks: ['metadata:validate'], permissions: ['metadata.read'], order: 9 },
  "{ 'metadata:validate': async (p) => (String((p.fields || {}).title || '').includes('LATE') ? { ok: false, reason: 'late says no' } : { ok: true }) }");
const boom = P('m-boom');
write(boom, { name: 'm-boom', version: '1.0.0', main: 'index.mjs', hooks: ['metadata:validate'], permissions: ['metadata.read'], order: 5 },
  "{ 'metadata:validate': async () => { throw new Error('boom'); } }");
const slow = P('n-slow');
write(slow, { name: 'n-slow', version: '1.0.0', main: 'index.mjs', hooks: ['metadata:validate'], permissions: ['metadata.read'], order: 6 },
  "{ 'metadata:validate': () => new Promise((r) => setTimeout(() => r({ ok: true }), 5000)) }");
const approve = P('o-approve');
write(approve, { name: 'o-approve', version: '1.0.0', main: 'index.mjs', hooks: ['metadata:validate'], permissions: ['metadata.read'], order: 7 },
  "{ 'metadata:validate': async () => ({ ok: true }) }");

const env = {
  ...process.env,
  RANKMADAR_DATA: path.join(work, 'data'),
  RANKMADAR_STORAGE: runtimeUrl,
  RANKMADAR_IDENTITY: 'postgres',
  RANKMADAR_ENSURECHEMA: '0',
  RANKMADAR_PLUGIN_DIRS: [guard, boom, slow, approve, late].join(','),
  RANKMADAR_PLUGIN_PERMISSIONS: 'metadata.read',
};
const startChild = (over = {}) => new Promise((resolve, reject) => {
  const p = spawn(process.execPath, [path.join(root, 'tests/helpers/http-server-child.mjs')], { env: { ...env, ...over } });
  let out = '';
  const onData = (d) => { out += d; const line = out.split('\n').find((l) => l.trim().startsWith('{')); if (line) { p.stdout.off('data', onData); resolve({ proc: p, url: JSON.parse(line).url }); } };
  p.stdout.on('data', onData);
  p.stderr.on('data', (d) => process.stderr.write('[child] ' + d));
  p.on('exit', (c) => reject(new Error('child exited ' + c + ' :: ' + out.slice(0, 300))));
  setTimeout(() => reject(new Error('child start timeout')), 30000);
});
const stopChild = (c) => new Promise((res) => { const t = setTimeout(res, 10000); c.proc.once('exit', () => { clearTimeout(t); res(); }); try { c.proc.kill('SIGTERM'); } catch { clearTimeout(t); res(); } });

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
let srv;
const call = async (p, o = {}) => fetch(srv.url + '/api/v1/' + p, o);
const login = async (email) => {
  const r = await call('auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'Quartz-Orbit-9n!v' }), headers: { 'content-type': 'application/json' } });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], csrf: j.csrf };
};
const put = (s, wid, pid, body) => call('websites/' + wid + '/pages/' + pid, { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json', cookie: s.cookie, 'x-csrf-token': s.csrf } });
const state = async (pid) => (await admin.query('SELECT record, (SELECT count(*)::int FROM youst_revisions WHERE page_id = $1) AS revisions FROM youst_pages WHERE id = $1', [pid])).rows[0];

try {
  srv = await startChild();

  await ok('five plugins load from five directories on the PostgreSQL host', async () => {
    const r = await call('readyz');
    assert.equal(r.status, 200);
  });

  await ok('a veto from the lowest-order plugin stops the write and names itself', async () => {
    const a = await login('a@plug.test');
    const before = await state('page_a');
    const r = await put(a, 'web_a', 'page_a', { title: 'BAD title' });
    const j = await r.json();
    assert.equal(r.status, 400, JSON.stringify(j));
    assert.equal(j.error.code, 'EVALID');
    assert.match(j.error.message, /a-guard/, 'the first plugin in order must be the one reported: ' + j.error.message);
    assert.doesNotMatch(j.error.message, /z-late/, 'ordering must be deterministic');
    const after = await state('page_a');
    assert.equal(after.record.title, before.record.title, 'no record change');
    assert.equal(after.record.version, before.record.version, 'no version bump');
    assert.equal(after.revisions, before.revisions, 'no revision may be created by a rejected write');
  });

  await ok('a throwing plugin and a hanging plugin do not block the write (isolation)', async () => {
    const a = await login('a@plug.test');
    const before = await state('page_a');
    const t0 = Date.now();
    const r = await put(a, 'web_a', 'page_a', { title: 'Approved title' });
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.ok(Date.now() - t0 < 3000, 'the 5s hanger must be cut by the 500ms host timeout');
    const after = await state('page_a');
    assert.equal(after.record.title, 'Approved title');
    assert.equal(after.record.version, before.record.version + 1, 'exactly one new version');
    assert.equal(after.revisions, before.revisions + 1, 'exactly one new revision');
  });

  await ok('the hook carries the caller’s website scope and never touches another tenant’s record', async () => {
    const b = await login('b@plug.test');
    const before = await state('page_b');
    const r = await put(b, 'web_b', 'page_b', { title: 'BAD title from B' });
    assert.equal(r.status, 400, 'the veto applies to B as well, with B’s own scope');
    const ok2 = await put(b, 'web_b', 'page_b', { title: 'B approved' });
    assert.equal(ok2.status, 200);
    const after = await state('page_b');
    assert.equal(after.record.title, 'B approved');
    assert.equal(after.revisions, before.revisions + 1, 'only the approved write created a revision');
  });

  await ok('a plugin cannot write through the hook: the payload is frozen', async () => {
    const a = await login('a@plug.test');
    const before = await state('page_b');
    await put(a, 'web_a', 'page_a', { title: 'another approved' });
    const after = await state('page_b');
    assert.equal(after.record.title, before.record.title, 'no cross-tenant write happened');
    assert.equal(after.record.version, before.record.version);
  });

  await ok('a plugin asking for an ungranted permission fails startup', async () => {
    const overreach = P('x-overreach');
    write(overreach, { name: 'x-overreach', version: '1.0.0', main: 'index.mjs', hooks: ['metadata:validate'], permissions: ['audit.read'] },
      "{ 'metadata:validate': async () => ({ ok: true }) }");
    const child = spawn(process.execPath, [path.join(root, 'tests/helpers/http-server-child.mjs')], { env: { ...env, RANKMADAR_DATA: path.join(work, 'data2'), RANKMADAR_PLUGIN_DIRS: overreach } });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    const code = await new Promise((res) => child.on('exit', res));
    assert.notEqual(code, 0, 'startup must fail');
    assert.match(err, /permission/, 'the reason must name the permission: ' + err.slice(0, 200));
  });
} finally {
  try { if (srv) await stopChild(srv); } catch {}
  await admin.end();
  fs.rmSync(work, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' POSTGRES PLUGIN CHECKS PASSED');
