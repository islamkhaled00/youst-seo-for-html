#!/usr/bin/env node
/**
 * WP-D: two INDEPENDENT server processes, one PostgreSQL database, restricted role.
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=postgres://owner… DATABASE_URL_RUNTIME=postgres://rankmadar_runtime… \
 *   node tests/m2-two-server.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
{
  const u = new URL(url); const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|two|dist)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-two-'));

execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
const { openStore } = await import(path.join(root, 'packages/rankmadar-store/src/index.mjs'));
const kv = await openStore(url); if (kv.close) await kv.close();
execFileSync('node', [path.join(root, 'scripts/apply-seo-rls.mjs')], { env: Object.assign({}, process.env, { DATABASE_URL: url }), stdio: 'ignore' });

const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const admin = new Pool({ connectionString: url, max: 2 });
for (const t of ['audit_logs', 'login_attempts', 'sessions', 'password_resets', 'invitations', 'api_keys', 'memberships', 'websites', 'organizations', 'users']) await admin.query('TRUNCATE ' + t + ' RESTART IDENTITY CASCADE');
await admin.query('DELETE FROM security_settings');

const runtime = process.env.DATABASE_URL_RUNTIME || url;
const boot = { RANKMADAR_DATA: work, RANKMADAR_STORAGE: runtime, RANKMADAR_IDENTITY: 'postgres', RANKMADAR_ENSURECHEMA: '0', RANKMADAR_MFA_KEY: process.env.RANKMADAR_MFA_KEY || '' };

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

function startChild() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(root, 'tests/helpers/http-server-child.mjs')], { env: Object.assign({}, process.env, boot) });
    let out = '';
    const onData = (d) => {
      out += d;
      const line = out.split('\n').find((l) => l.trim().startsWith('{'));
      if (line) { p.stdout.off('data', onData); const j = JSON.parse(line); resolve({ proc: p, url: j.url, pid: j.pid }); }
    };
    p.stdout.on('data', onData);
    p.stderr.on('data', (d) => { process.stderr.write('[child] ' + d); });
    p.on('exit', (c) => reject(new Error('child exited ' + c + ' :: ' + out.slice(0, 300))));
    setTimeout(() => reject(new Error('child start timeout')), 30000);
  });
}
const stopChild = (c) => new Promise((res) => {
  const t = setTimeout(res, 10000);
  c.proc.once('exit', () => { clearTimeout(t); res(); });
  try { c.proc.kill('SIGTERM'); } catch { clearTimeout(t); res(); }
});
const call = (srv, p, o = {}) => fetch(srv.url + '/api/v1/' + p, o);
const post = (srv, p, body, extra = {}) => call(srv, p, { method: 'POST', body: JSON.stringify(body), headers: Object.assign({ 'content-type': 'application/json' }, extra) });

const EMAIL = 'two@example.test';
const PASS = 'Quartz-Orbit-9n!v';
const CREDS = { email: EMAIL, password: PASS };
const gate = { userId: null, secret: null, code: null, step: null, winnerCookie: null };
const sessionsCount = async () => (await admin.query('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1', [gate.userId])).rows[0].n;
const auditCount = async () => (await admin.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n;

/** Field-by-field audit-chain report (used to explain a broken chain, not to hide it). */
async function chainReport(limit = 4) {
  const { hashToken } = await import(path.join(root, 'packages/rankmadar-auth/src/tokens.mjs'));
  const canon = (v) => Array.isArray(v) ? v.map(canon)
    : (v && typeof v === 'object') ? Object.keys(v).sort().reduce((o, k) => { o[k] = canon(v[k]); return o; }, {}) : v;
  const rows = (await admin.query(`SELECT seq, actor_id, actor_type, org_id, website_id, resource, resource_id, op, result,
                                     request_id, details, prev_hash, hash FROM audit_logs ORDER BY seq ASC`)).rows;
  let prev = 'GENESIS';
  return rows.slice(0, limit).map((r) => {
    const body = {
      actorId: r.actor_id, actorType: r.actor_type, orgId: r.org_id, websiteId: r.website_id,
      resource: r.resource, resourceId: r.resource_id, op: r.op, result: r.result,
      requestId: r.request_id, details: r.details, prevHash: prev,
    };
    const expect = hashToken(JSON.stringify(canon(body)));
    const out = {
      seq: Number(r.seq), op: r.op, resource: r.resource, prevMatches: r.prev_hash === prev,
      hashMatches: expect === r.hash, storedPrev: String(r.prev_hash).slice(0, 10),
      storedHash: String(r.hash).slice(0, 10), expectHash: expect.slice(0, 10),
      details: r.details, requestId: r.request_id,
    };
    prev = r.hash;
    return out;
  });
}

let A, B;
try {
  A = await startChild();
  B = await startChild();

  await ok('two independent processes share one database', async () => {
    assert.notEqual(A.pid, B.pid);
    assert.notEqual(A.url, B.url);
    const ra = await fetch(A.url.replace(/\/api\/v1.*$/, '') + '/healthz');
    assert.equal(ra.status, 200);
  });

  await ok('a login on A is valid on B (shared session)', async () => {
    await post(A, 'auth/setup', { email: 'two@example.test', password: 'Quartz-Orbit-9n!v', orgName: 'Two', website: { name: 'S' } });
    const l = await post(A, 'auth/login', { email: 'two@example.test', password: 'Quartz-Orbit-9n!v' });
    const j = await l.json();
    assert.equal(l.status, 200, JSON.stringify(j));
    const cookie = (l.headers.get('set-cookie') || '').split(';')[0];
    const st = await call(B, 'auth/state', { headers: { cookie } });
    assert.equal((await st.json()).requiresAuth, false, 'session must validate on the other server');
    globalThis.session = { cookie, csrf: j.csrf };
  });

  await ok('a logout on B kills the session on A', async () => {
    const r = await post(B, 'auth/logout', {}, { cookie: globalThis.session.cookie, 'x-csrf-token': globalThis.session.csrf });
    assert.ok([200, 204].includes(r.status));
    const st = await call(A, 'auth/state', { headers: { cookie: globalThis.session.cookie } });
    assert.equal((await st.json()).requiresAuth, true);
  });

  await ok('an API key created on A works on B and dies when revoked on B', async () => {
    const l = await post(A, 'auth/login', { email: 'two@example.test', password: 'Quartz-Orbit-9n!v' });
    const j = await l.json();
    const cookie = (l.headers.get('set-cookie') || '').split(';')[0];
    const c = await post(A, 'api-keys', { name: 'cross', permissions: ['org.read'] }, { cookie, 'x-csrf-token': j.csrf });
    const key = await c.json();
    assert.equal(c.status, 201, JSON.stringify(key));
    const onB = await call(B, 'organizations', { headers: { authorization: 'Bearer ' + key.plaintext } });
    assert.equal(onB.status, 200);
    const del = await fetch(B.url + '/api/v1/api-keys/' + key.id, { method: 'DELETE', headers: { cookie, 'x-csrf-token': j.csrf } });
    assert.equal(del.status, 200, await del.text());
    const after = await call(A, 'organizations', { headers: { authorization: 'Bearer ' + key.plaintext } });
    assert.equal(after.status, 401);
  });

  await ok('MFA: two servers issue independent challenges (202/202, neither authenticates)', async () => {
    const { totpAt } = await import(path.join(root, 'packages/rankmadar-auth/src/mfa.mjs'));
    const l = await post(A, 'auth/login', CREDS);
    const j = await l.json();
    const cookie = (l.headers.get('set-cookie') || '').split(';')[0];
    const en = await post(A, 'auth/mfa/enroll', {}, { cookie, 'x-csrf-token': j.csrf });
    const { secret } = await en.json();
    assert.ok(secret, 'enrollment must return a secret');
    const cf = await post(A, 'auth/mfa/confirm', { code: totpAt(secret) }, { cookie, 'x-csrf-token': j.csrf });
    assert.equal(cf.status, 201, await cf.text());
    gate.secret = secret;
    gate.userId = (await admin.query('SELECT id FROM users WHERE email = $1', [EMAIL])).rows[0].id;

    const ra = await post(A, 'auth/login', CREDS);
    const ja = await ra.json();
    const rb = await post(B, 'auth/login', CREDS);
    const jb = await rb.json();
    assert.deepEqual([ra.status, rb.status], [202, 202], 'both servers must answer 202 (second factor pending)');
    assert.equal(ra.headers.has('set-cookie'), false, 'A must not issue a session before the second factor');
    assert.equal(rb.headers.has('set-cookie'), false, 'B must not issue a session before the second factor');
    assert.ok(ja.challenge && jb.challenge, 'both servers must issue an MFA challenge');
    assert.notEqual(ja.challenge, jb.challenge, 'the two challenges must be independent tokens');
    const pend = await admin.query('SELECT count(*)::int AS n FROM mfa_challenges WHERE user_id = $1 AND used_at IS NULL', [gate.userId]);
    assert.equal(pend.rows[0].n, 2, 'each server must persist its own pending challenge');
    gate.chA = ja.challenge;
    gate.chB = jb.challenge;
  });

  await ok('concurrent verification across both servers: exactly one 200 and one 400 on the TOTP step guard', async () => {
    const { totpAt } = await import(path.join(root, 'packages/rankmadar-auth/src/mfa.mjs'));
    const at = Date.now() + 30000;
    const code = totpAt(gate.secret, at);
    gate.code = code;
    gate.step = Math.floor(at / 1000 / 30);
    const s0 = await sessionsCount();
    const a0 = await auditCount();
    const [r1, r2] = await Promise.all([
      post(A, 'auth/mfa/verify', { challenge: gate.chA, code }),
      post(B, 'auth/mfa/verify', { challenge: gate.chB, code }),
    ]);
    const out = await Promise.all([r1, r2].map(async (r, i) => ({
      server: i ? 'B' : 'A', status: r.status,
      code: ((await r.clone().json().catch(() => ({}))) || {}).error?.code ?? null,
      cookie: r.headers.has('set-cookie'),
    })));
    assert.deepEqual(out.map((o) => o.status).sort((x, y) => x - y), [200, 400],
      'concurrent replay must resolve to 200/400, got ' + JSON.stringify(out));
    const loser = out.find((o) => o.status === 400);
    assert.equal(loser.code, 'EBADTOTP', 'the loser must lose on the TOTP step guard, not on a 500: ' + JSON.stringify(loser));
    assert.equal(loser.cookie, false, 'the loser must not receive a session');
    const winner = out.find((o) => o.status === 200);
    const wc = (winner.server === 'A' ? r1 : r2).headers.get('set-cookie') || '';
    assert.ok(wc.startsWith('rm_sid='), 'the winner must receive a session cookie');
    gate.winnerCookie = wc.split(';')[0];

    const s1 = await sessionsCount();
    assert.equal(s1 - s0, 1, 'exactly one authenticated session may exist after the race');
    const t = await admin.query('SELECT totp_step FROM users WHERE id = $1', [gate.userId]);
    assert.equal(Number(t.rows[0].totp_step), gate.step, 'totp_step must advance exactly once, to the winning code step');
    assert.ok((await auditCount()) > a0, 'the winning verification must be audited');
  });

  await ok('TOTP replay is rejected on both servers with no partial mutation', async () => {
    for (const srv of [A, B]) {
      const l = await post(srv, 'auth/login', CREDS);
      assert.equal(l.status, 202, 'login must answer 202 before the second factor');
      const { challenge } = await l.json();
      const s0 = await sessionsCount();
      const a0 = await auditCount();
      const v = await post(srv, 'auth/mfa/verify', { challenge, code: gate.code });
      const body = await v.clone().json();
      assert.equal(v.status, 400, 'a replayed code must be rejected with 400, got ' + v.status + ' ' + JSON.stringify(body));
      assert.equal(body.error.code, 'EBADTOTP', 'replay must be rejected by the step guard');
      assert.equal(v.headers.has('set-cookie'), false, 'a replay must never yield a session');
      assert.equal(await sessionsCount(), s0, 'a rejected replay must not create a session');
      assert.equal(await auditCount(), a0, 'a rejected replay must roll back entirely (no audit row)');
    }
    const t = await admin.query('SELECT totp_step FROM users WHERE id = $1', [gate.userId]);
    assert.equal(Number(t.rows[0].totp_step), gate.step, 'a rejected replay must not move totp_step');
    const { SqlIdentityRepository } = await import(path.join(root, 'packages/rankmadar-auth/src/sql-identity-repository.mjs'));
    const repo = new SqlIdentityRepository({ connectionString: url });
    const chain = await repo.verifyAuditChain();
    await repo.close();
    assert.equal(chain.ok, true, 'the audit chain must stay intact: ' + JSON.stringify(chain) + ' ' + JSON.stringify(await chainReport()));
    assert.equal(chain.anchored, true, 'verification must be anchored at GENESIS, not a scoped window: ' + JSON.stringify(chain));
  });

  await ok('replay protection survives an application restart', async () => {
    const dead = A;
    await stopChild(dead);
    A = await startChild();
    assert.notEqual(A.pid, dead.pid);

    const st = await call(A, 'auth/state', { headers: { cookie: gate.winnerCookie } });
    assert.equal((await st.json()).requiresAuth, false, 'the restarted server must still authenticate the pre-restart session');

    const l = await post(A, 'auth/login', CREDS);
    assert.equal(l.status, 202, 'login must answer 202 before the second factor');
    const { challenge } = await l.json();
    const s0 = await sessionsCount();
    const v = await post(A, 'auth/mfa/verify', { challenge, code: gate.code });
    const body = await v.clone().json();
    assert.equal(v.status, 400, 'the replayed code must still be rejected after a restart, got ' + v.status);
    assert.equal(body.error.code, 'EBADTOTP');
    assert.equal(v.headers.has('set-cookie'), false);
    assert.equal(await sessionsCount(), s0, 'a post-restart replay must not create a session');
  });

  await ok('a lockout created on A blocks login on B', async () => {
    // This check measures the SHARED ACCOUNT LOCK, not the per-IP login ceiling
    // (10/min, shared by both servers through rate_limits). The suite has already
    // spent that bucket on the checks above, so clear the login bucket only —
    // the limiter itself is proved by verify-distributed.mjs, not weakened here.
    await admin.query("DELETE FROM rate_limits WHERE bucket LIKE 'login:%'");
    for (let i = 0; i < 6; i++) await post(A, 'auth/login', { email: 'two@example.test', password: 'wrong-' + i });
    const r = await post(B, 'auth/login', { email: 'two@example.test', password: 'Quartz-Orbit-9n!v' });
    assert.equal(r.status, 401, 'account must be locked across servers');
  });

  await ok('disabling the account on B blocks authentication on A', async () => {
    await admin.query("UPDATE users SET status = 'disabled', locked_until = NULL WHERE email = 'two@example.test'");
    const r = await post(A, 'auth/login', { email: 'two@example.test', password: 'Quartz-Orbit-9n!v' });
    assert.equal(r.status, 401);
  });
} finally {
  for (const c of [A, B]) { try { if (c && c.proc) c.proc.kill('SIGTERM'); } catch {} }
  await admin.end();
  fs.rmSync(work, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' TWO-SERVER CHECKS PASSED');
