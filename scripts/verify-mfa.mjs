#!/usr/bin/env node
/**
 * WP-C acceptance — TOTP, recovery codes, encrypted secrets (PostgreSQL).
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=… RANKMADAR_MFA_KEY=… node scripts/verify-mfa.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
{
  const u = new URL(url); const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|mfa)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}
if (!process.env.RANKMADAR_MFA_KEY) { console.log('SKIPPED — no RANKMADAR_MFA_KEY'); process.exit(3); }

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const admin = new Pool({ connectionString: url, max: 2 });

execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
for (const t of ['mfa_challenges', 'recovery_codes', 'audit_logs', 'login_attempts', 'sessions', 'password_resets', 'invitations', 'api_keys', 'memberships', 'websites', 'organizations', 'users']) {
  await admin.query('TRUNCATE ' + t + ' RESTART IDENTITY CASCADE');
}
await admin.query('DELETE FROM security_settings');

const { openSqlIdentity } = await import(path.join(root, 'packages/rankmadar-auth/src/sql-identity-repository.mjs'));
const { totpAt, base32Decode } = await import(path.join(root, 'packages/rankmadar-auth/src/mfa.mjs'));

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const fails = async (fn, code, label) => {
  try { await fn(); } catch (e) { assert.equal(e.code, code, label + ' → ' + e.code); return; }
  throw new Error(label + ' should have failed with ' + code);
};

const A = await openSqlIdentity(url);
const B = await openSqlIdentity(url);
const boot = await A.bootstrap({ email: 'mfa@example.test', password: 'Token-Basket-4q!z', orgName: 'MFA', website: { name: 'S' } });

let secret, uri, codes;
await ok('enrollment returns a provisioning URI and stores the secret encrypted', async () => {
  const e = await A.enrollMfa({ userId: boot.user.id, email: 'mfa@example.test' });
  secret = e.secret; uri = e.uri;
  assert.match(uri, /^otpauth:\/\/totp\//);
  assert.match(uri, /secret=[A-Z2-7]+/);
  const row = await admin.query('SELECT totp_secret FROM users WHERE id = $1', [boot.user.id]);
  assert.ok(row.rows[0].totp_secret.startsWith('v1:'), 'secret must be encrypted at rest');
  assert.ok(!row.rows[0].totp_secret.includes(secret), 'plaintext secret must not be stored');
});

await ok('an invalid confirmation code is rejected', async () => {
  await fails(() => A.confirmMfa({ userId: boot.user.id, code: '000000' }), 'EBADTOTP', 'bad code');
});

await ok('a valid confirmation enables MFA and returns 10 recovery codes', async () => {
  const stepAt = Date.now();
  const code = totpAt(secret, stepAt);
  const r = await A.confirmMfa({ userId: boot.user.id, code });
  assert.equal(r.enabled, true);
  assert.equal(r.recoveryCodes.length, 10);
  codes = r.recoveryCodes;
  const db = await admin.query('SELECT count(*)::int AS c FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL', [boot.user.id]);
  assert.equal(db.rows[0].c, 10);
});

let challenge;
await ok('login now requires a second factor and issues no session', async () => {
  const r = await A.login({ email: 'mfa@example.test', password: 'Token-Basket-4q!z' });
  assert.equal(r.mfaRequired, true);
  assert.ok(r.challenge && !r.session, 'no session before the second factor');
  challenge = r.challenge;
  const s = await admin.query('SELECT count(*)::int AS c FROM sessions');
  assert.equal(s.rows[0].c, 0);
});

await ok('a wrong TOTP code is rejected', async () => {
  await fails(() => B.verifyMfa({ challenge, code: '111111' }), 'EBADTOTP', 'wrong totp');
});

await ok('an expired challenge is rejected', async () => {
  const c2 = await A.login({ email: 'mfa@example.test', password: 'Token-Basket-4q!z' });
  await admin.query("UPDATE mfa_challenges SET expires_at = now() - interval '1 second' WHERE token_hash IS NOT NULL");
  await fails(() => A.verifyMfa({ challenge: c2.challenge, code: totpAt(secret) }), 'ECHALLENGE', 'expired challenge');
});

let sessionCodeStep;
await ok('a valid TOTP completes the login and issues a session', async () => {
  const c3 = await A.login({ email: 'mfa@example.test', password: 'Token-Basket-4q!z' });
  // the confirmation already consumed the current step — use the next one
  const code = totpAt(secret, Date.now() + 30000);
  sessionCodeStep = code;
  const r = await B.verifyMfa({ challenge: c3.challenge, code });
  assert.ok(r.session.token);
  const v = await A.validateSession(r.session.token);
  assert.ok(v && v.user.id === boot.user.id);
});

await ok('a replayed TOTP code is refused', async () => {
  const c4 = await A.login({ email: 'mfa@example.test', password: 'Token-Basket-4q!z' });
  await fails(() => A.verifyMfa({ challenge: c4.challenge, code: sessionCodeStep }), 'EBADTOTP', 'replay');
});

await ok('a recovery code authenticates exactly once', async () => {
  const c5 = await A.login({ email: 'mfa@example.test', password: 'Token-Basket-4q!z' });
  const r = await A.consumeRecovery({ challenge: c5.challenge, code: codes[0] });
  assert.ok(r.session.token);
  const c6 = await A.login({ email: 'mfa@example.test', password: 'Token-Basket-4q!z' });
  await fails(() => A.consumeRecovery({ challenge: c6.challenge, code: codes[0] }), 'EBADRECOVERY', 'reuse');
});

await ok('concurrent consumption of the same recovery code has exactly one winner', async () => {
  const c7 = await A.login({ email: 'mfa@example.test', password: 'Token-Basket-4q!z' });
  const c8 = await B.login({ email: 'mfa@example.test', password: 'Token-Basket-4q!z' });
  const results = await Promise.allSettled([
    A.consumeRecovery({ challenge: c7.challenge, code: codes[1] }),
    B.consumeRecovery({ challenge: c8.challenge, code: codes[1] }),
  ]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
});

await ok('disabling MFA requires the password and revokes sessions', async () => {
  // clear the replay marker so the current step may be used again in this test
  await admin.query('UPDATE users SET totp_step = NULL WHERE id = $1', [boot.user.id]);
  const c9 = await A.login({ email: 'mfa@example.test', password: 'Token-Basket-4q!z' });
  const s = await A.verifyMfa({ challenge: c9.challenge, code: totpAt(secret) });
  await fails(() => A.disableMfa({ userId: boot.user.id, password: 'wrong-pass-1234' }), 'EBADCREDENTIALS', 'wrong password');
  await A.disableMfa({ userId: boot.user.id, password: 'Token-Basket-4q!z' });
  assert.equal(await A.validateSession(s.session.token), null, 'sessions must be revoked');
  const row = await admin.query('SELECT totp_enabled, totp_secret FROM users WHERE id = $1', [boot.user.id]);
  assert.equal(row.rows[0].totp_enabled, false);
  assert.equal(row.rows[0].totp_secret, null);
});

await ok('audit chain is intact after all MFA operations', async () => {
  const chain = await A.verifyAuditChain();
  assert.ok(chain.ok, JSON.stringify(chain));
});

await A.close(); await B.close(); await admin.end();
console.log('\nALL ' + n + ' MFA CHECKS PASSED');
