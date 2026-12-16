/**
 * Google Search Console — performance and index data, against the real API contract.
 *
 *   1. Sign a service-account JWT assertion (RS256, node:crypto — no dependency).
 *   2. POST it to https://oauth2.googleapis.com/token → access token (1 hour).
 *   3. Call https://searchconsole.googleapis.com/webmasters/v3/...
 *
 * Everything network-shaped goes through the injected transport, so the suite runs against recorded
 * responses. A missing credential answers `needs_credentials` with `value: null` — never a set of
 * zero rows that would look like "this site gets no traffic".
 *
 * Setup for a real call (also in docs/INTEGRATIONS.md):
 *   • Google Cloud project → enable "Google Search Console API"
 *   • create a service account and download its JSON key
 *   • Search Console → Settings → Users and permissions → add the service-account e-mail (read is enough)
 *   • RANKMADAR_GSC_SERVICE_ACCOUNT=/path/key.json   (or the JSON itself)
 *     GOOGLE_APPLICATION_CREDENTIALS=/path/key.json is honoured as a fallback
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { STATE, okResult, needsCredentials, rateLimited, unavailable } from './states.mjs';
import { TransportError } from './transport.mjs';
import { SECRET_KINDS } from './vault.mjs';
import { envGet } from '@rankmadar/brand';

export const GSC = Object.freeze({
  TOKEN_URL: 'https://oauth2.googleapis.com/token',
  API: 'https://searchconsole.googleapis.com/webmasters/v3',
  SCOPES: ['https://www.googleapis.com/auth/webmasters.readonly'],
  /** Google's own data lag: the last 2–3 days are incomplete, so the default window ends 3 days back. */
  DATA_LAG_DAYS: 3,
  DEFAULT_RANGE_DAYS: 28,
  MAX_ROW_LIMIT: 25000,
  DIMENSIONS: ['query', 'page', 'country', 'device', 'date', 'searchAppearance'],
  TYPES: ['web', 'image', 'video', 'news', 'discover', 'googleNews'],
});

const b64url = (input) => Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const DAY = 86400000;

/* ------------------------------------------------------------- credentials ---- */

/** Accepts a service-account JSON object, its JSON text, or {clientEmail, privateKey}. */
export function normaliseCredential(input) {
  if (!input) return null;
  let obj = input;
  if (typeof input === 'string') {
    const text = input.trim();
    if (!text) return null;
    if (text.startsWith('{')) {
      try { obj = JSON.parse(text); } catch (e) { throw Object.assign(new Error('service account JSON is not valid JSON: ' + e.message), { code: 'EVALID' }); }
    } else if (fs.existsSync(text)) {
      obj = JSON.parse(fs.readFileSync(text, 'utf8'));
    } else {
      throw Object.assign(new Error('GSC credential path does not exist: ' + text), { code: 'EVALID' });
    }
  }
  const clientEmail = obj.client_email || obj.clientEmail || '';
  const privateKey = String(obj.private_key || obj.privateKey || '').replace(/\\n/g, '\n');
  if (!clientEmail || !privateKey) return null;
  return { clientEmail, privateKey, projectId: obj.project_id || null, privateKeyId: obj.private_key_id || null };
}

/** Env → credential | null. Reads the files; never touches the network. */
export function credentialFromEnv(env = process.env) {
  const raw = envGet('GSC_SERVICE_ACCOUNT', env) || env.GOOGLE_APPLICATION_CREDENTIALS;
  if (raw) return normaliseCredential(raw);
  if (envGet('GSC_CLIENT_EMAIL', env) && envGet('GSC_PRIVATE_KEY', env)) {
    return normaliseCredential({ client_email: envGet('GSC_CLIENT_EMAIL', env), private_key: envGet('GSC_PRIVATE_KEY', env) });
  }
  return null;
}

/** Stable fingerprint so a status screen can say "this key" without printing it. */
export function credentialFingerprint(credential) {
  if (!credential) return null;
  return crypto.createHash('sha256').update(credential.clientEmail + '\n' + credential.privateKey).digest('hex').slice(0, 12);
}

/* --------------------------------------------------------------------- jwt ---- */

/** Build and sign the assertion the token endpoint expects. Exported so the signature is tested offline. */
export function buildAssertion(input, { now = Date.now(), scopes = GSC.SCOPES, ttlSec = 3600, aud = GSC.TOKEN_URL } = {}) {
  // Accepts a normalised credential ({clientEmail, privateKey}) or a raw service-account object/JSON.
  const credential = normaliseCredential(input) || input || {};
  if (!credential.clientEmail || !credential.privateKey) {
    throw Object.assign(new Error('buildAssertion: a service account with client_email and private_key is required'), { code: 'EVALID' });
  }
  const iat = Math.floor(now / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = { iss: credential.clientEmail, scope: scopes.join(' '), aud, iat, exp: iat + ttlSec };
  const unsigned = b64url(JSON.stringify(header)) + '.' + b64url(JSON.stringify(claims));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = signer.sign(credential.privateKey, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return { assertion: unsigned + '.' + signature, claims };
}

/* ------------------------------------------------------------------ helpers ---- */

const isDate = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Last `days` days, ending `lag` days ago (Google needs the lag). */
export function dateRange({ days = GSC.DEFAULT_RANGE_DAYS, lagDays = GSC.DATA_LAG_DAYS, now = Date.now() } = {}) {
  const end = now - lagDays * DAY;
  return { startDate: isoDate(end - (days - 1) * DAY), endDate: isoDate(end) };
}

/**
 * GSC properties are either `sc-domain:example.com` or an exact URL prefix including the trailing
 * slash (`https://example.com/`). A bare `https://example.com` is *not* a property; appending the
 * slash is the only normalisation that matches what Google stores, and anything else is rejected
 * instead of being quietly turned into a different property.
 */
export function normaliseProperty(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return { ok: false, detail: 'property is empty' };
  if (/^sc-domain:/i.test(raw)) {
    const host = raw.slice('sc-domain:'.length).trim().toLowerCase().replace(/\/+$/, '');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) return { ok: false, detail: 'sc-domain property must be a bare host, e.g. sc-domain:example.com' };
    return { ok: true, property: 'sc-domain:' + host };
  }
  let u;
  try { u = new URL(raw); } catch { return { ok: false, detail: 'property must be sc-domain:<host> or an absolute http(s) URL' }; }
  if (!/^https?:$/.test(u.protocol)) return { ok: false, detail: 'property must be http(s)' };
  u.hash = ''; u.search = '';
  if (!u.pathname.endsWith('/')) u.pathname += '/';
  return { ok: true, property: u.toString() };
}

/** Provider row → our shape. Absent fields stay null: a missing ctr is not a zero ctr. */
export function mapRow(row) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    keys: Array.isArray(row && row.keys) ? row.keys.slice() : [],
    clicks: num(row && row.clicks),
    impressions: num(row && row.impressions),
    ctr: num(row && row.ctr),
    position: num(row && row.position),
  };
}

/* ------------------------------------------------------------------- client ---- */

/**
 * @param {{transport:object, vault?:object|null, tenantId?:string, websiteId?:string|null,
 *          credential?:object|string|null, property?:string|null, clock?:()=>number}} options
 */
export function createSearchConsole({ transport, vault = null, tenantId = 'default', websiteId = null, credential = null, property = null, clock = () => Date.now() } = {}) {
  if (!transport || typeof transport.request !== 'function') throw new Error('createSearchConsole: transport is required');
  let current = property ? normaliseProperty(property) : null;
  let cachedCredential = credential ? normaliseCredential(credential) : null;
  let token = null;                    // { value, expiresAt (ms) }

  const provider = 'gsc';

  async function _credential() {
    if (cachedCredential) return { ok: true, credential: cachedCredential };
    if (vault && websiteId) {
      try {
        const found = await vault.get({ tenantId, websiteId, kind: SECRET_KINDS.GSC_SERVICE_ACCOUNT });
        if (found && found.value) {
          cachedCredential = normaliseCredential(found.value);
          if (cachedCredential) return { ok: true, credential: cachedCredential };
        }
      } catch { /* an undecryptable record is reported as missing, not as a crash */ }
    }
    return {
      ok: false,
      result: needsCredentials(provider,
        'no Google service account is configured for this website: add its JSON key and grant it read access in Search Console',
        ['gsc_service_account']),
    };
  }

  /** Access token, cached in memory and (when a vault is present) per tenant+website. */
  async function _token({ force = false } = {}) {
    const cred = await _credential();
    if (!cred.ok) return cred.result;
    const now = clock();
    if (!force && token && token.expiresAt - 60000 > now) return { ok: true, token: token.value, credential: cred.credential };
    if (!force && vault && websiteId) {
      try {
        const stored = await vault.get({ tenantId, websiteId, kind: SECRET_KINDS.GSC_ACCESS_TOKEN });
        if (stored && stored.expiresAt && Date.parse(stored.expiresAt) - 60000 > now) {
          token = { value: stored.value, expiresAt: Date.parse(stored.expiresAt) };
          return { ok: true, token: token.value, credential: cred.credential };
        }
      } catch { /* ignore: a fresh token is requested below */ }
    }

    const { assertion } = buildAssertion(cred.credential, { now: clock() });
    const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString();
    let res;
    try {
      res = await transport.request(GSC.TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
    } catch (e) {
      return unavailable(provider, e instanceof TransportError ? e.kind : 'network', 'token endpoint unreachable: ' + e.message);
    }
    const err = (res.json && res.json.error) || '';
    if (res.status === 429) return rateLimited(provider, { detail: 'token endpoint quota exhausted', retryAfterMs: res.retryAfterMs, lastKnown: token ? { token: 'cached', expiresAt: new Date(token.expiresAt).toISOString() } : null });
    if (!res.ok) {
      const description = (res.json && res.json.error_description) || (res.json && res.json.error) || ('HTTP ' + res.status);
      if (res.status === 400 || res.status === 401 || res.status === 403 || err === 'invalid_grant') {
        return needsCredentials(provider, 'Google rejected the service account: ' + description, ['valid gsc_service_account with Search Console access']);
      }
      return unavailable(provider, 'token_error', 'token endpoint answered ' + res.status + ': ' + description);
    }
    const accessToken = res.json && res.json.access_token;
    if (!accessToken) return unavailable(provider, 'token_error', 'token endpoint returned no access_token');
    const ttlSec = Number(res.json.expires_in || 3600);
    token = { value: accessToken, expiresAt: clock() + ttlSec * 1000 };
    if (vault && websiteId) {
      try {
        await vault.put({
          tenantId, websiteId, kind: SECRET_KINDS.GSC_ACCESS_TOKEN, value: accessToken,
          expiresAt: new Date(token.expiresAt).toISOString(), meta: { scope: GSC.SCOPES.join(' ') },
        });
      } catch { /* no encryption key: an in-memory token is still valid for this process */ }
    }
    return { ok: true, token: accessToken, credential: cred.credential };
  }

  /** One authenticated POST to the API. Handles the 401-retry and the typed failure states. */
  async function _post(path, payload) {
    const auth = await _token();
    if (!auth.ok) return auth;
    const url = GSC.API + path;
    const send = async (t) => transport.request(url, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' },
      body: JSON.stringify(payload || {}),
    });
    let res;
    try { res = await send(auth.token); }
    catch (e) { return unavailable(provider, e instanceof TransportError ? e.kind : 'network', 'Search Console unreachable: ' + e.message); }
    if (res.status === 401) {                       // token revoked/expired between calls → one retry
      token = null;
      const again = await _token({ force: true });
      if (!again.ok) return again;
      try { res = await send(again.token); }
      catch (e) { return unavailable(provider, 'network', 'Search Console unreachable: ' + e.message); }
    }
    if (res.status === 429) return rateLimited(provider, { detail: 'Search Console quota exhausted', retryAfterMs: res.retryAfterMs });
    if (res.status === 401 || res.status === 403) {
      const err = (res.json && res.json.error) || {};
      const msg = [err.status, err.message].filter(Boolean).join(': ') || ('HTTP ' + res.status);
      return needsCredentials(provider, 'Search Console refused the token: ' + msg, ['gsc_service_account with access to this property']);
    }
    if (!res.ok) {
      const err = (res.json && res.json.error) || {};
      const msg = [err.status, err.message].filter(Boolean).join(': ') || ('HTTP ' + res.status);
      return unavailable(provider, res.status === 400 ? 'invalid_request' : 'provider_error', msg);
    }
    return { ok: true, json: res.json || {} };
  }

  const client = {
    provider,

    /** The property this client queries. */
    get property() { return current && current.ok ? current.property : null; },

    /** Property selection is validated, not guessed. */
    useProperty(value) {
      const normalised = normaliseProperty(value);
      if (!normalised.ok) return unavailable(provider, 'invalid_property', normalised.detail);
      current = normalised;
      return okResult(provider, { property: normalised.property });
    },

    /** Properties the service account can read. */
    async sites() {
      const auth = await _token();
      if (!auth.ok) return auth;
      let res;
      try {
        res = await transport.request(GSC.API + '/sites', { headers: { authorization: 'Bearer ' + auth.token } });
      } catch (e) { return unavailable(provider, 'network', 'Search Console unreachable: ' + e.message); }
      if (res.status === 429) return rateLimited(provider, { detail: 'Search Console quota exhausted', retryAfterMs: res.retryAfterMs });
      if (res.status === 401 || res.status === 403) return needsCredentials(provider, 'Search Console refused the token', ['gsc_service_account']);
      if (!res.ok) return unavailable(provider, 'provider_error', 'HTTP ' + res.status);
      const entries = (res.json && res.json.siteEntry) || [];
      return okResult(provider, entries.map((s) => ({ property: s.siteUrl, permissionLevel: s.permissionLevel || null })));
    },

    /**
     * searchAnalytics.query — the only honest source of clicks/impressions/ctr/position.
     * @returns typed state; on ok, `value` is {property,startDate,endDate,dimensions,rows}
     */
    async query({ startDate, endDate, dimensions = [], rowLimit = 100, startRow = 0, type = 'web', dataState = null, property = null } = {}) {
      const cred = await _credential();
      if (!cred.ok) return cred.result;
      const target = property ? normaliseProperty(property) : current;
      if (!target || !target.ok) {
        return needsCredentials(provider, target ? target.detail : 'no Search Console property has been selected for this website', ['gsc_property']);
      }
      if (!isDate(startDate) || !isDate(endDate)) return unavailable(provider, 'invalid_request', 'startDate and endDate must be YYYY-MM-DD');
      if (startDate > endDate) return unavailable(provider, 'invalid_request', 'startDate is after endDate');
      if (!Array.isArray(dimensions) || dimensions.some((d) => !GSC.DIMENSIONS.includes(d))) {
        return unavailable(provider, 'invalid_request', 'dimensions must be a subset of ' + GSC.DIMENSIONS.join(','));
      }
      if (!GSC.TYPES.includes(type)) return unavailable(provider, 'invalid_request', 'type must be one of ' + GSC.TYPES.join(','));
      const limit = Math.min(Math.max(Number(rowLimit) || 100, 1), GSC.MAX_ROW_LIMIT);

      const payload = { startDate, endDate, dimensions, rowLimit: limit, startRow: Math.max(0, Number(startRow) || 0), type };
      if (dataState) payload.dataState = dataState;
      const out = await _post('/sites/' + encodeURIComponent(target.property) + '/searchAnalytics/query', payload);
      if (!out.ok) return out;
      const rows = (out.json.rows || []).map(mapRow);
      return okResult(provider, {
        property: target.property,
        startDate,
        endDate,
        dimensions: dimensions.slice(),
        rowLimit: limit,
        rowCount: rows.length,
        rows,
      }, { fetchedAt: new Date(clock()).toISOString() });
    },

    /** Top queries for a range. `dimension: 'query'`. */
    topQueries({ range = dateRange({ now: clock() }), rowLimit = 100, property = null, type = 'web' } = {}) {
      return client.query({ startDate: range.startDate, endDate: range.endDate, dimensions: ['query'], rowLimit, property, type });
    },

    /** Top landing pages for a range. `dimension: 'page'`. */
    topPages({ range = dateRange({ now: clock() }), rowLimit = 100, property = null, type = 'web' } = {}) {
      return client.query({ startDate: range.startDate, endDate: range.endDate, dimensions: ['page'], rowLimit, property, type });
    },

    /**
     * Property totals: the Search Console API returns one aggregate row when no dimension is asked
     * for. A property with no data still returns `rows: []` — not invented zeros.
     */
    totals({ range = dateRange({ now: clock() }), property = null, type = 'web' } = {}) {
      return client.query({ startDate: range.startDate, endDate: range.endDate, dimensions: [], rowLimit: 1, property, type });
    },

    /** Sitemaps Google has fetched for the property (with error counts). */
    async sitemaps({ property = null } = {}) {
      const cred = await _credential();
      if (!cred.ok) return cred.result;
      const target = property ? normaliseProperty(property) : current;
      if (!target || !target.ok) return needsCredentials(provider, target ? target.detail : 'no Search Console property has been selected for this website', ['gsc_property']);
      const auth = await _token();
      if (!auth.ok) return auth;
      let res;
      try {
        res = await transport.request(GSC.API + '/sites/' + encodeURIComponent(target.property) + '/sitemaps', { headers: { authorization: 'Bearer ' + auth.token } });
      } catch (e) { return unavailable(provider, 'network', 'Search Console unreachable: ' + e.message); }
      if (res.status === 429) return rateLimited(provider, { detail: 'Search Console quota exhausted', retryAfterMs: res.retryAfterMs });
      if (res.status === 401 || res.status === 403) return needsCredentials(provider, 'Search Console refused the token', ['gsc_service_account']);
      if (!res.ok) return unavailable(provider, 'provider_error', 'HTTP ' + res.status);
      const list = (res.json && res.json.sitemap) || [];
      return okResult(provider, list.map((s) => ({
        path: s.path,
        lastSubmitted: s.lastSubmitted || null,
        lastDownloaded: s.lastDownloaded || null,
        isPending: s.isPending === true,
        errors: typeof s.errors === 'number' ? s.errors : null,
        warnings: typeof s.warnings === 'number' ? s.warnings : null,
      })));
    },

    /** Configuration snapshot for a status screen — no network, no numbers. */
    async status() {
      const cred = await _credential();
      const base = { property: client.property, hasToken: !!token };
      if (!cred.ok) return Object.assign({}, cred.result, base);
      return okResult(provider, Object.assign({ credentialFingerprint: credentialFingerprint(cred.credential), clientEmail: cred.credential.clientEmail, propertySelected: !!client.property }, base));
    },

    /** Diagnostics for tests: the state name is part of the contract. */
    get lastState() { return token ? STATE.OK : STATE.NEEDS_CREDENTIALS; },
  };

  return client;
}

export default { createSearchConsole, buildAssertion, normaliseCredential, credentialFromEnv, normaliseProperty, dateRange, mapRow, GSC };
