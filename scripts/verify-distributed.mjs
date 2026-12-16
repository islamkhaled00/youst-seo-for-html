#!/usr/bin/env node
/**
 * WP-B distributed security controls — two independent clients, one database.
 *
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=… node scripts/verify-distributed.mjs
 *
 * Exit 0 pass · 1 fail · 3 not configured / refused.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
{
  const u = new URL(url); const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|dist)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const admin = new Pool({ connectionString: url, max: 1 });

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
for (const t of ['audit_logs', 'login_attempts', 'sessions', 'password_resets', 'invitations', 'api_keys', 'memberships', 'websites', 'organizations', 'users', 'rate_limits']) {
  await admin.query('TRUNCATE ' + t + ' RESTART IDENTITY CASCADE');
}
await admin.query('DELETE FROM security_settings');
await admin.end();

const { openSqlIdentity } = await import(path.join(root, 'packages/rankmadar-auth/src/sql-identity-repository.mjs'));
const { PgRateLimiter } = await import(path.join(root, 'packages/rankmadar-auth/src/pg-rate-limit.mjs'));

const A = await openSqlIdentity(url);
const B = await openSqlIdentity(url);
const boot = await A.bootstrap({ email: 'dist@example.test', password: 'Quartz-Meadow-3v!r', orgName: 'Dist', website: { name: 'S' } });

await ok('shared login lockout: 6 failures on A lock the account for B', async () => {
  for (let i = 0; i < 6; i++) { try { await A.login({ email: 'dist@example.test', password: 'nope-' + i }); } catch {} }
  const row = await A.q("SELECT locked_until FROM users WHERE email='dist@example.test'");
  assert.ok(row.rows[0].locked_until, 'lock must be visible in the database');
  await assert.rejects(() => B.login({ email: 'dist@example.test', password: 'Quartz-Meadow-3v!r' }), /بيانات الدخول/);
  await A.q("UPDATE users SET locked_until = now() - interval '1 minute', failed_count = 0 WHERE email='dist@example.test'");
});

await ok('cross-client session revocation', async () => {
  const s = await A.login({ email: 'dist@example.test', password: 'Quartz-Meadow-3v!r' });
  assert.ok(await B.validateSession(s.session.token));
  await B.revokeAllSessions(s.user.id, s.user.id);
  assert.equal(await A.validateSession(s.session.token), null);
});

await ok('cross-client API key revocation', async () => {
  const k = await A.createApiKey({ orgId: boot.org.id, name: 'dist', permissions: ['org.read'], actorId: boot.user.id });
  assert.ok(await B.verifyApiKey(k.plaintext));
  await B.revokeApiKey({ id: k.id, actorId: boot.user.id });
  assert.equal(await A.verifyApiKey(k.plaintext), null);
});

await ok('shared atomic invitation consumption (exactly one winner)', async () => {
  const inv = await A.invite({ email: 'one@example.test', orgId: boot.org.id, role: 'viewer', actorId: boot.user.id });
  const results = await Promise.allSettled([
    A.acceptInvite({ token: inv.token, password: 'Winner-One-8k!q' }),
    B.acceptInvite({ token: inv.token, password: 'Winner-Two-8k!q' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, 'exactly one accept may succeed');
});

await ok('shared atomic password-reset consumption (exactly one winner)', async () => {
  const r = await A.requestPasswordReset({ email: 'dist@example.test' });
  const results = await Promise.allSettled([
    A.consumeReset({ token: r.token, password: 'Reset-One-7m!z' }),
    B.consumeReset({ token: r.token, password: 'Reset-Two-7m!z' }),
  ]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
});

await ok('distributed rate limit counts across two processes', async () => {
  const la = await PgRateLimiter.open({ connectionString: url });
  const lb = await PgRateLimiter.open({ connectionString: url });
  const bucket = 'test:' + Date.now();
  const hits = [];
  for (let i = 0; i < 20; i++) hits.push((i % 2 ? la : lb).hit(bucket, 10));
  const res = await Promise.all(hits);
  const allowed = res.filter((x) => x.ok).length;
  assert.equal(allowed, 10, 'exactly the limit may pass, saw ' + allowed);
  assert.ok(res.some((x) => x.ok === false));
  await la.close(); await lb.close();
});

await ok('audit chain survives concurrent writers from two clients', async () => {
  const writes = [];
  for (let i = 0; i < 10; i++) { writes.push(A.audit({ op: 'dist.a', details: { i } })); writes.push(B.audit({ op: 'dist.b', details: { i } })); }
  await Promise.all(writes);
  const chain = await A.verifyAuditChain();
  assert.ok(chain.ok, JSON.stringify(chain));
});

await A.close(); await B.close();
console.log('\nALL ' + n + ' DISTRIBUTED-SECURITY CHECKS PASSED');
