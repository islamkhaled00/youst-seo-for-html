#!/usr/bin/env node
/**
 * WP-B RLS verification — runs as the RESTRICTED runtime role, never as superuser.
 *
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=postgres://… RANKMADAR_RUNTIME_PASSWORD=… node scripts/verify-rls.mjs
 *
 * Exit 0 pass · 1 fail · 3 not configured / refused.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
const pw = process.env.RANKMADAR_RUNTIME_PASSWORD;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
{
  const u = new URL(url);
  const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|rls)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

/* ---------- superuser: schema, roles, fixtures ---------- */
const admin = new Pool({ connectionString: url, max: 1 });
// Roles are cluster-scoped: an earlier CI step may already have created them
// (as NOLOGIN) while migrating another database.
const safePw = String(pw || 'ci-runtime').replace(/'/g, "''");
await admin.query("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rankmadar_migrator') THEN CREATE ROLE rankmadar_migrator LOGIN; END IF; END $$");
await admin.query("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rankmadar_runtime') THEN CREATE ROLE rankmadar_runtime LOGIN; END IF; END $$");
await admin.query("ALTER ROLE rankmadar_runtime LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '" + safePw + "'");
await admin.query('ALTER ROLE rankmadar_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE');

execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });

for (const t of ['audit_logs', 'login_attempts', 'sessions', 'password_resets', 'invitations', 'api_keys', 'memberships', 'websites', 'organizations', 'users']) {
  await admin.query('TRUNCATE ' + t + ' RESTART IDENTITY CASCADE');
}
await admin.query('DELETE FROM security_settings');
// tables are owned by the superuser: the runtime role must not own them
await admin.query("INSERT INTO organizations (id,name) VALUES ('org_a','A'),('org_b','B')");
await admin.query("INSERT INTO websites (id,org_id,name) VALUES ('web_a','org_a','A site'),('web_b','org_b','B site')");
await admin.query("INSERT INTO users (id,email,password_hash) VALUES ('usr_a','a@test.local','scrypt$x'),('usr_b','b@test.local','scrypt$x')");
await admin.query("INSERT INTO memberships (id,user_id,org_id,website_id,role) VALUES ('mem_a','usr_a','org_a','web_a','website_admin'),('mem_b','usr_b','org_b','web_b','website_admin')");
await admin.query("INSERT INTO api_keys (id,org_id,website_id,name,prefix,secret_hash,expires_at) VALUES ('key_a','org_a','web_a','a','p','h1', now()+interval '1 day'),('key_b','org_b','web_b','b','p','h2', now()+interval '1 day')");
await admin.query("INSERT INTO audit_logs (actor_id,org_id,op,details,prev_hash,hash) VALUES ('usr_a','org_a','test','{\"x\":1}','GENESIS','h-a'),('usr_b','org_b','test','{\"x\":2}','h-a','h-b')");

/* ---------- restricted runtime role ---------- */
const rt = new Pool({ connectionString: url.replace(/\/\/[^@]*@/, '//rankmadar_runtime:' + encodeURIComponent(pw || 'ci-runtime') + '@'), max: 2 });
const asTenant = async (orgIds, sql, params = []) => {
  const c = await rt.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.org_ids', $1, true)", [orgIds]);
    const r = await c.query(sql, params);
    await c.query('COMMIT');
    return r;
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
};

await ok('the runtime role is not a superuser and cannot bypass RLS', async () => {
  const r = await rt.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user");
  assert.equal(r.rows[0].rolsuper, false);
  assert.equal(r.rows[0].rolbypassrls, false);
});

await ok('the runtime role cannot create tables or alter policies', async () => {
  await assert.rejects(() => rt.query('CREATE TABLE forbidden (id int)'), /permission denied/i);
  await assert.rejects(() => rt.query('ALTER TABLE websites DISABLE ROW LEVEL SECURITY'), /must be owner|permission denied/i);
});

await ok('tenant A sees only its own websites, api keys and audit rows', async () => {
  const w = await asTenant('org_a', 'SELECT id FROM websites ORDER BY id');
  assert.deepEqual(w.rows.map((x) => x.id), ['web_a']);
  const k = await asTenant('org_a', 'SELECT id, secret_hash FROM api_keys');
  assert.deepEqual(k.rows.map((x) => x.id), ['key_a']);
  const a = await asTenant('org_a', 'SELECT org_id FROM audit_logs WHERE org_id IS NOT NULL');
  assert.deepEqual(a.rows.map((x) => x.org_id), ['org_a']);
});

await ok('tenant A cannot read tenant B rows even when it asks for them by id', async () => {
  const w = await asTenant('org_a', "SELECT id FROM websites WHERE id = 'web_b'");
  assert.equal(w.rows.length, 0);
  const m = await asTenant('org_a', "SELECT id FROM memberships WHERE id = 'mem_b'");
  assert.equal(m.rows.length, 0);
});

await ok('tenant A cannot modify or delete tenant B rows', async () => {
  const u = await asTenant('org_a', "UPDATE websites SET name = 'hacked' WHERE id = 'web_b' RETURNING id");
  assert.equal(u.rows.length, 0);
  const d = await asTenant('org_a', "DELETE FROM websites WHERE id = 'web_b' RETURNING id");
  assert.equal(d.rows.length, 0);
});

await ok('creating a cross-tenant row is rejected by the policy', async () => {
  await assert.rejects(
    () => asTenant('org_a', "INSERT INTO websites (id, org_id, name) VALUES ('web_x','org_b','x')"),
    /row-level security|violates/i);
});

await ok('no tenant context means no rows (deny by default)', async () => {
  const r = await rt.query('SELECT count(*)::int AS c FROM websites');
  assert.equal(r.rows[0].c, 0);
});

await ok('tenant context does not leak when the pooled connection is reused', async () => {
  await asTenant('org_a', 'SELECT 1');
  const r = await rt.query('SELECT count(*)::int AS c FROM websites');   // same pool, no context set
  assert.equal(r.rows[0].c, 0, 'context must be cleared after COMMIT');
  const b = await asTenant('org_b', 'SELECT id FROM websites');
  assert.deepEqual(b.rows.map((x) => x.id), ['web_b']);
});

await ok('a rolled-back transaction also clears the context', async () => {
  const c = await rt.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.org_ids','org_a',true)");
    await c.query('ROLLBACK');
  } finally { c.release(); }
  const r = await rt.query('SELECT count(*)::int AS c FROM websites');
  assert.equal(r.rows[0].c, 0);
});

await ok('api_key_self exposes exactly one key and only when its id is set', async () => {
  const none = await rt.query('SELECT count(*)::int AS c FROM api_keys');
  assert.equal(none.rows[0].c, 0, 'no key context → no key rows');
  const c = await rt.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.api_key_id','key_a',true)");
    const rows = await c.query('SELECT id, org_id FROM api_keys ORDER BY id');
    assert.deepEqual(rows.rows.map((r) => r.id), ['key_a'], 'only the named key may be visible');
    await c.query('COMMIT');
  } finally { c.release(); }
  const after = await rt.query('SELECT count(*)::int AS c FROM api_keys');
  assert.equal(after.rows[0].c, 0, 'context must not survive the commit');
});

await ok('knowing an api key id is not authentication (no memberships, no tenant rows)', async () => {
  const c = await rt.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.api_key_id','key_b',true)");
    const ms = await c.query('SELECT count(*)::int AS c FROM memberships');
    const sites = await c.query('SELECT count(*)::int AS c FROM websites');
    assert.equal(ms.rows[0].c, 0, 'key id alone must not expose memberships');
    assert.equal(sites.rows[0].c, 0, 'key id alone must not expose tenant rows');
    await c.query('ROLLBACK');
  } finally { c.release(); }
});

await rt.end();
await admin.end();
console.log('\nALL ' + n + ' RLS CHECKS PASSED (executed as rankmadar_runtime, not superuser)');
