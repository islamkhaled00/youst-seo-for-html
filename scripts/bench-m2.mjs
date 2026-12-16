#!/usr/bin/env node
/**
 * Gate 4 (WP-E): latency evidence for the hot paths, against real PostgreSQL.
 *
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=postgres://owner… DATABASE_URL_RUNTIME=postgres://rankmadar_runtime… \
 *   node scripts/bench-m2.mjs
 *
 * Prints p50/p95/p99 per path and fails only on a pathological ceiling, so a
 * slow runner cannot turn a measurement into a false green or a flaky red.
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
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|bench)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-bench-'));
const runtimeUrl = process.env.DATABASE_URL_RUNTIME || url;
const SIZE_LIST = String(process.env.RANKMADAR_BENCH_SIZES || '100,1000,10000').split(',').map((x) => Number(x.trim())).filter((x) => x > 0);

execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
const { openStore } = await import(path.join(root, 'packages/rankmadar-store/src/index.mjs'));
const { hashPassword } = await import(path.join(root, 'packages/rankmadar-auth/src/password.mjs'));
const { totpAt } = await import(path.join(root, 'packages/rankmadar-auth/src/mfa.mjs'));

const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const admin = new Pool({ connectionString: url, max: 2 });
for (const t of ['audit_logs', 'login_attempts', 'sessions', 'password_resets', 'invitations', 'api_keys', 'memberships', 'websites', 'organizations', 'users']) await admin.query('TRUNCATE ' + t + ' RESTART IDENTITY CASCADE');
await admin.query('DELETE FROM security_settings');
await admin.query("INSERT INTO organizations (id,name) VALUES ('org_b','Bench')");
await admin.query("INSERT INTO websites (id,org_id,name,base_url) VALUES ('web_b','org_b','B','https://b.test')");
await admin.query("INSERT INTO users (id,email,name,password_hash,status) VALUES ('usr_b','bench@rankmadar.test','B',$1,'active')", [hashPassword('Quartz-Orbit-9n!v')]);
await admin.query("INSERT INTO memberships (id,user_id,org_id,website_id,role) VALUES ('mem_b','usr_b','org_b','web_b','website_admin'),('mem_bo','usr_b','org_b',NULL,'platform_owner')");
await admin.query("INSERT INTO security_settings (key,value) VALUES ('bootstrap','{\"at\":null}'::jsonb)");
const store = await openStore(url);
if (store.close) await store.close();          // schema only; rows are seeded per dataset size below
execFileSync('node', [path.join(root, 'scripts/apply-seo-rls.mjs')], { env: Object.assign({}, process.env, { DATABASE_URL: url }), stdio: 'ignore' });

if (!process.env.RANKMADAR_MFA_KEY) process.env.RANKMADAR_MFA_KEY = (await import('node:crypto')).randomBytes(32).toString('base64');
const boot = {
  RANKMADAR_DATA: work, RANKMADAR_STORAGE: runtimeUrl, RANKMADAR_IDENTITY: 'postgres', RANKMADAR_ENSURECHEMA: '0',
  RANKMADAR_MFA_KEY: process.env.RANKMADAR_MFA_KEY, RANKMADAR_MFA_KEY_ID: process.env.RANKMADAR_MFA_KEY_ID || '1',
};
let srv = null;
const startChild = () => new Promise((resolve, reject) => {
  const p = spawn(process.execPath, [path.join(root, 'tests/helpers/http-server-child.mjs')], { env: Object.assign({}, process.env, boot) });
  let out = '';
  const onData = (d) => {
    out += d;
    const line = out.split('\n').find((l) => l.trim().startsWith('{'));
    if (line) { p.stdout.off('data', onData); const j = JSON.parse(line); resolve({ proc: p, url: j.url }); }
  };
  p.stdout.on('data', onData);
  p.stderr.on('data', (d) => process.stderr.write('[child] ' + d));
  p.on('exit', (c) => reject(new Error('child exited ' + c + ' :: ' + out.slice(0, 200))));
  setTimeout(() => reject(new Error('child start timeout')), 30000);
});
const stopChild = (c) => new Promise((res) => { const t = setTimeout(res, 10000); c.proc.once('exit', () => { clearTimeout(t); res(); }); try { c.proc.kill('SIGTERM'); } catch { clearTimeout(t); res(); } });

const pct = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
const rows = [];
async function measure(name, n, fn, ceilingMs, pre) {
  for (let i = 0; i < 3; i++) { if (pre) await pre(); await fn(); }   // warmup, not measured
  const t = [];
  for (let i = 0; i < n; i++) {
    if (pre) await pre();                                     // setup outside the measured window
    const t0 = performance.now();
    await fn();
    t.push(performance.now() - t0);
  }
  t.sort((a, b) => a - b);
  const m = /^\[(\d+) pages\] (.*)$/.exec(name);
  const row = { dataset: m ? m[1] : 'small', path: m ? m[2] : name, n, p50: pct(t, 0.5), p95: pct(t, 0.95), p99: pct(t, 0.99), max: t[t.length - 1] };
  rows.push(row);
  console.log('·', name.padEnd(44), 'n=' + String(n).padStart(3), 'p50=' + row.p50.toFixed(1) + 'ms', 'p95=' + row.p95.toFixed(1) + 'ms', 'p99=' + row.p99.toFixed(1) + 'ms');
  assert.ok(row.p99 <= ceilingMs, name + ' p99 ' + row.p99.toFixed(1) + 'ms exceeds the ' + ceilingMs + 'ms ceiling');
  return row;
}

const call = (p, o = {}) => fetch(srv.url + '/api/v1/' + p, o);
const post = (p, body, extra = {}) => call(p, { method: 'POST', body: JSON.stringify(body), headers: Object.assign({ 'content-type': 'application/json' }, extra) });
const timed = async (p, o) => { const r = await call(p, o); await r.arrayBuffer(); return r; };
const clearBucket = (b) => admin.query('DELETE FROM rate_limits WHERE bucket LIKE $1', [b + ':%']);

const seedPages = async (n) => {
  await admin.query('DELETE FROM youst_pages');
  await admin.query(
    `INSERT INTO youst_pages (id, website_id, content_type, url, version, record)
     SELECT 'page_' || i, 'web_b', 'page', '/p/' || i, 1,
            jsonb_build_object('id', 'page_' || i, 'websiteId', 'web_b', 'url', '/p/' || i,
                               'title', 'Page ' || i, 'contentType', 'page', 'version', 1)
       FROM generate_series(0, $1::int - 1) AS i`, [n]);
  const c = await admin.query('SELECT count(*)::int AS n FROM youst_pages');
  assert.equal(c.rows[0].n, n, 'seeding must produce exactly ' + n + ' pages');
};

try {
  srv = await startChild();
  const EMAIL = 'bench@rankmadar.test', PASS = 'Quartz-Orbit-9n!v';

  await measure('login (scrypt + audit)', 30, async () => { await clearBucket('login'); const r = await post('auth/login', { email: EMAIL, password: PASS }); await r.arrayBuffer(); }, 5000);

  const l = await post('auth/login', { email: EMAIL, password: PASS });
  const lj = await l.json();
  const cookie = (l.headers.get('set-cookie') || '').split(';')[0];
  const csrf = lj.csrf;

  await measure('session validate (/auth/state)', 150, () => timed('auth/state', { headers: { cookie } }), 1000);

  const en = await post('auth/mfa/enroll', {}, { cookie, 'x-csrf-token': csrf });
  const { secret } = await en.json();
  const cf = await post('auth/mfa/confirm', { code: totpAt(secret) }, { cookie, 'x-csrf-token': csrf });
  assert.equal(cf.status, 201, 'MFA must be enabled for the verify measurement');

  const mfa = { challenge: null };
  const freshChallenge = async () => {
    await clearBucket('login'); await clearBucket('mfa');
    const lg = await post('auth/login', { email: EMAIL, password: PASS });
    const { challenge } = await lg.json();
    mfa.challenge = challenge;
  };
  await measure('mfa verify (wrong code: decrypt + HMAC + queries)', 30, async () => {
    const r = await post('auth/mfa/verify', { challenge: mfa.challenge, code: '000000' });
    await r.arrayBuffer();
    assert.ok([400, 429].includes(r.status), 'the probe must be rejected, got ' + r.status);
  }, 5000, freshChallenge);

  for (const size of SIZE_LIST) {
    await seedPages(size);
    await measure('[' + size + ' pages] list 50', 100, () => timed('websites/web_b/pages?limit=50', { headers: { cookie } }), 2000);
    await measure('[' + size + ' pages] list 200', 50, () => timed('websites/web_b/pages?limit=200', { headers: { cookie } }), 3000);
    await measure('[' + size + ' pages] get by id', 100, () => timed('websites/web_b/pages/page_' + Math.floor(size / 2), { headers: { cookie } }), 1000);
  }

  console.log('\n| dataset | path | n | p50 | p95 | p99 | max |');
  console.log('|---|---|---|---|---|---|---|');
  for (const r of rows) console.log('| ' + (r.dataset || '-') + ' | ' + r.path + ' | ' + r.n + ' | ' + r.p50.toFixed(1) + 'ms | ' + r.p95.toFixed(1) + 'ms | ' + r.p99.toFixed(1) + 'ms | ' + r.max.toFixed(1) + 'ms |');
  console.log('\nALL LATENCY MEASUREMENTS COMPLETED (' + rows.length + ' rows, datasets ' + SIZE_LIST.join('/') + ')');
} finally {
  try { if (srv) await stopChild(srv); } catch {}
  await admin.end();
  fs.rmSync(work, { recursive: true, force: true });
}
