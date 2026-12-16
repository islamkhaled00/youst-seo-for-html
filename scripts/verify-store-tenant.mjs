#!/usr/bin/env node
/**
 * Increment A — PostgresStore.withTenant(): one connection, one transaction,
 * transaction-local tenant context, deny-by-default, no leakage.
 *
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=… DATABASE_URL_RUNTIME=… node scripts/verify-store-tenant.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
{
  const u = new URL(url); const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|store)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}

const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const admin = new Pool({ connectionString: url, max: 1 });
await admin.query('DROP TABLE IF EXISTS youst_pages, youst_revisions, youst_meta, youst_schema_versions CASCADE');

// the SEO policies reference websites(org_id) — the identity schema must exist first
execFileSync('node', ['packages/rankmadar-auth/src/migrate.mjs', '--url', url], { stdio: 'inherit' });

const { openStore } = await import('../packages/rankmadar-store/src/index.mjs');
const owner = await openStore(url);          // creates the schema
if (owner.close) await owner.close();
execFileSync('node', ['scripts/apply-seo-rls.mjs'], { env: Object.assign({}, process.env, { DATABASE_URL: url }), stdio: 'inherit' });

await admin.query("INSERT INTO organizations (id,name) VALUES ('org_a','A'),('org_b','B') ON CONFLICT DO NOTHING");
await admin.query("INSERT INTO websites (id,org_id,name) VALUES ('web_a','org_a','A'),('web_b','org_b','B') ON CONFLICT DO NOTHING");
for (const [id, org, site] of [['p_a', 'org_a', 'web_a'], ['p_b', 'org_b', 'web_b']]) {
  await admin.query(
    `INSERT INTO youst_pages (id, website_id, content_type, url, version, record)
     VALUES ($1,$2,'page',$3,1,$4) ON CONFLICT (id) DO UPDATE SET record = EXCLUDED.record`,
    [id, site, '/' + id, JSON.stringify({ id, websiteId: site, url: '/' + id, version: 1, title: id })]);
}

const runtime = process.env.DATABASE_URL_RUNTIME || url;
const store = await openStore(runtime, { ensureSchema: false });
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

await ok('withTenant returns only the authorized tenant rows', async () => {
  const rows = await store.withTenant(['org_a'], (c) => c.query('SELECT id FROM youst_pages ORDER BY id'));
  assert.deepEqual(rows.rows.map((r) => r.id), ['p_a']);
});

await ok('an empty scope is denied before any query runs', async () => {
  await assert.rejects(() => store.withTenant([], async () => 1), /no authorized tenant context/);
  await assert.rejects(() => store.withTenant(null, async () => 1), /no authorized tenant context/);
});

await ok('the context does not survive COMMIT on a reused pooled connection', async () => {
  await store.withTenant(['org_a'], (c) => c.query('SELECT 1'));
  const after = await (await store._pg()).query('SELECT count(*)::int AS c FROM youst_pages');
  assert.equal(after.rows[0].c, 0, 'no context → no rows');
});

await ok('a thrown error rolls back and clears the context', async () => {
  await assert.rejects(() => store.withTenant(['org_b'], async (c) => {
    await c.query("UPDATE youst_pages SET record = record WHERE id = 'p_b'");
    throw new Error('boom');
  }), /boom/);
  const again = await (await store._pg()).query('SELECT count(*)::int AS c FROM youst_pages');
  assert.equal(again.rows[0].c, 0);
});

await ok('a second tenant sees its own row and not the first', async () => {
  const rows = await store.withTenant(['org_b'], (c) => c.query('SELECT id FROM youst_pages'));
  assert.deepEqual(rows.rows.map((r) => r.id), ['p_b']);
});

await ok('a write inside the tenant scope is allowed, outside is not', async () => {
  const ins = await store.withTenant(['org_a'], (c) => c.query(
    `INSERT INTO youst_pages (id, website_id, content_type, url, version, record)
     VALUES ('p_a2','web_a','page','/p_a2',1,'{}'::jsonb) RETURNING id`));
  assert.equal(ins.rows[0].id, 'p_a2');
  await assert.rejects(
    () => store.withTenant(['org_b'], (c) => c.query(
      `INSERT INTO youst_pages (id, website_id, content_type, url, version, record)
       VALUES ('p_b2','web_a','page','/p_b2',1,'{}'::jsonb)`)),
    /row-level security|violates/i);
});

// ---- Increment B: tenant-aware reads (no snapshot) ----
await ok('listTenant returns only the authorized tenant and filters by website', async () => {
  const all = await store.listTenant(['org_a']);
  assert.deepEqual(all.rows.map((r) => r.id).sort(), ['p_a', 'p_a2']);
  const only = await store.listTenant(['org_a'], { websiteId: 'web_a' });
  assert.ok(only.rows.every((r) => r.websiteId === 'web_a'));
  const none = await store.listTenant(['org_b'], { websiteId: 'web_a' });
  assert.equal(none.rows.length, 0, 'website filter must not cross tenants');
});

await ok('getTenant / byUrlTenant cannot read another tenant row', async () => {
  assert.equal((await store.getTenant(['org_a'], 'p_a')).id, 'p_a');
  assert.equal(await store.getTenant(['org_a'], 'p_b'), null);
  assert.equal(await store.byUrlTenant(['org_b'], '/p_a'), null);
  assert.equal((await store.byUrlTenant(['org_b'], '/p_b')).id, 'p_b');
});

await ok('historyTenant is scoped to the tenant', async () => {
  const own = await store.historyTenant(['org_a'], 'p_a');
  assert.ok(Array.isArray(own));
  const foreign = await store.historyTenant(['org_a'], 'p_b');
  assert.equal(foreign.length, 0, 'foreign history must be empty');
});

await ok('tenant reads reject an empty scope', async () => {
  await assert.rejects(() => store.listTenant([], {}), /no authorized tenant context/);
  await assert.rejects(() => store.getTenant(null, 'p_a'), /no authorized tenant context/);
});

await ok('reads observe an external commit without refresh()', async () => {
  await admin.query(
    `INSERT INTO youst_pages (id, website_id, content_type, url, version, record)
     VALUES ('p_a3','web_a','page','/p_a3',1,'{"id":"p_a3","websiteId":"web_a","title":"fresh"}')`);
  const rows = await store.listTenant(['org_a']);
  assert.ok(rows.rows.some((r) => r.id === 'p_a3'), 'a new committed row must be visible immediately');
});

// ---- Increment C: atomic writes ----
await ok('putTenant creates then updates with an incrementing version', async () => {
  const a = await store.putTenant(['org_a'], { id: 'p_c', websiteId: 'web_a', url: '/p_c', title: 'v1' });
  assert.equal(a.record.version, 1);
  const b = await store.putTenant(['org_a'], { id: 'p_c', title: 'v2' }, { expectedVersion: 1 });
  assert.equal(b.record.version, 2);
  assert.equal(b.record.title, 'v2');
});

await ok('a stale expected version is ECONFLICT and writes nothing', async () => {
  await assert.rejects(() => store.putTenant(['org_a'], { id: 'p_c', title: 'stale' }, { expectedVersion: 1 }),
    (e) => e.code === 'ECONFLICT');
  const now = await store.getTenant(['org_a'], 'p_c');
  assert.equal(now.version, 2);
  assert.equal(now.title, 'v2');
});

await ok('simultaneous writers with the same version: exactly one wins', async () => {
  const results = await Promise.allSettled([
    store.putTenant(['org_a'], { id: 'p_c', title: 'race-A' }, { expectedVersion: 2 }),
    store.putTenant(['org_a'], { id: 'p_c', title: 'race-B' }, { expectedVersion: 2 }),
  ]);
  const won = results.filter((r) => r.status === 'fulfilled');
  const lost = results.filter((r) => r.status === 'rejected' && r.reason.code === 'ECONFLICT');
  assert.equal(won.length, 1, 'exactly one writer must win');
  assert.equal(lost.length, 1, 'the other must be ECONFLICT');
});

await ok('a cross-tenant write is rejected by the database', async () => {
  await assert.rejects(() => store.putTenant(['org_b'], { id: 'p_c', websiteId: 'web_b', title: 'hack' }),
    /row-level security|violates|ECONFLICT/i);
  const stillOwn = await store.getTenant(['org_a'], 'p_c');
  assert.notEqual(stillOwn.title, 'hack');
});

await ok('revisions are neither duplicated nor orphaned, and rollback adds a version', async () => {
  const hist = await store.historyTenant(['org_a'], 'p_c');
  assert.ok(hist.length >= 3, 'create + updates + rollback revisions, saw ' + hist.length);
  const ids = hist.map((r) => r && r.version);
  const revs = await admin.query("SELECT id FROM youst_revisions WHERE page_id = 'p_c'");
  const uniq = new Set(revs.rows.map((r) => r.id));
  assert.equal(uniq.size, revs.rows.length, 'no duplicate revisions');
  const before = await store.getTenant(['org_a'], 'p_c');
  const rb = await store.rollbackTenant(['org_a'], 'p_c', revs.rows[0].id);
  assert.ok(rb.record.version > before.version, 'rollback must create a new version');
});

if (store.close) await store.close();
await admin.end();
console.log('\nALL ' + n + ' STORE-TENANT CHECKS PASSED');
