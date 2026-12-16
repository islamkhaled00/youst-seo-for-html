#!/usr/bin/env node
/**
 * MFA over HTTP against PostgreSQL (WP-C).
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=… RANKMADAR_MFA_KEY=… [DATABASE_URL_RUNTIME=…] node tests/m2-mfa-http.test.mjs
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
if (!process.env.RANKMADAR_MFA_KEY) { console.log('SKIPPED — no RANKMADAR_MFA_KEY'); process.exit(3); }
{
  const u = new URL(url); const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|mfa)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-mfa-http-'));

execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const admin = new Pool({ connectionString: url, max: 1 });
for (const t of ['mfa_challenges', 'recovery_codes', 'audit_logs', 'login_attempts', 'sessions', 'password_resets', 'invitations', 'api_keys', 'memberships', 'websites', 'organizations', 'users']) {
  await admin.query('TRUNCATE ' + t + ' RESTART IDENTITY CASCADE');
}
await admin.query('DELETE FROM security_settings');

// the SEO tables must exist before a restricted role opens them
const { openStore } = await import(path.join(root, 'packages/rankmadar-store/src/index.mjs'));
const kv = await openStore(url);
if (kv.close) await kv.close();
execFileSync('node', [path.join(root, 'scripts/apply-seo-rls.mjs')], { env: Object.assign({}, process.env, { DATABASE_URL: url }), stdio: 'ignore' });

const runtimeUrl = process.env.DATABASE_URL_RUNTIME || url;
const { startServer } = await import(path.join(root, 'server/m2.mjs'));
const srv = await startServer({ env: {
  RANKMADAR_DATA: work, RANKMADAR_STORAGE: runtimeUrl, RANKMADAR_PORT: '0', RANKMADAR_IDENTITY: 'postgres',
  RANKMADAR_ENSURECHEMA: '0', RANKMADAR_MFA_KEY: process.env.RANKMADAR_MFA_KEY,
} });

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const api = (p, o = {}) => fetch(srv.url + '/api/v1/' + p, o);
const post = (p, body, extra = {}) => api(p, { method: 'POST', body: JSON.stringify(body), headers: Object.assign({ 'content-type': 'application/json' }, extra) });
const { totpAt } = await import(path.join(root, 'packages/rankmadar-auth/src/mfa.mjs'));

let cookie = '', csrf = '', secret = '', codes = [], challenge = '';

try {
  await ok('setup + login issue a session', async () => {
    const r = await post('auth/setup', { email: 'mfahttp@example.test', password: 'Quartz-Orbit-9n!v', orgName: 'MFA HTTP', website: { name: 'S' } });
    assert.equal(r.status, 201);
    const l = await post('auth/login', { email: 'mfahttp@example.test', password: 'Quartz-Orbit-9n!v' });
    const j = await l.json();
    assert.equal(l.status, 200, JSON.stringify(j));
    cookie = (l.headers.get('set-cookie') || '').split(';')[0];
    csrf = j.csrf;
    assert.ok(cookie.startsWith('rm_sid='));
  });

  await ok('POST /auth/mfa/enroll returns a QR-compatible URI', async () => {
    const r = await post('auth/mfa/enroll', {}, { cookie, 'x-csrf-token': csrf });
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    secret = j.secret;
    assert.match(j.uri, /^otpauth:\/\/totp\//);
  });

  await ok('a wrong confirmation code over HTTP is rejected', async () => {
    const r = await post('auth/mfa/confirm', { code: '000000' }, { cookie, 'x-csrf-token': csrf });
    assert.equal(r.status, 400);
  });

  await ok('a valid confirmation enables MFA and returns recovery codes once', async () => {
    const r = await post('auth/mfa/confirm', { code: totpAt(secret) }, { cookie, 'x-csrf-token': csrf });
    const j = await r.json();
    assert.equal(r.status, 201, JSON.stringify(j));
    codes = j.recoveryCodes;
    assert.equal(codes.length, 10);
    // enabling revokes sessions
    const st = await api('auth/state', { headers: { cookie } });
    assert.equal((await st.json()).requiresAuth, true);
  });

  await ok('login now stops at the second factor (202, no cookie)', async () => {
    const r = await post('auth/login', { email: 'mfahttp@example.test', password: 'Quartz-Orbit-9n!v' });
    const j = await r.json();
    assert.equal(r.status, 202, JSON.stringify(j));
    assert.equal(j.mfaRequired, true);
    assert.equal(r.headers.get('set-cookie'), null, 'no session cookie before MFA');
    challenge = j.challenge;
  });

  await ok('a wrong TOTP over HTTP is rejected', async () => {
    const r = await post('auth/mfa/verify', { challenge, code: '111111' });
    assert.equal(r.status, 400);
  });

  await ok('a valid TOTP over HTTP completes authentication', async () => {
    const l = await post('auth/login', { email: 'mfahttp@example.test', password: 'Quartz-Orbit-9n!v' });
    const ch = (await l.json()).challenge;
    const r = await post('auth/mfa/verify', { challenge: ch, code: totpAt(secret, Date.now() + 30000) });
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    csrf = j.csrf;
    const st = await api('auth/state', { headers: { cookie } });
    assert.equal((await st.json()).requiresAuth, false);
  });

  await ok('an expired challenge is refused', async () => {
    const l = await post('auth/login', { email: 'mfahttp@example.test', password: 'Quartz-Orbit-9n!v' });
    const ch = (await l.json()).challenge;
    await admin.query("UPDATE mfa_challenges SET expires_at = now() - interval '1 second'");
    const r = await post('auth/mfa/verify', { challenge: ch, code: totpAt(secret) });
    assert.equal(r.status, 400);
  });

  await ok('a recovery code authenticates over HTTP exactly once', async () => {
    const l = await post('auth/login', { email: 'mfahttp@example.test', password: 'Quartz-Orbit-9n!v' });
    const ch = (await l.json()).challenge;
    const r = await post('auth/mfa/recovery', { challenge: ch, code: codes[0] });
    assert.equal(r.status, 200, await r.text());
    await admin.query("UPDATE mfa_challenges SET expires_at = now() - interval '1 second'");
    const l2 = await post('auth/login', { email: 'mfahttp@example.test', password: 'Quartz-Orbit-9n!v' });
    const ch2 = (await l2.json()).challenge;
    const again = await post('auth/mfa/recovery', { challenge: ch2, code: codes[0] });
    assert.equal(again.status, 400);
  });

  await ok('disabling MFA over HTTP requires the password and revokes sessions', async () => {
    // clear the replay marker (the previous step is already consumed)
    await admin.query('UPDATE users SET totp_step = NULL');
    const l = await post('auth/login', { email: 'mfahttp@example.test', password: 'Quartz-Orbit-9n!v' });
    const ch = (await l.json()).challenge;
    const v = await post('auth/mfa/verify', { challenge: ch, code: totpAt(secret) });
    assert.equal(v.status, 200, 'second factor must complete first');
    const c = (v.headers.get('set-cookie') || '').split(';')[0];
    const j = await v.json();
    const bad = await post('auth/mfa/disable', { password: 'wrong-password-1' }, { cookie: c, 'x-csrf-token': j.csrf });
    assert.equal(bad.status, 401);
    const good = await post('auth/mfa/disable', { password: 'Quartz-Orbit-9n!v' }, { cookie: c, 'x-csrf-token': j.csrf });
    assert.equal(good.status, 200);
    const st = await api('auth/state', { headers: { cookie: c } });
    assert.equal((await st.json()).requiresAuth, true);
  });

  await ok('the audit chain covers the MFA events', async () => {
    const rows = await admin.query("SELECT op FROM audit_logs WHERE op LIKE 'mfa.%' ORDER BY seq");
    const ops = rows.rows.map((r) => r.op);
    for (const want of ['mfa.enroll', 'mfa.enable', 'mfa.recovery.used', 'mfa.disable']) assert.ok(ops.includes(want), 'missing ' + want);
  });
} finally {
  srv.server.close();
  if (srv.identity.close) await srv.identity.close();
  if (srv.store.close) await srv.store.close();
  if (srv.limiter && srv.limiter.close) await srv.limiter.close();
  await admin.end();
}

fs.rmSync(work, { recursive: true, force: true });
console.log('\nALL ' + n + ' MFA-HTTP CHECKS PASSED');
