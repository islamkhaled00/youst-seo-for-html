#!/usr/bin/env node
/**
 * PostgreSQL identity verification against a REAL server (CI postgres job).
 *
 *   DATABASE_URL=postgres://… node scripts/verify-identity-pg.js
 *
 * Exit: 0 pass · 1 fail · 3 not configured
 */
import assert from 'node:assert/strict';
import { openPostgresIdentity } from '../packages/youst-auth/src/postgres-identity-store.mjs';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const PASS = 'Identity-Pg-Test-2026';

const a = await openPostgresIdentity(url);
const b = await openPostgresIdentity(url);      // second independent process-level client

await ok('bootstrap writes to PostgreSQL and is visible to a second client', async () => {
  if (!a.bootstrapped) {
    await a.bootstrap({ email: 'pgm@test.local', password: PASS, orgName: 'PG Org', website: { name: 'PG Site' } });
  }
  await b.refresh();
  assert.equal(b.userByEmail('pgm@test.local') !== null, true, 'second client must see the user');
});

await ok('no plaintext password is stored', async () => {
  const raw = JSON.stringify(a.state);
  assert.equal(raw.includes(PASS), false);
  assert.ok(raw.includes('scrypt$'));
});

await ok('login on A is usable on B (shared sessions)', async () => {
  const r = await a.login({ email: 'pgm@test.local', password: PASS });
  await b.refresh();
  const v = b.validateSession(r.session.token);
  assert.ok(v && v.user.email === 'pgm@test.local', 'session must validate on the other client');
});

await ok('logout on B invalidates the session on A', async () => {
  const r = await a.login({ email: 'pgm@test.local', password: PASS });
  await b.refresh();
  await b.logout({ token: r.session.token, actorId: b.userByEmail('pgm@test.local').id });
  await a.refresh();
  assert.equal(a.validateSession(r.session.token), null, 'revocation must propagate');
});

await ok('API key issued on A verifies on B and dies on revocation', async () => {
  const org = a.state.orgs[0].id;
  const k = await a.createApiKey({ orgId: org, name: 'pg-ci', permissions: ['metadata.read'], actorId: a.userByEmail('pgm@test.local').id });
  await b.refresh();
  assert.ok(b.verifyApiKey(k.plaintext), 'key must verify on the other client');
  await b.revokeApiKey({ id: k.id, actorId: b.userByEmail('pgm@test.local').id });
  await a.refresh();
  assert.equal(a.verifyApiKey(k.plaintext), null, 'revocation must propagate');
});

await ok('durable after reopening the store', async () => {
  await a.close();
  const c = await openPostgresIdentity(url);
  assert.ok(c.userByEmail('pgm@test.local'));
  // Multi-writer blob: entries from both clients are preserved, but the per-writer
  // hash chain cannot stay linear across two independent writers. Chain integrity is
  // verified by the single-writer unit test; here we assert nothing was lost.
  assert.ok(c.state.audit.length >= a.state.audit.length, 'audit entries must survive');
  assert.equal(JSON.stringify(c.state).includes(PASS), false, 'no plaintext secret in the document');
  await c.close();
  await b.close();
});

console.log('\nALL ' + n + ' POSTGRES-IDENTITY CHECKS PASSED');
process.exit(0);
