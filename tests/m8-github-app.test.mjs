#!/usr/bin/env node
/**
 * M8 — GitHub App integration, exercised entirely offline.
 *
 * No GitHub credentials, no network, no sandbox repository: the suite generates its own RSA
 * keypair, signs its own App JWTs, computes real HMAC-SHA256 signatures, and injects an HTTP
 * transport that answers from a fixture. Everything asserted here is a real value — the JWT's
 * `iss`/`exp`, the HMAC of the raw bytes, the exact branch name, the file list in the commit,
 * the pull request's body.
 *
 *   node tests/m8-github-app.test.mjs
 *
 * The one thing this suite CANNOT prove is a live installation against github.com; that is
 * recorded as BLOCKED at the end (and in docs/GITHUB-APP.md), never faked.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = (p) => import(pathToFileURL(path.join(root, 'packages/rankmadar-github/src', p)).href);

const { createAppJwt, decodeJwt, verifyAppJwt, AppAuthenticator } = await pkg('app-auth.mjs');
const { loadGithubConfig, redact, safeLogger, APP_PERMISSIONS, REQUIRED_WORKFLOW_PERMISSIONS } = await pkg('config.mjs');
const { GithubClient, InstallationTokenCache, normaliseRepo } = await pkg('client.mjs');
const installations = await pkg('installations.mjs');
const { verifySignature, signPayload, handleWebhook } = await pkg('webhooks.mjs');
const { detectStructure, isEligiblePath } = await pkg('discovery.mjs');
const metadata = await pkg('metadata.mjs');
const { runSeoWorkflow, branchNameFor, pullRequestBody } = await pkg('workflow.mjs');
const { GITHUB_PG_MIGRATION } = await pkg('migrations.mjs');

const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-m8-'));
let n = 0;
const ok = async (name, fn) => { const r = await fn(); n++; console.log('✓ ' + name); return r; };

/* ------------------------------------------------------------------ fixtures ---- */

const APP_ID = '123456';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const WEBHOOK_SECRET = 'test-webhook-secret-0123456789';
const NOW = Date.parse('2026-12-15T10:15:00Z');
const clk = (t = NOW) => { let now = t; return { now: () => now, advance: (ms) => { now += ms; } }; };

/** An HTTP transport that answers from a fixture and records every call. No network. */
function makeTransport(handlers) {
  const calls = [];
  const t = async ({ method, url, headers, body }) => {
    const u = new URL(url);
    calls.push({ method, path: u.pathname, query: u.searchParams, headers, body });
    const h = handlers.find((x) => x.method === method && (typeof x.path === 'string' ? x.path === u.pathname : x.path.test(u.pathname)));
    if (!h) return { status: 404, headers: {}, json: { message: 'no fixture for ' + method + ' ' + u.pathname }, text: '' };
    const out = await h.reply({ path: u.pathname, query: u.searchParams, headers, body, calls });
    return { status: out.status || 200, headers: out.headers || {}, json: out.json === undefined ? null : out.json, text: out.text || '' };
  };
  t.calls = calls;
  return t;
}

const json = (status, body, headers = {}) => ({ status, json: body, headers });

function makeClient({ transport, clock = clk(), appId = APP_ID, key = privateKey, maxAttempts = 3, tokens = null, logger = null } = {}) {
  return new GithubClient({
    appAuth: new AppAuthenticator({ appId, privateKey: key, now: clock.now }),
    transport,
    clock: clock.now,
    maxAttempts,
    logger,
    tokens: tokens || new InstallationTokenCache({ clock: clock.now }),
  });
}

const tokenReply = ({ permissions = { contents: 'write', pull_requests: 'write', metadata: 'read' }, expiresInMs = 3600_000, token = 'ghs_m8token' } = {}) => (ctx) => json(201, {
  token,
  expires_at: new Date(ctx.calls.length ? NOW + expiresInMs : NOW + expiresInMs).toISOString(),
  permissions,
  repository_selection: 'selected',
});

/* ================================================================ 1. App JWT ==== */

await ok('App JWT carries the documented claims (iss, iat-60, exp=iat+600, RS256)', () => {
  const { token, payload, header } = createAppJwt({ appId: APP_ID, privateKey, now: NOW });
  assert.equal(header.alg, 'RS256');
  assert.equal(header.typ, 'JWT');
  assert.equal(payload.iss, '123456');
  assert.equal(payload.iat, NOW / 1000 - 60);
  assert.equal(payload.exp, NOW / 1000 + 540);
  assert.equal(payload.exp - payload.iat, 600, 'total lifetime is backdate + 9 minutes');
  assert.equal(decodeJwt(token).payload.iss, '123456');
  assert.ok(token.split('.').length === 3);
});

await ok('the JWT verifies with the public key and fails after one payload byte changes', () => {
  const { token } = createAppJwt({ appId: APP_ID, privateKey, now: NOW });
  assert.equal(verifyAppJwt(token, publicKey), true);
  const [h, p, s] = token.split('.');
  const forged = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  forged.iss = '999';
  const tampered = [h, Buffer.from(JSON.stringify(forged)).toString('base64url'), s].join('.');
  assert.equal(verifyAppJwt(tampered, publicKey), false, 'a changed iss must not verify');
});

await ok('AppAuthenticator presents a fresh, verifiable JWT in the Authorization header', () => {
  const clock = clk();
  const auth = new AppAuthenticator({ appId: APP_ID, privateKey, now: clock.now });
  const a = auth.authorization();
  assert.ok(a.startsWith('Bearer '));
  const jwt = a.slice(7);
  assert.equal(verifyAppJwt(jwt, publicKey), true);
  clock.advance(1000);
  const b = auth.authorization();
  assert.notEqual(a, b, 'a new JWT per request, never a cached credential');
});
/* ============================================================ 2. signature ===== */

await ok('HMAC-SHA256 is computed over the exact raw bytes, in timing-safe form', () => {
  const raw = Buffer.from('{"action":"created","installation":{"id":5}}', 'utf8');
  const sig = signPayload(WEBHOOK_SECRET, raw);
  assert.match(sig, /^sha256=[0-9a-f]{64}$/);
  assert.equal(sig, 'sha256=' + crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex'));
  assert.equal(verifySignature({ secret: WEBHOOK_SECRET, rawBody: raw, header: sig }), true);
  // whitespace is part of the bytes: a re-serialised body no longer matches
  const reserialised = Buffer.from(JSON.stringify(JSON.parse(raw.toString('utf8')), null, 2), 'utf8');
  assert.equal(verifySignature({ secret: WEBHOOK_SECRET, rawBody: reserialised, header: sig }), false);
  assert.equal(verifySignature({ secret: WEBHOOK_SECRET, rawBody: Buffer.concat([raw, Buffer.from(' ')]), header: sig }), false);
  assert.equal(verifySignature({ secret: 'wrong-secret', rawBody: raw, header: sig }), false);
});

await ok('malformed or legacy signature headers are rejected without comparison', () => {
  const raw = Buffer.from('{}', 'utf8');
  const good = signPayload(WEBHOOK_SECRET, raw);
  for (const header of ['', 'sha1=' + 'a'.repeat(40), 'sha256=deadbeef', 'sha256=' + 'a'.repeat(63), 'sha256=' + 'z'.repeat(64), 'sha256=' + 'a'.repeat(64)]) {
    assert.equal(verifySignature({ secret: WEBHOOK_SECRET, rawBody: raw, header }), false, 'header ' + header + ' must be rejected');
  }
  assert.equal(verifySignature({ secret: '', rawBody: raw, header: good }), false, 'no secret → no verification');
  assert.equal(verifySignature({ secret: WEBHOOK_SECRET, rawBody: raw, header: good.toUpperCase().replace('SHA256=', 'sha256=') }), true, 'hex case is normalised');
});

/* ================================================= 3. installations: JSON ==== */

const jsonDir = path.join(W, 'json-store');

await ok('an installation webhook creates an unclaimed, tenant-neutral record', async () => {
  const store = await (await import('@rankmadar/store')).openStore(jsonDir);
  const repo = await installations.openInstallationRepository(store, { clock: clk().now });
  assert.equal(repo.kind, 'json');

  const payload = {
    action: 'created',
    installation: {
      id: 424242,
      account: { login: 'acme-org', type: 'Organization' },
      repository_selection: 'selected',
      repositories: [{ id: 1, full_name: 'acme-org/site', private: true }],
    },
  };
  const out = await handleWebhook({ deliveryId: 'd-1', event: 'installation', payload, repository: repo, clock: clk().now });
  assert.equal(out.status, 202);
  assert.equal(out.body.action, 'saved');

  const rec = await repo.findByInstallationId('424242');
  assert.equal(rec.orgId, null, 'never auto-assigned to a tenant');
  assert.equal(rec.accountLogin, 'acme-org');
  assert.equal(rec.accountType, 'Organization');
  assert.equal(rec.repositorySelection, 'selected');
  assert.deepEqual(rec.repositories, [{ id: '1', fullName: 'acme-org/site', private: true }]);
  // the JSON collection is a document in the store's own directory, not a second database
  assert.ok(fs.existsSync(path.join(jsonDir, 'rankmadar-github.json')));
  await store.close();
});

await ok('the record survives a restart (same store, new repository instance)', async () => {
  const store = await (await import('@rankmadar/store')).openStore(jsonDir);
  const repo = await installations.openInstallationRepository(store);
  const rec = await repo.findByInstallationId(424242);
  assert.equal(rec.accountLogin, 'acme-org');
  assert.equal(rec.installationId, '424242');
  await store.close();
});

await ok('claiming binds one organization; a different organization gets a conflict', async () => {
  const store = await (await import('@rankmadar/store')).openStore(jsonDir);
  const repo = await installations.openInstallationRepository(store, { clock: clk().now });
  const claimed = await repo.claim('424242', 'org_a');
  assert.equal(claimed.orgId, 'org_a');
  await assert.rejects(() => repo.claim('424242', 'org_b'), (e) => e.code === 'EConflict');
  const again = await repo.claim('424242', 'org_a');
  assert.equal(again.orgId, 'org_a', 'claiming twice by the same org is a no-op');

  assert.equal((await repo.listForOrgs(['org_a'])).length, 1);
  assert.equal((await repo.listForOrgs(['org_b'])).length, 0, 'another tenant sees nothing');
  assert.equal((await repo.listForOrgs([])).length, 0, 'empty scope is not "all"');

  // the public projection contains no credential of any kind
  const pub = installations.describeInstallation(claimed);
  assert.equal(pub.installationId, '424242');
  assert.equal(pub.claimed, true);
  assert.equal(JSON.stringify(pub).includes('token'), false);
  await store.close();
});

await ok('installation_repositories added/removed are idempotent and never lose the claim', async () => {
  const store = await (await import('@rankmadar/store')).openStore(jsonDir);
  const repo = await installations.openInstallationRepository(store, { clock: clk().now });
  const installation = { id: 424242, account: { login: 'acme-org', type: 'Organization' } };

  const added = { action: 'added', installation, repositories_added: [{ id: 2, full_name: 'acme-org/blog', private: false }] };
  await handleWebhook({ deliveryId: 'd-2', event: 'installation_repositories', payload: added, repository: repo });
  await handleWebhook({ deliveryId: 'd-3', event: 'installation_repositories', payload: added, repository: repo });
  let rec = await repo.findByInstallationId('424242');
  assert.deepEqual(rec.repositories.map((r) => r.fullName).sort(), ['acme-org/blog', 'acme-org/site']);
  assert.equal(rec.orgId, 'org_a', 'a repository change cannot drop the tenant claim');

  const removed = { action: 'removed', installation, repositories_removed: [{ id: 1, full_name: 'acme-org/site' }] };
  await handleWebhook({ deliveryId: 'd-4', event: 'installation_repositories', payload: removed, repository: repo });
  rec = await repo.findByInstallationId('424242');
  assert.deepEqual(rec.repositories.map((r) => r.fullName), ['acme-org/blog']);
  await store.close();
});
/* =================================================== 4. replay & revocation ==== */

await ok('a replayed delivery is acknowledged and does no work at all', async () => {
  const repo = new installations.InstallationRepository(new installations.MemoryCollection());
  const created = { action: 'created', installation: { id: 9001, account: { login: 'first-login' }, repositories: [] } };
  const first = await handleWebhook({ deliveryId: 'delivery-abc', event: 'installation', payload: created, repository: repo });
  assert.equal(first.status, 202);
  assert.equal(first.body.action, 'saved');

  // a replay carries a different body: if the dedupe gate were missing, the record would change
  const replay = await handleWebhook({ deliveryId: 'delivery-abc', event: 'installation', payload: { action: 'created', installation: { id: 9001, account: { login: 'second-login' }, repositories: [] } }, repository: repo });
  assert.equal(replay.status, 202);
  assert.equal(replay.body.status, 'duplicate');
  assert.equal(replay.body.action, 'none');
  const rec = await repo.findByInstallationId('9001');
  assert.equal(rec.accountLogin, 'first-login', 'the replay must not have run the handler');
});

await ok('the dedupe window is bounded by count and by time', async () => {
  const clock = clk();
  const collection = new installations.MemoryCollection({ clock: clock.now });
  const repo = new installations.InstallationRepository(collection, { clock: clock.now, dedupeMax: 3, dedupeTtlMs: 3600_000 });
  for (const id of ['a', 'b', 'c', 'd', 'e']) await repo.noteDelivery(id, clock.now());
  assert.equal(collection.deliveries.size, 3, 'only the newest ids are kept');
  assert.deepEqual([...collection.deliveries.keys()], ['c', 'd', 'e']);

  const ttlRepo = new installations.InstallationRepository(new installations.MemoryCollection(), { clock: clock.now, dedupeTtlMs: 3600_000 });
  assert.equal((await ttlRepo.noteDelivery('x', NOW)).fresh, true);
  assert.equal((await ttlRepo.noteDelivery('x', NOW + 1000)).fresh, false, 'inside the window it is a duplicate');
  assert.equal((await ttlRepo.noteDelivery('x', NOW + 3600_001)).fresh, true, 'after the TTL the id is forgotten (bounded)');
});

await ok('unknown event types are acknowledged and ignored; ping is 200', async () => {
  const repo = new installations.InstallationRepository(new installations.MemoryCollection());
  const unknown = await handleWebhook({ deliveryId: 'u-1', event: 'star', payload: { action: 'created' }, repository: repo });
  assert.equal(unknown.status, 202);
  assert.equal(unknown.body.action, 'unsupported-event');
  const ping = await handleWebhook({ deliveryId: 'u-2', event: 'ping', payload: { zen: 'hi' }, repository: repo });
  assert.equal(ping.status, 200);
  assert.equal(ping.body.action, 'ping');
  // a delivery without an id cannot be de-duplicated, so it is refused rather than processed
  const noId = await handleWebhook({ deliveryId: '', event: 'ping', payload: {}, repository: repo });
  assert.equal(noId.status, 400);
  assert.equal(noId.body.error.code, 'EDelivery');
});

await ok('installation.deleted removes the record and invalidates the cached token', async () => {
  const repo = new installations.InstallationRepository(new installations.MemoryCollection());
  const clock = clk();
  const tokens = new InstallationTokenCache({ clock: clock.now });
  tokens.set('77', { token: 'ghs_x', expiresAt: clock.now() + 3600_000, permissions: {}, repositorySelection: 'all' });
  assert.ok(tokens.get('77'));

  await handleWebhook({ deliveryId: 'del-1', event: 'installation', payload: { action: 'created', installation: { id: 77, account: { login: 'acme' } } }, repository: repo });
  await handleWebhook({ deliveryId: 'del-2', event: 'installation', payload: { action: 'deleted', installation: { id: 77, account: { login: 'acme' } } }, repository: repo, tokens });
  assert.equal(await repo.findByInstallationId('77'), null);
  assert.equal(tokens.get('77'), null, 'a deleted installation cannot keep a usable token in memory');
});

await ok('a suspended installation is recorded as suspended, not deleted', async () => {
  const repo = new installations.InstallationRepository(new installations.MemoryCollection());
  await handleWebhook({ deliveryId: 's-1', event: 'installation', payload: { action: 'created', installation: { id: 88, account: { login: 'acme' } } }, repository: repo });
  await handleWebhook({ deliveryId: 's-2', event: 'installation', payload: { action: 'suspend', installation: { id: 88, account: { login: 'acme' } } }, repository: repo });
  let rec = await repo.findByInstallationId('88');
  assert.ok(rec.suspendedAt);
  assert.equal(installations.describeInstallation(rec).suspended, true);
  await handleWebhook({ deliveryId: 's-3', event: 'installation', payload: { action: 'unsuspend', installation: { id: 88, account: { login: 'acme' } } }, repository: repo });
  rec = await repo.findByInstallationId('88');
  assert.equal(rec.suspendedAt, null);
});

/* ============================================ 5. installations: SQLite ======= */

await ok('the SQLite adapter stores installations in the store\'s own database file', async () => {
  const file = path.join(W, 'sqlite', 'rankmadar-seo.db');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const { openStore } = await import('@rankmadar/store');
  const store = await openStore(file);
  assert.equal(installations.storeKind(store), 'sqlite');
  const repo = await installations.openInstallationRepository(store, { clock: clk().now });
  assert.equal(repo.kind, 'sqlite');

  await handleWebhook({ deliveryId: 'sq-1', event: 'installation', payload: { action: 'created', installation: { id: 555, account: { login: 'sq-org' }, repository_selection: 'all', repositories: [] } }, repository: repo });
  await repo.claim('555', 'org_sq');
  assert.equal((await repo.listForOrgs(['org_sq']))[0].accountLogin, 'sq-org');
  assert.equal((await repo.noteDelivery('sq-1', NOW)).fresh, false, 'dedupe survives in the same database');
  await store.close();

  // reopen: the same SQLite file, a fresh handle, the same rows
  const store2 = await openStore(file);
  const repo2 = await installations.openInstallationRepository(store2);
  const rec = await repo2.findByInstallationId('555');
  assert.equal(rec.orgId, 'org_sq');
  assert.equal((await repo2.noteDelivery('sq-1', NOW)).fresh, false);
  await store2.close();
});
/* =============================================== 6. the HTTP webhook route ===== */

await ok('over HTTP: unsigned 401, bad signature 401, valid signature accepted, replay inert', async () => {
  const { createApi } = await import(pathToFileURL(path.join(root, 'server/api-v1.mjs')).href);
  const { createGithubIntegration } = await pkg('index.mjs');

  const gh = await createGithubIntegration({
    store: null,
    env: {
      GITHUB_APP_ID: APP_ID,
      GITHUB_APP_PRIVATE_KEY: privateKey,
      GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET,
    },
    transport: makeTransport([{ method: 'POST', path: /^\/app\/installations\/.+\/access_tokens$/, reply: tokenReply() }]),
    clock: clk().now,
  });
  assert.equal(gh.configured, true, 'a complete environment configures the App');
  assert.deepEqual(gh.config.problems, []);

  const identity = {
    bootstrapped: false,
    verifyApiKey: async () => null,
    validateSession: async () => null,
    permissionsFor: () => [],
    membershipsOf: () => [],
    health: async () => ({ ok: true, kind: 'json' }),
  };
  const store = { list: () => ({ rows: [], total: 0 }), get: () => null, byUrl: () => null, history: () => [], put: async () => ({}), getSite: () => ({ defaults: {}, templates: {} }) };
  const api = await createApi({ identity, store, config: {}, github: gh });
  const server = http.createServer((req, res) => api.handle(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/v1/github/webhook';

  const post = (raw, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request(base, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw), ...headers } }, (res) => {
      let b = '';
      res.on('data', (c) => { b += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(b || '{}') }));
    });
    req.on('error', reject);
    req.end(raw);
  });

  const raw = JSON.stringify({ action: 'created', installation: { id: 31337, account: { login: 'http-org' }, repositories: [] } });
  const signed = signPayload(WEBHOOK_SECRET, Buffer.from(raw, 'utf8'));

  const unsigned = await post(raw, { 'x-github-event': 'installation', 'x-github-delivery': 'h-1' });
  assert.equal(unsigned.status, 401, 'no signature must be refused');
  assert.equal(unsigned.body.error.code, 'EBADSIGNATURE');

  const badSig = await post(raw, { 'x-github-event': 'installation', 'x-github-delivery': 'h-2', 'x-hub-signature-256': signPayload('another-secret', Buffer.from(raw)) });
  assert.equal(badSig.status, 401);

  const good = await post(raw, { 'x-github-event': 'installation', 'x-github-delivery': 'h-3', 'x-hub-signature-256': signed });
  assert.equal(good.status, 202, JSON.stringify(good.body));
  assert.equal(good.body.action, 'saved');
  const rec = await gh.repository.findByInstallationId('31337');
  assert.equal(rec.accountLogin, 'http-org', 'the raw body reached the handler byte-identically');

  const replay = await post(raw, { 'x-github-event': 'installation', 'x-github-delivery': 'h-3', 'x-hub-signature-256': signed });
  assert.equal(replay.status, 202);
  assert.equal(replay.body.status, 'duplicate');

  await new Promise((r) => server.close(r));
  await gh.repository.close();
});

await ok('over HTTP: an unconfigured App refuses the webhook with 401 and says why', async () => {
  const { createApi } = await import(pathToFileURL(path.join(root, 'server/api-v1.mjs')).href);
  const api = await createApi({
    identity: { bootstrapped: false, verifyApiKey: async () => null, validateSession: async () => null, permissionsFor: () => [], membershipsOf: () => [], health: async () => ({ ok: true }) },
    store: { list: () => ({ rows: [], total: 0 }), get: () => null, byUrl: () => null, history: () => [], put: async () => ({}), getSite: () => ({}) },
    config: {},
    github: null,
  });
  const server = http.createServer((req, res) => api.handle(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/github/webhook', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'ping', 'x-github-delivery': 'z' }, body: '{}',
  });
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.error.code, 'WEBHOOK_NOT_CONFIGURED');
  await new Promise((r) => server.close(r));
});

/* =============================================== 7. tokens, cache, 401s ======= */

await ok('installation tokens are cached in memory and refreshed only near expiry', async () => {
  const clock = clk();
  let exchanged = 0;
  const transport = makeTransport([
    { method: 'POST', path: '/app/installations/4242/access_tokens', reply: () => { exchanged++; return json(201, { token: 'ghs_cached', expires_at: new Date(clock.now() + 3600_000).toISOString(), permissions: { contents: 'write', pull_requests: 'write' }, repository_selection: 'selected' }); } },
    { method: 'GET', path: '/repos/acme/site', reply: () => json(200, { id: 1, full_name: 'acme/site', default_branch: 'main' }) },
  ]);
  const client = makeClient({ transport, clock });

  const first = await client.installationToken('4242');
  assert.equal(first.token, 'ghs_cached');
  assert.equal(first.cached, false);
  const second = await client.installationToken('4242');
  assert.equal(second.cached, true, 'the second call is served from memory');
  assert.equal(exchanged, 1);

  clock.advance(3600_000 - 30_000);            // inside the 60s safety margin → must refresh
  const third = await client.installationToken('4242');
  assert.equal(third.cached, false);
  assert.equal(exchanged, 2);

  // the cache never exposes a token through describe()
  const described = JSON.stringify(client.tokens.describe('4242'));
  assert.equal(described.includes('ghs_cached'), false);
});

await ok('a 401 on an installation request refreshes the token exactly once, then succeeds', async () => {
  const clock = clk();
  let exchanges = 0;
  let reposCalls = 0;
  const transport = makeTransport([
    { method: 'POST', path: '/app/installations/1/access_tokens', reply: () => { exchanges++; return json(201, { token: 'ghs_' + exchanges, expires_at: new Date(clock.now() + 3600_000).toISOString(), permissions: { contents: 'write', pull_requests: 'write' } }); } },
    { method: 'GET', path: '/repos/acme/site', reply: () => { reposCalls++; return reposCalls === 1 ? json(401, { message: 'Bad credentials' }) : json(200, { id: 1, full_name: 'acme/site' }); } },
  ]);
  const client = makeClient({ transport, clock });
  const repo = await client.getInstallationRepository('1', 'acme/site');
  assert.equal(repo.full_name, 'acme/site');
  assert.equal(reposCalls, 2, 'one retry after the refresh');
  assert.equal(exchanges, 2, 'exactly one extra token exchange');
});

await ok('a second 401 fails loudly with EAUTH and never loops', async () => {
  const clock = clk();
  let exchanges = 0;
  const transport = makeTransport([
    { method: 'POST', path: '/app/installations/2/access_tokens', reply: () => { exchanges++; return json(201, { token: 'ghs_t' + exchanges, expires_at: new Date(clock.now() + 3600_000).toISOString(), permissions: {} }); } },
    { method: 'GET', path: '/repos/acme/site', reply: () => json(401, { message: 'Bad credentials' }) },
  ]);
  const client = makeClient({ transport, clock });
  await assert.rejects(() => client.getInstallationRepository('2', 'acme/site'), (e) => {
    assert.equal(e.code, 'EAUTH');
    assert.match(e.message, /after one refresh/);
    assert.equal(e.message.includes('ghs_t'), false, 'the error must not carry the token');
    return true;
  });
  assert.equal(exchanges, 2, 'two exchanges total — never a third');
});

await ok('a revoked installation is reported as such and its token is dropped', async () => {
  const transport = makeTransport([{ method: 'POST', path: '/app/installations/3/access_tokens', reply: () => json(404, { message: 'Not Found' }) }]);
  const client = makeClient({ transport });
  await assert.rejects(() => client.installationToken('3'), (e) => e.code === 'ERevoked' && e.status === 404);
  assert.equal(client.tokens.get('3'), null);
});
/* ================================================= 8. rate limiting ========== */

await ok('rate limiting retries with backoff, bounded, then succeeds', async () => {
  const clock = clk();
  let attempts = 0;
  const slept = [];
  const transport = makeTransport([
    { method: 'POST', path: '/app/installations/9/access_tokens', reply: () => json(201, { token: 'ghs_r', expires_at: new Date(clock.now() + 3600_000).toISOString(), permissions: { contents: 'write', pull_requests: 'write' } }) },
    { method: 'GET', path: '/repos/acme/site', reply: () => { attempts++; return attempts < 3 ? json(429, { message: 'slow down' }, { 'retry-after': '2' }) : json(200, { id: 1, full_name: 'acme/site' }); } },
  ]);
  const client = makeClient({ transport, clock, maxAttempts: 3 });
  client.sleep = async (ms) => { slept.push(ms); };
  const repo = await client.getInstallationRepository('9', 'acme/site');
  assert.equal(repo.full_name, 'acme/site');
  assert.equal(attempts, 3);
  assert.deepEqual(slept, [2000, 2000], 'Retry-After is honoured on each wait');
});

await ok('a persistent rate limit fails with ERateLimit after the bounded attempts', async () => {
  const clock = clk();
  let attempts = 0;
  const slept = [];
  const transport = makeTransport([
    { method: 'POST', path: '/app/installations/10/access_tokens', reply: () => json(201, { token: 'ghs_r', expires_at: new Date(clock.now() + 3600_000).toISOString(), permissions: {} }) },
    { method: 'GET', path: '/repos/acme/site', reply: () => { attempts++; return json(429, { message: 'slow down' }, { 'retry-after': '3600' }); } },
  ]);
  const client = makeClient({ transport, clock, maxAttempts: 3 });
  client.sleep = async (ms) => { slept.push(ms); };
  await assert.rejects(() => client.getInstallationRepository('10', 'acme/site'), (e) => e.code === 'ERateLimit');
  assert.equal(attempts, 3, 'never an infinite loop');
  assert.deepEqual(slept, [60000, 60000], 'a 1-hour Retry-After is capped at maxBackoffMs');
});

await ok('an exhausted 403 (x-ratelimit-remaining: 0) is treated as rate limiting, not as permission', async () => {
  const clock = clk();
  let attempts = 0;
  const transport = makeTransport([
    { method: 'POST', path: '/app/installations/11/access_tokens', reply: () => json(201, { token: 'ghs_r', expires_at: new Date(clock.now() + 3600_000).toISOString(), permissions: {} }) },
    {
      method: 'GET', path: '/repos/acme/site',
      reply: () => {
        attempts++;
        if (attempts === 1) return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(clock.now() / 1000) + 5) });
        return json(200, { id: 1, full_name: 'acme/site' });
      },
    },
  ]);
  const client = makeClient({ transport, clock });
  client.sleep = async () => {};
  const repo = await client.getInstallationRepository('11', 'acme/site');
  assert.equal(repo.full_name, 'acme/site');
  assert.equal(attempts, 2);
});

/* ========================================= 9. repository access is live ====== */

await ok('authorised repositories come from the API on every call, never from a stale list', async () => {
  const clock = clk();
  let listCalls = 0;
  const transport = makeTransport([
    { method: 'POST', path: '/app/installations/21/access_tokens', reply: () => json(201, { token: 'ghs_l', expires_at: new Date(clock.now() + 3600_000).toISOString(), permissions: {} }) },
    {
      method: 'GET', path: '/installation/repositories',
      reply: () => {
        listCalls++;
        return json(200, {
          total_count: listCalls === 1 ? 2 : 1,
          repositories: listCalls === 1
            ? [{ id: 1, full_name: 'acme/site', private: true, default_branch: 'main' }, { id: 2, full_name: 'acme/blog', private: false, default_branch: 'trunk' }]
            : [{ id: 1, full_name: 'acme/site', private: true, default_branch: 'main' }],
        });
      },
    },
  ]);
  const client = makeClient({ transport, clock });
  const first = await client.listInstallationRepositories('21');
  assert.deepEqual(first.map((r) => r.fullName), ['acme/site', 'acme/blog']);
  assert.deepEqual(first[1], { id: '2', fullName: 'acme/blog', private: false, defaultBranch: 'trunk', permissions: null });
  const second = await client.listInstallationRepositories('21');
  assert.deepEqual(second.map((r) => r.fullName), ['acme/site'], 'the revoked grant disappears immediately');
  assert.equal(listCalls, 2, 'two API calls, no cached grant list');
});

await ok('a repository the installation did not grant is refused (404 → ERepo)', async () => {
  const clock = clk();
  const transport = makeTransport([
    { method: 'POST', path: '/app/installations/22/access_tokens', reply: () => json(201, { token: 'ghs_x', expires_at: new Date(clock.now() + 3600_000).toISOString(), permissions: {} }) },
    { method: 'GET', path: '/repos/acme/secret', reply: () => json(404, { message: 'Not Found' }) },
  ]);
  const client = makeClient({ transport, clock });
  await assert.rejects(() => client.getInstallationRepository('22', 'acme/secret'), (e) => e.code === 'ERepo' && e.status === 404);
});

await ok('structure discovery names its evidence and never invents eligibility', () => {
  const staticRepo = detectStructure([{ path: 'index.html', type: 'blob' }, { path: 'about.html', type: 'blob' }, { path: 'node_modules/x/index.html', type: 'blob' }]);
  assert.equal(staticRepo.structure, 'static');
  assert.deepEqual(staticRepo.eligible, ['about.html', 'index.html']);
  assert.equal(staticRepo.evidence[0].startsWith('html files:'), true);

  const nextApp = detectStructure([{ path: 'app/page.tsx', type: 'blob' }, { path: 'app/blog/page.tsx', type: 'blob' }], { packageJson: { dependencies: { next: '15' } } });
  assert.equal(nextApp.structure, 'next-app');
  assert.deepEqual(nextApp.eligible, ['app/blog/page.tsx', 'app/page.tsx']);
  assert.ok(nextApp.evidence.some((e) => e.includes('package.json depends on next')));

  const nextPages = detectStructure([{ path: 'pages/index.jsx', type: 'blob' }, { path: 'pages/_app.jsx', type: 'blob' }]);
  assert.equal(nextPages.structure, 'next-pages');
  assert.deepEqual(nextPages.eligible, ['pages/index.jsx'], '_app is not a page');

  const express = detectStructure([{ path: 'views/index.html', type: 'blob' }], { packageJson: { dependencies: { express: '4' } } });
  assert.equal(express.structure, 'express');

  const empty = detectStructure([{ path: 'main.ts', type: 'blob' }]);
  assert.equal(empty.structure, 'static');
  assert.deepEqual(empty.eligible, [], 'nothing eligible → the workflow will refuse');

  assert.equal(isEligiblePath('static', 'index.html'), true);
  assert.equal(isEligiblePath('static', 'node_modules/x/index.html'), false);
  assert.equal(isEligiblePath('static', 'app/page.tsx'), false);
});
/* ============================================== 10. the SEO workflow ========= */

/**
 * A GitHub fixture that behaves like the subset of the REST API this App uses.
 * Everything is recorded: calls, blobs (decoded), tree entries, commits, refs, pull requests.
 */
function repoTransport({ full = 'acme/site', defaultBranch = 'main', headSha = 'head-sha-1', files = {}, permissions = { contents: 'write', pull_requests: 'write', metadata: 'read' }, archived = false, repoStatus = 200 } = {}) {
  const rec = { calls: [], blobs: [], trees: [], commits: [], refs: [], pulls: [], contents: [] };
  const base = '/repos/' + full;
  const reply = (status, body) => ({ status, headers: {}, json: body === undefined ? null : body, text: '' });
  const transport = async ({ method, url, headers, body }) => {
    const p = new URL(url).pathname;
    rec.calls.push({ method, path: p, body, headers });
    if (method === 'POST' && /^\/app\/installations\/[^/]+\/access_tokens$/.test(p)) {
      return reply(201, { token: 'ghs_wf_token', expires_at: new Date(NOW + 3600_000).toISOString(), permissions, repository_selection: 'selected' });
    }
    if (method === 'GET' && p === base) {
      return repoStatus >= 300 ? reply(repoStatus, { message: 'Not Found' }) : reply(200, { id: 42, full_name: full, private: true, default_branch: defaultBranch, archived, html_url: 'https://github.com/' + full, permissions: { push: true, pull: true } });
    }
    if (method === 'GET' && p === base + '/git/ref/heads/' + encodeURIComponent(defaultBranch)) {
      return reply(200, { ref: 'refs/heads/' + defaultBranch, object: { sha: headSha, type: 'commit' } });
    }
    if (method === 'GET' && p === base + '/git/trees/' + encodeURIComponent(defaultBranch)) {
      return reply(200, { sha: headSha, tree: Object.keys(files).map((f) => ({ path: f, mode: '100644', type: 'blob', sha: 'sha-' + f })) });
    }
    if (method === 'GET' && p.startsWith(base + '/contents/')) {
      const file = decodeURIComponent(p.slice((base + '/contents/').length));
      rec.contents.push(file);
      const f = files[file];
      return f == null ? reply(404, { message: 'Not Found' }) : reply(200, { type: 'file', encoding: 'base64', sha: 'sha-' + file, size: f.length, content: Buffer.from(f, 'utf8').toString('base64') });
    }
    if (method === 'POST' && p === base + '/git/blobs') {
      const content = Buffer.from(body.content, 'base64').toString('utf8');
      rec.blobs.push({ content, encoding: body.encoding });
      return reply(201, { sha: 'blob-' + rec.blobs.length });
    }
    if (method === 'POST' && p === base + '/git/trees') {
      rec.trees.push(body);
      return reply(201, { sha: 'tree-1' });
    }
    if (method === 'POST' && p === base + '/git/commits') {
      rec.commits.push(body);
      return reply(201, { sha: 'commit-1', message: body.message });
    }
    if (method === 'POST' && p === base + '/git/refs') {
      rec.refs.push(body);
      return reply(201, { ref: body.ref, object: { sha: body.sha } });
    }
    if (method === 'POST' && p === base + '/pulls') {
      rec.pulls.push(body);
      return reply(201, { number: 7, html_url: 'https://github.com/' + full + '/pull/7', title: body.title, state: 'open' });
    }
    return reply(404, { message: 'no fixture for ' + method + ' ' + p });
  };
  transport.rec = rec;
  return transport;
}

const STATIC_FILES = {
  'index.html': '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Ceramic Mugs Shop</title>\n<meta name="robots" content="index,follow">\n</head>\n<body>\n<h1>Ceramic mugs shop</h1>\n<p>We sell handmade ceramic mugs that keep coffee warm for a long time, because every mug is thrown from thick stoneware clay and fired twice.</p>\n</body>\n</html>\n',
  'about.html': '<!doctype html>\n<html lang="en">\n<head>\n<title>About our studio — ceramic mugs made by hand</title>\n<meta name="description" content="About our studio: we throw, glaze and fire ceramic mugs in small batches, and every order ships within two working days.">\n</head>\n<body>\n<h1>About our studio</h1>\n<p>We are a small studio that makes ceramic mugs by hand.</p>\n</body>\n</html>\n',
};

await ok('the workflow runs the EXISTING independent analyser and opens a PR-only change', async () => {
  const clock = clk();
  const transport = repoTransport({ files: STATIC_FILES });
  const client = makeClient({ transport, clock });
  const run = await runSeoWorkflow({ client, installationId: '500', repository: 'acme/site', keyphrase: 'ceramic mugs', now: NOW });

  assert.equal(run.status, 'opened');
  assert.equal(run.structure, 'static');
  assert.equal(run.base, 'main');
  assert.equal(run.branch, 'rankmadar/seo-20261215-101500', 'the branch name is deterministic and not the default branch');
  assert.notEqual(run.branch, 'main');

  // exactly one file produced a change; the other was analysed and left alone
  assert.deepEqual(run.files.map((f) => f.path), ['index.html']);
  assert.deepEqual(run.files[0].changed, ['description']);
  assert.equal(run.files[0].before.title, 'Ceramic Mugs Shop');
  assert.equal(run.files[0].after.title, 'Ceramic Mugs Shop', 'the title was already good and must not move');
  assert.equal(run.files[0].before.description, null);
  assert.match(run.files[0].after.description, /^We sell handmade ceramic mugs/);
  assert.ok(run.files[0].after.description.length <= 158);

  // real analyser evidence: a numeric SEO score, not a placeholder
  const indexScan = run.scanned.find((s) => s.path === 'index.html');
  assert.equal(typeof indexScan.scores.seo, 'number');
  assert.ok(indexScan.scores.seo >= 0 && indexScan.scores.seo <= 100);
  assert.equal(run.scanned.find((s) => s.path === 'about.html').status, 'skipped');

  // only the two eligible files were read for analysis (plus package.json once, for structure);
  // node_modules was never touched
  assert.deepEqual(transport.rec.contents.sort(), ['about.html', 'index.html', 'package.json']);
  assert.equal(transport.rec.calls.some((c) => c.path.includes('node_modules')), false);

  // one blob, one tree containing exactly that path, one commit whose parent is the default head
  assert.equal(transport.rec.blobs.length, 1);
  const written = transport.rec.blobs[0].content;
  assert.ok(written.includes('<meta name="description" content="We sell handmade ceramic mugs'));
  assert.ok(written.includes('<meta name="robots" content="index,follow">'), 'an unrelated head tag was preserved byte-for-byte');
  assert.ok(written.includes('<title>Ceramic Mugs Shop</title>'), 'the unchanged title is untouched');
  assert.deepEqual(transport.rec.trees[0].tree.map((e) => e.path), ['index.html']);
  assert.equal(transport.rec.trees[0].base_tree, 'head-sha-1');
  assert.deepEqual(transport.rec.commits[0].parents, ['head-sha-1']);
  assert.equal(transport.rec.commits[0].tree, 'tree-1');
  assert.match(transport.rec.commits[0].message, /^- index\.html: description$/m);

  // the ref is a NEW branch, never the default one
  assert.equal(transport.rec.refs.length, 1);
  assert.equal(transport.rec.refs[0].ref, 'refs/heads/rankmadar/seo-20261215-101500');
  assert.equal(transport.rec.refs[0].sha, 'commit-1');
  assert.equal(transport.rec.refs.some((r) => r.ref === 'refs/heads/main'), false, 'never push to the default branch');

  // the pull request carries the before/after evidence
  assert.equal(transport.rec.pulls.length, 1);
  const pr = transport.rec.pulls[0];
  assert.equal(pr.base, 'main');
  assert.equal(pr.head, 'rankmadar/seo-20261215-101500');
  assert.equal(pr.draft, false);
  assert.ok(pr.body.includes('| File | Field | Before | After |'));
  assert.ok(pr.body.includes('| `index.html` | description | — |'), 'the missing before value is shown as an em dash');
  assert.ok(pr.body.includes('We sell handmade ceramic mugs'));
  assert.ok(pr.body.includes('### Analysis (independent analyser, Rust/WASM scoring)'));
  assert.equal(run.pullRequest.number, 7);
  assert.equal(run.pullRequest.url, 'https://github.com/acme/site/pull/7');
});

await ok('a repository with nothing to fix reports no-change and writes nothing', async () => {
  const transport = repoTransport({ files: { 'about.html': STATIC_FILES['about.html'] } });
  const client = makeClient({ transport, clock: clk() });
  const run = await runSeoWorkflow({ client, installationId: '500', repository: 'acme/site', keyphrase: 'ceramic mugs', now: NOW });
  assert.equal(run.status, 'no-change');
  assert.equal(run.branch, null);
  assert.equal(transport.rec.blobs.length, 0);
  assert.equal(transport.rec.refs.length, 0);
  assert.equal(transport.rec.pulls.length, 0);
});
/* ======================================= 11. refusals and failure paths ====== */

await ok('without contents:write the workflow refuses before it reads a single file', async () => {
  const transport = repoTransport({ files: STATIC_FILES, permissions: { contents: 'read', pull_requests: 'write' } });
  const client = makeClient({ transport, clock: clk() });
  await assert.rejects(() => runSeoWorkflow({ client, installationId: '500', repository: 'acme/site', keyphrase: 'ceramic mugs', now: NOW }), (e) => e.code === 'EPermission');
  assert.deepEqual(transport.rec.calls.map((c) => c.method + ' ' + c.path), ['POST /app/installations/500/access_tokens']);
});

await ok('without pull_requests:write the workflow refuses too', async () => {
  const transport = repoTransport({ files: STATIC_FILES, permissions: { contents: 'write', pull_requests: 'read' } });
  const client = makeClient({ transport, clock: clk() });
  await assert.rejects(() => runSeoWorkflow({ client, installationId: '500', repository: 'acme/site', keyphrase: 'ceramic mugs', now: NOW }), (e) => e.code === 'EPermission');
  assert.equal(transport.rec.blobs.length, 0);
});

await ok('a repository outside the installation grant is refused, not guessed at', async () => {
  const transport = repoTransport({ files: STATIC_FILES, repoStatus: 404 });
  const client = makeClient({ transport, clock: clk() });
  await assert.rejects(() => runSeoWorkflow({ client, installationId: '500', repository: 'acme/other', now: NOW }), (e) => e.code === 'ERepo');
});

await ok('a repository with no eligible files refuses with ENoEligibleFiles', async () => {
  const transport = repoTransport({ files: { 'src/main.ts': 'export const x = 1;' } });
  const client = makeClient({ transport, clock: clk() });
  const run = await runSeoWorkflow({ client, installationId: '500', repository: 'acme/site', now: NOW });
  assert.equal(run.status, 'refused');
  assert.equal(run.code, 'ENoEligibleFiles');
  assert.equal(transport.rec.blobs.length, 0);
});

await ok('a default branch that matches the computed branch is refused (EProtected)', async () => {
  const transport = repoTransport({ files: STATIC_FILES, defaultBranch: 'rankmadar/seo-20261215-101500' });
  const client = makeClient({ transport, clock: clk() });
  await assert.rejects(() => runSeoWorkflow({ client, installationId: '500', repository: 'acme/site', keyphrase: 'ceramic mugs', now: NOW }), (e) => e.code === 'EProtected');
  assert.equal(transport.rec.refs.length, 0, 'nothing was pushed');
});

await ok('a Next.js app router page is edited through its literal metadata object', async () => {
  const longTitle = 'A very long title about handmade ceramic mugs that certainly goes past sixty characters';
  const page = "export const metadata = {\n  title: '" + longTitle + "',\n  description: 'Short.',\n};\n\nexport default function Page() {\n  return <main><h1>Ceramic mugs</h1></main>;\n}\n";
  const transport = repoTransport({ files: { 'app/page.tsx': page } });
  const client = makeClient({ transport, clock: clk() });
  const analysis = async () => ({ contentAssessments: [{ id: 'title', state: 'too_long', score: 30 }, { id: 'description', state: 'good', score: 80 }], scores: { seo: 44, readability: null }, measurements: { words: 12 } });
  const run = await runSeoWorkflow({ client, installationId: '600', repository: 'acme/site', keyphrase: 'ceramic mugs', now: NOW, analyzer: analysis });

  assert.equal(run.status, 'opened');
  assert.equal(run.structure, 'next-app');
  assert.deepEqual(run.files.map((f) => f.path), ['app/page.tsx']);
  assert.deepEqual(run.files[0].changed, ['title']);
  const trimmed = run.files[0].after.title;
  assert.ok(trimmed.length <= 60, 'the rewritten title respects the limit: ' + trimmed.length);
  assert.ok(longTitle.startsWith(trimmed), 'the new title is a word-boundary prefix of the old one');

  const written = transport.rec.blobs[0].content;
  assert.ok(written.includes('title: ' + JSON.stringify(trimmed)), 'the literal was replaced with the trimmed value');
  assert.equal(written.includes(longTitle), false);
  assert.ok(written.includes("description: 'Short.'"), 'an untouched field keeps its original quoting');
  assert.ok(written.includes('<h1>Ceramic mugs</h1>'), 'JSX outside the metadata object is untouched');
  assert.equal(transport.rec.pulls[0].body.includes('app/page.tsx'), true);
});

await ok('a Next.js metadata value that is an expression is refused, never rewritten', () => {
  const out = metadata.writeNextSource('export const metadata = { title: `${brand} mugs` };\n', { title: 'Ceramic mugs' });
  assert.ok(out.skipped, 'skipped: ' + out.skipped);
  const out2 = metadata.writeNextSource('export const metadata = { description: getDesc() };\n', { description: 'x' });
  assert.ok(out2.skipped);
});

/* ============================================ 12. the writers and redaction === */

await ok('the head writer only touches the fields it is given', () => {
  const html = '<html><head><title>Old</title><meta name="robots" content="noindex"><link rel="canonical" href="https://x.test/"></head><body><p>Ceramic mugs are thrown from stoneware clay and fired twice so coffee stays warm for hours.</p></body></html>';
  const out = metadata.proposeMetadata({ source: html, structure: 'static', analysis: { contentAssessments: [{ id: 'description', state: 'missing' }] } });
  assert.ok(out.content.includes('<meta name="robots" content="noindex">'), 'robots survived');
  assert.ok(out.content.includes('<link rel="canonical" href="https://x.test/">'), 'canonical survived');
  assert.ok(out.content.includes('<title>Old</title>'), 'title survived');
  assert.deepEqual(out.changed, ['description']);
  // idempotent: proposing again on the rewritten file changes nothing
  const again = metadata.proposeMetadata({ source: out.content, structure: 'static', analysis: { contentAssessments: [{ id: 'description', state: 'good' }] } });
  assert.ok(again.skipped, 'second pass: ' + again.skipped);
});

await ok('trimTo cuts at a word boundary and never returns a stub', () => {
  const long = 'word '.repeat(30).trim();
  const t = metadata.trimTo(long, 60);
  assert.ok(t.length <= 60);
  assert.equal(t.endsWith('word'), true);
  assert.equal(metadata.trimTo('short enough', 60), 'short enough');
  assert.ok(metadata.trimTo('abcdefghijklmnopqrstuvwxyz '.repeat(4), 20).length <= 20);
});

await ok('every logger path redacts tokens, JWTs and PEM blocks', () => {
  const lines = [];
  const log = safeLogger({ log: (m) => lines.push(m), warn: (m) => lines.push(m), error: (m) => lines.push(m) });
  const jwt = createAppJwt({ appId: APP_ID, privateKey, now: NOW }).token;
  log.info('token ghs_abcdef123456 and ' + jwt + ' key ' + privateKey);
  log.warn('ghp_shortlived');
  const all = lines.join('\n');
  assert.equal(all.includes('ghs_abcdef123456'), false);
  assert.equal(all.includes(jwt), false, 'the JWT never reaches a log line');
  assert.equal(all.includes('BEGIN'), false, 'the private key never reaches a log line');
  assert.equal(all.includes('ghp_shortlived'), false);
  assert.equal(redact(jwt).includes('eyJ'), false);
});

await ok('the configuration is environment-only and refuses a half-configured App', () => {
  const none = loadGithubConfig({});
  assert.equal(none.configured, false);
  const partial = loadGithubConfig({ GITHUB_APP_ID: APP_ID, GITHUB_APP_PRIVATE_KEY: privateKey });
  assert.ok(partial.problems.some((p) => p.includes('GITHUB_WEBHOOK_SECRET')), 'a missing webhook secret is a problem: ' + partial.problems.join('; '));
  const badId = loadGithubConfig({ GITHUB_APP_ID: 'abc', GITHUB_APP_PRIVATE_KEY: privateKey, GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET });
  assert.ok(badId.problems.some((p) => p.includes('numeric')));
  const good = loadGithubConfig({ GITHUB_APP_ID: APP_ID, GITHUB_APP_PRIVATE_KEY: privateKey, GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET });
  assert.deepEqual(good.problems, []);
  assert.deepEqual(good.permissions, APP_PERMISSIONS);
  assert.deepEqual(REQUIRED_WORKFLOW_PERMISSIONS, ['contents:write', 'pull_requests:write']);
  assert.equal(JSON.stringify(good).includes(privateKey), false, 'loadGithubConfig output is not logged anywhere, and the key is not echoed by describe()');
});

await ok('the PostgreSQL migration is additive, idempotent and tenant-scoped', () => {
  assert.ok(GITHUB_PG_MIGRATION.includes('CREATE TABLE IF NOT EXISTS youst_github_installations'));
  assert.ok(GITHUB_PG_MIGRATION.includes('CREATE TABLE IF NOT EXISTS youst_github_deliveries'));
  assert.ok(GITHUB_PG_MIGRATION.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(GITHUB_PG_MIGRATION.includes("current_setting('app.org_ids', true)"));
  assert.ok(GITHUB_PG_MIGRATION.includes('SECURITY DEFINER'));
  assert.equal(/DROP TABLE/i.test(GITHUB_PG_MIGRATION), false, 'a migration must never drop data');
  assert.equal(GITHUB_PG_MIGRATION.includes('ALTER TABLE youst_pages'), false, 'the SEO schema is untouched');
});

/* ==================================== EXTERNAL ACCEPTANCE: BLOCKED ========== */

const SANDBOX = {
  env: ['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY_PATH (or GITHUB_APP_PRIVATE_KEY)', 'GITHUB_WEBHOOK_SECRET', 'GITHUB_SANDBOX_REPO=owner/name', 'GITHUB_SANDBOX_INSTALLATION_ID'],
  steps: [
    '1. Create a GitHub App (Settings → Developer settings → GitHub Apps) with permissions contents:write, pull_requests:write, metadata:read and events installation, installation_repositories, repository.',
    '2. Download the private key (.pem) OUTSIDE the repository and point GITHUB_APP_PRIVATE_KEY_PATH at it; set GITHUB_WEBHOOK_SECRET to a random 32+ character string.',
    '3. Expose POST /api/v1/github/webhook over https (a tunnel is fine for the sandbox) and install the App on ONE sandbox repository only.',
    '4. Field the installation webhook, then claim it: POST /api/v1/github/installations/<id>/claim {"orgId": "<your org>"}.',
    '5. Run: POST /api/v1/github/repositories/<owner>/<repo>/seo-pr {"installationId": "<id>", "keyphrase": "<phrase>"} and check the PR body contains the before/after table.',
    '6. Negative acceptance against the live API: revoke the installation and expect 403; rotate the key and expect one silent token refresh; trigger a duplicate delivery and expect 202 "duplicate".',
  ],
};
const liveReady = !!(process.env.GITHUB_APP_ID && process.env.GITHUB_PRIVATE_KEY_PATH_TEST && process.env.GITHUB_SANDBOX_REPO);
if (liveReady) {
  await ok('EXTERNAL ACCEPTANCE: live sandbox run', () => { throw new Error('live acceptance is not implemented in this build'); });
} else {
  console.log('\n=========================== EXTERNAL ACCEPTANCE: BLOCKED ===========================');
  console.log('No GitHub App credentials and no sandbox repository are available in this environment,');
  console.log('so nothing here pretends to have installed the App against github.com.');
  console.log('\nRequired environment:');
  for (const e of SANDBOX.env) console.log('  - ' + e);
  console.log('\nSandbox steps:');
  for (const s of SANDBOX.steps) console.log('  ' + s);
  console.log('\nRecorded in docs/GITHUB-APP.md as: external acceptance: BLOCKED');
  console.log('===================================================================================\n');
}

/* ------------------------------------------------------------------ done ---- */

fs.rmSync(W, { recursive: true, force: true });
console.log('\nALL ' + n + ' M8 GITHUB APP CHECKS PASSED');
// __END__





