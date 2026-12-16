#!/usr/bin/env node
/**
 * M10 provider integrations — Search Console, PageSpeed/CrUX, IndexNow.
 *
 * The whole suite is offline. `globalThis.fetch` is replaced with a function that throws before any
 * module runs, so a test that accidentally reaches for the network fails loudly instead of quietly
 * succeeding on a developer machine that happens to have credentials.
 *
 * Both halves of the contract are asserted:
 *   1. the requests we build (URL, method, body, headers, token exchange, property encoding)
 *   2. the answers we return — exact numbers on `ok`, and `needs_credentials` / `rate_limited` /
 *      `unavailable` with `value: null` (never zeros) everywhere else
 *
 * Provider payloads live in tests/fixtures/m10 and are written to the documented contract. They are
 * NOT captured from a live account: no Google or IndexNow credentials exist in this environment, so
 * a real provider call is blocked and documented as such in docs/INTEGRATIONS.md.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const NETWORK_BLOCKED = () => { throw new Error('network access is disabled in this suite'); };
globalThis.fetch = NETWORK_BLOCKED;

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const load = (rel) => import(pathToFileURL(path.join(root, rel)).href);

const integ = await load('packages/rankmadar-integrations/src/index.mjs');
const { createIntegrations } = await load('server/integrations.mjs');

const fixture = (name) => JSON.parse(fs.readFileSync(path.join(here, 'fixtures/m10', name), 'utf8'));
const gscRows = fixture('gsc-search-analytics.json');
const psiRun = fixture('psi-run.json');
const cruxRecord = fixture('crux-record.json');
const indexnowResponses = fixture('indexnow-responses.json');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('\u2713', name); };

/** A fetch-like recorder. `handler(url, init, callIndex)` returns {status, body, headers}. */
function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), method: (init && init.method) || 'GET', body: init && init.body, headers: (init && init.headers) || {} });
    const out = await handler(String(url), init || {}, calls.length - 1);
    const status = out.status == null ? 200 : out.status;
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: Object.assign({}, out.headers || {}),
      text: async () => (typeof out.body === 'string' ? out.body : JSON.stringify(out.body === undefined ? {} : out.body)),
    };
  };
  fn.calls = calls;
  return fn;
}

/** Fake clock: time only moves when a test moves it. */
function clockAt(start = 1_760_000_000_000) {
  let now = start;
  const fn = () => now;
  fn.advance = (ms) => { now += ms; };
  return fn;
}

const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const CREDENTIAL = {
  client_email: 'rankmadar-test@example.iam.gserviceaccount.com',
  private_key: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }),
};
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const Q = '2026-01-01';
const Q2 = '2026-01-28';

const tokenOk = (extra = {}) => ({ status: 200, body: Object.assign({ access_token: 'ACCESS-TOKEN', expires_in: 3600, token_type: 'Bearer' }, extra) });

/* ================================================================ transport ==== */

await ok('the transport is the only network path, and global fetch is never used', async () => {
  const net = fakeFetch(() => tokenOk());
  const transport = integ.createTransport({ fetchImpl: net, clock: () => 1_760_000_000_000 });
  const res = await transport.request(TOKEN_URL, { method: 'POST', body: 'x' });
  assert.equal(res.status, 200);
  assert.equal(res.json.access_token, 'ACCESS-TOKEN');
  assert.equal(net.calls.length, 1);
  // globalThis.fetch still throws: nothing in this suite can reach the network
  assert.throws(() => globalThis.fetch('https://example.com'), /network access is disabled/);
});

await ok('a 429 Retry-After is parsed as milliseconds, and an HTTP date is honoured too', async () => {
  assert.equal(integ.parseRetryAfter('30'), 30000);
  assert.equal(integ.parseRetryAfter('Wed, 21 Oct 2026 07:28:00 GMT', Date.parse('Wed, 21 Oct 2026 07:27:00 GMT')), 60000);
  assert.equal(integ.parseRetryAfter(''), null);
});

/* ====================================================================== vault ==== */

await ok('the vault refuses to store a provider secret when no encryption key is configured', async () => {
  const vault = integ.createVault({ port: integ.memoryPort() });
  assert.equal(vault.encrypted, false);
  let error = null;
  try { await vault.put({ tenantId: 'org1', websiteId: 'web1', kind: 'gsc_service_account', value: '{"a":1}' }); }
  catch (e) { error = e; }
  assert.ok(error, 'a write without a key must throw');
  assert.equal(error.code, 'ENOKEY');
  assert.match(error.message, /refusing to store a provider secret unencrypted/);
});

await ok('with a key, secrets are AES-256-GCM encrypted at rest, decrypt per tenant+website, and isolated', async () => {
  const port = integ.memoryPort();
  const key = crypto.randomBytes(32);
  const vault = integ.createVault({ port, key });
  assert.equal(vault.encrypted, true);

  await vault.put({ tenantId: 'org1', websiteId: 'web1', kind: 'psi_api_key', value: 'SECRET-PSI-KEY' });
  await vault.put({ tenantId: 'org1', websiteId: 'web2', kind: 'psi_api_key', value: 'OTHER-WEBSITE' });

  const stored = await port.get('secret:org1:web1:psi_api_key');
  assert.match(stored.blob, /^v1:/, 'the stored blob uses the project’s existing versioned AES-256-GCM format');
  assert.equal(JSON.stringify(stored).includes('SECRET-PSI-KEY'), false, 'the plaintext must not appear in storage');
  assert.equal(stored.fingerprint.length, 12);

  const read = await vault.get({ tenantId: 'org1', websiteId: 'web1', kind: 'psi_api_key' });
  assert.equal(read.value, 'SECRET-PSI-KEY');
  assert.equal((await vault.get({ tenantId: 'org1', websiteId: 'web2', kind: 'psi_api_key' })).value, 'OTHER-WEBSITE');
  assert.equal(await vault.get({ tenantId: 'org2', websiteId: 'web1', kind: 'psi_api_key' }), null, 'another tenant cannot read it');

  const status = await vault.status({ tenantId: 'org1', websiteId: 'web1' });
  assert.equal(status.secrets.psi_api_key.configured, true);
  assert.equal(status.secrets.gsc_service_account.configured, false);
});

/* ======================================================================== gsc ==== */

await ok('GSC without a credential returns needs_credentials and performs no request', async () => {
  const net = fakeFetch(() => { throw new Error('GSC must not call the network without credentials'); });
  const gsc = integ.createSearchConsole({ transport: integ.createTransport({ fetchImpl: net }), property: 'sc-domain:example.com' });
  const out = await gsc.query({ startDate: Q, endDate: Q2, dimensions: ['query'] });
  assert.equal(out.state, 'needs_credentials');
  assert.deepEqual(out.missing, ['gsc_service_account']);
  assert.equal(out.value, null);
  assert.deepEqual(integ.fabricatedNumbers(out), [], 'a missing credential must not produce numbers');
  assert.equal(net.calls.length, 0);
});

await ok('GSC signature: a three-part RS256 JWT that verifies and carries scope/audience/expiry', async () => {
  const { assertion, claims } = integ.buildAssertion(CREDENTIAL, { now: 1_700_000_000_000 });
  const parts = assertion.split('.');
  assert.equal(parts.length, 3);
  assert.equal(JSON.parse(Buffer.from(parts[0], 'base64url').toString()).alg, 'RS256');
  assert.equal(claims.iss, CREDENTIAL.client_email);
  assert.equal(claims.aud, TOKEN_URL);
  assert.equal(claims.exp - claims.iat, 3600);
  assert.match(claims.scope, /webmasters\.readonly/);
  const verified = crypto.createVerify('RSA-SHA256').update(parts[0] + '.' + parts[1]).verify(rsa.publicKey, Buffer.from(parts[2], 'base64url'));
  assert.equal(verified, true, 'the assertion must verify against the public key');
});

await ok('GSC query: real URL/body contract, exact row mapping, and the token is reused', async () => {
  const net = fakeFetch((url) => {
    if (url === TOKEN_URL) return tokenOk();
    if (url.includes('/searchAnalytics/query')) return { status: 200, body: gscRows };
    throw new Error('unexpected URL ' + url);
  });
  const clock = clockAt();
  const gsc = integ.createSearchConsole({ transport: integ.createTransport({ fetchImpl: net, clock }), credential: CREDENTIAL, property: 'sc-domain:example.com', clock });

  const out = await gsc.query({ startDate: Q, endDate: Q2, dimensions: ['query'], rowLimit: 5 });
  assert.equal(out.state, 'ok');
  assert.deepEqual(out.value.rows, gscRows.rows.map((r) => ({ keys: r.keys, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position })));

  assert.equal(net.calls[0].url, TOKEN_URL);
  assert.equal(net.calls[0].method, 'POST');
  const tokenBody = new URLSearchParams(net.calls[0].body);
  assert.equal(tokenBody.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  assert.equal(tokenBody.get('assertion').split('.').length, 3);

  assert.equal(net.calls[1].url, 'https://searchconsole.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.com/searchAnalytics/query');
  assert.equal(net.calls[1].headers.authorization, 'Bearer ACCESS-TOKEN');
  assert.deepEqual(JSON.parse(net.calls[1].body), { startDate: Q, endDate: Q2, dimensions: ['query'], rowLimit: 5, startRow: 0, type: 'web' });

  const second = await gsc.query({ startDate: Q, endDate: Q2, dimensions: ['page'] });
  assert.equal(second.state, 'ok');
  assert.equal(net.calls.filter((c) => c.url === TOKEN_URL).length, 1, 'the access token is cached, not re-minted per call');
});

await ok('GSC: a stored access token from the vault is reused by a new client instance (per tenant+website)', async () => {
  const net = fakeFetch((url) => (url === TOKEN_URL ? tokenOk() : { status: 200, body: gscRows }));
  const clock = clockAt();
  const vault = integ.createVault({ port: integ.memoryPort(), key: crypto.randomBytes(32) });
  const make = () => integ.createSearchConsole({ transport: integ.createTransport({ fetchImpl: net, clock }), vault, tenantId: 'org1', websiteId: 'web1', credential: CREDENTIAL, property: 'https://example.com/', clock });
  await make().query({ startDate: Q, endDate: Q2, dimensions: ['query'] });
  assert.equal(net.calls.filter((c) => c.url === TOKEN_URL).length, 1);
  const stored = await vault.get({ tenantId: 'org1', websiteId: 'web1', kind: 'gsc_access_token' });
  assert.equal(stored.value, 'ACCESS-TOKEN');
  assert.ok(Date.parse(stored.expiresAt) > clock());

  await make().query({ startDate: Q, endDate: Q2, dimensions: ['query'] });   // new instance, same vault
  assert.equal(net.calls.filter((c) => c.url === TOKEN_URL).length, 1, 'the second client read the token instead of minting a new one');
});

await ok('GSC: 429 → rate_limited with retryAfterMs; 403 → needs_credentials; no numbers either way', async () => {
  const net429 = fakeFetch((url) => (url === TOKEN_URL ? tokenOk() : { status: 429, body: { error: { status: 'RESOURCE_EXHAUSTED', message: 'quota' } }, headers: { 'retry-after': '30' } }));
  const limited = await integ.createSearchConsole({ transport: integ.createTransport({ fetchImpl: net429 }), credential: CREDENTIAL, property: 'sc-domain:example.com' })
    .query({ startDate: Q, endDate: Q2, dimensions: ['query'] });
  assert.equal(limited.state, 'rate_limited');
  assert.equal(limited.retryAfterMs, 30000);
  assert.equal(limited.value, null);
  assert.deepEqual(integ.fabricatedNumbers(limited), []);

  const net403 = fakeFetch((url) => (url === TOKEN_URL ? tokenOk() : { status: 403, body: { error: { status: 'PERMISSION_DENIED', message: 'User does not have sufficient permission for site' } } }));
  const denied = await integ.createSearchConsole({ transport: integ.createTransport({ fetchImpl: net403 }), credential: CREDENTIAL, property: 'sc-domain:example.com' })
    .query({ startDate: Q, endDate: Q2, dimensions: ['query'] });
  assert.equal(denied.state, 'needs_credentials');
  assert.match(denied.detail, /PERMISSION_DENIED/);
  assert.deepEqual(integ.fabricatedNumbers(denied), []);
});

await ok('GSC: rejected service account (invalid_grant) is needs_credentials, not unavailable', async () => {
  const net = fakeFetch(() => ({ status: 400, body: { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' } }));
  const out = await integ.createSearchConsole({ transport: integ.createTransport({ fetchImpl: net }), credential: CREDENTIAL, property: 'sc-domain:example.com' })
    .query({ startDate: Q, endDate: Q2, dimensions: ['query'] });
  assert.equal(out.state, 'needs_credentials');
  assert.match(out.detail, /Invalid JWT Signature/);
});

await ok('GSC: invalid dates, ranges, dimensions and type are unavailable(invalid_request) — never a silent query', async () => {
  const net = fakeFetch(() => tokenOk());
  const gsc = integ.createSearchConsole({ transport: integ.createTransport({ fetchImpl: net }), credential: CREDENTIAL, property: 'sc-domain:example.com' });
  assert.equal((await gsc.query({ startDate: '2026-1-1', endDate: Q2, dimensions: ['query'] })).reason, 'invalid_request');
  assert.equal((await gsc.query({ startDate: Q2, endDate: Q, dimensions: ['query'] })).reason, 'invalid_request');
  assert.equal((await gsc.query({ startDate: Q, endDate: Q2, dimensions: ['nonsense'] })).reason, 'invalid_request');
  assert.equal((await gsc.query({ startDate: Q, endDate: Q2, dimensions: ['query'], type: 'fax' })).reason, 'invalid_request');
  assert.equal(net.calls.filter((c) => c.url.includes('searchAnalytics')).length, 0, 'a rejected request must not reach the provider');
});

await ok('GSC: the default range ends 3 days before the clock (Google’s data lag)', async () => {
  const clock = clockAt(Date.parse('2026-02-10T12:00:00Z'));
  const net = fakeFetch((url) => (url === TOKEN_URL ? tokenOk() : { status: 200, body: { rows: [] } }));
  const gsc = integ.createSearchConsole({ transport: integ.createTransport({ fetchImpl: net, clock }), credential: CREDENTIAL, property: 'sc-domain:example.com', clock });
  const out = await gsc.topQueries();
  assert.equal(out.state, 'ok');
  assert.equal(out.value.endDate, '2026-02-07');
  assert.equal(out.value.startDate, '2026-01-11');
  assert.deepEqual(out.value.rows, [], 'an empty property returns zero rows, not invented ones');
});

await ok('GSC property selection is validated instead of guessed', async () => {
  assert.deepEqual(integ.normaliseProperty('https://Example.com'), { ok: true, property: 'https://example.com/' });
  assert.deepEqual(integ.normaliseProperty('https://example.com/blog'), { ok: true, property: 'https://example.com/blog/' });
  assert.deepEqual(integ.normaliseProperty('sc-domain:Example.COM'), { ok: true, property: 'sc-domain:example.com' });
  assert.equal(integ.normaliseProperty('example.com').ok, false);
  assert.equal(integ.normaliseProperty('ftp://example.com').ok, false);
  const gsc = integ.createSearchConsole({ transport: integ.createTransport({ fetchImpl: fakeFetch(() => tokenOk()) }), credential: CREDENTIAL });
  const bad = gsc.useProperty('example.com');
  assert.equal(bad.state, 'unavailable');
  assert.equal(bad.reason, 'invalid_property');
  assert.equal(gsc.useProperty('sc-domain:example.com').state, 'ok');
  assert.equal(gsc.property, 'sc-domain:example.com');
});

/* ======================================================================== psi ==== */

await ok('PageSpeed without a key returns needs_credentials (not a zero score) and never calls out', async () => {
  const net = fakeFetch(() => { throw new Error('must not be called'); });
  const psi = integ.createPsi({ transport: integ.createTransport({ fetchImpl: net }) });
  const out = await psi.pageSpeed({ url: 'https://example.com/', strategy: 'mobile' });
  assert.equal(out.state, 'needs_credentials');
  assert.deepEqual(out.missing, ['psi_api_key']);
  assert.equal(out.value, null);
  assert.deepEqual(integ.fabricatedNumbers(out), []);
  assert.equal(net.calls.length, 0);
});

await ok('PSI keeps lab and field distinct and maps exact metric values', async () => {
  const net = fakeFetch(() => ({ status: 200, body: psiRun }));
  const psi = integ.createPsi({ transport: integ.createTransport({ fetchImpl: net }), key: 'KEY', clock: clockAt() });
  const out = await psi.pageSpeed({ url: 'https://example.com/', strategy: 'mobile' });
  assert.equal(out.state, 'ok');
  const v = out.value;

  assert.deepEqual(v.lab.metrics, { LCP: 3100, CLS: 0.05, TBT: 240, FCP: 1900, TTFB: 120 });
  assert.equal(v.lab.performance, 42);
  assert.equal(v.lab.seo, 100);
  assert.deepEqual(v.lab.missing, []);
  assert.equal(v.lab.lighthouseVersion, '12.6.0');
  assert.equal(v.strategy, 'mobile');

  assert.equal(v.fieldState, 'ok');
  assert.equal(v.field.metrics.LCP.p75, 2900);
  assert.equal(v.field.metrics.LCP.rating, 'needs-improvement');
  assert.equal(v.field.metrics.LCP.good, 71);
  assert.equal(v.field.metrics.LCP.needsWork, 19);
  assert.equal(v.field.metrics.LCP.poor, 10);
  assert.equal(v.field.overall, 'AVERAGE');
  assert.equal(v.fieldSource, 'url');
  assert.notEqual(v.lab.metrics.LCP, v.field.metrics.LCP.p75, 'lab and field are different numbers from different sources');

  assert.match(net.calls[0].url, /^https:\/\/www\.googleapis\.com\/pagespeedonline\/v5\/runPagespeed\?/);
  const q = new URL(net.calls[0].url).searchParams;
  assert.equal(q.get('url'), 'https://example.com/');
  assert.equal(q.get('strategy'), 'mobile');
  assert.deepEqual(q.getAll('category'), ['performance', 'seo']);
  assert.equal(q.get('key'), 'KEY');
});

await ok('PSI with no field data reports fieldState unavailable and fieldReason instead of zeros', async () => {
  const noField = Object.assign({}, psiRun);
  delete noField.loadingExperience;
  const net = fakeFetch(() => ({ status: 200, body: noField }));
  const out = await integ.createPsi({ transport: integ.createTransport({ fetchImpl: net }), key: 'KEY', clock: clockAt() }).pageSpeed({ url: 'https://example.com/' });
  assert.equal(out.state, 'ok');
  assert.equal(out.value.field, null);
  assert.equal(out.value.fieldState, 'unavailable');
  assert.equal(out.value.fieldReason, 'no_field_data');
  assert.equal(JSON.stringify(out.value.field), 'null');
});

await ok('PSI runtime error (200 without lighthouseResult) is unavailable(lighthouse_error), not a score', async () => {
  const net = fakeFetch(() => ({ status: 200, body: { error: { message: 'Lighthouse returned error: FAILED_DOCUMENT_REQUEST' } } }));
  const out = await integ.createPsi({ transport: integ.createTransport({ fetchImpl: net }), key: 'KEY', clock: clockAt() }).pageSpeed({ url: 'https://example.com/' });
  assert.equal(out.state, 'unavailable');
  assert.equal(out.reason, 'lighthouse_error');
  assert.deepEqual(integ.fabricatedNumbers(out), []);
});

await ok('CrUX: a 404 is unavailable(no_field_data), and a real record maps its p75 values', async () => {
  const missing = await integ.createPsi({
    transport: integ.createTransport({ fetchImpl: fakeFetch(() => ({ status: 404, body: { error: { status: 'NOT_FOUND', message: 'chrome ux report data not found' } } })) }),
    key: 'KEY', clock: clockAt(),
  }).crux({ origin: 'https://example.com' });
  assert.equal(missing.state, 'unavailable');
  assert.equal(missing.reason, 'no_field_data');
  assert.equal(missing.value, null);
  assert.deepEqual(integ.fabricatedNumbers(missing), []);

  const net = fakeFetch(() => ({ status: 200, body: cruxRecord }));
  const out = await integ.createPsi({ transport: integ.createTransport({ fetchImpl: net }), key: 'KEY', clock: clockAt() }).crux({ origin: 'https://example.com', formFactor: 'PHONE' });
  assert.equal(out.state, 'ok');
  assert.equal(out.value.metrics.LCP.p75, 3100);
  assert.equal(out.value.metrics.LCP.rating, 'needs-improvement');
  assert.equal(out.value.metrics.CLS.p75, 0.07);
  assert.equal(out.value.metrics.CLS.rating, 'good');
  assert.equal(out.value.metrics.INP.p75, 540);
  assert.equal(out.value.metrics.INP.rating, 'poor');
  assert.equal(out.value.scope, 'origin');
  assert.equal(out.value.formFactor, 'PHONE');
  assert.deepEqual(JSON.parse(net.calls[0].body), { origin: 'https://example.com', formFactor: 'PHONE' });
  assert.match(net.calls[0].url, /records:queryRecord\?key=KEY$/);
});

await ok('PSI caching: 12h TTL on the injected clock, then a real refetch', async () => {
  const net = fakeFetch(() => ({ status: 200, body: psiRun }));
  const clock = clockAt();
  const psi = integ.createPsi({ transport: integ.createTransport({ fetchImpl: net, clock }), key: 'KEY', clock });
  const first = await psi.pageSpeed({ url: 'https://example.com/' });
  assert.equal(first.cached, false);
  clock.advance(11 * 60 * 60 * 1000);
  const cached = await psi.pageSpeed({ url: 'https://example.com/' });
  assert.equal(cached.cached, true);
  assert.deepEqual(cached.value.lab.metrics, first.value.lab.metrics);
  assert.equal(net.calls.length, 1, 'inside the TTL the provider is not called again');
  clock.advance(2 * 60 * 60 * 1000);          // now past 12h
  const fresh = await psi.pageSpeed({ url: 'https://example.com/' });
  assert.equal(fresh.cached, false);
  assert.equal(net.calls.length, 2);
  assert.equal(psi.ttl.psi, integ.PSI_CACHE_TTL_MS);
  assert.equal(psi.ttl.crux, integ.CRUX_CACHE_TTL_MS);
});

await ok('PSI rate limiting: a 429 after the TTL is rate_limited with the stale answer only as lastKnown', async () => {
  const clock = clockAt();
  let limited = false;
  const net = fakeFetch(() => (limited ? { status: 429, body: { error: { status: 'RESOURCE_EXHAUSTED' } }, headers: { 'retry-after': '60' } } : { status: 200, body: psiRun }));
  const psi = integ.createPsi({ transport: integ.createTransport({ fetchImpl: net, clock }), key: 'KEY', clock });
  await psi.pageSpeed({ url: 'https://example.com/' });
  clock.advance(13 * 60 * 60 * 1000);
  limited = true;
  const out = await psi.pageSpeed({ url: 'https://example.com/' });
  assert.equal(out.state, 'rate_limited');
  assert.equal(out.retryAfterMs, 60000);
  assert.equal(out.value, null);
  assert.ok(out.lastKnown && out.lastKnown.stale === true, 'the stale answer is labelled, not served as current');
  // lastKnown is a previous real answer, deliberately kept and labelled; the refusal itself carries no numbers.
  assert.deepEqual(integ.fabricatedNumbers(Object.assign({}, out, { lastKnown: null })), []);
});

await ok('PSI rejects an unknown strategy and a relative URL without calling the provider', async () => {
  const net = fakeFetch(() => ({ status: 200, body: psiRun }));
  const psi = integ.createPsi({ transport: integ.createTransport({ fetchImpl: net }), key: 'KEY', clock: clockAt() });
  assert.equal((await psi.pageSpeed({ url: 'https://example.com/', strategy: 'tablet' })).reason, 'invalid_request');
  assert.equal((await psi.pageSpeed({ url: '/relative' })).reason, 'invalid_request');
  assert.equal((await psi.crux({ url: 'https://example.com/', formFactor: 'WATCH' })).reason, 'invalid_request');
  assert.equal(net.calls.length, 0);
});

/* =================================================================== indexnow ==== */

const IN_KEY = 'abc123def456abc123def456abc123de';

await ok('IndexNow keys are generated in the protocol’s alphabet and validated', async () => {
  const key = integ.generateKey();
  assert.match(key, /^[A-Za-z0-9-]{8,128}$/);
  assert.equal(key.length, 32);
  assert.equal(integ.validateKey(key).valid, true);
  assert.equal(integ.validateKey('short').valid, false);
  assert.equal(integ.validateKey('has space here').valid, false);
  assert.equal(integ.verifyKeyText(key + '\n', key).valid, true);
  assert.equal(integ.verifyKeyText('other-key', key).valid, false);
  assert.equal(integ.verifyKeyText('', key).valid, false);
});

await ok('IndexNow submit: the request body is the documented one, and the audit record is kept', async () => {
  const net = fakeFetch(() => ({ status: indexnowResponses.accepted.status, body: indexnowResponses.accepted.body }));
  const client = integ.createIndexNow({ transport: integ.createTransport({ fetchImpl: net }), key: IN_KEY, host: 'example.com', clock: clockAt() });
  const out = await client.submit({ urls: ['https://example.com/a', 'https://example.com/b', 'https://example.com/a'] });
  assert.equal(out.state, 'ok');
  assert.equal(out.value.accepted, true);
  assert.equal(out.value.keyValidationPending, false);
  assert.equal(out.value.urlCount, 2, 'duplicate URLs are collapsed');
  assert.match(out.note, /does not mean the URLs are indexed/);

  assert.equal(net.calls[0].url, 'https://api.indexnow.org/indexnow');
  assert.equal(net.calls[0].method, 'POST');
  assert.deepEqual(JSON.parse(net.calls[0].body), {
    host: 'example.com',
    key: IN_KEY,
    keyLocation: 'https://example.com/' + IN_KEY + '.txt',
    urlList: ['https://example.com/a', 'https://example.com/b'],
  });
  assert.equal(client.audit.length, 1);
  assert.equal(client.audit[0].state, 'accepted');
  assert.equal(client.audit[0].urlCount, 2);
  assert.equal(client.audit[0].httpStatus, 200);
  assert.equal(client.audit[0].keyLocation, 'https://example.com/' + IN_KEY + '.txt');
});

await ok('IndexNow 202 is accepted-with-pending-key-validation, not a failure', async () => {
  const out = await integ.createIndexNow({
    transport: integ.createTransport({ fetchImpl: fakeFetch(() => ({ status: 202, body: '' })) }), key: IN_KEY, host: 'example.com', clock: clockAt(),
  }).submit({ urls: ['https://example.com/a'] });
  assert.equal(out.state, 'ok');
  assert.equal(out.value.httpStatus, 202);
  assert.equal(out.value.keyValidationPending, true);
});

await ok('IndexNow retries 429 with exponential backoff on an injected sleep (no real waiting)', async () => {
  const delays = [];
  let calls = 0;
  const net = fakeFetch(() => {
    calls++;
    return calls < 3 ? { status: 429, body: indexnowResponses.tooManyRequests.body } : { status: 200, body: '' };
  });
  const out = await integ.createIndexNow({
    transport: integ.createTransport({ fetchImpl: net }), key: IN_KEY, host: 'example.com', clock: clockAt(),
    sleep: async (ms) => { delays.push(ms); }, attempts: 3, baseDelayMs: 500,
  }).submit({ urls: ['https://example.com/a'] });
  assert.equal(out.state, 'ok');
  assert.deepEqual(delays, [500, 1000], 'backoff is 500ms then 1000ms');
  assert.deepEqual(out.attempts, 3);
  assert.deepEqual(out.delaysMs, [500, 1000]);
  assert.equal(net.calls.length, 3);
});

await ok('IndexNow exhausted retries end in rate_limited with no fabricated result', async () => {
  const net = fakeFetch(() => ({ status: 429, body: 'Too Many Requests', headers: { 'retry-after': '120' } }));
  const out = await integ.createIndexNow({
    transport: integ.createTransport({ fetchImpl: net }), key: IN_KEY, host: 'example.com', clock: clockAt(),
    sleep: async () => {}, attempts: 2,
  }).submit({ urls: ['https://example.com/a'] });
  assert.equal(out.state, 'rate_limited');
  assert.equal(out.value, null);
  assert.match(out.detail, /after 2 attempts/);
  assert.equal(net.calls.length, 2);
});

await ok('IndexNow refusals map to the right state (403 key, 422 host, 400 body)', async () => {
  const make = (status, body) => integ.createIndexNow({ transport: integ.createTransport({ fetchImpl: fakeFetch(() => ({ status, body })) }), key: IN_KEY, host: 'example.com', clock: clockAt() });
  const key = await make(403, 'Forbidden').submit({ urls: ['https://example.com/a'] });
  assert.equal(key.state, 'needs_credentials');
  const host = await make(422, 'Unprocessable Entity').submit({ urls: ['https://example.com/a'] });
  assert.equal(host.state, 'unavailable');
  assert.equal(host.reason, 'host_or_key_mismatch');
  const bad = await make(400, 'Bad Request').submit({ urls: ['https://example.com/a'] });
  assert.equal(bad.state, 'unavailable');
  assert.equal(bad.reason, 'bad_request');
  for (const r of [key, host, bad]) assert.deepEqual(integ.fabricatedNumbers(r), []);
});

await ok('IndexNow validates URLs locally: wrong host, too many, or non-absolute never reach the provider', async () => {
  const net = fakeFetch(() => ({ status: 200, body: '' }));
  const client = integ.createIndexNow({ transport: integ.createTransport({ fetchImpl: net }), key: IN_KEY, host: 'example.com', clock: clockAt() });
  assert.equal((await client.submit({ urls: ['https://other.example/a'] })).reason, 'invalid_request');
  assert.equal((await client.submit({ urls: ['/relative'] })).reason, 'invalid_request');
  assert.equal((await client.submit({ urls: [] })).reason, 'invalid_request');
  assert.equal((await client.submit({ urls: Array.from({ length: integ.INDEXNOW_MAX_URLS + 1 }, (_, i) => 'https://example.com/p' + i) })).reason, 'invalid_request');
  assert.equal(net.calls.length, 0);
});

await ok('IndexNow without a key is needs_credentials, and the key file is verified when present', async () => {
  const noKey = await integ.createIndexNow({ transport: integ.createTransport({ fetchImpl: fakeFetch(() => ({ status: 200, body: '' })) }), host: 'example.com', clock: clockAt() }).submit({ urls: ['https://example.com/a'] });
  assert.equal(noKey.state, 'needs_credentials');
  assert.deepEqual(noKey.missing, ['indexnow_key']);

  const good = await integ.createIndexNow({ transport: integ.createTransport({ fetchImpl: fakeFetch(() => ({ status: 200, body: IN_KEY + '\n' })) }), key: IN_KEY, host: 'example.com', clock: clockAt() }).verify();
  assert.equal(good.state, 'ok');
  assert.equal(good.value.checked, true);

  const missingFile = await integ.createIndexNow({ transport: integ.createTransport({ fetchImpl: fakeFetch(() => ({ status: 404, body: 'Not Found' })) }), key: IN_KEY, host: 'example.com', clock: clockAt() }).verify();
  assert.equal(missingFile.state, 'unavailable');
  assert.equal(missingFile.reason, 'key_file_missing');

  const wrong = await integ.createIndexNow({ transport: integ.createTransport({ fetchImpl: fakeFetch(() => ({ status: 200, body: 'someone-elses-key' })) }), key: IN_KEY, host: 'example.com', clock: clockAt() }).verify();
  assert.equal(wrong.state, 'needs_credentials');
  assert.match(wrong.detail, /not serving this key/);
});

/* =============================================================== route layer ==== */

const identityStub = {
  async getWebsite(id) { return { id, orgId: 'org1', name: 'Site', baseUrl: 'https://example.com' }; },
  async validateSession() { return null; },
  async verifyApiKey(token) {
    if (token !== 'good-key') return null;
    return { key: { id: 'key1', orgId: 'org1', websiteId: null, permissions: ['report.read', 'sitemap.read', 'sitemap.manage', 'website.manage'], rateLimitPerMinute: 100 } };
  },
  async membershipsOf() { return [{ orgId: 'org1', role: 'website_admin' }]; },
};

const storeStub = {
  state: { sites: {}, pages: { web1: { id: 'web1' } } },
  list: () => ({ rows: [{ url: '/', title: 'Home', websiteId: 'web1' }], total: 1 }),
  settingsFor: async () => ({ name: 'Site', baseUrl: 'https://example.com', sep: ' – ', defaults: {}, templates: {} }),
};

function fakeReq({ method = 'GET', url = '/', headers = {}, body = null } = {}) {
  const listeners = {};
  const req = {
    method, url, headers, socket: { remoteAddress: '127.0.0.1' },
    on(event, fn) { (listeners[event] = listeners[event] || []).push(fn); if (event === 'end' && fn) { /* triggered below */ } return req; },
  };
  setImmediate(() => {
    if (body != null) for (const fn of listeners.data || []) fn(Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
    for (const fn of listeners.end || []) fn();
  });
  return req;
}

function fakeRes() {
  return {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = String(v); },
    end(b) { this.body = String(b == null ? '' : b); },
  };
}

const makeRoutes = (transport) => createIntegrations({
  store: storeStub, identity: identityStub, config: { dataDir: null, publicUrl: '' }, env: {},
  transport, clock: clockAt(), vaultPort: integ.memoryPort(),
});

await ok('the route table is deny-by-default: every integration endpoint names a permission', async () => {
  const serverModule = await load('server/integrations.mjs');
  const table = serverModule.integrationRoutes();
  assert.ok(table.length >= 11, 'expected the M10 route table');
  for (const r of table) {
    assert.ok(r.permission, r.path + ' has no permission');
    assert.equal(r.path.startsWith('/api/v1/integrations/'), true);
  }
  const perms = new Set(table.map((r) => r.permission));
  for (const p of perms) assert.ok(['report.read', 'sitemap.read', 'sitemap.manage', 'website.manage'].includes(p), 'unexpected permission ' + p);
});

await ok('unauthenticated integration requests are refused before any provider is touched', async () => {
  const net = fakeFetch(() => { throw new Error('must not call the provider'); });
  const integrations = makeRoutes(integ.createTransport({ fetchImpl: net }));
  for (const url of ['/api/v1/integrations/status?websiteId=web1', '/api/v1/integrations/sitemap?websiteId=web1']) {
    const res = fakeRes();
    await integrations.handle(fakeReq({ url }), res);
    assert.equal(res.statusCode, 401, url);
    assert.equal(JSON.parse(res.body).error.code, 'UNAUTHENTICATED');
  }
  assert.equal(net.calls.length, 0);
});

await ok('a key scoped to read-only permissions gets 403 on a sitemap.manage route; a foreign website is 404', async () => {
  const readOnlyIdentity = Object.assign({}, identityStub, {
    async verifyApiKey(token) {
      if (token !== 'read-key') return null;
      return { key: { id: 'key2', orgId: 'org1', websiteId: null, permissions: ['report.read'], rateLimitPerMinute: 100 } };
    },
  });
  const readOnly = createIntegrations({
    store: storeStub, identity: readOnlyIdentity, config: {}, env: {},
    transport: integ.createTransport({ fetchImpl: fakeFetch(() => ({ status: 200, body: {} })) }), clock: clockAt(), vaultPort: integ.memoryPort(),
  });
  const denied = fakeRes();
  await readOnly.handle(fakeReq({ url: '/api/v1/integrations/robots?websiteId=web1', headers: { authorization: 'Bearer read-key' } }), denied);
  assert.equal(denied.statusCode, 403);
  assert.match(JSON.parse(denied.body).error.message, /sitemap\.read/);

  const foreign = fakeRes();
  const noWebsiteIdentity = Object.assign({}, identityStub, { async getWebsite() { return null; } });
  const noWebsite = createIntegrations({
    store: storeStub, identity: noWebsiteIdentity, config: {}, env: {},
    transport: integ.createTransport({ fetchImpl: fakeFetch(() => ({ status: 200, body: {} })) }), clock: clockAt(), vaultPort: integ.memoryPort(),
  });
  await noWebsite.handle(fakeReq({ url: '/api/v1/integrations/robots?websiteId=web9', headers: { authorization: 'Bearer good-key' } }), foreign);
  assert.equal(foreign.statusCode, 404);
});

await ok('status over HTTP: every unconfigured provider is needs_credentials with no numbers', async () => {
  const net = fakeFetch(() => { throw new Error('status must not call out'); });
  const integrations = makeRoutes(integ.createTransport({ fetchImpl: net }));
  const res = fakeRes();
  await integrations.handle(fakeReq({ url: '/api/v1/integrations/status?websiteId=web1', headers: { authorization: 'Bearer good-key' } }), res);
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  for (const provider of ['gsc', 'psi', 'indexnow']) {
    assert.equal(body.providers[provider].state, 'needs_credentials', provider);
    assert.equal(body.providers[provider].value, null, provider);
    assert.deepEqual(integ.fabricatedNumbers(body.providers[provider]), [], provider);
  }
  assert.equal(body.sitemap.state, 'ok');
  assert.equal(body.sitemap.count, 1);
  assert.equal(body.robots.state, 'ok');
  assert.equal(net.calls.length, 0);
});

await ok('the Search Console report endpoint answers 409 needs_credentials, not an empty report', async () => {
  const net = fakeFetch(() => { throw new Error('must not call out'); });
  const integrations = makeRoutes(integ.createTransport({ fetchImpl: net }));
  const res = fakeRes();
  await integrations.handle(fakeReq({ url: '/api/v1/integrations/search-console/report?websiteId=web1&dimension=query', headers: { authorization: 'Bearer good-key' } }), res);
  assert.equal(res.statusCode, 409);
  const body = JSON.parse(res.body);
  assert.equal(body.state, 'needs_credentials');
  assert.equal(body.value, null);
  assert.ok(body.missing.includes('gsc_service_account'));
  assert.equal(Object.prototype.hasOwnProperty.call(body, 'rows'), false, 'no row array may be returned for a missing credential');
  assert.equal(net.calls.length, 0);
});

await ok('the opportunities endpoint reports the provider state instead of an empty opportunity list', async () => {
  const integrations = makeRoutes(integ.createTransport({ fetchImpl: fakeFetch(() => { throw new Error('no call'); }) }));
  const res = fakeRes();
  await integrations.handle(fakeReq({ url: '/api/v1/integrations/opportunities?websiteId=web1', headers: { authorization: 'Bearer good-key' } }), res);
  assert.equal(res.statusCode, 409);
  const body = JSON.parse(res.body);
  assert.equal(body.state, 'needs_credentials');
  assert.deepEqual(body.opportunities, []);
  assert.equal(body.summary.total, 0);
});

await ok('an IndexNow submission without a key is 409, and no request is made', async () => {
  const net = fakeFetch(() => { throw new Error('must not call out'); });
  const integrations = makeRoutes(integ.createTransport({ fetchImpl: net }));
  const res = fakeRes();
  await integrations.handle(fakeReq({
    method: 'POST', url: '/api/v1/integrations/indexnow/submit?websiteId=web1',
    headers: { authorization: 'Bearer good-key' }, body: { urls: ['https://example.com/a'] },
  }), res);
  assert.equal(res.statusCode, 409);
  assert.equal(JSON.parse(res.body).state, 'needs_credentials');
  assert.equal(net.calls.length, 0);
});

await ok('unknown integration paths are 404 and are not swallowed by the JSON API', async () => {
  const integrations = makeRoutes(integ.createTransport({ fetchImpl: fakeFetch(() => ({ status: 200, body: {} })) }));
  const res = fakeRes();
  await integrations.handle(fakeReq({ url: '/api/v1/integrations/nope?websiteId=web1', headers: { authorization: 'Bearer good-key' } }), res);
  assert.equal(res.statusCode, 404);
});

/* ============================================================== opportunities ==== */

const opp = await load('packages/rankmadar-core/src/lib/opportunities.mjs');
const gscReport = (rows, dimensions = ['query']) => ({ state: 'ok', provider: 'gsc', value: { property: 'sc-domain:example.com', startDate: Q, endDate: Q2, dimensions, rows } });
const mapped = gscRows.rows.map((r) => ({ keys: r.keys, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));

await ok('opportunities: a provider that needs credentials yields no opportunities and says why', async () => {
  const report = await integ.createSearchConsole({ transport: integ.createTransport({ fetchImpl: fakeFetch(() => { throw new Error('no call'); }) }), property: 'sc-domain:example.com' })
    .topQueries();
  const built = opp.buildOpportunities({ searchAnalytics: report, pages: [] });
  assert.equal(built.state, 'needs_credentials');
  assert.deepEqual(built.opportunities, []);
  assert.match(built.detail, /service account/);
  assert.deepEqual(opp.summariseOpportunities(built), { state: 'needs_credentials', total: 0, byType: {}, bySeverity: { high: 0, medium: 0, low: 0 } });
});

await ok('opportunities: query report → low CTR, striking distance and zero-click, with the provider’s own numbers', async () => {
  const built = opp.buildOpportunities({ searchAnalytics: gscReport(mapped), pages: [] });
  assert.equal(built.state, 'ok');
  assert.deepEqual(built.opportunities.map((o) => [o.type, o.query]), [
    ['low_ctr_high_impressions', 'sitemap generator'],
    ['low_ctr_high_impressions', 'seo audit'],
    ['striking_distance', 'seo audit'],
    ['low_ctr_high_impressions', 'yoast alternative'],
    ['no_clicks_with_impressions', 'yoast alternative'],
  ]);
  const first = built.opportunities[0];
  assert.deepEqual(first.evidence, { clicks: 64, impressions: 4100, ctr: 0.0156, position: 6.2 });
  assert.equal(first.state, 'heuristic');
  assert.match(first.limitation, /CTR depends on the query mix/);
  assert.equal(built.checked, 3);

  // a row that lands on page two is a striking-distance opportunity, not a CTR one
  const pageTwo = opp.buildOpportunities({ searchAnalytics: gscReport([{ keys: ['mid'], clicks: 2, impressions: 200, ctr: 0.01, position: 15.2 }]), pages: [] });
  assert.deepEqual(pageTwo.opportunities.map((o) => o.type), ['low_ctr_high_impressions', 'striking_distance']);

  // below the impression threshold nothing is proposed
  const tiny = opp.buildOpportunities({ searchAnalytics: gscReport([{ keys: ['tiny'], clicks: 0, impressions: 12, ctr: 0, position: 40 }]), pages: [] });
  assert.deepEqual(tiny.opportunities, []);
});

await ok('opportunities: page report joins stored records and flags stored-vs-reported contradictions', async () => {
  const pages = [
    { url: 'https://example.com/no-title', title: null, description: 'has description', robots: null },
    { url: 'https://example.com/hidden/', title: 'Hidden', description: null, robots: 'noindex,follow' },
  ];
  const rows = [
    { keys: ['https://example.com/no-title'], clicks: 12, impressions: 900, ctr: 0.013, position: 7.1 },
    { keys: ['https://example.com/hidden/'], clicks: 1, impressions: 150, ctr: 0.006, position: 9.4 },
  ];
  const built = opp.buildOpportunities({ searchAnalytics: gscReport(rows, ['page']), dimension: 'page', pages });
  const types = built.opportunities.map((o) => o.type);
  assert.ok(types.includes('missing_title'));
  assert.ok(types.includes('missing_description'));
  assert.ok(types.includes('noindex_with_impressions'));
  const conflict = built.opportunities.find((o) => o.type === 'noindex_with_impressions');
  assert.equal(conflict.state, 'confirmed');
  assert.equal(conflict.url, 'https://example.com/hidden/');
  assert.deepEqual(conflict.evidence, { clicks: 1, impressions: 150, ctr: 0.006, position: 9.4 });

  const unknown = opp.buildOpportunities({ searchAnalytics: gscReport([{ keys: ['https://example.com/not-stored'], clicks: 1, impressions: 500, ctr: 0.002, position: 7 }], ['page']), dimension: 'page', pages });
  assert.deepEqual(unknown.skipped, [{ id: 'https://example.com/not-stored', reason: 'no_stored_record' }]);
});

await ok('opportunities: query cannibalisation needs query+page rows and enough volume', async () => {
  const rows = [
    { keys: ['seo', 'https://example.com/a'], clicks: 4, impressions: 300, ctr: 0.013, position: 9 },
    { keys: ['seo', 'https://example.com/b'], clicks: 2, impressions: 200, ctr: 0.01, position: 11 },
    { keys: ['brand', 'https://example.com/a'], clicks: 9, impressions: 90, ctr: 0.1, position: 1 },
  ];
  const built = opp.buildOpportunities({ searchAnalytics: gscReport(rows, ['query', 'page']), dimension: 'queryPage', pages: [] });
  assert.deepEqual(built.opportunities.map((o) => o.type), ['query_cannibalisation']);
  assert.equal(built.opportunities[0].query, 'seo');
  assert.deepEqual(built.opportunities[0].evidence.urls, ['https://example.com/a', 'https://example.com/b']);
  assert.equal(built.opportunities[0].evidence.impressions, 500);
  assert.equal(built.opportunities[0].state, 'heuristic');
});

console.log('\nM10 integrations: ' + n + ' checks passed (no network used)');
