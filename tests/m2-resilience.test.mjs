#!/usr/bin/env node
/**
 * Gate 3 (WP-D 2.4 / 2.5 / 2.6): operations acceptance against real PostgreSQL.
 *
 *   2.4  database outage  → /readyz 503 (liveness stays up) → recovery WITHOUT
 *        restarting the process once the database is reachable again.
 *   2.5  backup/restore   → snapshot of the live database, then identical row
 *        counts, identical audit digests and a verifying chain in the copy.
 *   2.6  application restart on the restored database → sessions, API keys and
 *        the TOTP replay marker all survive.
 *
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=postgres://owner… DATABASE_URL_RUNTIME=postgres://rankmadar_runtime… \
 *   RANKMADAR_MFA_KEY=… node tests/m2-resilience.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) { console.log('SKIPPED — no DATABASE_URL'); process.exit(3); }
{
  const u = new URL(url); const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|res)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}
if (!process.env.RANKMADAR_MFA_KEY) {
  // A disposable database, a single test run: derive the TOTP encryption key here
  // instead of putting a fixture key in CI config (which the secret scanner reads
  // as a leaked credential). The same value is handed to every child process.
  process.env.RANKMADAR_MFA_KEY = (await import('node:crypto')).randomBytes(32).toString('base64');
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-res-'));
const srcDb = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
const bakDb = srcDb + '_bak';
const runtimeUrl = process.env.DATABASE_URL_RUNTIME || url;
const withDb = (u, db) => { const x = new URL(u); x.pathname = '/' + db; return x.toString(); };
const bakUrl = withDb(url, bakDb);
const bakRuntimeUrl = withDb(runtimeUrl, bakDb);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };

execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
const { openStore } = await import(path.join(root, 'packages/rankmadar-store/src/index.mjs'));
const { hashPassword } = await import(path.join(root, 'packages/rankmadar-auth/src/password.mjs'));
const { totpAt } = await import(path.join(root, 'packages/rankmadar-auth/src/mfa.mjs'));
const { SqlIdentityRepository } = await import(path.join(root, 'packages/rankmadar-auth/src/sql-identity-repository.mjs'));

const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const Client = pg.Client || pg.default.Client;
let admin = new Pool({ connectionString: url, max: 2 });

for (const t of ['audit_logs', 'login_attempts', 'sessions', 'password_resets', 'invitations', 'api_keys', 'memberships', 'websites', 'organizations', 'users']) await admin.query('TRUNCATE ' + t + ' RESTART IDENTITY CASCADE');
await admin.query('DELETE FROM security_settings');
await admin.query("INSERT INTO organizations (id,name) VALUES ('org_r','Resilience')");
await admin.query("INSERT INTO websites (id,org_id,name,base_url) VALUES ('web_r','org_r','R','https://r.test')");
await admin.query("INSERT INTO users (id,email,name,password_hash,status) VALUES ('usr_r','r@resilience.test','R',$1,'active')", [hashPassword('Quartz-Orbit-9n!v')]);
await admin.query("INSERT INTO memberships (id,user_id,org_id,website_id,role) VALUES ('mem_r','usr_r','org_r','web_r','website_admin'),('mem_ro','usr_r','org_r',NULL,'platform_owner')");
await admin.query("INSERT INTO security_settings (key,value) VALUES ('bootstrap','{\"at\":null}'::jsonb)");
const store = await openStore(url);
await store.put({ id: 'page_r', websiteId: 'web_r', url: '/r-page', title: 'R title' }, { actor: 'seed' });
if (store.close) await store.close();
execFileSync('node', [path.join(root, 'scripts/apply-seo-rls.mjs')], { env: Object.assign({}, process.env, { DATABASE_URL: url }), stdio: 'ignore' });

/* ---------------- a TCP proxy in front of PostgreSQL ---------------- */
const target = new URL(url);
async function startProxy() {
  const live = new Set();
  let cutting = false;
  const srv = net.createServer((client) => {
    if (cutting) { client.destroy(); return; }
    const up = net.connect(Number(target.port || 5432), target.hostname);
    live.add(client); live.add(up);
    const drop = () => { for (const s of [client, up]) { try { s.destroy(); } catch {} live.delete(s); } };
    client.on('error', drop); up.on('error', drop);
    client.on('close', drop); up.on('close', drop);
    client.pipe(up); up.pipe(client);
  });
  await new Promise((res) => srv.listen(0, '127.0.0.1', res));
  return {
    port: srv.address().port,
    cut() { cutting = true; for (const s of [...live]) { try { s.destroy(); } catch {} } live.clear(); },
    restore() { cutting = false; },
    close: () => new Promise((res) => srv.close(res)),
  };
}
const viaProxy = (proxyPort) => {
  const u = new URL(runtimeUrl);
  return 'postgres://' + encodeURIComponent(decodeURIComponent(u.username)) + ':' + encodeURIComponent(decodeURIComponent(u.password)) + '@127.0.0.1:' + proxyPort + u.pathname;
};

const boot = (storage) => ({
  RANKMADAR_DATA: work, RANKMADAR_STORAGE: storage, RANKMADAR_IDENTITY: 'postgres', RANKMADAR_ENSURECHEMA: '0',
  RANKMADAR_MFA_KEY: process.env.RANKMADAR_MFA_KEY, RANKMADAR_MFA_KEY_ID: process.env.RANKMADAR_MFA_KEY_ID || '1',
});

function startChild(env) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(root, 'tests/helpers/http-server-child.mjs')], { env: Object.assign({}, process.env, env) });
    let out = '';
    const onData = (d) => {
      out += d;
      const line = out.split('\n').find((l) => l.trim().startsWith('{'));
      if (line) { p.stdout.off('data', onData); const j = JSON.parse(line); resolve({ proc: p, url: j.url, pid: j.pid }); }
    };
    p.stdout.on('data', onData);
    p.stderr.on('data', (d) => process.stderr.write('[child] ' + d));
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
const probe = async (srv, p) => {
  try { const r = await fetch(srv.url + p); return { status: r.status, body: await r.json().catch(() => ({})) }; }
  catch (e) { return { status: 0, body: { error: e.code || e.message } }; }   // socket refused/reset = not ready
};
const poll = async (fn, want, ms = 20000, stepMs = 500) => {
  const until = Date.now() + ms;
  let last = null;
  while (Date.now() < until) {
    last = await fn();
    if (last.status === want) return last;
    await sleep(stepMs);
  }
  throw new Error('expected ' + want + ', last probe was ' + JSON.stringify(last && last.status));
};
const digest = async (pool) => (await pool.query("SELECT md5(coalesce(string_agg(seq || '|' || prev_hash || '|' || hash, ';' ORDER BY seq), 'GENESIS')) AS d FROM audit_logs")).rows[0].d;
const counts = async (pool, db) => {
  const out = { db };
  for (const t of ['organizations', 'websites', 'users', 'memberships', 'sessions', 'api_keys', 'audit_logs']) {
    out[t] = (await pool.query('SELECT count(*)::int AS n FROM ' + t)).rows[0].n;
  }
  out.youst_pages = (await pool.query('SELECT count(*)::int AS n FROM youst_pages')).rows[0].n;
  out.youst_revisions = (await pool.query('SELECT count(*)::int AS n FROM youst_revisions')).rows[0].n;
  return out;
};
const sessionsFor = async (pool) => (await pool.query('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1', ['usr_r'])).rows[0].n;

const EMAIL = 'r@resilience.test';
const PASS = 'Quartz-Orbit-9n!v';
let A = null, B = null, proxy = null, admin2 = null;
const gate = {};
try {
  proxy = await startProxy();
  A = await startChild(boot(viaProxy(proxy.port)));

  await ok('2.4 baseline: liveness and readiness are green and a real login works', async () => {
    assert.deepEqual([(await probe(A, '/healthz')).status, (await probe(A, '/readyz')).status], [200, 200]);
    const l = await post(A, 'auth/login', { email: EMAIL, password: PASS });
    const j = await l.json();
    assert.equal(l.status, 200, JSON.stringify(j));
    gate.cookie = (l.headers.get('set-cookie') || '').split(';')[0];
    gate.csrf = j.csrf;
    const k = await post(A, 'api-keys', { name: 'resilience', permissions: ['org.read'] }, { cookie: gate.cookie, 'x-csrf-token': gate.csrf });
    const kj = await k.json();
    assert.equal(k.status, 201, JSON.stringify(kj));
    gate.key = kj.plaintext;
    assert.equal((await call(A, 'organizations', { headers: { authorization: 'Bearer ' + gate.key } })).status, 200);
  });

  await ok('2.4a database outage: /readyz reports 503 while /healthz stays 200', async () => {
    proxy.cut();
    const r = await poll(() => probe(A, '/readyz'), 503, 20000);
    assert.equal(r.body.ready, false, JSON.stringify(r.body));
    assert.equal(r.body.checks.identity, false, 'the identity probe must fail: ' + JSON.stringify(r.body));
    assert.equal((await probe(A, '/healthz')).status, 200, 'liveness must not flap with the database');
  });

  await ok('2.4b recovery without a restart: /readyz and real traffic come back by themselves', async () => {
    proxy.restore();
    await poll(() => probe(A, '/readyz'), 200, 25000);
    assert.equal(A.proc.exitCode, null, 'the server process must survive the outage (no restart, no crash)');
    const orgs = await call(A, 'organizations', { headers: { cookie: gate.cookie } });
    assert.equal(orgs.status, 200, 'the pooled connection must recover on its own');
    const st = await call(A, 'auth/state', { headers: { cookie: gate.cookie } });
    assert.equal((await st.json()).requiresAuth, false, 'the pre-outage session must still authenticate');
  });

  await ok('2.5 second factor enabled, then a snapshot of the live database is taken', async () => {
    const en = await post(A, 'auth/mfa/enroll', {}, { cookie: gate.cookie, 'x-csrf-token': gate.csrf });
    gate.secret = (await en.json()).secret;
    assert.ok(gate.secret, 'enrollment must return a secret');
    const cf = await post(A, 'auth/mfa/confirm', { code: totpAt(gate.secret) }, { cookie: gate.cookie, 'x-csrf-token': gate.csrf });
    assert.equal(cf.status, 201, 'confirming the second factor must return the recovery codes');
    assert.equal((await cf.json()).recoveryCodes.length, 10);
    // confirming revokes every session: authenticate again one step ahead of the
    // step the confirmation consumed (still inside the accepted ±1 window).
    const cur = Number((await admin.query('SELECT totp_step FROM users WHERE id = $1', ['usr_r'])).rows[0].totp_step);
    const l = await post(A, 'auth/login', { email: EMAIL, password: PASS });
    assert.equal(l.status, 202, 'a login must require the second factor now');
    const { challenge } = await l.json();
    const v = await post(A, 'auth/mfa/verify', { challenge, code: totpAt(gate.secret, (cur + 1) * 30000) });
    assert.equal(v.status, 200, 'a fresh step must authenticate');
    gate.cookie = (v.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(gate.cookie.startsWith('rm_sid='), 'the verified login must issue a session');
    gate.step = Number((await admin.query('SELECT totp_step FROM users WHERE id = $1', ['usr_r'])).rows[0].totp_step);
    assert.equal(gate.step, cur + 1, 'the verification must advance the replay marker by exactly one step');

    gate.srcCounts = await counts(admin, srcDb);
    gate.srcDigest = await digest(admin);
    const repo = new SqlIdentityRepository({ connectionString: url });
    gate.srcChain = await repo.verifyAuditChain();
    await repo.close();
    assert.equal(gate.srcChain.ok, true, JSON.stringify(gate.srcChain));
    assert.equal(gate.srcChain.anchored, true, JSON.stringify(gate.srcChain));

    await stopChild(A); A = null;
    await admin.end();                                   // a template copy needs zero clients
    const sys = new Client({ connectionString: withDb(url, 'postgres') });
    await sys.connect();
    await sys.query('DROP DATABASE IF EXISTS ' + bakDb + ' WITH (FORCE)').catch(() => {});
    await sys.query('CREATE DATABASE ' + bakDb + ' TEMPLATE ' + srcDb);
    await sys.end();
    admin = new Pool({ connectionString: url, max: 2 });
    admin2 = new Pool({ connectionString: bakUrl, max: 2 });
    const strip = (o) => { const { db, ...rest } = o; return rest; };   // the database name is the one intended difference
    assert.deepEqual(strip(await counts(admin2, bakDb)), strip(gate.srcCounts), 'the restored copy must hold identical row counts');
  });

  await ok('2.5b restore: audit digests and the chain are identical in the restored database', async () => {
    assert.equal(await digest(admin2), gate.srcDigest, 'every audit row (seq, prev_hash, hash) must be identical');
    const bak = new SqlIdentityRepository({ connectionString: bakUrl });
    const chain = await bak.verifyAuditChain();
    await bak.close();
    assert.equal(chain.ok, true, 'restored chain must verify: ' + JSON.stringify(chain));
    assert.equal(chain.anchored, true, JSON.stringify(chain));
    assert.equal(chain.length, gate.srcChain.length, 'restored chain must cover every audited row');
  });

  await ok('2.5c restore preserves tenant data, security state and the restricted runtime grants', async () => {
    const q = async (sql) => (await admin2.query(sql)).rows;
    const priv = await q("SELECT has_table_privilege('rankmadar_runtime','youst_pages','SELECT') AS sel, has_table_privilege('rankmadar_runtime','audit_logs','UPDATE') AS upd");
    assert.equal(priv[0].sel, true, 'the runtime role keeps its grants after the restore');
    assert.equal(priv[0].upd, true);
    const rls = await q("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'youst_pages'::regclass");
    assert.equal(rls[0].relrowsecurity, true, 'RLS is still enabled on the restored tables');
    assert.equal(rls[0].relforcerowsecurity, true, 'and still forced');
    const tenants = await q('SELECT w.org_id, count(p.id)::int AS pages FROM youst_pages p JOIN websites w ON w.id = p.website_id GROUP BY w.org_id ORDER BY w.org_id');
    assert.deepEqual(tenants.map((r) => [r.org_id, r.pages]), [['org_r', 1]], 'tenant ownership of the restored rows is intact');
    const sec = await q('SELECT count(*)::int AS members, (SELECT count(*)::int FROM sessions) AS sessions, (SELECT count(*)::int FROM api_keys) AS keys FROM memberships');
    assert.ok(sec[0].members >= 2 && sec[0].sessions >= 1 && sec[0].keys >= 1, JSON.stringify(sec[0]));
    const step = await q("SELECT totp_step, totp_secret IS NOT NULL AS has_secret FROM users WHERE id = 'usr_r'");
    assert.ok(Number(step[0].totp_step) > 0 && step[0].has_secret, 'the replay marker and the encrypted secret survive');
  });

  await ok('2.6 restart on the restored database: sessions and API keys survive', async () => {
    B = await startChild(boot(bakRuntimeUrl));
    const st = await call(B, 'auth/state', { headers: { cookie: gate.cookie } });
    assert.equal((await st.json()).requiresAuth, false, 'a pre-restart session must validate after the restore');
    const orgs = await call(B, 'organizations', { headers: { authorization: 'Bearer ' + gate.key } });
    assert.equal(orgs.status, 200, 'the pre-restart API key must still work');
    assert.equal((await probe(B, '/readyz')).status, 200);
  });

  await ok('2.6b restart keeps the TOTP replay marker: the consumed step stays rejected', async () => {
    const step = Number((await admin2.query('SELECT totp_step FROM users WHERE id = $1', ['usr_r'])).rows[0].totp_step);
    assert.equal(step, gate.step, 'the replay marker must be the same after backup + restart');
    const s0 = await sessionsFor(admin2);

    const l = await post(B, 'auth/login', { email: EMAIL, password: PASS });
    assert.equal(l.status, 202, 'a login must still require the second factor');
    const { challenge } = await l.json();
    const replay = await post(B, 'auth/mfa/verify', { challenge, code: totpAt(gate.secret, step * 30000) });
    const body = await replay.json();
    assert.equal(replay.status, 400, 'the consumed step must stay rejected, got ' + replay.status);
    assert.equal(body.error.code, 'EBADTOTP', JSON.stringify(body));
    assert.equal(replay.headers.has('set-cookie'), false, 'a replay must never yield a session');

    // a genuinely fresh step still authenticates — the guard is not a blanket denial.
    // Wait for the exact boundary: the stored step was advanced one ahead of the
    // confirmation, so the next accepted code is only valid after it starts.
    const waitMs = Math.max(0, (step + 1) * 30000 + 500 - Date.now());
    assert.ok(waitMs <= 70000, 'the next TOTP step must be within reach, wait=' + waitMs + 'ms');
    if (waitMs) await sleep(waitMs);
    const l2 = await post(B, 'auth/login', { email: EMAIL, password: PASS });
    assert.equal(l2.status, 202);
    const { challenge: ch2 } = await l2.json();
    const fresh = await post(B, 'auth/mfa/verify', { challenge: ch2, code: totpAt(gate.secret) });
    assert.equal(fresh.status, 200, 'a fresh step must authenticate');
    assert.equal((await sessionsFor(admin2)) - s0, 1, 'exactly one new session for one accepted verification');
  });
} finally {
  for (const c of [A, B]) { try { if (c && c.proc) c.proc.kill('SIGTERM'); } catch {} }
  try { if (proxy) await proxy.close(); } catch {}
  try { if (admin2) await admin2.end(); } catch {}
  try { await admin.end(); } catch {}
  fs.rmSync(work, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' RESILIENCE CHECKS PASSED');
