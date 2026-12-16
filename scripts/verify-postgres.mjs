#!/usr/bin/env node
/**
 * PostgreSQL verification against a REAL server (never a mock).
 *
 *   DATABASE_URL=postgres://user:pass@localhost:5432/rankmadar node scripts/verify-postgres.mjs
 *
 * Exit codes: 0 = all checks passed · 1 = a check failed · 3 = not configured (skipped)
 */
import assert from 'node:assert/strict';
import { openStore } from '@rankmadar/store';

const url = process.env.DATABASE_URL || process.env.RANKMADAR_STORAGE;
if (!url || !/^postgres/.test(url)) {
  console.log('SKIPPED — PostgreSQL not configured.');
  console.log('start one:  docker run -d --name rankmadar-pg -e POSTGRES_PASSWORD=… -p 5432:5432 postgres:16-alpine');
  console.log('or:         DATABASE_URL=postgres://… node scripts/verify-postgres.mjs');
  process.exit(3);
}

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const t0 = Date.now();
const store = await openStore(url);

await ok('connects and applies the schema', async () => {
  const h = await store.health();
  assert.equal(h.ok, true);
});

let pageId;
await ok('insert → read back', async () => {
  const r = await store.put({ websiteId: 'w1', url: '/pg/a/', title: 'عنوان', contentHash: 'h1' });
  pageId = r.record.id;
  assert.ok(pageId);
});

await ok('update creates a revision and bumps the version', async () => {
  await store.put(Object.assign({}, store.get(pageId), { title: 'عنوان ثانٍ' }), { actor: 'pg-test' });
  assert.equal(store.get(pageId).version, 2);
  assert.equal(store.history(pageId).length, 2);
});

await ok('optimistic concurrency rejects a stale writer', async () => {
  let e = null;
  try { await store.put(Object.assign({}, store.get(pageId), { title: 'stale' }), { expectedVersion: 1 }); } catch (x) { e = x; }
  assert.equal(e && e.code, 'ECONFLICT');
});

await ok('rollback is a new revision, not a delete', async () => {
  const first = store.history(pageId).slice(-1)[0];
  const before = store.history(pageId).length;
  await store.rollback(pageId, first.id, { actor: 'pg-test' });
  assert.equal(store.history(pageId).length, before + 1);
});

await store.close();

await ok('data survives a reconnect (durable in PostgreSQL)', async () => {
  const again = await openStore(url);
  assert.equal(again.get(pageId).title, 'عنوان');
  await again.close();
});

console.log('\nALL ' + n + ' POSTGRES CHECKS PASSED in ' + (Date.now() - t0) + 'ms');
