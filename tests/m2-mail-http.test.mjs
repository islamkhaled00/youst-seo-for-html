#!/usr/bin/env node
/**
 * End-to-end SMTP over HTTP: invitation + reset links arrive in Mailpit, are
 * single-use, expire, and never appear in API responses.
 *
 *   RANKMADAR_TEST_DB=1 DATABASE_URL=… RANKMADAR_SMTP_URL=smtp://127.0.0.1:1025 \
 *   RANKMADAR_PUBLIC_URL=https://app.example.com MAILPIT_URL=http://127.0.0.1:8025 \
 *   node tests/m2-mail-http.test.mjs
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
  if (!(['127.0.0.1', 'localhost', '::1', 'postgres', 'db'].includes(u.hostname) && process.env.RANKMADAR_TEST_DB === '1' && /(^|_)(test|ci|tmp|scratch|mail)($|_)/i.test(db))) {
    console.log('REFUSED — needs RANKMADAR_TEST_DB=1 and a disposable database'); process.exit(3);
  }
}
const mailpit = process.env.MAILPIT_URL || 'http://127.0.0.1:8025';
process.env.RANKMADAR_PUBLIC_URL = process.env.RANKMADAR_PUBLIC_URL || 'https://app.example.com';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-mail-http-'));

execFileSync('node', [path.join(root, 'packages/rankmadar-auth/src/migrate.mjs'), '--url', url], { stdio: 'ignore' });
const { openStore } = await import(path.join(root, 'packages/rankmadar-store/src/index.mjs'));
const kv = await openStore(url); if (kv.close) await kv.close();

const pg = await import('pg');
const Pool = pg.Pool || pg.default.Pool;
const admin = new Pool({ connectionString: url, max: 1 });
for (const t of ['audit_logs', 'login_attempts', 'sessions', 'password_resets', 'invitations', 'api_keys', 'memberships', 'websites', 'organizations', 'users']) await admin.query('TRUNCATE ' + t + ' RESTART IDENTITY CASCADE');

const { startServer } = await import(path.join(root, 'server/m2.mjs'));
const srv = await startServer({ env: {
  RANKMADAR_DATA: work, RANKMADAR_STORAGE: process.env.DATABASE_URL_RUNTIME || url, RANKMADAR_PORT: '0',
  RANKMADAR_IDENTITY: 'postgres', RANKMADAR_ENSURECHEMA: '0',
  RANKMADAR_SMTP_URL: process.env.RANKMADAR_SMTP_URL, RANKMADAR_PUBLIC_URL: process.env.RANKMADAR_PUBLIC_URL,
  RANKMADAR_MAIL_FROM: 'RankMadar SEO <no-reply@rankmadar.test>',
} });

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const api = (p2, o = {}) => fetch(srv.url + '/api/v1/' + p2, o);
const post = (p2, body, extra = {}) => api(p2, { method: 'POST', body: JSON.stringify(body), headers: Object.assign({ 'content-type': 'application/json' }, extra) });
const clear = () => fetch(mailpit + '/api/v1/messages', { method: 'DELETE' });
const messages = async () => (await (await fetch(mailpit + '/api/v1/messages?limit=50')).json()).messages || [];
const full = async (id) => (await fetch(mailpit + '/api/v1/message/' + id)).json();
const waitMail = async (to) => {
  for (let i = 0; i < 30; i++) {
    const m = (await messages()).find((x) => x.To.some((t) => t.Address === to));
    if (m) return m;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('no mail for ' + to);
};
const tokenFrom = (html) => {
  const m = /[?&]token=([A-Za-z0-9_\-%.]+)/.exec(html);
  return m ? decodeURIComponent(m[1]) : null;
};

let cookie = '', csrf = '';
try {
  await ok('setup + login', async () => {
    await post('auth/setup', { email: 'owner@mail.test', password: 'Quartz-Orbit-9n!v', orgName: 'Mail', website: { name: 'S' } });
    const l = await post('auth/login', { email: 'owner@mail.test', password: 'Quartz-Orbit-9n!v' });
    const j = await l.json();
    cookie = (l.headers.get('set-cookie') || '').split(';')[0];
    csrf = j.csrf;
  });

  let invToken;
  await ok('an HTTP invitation actually delivers mail and hides the token', async () => {
    await clear();
    const r = await post('auth/invite', { email: 'invitee@mail.test', role: 'viewer' }, { cookie, 'x-csrf-token': csrf });
    const j = await r.json();
    assert.equal(r.status, 201, JSON.stringify(j));
    assert.equal(j.delivery, 'email');
    assert.ok(!('token' in j) && !('devToken' in j), 'API must not return the token');
    const m = await waitMail('invitee@mail.test');
    const html = (await full(m.ID)).HTML;
    invToken = tokenFrom(html);
    assert.ok(invToken, 'email must contain the invitation link');
    assert.match(html, /app\.example\.com\/accept-invite/);
  });

  await ok('the emailed invitation works once', async () => {
    const r = await post('auth/accept-invite', { token: invToken, password: 'Vermilion-Orbit-4k!q' });
    assert.equal(r.status, 201, await r.text());
    const again = await post('auth/accept-invite', { token: invToken, password: 'Vermilion-Orbit-4k!q' });
    assert.equal(again.status, 400);
  });

  await ok('an expired invitation is rejected', async () => {
    await post('auth/invite', { email: 'late@mail.test', role: 'viewer' }, { cookie, 'x-csrf-token': csrf });
    const m = await waitMail('late@mail.test');
    const tok = tokenFrom((await full(m.ID)).HTML);
    await admin.query("UPDATE invitations SET expires_at = now() - interval '1 minute'");
    const r = await post('auth/accept-invite', { token: tok, password: 'Vermilion-Orbit-4k!q' });
    assert.equal(r.status, 400);
  });

  let resetToken;
  await ok('a reset request delivers mail and never leaks the token', async () => {
    await clear();
    const r = await post('auth/reset-request', { email: 'owner@mail.test', lang: 'en' });
    const j = await r.json();
    assert.equal(j.sent, true);
    assert.ok(!('token' in j), 'reset token must not be returned');
    const m = await waitMail('owner@mail.test');
    resetToken = tokenFrom((await full(m.ID)).HTML);
    assert.ok(resetToken);
  });

  await ok('an unknown account gets the same response and no email', async () => {
    await clear();
    const r = await post('auth/reset-request', { email: 'ghost@mail.test' });
    const j = await r.json();
    assert.deepEqual(Object.keys(j).sort(), ['delivery', 'sent']);
    assert.equal(j.sent, true);
    const msgs = await messages();
    assert.equal(msgs.filter((m) => m.To.some((t) => t.Address === 'ghost@mail.test')).length, 0);
  });

  await ok('the emailed reset link resets the password once', async () => {
    const r = await post('auth/reset-consume', { token: resetToken, password: 'Cobalt-Pebble-7r!w' });
    assert.equal(r.status, 200, await r.text());
    const again = await post('auth/reset-consume', { token: resetToken, password: 'Cobalt-Pebble-7r!w' });
    assert.equal(again.status, 400);
  });

  await ok('the old password no longer works and sessions are revoked', async () => {
    const st = await api('auth/state', { headers: { cookie } });
    assert.equal((await st.json()).requiresAuth, true);
    const old = await post('auth/login', { email: 'owner@mail.test', password: 'Quartz-Orbit-9n!v' });
    assert.equal(old.status, 401);
    const fresh = await post('auth/login', { email: 'owner@mail.test', password: 'Cobalt-Pebble-7r!w' });
    assert.equal(fresh.status, 200);
  });
} finally {
  srv.server.close();
  if (srv.identity.close) await srv.identity.close();
  if (srv.store.close) await srv.store.close();
  if (srv.limiter && srv.limiter.close) await srv.limiter.close();
  await admin.end();
}
fs.rmSync(work, { recursive: true, force: true });
console.log('\nALL ' + n + ' MAIL-HTTP CHECKS PASSED');
