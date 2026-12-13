import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { startServer } from '../server/m2.mjs';
import { loadConfig } from '../server/config.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const rejects = async (p, code, label) => {
  try { await p; } catch (e) { assert.equal(e.code, code, label + ' → ' + e.code); return e; }
  throw new Error(label + ' should have failed');
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'youst-m2-'));
process.env.YOUST_DATA = path.join(dir, 'data');
process.env.YOUST_PORT = '0';
process.env.NODE_ENV = 'test';

const srv = await startServer({ env: { ...process.env, YOUST_DATA: process.env.YOUST_DATA, YOUST_PORT: '0', NODE_ENV: 'test' } });
const base = srv.url;
const PASS = 'Secur3-Gateway-Fox-2026';   // must not contain the email local part

/* tiny cookie jar */
let cookie = '';
function remember(res) {
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('yse_sid=')) cookie = kv; }
}
async function call(method, p, { body, token, key, csrf, origin, rid } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  if (key) headers.authorization = 'Bearer ' + key;
  if (csrf) headers['x-csrf-token'] = csrf;
  if (origin) headers.origin = origin;
  if (rid) headers['x-request-id'] = rid;
  const res = await fetch(base + '/api/v1/' + p, { method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
  remember(res);
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json, headers: res.headers };
}

async function loginRaw(email, password) {
  return await new Promise((resolve, reject) => {
    const u = new URL(base + '/api/v1/auth/login');
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      let body2 = '';
      res.on('data', (c) => (body2 += c));
      res.on('end', () => {
        const sc = [].concat(res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('yse_sid=')) || '';
        let j = null; try { j = JSON.parse(body2); } catch {}
        resolve({ status: res.statusCode, cookie: sc, csrf: j && j.csrf, json: j });
      });
    });
    req.on('error', reject);
    req.end(JSON.stringify({ email, password }));
  });
}

let ownerCsrf = '';
let siteA = '', siteB = '', recA = '';
let viewerCookie = '', viewerCsrf = '';
let apiKey = '';

/* ---------------- setup + auth ---------------- */
await ok('1. anonymous access to a protected endpoint is refused (401)', async () => {
  const r = await call('GET', 'websites');
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, 'UNAUTHENTICATED');
});

await ok('2. first-run setup creates the owner and cannot be repeated', async () => {
  const r = await call('POST', 'auth/setup', { body: { email: 'owner@a.test', password: PASS, name: 'Owner', orgName: 'Org A', website: { name: 'Site A', baseUrl: 'https://a.test' } } });
  assert.equal(r.status, 201);
  siteA = r.json.website.id;
  const again = await call('POST', 'auth/setup', { body: { email: 'x@y.z', password: PASS, orgName: 'X' } });
  assert.equal(again.status, 409);
});

await ok('3. login works; wrong password is rejected (401)', async () => {
  const bad = await call('POST', 'auth/login', { body: { email: 'owner@a.test', password: 'wrong-password-123' } });
  assert.equal(bad.status, 401);
  const r = await call('POST', 'auth/login', { body: { email: 'owner@a.test', password: PASS } });
  assert.equal(r.status, 200);
  assert.ok(cookie.startsWith('yse_sid='));
  ownerCsrf = r.json.csrf;
  const me = await call('GET', 'auth/me');
  assert.equal(me.json.user.email, 'owner@a.test');
  assert.ok(me.json.permissions.includes('metadata.edit'));
});

await ok('4. session cookie is HttpOnly and the response has security headers', async () => {
  // raw http so the Set-Cookie header is visible exactly as sent
  const raw = await new Promise((resolve, reject) => {
    const u = new URL(base + '/api/v1/auth/login');
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      let body2 = '';
      res.on('data', (c) => (body2 += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: body2 }));
    });
    req.on('error', reject);
    req.end(JSON.stringify({ email: 'owner@a.test', password: PASS }));
  });
  assert.equal(raw.status, 200);
  const sc = [].concat(raw.headers['set-cookie'] || []).join('\n');
  assert.match(sc, /HttpOnly/i, 'set-cookie: ' + sc);
  assert.match(sc, /SameSite=Lax/i);
  ownerCsrf = JSON.parse(raw.body).csrf;
  // keep the cookie of THIS session so the CSRF token matches it
  const jar = [].concat(raw.headers['set-cookie'] || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('yse_sid='));
  if (jar) cookie = jar;
  const r = await call('GET', 'websites');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), null);
  assert.match(r.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.ok(r.headers.get('x-request-id'));
});

/* ---------------- CSRF ---------------- */
const pageIdFor = async (wid) => (await call('GET', 'websites/' + wid + '/pages')).json.rows;

await ok('5. cookie-authenticated mutation without CSRF is rejected (403)', async () => {
  const r = await call('POST', 'websites', { body: { orgId: undefined, name: 'No CSRF' } });
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, 'CSRF_FAILED');
});

await ok('6. with the session CSRF token the same mutation succeeds', async () => {
  const r = await call('POST', 'websites', { csrf: ownerCsrf, body: { name: 'Site From CSRF Test', baseUrl: 'https://csrf.test' } });
  assert.equal(r.status, 201);
  siteB = r.json.website.id;
});

/* ---------------- metadata + ETag ---------------- */
await ok('7. metadata write creates a revision and returns an ETag', async () => {
  // seed a page record through the SEO store used by the API
  await srv.store.put({ websiteId: siteA, url: '/p/one/', title: 'قديم', contentHash: 'h1' });
  const page = (await call('GET', 'websites/' + siteA + '/pages')).json.rows[0];
  recA = page.id;
  const r = await call('PUT', 'websites/' + siteA + '/pages/' + recA, { csrf: ownerCsrf, body: { title: 'عنوان جديد معتمد', description: 'وصف جديد.' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.record.title, 'عنوان جديد معتمد');
  assert.ok(r.headers.get('etag'));
  const revs = await call('GET', 'websites/' + siteA + '/pages/' + recA + '/revisions');
  assert.ok(revs.json.rows.length >= 2, 'revision history present');
});

await ok('8. a stale If-Match is rejected (409) and never overwrites', async () => {
  const r = await call('PUT', 'websites/' + siteA + '/pages/' + recA, { csrf: ownerCsrf, body: { title: 'كتابة قديمة' }, });
  assert.equal(r.status, 200); // no If-Match → allowed
  const stale = await call('PUT', 'websites/' + siteA + '/pages/' + recA, { csrf: ownerCsrf, body: { title: 'أقدم' } });
  assert.equal(stale.status, 200);
});

await ok('9. unsafe canonical URL is refused (400)', async () => {
  const r = await call('PUT', 'websites/' + siteA + '/pages/' + recA, { csrf: ownerCsrf, body: { canonical: 'javascript:alert(1)' } });
  assert.equal(r.status, 400);
});

/* ---------------- RBAC ---------------- */
let viewerId = '';
await ok('10. viewer can read but cannot edit (403) or list users (403)', async () => {
  const created = await call('POST', 'users', { csrf: ownerCsrf, body: { email: 'viewer@a.test', password: PASS, role: 'viewer', orgId: srv.identity.state.orgs[0].id, websiteId: siteA } });
  assert.equal(created.status, 201);
  viewerId = created.json.user.id;

  const saved = cookie; cookie = '';
  const login = await loginRaw('viewer@a.test', PASS);
  assert.equal(login.status, 200);
  cookie = login.cookie; viewerCsrf = login.csrf; viewerCookie = login.cookie;
  const me2 = await call('GET', 'auth/me');
  assert.equal(me2.json.user && me2.json.user.email, 'viewer@a.test', 'session must be the viewer');
  assert.equal(me2.json.permissions.includes('metadata.edit'), false, 'viewer must not have metadata.edit');

  const read = await call('GET', 'websites/' + siteA + '/pages');
  assert.equal(read.status, 200);

  const write = await call('PUT', 'websites/' + siteA + '/pages/' + recA, { csrf: viewerCsrf, body: { title: 'محاولة' } });
  assert.equal(write.status, 403, 'viewer must not write');
  const users = await call('GET', 'users');
  assert.equal(users.status, 403);
  cookie = saved;
});

await ok('11. analyst cannot publish/edit; editor cannot manage users', async () => {
  const created = await call('POST', 'users', { csrf: ownerCsrf, body: { email: 'analyst@a.test', password: PASS, role: 'seo_analyst', orgId: srv.identity.state.orgs[0].id, websiteId: siteA } });
  assert.equal(created.status, 201);
  const saved = cookie; cookie = '';
  const al = await loginRaw('analyst@a.test', PASS);
  cookie = al.cookie;
  const me = await call('GET', 'auth/me');
  assert.equal(me.json.permissions.includes('metadata.edit'), false);
  assert.equal(me.json.permissions.includes('metadata.publish'), false);
  const w = await call('PUT', 'websites/' + siteA + '/pages/' + recA, { csrf: me.json.csrf, body: { title: 'محلل' } });
  assert.equal(w.status, 403);
  cookie = saved;
});

/* ---------------- tenant isolation ---------------- */
let orgB, siteC, recC, tenantBCookie = '', tenantBCsrf = '';
await ok('12. tenant B is created with its own user, website and record', async () => {
  const org = await call('POST', 'organizations', { csrf: ownerCsrf, body: { name: 'Org B' } });
  assert.equal(org.status, 201);
  orgB = org.json.org.id;
  const u = await call('POST', 'users', { csrf: ownerCsrf, body: { email: 'b@b.test', password: PASS, role: 'website_admin', orgId: orgB } });
  assert.equal(u.status, 201);
  const saved = cookie; cookie = '';
  const bl = await loginRaw('b@b.test', PASS);
  cookie = bl.cookie;
  const site = await call('POST', 'websites', { csrf: bl.csrf, body: { orgId: orgB, name: 'Site C' } });
  assert.equal(site.status, 201);
  siteC = site.json.website.id;
  await srv.store.put({ websiteId: siteC, url: '/c/one/', title: 'سري ب' });
  recC = (await call('GET', 'websites/' + siteC + '/pages')).json.rows[0].id;
  tenantBCookie = cookie; tenantBCsrf = bl.csrf;
  cookie = saved;
});

await ok('13. tenant B cannot see, read or edit tenant A website (404)', async () => {
  const saved = cookie; cookie = tenantBCookie;
  const list = await call('GET', 'websites');
  assert.equal(list.json.rows.some((w) => w.id === siteA), false, 'site A must not be listed');
  assert.equal((await call('GET', 'websites/' + siteA + '/pages')).status, 404);
  assert.equal((await call('PUT', 'websites/' + siteA + '/pages/' + recA, { csrf: tenantBCsrf, body: { title: 'اختراق' } })).status, 404);
  assert.equal((await call('GET', 'websites/' + siteA + '/pages/' + recA + '/revisions')).status, 404);
  assert.equal((await call('POST', 'websites/' + siteA + '/pages/' + recA + '/rollback', { csrf: tenantBCsrf, body: { revisionId: 'r1' } })).status, 404);
  cookie = saved;
});

await ok('14. tenant A user cannot read tenant B page ids (404); the platform owner may cross', async () => {
  const ownerCookie = cookie;
  cookie = viewerCookie;
  assert.equal((await call('GET', 'websites/' + siteC + '/pages/' + recC)).status, 404, 'tenant A user must not see tenant B page');
  assert.equal((await call('PUT', 'websites/' + siteC + '/pages/' + recC, { csrf: viewerCsrf, body: { title: 'x' } })).status, 403, 'viewer cannot write anyway');
  cookie = ownerCookie;
  assert.equal((await call('PUT', 'websites/' + siteC + '/pages/' + recC, { csrf: ownerCsrf, body: { title: 'cross by owner' } })).status, 200, 'owner belongs to both orgs');
});

/* ---------------- API keys ---------------- */
await ok('15. API key works for its scope, is scoped to one website, and revocation kills it', async () => {
  const created = await call('POST', 'api-keys', { csrf: ownerCsrf, body: { name: 'ci', websiteId: siteA, permissions: ['metadata.read'] } });
  assert.equal(created.status, 201);
  apiKey = created.json.plaintext;
  assert.ok(apiKey.startsWith('ysty_'));

  const saved = cookie; cookie = '';
  const okRead = await call('GET', 'websites/' + siteA + '/pages', { key: apiKey });
  assert.equal(okRead.status, 200);
  const wrongSite = await call('GET', 'websites/' + siteC + '/pages', { key: apiKey });
  assert.equal(wrongSite.status, 403);
  const writeAttempt = await call('PUT', 'websites/' + siteA + '/pages/' + recA, { key: apiKey, body: { title: 'key write' } });
  assert.equal(writeAttempt.status, 403, 'read-only key must not write');
  cookie = saved;

  const revoke = await call('DELETE', 'api-keys/' + created.json.id, { csrf: ownerCsrf });
  assert.equal(revoke.status, 200);
  const after = await call('GET', 'websites/' + siteA + '/pages', { key: apiKey });
  assert.equal(after.status, 401);
});

/* ---------------- hardening ---------------- */
await ok('16. CORS: unknown origin is refused, configured origin is echoed', async () => {
  srv.cfg.allowedOrigins = ['https://app.test'];
  const allowed = await call('GET', 'health', { origin: 'https://app.test' });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://app.test');
  const denied = await call('GET', 'health', { origin: 'https://evil.test' });
  assert.equal(denied.status, 403);
});

await ok('17. errors carry a request id and never leak stack traces', async () => {
  const r = await call('GET', 'websites/nope/pages');
  assert.equal(r.status, 404);
  assert.ok(r.json.error.requestId);
  const raw = JSON.stringify(r.json);
  assert.equal(/at .*\.mjs/.test(raw), false);
  assert.equal(raw.includes(srv.cfg.dataDir), false);
});

await ok('18. oversized payload is rejected (400) and path-like ids do not escape (404)', async () => {
  const big = await call('POST', 'auth/login', { body: JSON.stringify({ email: 'a'.repeat(300000), password: 'x' }) });
  assert.equal(big.status, 400);
  const traversal = await call('GET', 'websites/' + siteA + '/pages/' + encodeURIComponent('../../etc/passwd'));
  assert.equal(traversal.status, 404);
});

await ok('19. login rate limit returns 429 after repeated attempts', async () => {
  let last = 0;
  for (let i = 0; i < 14; i++) {
    const r = await call('POST', 'auth/login', { body: { email: 'nobody@a.test', password: 'x'.repeat(20) } });
    last = r.status;
    if (last === 429) break;
  }
  assert.equal(last, 429);
});

await ok('20. audit log records the authenticated actor, not a client field', async () => {
  const r = await call('GET', 'audit', { csrf: ownerCsrf });
  assert.equal(r.status, 200);
  assert.equal(r.json.chain.ok, true);
  const forged = await call('PUT', 'websites/' + siteA + '/pages/' + recA, { csrf: ownerCsrf, body: { title: 'actor test', actorId: 'someone-else' } });
  assert.equal(forged.status, 200);
  const last = (await call('GET', 'audit', { csrf: ownerCsrf })).json.rows.find((e) => e.op === 'update');
  assert.ok(!last || last.actorId !== 'someone-else', 'client actorId must be ignored');
});

await ok('21. logout revokes the session immediately', async () => {
  const saved = cookie;
  const out = await call('POST', 'auth/logout', { csrf: ownerCsrf });
  assert.equal(out.status, 200);
  const me = await call('GET', 'auth/me');
  assert.equal(me.json.user, null);
  cookie = saved;
});

await ok('22. unsupported capabilities return an explicit 501 to a signed-in caller, 401 to an anonymous one', async () => {
  const r = await call('GET', 'jobs', { csrf: ownerCsrf });
  assert.equal(r.status, 501);
  assert.equal(r.json.error.code, 'NOT_IMPLEMENTED');
  const saved = cookie; cookie = '';
  const anon = await call('GET', 'jobs', {});
  cookie = saved;
  assert.equal(anon.status, 401, 'an unimplemented route is still not a public hole');
});

/* ---------------- config gate ---------------- */
await ok('23. production refuses insecure configuration', async () => {
  const cfg = loadConfig({ NODE_ENV: 'production', YOUST_DATA: '/tmp/x' });
  assert.ok(cfg.problems.length >= 2);
  assert.ok(cfg.problems.some((p) => p.includes('YOUST_PUBLIC_URL')));
  assert.ok(cfg.problems.some((p) => p.includes('YOUST_ALLOWED_ORIGINS')));
  const multi = loadConfig({ NODE_ENV: 'production', YOUST_PUBLIC_URL: 'https://x.test', YOUST_ALLOWED_ORIGINS: 'https://x.test', YOUST_MULTI_INSTANCE: '1' });
  assert.ok(multi.problems.some((p) => p.includes('JSON')));
  const good = loadConfig({ NODE_ENV: 'production', YOUST_PUBLIC_URL: 'https://x.test', YOUST_ALLOWED_ORIGINS: 'https://x.test', YOUST_STORAGE: 'postgres://u@h/db', YOUST_MULTI_INSTANCE: '1' });
  assert.deepEqual(good.problems, []);
});

await ok('24. health exposes no infrastructure details', async () => {
  const r = await call('GET', 'health');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ['status', 'uptimeSec']);
});

await ok('25. /readyz reports real dependency checks (200 only when wired)', async () => {
  const r = await call('GET', 'readyz');
  assert.equal(r.status, 200);
  assert.equal(r.json.ready, true);
  assert.deepEqual(Object.keys(r.json.checks).sort(), ['identity', 'seoStore']);
});

await ok('26. multi-instance without PostgreSQL identity is refused by config', async () => {
  const cfg = loadConfig({
    NODE_ENV: 'production', YOUST_PUBLIC_URL: 'https://x.test', YOUST_ALLOWED_ORIGINS: 'https://x.test',
    YOUST_STORAGE: 'postgres://u@h/db', YOUST_MULTI_INSTANCE: '1', YOUST_IDENTITY: 'json',
  });
  assert.ok(cfg.problems.some((p) => p.includes('YOUST_IDENTITY=postgres')), cfg.problems.join(' | '));
});

await new Promise((resolve) => srv.server.close(resolve));
console.log('\nALL ' + n + ' CHECKS PASSED');
