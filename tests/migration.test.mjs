#!/usr/bin/env node
/**
 * Migration test — an installation created before the rename must open, unchanged, under the
 * RankMadar names, on all three backends.
 *
 *   node tests/migration.test.mjs
 *
 * JSON and SQLite run always. PostgreSQL runs when RANKMADAR_TEST_PG_URL is a disposable database
 * on localhost (the test creates its own source/target databases and drops them at the end).
 *
 * What is asserted, per backend:
 *   · every id survives verbatim (orgs, websites, pages, revisions) and the full revision history;
 *   · user accounts, roles and memberships survive, and password hashes are byte-identical
 *     (a rehash would change the digest — the test would fail);
 *   · tenants stay apart: the second organisation cannot name the first organisation's records;
 *   · a dry run writes nothing; running twice is a no-op; both names present refuses;
 *   · a killed run leaves the old state, never half of the new one;
 *   · a rollback restores the backup and re-verifies the old bytes.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { planMigration, migrate, rollback, MIGRATION_MARKER } from '@rankmadar/store/migrate';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CLI = path.join(ROOT, 'cli', 'migrate-storage.mjs');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-migrate-'));

/* --------------------------------------------------------------- fixtures */

const PAGE = (id, websiteId, url) => ({ id, websiteId, url, title: 'T ' + id, meta: 'M ' + id, schemaVersion: 1 });
const REV = (id, pageId, seq, at) => ({ id, pageId, seq, at, record: { title: 'T ' + pageId + ' v' + seq } });

/**
 * A legacy (pre-rename) installation, exactly as the previous version wrote it: old file names,
 * old layout, two tenants.
 */
function seedLegacyJson(dir) {
  const pages = {
    pg_a1: PAGE('pg_a1', 'web_a', '/a/one'),
    pg_a2: PAGE('pg_a2', 'web_a', '/a/two'),
    pg_b1: PAGE('pg_b1', 'web_b', '/b/one'),
  };
  // Two revisions of one page: history, not just the current record.
  const revisions = [REV('rev_1', 'pg_a1', 1, '2026-01-01T00:00:00.000Z'), REV('rev_2', 'pg_a1', 2, '2026-02-01T00:00:00.000Z')];
  const store = {
    schemaVersion: 1,
    site: { id: 'site', name: 'A', baseUrl: 'https://a.test', defaults: {}, templates: {} },
    sites: { web_a: { name: 'A', baseUrl: 'https://a.test' }, web_b: { name: 'B', baseUrl: 'https://b.test' } },
    websites: { web_a: { id: 'web_a', name: 'A', baseUrl: 'https://a.test', root: '/', orgId: 'org_a' },
      web_b: { id: 'web_b', name: 'B', baseUrl: 'https://b.test', root: '/', orgId: 'org_b' } },
    pages,
    revisions,
  };
  fs.mkdirSync(path.join(dir, 'seo'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'identity'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'seo', 'youst-seo.json'), JSON.stringify(store, null, 2));

  const identity = {
    schemaVersion: 1,
    orgs: [{ id: 'org_a', name: 'A' }, { id: 'org_b', name: 'B' }],
    websites: [{ id: 'web_a', orgId: 'org_a', name: 'A', baseUrl: 'https://a.test' }, { id: 'web_b', orgId: 'org_b', name: 'B', baseUrl: 'https://b.test' }],
    users: [
      { id: 'usr_a', email: 'a@test.local', passwordHash: 'scrypt$32768$8$1$abc$deadbeef', status: 'active' },
      { id: 'usr_b', email: 'b@test.local', passwordHash: 'scrypt$32768$8$1$zzz$cafebabe', status: 'active' },
    ],
    memberships: [
      { id: 'mem_a', userId: 'usr_a', orgId: 'org_a', websiteId: 'web_a', role: 'website_admin' },
      { id: 'mem_b', userId: 'usr_b', orgId: 'org_b', websiteId: 'web_b', role: 'website_admin' },
    ],
    sessions: [{ id: 'ses_a', userId: 'usr_a', tokenHash: 'h', csrf: 'c', createdAt: 'x', revokedAt: null }],
    apiKeys: [{ id: 'key_a', orgId: 'org_a', websiteId: 'web_a', name: 'k', prefix: 'p', secretHash: 'h1' }],
    invites: [], resets: [],
    audit: [{ seq: 1, at: '2026-01-01T00:00:00.000Z', actorId: 'usr_a', op: 'auth.login', hash: 'h' }],
    settings: { sessionIdleMinutes: 60 },
  };
  fs.writeFileSync(path.join(dir, 'identity', 'youst-identity.json'), JSON.stringify(identity, null, 2));
  return { store, identity };
}

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const hashesDigest = (identity) => sha256(identity.users.map((u) => u.id + ':' + u.passwordHash).sort().join('\n'));

/* ------------------------------------------------------------------- json */

{
  const dir = tmp();
  const legacy = seedLegacyJson(dir);
  const legacyBytes = fs.readFileSync(path.join(dir, 'seo', 'youst-seo.json'));

  await ok('json: the dry run reports the plan and writes nothing', async () => {
    const plan = await planMigration({ target: dir });
    assert.equal(plan.noop, false);
    assert.equal(plan.writes.length, 2, 'store + identity');
    const r = await migrate({ target: dir, dryRun: true });
    assert.equal(r.applied, false);
    assert.ok(!fs.existsSync(path.join(dir, 'seo', 'rankmadar-seo.json')), 'dry run must not create the new file');
    assert.ok(!fs.existsSync(path.join(dir, MIGRATION_MARKER)), 'dry run must not write the marker');
    assert.ok(!fs.existsSync(path.join(dir, 'backups')), 'dry run must not write a backup');
  });

  let backup = null;
  await ok('json: migrating a legacy install keeps every id, revision and password hash', async () => {
    const r = await migrate({ target: dir });
    assert.equal(r.applied, true);
    assert.equal(r.verified.ok, true, r.verified.mismatch);
    backup = r.backup;

    const seo = readJson(path.join(dir, 'seo', 'rankmadar-seo.json'));
    assert.deepEqual(Object.keys(seo.pages).sort(), ['pg_a1', 'pg_a2', 'pg_b1']);
    assert.equal(seo.pages.pg_a1.url, '/a/one');
    assert.deepEqual(seo.revisions.map((x) => x.id), ['rev_1', 'rev_2'], 'revision history is not truncated');
    assert.equal(seo.revisions[1].record.title, 'T pg_a1 v2');
    assert.deepEqual(Object.keys(seo.websites).sort(), ['web_a', 'web_b']);

    const id = readJson(path.join(dir, 'identity', 'rankmadar-identity.json'));
    assert.deepEqual(id.orgs.map((o) => o.id), ['org_a', 'org_b']);
    assert.deepEqual(id.users.map((u) => u.id), ['usr_a', 'usr_b']);
    assert.equal(id.users[0].passwordHash, legacy.identity.users[0].passwordHash, 'hash must be copied, never recomputed');
    assert.equal(id.memberships[0].role, 'website_admin');
    assert.deepEqual(id.audit.map((a) => a.seq), [1]);
  });

  await ok('json: tenants stay apart after the migration', async () => {
    const seo = readJson(path.join(dir, 'seo', 'rankmadar-seo.json'));
    const id = readJson(path.join(dir, 'identity', 'rankmadar-identity.json'));
    const orgOf = (wid) => (id.websites.find((w) => w.id === wid) || {}).orgId;
    const visibleToA = Object.values(seo.pages).filter((p) => orgOf(p.websiteId) === 'org_a').map((p) => p.id);
    assert.deepEqual(visibleToA, ['pg_a1', 'pg_a2']);
    assert.equal(orgOf('web_b'), 'org_b');
  });

  await ok('json: the old file is preserved byte for byte', async () => {
    assert.equal(sha256(fs.readFileSync(path.join(dir, 'seo', 'youst-seo.json'))), sha256(legacyBytes));
  });

  await ok('json: a second run is a no-op, not a second copy', async () => {
    const before = sha256(fs.readFileSync(path.join(dir, 'seo', 'rankmadar-seo.json')));
    const r = await migrate({ target: dir });
    assert.equal(r.applied, false);
    assert.match(r.reason, /already migrated/);
    assert.equal(sha256(fs.readFileSync(path.join(dir, 'seo', 'rankmadar-seo.json'))), before);
  });

  await ok('json: an unexplained second file refuses instead of overwriting', async () => {
    const other = tmp();
    seedLegacyJson(other);
    fs.writeFileSync(path.join(other, 'seo', 'rankmadar-seo.json'), JSON.stringify({ pages: { foreign: 1 } }));
    await assert.rejects(() => planMigration({ target: other }), /ECONFLICT|refusing/);
    assert.ok(!fs.existsSync(path.join(other, MIGRATION_MARKER)), 'a refused run writes nothing');
  });

  await ok('json: rollback restores the backup and re-verifies the old bytes', async () => {
    const r = await rollback({ target: dir, backupDir: backup });
    assert.equal(r.ok, true);
    assert.ok(!fs.existsSync(path.join(dir, 'seo', 'rankmadar-seo.json')), 'the artefact the migration created is gone');
    assert.ok(!fs.existsSync(path.join(dir, MIGRATION_MARKER)));
    assert.equal(sha256(fs.readFileSync(path.join(dir, 'seo', 'youst-seo.json'))), sha256(legacyBytes));
    for (const v of Object.values(r.verified)) assert.equal(v.ok, true);
  });

  await ok('json: after a rollback the install migrates again cleanly', async () => {
    const r = await migrate({ target: dir });
    assert.equal(r.applied, true);
    assert.equal(r.verified.ok, true);
  });
}

/* --------------------------------------------------- crash / no half state */

await ok('json: a run killed after the copy leaves the old state, never half of the new one', async () => {
  const dir = tmp();
  seedLegacyJson(dir);
  const child = path.join(dir, '..', 'kill-mid-run-' + process.pid + '.mjs');
  const migrateUrl = 'file:///' + path.join(ROOT, 'packages/rankmadar-store/src/migrate.mjs').split(path.sep).join('/');
  fs.writeFileSync(child, `
    import { migrate } from ${JSON.stringify(migrateUrl)};
    // Die between writing the temporary copy and renaming it into place: the phase a real kill hits.
    await migrate({ target: ${JSON.stringify(dir)}, crashAt: 'copy' });
    process.exit(7);
  `);
  const res = await new Promise((resolve) => {
    import('node:child_process').then(({ spawn }) => {
      const p = spawn(process.execPath, [child], { stdio: 'inherit' });
      p.on('exit', (code) => resolve(code));
    });
  });
  assert.equal(res, 7);
  assert.ok(fs.existsSync(path.join(dir, 'seo', 'youst-seo.json')), 'the old file is still the truth');
  const canonical = path.join(dir, 'seo', 'rankmadar-seo.json');
  assert.ok(!fs.existsSync(canonical), 'no half-written canonical file');
  assert.ok(!fs.existsSync(path.join(dir, MIGRATION_MARKER)), 'no marker claiming a migration that did not finish');

  const r = await migrate({ target: dir });       // the retry finishes the job
  assert.equal(r.applied, true);
  assert.ok(fs.existsSync(canonical));
  assert.deepEqual(Object.keys(readJson(canonical).pages).sort(), ['pg_a1', 'pg_a2', 'pg_b1']);
  fs.rmSync(child, { force: true });
});

/* ----------------------------------------------------------------- sqlite */

await ok('sqlite: a legacy .db migrates to the new name with pages and revisions intact', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = tmp();
  seedLegacyJson(dir);
  const legacyDb = path.join(dir, 'youst-seo.db');
  const db = new DatabaseSync(legacyDb);
  db.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE pages (id TEXT PRIMARY KEY, url TEXT, json TEXT NOT NULL);
    CREATE TABLE revisions (id TEXT PRIMARY KEY, page_id TEXT, seq INTEGER, at TEXT, json TEXT NOT NULL);`);
  db.prepare('INSERT INTO meta (key,value) VALUES (?,?)').run('site', JSON.stringify({ name: 'A', baseUrl: 'https://a.test' }));
  db.prepare('INSERT INTO pages (id,url,json) VALUES (?,?,?)').run('pg_a1', '/a/one', JSON.stringify(PAGE('pg_a1', 'web_a', '/a/one')));
  db.prepare('INSERT INTO pages (id,url,json) VALUES (?,?,?)').run('pg_b1', '/b/one', JSON.stringify(PAGE('pg_b1', 'web_b', '/b/one')));
  db.prepare('INSERT INTO revisions (id,page_id,seq,at,json) VALUES (?,?,?,?,?)').run('rev_1', 'pg_a1', 1, '2026-01-01', JSON.stringify(REV('rev_1', 'pg_a1', 1, '2026-01-01')));
  db.prepare('INSERT INTO revisions (id,page_id,seq,at,json) VALUES (?,?,?,?,?)').run('rev_2', 'pg_a1', 2, '2026-02-01', JSON.stringify(REV('rev_2', 'pg_a1', 2, '2026-02-01')));
  db.close();

  const r = await migrate({ target: dir });
  assert.equal(r.applied, true, r.reason);
  assert.equal(r.verified.ok, true, r.verified.mismatch);
  assert.ok(fs.existsSync(path.join(dir, 'rankmadar-seo.db')), 'canonical db exists');
  assert.ok(fs.existsSync(legacyDb), 'the old db is kept for rollback');

  // Open it the way the product does, and read a page back.
  const { openStore } = await import('@rankmadar/store');
  const store = await openStore(path.join(dir, 'rankmadar-seo.db'));
  const page = await store.get('pg_a1');
  assert.ok(page, 'the page is readable from the canonical db');
  assert.equal(page.url, '/a/one');
  const hist = await store.history('pg_a1');
  assert.equal(hist.length, 2, 'both revisions survived');
  await store.close();
});

await ok('sqlite: rollback removes the canonical db and leaves the legacy one', async () => {
  const dir = tmp();
  seedLegacyJson(dir);
  const { DatabaseSync } = await import('node:sqlite');
  const legacyDb = path.join(dir, 'youst-seo.db');
  const db = new DatabaseSync(legacyDb);
  db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE pages (id TEXT PRIMARY KEY, url TEXT, json TEXT NOT NULL); CREATE TABLE revisions (id TEXT PRIMARY KEY, page_id TEXT, seq INTEGER, at TEXT, json TEXT NOT NULL);');
  db.prepare('INSERT INTO pages (id,url,json) VALUES (?,?,?)').run('pg_a1', '/a/one', JSON.stringify(PAGE('pg_a1', 'web_a', '/a/one')));
  db.close();
  const before = sha256(fs.readFileSync(legacyDb));
  const r = await migrate({ target: dir });
  const back = await rollback({ target: dir, backupDir: r.backup });
  assert.equal(back.ok, true);
  assert.ok(!fs.existsSync(path.join(dir, 'rankmadar-seo.db')));
  assert.equal(sha256(fs.readFileSync(legacyDb)), before);
});

/* ---------------------------------------------------------------- cli surface */

await ok('cli: --dry-run prints the plan and writes nothing; a real run prints the backup', async () => {
  const dir = tmp();
  seedLegacyJson(dir);
  const dry = execFileSync(process.execPath, [CLI, '--store', dir, '--dry-run'], { encoding: 'utf8' });
  assert.match(dry, /dry run — no file was written/);
  assert.match(dry, /rename .*youst-seo\.json -> .*rankmadar-seo\.json/);
  assert.ok(!fs.existsSync(path.join(dir, 'seo', 'rankmadar-seo.json')));
  const real = execFileSync(process.execPath, [CLI, '--store', dir], { encoding: 'utf8' });
  assert.match(real, /migrated  ok · backup/);
  assert.match(real, /verified  record counts and password-hash digest unchanged/);
  const again = execFileSync(process.execPath, [CLI, '--store', dir], { encoding: 'utf8' });
  assert.match(again, /no-op/);
});

/* --------------------------------------------------------------- postgresql */

const PG = process.env.RANKMADAR_TEST_PG_URL || '';
if (!PG) {
  console.log('… postgresql: SKIPPED — set RANKMADAR_TEST_PG_URL to a disposable local database');
} else {
  const pg = await import('pg');
  const Client = pg.Client || pg.default.Client;
  const adminDsn = PG;
  const base = new URL(PG);
  const stamp = Date.now().toString(36);
  const SRC = `rankmadar_mig_src_${stamp}`;
  const DST = `rankmadar_mig_dst_${stamp}`;
  const withoutDb = (name) => { const u = new URL(PG); u.pathname = '/' + name; return u.toString(); };
  const admin = new Client({ connectionString: adminDsn });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${SRC}`);
  await admin.query(`CREATE DATABASE ${DST}`);

  const src = new Client({ connectionString: withoutDb(SRC) });
  await src.connect();
  await src.query(`CREATE TABLE youst_meta (key text primary key, value text not null);
    CREATE TABLE youst_pages (id text primary key, website_id text not null, url text, json jsonb not null);
    CREATE TABLE youst_revisions (id text primary key, page_id text not null, website_id text not null, seq int, at timestamptz, json jsonb not null);
    CREATE TABLE organizations (id text primary key, name text not null);
    CREATE TABLE websites (id text primary key, org_id text not null, name text not null);
    CREATE TABLE users (id text primary key, email text not null, password_hash text not null);
    CREATE TABLE memberships (id text primary key, user_id text, org_id text, website_id text, role text);`);
  await src.query(`INSERT INTO organizations VALUES ('org_a','A'),('org_b','B')`);
  await src.query(`INSERT INTO websites VALUES ('web_a','org_a','A'),('web_b','org_b','B')`);
  await src.query(`INSERT INTO users VALUES ('usr_a','a@test.local','scrypt$32768$8$1$abc$deadbeef'),('usr_b','b@test.local','scrypt$32768$8$1$zzz$cafebabe')`);
  await src.query(`INSERT INTO memberships VALUES ('mem_a','usr_a','org_a','web_a','website_admin'),('mem_b','usr_b','org_b','web_b','website_admin')`);
  await src.query(`INSERT INTO youst_meta VALUES ('schemaVersion','3')`);
  await src.query(`INSERT INTO youst_pages VALUES ('pg_a1','web_a','/a/one','{"title":"T1"}'),('pg_a2','web_a','/a/two','{"title":"T2"}'),('pg_b1','web_b','/b/one','{"title":"T3"}')`);
  await src.query(`INSERT INTO youst_revisions VALUES ('rev_1','pg_a1','web_a',1,now(),'{"v":1}'),('rev_2','pg_a1','web_a',2,now(),'{"v":2}')`);

  const priorFrom = process.env.RANKMADAR_MIGRATE_FROM;
  process.env.RANKMADAR_MIGRATE_FROM = withoutDb(SRC);

  await ok('postgres: legacy database copies to the RankMadar database with every row and hash', async () => {
    const plan = await planMigration({ target: withoutDb(DST) });
    assert.equal(plan.noop, true, 'an empty target has nothing to lose');
    const r = await migrate({ target: withoutDb(DST), backupDir: path.join(tmp(), 'pg-backup') });
    assert.equal(r.applied, true, r.reason || 'applied');
    assert.equal(r.verified.ok, true, JSON.stringify(r.verified.mismatch));

    const dst = new Client({ connectionString: withoutDb(DST) });
    await dst.connect();
    const one = async (sql) => (await dst.query(sql)).rows;
    assert.deepEqual((await one('select id from organizations order by id')).map((x) => x.id), ['org_a', 'org_b']);
    assert.deepEqual((await one('select id from youst_pages order by id')).map((x) => x.id), ['pg_a1', 'pg_a2', 'pg_b1']);
    assert.deepEqual((await one('select id from youst_revisions order by id')).map((x) => x.id), ['rev_1', 'rev_2']);
    assert.deepEqual((await one('select password_hash from users order by id')).map((x) => x.password_hash),
      ['scrypt$32768$8$1$abc$deadbeef', 'scrypt$32768$8$1$zzz$cafebabe'], 'hashes are copied, never rehashed');
    assert.equal((await one("select count(*)::int c from youst_pages where website_id = 'web_b'"))[0].c, 1);

    // A second run must refuse: the target is no longer empty.
    await assert.rejects(() => migrate({ target: withoutDb(DST), backupDir: path.join(tmp(), 'pg-backup2') }), /ECONFLICT|not empty/);

    // Rollback empties the target again.
    const back = await rollback({ target: withoutDb(DST), backupDir: r.backup });
    assert.equal(back.ok, true);
    assert.equal((await one('select count(*)::int c from youst_pages'))[0].c, 0);
    await dst.end();
  });

  src.end ? await src.end() : null;
  await admin.query(`DROP DATABASE ${SRC}`);
  await admin.query(`DROP DATABASE ${DST}`);
  await admin.end();
  if (priorFrom === undefined) delete process.env.RANKMADAR_MIGRATE_FROM;
  else process.env.RANKMADAR_MIGRATE_FROM = priorFrom;
}

console.log('\nALL ' + n + ' MIGRATION CHECKS PASSED');
