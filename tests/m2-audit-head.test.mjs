#!/usr/bin/env node
/**
 * Security review of the one privileged helper (migration 008):
 * youst_audit_head() must expose the chain head and nothing else.
 *
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=postgres://owner… DATABASE_URL_RUNTIME=postgres://rankmadar_runtime… \
 *   node tests/m2-audit-head.test.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
{
  const u = new URL(url); const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|head)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const runtimeUrl = process.env.DATABASE_URL_RUNTIME;
if (!runtimeUrl) { console.log('REFUSED — needs DATABASE_URL_RUNTIME (the restricted role)'); process.exit(3); }

execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
const { SqlIdentityRepository } = await import(path.join(root, 'packages/rankmadar-auth/src/sql-identity-repository.mjs'));

const pg = await import('pg');
const Client = pg.Client || pg.default.Client;
const admin = new Client({ connectionString: url });
await admin.connect();
for (const t of ['audit_logs', 'login_attempts', 'sessions', 'memberships', 'websites', 'organizations', 'users']) await admin.query('TRUNCATE ' + t + ' RESTART IDENTITY CASCADE');
await admin.query('DELETE FROM security_settings');
await admin.query("INSERT INTO organizations (id,name) VALUES ('org_h','H')");
await admin.query("INSERT INTO websites (id,org_id,name,base_url) VALUES ('web_h','org_h','H','https://h.test')");
await admin.query("INSERT INTO users (id,email,name,status) VALUES ('usr_h','h@head.test','H','active')");
await admin.query("INSERT INTO memberships (id,user_id,org_id,website_id,role) VALUES ('mem_h','usr_h','org_h','web_h','website_admin')");
await admin.query("INSERT INTO security_settings (key,value) VALUES ('bootstrap','{\"at\":null}'::jsonb)");

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const repo = new SqlIdentityRepository({ connectionString: url });
const runtime = new SqlIdentityRepository({ connectionString: runtimeUrl });

try {
  await ok('a tenant-scoped row is written first, then a system row with no tenant context', async () => {
    await repo.audit({ actorId: 'usr_h', orgId: 'org_h', op: 'tenant.event', resource: 'user', resourceId: 'usr_h' });
    await runtime.audit({ op: 'system.event', resource: 'session' });
    const chain = await repo.verifyAuditChain();
    assert.equal(chain.ok, true, JSON.stringify(chain));
    assert.equal(chain.anchored, true, 'the chain must still start at GENESIS: ' + JSON.stringify(chain));
    assert.equal(chain.length, 2, JSON.stringify(chain));
  });

  await ok('the function is SECURITY DEFINER, owned by the migrator, not by the runtime role', async () => {
    const r = await admin.query(`SELECT p.prosecdef, p.provolatile, p.prokind, p.proconfig, p.prosrc, r.rolname AS owner, r.rolsuper, r.rolbypassrls
                                   FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
                                  WHERE p.proname = 'youst_audit_head' AND p.pronamespace = 'public'::regnamespace`);
    assert.equal(r.rows.length, 1, 'exactly one function with that name in the public schema');
    const f = r.rows[0];
    assert.equal(f.prosecdef, true, 'must be SECURITY DEFINER');
    assert.notEqual(f.owner, 'rankmadar_runtime', 'must never be owned by the runtime role');
    assert.ok(f.rolsuper || f.rolbypassrls, 'the owner must be able to see every row (superuser or BYPASSRLS)');
    assert.equal(f.provolatile, 's', 'must be STABLE — it answers one question and writes nothing');
    assert.equal(f.prokind, 'f', 'a plain SQL function, no procedures');
  });

  await ok('search_path is pinned and the body is schema-qualified with no dynamic SQL', async () => {
    const r = await admin.query(`SELECT p.proconfig, p.prosrc FROM pg_proc p WHERE p.proname = 'youst_audit_head' AND p.pronamespace = 'public'::regnamespace`);
    const cfg = (r.rows[0].proconfig || []).join(',');
    assert.match(cfg, /search_path=/, 'search_path must be pinned: ' + cfg);
    const body = r.rows[0].prosrc;
    assert.match(body, /public\.audit_logs/, 'the table reference must be schema-qualified: ' + body);
    assert.doesNotMatch(body, /\bEXECUTE\b/i, 'no dynamic SQL: ' + body);
    assert.doesNotMatch(body, /format\s*\(/i, 'no format(): ' + body);
    assert.doesNotMatch(body, /\b(INSERT|UPDATE|DELETE|TRUNCATE|GRANT|CREATE)\b/i, 'read-only body: ' + body);
  });

  await ok('PUBLIC cannot execute it, the runtime role can', async () => {
    await admin.query("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='youst_probe') THEN CREATE ROLE youst_probe NOLOGIN; END IF; END $$");
    const probe = new Client({ connectionString: url });
    await probe.connect();
    try {
      await probe.query('SET ROLE youst_probe');
      await assert.rejects(() => probe.query('SELECT public.youst_audit_head()'), (e) => e.code === '42501', 'an unrelated role must be refused');
    } finally { try { await probe.query('RESET ROLE'); } catch {} await probe.end(); }
    const rt = new Client({ connectionString: runtimeUrl });
    await rt.connect();
    try {
      const r = await rt.query('SELECT public.youst_audit_head() AS h');
      assert.match(String(r.rows[0].h), /^[0-9a-f]{64}$/, 'the runtime role gets the head hash');
    } finally { await rt.end(); }
  });

  await ok('the head is global while the caller still cannot read the tenant row', async () => {
    const owner = await admin.query('SELECT count(*)::int AS n FROM audit_logs');
    assert.equal(owner.rows[0].n, 2);
    const rt = new Client({ connectionString: runtimeUrl });
    await rt.connect();
    try {
      const visible = await rt.query('SELECT count(*)::int AS n FROM audit_logs');
      assert.equal(visible.rows[0].n, 1, 'RLS must hide the tenant row from the runtime role, got ' + visible.rows[0].n);
      const head = await rt.query('SELECT public.youst_audit_head() AS h');
      const real = await admin.query('SELECT hash FROM audit_logs ORDER BY seq DESC LIMIT 1');
      assert.equal(head.rows[0].h, real.rows[0].hash, 'the head must be the true global head, not a visible-window head');
    } finally { await rt.end(); }
  });

  await ok('calling it never writes: the table and the chain are untouched', async () => {
    const before = await admin.query('SELECT count(*)::int AS n FROM audit_logs');
    const digest = await admin.query("SELECT md5(string_agg(hash, ';' ORDER BY seq)) AS d FROM audit_logs");
    for (let i = 0; i < 25; i++) await runtime.q('SELECT public.youst_audit_head()');
    const after = await admin.query('SELECT count(*)::int AS n FROM audit_logs');
    const digest2 = await admin.query("SELECT md5(string_agg(hash, ';' ORDER BY seq)) AS d FROM audit_logs");
    assert.equal(after.rows[0].n, before.rows[0].n);
    assert.equal(digest2.rows[0].d, digest.rows[0].d, 'no row and no hash may change');
  });

  await ok('a system write after a hidden tenant row chains globally (no fork)', async () => {
    await runtime.audit({ op: 'system.event.2', resource: 'session' });
    const chain = await repo.verifyAuditChain();
    assert.equal(chain.ok, true, JSON.stringify(chain));
    assert.equal(chain.length, 3);
    const rows = await admin.query('SELECT seq, prev_hash, hash FROM audit_logs ORDER BY seq');
    assert.equal(rows.rows[2].prev_hash, rows.rows[1].hash, 'the third row must chain onto the second, globally');
  });

  await ok('the runtime role has no write path through the function', async () => {
    const r = await admin.query(`SELECT has_function_privilege('rankmadar_runtime', 'public.youst_audit_head()', 'EXECUTE') AS exec_ok`);
    assert.equal(r.rows[0].exec_ok, true);
    const def = await admin.query(`SELECT pg_get_functiondef(p.oid) AS d FROM pg_proc p WHERE p.proname = 'youst_audit_head' AND p.pronamespace = 'public'::regnamespace`);
    assert.doesNotMatch(def.rows[0].d, /\bLANGUAGE\s+plpgsql/i, 'plain SQL body, no procedural escape hatch');
  });
} finally {
  await repo.close(); await runtime.close(); await admin.end();
}
console.log('\nALL ' + n + ' AUDIT-HEAD SECURITY CHECKS PASSED');
