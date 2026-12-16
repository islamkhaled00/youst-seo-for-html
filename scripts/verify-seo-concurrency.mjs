#!/usr/bin/env node
/**
 * PostgreSQL SEO concurrency (WP-B task 1) — two independent OS processes,
 * one database, same expected version.
 *
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=… node scripts/verify-seo-concurrency.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
{
  const u = new URL(url); const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|seo)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const admin = new Pool({ connectionString: url, max: 1 });
await admin.query('DROP TABLE IF EXISTS youst_pages, youst_revisions, youst_meta, youst_schema_versions CASCADE');
await admin.end();

const { openStore } = await import(path.join(root, 'packages/rankmadar-store/src/index.mjs'));
const seed = await openStore(url);
const rec = await seed.put({ id: 'pg_page_1', url: '/concurrent', title: 'seed' }, { actor: 'seed' });
assert.equal(rec.record.version, 1);
const storeUrl = url;
if (seed.close) await seed.close();

const runWriter = (expect, at) => new Promise((resolve) => {
  const p = spawn(process.execPath, [path.join(root, 'scripts/pg-seo-writer.mjs'), '--url', storeUrl, '--id', 'pg_page_1', '--expect', String(expect), '--at', String(at)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => {
    try { resolve(JSON.parse(out.trim().split('\n').pop())); }
    catch { resolve({ ok: false, code: 'EPARSE', message: err.slice(0, 200) || out.slice(0, 200), exit: code }); }
  });
});

const at = Date.now() + 1200;
const results = await Promise.all([runWriter(1, at), runWriter(1, at)]);
console.log('writers:', JSON.stringify(results));

await ok('exactly one writer wins the same expected version', async () => {
  assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results));
  assert.equal(results.filter((r) => r.code === 'ECONFLICT').length, 1, JSON.stringify(results));
});

await ok('the database holds the winner’s version, not a lost update', async () => {
  const r = await new Pool({ connectionString: url, max: 1 }).query("SELECT version, record->>'title' AS title FROM youst_pages WHERE id = 'pg_page_1'");
  assert.equal(Number(r.rows[0].version), 2);
  const winner = results.find((x) => x.ok);
  assert.ok(r.rows[0].title.startsWith('w'), 'title must come from the winning writer');
  assert.equal(winner.version, 2);
});

await ok('a stale writer is rejected instead of overwriting silently', async () => {
  const stale = await runWriter(1, Date.now());
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'ECONFLICT');
  const r = await new Pool({ connectionString: url, max: 1 }).query("SELECT version FROM youst_pages WHERE id = 'pg_page_1'");
  assert.equal(Number(r.rows[0].version), 2, 'a rejected write must not advance the version');
});

await ok('fresh reads see an external commit (no stale process-local snapshot)', async () => {
  const reader = await openStore(url);
  if (reader.refresh) await reader.refresh();
  const got = await reader.get('pg_page_1');
  assert.equal(got.version, 2);
  if (reader.close) await reader.close();
});

await ok('revision history stays unique and complete', async () => {
  const r = await new Pool({ connectionString: url, max: 1 }).query("SELECT id, seq FROM youst_revisions WHERE page_id = 'pg_page_1' ORDER BY seq");
  const ids = r.rows.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate revisions');
  assert.ok(r.rows.length >= 2, 'creation + winner revision, saw ' + r.rows.length);
});

await ok('no orphaned revisions in the database', async () => {
  const r = await new Pool({ connectionString: url, max: 1 }).query("SELECT count(*)::int AS c FROM youst_revisions r LEFT JOIN youst_pages p ON p.id = r.page_id WHERE p.id IS NULL");
  assert.equal(r.rows[0].c, 0);
});

console.log('\nALL ' + n + ' SEO-CONCURRENCY CHECKS PASSED (two independent processes)');
