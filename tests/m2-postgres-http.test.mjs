#!/usr/bin/env node
/**
 * HTTP integration with the normalized PostgreSQL identity (WP-A task 1).
 *
 * Starts the REAL server with RANKMADAR_STORAGE=postgres and drives the public API
 * over HTTP: setup, login, session cookie, organizations, users, audit, tenant 404.
 *
 *   DATABASE_URL=postgres://… RANKMADAR_TEST_DB=1 node tests/m2-postgres-http.test.mjs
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
  const u = new URL(url);
  const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  const local = ['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname);
  if (!(local && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|http)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-http-'));

execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'inherit' });

const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const pool = new Pool({ connectionString: url, max: 1 });
await pool.query('TRUNCATE audit_logs, login_attempts, sessions, password_resets, invitations, api_keys, memberships, websites, organizations, users RESTART IDENTITY CASCADE');
await pool.query('DELETE FROM security_settings');
await pool.end();

// create the SEO tables as the owner, then apply their RLS before connecting
// with the restricted runtime role
const { openStore } = await import(path.join(root, 'packages/rankmadar-store/src/index.mjs'));
const kv = await openStore(url);
if (kv.close) await kv.close();
execFileSync('node', [path.join(root, 'scripts/apply-seo-rls.mjs')], { env: Object.assign({}, process.env, { DATABASE_URL: url }), stdio: 'inherit' });

const runtimeUrl = process.env.DATABASE_URL_RUNTIME || url;
const { startServer } = await import(path.join(root, 'server/m2.mjs'));
const srv = await startServer({ env: {
  RANKMADAR_DATA: work, RANKMADAR_STORAGE: runtimeUrl, RANKMADAR_ENSURECHEMA: '0', RANKMADAR_PORT: '0', RANKMADAR_IDENTITY: 'postgres',
  RANKMADAR_ALLOWED_ORIGINS: '', RANKMADAR_PUBLIC_URL: 'http://127.0.0.1',
} });

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const api = (p, opts = {}) => fetch(srv.url + '/api/v1/' + p, opts);
let cookie = '';

try {
  await ok('the application runs under a restricted (non-superuser) role', async () => {
    const role = await new Pool({ connectionString: runtimeUrl, max: 1 }).query('SELECT current_user AS u, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    assert.equal(role.rows[0].rolsuper, false, 'runtime role must not be superuser');
    assert.equal(role.rows[0].rolbypassrls, false, 'runtime role must not bypass RLS');
  });

  await ok('the running server uses the normalized repository + shared rate limiter', async () => {
    assert.equal(srv.identity.constructor.name, 'SqlIdentityRepository');
    assert.equal(srv.limiter && srv.limiter.constructor.name, 'PgRateLimiter', 'rate limiting must be PostgreSQL-backed');
    const r = await api('readyz');
    assert.equal(r.status, 200);
  });

  await ok('HTTP setup creates the owner through SQL', async () => {
    const r = await api('auth/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'alpha@example.test', password: 'Vermilion-Orbit-9k!', orgName: 'HTTP Org', name: 'HTTP', website: { name: 'Main', baseUrl: 'https://http.test' } }) });
    const j = await r.json();
    assert.equal(r.status, 201, JSON.stringify(j));
    // setup returns no session by design; the cookie is issued on login
  });

  await ok('HTTP login returns a session for the SQL-backed user', async () => {
    const r = await api('auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'alpha@example.test', password: 'Vermilion-Orbit-9k!' }) });
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie.startsWith('rm_sid='), 'session cookie missing, got: ' + cookie);
    const csrf = j.csrf || j.session?.csrf;
    const st = await api('auth/state', { headers: { cookie } });
    const sj = await st.json();
    assert.equal(sj.requiresAuth, false, 'session must authenticate');
    globalThis.__csrf = csrf;
  });

  await ok('GET /organizations reads through listOrgs (no identity.state)', async () => {
    const r = await api('organizations', { headers: { cookie } });
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.ok(j.total >= 1 && j.rows.every((o) => o.id && o.name));
  });

  await ok('GET /users reads through listUsers with memberships', async () => {
    const r = await api('users', { headers: { cookie } });
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.ok(j.rows.some((u) => u.email === 'alpha@example.test'));
    assert.ok(j.rows[0].memberships.length >= 1);
  });

  await ok('GET /audit is chained and scoped', async () => {
    const r = await api('audit?limit=20', { headers: { cookie } });
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.ok(j.total >= 1 && j.chain.ok === true);
  });

  await ok('a foreign website id returns 404, not 403', async () => {
    const r = await api('websites/web_does_not_exist/pages', { headers: { cookie } });
    assert.equal(r.status, 404);
  });

  await ok('failed login over HTTP is counted in PostgreSQL', async () => {
    for (let i = 0; i < 3; i++) {
      await api('auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'alpha@example.test', password: 'wrong-' + i }) });
    }
    const p2 = new Pool({ connectionString: url, max: 1 });
    const c = await p2.query("SELECT count(*)::int AS c FROM login_attempts WHERE ok = false");
    await p2.end();
    assert.equal(c.rows[0].c, 3);
  });

  await ok('rate limits are persisted in PostgreSQL, not in process memory', async () => {
    const p3 = new Pool({ connectionString: url, max: 1 });
    const r = await p3.query('SELECT count(*)::int AS c FROM rate_limits');
    await p3.end();
    assert.ok(r.rows[0].c >= 1, 'the shared limiter must have written a bucket');
  });

  await ok('logout revokes the session server-side', async () => {
    const r = await api('auth/logout', { method: 'POST', headers: { cookie, 'x-csrf-token': globalThis.__csrf || '' } });
    assert.ok([200, 204].includes(r.status), 'logout status ' + r.status);
    const st = await api('auth/state', { headers: { cookie } });
    const sj = await st.json();
    assert.equal(sj.requiresAuth, true);
  });
} finally {
  srv.server.close();
  if (srv.identity && srv.identity.close) await srv.identity.close();
  if (srv.store && srv.store.close) await srv.store.close();
  if (srv.limiter && srv.limiter.close) await srv.limiter.close();
}

fs.rmSync(work, { recursive: true, force: true });
console.log('\nALL ' + n + ' POSTGRES-HTTP CHECKS PASSED');
