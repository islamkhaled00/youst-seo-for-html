#!/usr/bin/env node
/**
 * Migration acceptance (WP-A task 2) — both legacy sources, real PostgreSQL.
 *
 *   DATABASE_URL=… RANKMADAR_TEST_DB=1 node scripts/verify-migration.mjs
 *
 * Exit 0 pass · 1 fail · 3 not configured / refused.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
{
  const u = new URL(url); const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|mig)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-mig-'));
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const pool = new Pool({ connectionString: url, max: 1 });
const reset = async () => {
  await pool.query('TRUNCATE audit_logs, login_attempts, sessions, password_resets, invitations, api_keys, memberships, websites, organizations, users RESTART IDENTITY CASCADE');
  await pool.query('DELETE FROM security_settings');
};
// schema first — the tables must exist before anything is truncated
execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
await reset();

/* ---- build a legacy JSON identity with the real JSON store ---- */
const { openIdentity } = await import(path.join(root, 'packages/rankmadar-auth/src/index.mjs'));
const legacyDir = path.join(work, 'legacy');
const legacy = await openIdentity(legacyDir);
const boot = await legacy.bootstrap({ email: 'legacy@example.test', password: 'Brass-Monkey-4q!x', name: 'Owner', orgName: 'Legacy Org', website: { name: 'Site', baseUrl: 'https://legacy.test' } });
const editor = await legacy.createUser({ email: 'editor@example.test', password: 'Amber-Lantern-5t!q', name: 'Editor', orgId: boot.org.id, role: 'content_editor', actorId: boot.user.id });
const sleepy = await legacy.createUser({ email: 'sleepy@example.test', password: 'Cobalt-Pebble-6r!w', name: 'Sleepy', orgId: boot.org.id, role: 'viewer', actorId: boot.user.id });
await legacy.setStatus({ userId: sleepy.id, status: 'disabled', actorId: boot.user.id });
const liveKey = await legacy.createApiKey({ orgId: boot.org.id, websiteId: boot.site.id, name: 'live', permissions: ['org.read'], actorId: boot.user.id });
const deadKey = await legacy.createApiKey({ orgId: boot.org.id, name: 'dead', permissions: ['metadata.read'], actorId: boot.user.id });
await legacy.revokeApiKey({ id: deadKey.id, actorId: boot.user.id });
const s = await legacy.login({ email: 'legacy@example.test', password: 'Brass-Monkey-4q!x' });
const jsonPath = path.join(legacyDir, 'rankmadar-identity.json');
const before = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
const hashes = Object.fromEntries(before.users.map((u) => [u.email, u.passwordHash]));

/* ---- 1. dry-run changes nothing ---- */
await ok('dry-run makes no database changes', async () => {
  const r = execFileSync('node', [path.join(root, 'scripts/migrate-identity.mjs'), '--from-json', jsonPath, '--dry-run'], { encoding: 'utf8' });
  assert.match(r, /DRY-RUN/);
  const c = await pool.query('SELECT count(*)::int AS c FROM users');
  assert.equal(c.rows[0].c, 0, 'dry-run must not insert');
});

/* ---- 2. migrate ---- */
await ok('JSON migration imports everyone transactionally', async () => {
  execFileSync('node', [path.join(root, 'scripts/migrate-identity.mjs'), '--from-json', jsonPath, '--url', url], { stdio: 'inherit' });
  const c = await pool.query('SELECT (SELECT count(*)::int FROM organizations) o, (SELECT count(*)::int FROM users) u, (SELECT count(*)::int FROM websites) w, (SELECT count(*)::int FROM memberships) m, (SELECT count(*)::int FROM api_keys) k, (SELECT count(*)::int FROM audit_logs) a');
  assert.equal(c.rows[0].u, before.users.length);
  assert.equal(c.rows[0].o, before.orgs.length);
  assert.equal(c.rows[0].w, before.websites.length);
  assert.equal(c.rows[0].m, before.memberships.length);
  assert.equal(c.rows[0].k, before.apiKeys.length);
  assert.equal(c.rows[0].a, before.audit.length);
});

await ok('password hashes are preserved byte-for-byte', async () => {
  const u = await pool.query("SELECT password_hash FROM users WHERE email = 'legacy@example.test'");
  assert.equal(u.rows[0].password_hash, hashes['legacy@example.test']);
});

await ok('previous sessions are not migrated', async () => {
  const c = await pool.query('SELECT count(*)::int AS c FROM sessions');
  assert.equal(c.rows[0].c, 0);
  assert.ok(s.session.token, 'the legacy session existed before migration');
});

await ok('disabled accounts stay disabled', async () => {
  const u = await pool.query("SELECT status FROM users WHERE email = 'sleepy@example.test'");
  assert.equal(u.rows[0].status, 'disabled');
});

await ok('re-running the migration creates no duplicates', async () => {
  execFileSync('node', [path.join(root, 'scripts/migrate-identity.mjs'), '--from-json', jsonPath, '--url', url], { stdio: 'ignore' });
  const c = await pool.query('SELECT count(*)::int AS c FROM users');
  assert.equal(c.rows[0].c, before.users.length);
});

await ok('the legacy source file is untouched', async () => {
  const after = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.deepEqual(after.users, before.users);
  assert.ok(fs.readdirSync(legacyDir).some((f) => f.includes('.bak-')), 'a backup copy must exist');
});

/* ---- 3. migrated credentials actually work, through the HTTP server ---- */
const { startServer } = await import(path.join(root, 'server/m2.mjs'));
const srv = await startServer({ env: { RANKMADAR_DATA: work, RANKMADAR_STORAGE: url, RANKMADAR_PORT: '0', RANKMADAR_IDENTITY: 'postgres' } });
const api = (p, o = {}) => fetch(srv.url + '/api/v1/' + p, o);

await ok('a migrated user logs in through the real HTTP server', async () => {
  const r = await api('auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'legacy@example.test', password: 'Brass-Monkey-4q!x' }) });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.ok((r.headers.get('set-cookie') || '').startsWith('rm_sid='));
});

await ok('a migrated live API key works and the revoked one does not', async () => {
  const live = await api('organizations', { headers: { authorization: 'Bearer ' + liveKey.plaintext } });
  assert.equal(live.status, 200);
  const dead = await api('organizations', { headers: { authorization: 'Bearer ' + deadKey.plaintext } });
  assert.equal(dead.status, 401);
});

await ok('historical audit rows survive with their original hashes', async () => {
  const c = await pool.query('SELECT count(*)::int AS c FROM audit_logs');
  // the HTTP login above also appends, so historical rows are a lower bound
  assert.ok(c.rows[0].c >= before.audit.length, 'historical audit rows must survive');
  const a = await pool.query('SELECT hash FROM audit_logs ORDER BY seq ASC LIMIT 1');
  assert.equal(a.rows[0].hash, before.audit[0].hash);
});

srv.server.close();
if (srv.identity.close) await srv.identity.close();
if (srv.store.close) await srv.store.close();

/* ---- 4. JSONB source path ---- */
await ok('JSONB (youst_identity.doc) migration path works too', async () => {
  await reset();
  const doc = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  await pool.query("CREATE TABLE IF NOT EXISTS youst_identity (id text PRIMARY KEY, doc jsonb NOT NULL, version integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now())");
  await pool.query("INSERT INTO youst_identity (id, doc, version) VALUES ('default', $1::jsonb, 1) ON CONFLICT (id) DO UPDATE SET doc = EXCLUDED.doc", [JSON.stringify(doc)]);
  execFileSync('node', [path.join(root, 'scripts/migrate-identity.mjs'), '--from-pg-blob', '--url', url], { stdio: 'inherit' });
  const c = await pool.query('SELECT (SELECT count(*)::int FROM users) u, (SELECT count(*)::int FROM api_keys) k');
  assert.equal(c.rows[0].u, doc.users.length);
  assert.equal(c.rows[0].k, doc.apiKeys.length);
});

await pool.end();
fs.rmSync(work, { recursive: true, force: true });
console.log('\nALL ' + n + ' MIGRATION CHECKS PASSED');
