#!/usr/bin/env node
/**
 * WP-D: two INDEPENDENT server processes, one PostgreSQL database, restricted role.
 *   YOUST_TEST_DB=1 DATABASE_URL=postgres://owner… DATABASE_URL_RUNTIME=postgres://youst_runtime… \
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
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.YOUST_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|two|dist)($|_)/i.test(db))) {
    console.log('REFUSED — needs YOUST_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'youst-two-'));

execFileSync('node', [path.join(root, 'packages/youst-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
const { openStore } = await import(path.join(root, 'packages/youst-store/src/index.mjs'));
const kv = await openStore(url); if (kv.close) await kv.close();
execFileSync('node', [path.join(root, 'scripts/apply-seo-rls.mjs')], { env: Object.assign({}, process.env, { DATABASE_URL: url }), stdio: 'ignore' });

const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const admin = new Pool({ connectionString: url, max: 2 });
for (const t of ['audit_logs', 'login_attempts', 'sessions', 'password_resets', 'invitations', 'api_keys', 'memberships', 'websites', 'organizations', 'users']) await admin.query('TRUNCATE ' + t + ' RESTART IDENTITY CASCADE');
await admin.query('DELETE FROM security_settings');

const runtime = process.env.DATABASE_URL_RUNTIME || url;
const boot = { YOUST_DATA: work, YOUST_STORAGE: runtime, YOUST_IDENTITY: 'postgres', YOUST_ENSURECHEMA: '0', YOUST_MFA_KEY: process.env.YOUST_MFA_KEY || '' };

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

function startChild() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(root, 'tests/helpers/http-server-child.mjs')], { env: Object.assign({}, process.env, boot) });
    let out = '';
    let ready = false;
    const onData = (d) => {
      out += d;
      if (ready) return;                                  // already resolved: keep a sink so the child never blocks
      const line = out.split('\n').find((l) => l.trim().startsWith('{'));
      if (line) {
        ready = true;
        const j = JSON.parse(line);
        resolve({ proc: p, url: j.url, pid: j.pid });
      }
    };
    p.stdout.on('data', (d) => {                          // DIAG (temporary): forward child stdout to the job log
      if (ready && process.env.YOUST_DIAG === '1') for (const l of String(d).split('\n')) if (l.trim()) console.log('[out' + p.pid + '] ' + l);
      onData(d);
    });
    p.stderr.on('data', (d) => { process.stderr.write('[child] ' + d); });
    p.on('exit', (c) => reject(new Error('child exited ' + c + ' :: ' + out.slice(0, 300))));
    setTimeout(() => reject(new Error('child start timeout')), 30000);
  });
}
const call = (srv, p, o = {}) => fetch(srv.url + '/api/v1/' + p, o);
const post = (srv, p, body, extra = {}) => call(srv, p, { method: 'POST', body: JSON.stringify(body), headers: Object.assign({ 'content-type': 'application/json' }, extra) });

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

  await ok('concurrent TOTP replay across both servers: exactly one wins', async () => {
    const { totpAt } = await import(path.join(root, 'packages/youst-auth/src/mfa.mjs'));
    const l = await post(A, 'auth/login', { email: 'two@example.test', password: 'Quartz-Orbit-9n!v' });
    const j = await l.json();
    const cookie = (l.headers.get('set-cookie') || '').split(';')[0];
    const en = await post(A, 'auth/mfa/enroll', {}, { cookie, 'x-csrf-token': j.csrf });
    const { secret } = await en.json();
    assert.ok(secret, 'enrollment must return a secret');
    const cf = await post(A, 'auth/mfa/confirm', { code: totpAt(secret) }, { cookie, 'x-csrf-token': j.csrf });
    assert.equal(cf.status, 201, await cf.text());

    const mfaRow = await admin.query("SELECT totp_enabled, totp_secret IS NOT NULL AS has_secret, totp_step FROM users WHERE email='two@example.test'");
    console.log('DIAG mfa', JSON.stringify(mfaRow.rows[0]));
    const ra = await post(A, 'auth/login', { email: 'two@example.test', password: 'Quartz-Orbit-9n!v' });
    const ja = await ra.json();
    console.log('DIAG loginA', JSON.stringify({ status: ra.status, mfa: !!ja.mfaRequired, code: ja.error && ja.error.code, cookie: !!(ra.headers.get('set-cookie')) }));
    const rb = await post(B, 'auth/login', { email: 'two@example.test', password: 'Quartz-Orbit-9n!v' });
    const jb = await rb.json();
    console.log('DIAG loginB', JSON.stringify({ status: rb.status, mfa: !!jb.mfaRequired, code: jb.error && jb.error.code, cookie: !!(rb.headers.get('set-cookie')) }));
    const chA = ja.challenge;
    const chB = jb.challenge;
    assert.ok(chA && chB, 'both servers must issue an MFA challenge');

    const code = totpAt(secret, Date.now() + 30000);
    const [r1, r2] = await Promise.all([
      post(A, 'auth/mfa/verify', { challenge: chA, code }),
      post(B, 'auth/mfa/verify', { challenge: chB, code }),
    ]);
    // DIAG (temporary): both HTTP outcomes, translated code, cookie presence, server pid.
    const d = await Promise.all([r1, r2].map(async (r, i) => ({
      server: i ? 'B' : 'A',
      status: r.status,
      code: (await r.clone().json().catch(() => ({}))).error?.code ?? null,
      cookie: r.headers.has('set-cookie'),
    })));
    console.log('DIAG loser', JSON.stringify(d));
    const okCount = [r1, r2].filter((r) => r.status === 200).length;
    const badCount = [r1, r2].filter((r) => r.status === 400).length;
    assert.deepEqual([okCount, badCount], [1, 1], 'got ' + r1.status + '/' + r2.status);
    const winner = r1.status === 200 ? r1 : r2;
    const wc = (winner.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(wc.startsWith('yse_sid='), 'the winner must receive a session');
  });

  await ok('a lockout created on A blocks login on B', async () => {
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
