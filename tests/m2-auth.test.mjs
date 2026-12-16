import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IdentityStore } from '../packages/rankmadar-auth/src/identity-store.mjs';
import { hashPassword, verifyPassword, checkPasswordPolicy, needsRehash } from '../packages/rankmadar-auth/src/password.mjs';
import { can, authorize, ROLES } from '../packages/rankmadar-auth/src/permissions.mjs';
import { RateLimiter } from '../packages/rankmadar-auth/src/rate-limit.mjs';
import { isSafeUrl, sanitizeHtml, safeJsonForScript, escapeHtml } from '../packages/rankmadar-auth/src/sanitize.mjs';
import { parseApiKey } from '../packages/rankmadar-auth/src/tokens.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const rejects = async (p, code, label) => {
  try { await p; } catch (e) { assert.equal(e.code, code, label + ' → ' + e.code); return e; }
  throw new Error(label + ' should have failed');
};
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-auth-'));
const PASS = 'Correct-Horse-Battery-9';

/* ---------------- passwords ---------------- */
await ok('passwords are scrypt-hashed, never stored in clear', async () => {
  const h = hashPassword(PASS);
  assert.ok(h.startsWith('scrypt$'));
  assert.ok(!h.includes(PASS));
  assert.equal(verifyPassword(PASS, h), true);
  assert.equal(verifyPassword(PASS + 'x', h), false);
  assert.equal(verifyPassword('', h), false);
  assert.equal(verifyPassword(PASS, 'garbage'), false);
  assert.equal(needsRehash(h), false);
});

await ok('password policy rejects weak secrets', async () => {
  assert.equal(checkPasswordPolicy('short').ok, false);
  assert.equal(checkPasswordPolicy('aaaaaaaaaaaaaa').ok, false);
  assert.equal(checkPasswordPolicy('password123456', { email: 'a@b.c' }).ok, false);
  assert.equal(checkPasswordPolicy(PASS, { email: 'a@b.c' }).ok, true);
});

/* ---------------- RBAC ---------------- */
await ok('roles are deny-by-default and scoped to the website', async () => {
  assert.equal(can('viewer', 'metadata.read'), true);
  assert.equal(can('viewer', 'metadata.edit'), false);
  assert.equal(can('seo_analyst', 'metadata.edit'), false);
  assert.equal(can('seo_analyst', 'metadata.publish'), false);
  assert.equal(can('content_editor', 'metadata.edit'), true);
  assert.equal(can('content_editor', 'metadata.publish'), false);
  assert.equal(can('content_editor', 'security.manage'), false);
  assert.equal(can('website_admin', 'metadata.publish'), true);
  assert.equal(can('website_admin', 'role.manage'), false);
  assert.equal(can('nonsense', 'metadata.read'), false);
  assert.equal(can('viewer', 'made.up'), false);

  const ms = [{ role: 'seo_manager', orgId: 'o1', websiteId: 'w1' }];
  assert.equal(authorize({ memberships: ms, websiteId: 'w1', permission: 'metadata.edit' }).ok, true);
  assert.equal(authorize({ memberships: ms, websiteId: 'w2', permission: 'metadata.edit' }).ok, false, 'cross-website must fail');
  assert.equal(authorize({ memberships: [], websiteId: 'w1', permission: 'metadata.read' }).ok, false);
  const owner = [{ role: 'platform_owner', orgId: 'o1' }];
  const r = authorize({ memberships: owner, websiteId: 'w9', permission: 'metadata.edit' });
  assert.equal(r.ok, true); assert.equal(r.crossTenant, true);
});

/* ---------------- identity lifecycle ---------------- */
const store = await IdentityStore.open({ dir: dir() });
let owner, org, site, session;

await ok('first-run bootstrap creates owner + org + website, and refuses a second run', async () => {
  const r = await store.bootstrap({ email: 'owner@test.local', password: PASS, name: 'المالك', orgName: 'منظمة أ', website: { name: 'موقع أ', baseUrl: 'https://a.test', root: '/tmp/a' } });
  owner = r.user; org = r.org; site = r.site;
  assert.ok(owner.id && org.id && site.id);
  await rejects(store.bootstrap({ email: 'x@y.z', password: PASS, orgName: 'أخرى' }), 'EALREADY', 'second bootstrap');
});

await ok('no plaintext password is persisted', async () => {
  const raw = fs.readFileSync(path.join(store.dir, 'rankmadar-identity.json'), 'utf8');
  assert.equal(raw.includes(PASS), false, 'store must not contain the password');
  assert.ok(raw.includes('scrypt$'));
});

await ok('login issues a session; wrong password fails and is audited', async () => {
  await rejects(store.login({ email: 'owner@test.local', password: 'nope-nope-nope' }), 'EBADCREDENTIALS', 'bad password');
  const r = await store.login({ email: 'owner@test.local', password: PASS, ip: '127.0.0.1', ua: 'test' });
  session = r.session;
  assert.ok(session.token);
  assert.ok(store.state.audit.some((e) => e.op === 'auth.login' && String(e.result).startsWith('fail')));
});

await ok('session validation returns the user and slides the idle window', async () => {
  const v = store.validateSession(session.token);
  assert.equal(v.user.id, owner.id);
  assert.ok(new Date(v.session.idleExpiresAt) > new Date());
  assert.equal(store.validateSession('not-a-token'), null);
});

await ok('expired, revoked and disabled-user sessions are rejected', async () => {
  const s = store.state.sessions.find((x) => x.id === session.id);
  const keep = s.idleExpiresAt;
  s.idleExpiresAt = new Date(Date.now() - 1000).toISOString();
  assert.equal(store.validateSession(session.token), null, 'idle expiry');
  s.idleExpiresAt = keep;

  const r2 = await store.login({ email: 'owner@test.local', password: PASS });
  await store.logout({ token: r2.session.token, actorId: owner.id });
  assert.equal(store.validateSession(r2.session.token), null, 'logout revokes');

  const r3 = await store.login({ email: 'owner@test.local', password: PASS });
  await store.setStatus({ userId: owner.id, status: 'disabled', actorId: owner.id });
  assert.equal(store.validateSession(r3.session.token), null, 'disabled account');
  await store.setStatus({ userId: owner.id, status: 'active', actorId: owner.id });
});

await ok('logout-all revokes every session for the user', async () => {
  await store.login({ email: 'owner@test.local', password: PASS });
  const before = store.listSessions(owner.id).length;
  assert.ok(before >= 1);
  store.revokeAllSessions(owner.id, owner.id, 'test');
  assert.equal(store.listSessions(owner.id).length, 0);
});

await ok('lockout after repeated failures, and it clears on success', async () => {
  const u = store.userById(owner.id);
  for (let i = 0; i < store.settings.loginMaxAttempts; i++) {
    try { await store.login({ email: 'owner@test.local', password: 'wrong-' + i }); } catch {}
  }
  assert.ok(u.lockedUntil, 'account should be locked');
  const r = store.login({ email: 'owner@test.local', password: PASS });
  await rejects(r, 'EBADCREDENTIALS', 'locked account');
  u.lockedUntil = null;               // simulate expiry of the lock window
  const okLogin = await store.login({ email: 'owner@test.local', password: PASS });
  assert.ok(okLogin.session.token);
  assert.equal(store.userById(owner.id).failed, 0);
});

await ok('invites are single-use and expire', async () => {
  const { token } = await store.invite({ email: 'editor@test.local', orgId: org.id, websiteId: site.id, role: 'content_editor', actorId: owner.id });
  const u = await store.acceptInvite({ token, password: PASS });
  assert.equal(u.email, 'editor@test.local');
  await rejects(store.acceptInvite({ token, password: PASS }), 'EINVITE', 'reused invite');

  const { token: t2 } = await store.invite({ email: 'late@test.local', orgId: org.id, role: 'viewer', actorId: owner.id });
  const inv = store.state.invites.find((i) => i.email === 'late@test.local');
  inv.expiresAt = new Date(Date.now() - 1000).toISOString();
  await rejects(store.acceptInvite({ token: t2, password: PASS }), 'EEXPIRED', 'expired invite');
});

await ok('password reset tokens are single-use and expire', async () => {
  const r = await store.requestPasswordReset({ email: 'editor@test.local' });
  assert.ok(r.token);
  await store.consumeReset({ token: r.token, password: 'Another-Strong-Pass-1' });
  await rejects(store.consumeReset({ token: r.token, password: 'Another-Strong-Pass-2' }), 'ERESET', 'reused reset');

  const r2 = await store.requestPasswordReset({ email: 'editor@test.local' });
  const rec = store.state.resets.find((x) => x.tokenHash && !x.usedAt);
  rec.expiresAt = new Date(Date.now() - 1000).toISOString();
  await rejects(store.consumeReset({ token: r2.token, password: 'Another-Strong-Pass-3' }), 'EEXPIRED', 'expired reset');

  // unknown email behaves identically (no user enumeration)
  const ghost = await store.requestPasswordReset({ email: 'ghost@test.local' });
  assert.equal(ghost.sent, true);
  assert.equal(ghost.token, undefined);
});

await ok('changing a password requires the current one', async () => {
  await rejects(store.changePassword({ userId: owner.id, current: 'wrong', next: 'Brand-New-Password-77', actorId: owner.id }), 'EBADCREDENTIALS', 'wrong current');
  await store.changePassword({ userId: owner.id, current: PASS, next: 'Brand-New-Password-77', actorId: owner.id });
  await store.login({ email: 'owner@test.local', password: 'Brand-New-Password-77' });
});

/* ---------------- API keys ---------------- */
let keyId, keyPlain;
await ok('API keys: create shows plaintext once, verify, revoke, rotate', async () => {
  const k = await store.createApiKey({ orgId: org.id, websiteId: site.id, name: 'CI', permissions: ['metadata.read'], actorId: owner.id });
  keyId = k.id; keyPlain = k.plaintext;
  assert.ok(keyPlain.startsWith('ysty_'));
  assert.ok(parseApiKey(keyPlain));
  assert.ok(store.verifyApiKey(keyPlain).key.permissions.includes('metadata.read'));
  assert.equal(store.verifyApiKey('ysty_000000000000_abc'), null);

  const rotated = await store.rotateApiKey({ id: keyId, actorId: owner.id });
  assert.notEqual(rotated.plaintext, keyPlain);
  assert.equal(store.verifyApiKey(keyPlain), null, 'old secret must die on rotation');
  assert.ok(store.verifyApiKey(rotated.plaintext));

  await store.revokeApiKey({ id: keyId, actorId: owner.id });
  assert.equal(store.verifyApiKey(rotated.plaintext), null, 'revoked key must be invalid');
});

await ok('API keys respect expiry and IP allow-lists', async () => {
  const k = await store.createApiKey({ orgId: org.id, name: 'exp', permissions: ['metadata.read'], expiresInMs: -1000, actorId: owner.id });
  assert.equal(store.verifyApiKey(k.plaintext), null, 'expired key');
  const k2 = await store.createApiKey({ orgId: org.id, name: 'ip', permissions: ['metadata.read'], ipAllow: ['10.0.0.1'], actorId: owner.id });
  assert.equal(store.verifyApiKey(k2.plaintext, { ip: '10.0.0.2' }), null, 'wrong ip');
  assert.ok(store.verifyApiKey(k2.plaintext, { ip: '10.0.0.1' }));
});

/* ---------------- audit ---------------- */
await ok('audit log is hash-chained and tampering is detectable', async () => {
  const before = store.verifyAuditChain();
  assert.equal(before.ok, true);
  assert.ok(before.length > 5);
  store.state.audit[1].op = 'tampered';
  assert.equal(store.verifyAuditChain().ok, false);
});

/* ---------------- rate limit ---------------- */
await ok('rate limiter blocks above the limit and reports retry-after', async () => {
  const rl = new RateLimiter();
  let last;
  for (let i = 0; i < 4; i++) last = rl.hit('ip:1', 3);
  assert.equal(last.ok, false);
  assert.ok(last.retryAfterSec >= 1);
  assert.equal(rl.hit('ip:2', 3).ok, true, 'buckets are independent');
});

/* ---------------- output encoding ---------------- */
await ok('dangerous URLs are rejected, JSON-LD cannot close its script tag', async () => {
  assert.equal(isSafeUrl('javascript:alert(1)'), false);
  assert.equal(isSafeUrl('data:text/html,<script>'), false);
  assert.equal(isSafeUrl('https://ok.test/a'), true);
  assert.equal(isSafeUrl('/relative/path'), true);
  const js = safeJsonForScript({ name: '</script><img onerror=alert(1)>' });
  assert.equal(js.includes('</script>'), false);
  const clean = sanitizeHtml('<p onclick="x()">ok</p><script>alert(1)</script><a href="javascript:alert(1)">a</a>');
  assert.equal(/<script/i.test(clean), false);
  assert.equal(/onclick/i.test(clean), false);
  assert.equal(/javascript:/i.test(clean), false);
  assert.equal(escapeHtml('<b>"&'), '&lt;b&gt;&quot;&amp;');
});

console.log('\nALL ' + n + ' CHECKS PASSED');
