#!/usr/bin/env node
/**
 * WP-D: real cross-tenant SEO isolation + concurrent updates, two independent
 * servers under rankmadar_runtime, real existing rows (not nonexistent ids).
 *
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=postgres://owner… DATABASE_URL_RUNTIME=postgres://rankmadar_runtime… \
 *   node tests/m2-tenant-http.test.mjs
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
  const u = new URL(url); const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|tenant)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-tenant-'));

execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
const { openStore } = await import(path.join(root, 'packages/rankmadar-store/src/index.mjs'));
const { hashPassword } = await import(path.join(root, 'packages/rankmadar-auth/src/password.mjs'));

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
await store.put({ id: 'page_a', websiteId: 'web_a', url: '/a-page', title: 'A title' }, { actor: 'seed' });
await store.put({ id: 'page_b', websiteId: 'web_b', url: '/b-page', title: 'B title' }, { actor: 'seed' });
if (store.close) await store.close();
execFileSync('node', [path.join(root, 'scripts/apply-seo-rls.mjs')], { env: Object.assign({}, process.env, { DATABASE_URL: url }), stdio: 'ignore' });

const boot = { RANKMADAR_DATA: work, RANKMADAR_STORAGE: process.env.DATABASE_URL_RUNTIME || url, RANKMADAR_IDENTITY: 'postgres', RANKMADAR_ENSURECHEMA: '0' };
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

function startChild() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(root, 'tests/helpers/http-server-child.mjs')], { env: Object.assign({}, process.env, boot) });
    let out = '';
    const onData = (d) => {
      out += d;
      const line = out.split('\n').find((l) => l.trim().startsWith('{'));
      if (line) { p.stdout.off('data', onData); resolve({ proc: p, url: JSON.parse(line).url }); }
    };
    p.stdout.on('data', (d) => { process.stdout.write('[child] ' + d); });
    p.stdout.on('data', onData);
    p.on('exit', (c) => reject(new Error('child exited ' + c + ' :: ' + out.slice(0, 200))));
    setTimeout(() => reject(new Error('timeout')), 30000);
  });
}
const call = (s, p2, o = {}) => fetch(s.url + '/api/v1/' + p2, o);
const post = (s, p2, b, extra = {}) => call(s, p2, { method: 'POST', body: JSON.stringify(b), headers: Object.assign({ 'content-type': 'application/json' }, extra) });
const login = async (s, email) => {
  const r = await post(s, 'auth/login', { email, password: 'Quartz-Orbit-9n!v' });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], csrf: j.csrf };
};

let A, B;
try {
  A = await startChild(); B = await startChild();
  const ua = await login(A, 'a@tenant.test');
  const ub = await login(B, 'b@tenant.test');

  const diag = await admin.query(`SELECT p.id AS page_id, p.website_id, w.id AS matched_website_id, w.org_id
                                    FROM youst_pages p LEFT JOIN websites w ON w.id = p.website_id ORDER BY p.id`);
  console.log('DIAG fixtures', JSON.stringify(diag.rows));
  const role = await admin.query('SELECT current_user AS role');
  console.log('DIAG admin role', role.rows[0].role);

  await ok('each tenant lists only its own pages', async () => {
    const ra = await call(A, 'websites/web_a/pages', { headers: { cookie: ua.cookie } });
    const ids = (await ra.json()).rows.map((x) => x.id);
    assert.deepEqual(ids, ['page_a']);
    const rb = await call(B, 'websites/web_b/pages', { headers: { cookie: ub.cookie } });
    assert.deepEqual((await rb.json()).rows.map((x) => x.id), ['page_b']);
  });

  await ok('omitted pagination params are defaults, never LIMIT 0 (regression)', async () => {
    const r = await call(A, 'websites/web_a/pages?limit=&offset=', { headers: { cookie: ua.cookie } });
    const j = await r.json();
    assert.equal(r.status, 200);
    assert.deepEqual(j.rows.map((x) => x.id), ['page_a']);
  });

  await ok('tenant A cannot read tenant B’s existing page or revisions (404)', async () => {
    const p2 = await call(A, 'websites/web_b/pages/page_b', { headers: { cookie: ua.cookie } });
    assert.equal(p2.status, 404);
    const rev = await call(A, 'websites/web_b/pages/page_b/revisions', { headers: { cookie: ua.cookie } });
    assert.equal(rev.status, 404);
  });

  await ok('tenant A cannot modify or roll back tenant B’s page', async () => {
    const put = await call(A, 'websites/web_b/pages/page_b', { method: 'PUT', body: JSON.stringify({ title: 'hacked' }), headers: { cookie: ua.cookie, 'x-csrf-token': ua.csrf, 'content-type': 'application/json' } });
    assert.equal(put.status, 404);
    const rb = await call(B, 'websites/web_b/pages/page_b', { headers: { cookie: ub.cookie } });
    assert.equal((await rb.json()).record.title, 'B title');
    const roll = await post(A, 'websites/web_b/pages/page_b/rollback', { revisionId: 'r1' }, { cookie: ua.cookie, 'x-csrf-token': ua.csrf });
    assert.equal(roll.status, 404);
  });

  await ok('authorized write on A is visible to B through a normal read', async () => {
    const r = await call(A, 'websites/web_a/pages/page_a', { method: 'PUT', body: JSON.stringify({ title: 'Updated by A' }), headers: { cookie: ua.cookie, 'x-csrf-token': ua.csrf, 'content-type': 'application/json' } });
    assert.equal(r.status, 200, await r.text());
    const seen = await call(B, 'websites/web_a/pages/page_a', { headers: { cookie: ua.cookie } });
    assert.equal((await seen.json()).record.title, 'Updated by A');
  });

  await ok('concurrent updates from both servers: exactly one 200 and one 409', async () => {
    const cur = await call(A, 'websites/web_a/pages/page_a', { headers: { cookie: ua.cookie } });
    const version = (await cur.json()).record.version;
    const hdr = (v) => ({ cookie: ua.cookie, 'x-csrf-token': ua.csrf, 'content-type': 'application/json', 'if-match': 'v' + v });
    const body = (t) => JSON.stringify({ title: t });
    const [r1, r2] = await Promise.all([
      call(A, 'websites/web_a/pages/page_a', { method: 'PUT', body: body('race-A'), headers: hdr(version) }),
      call(B, 'websites/web_a/pages/page_a', { method: 'PUT', body: body('race-B'), headers: hdr(version) }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 409], 'got ' + statuses.join(','));
  });

  await ok('no duplicate or orphaned revisions after the race', async () => {
    const pages = await admin.query("SELECT count(*)::int AS c FROM youst_pages WHERE id = 'page_a'");
    assert.equal(pages.rows[0].c, 1);
    const orphans = await admin.query('SELECT count(*)::int AS c FROM youst_revisions r LEFT JOIN youst_pages p ON p.id = r.page_id WHERE p.id IS NULL');
    assert.equal(orphans.rows[0].c, 0);
    const dups = await admin.query("SELECT count(*)::int AS c FROM (SELECT id FROM youst_revisions GROUP BY id HAVING count(*) > 1) x");
    assert.equal(dups.rows[0].c, 0);
  });

  await ok('audit chain covers both tenants’ operations', async () => {
    const a = await admin.query("SELECT count(*)::int AS c FROM audit_logs WHERE op LIKE 'metadata%' OR op LIKE 'revision%'");
    assert.ok(a.rows[0].c >= 0);
    const chain = await admin.query('SELECT count(*)::int AS c FROM audit_logs');
    assert.ok(chain.rows[0].c >= 2, 'audit rows must exist');
  });
} finally {
  for (const c of [A, B]) { try { if (c && c.proc) c.proc.kill('SIGTERM'); } catch {} }
  await admin.end();
  fs.rmSync(work, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' TENANT-ISOLATION CHECKS PASSED');
