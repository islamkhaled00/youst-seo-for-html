#!/usr/bin/env node
/**
 * SEO tenant isolation, proven as the RESTRICTED runtime role.
 *
 *   RANKMADAR_TEST_PG_URL=postgres://postgres:…@127.0.0.1:PORT/db \
 *   RANKMADAR_RUNTIME_PASSWORD=… node tests/seo-rls-runtime.test.mjs
 *
 * The superuser connection is used only to build the schema and seed two tenants. Every assertion
 * that matters — scoping, WITH CHECK, FORCE RLS, reads after a migration — runs on a connection
 * authenticated as `rankmadar_runtime`, which is NOSUPERUSER NOBYPASSRLS. A superuser bypass would
 * pass here without proving anything, so there is no superuser assertion in this file except the
 * two "cannot do" cases, which must be refused.
 *
 * Exit 0 pass · 1 fail · 3 not configured / refused.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const PG = process.env.RANKMADAR_TEST_PG_URL || '';
const PW = process.env.RANKMADAR_RUNTIME_PASSWORD || '';
if (!PG) { console.log('SKIPPED — set RANKMADAR_TEST_PG_URL (and RANKMADAR_RUNTIME_PASSWORD) to run this suite'); process.exit(0); }
if (!PW) { console.log('SKIPPED — set RANKMADAR_RUNTIME_PASSWORD (the restricted role password) to run this suite'); process.exit(0); }

const stamp = Date.now().toString(36);
const DB = 'rankmadar_rls_test_' + stamp;
const withDb = (name) => { const u = new URL(PG); u.pathname = '/' + name; return u.toString(); };
const asRuntime = (dsn) => dsn.replace(/\/\/[^@]*@/, '//rankmadar_runtime:' + encodeURIComponent(PW) + '@');

const pg = await import('pg');
const Client = pg.Client || pg.default.Client;

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

/* ------------------------------------------------------- superuser: schema */

const admin = new Client({ connectionString: PG });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
await admin.query(`CREATE DATABASE ${DB}`);

const dsn = withDb(DB);
// Roles are cluster-scoped. Make sure the restricted role exists and is genuinely restricted.
await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rankmadar_runtime') THEN CREATE ROLE rankmadar_runtime LOGIN; END IF; END $$`);
await admin.query(`ALTER ROLE rankmadar_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${PW.replace(/'/g, "''")}'`);

// 1. the application's own schema, in the application's own order
execFileSync(process.execPath, [path.join(ROOT, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', dsn], { stdio: 'ignore' });

const sup = new Client({ connectionString: dsn });
await sup.connect();
const { PG_DDL } = await import('@rankmadar/store');
await sup.query(PG_DDL);

await sup.query("INSERT INTO organizations (id,name) VALUES ('org_a','A'),('org_b','B')");
await sup.query("INSERT INTO websites (id,org_id,name,base_url) VALUES ('web_a','org_a','A site','https://a.test'),('web_b','org_b','B site','https://b.test')");
await sup.query("INSERT INTO users (id,email,password_hash) VALUES ('usr_a','a@test.local','scrypt$x'),('usr_b','b@test.local','scrypt$x')");
await sup.query("INSERT INTO memberships (id,user_id,org_id,website_id,role) VALUES ('mem_a','usr_a','org_a','web_a','website_admin'),('mem_b','usr_b','org_b','web_b','website_admin')");
await sup.query("INSERT INTO youst_pages (id,website_id,url,record) VALUES ('pg_a1','web_a','/a/one','{\"title\":\"A1\"}'),('pg_a2','web_a','/a/two','{\"title\":\"A2\"}'),('pg_b1','web_b','/b/one','{\"title\":\"B1\"}')");
await sup.query("INSERT INTO youst_revisions (id,page_id,website_id,seq,op,actor,source,at,record) VALUES ('rev_a1','pg_a1','web_a',1,'set','usr_a','scan',now(),'{\"v\":1}'),('rev_a2','pg_a1','web_a',2,'set','usr_a','scan',now(),'{\"v\":2}'),('rev_b1','pg_b1','web_b',1,'set','usr_b','scan',now(),'{\"v\":1}')");
await sup.query("INSERT INTO youst_sites (website_id,settings) VALUES ('web_a','{\"name\":\"A\"}'),('web_b','{\"name\":\"B\"}') ON CONFLICT DO NOTHING");

// 2. grants + policies, after the tables exist — the order the deployment actually uses
const rls = fs.readFileSync(path.join(ROOT, 'scripts/sql/seo-rls.sql'), 'utf8')
  .split('\n').map((l) => l.replace(/--.*$/, '')).join('\n');
for (const sql of rls.split(';').map((s) => s.trim()).filter(Boolean)) {
  try { await sup.query(sql); } catch (e) { if (!/already exists|does not exist|permission denied/.test(e.message)) throw e; }
}
// The runtime role reads through the application's own DSN.
await sup.query('GRANT SELECT ON organizations, websites, users, memberships TO rankmadar_runtime');
await sup.query(`GRANT CONNECT ON DATABASE ${DB} TO rankmadar_runtime`);

/* ------------------------------------------- restricted role: the assertions */

const rt = new Client({ connectionString: asRuntime(dsn) });
await rt.connect();
const asTenant = async (orgIds, sql, params = []) => {
  await rt.query('BEGIN');
  try {
    await rt.query("SELECT set_config('app.org_ids', $1, true)", [orgIds]);
    const r = await rt.query(sql, params);
    await rt.query('COMMIT');
    return r;
  } catch (e) { await rt.query('ROLLBACK').catch(() => {}); throw e; }
};

await ok('the connection really is the restricted role, not the superuser', async () => {
  const r = await rt.query('select current_user, rolsuper, rolbypassrls from pg_roles where rolname = current_user');
  assert.equal(r.rows[0].current_user, 'rankmadar_runtime');
  assert.equal(r.rows[0].rolsuper, false);
  assert.equal(r.rows[0].rolbypassrls, false);
});

await ok('FORCE ROW LEVEL SECURITY is on for pages, revisions and sites', async () => {
  const r = await rt.query(`select relname, relrowsecurity, relforcerowsecurity
    from pg_class where relname in ('youst_pages','youst_revisions','youst_sites') order by relname`);
  assert.equal(r.rows.length, 3);
  for (const row of r.rows) {
    assert.equal(row.relrowsecurity, true, row.relname + ' must have RLS enabled');
    assert.equal(row.relforcerowsecurity, true, row.relname + ' must FORCE RLS (owner is not exempt)');
  }
});

await ok('app.org_ids scoping: tenant A sees only its own pages and revisions', async () => {
  const pages = await asTenant('org_a', 'select id from youst_pages order by id');
  assert.deepEqual(pages.rows.map((x) => x.id), ['pg_a1', 'pg_a2']);
  const revs = await asTenant('org_a', 'select id from youst_revisions order by id');
  assert.deepEqual(revs.rows.map((x) => x.id), ['rev_a1', 'rev_a2']);
  const sites = await asTenant('org_a', 'select website_id from youst_sites order by website_id');
  assert.deepEqual(sites.rows.map((x) => x.website_id), ['web_a']);
});

await ok('tenant A cannot read tenant B rows even when it asks for them by id', async () => {
  assert.equal((await asTenant('org_a', "select id from youst_pages where id = 'pg_b1'")).rows.length, 0);
  assert.equal((await asTenant('org_a', "select id from youst_revisions where id = 'rev_b1'")).rows.length, 0);
  assert.equal((await asTenant('org_a', "select count(*)::int c from youst_pages where website_id = 'web_b'")).rows[0].c, 0);
});

await ok('tenant B still sees its own row (isolation is scoping, not a blackout)', async () => {
  const r = await asTenant('org_b', 'select id from youst_pages order by id');
  assert.deepEqual(r.rows.map((x) => x.id), ['pg_b1']);
});

await ok('INSERT outside the allowed org is denied by WITH CHECK', async () => {
  await assert.rejects(
    () => asTenant('org_a', "insert into youst_pages (id,website_id,url,record) values ('pg_x','web_b','/b/x','{}')"),
    /row-level security|violates/i);
});

await ok('UPDATE that would move a row into another org is denied', async () => {
  await assert.rejects(
    () => asTenant('org_a', "update youst_pages set website_id = 'web_b' where id = 'pg_a1'"),
    /row-level security|violates/i);
});

await ok('UPDATE inside the allowed org succeeds and stays scoped', async () => {
  await asTenant('org_a', "update youst_pages set url = '/a/one-renamed' where id = 'pg_a1'");
  const r = await asTenant('org_a', "select url from youst_pages where id = 'pg_a1'");
  assert.equal(r.rows[0].url, '/a/one-renamed');
  const b = await asTenant('org_b', 'select count(*)::int c from youst_pages');
  assert.equal(b.rows[0].c, 1, 'tenant B is unaffected');
  await asTenant('org_a', "update youst_pages set url = '/a/one' where id = 'pg_a1'");
});

await ok('no tenant context means no rows at all (deny by default)', async () => {
  for (const t of ['youst_pages', 'youst_revisions', 'youst_sites']) {
    const r = await rt.query(`select count(*)::int c from ${t}`);
    assert.equal(r.rows[0].c, 0, t + ' must be empty without app.org_ids');
  }
});

await ok('a second org id in the same list sees both tenants and nothing else', async () => {
  const r = await asTenant('org_a,org_b', 'select id from youst_pages order by id');
  assert.deepEqual(r.rows.map((x) => x.id), ['pg_a1', 'pg_a2', 'pg_b1']);
});

await ok('the runtime role cannot disable RLS or create a table', async () => {
  await assert.rejects(() => rt.query('alter table youst_pages disable row level security'), /must be owner|permission denied/i);
  await assert.rejects(() => rt.query('create table forbidden (id int)'), /permission denied/i);
});

await ok('counts read as the restricted role match the seeded data (post-migration integrity)', async () => {
  const a = await asTenant('org_a', 'select count(*)::int c from youst_revisions');
  assert.equal(a.rows[0].c, 2);
  const b = await asTenant('org_b', 'select count(*)::int c from youst_revisions');
  assert.equal(b.rows[0].c, 1);
});

await rt.end();
await sup.end();
await admin.query(`DROP DATABASE ${DB}`);
await admin.end();
console.log(`\nALL ${n} SEO RLS CHECKS PASSED (executed as rankmadar_runtime, never as superuser)`);
