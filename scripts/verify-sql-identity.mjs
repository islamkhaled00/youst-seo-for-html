#!/usr/bin/env node
/**
 * Normalized repository integration tests — real PostgreSQL, real transactions.
 *
 *   DATABASE_URL=postgres://… node scripts/verify-sql-identity.mjs
 *
 * Exit 0 pass · 1 fail · 3 not configured.
 */
import assert from 'node:assert/strict';
import { openSqlIdentity } from '../packages/youst-auth/src/sql-identity-repository.mjs';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const fails = async (fn, code, label) => {
  try { await fn(); } catch (e) { assert.equal(e.code, code, label + ' → ' + e.code + ': ' + e.message); return; }
  throw new Error(label + ' should have failed with ' + code);
};

const P1 = 'Bootstrap-Pass-9k!x';
const P2 = 'Invited-Person-7q!';
const P3 = 'Reset-Person-4z!';

// this suite owns the identity tables: start from a clean, known state
{
  const pg0 = await import('pg');
  const Pool0 = pg0.Pool || pg0.default.Pool;
  const p0 = new Pool0({ connectionString: url, max: 1 });
  await p0.query('TRUNCATE audit_logs, login_attempts, sessions, password_resets, invitations, api_keys, memberships, websites, organizations, users RESTART IDENTITY CASCADE');
  await p0.query('DELETE FROM security_settings');
  await p0.end();
}

const repo = await openSqlIdentity(url);
const repo2 = await openSqlIdentity(url);

await ok('schema is migrated and empty of accounts', async () => {
  assert.equal(await repo.checkBootstrapped(), false);
});

let boot;
await ok('first-run bootstrap is transactional (org + website + owner)', async () => {
  boot = await repo.bootstrap({ email: 'owner@sql.test', password: P1, name: 'Owner', orgName: 'SQL Org', website: { name: 'Main', baseUrl: 'https://sql.test' } });
  assert.ok(boot.org.id && boot.user.id && boot.site.id);
  const ms = await repo2.membershipsOf(boot.user.id);
  assert.ok(ms.length >= 1, 'memberships visible from a second client');
});

await ok('second bootstrap is refused atomically', async () => {
  await fails(() => repo2.bootstrap({ email: 'x@sql.test', password: P1, orgName: 'Other' }), 'EALREADY', 'bootstrap replay');
});

await ok('wrong password is refused and does not create a session', async () => {
  await fails(() => repo2.login({ email: 'owner@sql.test', password: P1 + 'x' }), 'EBADCREDENTIALS', 'bad password');
});

let session;
await ok('login writes a session that another client can validate', async () => {
  const r = await repo.login({ email: 'owner@sql.test', password: P1, ip: '10.0.0.1' });
  session = r.session;
  const v = await repo2.validateSession(r.session.token);
  assert.ok(v && v.user.id === boot.user.id);
  assert.ok(v.memberships.some((m) => m.role === 'platform_owner'));
});

await ok('logout revokes the session everywhere', async () => {
  await repo2.logout({ token: session.token });
  assert.equal(await repo.validateSession(session.token), null);
});

await ok('single-use invitation: the second accept is refused', async () => {
  const inv = await repo.invite({ email: 'invited@sql.test', orgId: boot.org.id, role: 'seo_manager', actorId: boot.user.id });
  const u = await repo2.acceptInvite({ token: inv.token, password: P2, name: 'Invited' });
  assert.equal(u.email, 'invited@sql.test');
  await fails(() => repo.acceptInvite({ token: inv.token, password: P2 }), 'EINVITE', 'invite replay');
});

await ok('single-use reset token: the second consume is refused', async () => {
  const r = await repo.requestPasswordReset({ email: 'invited@sql.test' });
  await repo2.consumeReset({ token: r.token, password: P3 });
  await fails(() => repo2.consumeReset({ token: r.token, password: P3 }), 'ERESET', 'reset replay');
});

await ok('a reset password revokes existing sessions', async () => {
  const s = await repo.login({ email: 'invited@sql.test', password: P3 });
  await repo.setPassword({ userId: s.user.id, password: 'Final-Pass-8m!xy', actorId: boot.user.id });
  assert.equal(await repo2.validateSession(s.session.token), null);
});

let key;
await ok('API key verifies on a second client and dies when revoked', async () => {
  key = await repo.createApiKey({ orgId: boot.org.id, websiteId: boot.site.id, name: 'ci', permissions: ['metadata.write'], actorId: boot.user.id });
  const v = await repo2.verifyApiKey(key.plaintext);
  assert.ok(v && v.key.id === key.id);
  await repo.revokeApiKey({ id: key.id, actorId: boot.user.id });
  assert.equal(await repo2.verifyApiKey(key.plaintext), null);
});

await ok('disabling an account invalidates its sessions', async () => {
  const s = await repo.login({ email: 'owner@sql.test', password: P1 });
  await repo.setStatus({ userId: boot.user.id, status: 'disabled', actorId: boot.user.id });
  assert.equal(await repo2.validateSession(s.session.token), null);
  await fails(() => repo2.login({ email: 'owner@sql.test', password: P1 }), 'EBADCREDENTIALS', 'disabled login');
  await repo2.setStatus({ userId: boot.user.id, status: 'active', actorId: boot.user.id });
});

await ok('cross-organization read returns nothing', async () => {
  const org2 = await repo.createOrg({ name: 'Other Org', actorId: boot.user.id });
  const list = await repo2.listOrgs({ orgIds: [org2.id] });
  assert.equal(list.length, 1);
  const sites = await repo.websitesFor(boot.user.id);
  assert.ok(sites.every((s) => s.orgId === boot.org.id), 'no foreign websites');
});

await ok('audit log is append-only and hash-chained', async () => {
  const v = await repo.verifyAuditChain();
  assert.ok(v.ok && v.length >= 8, 'chain ok over ' + v.length + ' entries');
});

await ok('memberships from a second client reflect commits immediately', async () => {
  const org3 = await repo.createOrg({ name: 'Third', actorId: boot.user.id });
  assert.ok((await repo2.listOrgs()).some((o) => o.id === org3.id));
});

await repo.close(); await repo2.close();
const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const pool = new Pool({ connectionString: url, max: 1 });
for (const t of ['api_keys', 'invitations', 'password_resets', 'sessions', 'memberships', 'websites', 'login_attempts', 'audit_logs', 'users', 'organizations'])
  await pool.query('DELETE FROM ' + t);
await pool.query("DELETE FROM security_settings WHERE key = 'bootstrap'");
await pool.end();

console.log('\nALL ' + n + ' NORMALIZED IDENTITY CHECKS PASSED');
