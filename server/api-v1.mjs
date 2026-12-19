/**
 * RankMadar REST API v1.
 *
 * Design rules that are enforced here, not documented elsewhere:
 *   • deny by default: every route names the permission it needs
 *   • identity comes from the session/API key — never from the request body
 *   • websiteId from the URL is checked against the caller's memberships
 *   • mutating cookie-based requests need the session CSRF token
 *   • errors never contain stack traces or internal paths
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sendMail, link, smtpConfigured } from '../packages/rankmadar-auth/src/mailer.mjs';
import { resolveMetadata, hashContent } from '@rankmadar/store';
// STUDIO-2: the only module that writes a page's body (region resolution, allowlist sanitiser,
// atomic write, versioned backups). The route below decides WHO may; this module decides WHAT is safe.
import * as publish from './publish.mjs';
// Heading outline conversion: the stored `[{level, text}]` → the analyzer's `'## Title'` strings.
import { headingLines, headingText } from '../packages/rankmadar-core/src/lib/headings.mjs';
// Pure localisation hint (no assessment code): the editor's own wording for a check id.
import { validateLd } from '../packages/rankmadar-core/src/lib/schema-validate.mjs';
import { validateHreflang } from '../packages/rankmadar-core/src/lib/content-intel.mjs';
import { isNoindex } from '../packages/rankmadar-integrations/src/sitemaps.mjs';
import i18n from '../packages/rankmadar-core/src/engine/i18n.js';
import { RateLimiter } from '../packages/rankmadar-auth/src/rate-limit.mjs';
import { isSafeUrl } from '../packages/rankmadar-auth/src/sanitize.mjs';
// M8: the public projection of an installation record (no token, no key, no internals).
import { describeInstallation as describeGithubInstallation } from '../packages/rankmadar-github/src/installations.mjs';
// One parser/validator/matcher for `_redirects`, shared with server/serve.mjs. The manager below
// never re-implements the format: it reads, validates and writes through this module.
import {
  parseRedirectsText as parseRedirectsFile,
  serialiseRedirects,
  validateRedirectRules,
  REDIRECT_STATUSES,
} from '../packages/rankmadar-integrations/src/redirects.mjs';

const SESSION_COOKIE = 'rm_sid';
const SESSION_COOKIE_LEGACY = 'yse_sid';
/** A page body is HTML, not an upload: 8 MB is generous and keeps a hostile payload bounded. */
const CONTENT_BODY_LIMIT = 8 * 1024 * 1024;

/** Who is acting? A session user, or the API key that authenticated the request. */
const actorFor = (ctx) => (ctx.user ? ctx.user.id : (ctx.apiKey ? 'apikey:' + ctx.apiKey.id : null));

/** Routes that only make sense for a signed-in human (they act on the session itself). */
const HUMAN_ONLY = /^(auth\/|users(\/|$)|api-keys(\/|$)|accept-invite|invite)/;

/* ---------------------------------------------------------------- locale handling (M7) ---- */

/**
 * The languages the analysis engine implements. `rust/rankmadar-keyphrase-distribution/src/content.rs`
 * switches its thresholds and its recommendation wording on exactly these two.
 */
const SUPPORTED_LANGUAGES = Object.freeze(['ar', 'en']);
/** The last-resort language, used only when nothing at all declares one. */
const DEFAULT_LANGUAGE = 'ar';

/** `ar-EG` → `ar`, `en_US` → `en`, `zz` → `zz`, `!!` → ''. */
const languageCode = (value) => (String(value == null ? '' : value).toLowerCase().match(/^([a-z]{2,3})(?:[-_]|$)/) || [])[1] || '';

/** The language a document declares for itself: `<html lang="…">`. */
const declaredLang = (html) => languageCode((String(html == null ? '' : html).match(/<html\b[^>]*\blang\s*=\s*["']([^"']+)["']/i) || [])[1] || '');

/**
 * Decide which language an analysis runs in, and say why.
 *
 * The bug this replaces was one line — `const lang = b.lang === 'en' ? 'en' : 'ar'` — which meant
 * any code that was not exactly `en` (`fr`, `de`, `en-GB`, a typo, a numeric value) was analysed
 * with Arabic thresholds and reported back as `'ar'`: a silent wrong answer that looked like a
 * right one. The rules are explicit now:
 *
 *   • `ar` and `en` are honoured, including regional forms (`ar-EG`, `en_US`), which resolve to
 *     their primary subtag and report `languageSupported: true`;
 *   • a well-formed but unsupported code is NOT coerced: the request answers 200 with
 *     `language: '<code>'`, `languageSupported: false` and a `message`, while `analysisLanguage`
 *     names the language the analysis was actually produced in (the document's, else the default);
 *   • an absent or malformed `lang` falls back to the document's own `<html lang>` — the analysed
 *     body first, then the stored record body — and finally to 'ar';
 *   • every answer names where the language came from in `languageSource`
 *     (`request` | `document` | `default`), so a fallback is visible instead of silent.
 *
 * @param {unknown} requested  the `lang` value from the request body
 * @param {string[]} bodies    HTML bodies to read `<html lang>` from, most specific first
 */
export function resolveAnalysisLanguage(requested, bodies = []) {
  const asked = typeof requested === 'string' ? requested.trim() : '';
  const documentCode = bodies.map(declaredLang).find(Boolean) || '';
  // The fallback the engine will use when the request cannot be honoured: the document's language
  // when it is one we implement, otherwise the default. Reported separately from `language`, because
  // "what was asked for" and "what was analysed" must never be the same field.
  const fallback = SUPPORTED_LANGUAGES.includes(documentCode)
    ? { language: documentCode, source: 'document' }
    : { language: DEFAULT_LANGUAGE, source: 'default' };

  if (!asked) return { language: fallback.language, languageSupported: true, languageSource: fallback.source, analysisLanguage: fallback.language };

  const code = languageCode(asked);
  // Malformed, not foreign: '???' declares nothing, so it is treated as absent rather than as a
  // language this build refuses.
  if (!code) return { language: fallback.language, languageSupported: true, languageSource: fallback.source, analysisLanguage: fallback.language };

  if (SUPPORTED_LANGUAGES.includes(code)) {
    return { language: code, languageSupported: true, languageSource: 'request', analysisLanguage: code };
  }

  return {
    language: code,
    languageSupported: false,
    languageSource: 'request',
    analysisLanguage: fallback.language,
    message: `Language '${code}' is not supported by this build: the analyser implements ${SUPPORTED_LANGUAGES.join(' and ')}. `
      + `The page was analysed as '${fallback.language}' (${fallback.source === 'document' ? 'declared by <html lang>' : 'default fallback'}) `
      + `and the result is labelled languageSupported: false so it is not mistaken for an ${fallback.language === 'ar' ? 'Arabic' : 'English'} page.`,
  };
}


class Api {
  constructor({ identity, store, config = {}, routes = [], limiter = null }) {
    this.routes = routes;
    this.identity = identity;
    this.store = store;
    this.config = config;
    this.limiter = limiter || new RateLimiter();
    this.startedAt = Date.now();
  }

  /* ------------------------------------------------------------ */
  async handle(req, res) {
    const requestId = req.headers['x-request-id'] || crypto.randomUUID();
    const url = new URL(req.url, 'http://local');
    this._securityHeaders(res, requestId);

    if (this._cors(req, res) === false) return this._json(res, 403, { error: { code: 'CORS_DENIED', message: 'origin not allowed', requestId } }, requestId);

    try {
      const path = url.pathname.replace(/^\/api\/v1\/?/, '');
      const method = req.method.toUpperCase();
      const match = this._match(method, path);
      if (!match) return this._json(res, 404, { error: { code: 'NOT_FOUND', message: 'no such endpoint', requestId } }, requestId);

      // The readiness probe is not an application request: it must not go through
      // the session lookup or the PostgreSQL rate-limit table, otherwise a database
      // outage turns the honest 503 into a 500 from the limiter itself.
      if (path === 'readyz') {
        const out = await match.route.handler();        // the probe handler, no ctx needed
        return this._json(res, out.status || 200, out.body !== undefined ? out.body : out, requestId);
      }

      // PostgreSQL identity: pick up writes from other processes before deciding anything
      if (typeof this.identity.refresh === 'function') {
        try { await this.identity.refresh(); } catch { /* a failed refresh surfaces as 503 on /readyz */ }
      }
      const ctx = await this._authenticate(req, res, url);
      ctx.requestId = requestId;
      ctx.url = url;
      ctx.req = req;
      ctx.res = res;
      ctx.params = match.params;

      // rate limits: per identity, stricter for auth-sensitive routes
      const bucket = ctx.apiKey ? 'key:' + ctx.apiKey.id : (ctx.user ? 'user:' + ctx.user.id : 'ip:' + this._ip(req));
      const limit = ctx.apiKey ? ctx.apiKey.rateLimitPerMinute : 600;
      const rl = await this.limiter.hit(bucket, limit);
      if (!rl.ok) {
        res.setHeader('retry-after', String(rl.retryAfterSec));
        return this._json(res, 429, { error: { code: 'RATE_LIMITED', message: 'too many requests', requestId } }, requestId);
      }

      if (ctx.apiKey && HUMAN_ONLY.test(path)) {
        return this._json(res, 403, { error: { code: 'HUMAN_SESSION_REQUIRED', message: 'this route needs a signed-in session', requestId } }, requestId);
      }

      if (match.route.permission) {
        const perm = match.route.permission;
        if (ctx.apiKey) {
          if (!ctx.apiKey.permissions.includes(perm)) return this._json(res, 403, { error: { code: 'FORBIDDEN', message: 'permission required: ' + perm, requestId } }, requestId);
        } else if (!ctx.user) {
          return this._json(res, 401, { error: { code: 'UNAUTHENTICATED', message: 'login required', requestId } }, requestId);
        } else if (!(await this.identity.permissionsFor(ctx.user.id)).includes(perm)) {
          // route-level check for humans; the handler still re-checks per website
          return this._json(res, 403, { error: { code: 'FORBIDDEN', message: 'permission required: ' + perm, requestId } }, requestId);
        }
      }

      // CSRF for cookie-authenticated mutations (login/setup/logout are exempt:
      // they either have no session yet or only destroy one)
      const CSRF_EXEMPT = new Set(['auth/login', 'auth/setup', 'auth/logout', 'auth/reset-request', 'auth/reset-consume', 'auth/accept-invite', 'auth/mfa/verify', 'auth/mfa/recovery']);
      const routeKey = match.route.parts.join('/');
      if (ctx.session && !CSRF_EXEMPT.has(routeKey) && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        const sent = req.headers['x-csrf-token'] || '';
        if (!sent || sent !== ctx.session.csrf) {
          return this._json(res, 403, { error: { code: 'CSRF_FAILED', message: 'csrf token missing or wrong', requestId } }, requestId);
        }
      }

      const out = await match.route.handler(ctx, match.params);
      if (out === undefined) return;                        // handler already responded
      const status = out.status || 200;
      this._json(res, status, out.body !== undefined ? out.body : out, requestId);
    } catch (e) {
      const map = { EFORBIDDEN: 403, EBADCREDENTIALS: 401, EUNKNOWN: 401, ENOTFOUND: 404, EVALID: 400, EALREADY: 409, EDUPLICATE: 409, EWEAK: 400, EEXPIRED: 401, EINVITE: 400, ERESET: 400, ECONFLICT: 409, EROLE: 400, EORG: 400, EBADTOTP: 400, ECHALLENGE: 400, EBADRECOVERY: 400, ENOMFA: 400, ENOKEY: 500 };
      const status = map[e.code] || 500;
      const body = { error: { code: e.code || 'INTERNAL', message: status === 500 ? 'internal error' : e.message, requestId } };
      if (status === 500) console.error('[api]', requestId, e.message);
      this._json(res, status, body, requestId);
    }
  }

  /* ---------------- plumbing ---------------- */
  _match(method, path) {
    const segs = path.split('/').filter(Boolean);
    for (const r of this.routes) {
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) continue;
      if (r.parts.length !== segs.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < segs.length; i++) {
        const p = r.parts[i];
        if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(segs[i]);
        else if (p !== segs[i]) { ok = false; break; }
      }
      if (ok) return { route: r, params };
    }
    return null;
  }

  async _authenticate(req, res, url) {
    const ctx = { user: null, session: null, memberships: [], apiKey: null };
    const auth = String(req.headers.authorization || '');
    if (auth.startsWith('Bearer ')) {
      const key = await this.identity.verifyApiKey(auth.slice(7), { ip: this._ip(req) });
      if (key) { ctx.apiKey = key.key; return ctx; }
      throw Object.assign(new Error('invalid api key'), { code: 'EUNKNOWN' });
    }
    const cookies = parseCookies(req.headers.cookie || '');
    const token = cookies[SESSION_COOKIE];
    if (token) {
      const s = await this.identity.validateSession(token);
      if (s) {
        ctx.user = s.user;
        ctx.session = s.session;
        ctx.memberships = s.memberships;
      }
      return ctx;
    }
    // A session minted before the rename arrives under the old cookie name. It is not accepted:
    // it is revoked here and the browser is told to drop it, so the operator signs in once and
    // gets the canonical cookie. A replayed legacy cookie therefore authenticates nothing.
    const legacyToken = cookies[SESSION_COOKIE_LEGACY];
    if (legacyToken) {
      try { await this.identity.logout({ token: legacyToken, actorId: null }); } catch { /* already gone */ }
      res.setHeader('set-cookie', [SESSION_COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
        SESSION_COOKIE_LEGACY + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0']);
      ctx.sessionRotated = { from: SESSION_COOKIE_LEGACY, reason: 'cookie-renamed' };
    }
    return ctx;
  }

  /** Resolve a website the caller may touch; throws on cross-tenant access. */
  async websiteScope(ctx, websiteId, permission) {
    const orgIds = [...new Set((ctx.memberships || []).map((m) => m.orgId))];
    const site = orgIds.length && this.identity.withTenant
      ? await this.identity.getWebsite(websiteId, orgIds)
      : await this.identity.getWebsite(websiteId);
    // 404 rather than 403 for unknown ids: do not reveal other tenants' ids.
    if (!site) throw Object.assign(new Error('website not found'), { code: 'ENOTFOUND' });
    if (ctx.apiKey) {
      if (ctx.apiKey.websiteId && ctx.apiKey.websiteId !== websiteId) throw Object.assign(new Error('forbidden'), { code: 'EFORBIDDEN' });
      return site;
    }
    // not a member of that organization at all → pretend the website does not exist
    const memberships = await this.identity.membershipsOf(ctx.user.id);
    if (!memberships.some((m) => m.orgId === site.orgId)) {
      throw Object.assign(new Error('website not found'), { code: 'ENOTFOUND' });
    }
    // only memberships of THIS organization may authorize THIS website
    const ms = memberships
      .filter((m) => m.orgId === site.orgId && (!m.websiteId || m.websiteId === websiteId));
    const { authorize } = awaitImportPermissions();
    const res = authorize({ memberships: ms, websiteId, permission });
    if (!res.ok) throw Object.assign(new Error('forbidden'), { code: 'EFORBIDDEN' });
    return site;
  }

  _ip(req) {
    return (this.config.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
  }

  _cors(req, res) {
    const origin = req.headers.origin;
    if (!origin) return true;
    // Same-origin is never a cross-origin request: every browser sends Origin on
    // unsafe methods, and the embedded editor calls its own host. Rejecting that
    // would break the first-party UI while adding no protection.
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    const self = host && (origin === 'http://' + host || origin === 'https://' + host);
    const allowed = this.config.allowedOrigins || [];
    if (!self && !allowed.includes(origin)) return false;
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('access-control-allow-credentials', 'true');
    res.setHeader('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('access-control-allow-headers', 'content-type,authorization,x-csrf-token,x-request-id,if-match');
    res.setHeader('vary', 'origin');
    if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return 'handled'; }
    return true;
  }

  _securityHeaders(res, requestId) {
    res.setHeader('x-request-id', requestId);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
  }

  _json(res, status, body, requestId) {
    if (res.writableEnded) return;
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    if (requestId) res.setHeader('x-request-id', requestId);
    res.end(JSON.stringify(body));
  }

  cookie(token, { maxAgeSec = 3600 } = {}) {
    const secure = this.config.secureCookies ? '; Secure' : '';
    return SESSION_COOKIE + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAgeSec + secure;
  }

  clearCookie() { return SESSION_COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'; }
}

/* ================= routes ================= */

function parseCookies(header) {
  return Object.fromEntries(String(header).split(';').map((p) => {
    const i = p.indexOf('=');
    return i < 0 ? [p.trim(), ''] : [p.slice(0, i).trim(), decodeURIComponent(p.slice(i + 1).trim())];
  }).filter(([k]) => k));
}

let _perm;
function awaitImportPermissions() { return _perm; }   // resolved in createApi

export async function createApi({ identity, store, config = {}, limiter = null, plugins = null, github = null }) {
  const { authorize } = await import('../packages/rankmadar-auth/src/permissions.mjs');
  _perm = { authorize };
  // per-instance routing: two servers in one process never share handlers
  const routes = [];
  const add = (method, pattern, permission, handler, opts = {}) =>
    routes.push({ method, parts: pattern.split('/').filter(Boolean), permission, handler, ...opts });
  const api = new Api({ identity, store, config, routes, limiter });

  // M8: the GitHub App is built from the environment it runs in. Passing `github` explicitly
  // (tests, embedded hosts) skips the environment entirely. An unconfigured App is a disabled
  // feature — the server still starts and the routes say so; they never pretend to work.
  const gh = github || await (await import('../packages/rankmadar-github/src/index.mjs')).createGithubIntegration({ store });

  /* ---- health (no auth, no internals) ---- */
  add('GET', 'health', null, () => ({ body: { status: 'ok', uptimeSec: Math.round((Date.now() - api.startedAt) / 1000) } }));
  add('GET', 'ready', null, () => readyHandler());
  add('GET', 'readyz', null, () => readyHandler());

  async function readyHandler() {
    // real dependency probes with a bounded timeout — never a constant "ready"
    const withTimeout = (p, ms) => Promise.race([
      Promise.resolve().then(p),
      new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), ms)),
    ]);
    const probe = async (fn) => {
      try { const d = await withTimeout(fn, 2000); return { ok: !!(d && d.ok === true), detail: d }; }
      catch (e) { return { ok: false, error: e.code || e.message }; }
    };
    const identityProbe = typeof identity.health === 'function'
      ? await probe(() => identity.health())
      : { ok: true, detail: { kind: 'json', note: 'no health() on identity adapter' } };
    const storeProbe = typeof store.health === 'function'
      ? await probe(() => store.health())
      : { ok: false, error: 'no health() on storage adapter' };
    const checks = { identity: identityProbe.ok, seoStore: storeProbe.ok };
    const ok = checks.identity && checks.seoStore;
    return {
      status: ok ? 200 : 503,
      body: {
        ready: ok,
        checks,
        storage: config.storageKind || 'json',
        identity: config.identityKind || 'json',
        // no paths, no credentials — just the probe outcome
        detail: {
          identity: { ok: identityProbe.ok, kind: (identityProbe.detail && identityProbe.detail.kind) || config.identityKind, error: identityProbe.error },
          seoStore: { ok: storeProbe.ok, kind: (storeProbe.detail && storeProbe.detail.kind) || config.storageKind, error: storeProbe.error },
        },
      },
    };
  }

  /* ---- auth ---- */
  // The CSRF token belongs to the session, so an authenticated caller reads it here
  // instead of re-authenticating just to get one (the embedded editor needs it on boot).
  add('GET', 'auth/state', null, (ctx) => ({
    bootstrapped: identity.bootstrapped,
    requiresAuth: ctx.user ? false : true,
    csrf: ctx.user && ctx.session ? ctx.session.csrf : null,
  }));

  add('POST', 'auth/setup', null, async (ctx) => {
    // First run must be claimed by the operator, not by whoever finds the port.
    const ip = api._ip(ctx.req);
    const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    const token = String(ctx.req.headers['x-setup-token'] || '');
    const tokenOk = !!api.config.setupToken && timingSafe(token, api.config.setupToken);
    if (!loopback && !tokenOk) {
      return { status: 403, body: { error: { code: 'SETUP_LOCKED', message: 'first-run setup is restricted to localhost or a valid setup token', requestId: ctx.requestId } } };
    }
    if (identity.bootstrapped) return { status: 409, body: { error: { code: 'ALREADY_BOOTSTRAPPED', message: 'already initialised', requestId: ctx.requestId } } };
    const b = await body(ctx.req);
    const r = await identity.bootstrap({ email: b.email, password: b.password, name: b.name || '', orgName: b.orgName, website: b.website, requestId: ctx.requestId });
    return { status: 201, body: { org: r.org, website: r.site, user: r.user } };
  });

  add('POST', 'auth/login', null, async (ctx) => {
    const b = await body(ctx.req);
    const ip = api._ip(ctx.req);
    const rl = await api.limiter.hit('login:' + ip, 10, 60000);
    if (!rl.ok) { ctx.res.setHeader('retry-after', String(rl.retryAfterSec)); return { status: 429, body: { error: { code: 'RATE_LIMITED', message: 'too many attempts', requestId: ctx.requestId } } }; }
    const r = await identity.login({ email: b.email, password: b.password, ip, ua: String(ctx.req.headers['user-agent'] || ''), requestId: ctx.requestId });
    if (r.mfaRequired) {
      // no cookie: the account is not authenticated until the second factor passes
      return { status: 202, body: { mfaRequired: true, challenge: r.challenge } };
    }
    ctx.res.setHeader('set-cookie', api.cookie(r.session.token, { maxAgeSec: 12 * 3600 }));
    return { user: r.user, csrf: r.session.csrf, session: r.session.id };
  });

  add('POST', 'auth/logout', null, async (ctx) => {
    const token = parseCookies(ctx.req.headers.cookie || '')[SESSION_COOKIE];
    await identity.logout({ token, actorId: ctx.user && ctx.user.id });
    ctx.res.setHeader('set-cookie', api.clearCookie());
    return { ok: true };
  });

  add('POST', 'auth/mfa/enroll', null, async (ctx) => {
    if (!ctx.user) return { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'login required', requestId: ctx.requestId } } };
    const r = await identity.enrollMfa({ userId: ctx.user.id, email: ctx.user.email });
    return { secret: r.secret, uri: r.uri };
  });

  add('POST', 'auth/mfa/confirm', null, async (ctx) => {
    if (!ctx.user) return { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'login required', requestId: ctx.requestId } } };
    const b = await body(ctx.req);
    if (!b.code || typeof b.code !== 'string') return { status: 400, body: { error: { code: 'EVALID', message: 'missing code', requestId: ctx.requestId } } };
    const r = await identity.confirmMfa({ userId: ctx.user.id, code: b.code });
    if (smtpConfigured()) await sendMail({ to: ctx.user.email, kind: 'mfaChanged', lang: 'ar', vars: { enabled: true } });
    ctx.res.setHeader('set-cookie', api.clearCookie());          // all sessions revoked on enable
    return { status: 201, body: { enabled: true, recoveryCodes: r.recoveryCodes } };
  });

  add('POST', 'auth/mfa/verify', null, async (ctx) => {
    const b = await body(ctx.req);
    // A public endpoint must reject a malformed body as a client error, never as a 500.
    if (!b.challenge || typeof b.challenge !== 'string') return { status: 400, body: { error: { code: 'ECHALLENGE', message: 'missing challenge', requestId: ctx.requestId } } };
    if (!b.code || typeof b.code !== 'string') return { status: 400, body: { error: { code: 'EBADTOTP', message: 'missing code', requestId: ctx.requestId } } };
    const ip = api._ip(ctx.req);
    const rl = await api.limiter.hit('mfa:' + ip, 10, 60000);
    if (!rl.ok) return { status: 429, body: { error: { code: 'RATE_LIMITED', message: 'too many attempts', requestId: ctx.requestId } } };
    const r = await identity.verifyMfa({ challenge: b.challenge, code: b.code, ip, ua: String(ctx.req.headers['user-agent'] || ''), requestId: ctx.requestId });
    ctx.res.setHeader('set-cookie', api.cookie(r.session.token, { maxAgeSec: 12 * 3600 }));
    return { user: r.user, csrf: r.session.csrf, session: r.session.id };
  });

  add('POST', 'auth/mfa/recovery', null, async (ctx) => {
    const b = await body(ctx.req);
    if (!b.challenge || typeof b.challenge !== 'string') return { status: 400, body: { error: { code: 'ECHALLENGE', message: 'missing challenge', requestId: ctx.requestId } } };
    if (!b.code || typeof b.code !== 'string') return { status: 400, body: { error: { code: 'EBADRECOVERY', message: 'missing code', requestId: ctx.requestId } } };
    const rl = await api.limiter.hit('mfa-r:' + api._ip(ctx.req), 10, 60000);
    if (!rl.ok) return { status: 429, body: { error: { code: 'RATE_LIMITED', message: 'too many attempts', requestId: ctx.requestId } } };
    const r = await identity.consumeRecovery({ challenge: b.challenge, code: b.code, ip: api._ip(ctx.req), requestId: ctx.requestId });
    ctx.res.setHeader('set-cookie', api.cookie(r.session.token, { maxAgeSec: 12 * 3600 }));
    return { user: r.user, csrf: r.session.csrf, session: r.session.id };
  });

  add('POST', 'auth/mfa/disable', null, async (ctx) => {
    if (!ctx.user) return { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'login required', requestId: ctx.requestId } } };
    const b = await body(ctx.req);
    if (!b.password || typeof b.password !== 'string') return { status: 400, body: { error: { code: 'EVALID', message: 'missing password', requestId: ctx.requestId } } };
    const r = await identity.disableMfa({ userId: ctx.user.id, password: b.password });
    if (smtpConfigured()) await sendMail({ to: ctx.user.email, kind: 'mfaChanged', lang: 'ar', vars: { enabled: false } });
    ctx.res.setHeader('set-cookie', api.clearCookie());
    return { enabled: r.enabled };
  });

  add('POST', 'auth/logout-all', null, async (ctx) => {
    if (!ctx.user) return { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'login required', requestId: ctx.requestId } } };
    const n = identity.revokeAllSessions(ctx.user.id, ctx.user.id, 'user-request');
    ctx.res.setHeader('set-cookie', api.clearCookie());
    return { revoked: n };
  });

  add('GET', 'auth/me', null, (ctx) => ctx.user
    ? { user: ctx.user, permissions: identity.permissionsFor(ctx.user.id), websites: identity.websitesFor(ctx.user.id), csrf: ctx.session && ctx.session.csrf }
    : { user: null });

  add('GET', 'auth/sessions', null, (ctx) => {
    if (!ctx.user) return { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'login required', requestId: ctx.requestId } } };
    return { rows: identity.listSessions(ctx.user.id) };
  });

  add('POST', 'auth/change-password', null, async (ctx) => {
    if (!ctx.user) return { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'login required', requestId: ctx.requestId } } };
    const b = await body(ctx.req);
    await identity.changePassword({ userId: ctx.user.id, current: b.current, next: b.next, actorId: ctx.user.id });
    return { ok: true };
  });

  add('POST', 'auth/reset-request', null, async (ctx) => {
    const b = await body(ctx.req);
    const rl = await api.limiter.hit('reset:' + api._ip(ctx.req), 5, 300000);
    if (!rl.ok) return { status: 429, body: { error: { code: 'RATE_LIMITED', message: 'too many requests', requestId: ctx.requestId } } };
    const out = await identity.requestPasswordReset({ email: b.email });
    // Enumeration protection: the response is identical whether or not the account exists.
    let delivery = 'unconfigured';
    if (smtpConfigured() && out && out.token) {
      const lang = String(b.lang || 'ar');
      const mail = await sendMail({ to: b.email, kind: 'reset', lang, vars: { url: link('/reset-password', out.token) } });
      delivery = mail.ok ? 'email' : 'failed';
    }
    return { sent: true, delivery };
  });

  add('POST', 'auth/reset-consume', null, async (ctx) => {
    const b = await body(ctx.req);
    await identity.consumeReset({ token: b.token, password: b.password, requestId: ctx.requestId });
    return { ok: true };
  });

  add('POST', 'auth/invite', 'user.invite', async (ctx) => {
    const b = await body(ctx.req);
    const orgId = b.orgId || (await identity.membershipsOf(ctx.user.id))[0].orgId;
    if (ctx.memberships.every((m) => m.orgId !== orgId)) throw Object.assign(new Error('forbidden'), { code: 'EFORBIDDEN' });
    const r = await identity.invite({ email: b.email, orgId, websiteId: b.websiteId || null, role: b.role || 'content_editor', actorId: ctx.user.id, requestId: ctx.requestId });
    let delivery = 'unconfigured';
    if (smtpConfigured()) {
      const mail = await sendMail({ to: b.email, kind: 'invite', lang: String(b.lang || 'ar'),
        vars: { app: api.config.publicUrl || 'RankMadar SEO', role: b.role || 'content_editor', url: link('/accept-invite', r.token) } });
      delivery = mail.ok ? 'email' : 'failed';
    }
    const payload = { invited: b.email, delivery };
    // local development only: SMTP unset and not production — the caller needs the token
    if (!smtpConfigured() && !api.config.production) payload.devToken = r.token;
    return { status: 201, body: payload };
  });

  add('POST', 'auth/accept-invite', null, async (ctx) => {
    const b = await body(ctx.req);
    const u = await identity.acceptInvite({ token: b.token, password: b.password, name: b.name || '' });
    return { status: 201, body: { user: u } };
  });

  /* ---- organizations / websites ---- */
  add('GET', 'organizations', 'org.read', async (ctx) => {
    const rows = await identity.listOrgs({ orgIds: [...new Set(ctx.memberships.map((m) => m.orgId))] });
    return { rows, total: rows.length };
  });

  add('POST', 'organizations', 'org.manage', async (ctx) => {
    const b = await body(ctx.req);
    const org = await identity.createOrg({ name: b.name, actorId: ctx.user.id });
    await identity.addMembership({ userId: ctx.user.id, orgId: org.id, role: 'website_admin', actorId: ctx.user.id });
    return { status: 201, body: { org } };
  });

  add('GET', 'websites', 'website.read', async (ctx) => {
    const rows = await identity.websitesFor(ctx.user.id);      // the SQL repository is async; the JSON store is not
    return { rows: rows || [], total: (rows || []).length };
  });

  add('POST', 'websites', 'website.create', async (ctx) => {
    const b = await body(ctx.req);
    const orgId = b.orgId || ctx.memberships[0].orgId;
    if (ctx.memberships.every((m) => m.orgId !== orgId)) throw Object.assign(new Error('forbidden'), { code: 'EFORBIDDEN' });
    const site = await identity.createWebsite({ orgId, name: b.name, baseUrl: b.baseUrl || '', root: b.root || '', actorId: ctx.user.id });
    return { status: 201, body: { website: site } };
  });

  /* ---- M5: website settings (name, defaults, content-type templates) ---- */
  const SETTING_PLACEHOLDERS = /%%(title|sitename|sep|slug|keyphrase|excerpt)%%/g;
  const badPlaceholder = (tpl) => String(tpl || '').replace(SETTING_PLACEHOLDERS, '').includes('%%');
  add('GET', 'websites/:wid/settings', 'website.read', async (ctx, p) => {
    const siteRec = await api.websiteScope(ctx, p.wid, 'website.read');
    const settings = (await store.settingsFor(p.wid, orgIdsOf(ctx))) || {};
    return {
      settings: {
        // the identity row is the source of truth for name/baseUrl; settings may override
        name: settings.name || siteRec.name || '',
        baseUrl: settings.baseUrl || siteRec.baseUrl || '',
        defaults: settings.defaults || {},
        templates: settings.templates || {},
        sep: settings.sep || ' – ',
      },
    };
  });

  add('PUT', 'websites/:wid/settings', 'website.manage', async (ctx, p) => {
    const siteRec = await api.websiteScope(ctx, p.wid, 'website.manage');
    const b = await body(ctx.req);
    const patch = {};
    if (b.name !== undefined) {
      if (typeof b.name !== 'string' || b.name.length > 120) throw Object.assign(new Error('invalid site name'), { code: 'EVALID' });
      patch.name = b.name.trim();
    }
    if (b.baseUrl !== undefined) {
      if (b.baseUrl && !isSafeUrl(b.baseUrl)) throw Object.assign(new Error('unsafe base url'), { code: 'EVALID' });
      patch.baseUrl = b.baseUrl;
    }
    if (b.sep !== undefined) {
      if (typeof b.sep !== 'string' || b.sep.length > 5) throw Object.assign(new Error('separator must be at most 5 characters'), { code: 'EVALID' });
      patch.sep = b.sep;
    }
    if (b.defaults !== undefined) {
      if (!b.defaults || typeof b.defaults !== 'object' || Array.isArray(b.defaults)) throw Object.assign(new Error('defaults must be an object'), { code: 'EVALID' });
      patch.defaults = b.defaults;
    }
    if (b.templates !== undefined) {
      if (!b.templates || typeof b.templates !== 'object' || Array.isArray(b.templates)) throw Object.assign(new Error('templates must be an object'), { code: 'EVALID' });
      patch.templates = {};
      for (const [type, tpl] of Object.entries(b.templates)) {
        if (!/^[a-z][a-z0-9_-]{0,30}$/i.test(type)) throw Object.assign(new Error('invalid content type: ' + type), { code: 'EVALID' });
        if (!tpl || typeof tpl !== 'object') throw Object.assign(new Error('template must be an object: ' + type), { code: 'EVALID' });
        const clean = {};
        for (const field of ['title', 'description']) {
          if (tpl[field] === undefined) continue;
          if (typeof tpl[field] !== 'string' || tpl[field].length > 200) throw Object.assign(new Error('invalid template ' + field), { code: 'EVALID' });
          if (badPlaceholder(tpl[field])) throw Object.assign(new Error('unknown placeholder in ' + type + '.' + field), { code: 'EVALID' });
          clean[field] = tpl[field];
        }
        patch.templates[type] = clean;
      }
    }
    const current = (await store.settingsFor(p.wid, orgIdsOf(ctx))) || {};
    const merged = {
      name: patch.name !== undefined ? patch.name : (current.name || siteRec.name || ''),
      baseUrl: patch.baseUrl !== undefined ? patch.baseUrl : (current.baseUrl || siteRec.baseUrl || ''),
      sep: patch.sep !== undefined ? patch.sep : (current.sep || ' – '),
      defaults: Object.assign({}, current.defaults || {}, patch.defaults || {}),
      templates: Object.assign({}, current.templates || {}, patch.templates || {}),
    };
    await store.putSiteSettings(p.wid, merged);
    return { settings: merged };
  });

  // Live template preview: the SAME resolver, applied to a draft — never persisted.
  add('POST', 'websites/:wid/settings/preview', 'website.read', async (ctx, p) => {
    const siteRec = await api.websiteScope(ctx, p.wid, 'website.read');
    const b = await body(ctx.req);
    const draft = {
      name: (b.name !== undefined ? b.name : siteRec.name) || '',
      baseUrl: (b.baseUrl !== undefined ? b.baseUrl : siteRec.baseUrl) || '',
      sep: b.sep || ' – ',
      defaults: b.defaults || {},
      templates: b.templates || {},
    };
    const sample = {
      title: (b.sample && b.sample.title) || (b.sample && b.sample.h1) || '',
      slug: (b.sample && b.sample.slug) || '',
      keyphrase: (b.sample && b.sample.keyphrase) || '',
      contentType: (b.sample && b.sample.contentType) || 'page',
      states: {},
    };
    const generated = {
      title: sample.title,
      description: (b.sample && b.sample.excerpt) || '',
      canonical: draft.baseUrl && sample.slug ? draft.baseUrl.replace(/\/$/, '') + '/' + String(sample.slug).replace(/^\//, '') : null,
    };
    const resolved = resolveMetadata(sample, draft, generated);
    return { preview: { title: resolved.title, description: resolved.description, canonical: resolved.canonical }, contentType: sample.contentType };
  });

  /* ---- pages / metadata ---- */
  // Number(null) === 0 → a missing query param must fall back to the default,
  // never to LIMIT 0 (that silently returns an empty list).
  const pageNum = (v, dflt, max = 500) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.min(n, max) : dflt;
  };
  const orgIdsOf = (ctx) => [...new Set((ctx.memberships || []).map((m) => m.orgId))];
  const tenantCapable = () => typeof store.putTenant === 'function' && typeof store.listTenant === 'function';
  const selectCapable = () => typeof store.selectPages === 'function';

  /**
   * GET /websites/:wid/pages — the page-selection query the editor shell uses.
   *
   *   ?q= / ?search=   case-insensitive substring over url, title, description, keyphrase, slug
   *   ?limit= ?offset=  window over the matches (default 50, hard ceiling 500; `offset` past the end
   *                     is an empty page, never an error)
   *   ?sort=            url | -url | title | -title | modified | -modified | version | -version
   *   ?status= ?stale=  published/draft/… and analysis staleness (true|false)
   *   ?contentType=     page | product | factory | …
   *
   * Every row carries ISO-8601 UTC timestamps and nothing date-like that assumes a calendar: the
   * response names its own standard (`time`), so a UI can render Gregorian (or anything else) from
   * the same bytes. `total` is the match count BEFORE the window, `hasMore` says whether another
   * page exists, and `legacy` counts pages that no inventory can show.
   */
  add('GET', 'websites/:wid/pages', 'metadata.read', async (ctx, p) => {
    await api.websiteScope(ctx, p.wid, 'metadata.read');
    const params = ctx.url.searchParams;
    const query = {
      q: params.get('q') != null ? params.get('q') : params.get('search'),
      limit: params.get('limit'),
      offset: params.get('offset'),
      sort: params.get('sort') || 'url',
      status: params.get('status') || '',
      stale: params.get('stale'),
      contentType: params.get('contentType') || '',
    };
    const out = selectCapable()
      ? (tenantCapable()
        ? await store.selectPagesTenant(orgIdsOf(ctx), p.wid, query)
        : await store.selectPages(p.wid, query))
      : legacyListPages(p.wid, query);
    return {
      rows: out.rows.map(summary),
      total: out.total,
      limit: out.limit,
      offset: out.offset,
      hasMore: out.hasMore,
      q: out.search || '',
      sort: out.sort || 'url',
      websiteId: p.wid,
      // Pages that are stored but belong to no registered website (the legacy `site` id): they are
      // invisible to every inventory by definition, so say how many there are instead of hiding them.
      legacy: await countLegacyPages(),
      // ISO-8601 UTC only: the calendar is the client's choice (the demo's Hijri dates came from a
      // UI formatting a date without one). No server-side date formatting exists, by design.
      time: { standard: 'ISO-8601', zone: 'UTC' },
    };
  });

  /** The pre-`selectPages` fallback (a store object injected by a plugin or a test). */
  function legacyListPages(wid, query) {
    const { rows, total } = store.list({ limit: pageNum(query.limit, 50), offset: pageNum(query.offset, 0, 1000000) });
    const needle = String(query.q || '').trim().toLowerCase();
    const mine = rows.filter((r) => r.websiteId === wid);
    return {
      rows: needle ? mine.filter((r) => String(r.url || '').toLowerCase().includes(needle)) : mine,
      total, limit: pageNum(query.limit, 50), offset: pageNum(query.offset, 0), hasMore: false, search: needle, sort: 'url',
    };
  }

  /** How many stored pages no registered website claims (always 0 on a well-installed store). */
  async function countLegacyPages() {
    if (typeof store.orphanPages === 'function') return (await store.orphanPages()).length;
    return 0;
  }

  add('GET', 'websites/:wid/pages/:pid', 'metadata.read', async (ctx, p) => {
    const siteRec = await api.websiteScope(ctx, p.wid, 'metadata.read');
    const rec = tenantCapable()
      ? (await store.getTenant(orgIdsOf(ctx), p.pid)) || (await store.byUrlTenant(orgIdsOf(ctx), p.pid))
      : (store.get(p.pid) || store.byUrl(p.pid));
    if (!rec || (rec.websiteId || 'site') !== p.wid) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    ctx.res.setHeader('etag', '"v' + rec.version + '"');
    const settings = (await store.settingsFor(p.wid, orgIdsOf(ctx))) || {};
    const resolveSite = Object.assign({}, settings, {
      name: settings.name || siteRec.name || '',
      baseUrl: settings.baseUrl || siteRec.baseUrl || '',
    });
    return { record: isoRecord(rec), resolved: resolveMetadata(rec, resolveSite, {}) };
  });

  add('PUT', 'websites/:wid/pages/:pid', 'metadata.edit', async (ctx, p) => {
    await api.websiteScope(ctx, p.wid, 'metadata.edit');
    const rec = tenantCapable()
      ? (await store.getTenant(orgIdsOf(ctx), p.pid)) || (await store.byUrlTenant(orgIdsOf(ctx), p.pid))
      : (store.get(p.pid) || store.byUrl(p.pid));
    if (!rec || (rec.websiteId || 'site') !== p.wid) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    const b = await body(ctx.req);
    const ifMatch = ctx.req.headers['if-match'];
    const expected = ifMatch ? Number(String(ifMatch).replace(/\D/g, '')) : null;
    const fields = pick(b, ['title', 'description', 'canonical', 'robots', 'keyphrase', 'keyphrases', 'slug', 'headings']);
    if (fields.keyphrases !== undefined) {
      const { normaliseKeyphrases } = await import('../packages/rankmadar-store/src/schema.mjs');
      fields.keyphrases = normaliseKeyphrases(fields.keyphrases, fields.keyphrase != null ? String(fields.keyphrase) : String(rec.keyphrase || ''));
    }
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'canonical' && v && !isSafeUrl(v)) throw Object.assign(new Error('unsafe url'), { code: 'EVALID' });
      if ((k === 'title' || k === 'description') && typeof v === 'string' && v.length > 500) throw Object.assign(new Error('too long'), { code: 'EVALID' });
      if (k === 'slug' && v && !/^[A-Za-z0-9\-._~%/]+$/.test(String(v))) throw Object.assign(new Error('unsafe slug'), { code: 'EVALID' });
    }
    // Plugin veto (M3): a plugin that rejects the change stops it before anything
    // is written. A plugin that crashes or hangs is reported inside its own result
    // and cannot block the write — the host decides, the plugin only advises.
    if (plugins) {
      const verdicts = await plugins.run('metadata:validate',
        { websiteId: p.wid, pageId: rec.id, fields, current: { title: rec.title || null, description: rec.description || null } },
        { timeoutMs: 500 });
      const veto = verdicts.find((v) => v.ok && v.output && v.output.ok === false);
      if (veto) throw Object.assign(new Error('rejected by plugin ' + veto.plugin + ': ' + (veto.output.reason || 'invalid metadata')), { code: 'EVALID' });
    }
    const states = Object.assign({}, rec.states, Object.fromEntries(Object.keys(fields).map((k) => [k, 'override'])));
    const r = tenantCapable()
      ? await store.putTenant(orgIdsOf(ctx), Object.assign({}, rec, fields, { id: rec.id, states, websiteId: p.wid }), { actor: actorFor(ctx), source: 'api', expectedVersion: expected })
      : await store.put(Object.assign({}, rec, fields, { states, websiteId: p.wid }), { actor: actorFor(ctx), source: 'api', expectedVersion: expected });
    ctx.res.setHeader('etag', '"v' + r.record.version + '"');
    return { record: r.record, revision: r.revision && r.revision.id };
  });

  /* ---- M4: live analysis for the embedded editor ---- */
  add('POST', 'websites/:wid/pages/:pid/analysis', 'analysis.run', async (ctx, p) => {
    await api.websiteScope(ctx, p.wid, 'analysis.run');
    const rec = tenantCapable()
      ? (await store.getTenant(orgIdsOf(ctx), p.pid)) || (await store.byUrlTenant(orgIdsOf(ctx), p.pid))
      : (store.get(p.pid) || store.byUrl(p.pid));
    if (!rec || (rec.websiteId || 'site') !== p.wid) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    const b = await body(ctx.req);
    // The editor analyses what the author is typing right now, so the body wins;
    // a stored body is the fallback and never a silent empty analysis.
    const content = typeof b.content === 'string' && b.content.trim() ? b.content
      : (typeof rec.content === 'string' ? rec.content : '');
    if (!content.trim()) throw Object.assign(new Error('content is required for a live analysis'), { code: 'EVALID' });
    // Language: explicit, reported, never coerced to Arabic — see `resolveAnalysisLanguage`.
    const langInfo = resolveAnalysisLanguage(b.lang, [content, rec.content]);
    const lang = langInfo.analysisLanguage;
    const keyphrase = String(b.keyphrase != null ? b.keyphrase : (rec.keyphrase || ''));
    const permalink = (api.config.publicUrl || 'https://site.local') + (rec.url || '');
    const base = {
      keyword: keyphrase,
      title: b.title != null ? String(b.title) : rec.title,
      description: b.description != null ? String(b.description) : rec.description,
      slug: b.slug != null ? String(b.slug) : rec.slug,
      permalink,
      locale: lang === 'en' ? 'en_US' : 'ar',
    };
    // The independent engine is the only analysis path: no switch, no fallback, no second engine.
    // `analyzeIndependent` produces the scores, the distribution, the keyphrase group and the
    // content rows in one pass, all from the Rust/WASM component.
    const out = await (await import('../packages/rankmadar-core/src/lib/independent-analysis.mjs')).analyzeIndependent({
      content, title: base.title || '', description: base.description || '', slug: base.slug || '',
      keyphrase, keyphrases: Array.isArray(b.keyphrases) ? b.keyphrases : (Array.isArray(rec.keyphrases) ? rec.keyphrases : []),
      // Headings: the request wins (the editor derives them from what the author is typing), and
      // otherwise the outline the scan stored with the page. Only when neither exists is the list
      // empty — an empty list says "no headings known", it never invents one from the title.
      headings: Array.isArray(b.headings) ? b.headings : headingLines(rec.headings),
      headingsText: b.headings != null ? String(b.headings) : headingText(rec.headings),
      alts: Array.isArray(b.alts) ? b.alts : undefined,
      altText: b.alt != null ? String(b.alt) : '',
      anchors: Array.isArray(b.anchors) ? b.anchors : undefined,
      anchorHosts: Array.isArray(b.anchorHosts) ? b.anchorHosts : [],
      lang, permalink,
    });
    const stripLinks = (t) => String(t == null ? '' : t).replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, '$1').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    // `source` is restored here, additively: the independent assessments each name the component
    // that produced them ('rust-wasm' for a check, 'rust-score' where the row is a score), and
    // dropping it on the wire made a check indistinguishable from a number this server invented.
    const packChecks = (arr, fallback = 'rust-wasm') => (arr || []).map((r) => ({
      id: r.id,
      score: typeof r.score === 'number' ? r.score : null,
      rating: r.rating,
      hasScore: r.hasScore !== false,
      text: stripLinks(r.text),
      source: r.source || fallback,
    }));
    const seo = packChecks(out.seo);
    const readability = packChecks(out.readability);
    const arabicLayer = (out.arabic || []).map((r) => ({ id: r.id, status: r.status || r.rating || null, text: stripLinks(r.text || r.message || '') }));
    const scoreRating = (score) => (score >= 71 ? 'good' : score >= 41 ? 'ok' : 'bad');
    // Report the source that actually produced the numbers instead of asserting it: if the wasm
    // artifact failed to load, `analyzeIndependent` would have thrown and no number existed
    // to report. There is no second engine that could answer in its place.
    const scoreSource = (out.scoring && out.scoring.source) || 'unavailable';
    // Only scored verdicts are actionable; 'feedback' items are informational and
    // must not be dressed up as a red flag.
    const recommendations = [...(out.seo || []), ...(out.readability || [])]
      .filter((r) => r.hasScore !== false && r.rating && r.rating !== 'good')
      .map((r) => ({ id: r.id, rating: r.rating, hint: i18n.hintFor(r.id, lang) || stripLinks(r.text) }));
    return {
      page: { id: rec.id, url: rec.url || null, websiteId: p.wid },
      // What was asked for, whether this build implements it, where it came from, and what the
      // analysis was actually produced in. Four fields, because collapsing them is how the old
      // `b.lang === 'en' ? 'en' : 'ar'` turned 'fr' into a silent Arabic analysis.
      language: langInfo.language,
      languageSupported: langInfo.languageSupported,
      languageSource: langInfo.languageSource,
      analysisLanguage: lang,
      ...(langInfo.message ? { message: langInfo.message } : {}),
      direction: lang === 'ar' ? 'rtl' : 'ltr',
      // The route builds the response explicitly, so the independent assessment has to be
      // part of that object — mutating `out` upstream is not enough.
      distribution: out.distribution || null,
      feature: out.premium || null,
      keyphrases: out.keyphrases || [],
      contentAssessments: out.contentAssessments || [],
      input: { keyphrase, title: base.title || '', description: base.description || '', slug: base.slug || '' },
      scores: {
        seo: { score: out.scores.seo, rating: out.scores.seo == null ? 'unavailable' : scoreRating(out.scores.seo), state: out.scores.seoState, source: scoreSource },
        readability: { score: out.scores.readability, rating: out.scores.readability == null ? 'unavailable' : scoreRating(out.scores.readability), state: out.scores.readabilityState, source: scoreSource },
      },
      scoring: out.scoring || null,
      checks: { seo, readability, arabic: arabicLayer },
      recommendations,
      measurements: {
        words: (out.content && out.content.words) != null ? out.content.words : (out.measurements && out.measurements.wordCount) || 0,
        characters: (out.content && out.content.characters) != null ? out.content.characters : String(content || '').length,
        // A real number on the independent path, and labelled: the engine that produced it runs in
        // Node, so it is the nominal estimate that mirrors the Rust `width_px`, not a canvas
        // measurement. `titleWidthEstimate: false` is reserved for a browser-measured value.
        titleWidth: out.titleWidth == null ? null : out.titleWidth,
        titleWidthEstimate: out.titleWidthEstimate !== false,
        titleWidthMethod: out.titleWidthMethod || 'nominal-unigram-per-char-class',
      },
      notes: out.notes || [],
    };
  });

  /* ---- content intelligence + internal links: read-only UI adapters ---- */
  //
  // `packages/rankmadar-core/src/lib/content-intel.mjs` is the product's content analyser and
  // `content-intel-report.mjs` is its own report layer (rows in the product's state vocabulary).
  // Neither had an HTTP surface, so the dashboard had nothing real to render for either section.
  // These two routes expose exactly what those modules return over the stored page records, and
  // add nothing: no crawl, no fetch, no model, no number this server did not receive.
  //
  // What is deliberately absent is stated in each response (`graph`, `limits`, the `needs_*`
  // rows) instead of being returned as a zero: a metric the product cannot compute is named,
  // never approximated. The seam and its reasons: docs/UI-CONTENT-LINKS.md.

  /** Pages one content-intel pass reads. Reported in the response, never applied silently. */
  const CONTENT_INTEL_MAX_PAGES = 200;

  /** The stored pages of one website, tenant-scoped, with the read cap reported. */
  async function readSitePages(ctx, wid) {
    const { loadSitePages } = await import('../packages/rankmadar-core/src/lib/multisite.mjs');
    const rows = await loadSitePages(store, orgIdsOf(ctx), wid, { max: CONTENT_INTEL_MAX_PAGES + 1 });
    return { rows: rows.slice(0, CONTENT_INTEL_MAX_PAGES), truncated: rows.length > CONTENT_INTEL_MAX_PAGES };
  }

  /** Rows per state, in the five states the content module defines. */
  function stateCounts(rows) {
    const out = { rows: rows.length, confirmed: 0, heuristic: 0, needs_site: 0, not_applicable: 0, unsupported: 0 };
    for (const r of rows) if (r && out[r.state] !== undefined) out[r.state]++;
    return out;
  }

  /**
   * The path a stored URL names, folded the way `content-intel.mjs` folds it (keyOfUrl):
   * pathname only, decoded, `/index.html` -> `/`, no trailing slash. Two stored URLs that differ
   * by a trailing slash or an index page are the same page — one rule, in both places.
   */
  function linkKey(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    let pathname;
    try { pathname = new URL(raw, 'https://rankmadar.invalid/').pathname; } catch { pathname = raw.split('#')[0].split('?')[0]; }
    let out = pathname;
    try { out = decodeURIComponent(out); } catch { /* keep the encoded form */ }
    return out.replace(/\/index\.html?$/i, '/').replace(/\/+$/, '') || '/';
  }

  add('GET', 'websites/:wid/content-intel', 'metadata.read', async (ctx, p) => {
    await api.websiteScope(ctx, p.wid, 'metadata.read');
    const { rows, truncated } = await readSitePages(ctx, p.wid);
    const ci = await import('../packages/rankmadar-core/src/lib/content-intel.mjs');
    const report = await import('../packages/rankmadar-core/src/lib/content-intel-report.mjs');

    // What the stored records actually carry. A page with no stored `content` is not dropped:
    // the module then says which check could not run, and that sentence is what the UI shows.
    const stored = rows.map((r) => ({
      id: r.id,
      url: String(r.url || r.sourceId || ''),
      title: String(r.title || ''),
      description: String(r.description || ''),
      keyphrase: String(r.keyphrase || ''),
      contentType: r.contentType || 'page',
      content: typeof r.content === 'string' ? r.content : '',
    }));
    const withContent = stored.filter((s) => s.content.trim()).length;

    // Site-wide rows over the same pages. The link inventory is not stored (see the links route),
    // so `site/orphan-pages` and `site/cornerstone-hints` come back needs_site — never a zero.
    const site = report.reportSite(
      stored.map(({ url, title, description, content }) => ({ url, title, description, content })),
    );

    const pages = stored.map((s) => {
      const rep = report.reportPage(
        { url: s.url, title: s.title, description: s.description, content: s.content },
        { keyphrase: s.keyphrase },
      );
      const cov = rep.coverage || {};
      return {
        id: s.id,
        url: s.url,
        title: s.title,
        contentType: s.contentType,
        keyphrase: s.keyphrase,
        // false when the module fell back to a phrase it derived from the text itself
        keyphraseSupplied: Boolean(s.keyphrase),
        hasContent: Boolean(s.content.trim()),
        state: rep.state,
        lang: rep.lang,
        inventory: rep.inventory,
        coverage: {
          primaryPhrase: cov.primaryPhrase == null ? null : cov.primaryPhrase,
          covered: cov.covered || 0,
          paragraphs: cov.paragraphs || 0,
          pct: typeof cov.pct === 'number' ? cov.pct : null,
          sections: Array.isArray(cov.sections) ? cov.sections : [],
        },
        terms: rep.terms.slice(0, 8),
        phrases: rep.phrases.slice(0, 5),
        topics: rep.topics.slice(0, 5),
        repeats: { count: rep.repeats.length, pairs: rep.repeats.slice(0, 10) },
        // The measured payload stays in the arrays above, so a row carries no duplicated data.
        rows: rep.rows.map(({ items, ...row }) => row),
        counts: stateCounts(rep.rows),
      };
    });

    return {
      websiteId: p.wid,
      engine: report.ENGINE,
      source: {
        storage: 'stored page records',
        fields: report.READ_FIELDS,
        pages: stored.length,
        withContent,
        truncated,
        keyphrase: 'the page record\'s own keyphrase when it has one, otherwise the strongest phrase the module derived',
      },
      state: site.state,
      counts: stateCounts(pages.reduce((acc, x) => acc.concat(x.rows), site.rows)),
      site: {
        state: site.state,
        pages: site.pages,
        usablePages: site.usablePages,
        duplicateTitles: site.duplicateTitles,
        duplicateDescriptions: site.duplicateDescriptions,
        duplicateContent: site.duplicateContent,
        nearDuplicateContent: site.nearDuplicateContent,
        similarContent: site.similarContent,
        cannibalization: site.cannibalization,
        orphans: site.orphans,
        cornerstone: site.cornerstone,
        termDocumentFrequency: site.termDocumentFrequency,
        rows: site.rows,
      },
      pages,
      states: ci.STATES,
      limits: { content: ci.LIMITS, technical: ci.TECH_LIMITS },
    };
  });

  add('GET', 'websites/:wid/links', 'metadata.read', async (ctx, p) => {
    const siteRec = await api.websiteScope(ctx, p.wid, 'metadata.read');
    const settings = (await store.settingsFor(p.wid, orgIdsOf(ctx))) || {};
    const { rows, truncated } = await readSitePages(ctx, p.wid);
    const { validateHreflang, TECH_LIMITS } = await import('../packages/rankmadar-core/src/lib/content-intel.mjs');

    const siteHost = (() => {
      const base = String(settings.baseUrl || siteRec.baseUrl || '');
      try { return base ? new URL(base).hostname.toLowerCase() : ''; } catch { return ''; }
    })();

    const inventory = new Map();
    for (const r of rows) {
      const k = linkKey(r.url || r.sourceId);
      if (k) inventory.set(k, r.id);
    }

    /**
     * Where a stored canonical points, from stored records only:
     *   missing            — the record keeps no canonical
     *   self               — it names the page it sits on
     *   in_inventory       — another stored page of this site
     *   outside_inventory  — this site's path, but no stored page answers it
     *   external           — another host (a cross-domain canonical)
     *   invalid            — it cannot be read as a URL
     */
    function canonicalStatus(canonical, selfUrl) {
      if (!canonical) return 'missing';
      let resolved;
      try {
        resolved = new URL(canonical, 'https://rankmadar.invalid' + (selfUrl.startsWith('/') ? selfUrl : '/' + selfUrl));
      } catch {
        return 'invalid';
      }
      const host = resolved.hostname.toLowerCase();
      const siteRelative = host === 'rankmadar.invalid';
      if (!siteRelative && siteHost && host !== siteHost) return 'external';
      if (!siteRelative && !siteHost) return 'external';
      const key = linkKey(canonical);
      if (!key) return 'invalid';
      if (key === linkKey(selfUrl)) return 'self';
      return inventory.has(key) ? 'in_inventory' : 'outside_inventory';
    }

    const pages = rows.map((r) => {
      const url = String(r.url || r.sourceId || '');
      const canonical = String(r.canonical || '');
      const alternates = Array.isArray(r.hreflang) ? r.hreflang : [];
      const hreflang = validateHreflang(alternates, { selfUrl: url, pageLang: String(r.locale || '') });
      const storedRow = (r.analysis && Array.isArray(r.analysis.seo) ? r.analysis.seo : []).find((x) => x && x.id === 'links') || null;
      return {
        id: r.id,
        url,
        title: String(r.title || ''),
        canonical: canonical || null,
        canonicalStatus: canonicalStatus(canonical, url),
        previousUrls: Array.isArray(r.historicalUrls) ? r.historicalUrls.length : 0,
        hreflang: {
          state: hreflang.state,
          entries: hreflang.entries.length,
          problems: hreflang.problems,
          rows: alternates.length
            ? hreflang.findings.map((f) => ({ id: f.id, state: f.state, detail: f.detail, recommendation: f.recommendation, limitation: f.limitation }))
            : [],
        },
        // The product's own verdict about this page's link inventory, exactly as stored: an
        // analysis that saw the HTML counts the links; an editor-only analysis says needs_site.
        // The text is the engine's, not a number this server parsed out of a sentence.
        stored: storedRow
          ? {
            state: storedRow.state || null,
            rating: storedRow.rating || null,
            text: String(storedRow.text || storedRow.detail || ''),
            source: storedRow.source || null,
          }
          : null,
      };
    });

    const tally = (key) => pages.filter((x) => x.canonicalStatus === key).length;
    const withAlternates = pages.filter((x) => x.hreflang.entries > 0);
    const seen = pages.filter((x) => x.stored && x.stored.state);
    return {
      websiteId: p.wid,
      source: {
        storage: 'stored page records',
        fields: ['url', 'canonical', 'hreflang', 'historicalUrls', 'locale', 'analysis.seo[links]'],
        pages: rows.length,
        truncated,
        siteHost: siteHost || null,
      },
      summary: {
        pages: rows.length,
        canonical: {
          missing: tally('missing'),
          self: tally('self'),
          inInventory: tally('in_inventory'),
          outsideInventory: tally('outside_inventory'),
          external: tally('external'),
          invalid: tally('invalid'),
        },
        hreflang: {
          pagesWithAlternates: withAlternates.length,
          entries: withAlternates.reduce((n, x) => n + x.hreflang.entries, 0),
          problems: pages.reduce((n, x) => n + x.hreflang.problems.length, 0),
        },
        storedLinkVerdicts: {
          analysed: seen.length,
          needsSite: seen.filter((x) => x.stored.state === 'needs_site').length,
          unanalysed: pages.length - seen.length,
        },
      },
      // The internal link graph is not available from stored records. This block is the honest
      // statement of why and of what would make it computable — no count here stands in for an
      // unknown number, and no chart is drawn from nothing.
      graph: {
        state: 'needs_site',
        available: false,
        metrics: ['outbound-internal', 'inbound-internal', 'orphan-pages', 'broken-internal-targets'],
        reason: 'no stored page record carries its internal links: the record keeps url, canonical, hreflang and the analysed text, and that text is stored without its anchors',
        needs: [
          'per-page anchors with their hosts — the shape content.rs `link_assess` and content-intel `countLinks` consume',
          'the editor sends anchors and hosts to POST /websites/:wid/pages/:pid/analysis, but the stored record does not keep them',
          'a scan of the built HTML has the same anchors; importing that inventory into the store would make this section computable',
        ],
        limits: TECH_LIMITS,
      },
      pages,
    };
  });

  add('GET', 'websites/:wid/technical', 'metadata.read', async (ctx, p) => {
    const siteRec = await api.websiteScope(ctx, p.wid, 'metadata.read');
    const limit = pageNum(ctx.url.searchParams.get('limit'), 500);
    const out = selectCapable()
      ? (tenantCapable()
        ? await store.selectPagesTenant(orgIdsOf(ctx), p.wid, { limit })
        : await store.selectPages(p.wid, { limit }))
      : legacyListPages(p.wid, { limit });
    const settings = (await store.settingsFor(p.wid, orgIdsOf(ctx))) || {};
    // Same precedence as the document builders (`integrations.mjs → baseUrlInfoFor`): the saved
    // website settings first, then the identity record, so this row, robots.txt and sitemap.xml
    // cannot disagree about the origin.
    const resolveSite = Object.assign({}, settings, {
      name: settings.name || siteRec.name || '',
      baseUrl: settings.baseUrl || siteRec.baseUrl || '',
    });
    const rows = out.rows.map((rec) => technicalRow(rec, resolveSite));
    // Counted from the rows that were returned, so a truncated window cannot inflate a total.
    const summary = {
      pages: rows.length,
      withCanonical: rows.filter((r) => !!r.canonical.value).length,
      withRobots: rows.filter((r) => !!r.robots.value).length,
      withHreflang: rows.filter((r) => r.hreflang.count > 0).length,
      withJsonLd: rows.filter((r) => r.jsonLd.stored).length,
      jsonLdWithIssues: rows.filter((r) => r.jsonLd.stored && !r.jsonLd.valid).length,
      analysed: rows.filter((r) => !!r.analysis).length,
      stale: rows.filter((r) => r.stale).length,
    };
    return {
      websiteId: p.wid,
      baseUrl: resolveSite.baseUrl || null,
      total: out.total,
      count: rows.length,
      hasMore: !!out.hasMore,
      summary,
      rows,
      time: { standard: 'ISO-8601', zone: 'UTC' },
      sources: {
        record: 'stored page record: url, title, description, canonical, robots, hreflang, schema, analysis',
        jsonLd: 'packages/rankmadar-core/src/lib/schema-validate.mjs → validateLd()',
        hreflang: 'packages/rankmadar-core/src/lib/content-intel.mjs → validateHreflang()',
        scores: 'the stored analysis written by POST /websites/:wid/pages/:pid/analysis',
      },
      limitations: [
        'nothing is fetched: the stored body is text, so a JSON-LD block that exists only in the site\'s HTML file is not visible here — only a block stored on the record',
        'hreflang languages/regions are not matched against an ISO registry: only structure is reported (missing url, duplicate pair, missing self-reference)',
        'title and description lengths are string lengths, not pixel widths',
        'breadcrumbs are not a field of the stored record, so no breadcrumb row is produced',
      ],
      generatedAt: new Date().toISOString(),
    };
  });

  add('GET', 'websites/:wid/pages/:pid/revisions', 'revision.read', async (ctx, p) => {
    await api.websiteScope(ctx, p.wid, 'revision.read');
    const rec = tenantCapable()
      ? (await store.getTenant(orgIdsOf(ctx), p.pid)) || (await store.byUrlTenant(orgIdsOf(ctx), p.pid))
      : (store.get(p.pid) || store.byUrl(p.pid));
    if (!rec || (rec.websiteId || 'site') !== p.wid) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    const rows = tenantCapable() ? await store.historyTenant(orgIdsOf(ctx), rec.id) : store.history(rec.id);
    // Revision timestamps are ISO too (and normalised to UTC), so a history view cannot mix calendars.
    return { rows: rows.map((r) => Object.assign({}, r, { at: isoUtc(r.at) })) };
  });

  add('POST', 'websites/:wid/pages/:pid/rollback', 'revision.rollback', async (ctx, p) => {
    await api.websiteScope(ctx, p.wid, 'revision.rollback');
    const rec = tenantCapable()
      ? (await store.getTenant(orgIdsOf(ctx), p.pid)) || (await store.byUrlTenant(orgIdsOf(ctx), p.pid))
      : (store.get(p.pid) || store.byUrl(p.pid));
    if (!rec || (rec.websiteId || 'site') !== p.wid) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    const b = await body(ctx.req);
    const r = tenantCapable()
      ? await store.rollbackTenant(orgIdsOf(ctx), rec.id, b.revisionId, { actor: actorFor(ctx) })
      : await store.rollback(rec.id, b.revisionId, { actor: actorFor(ctx) });
    return { record: r.record, revision: r.revision && r.revision.id };
  });

  /* ================= STUDIO-2: page body publishing =================
   *
   * `docs/STUDIO-CONTRACTS.md` §1. One route writes body content, and it writes exactly one marked
   * region of one static HTML file — validated, sanitised, backed up and audited before it reports
   * success. Everything that touches the disk is in `server/publish.mjs`; everything that decides
   * WHO may touch it is here.
   */

  /** A page the caller's tenants can see. A cross-tenant id is 404, never 403. */
  async function contentPage(ctx, pageId) {
    const id = String(pageId || '');
    if (!id) throw Object.assign(new Error('page not found'), { code: 'ENOTFOUND' });
    const rec = tenantCapable()
      ? await store.getTenant(orgIdsOf(ctx), id)
      : (store.get(id) || store.byUrl(id));
    if (!rec || !rec.id) throw Object.assign(new Error('page not found'), { code: 'ENOTFOUND' });
    return rec;
  }

  /**
   * Rule 8, in order: session (route permission) → role → tenant → site membership → page belongs to
   * that site. `websiteScope` is the same check every other website route uses, so a role that is
   * refused a metadata edit is refused a body write for the same reason — and cross-tenant ids stay
   * invisible.
   */
  async function contentScope(ctx, pageId, permission) {
    const page = await contentPage(ctx, pageId);
    if (!page.websiteId) throw Object.assign(new Error('page not found'), { code: 'ENOTFOUND' });
    const site = await api.websiteScope(ctx, page.websiteId, permission);
    if (String(page.websiteId) !== String(site.id)) throw Object.assign(new Error('page not found'), { code: 'ENOTFOUND' });
    const settings = (await store.settingsFor(page.websiteId, orgIdsOf(ctx))) || {};
    return { page, site, settings };
  }

  /**
   * Rule 8's CSRF clause, enforced in the handler as well as in the shared middleware: a cookie
   * session must send its own per-session token in `x-csrf-token`. It is never read from the query
   * string, so a link cannot carry it. An API key is a bearer credential the browser does not attach
   * by itself, so there is no cross-site request to forge.
   */
  function contentCsrf(ctx) {
    if (!ctx.session) return null;
    const sent = String(ctx.req.headers['x-csrf-token'] || '');
    if (!sent || sent !== ctx.session.csrf) {
      return { status: 403, body: { error: { code: 'CSRF_FAILED', message: 'csrf token missing or wrong', requestId: ctx.requestId } } };
    }
    return null;
  }

  /** Rule 9: a page whose integration cannot be written by a file says 501 and names what to use. */
  function notWritable(ctx, kind) {
    const w = publish.writabilityOf(kind);
    return {
      status: 501,
      body: {
        written: false,
        kind: w.kind,
        mechanism: w.mechanism,
        error: { code: 'ENotWritable', message: w.message, kind: w.kind, mechanism: w.mechanism, requestId: ctx.requestId },
      },
    };
  }

  /** Record the write in the store: one revision carrying the whole audit trail (rule 7). */
  async function auditContent(ctx, page, audit, extra = {}) {
    const patch = Object.assign({ id: page.id, websiteId: page.websiteId }, extra);
    const opts = { actor: actorFor(ctx), source: audit.op || 'publish', op: audit.op || 'publish', revisionExtra: { publish: audit } };
    const r = tenantCapable()
      ? await store.putTenant(orgIdsOf(ctx), patch, opts)
      : await store.put(patch, opts);
    return (r && (r.revision && r.revision.id)) || (r && r.revisionId) || null;
  }

  add('GET', 'pages/:pageId/content', 'metadata.read', async (ctx, p) => {
    const scope = await contentScope(ctx, p.pageId, 'metadata.read');
    const { page, site, settings } = scope;
    const kind = publish.integrationKindOf({ page, site, settings, target: { kind: ctx.url.searchParams.get('kind') || '' } });
    if (!publish.writabilityOf(kind).writable) return notWritable(ctx, kind);

    const wantedFile = String(ctx.url.searchParams.get('file') || page.file || '').trim();
    const root = String((site && site.root) || api.config.siteDir || '').trim();
    if (!root) return { status: 422, body: { error: { code: 'ENoSiteRoot', message: 'this website has no filesystem root registered', requestId: ctx.requestId } } };
    if (!wantedFile) return { status: 422, body: { error: { code: 'EVALID', message: 'pass ?file=<path inside the website root>', requestId: ctx.requestId } } };

    const resolved = publish.resolveTargetFile({ root, file: wantedFile });
    if (!resolved.ok) {
      const status = resolved.code === 'ETRAVERSAL' || resolved.code === 'ESYMLINK' || resolved.code === 'EABS' ? 403 : (resolved.code === 'ENOENT' ? 404 : 422);
      return { status, body: { error: { code: resolved.code, message: resolved.reason, requestId: ctx.requestId } } };
    }
    const file = publish.readPageFile(resolved.abs);
    const region = publish.resolveRegion(file.text, {
      region: String(ctx.url.searchParams.get('region') || '').trim(),
      selector: publish.configuredRegionOf({ site, settings }),
    });
    if (!region.ok) return { status: 422, body: { error: { code: region.code, message: region.reason, requestId: ctx.requestId } } };

    ctx.res.setHeader('etag', '"' + file.revision + '"');
    return {
      pageId: page.id,
      websiteId: page.websiteId,
      file: resolved.rel,
      region: region.name,
      regionTag: region.tag,
      regionSource: region.source,
      revision: file.revision,
      bytes: file.size,
      html: region.inner,
      writable: true,
      kind: publish.writabilityOf(kind).kind,
      time: { standard: 'ISO-8601', zone: 'UTC' },
    };
  });

  add('POST', 'pages/:pageId/content', 'metadata.edit', async (ctx, p) => {
    const csrf = contentCsrf(ctx);
    if (csrf) return csrf;
    const scope = await contentScope(ctx, p.pageId, 'metadata.edit');
    const { page, site, settings } = scope;
    const b = await body(ctx.req, CONTENT_BODY_LIMIT);

    // Rule 9 first: a non-writable integration must not be told anything about a file.
    const kind = publish.integrationKindOf({ target: b && b.target, page, site, settings });
    if (!publish.writabilityOf(kind).writable) return notWritable(ctx, kind);

    if (typeof b.html !== 'string') {
      return { status: 422, body: { error: { code: 'EVALID', message: 'html must be a string (the region body)', requestId: ctx.requestId } } };
    }

    const target = (b && typeof b.target === 'object' && b.target) || {};
    const root = String((site && site.root) || api.config.siteDir || '').trim();
    if (!root) return { status: 422, body: { error: { code: 'ENoSiteRoot', message: 'this website has no filesystem root registered, so no page file can be written', requestId: ctx.requestId } } };
    const file = String(target.file || page.file || '').trim();
    if (!file) return { status: 422, body: { error: { code: 'EVALID', message: 'target.file is required (a path inside the website root)', requestId: ctx.requestId } } };
    const resolved = publish.resolveTargetFile({ root, file });
    if (!resolved.ok) {
      const status = resolved.code === 'ETRAVERSAL' || resolved.code === 'ESYMLINK' || resolved.code === 'EABS' ? 403 : (resolved.code === 'ENOENT' ? 404 : 422);
      return { status, body: { error: { code: resolved.code, message: resolved.reason, requestId: ctx.requestId } } };
    }

    const region = String(target.region || '').trim();
    const selector = publish.configuredRegionOf({ site, settings });
    const ifMatch = String(b.ifMatch || ctx.req.headers['if-match'] || '');
    const at = new Date();

    const result = publish.publishToFile({
      file: resolved.abs, body: b.html, region, selector, ifMatch, at,
      dryRun: b.publish === false,                       // validate without writing
    });
    if (!result.ok) {
      const status = result.status || 422;
      const payload = { error: { code: result.code, message: result.reason, requestId: ctx.requestId } };
      if (result.currentRevision) {
        payload.error.currentRevision = result.currentRevision;
        payload.currentRevision = result.currentRevision;
      }
      return { status, body: payload };
    }

    const audit = {
      op: b.publish === false ? 'publish-dry-run' : 'publish',
      at: at.toISOString(),
      actor: actorFor(ctx),
      websiteId: page.websiteId,
      pageId: page.id,
      file: resolved.rel,
      region: result.region,
      regionTag: result.regionTag,
      regionSource: result.regionSource,
      bytesBefore: result.bytesBefore,
      bytesAfter: result.bytesAfter,
      regionBytesBefore: result.regionBytesBefore,
      regionBytesAfter: result.regionBytesAfter,
      previousRevision: result.previousRevision,
      revision: result.revision,
      backup: result.backup,
      legacyBackup: result.legacyBackup || null,
      ifMatch: publish.normaliseIfMatch(ifMatch),
      requestId: ctx.requestId,
    };

    let revisionId = null;
    let title = null;
    if (result.written) {
      const patch = { analysisStale: true, publish: audit };
      if (typeof b.title === 'string' && b.title.trim() && b.title.trim() !== page.title) {
        title = b.title.trim().slice(0, 500);
        patch.title = title;
      }
      patch.contentHash = hashContent(publish.readPageFile(resolved.abs).text);
      try {
        revisionId = await auditContent(ctx, page, audit, patch);
      } catch (e) {
        // The file IS written. Saying otherwise would be a lie the UI would amplify, so report the
        // write and the audit failure separately, with the backup that can undo it.
        return {
          status: 500,
          body: {
            written: true, audited: false, revision: result.revision, backup: result.backup,
            region: result.region, error: { code: 'EAuditFailed', message: 'the file was written but the audit record could not be stored: ' + (e.code || e.message), requestId: ctx.requestId },
          },
        };
      }
    }

    if (result.written) ctx.res.setHeader('etag', '"' + result.revision + '"');
    return {
      written: result.written,
      dryRun: !!result.dryRun,
      revision: result.revision,
      previousRevision: result.previousRevision,
      backup: result.backup,                              // rule 10: the name the UI must show
      legacyBackup: result.legacyBackup || null,
      region: result.region,
      regionTag: result.regionTag,
      regionSource: result.regionSource,
      bytesBefore: result.bytesBefore,
      bytesAfter: result.bytesAfter,
      regionBytesBefore: result.regionBytesBefore,
      regionBytesAfter: result.regionBytesAfter,
      unchangedOutsideRegion: result.unchangedOutsideRegion,
      removedBySanitiser: !!result.removedBySanitiser,
      file: resolved.rel,
      pageId: page.id,
      websiteId: page.websiteId,
      title,
      revisionId,
    };
  });

  add('POST', 'pages/:pageId/content/restore', 'metadata.edit', async (ctx, p) => {
    const csrf = contentCsrf(ctx);
    if (csrf) return csrf;
    const { page, site, settings } = await contentScope(ctx, p.pageId, 'metadata.edit');
    const b = await body(ctx.req, CONTENT_BODY_LIMIT);
    const kind = publish.integrationKindOf({ target: b && b.target, page, site, settings });
    if (!publish.writabilityOf(kind).writable) return notWritable(ctx, kind);

    const target = (b && typeof b.target === 'object' && b.target) || {};
    const root = String((site && site.root) || api.config.siteDir || '').trim();
    if (!root) return { status: 422, body: { error: { code: 'ENoSiteRoot', message: 'this website has no filesystem root registered', requestId: ctx.requestId } } };
    const file = String(target.file || page.file || '').trim();
    if (!file) return { status: 422, body: { error: { code: 'EVALID', message: 'target.file is required', requestId: ctx.requestId } } };
    const resolved = publish.resolveTargetFile({ root, file });
    if (!resolved.ok) {
      const status = resolved.code === 'ETRAVERSAL' || resolved.code === 'ESYMLINK' || resolved.code === 'EABS' ? 403 : (resolved.code === 'ENOENT' ? 404 : 422);
      return { status, body: { error: { code: resolved.code, message: resolved.reason, requestId: ctx.requestId } } };
    }

    let backup = String(b.backup || '').trim();
    let fromRevision = null;
    if (!backup) {
      const wanted = String(b.revision || '').trim();
      if (!wanted) return { status: 422, body: { error: { code: 'EVALID', message: 'send {backup: "<name>"} or {revision: "<id>"}', requestId: ctx.requestId } } };
      const rows = tenantCapable() ? await store.historyTenant(orgIdsOf(ctx), page.id) : store.history(page.id);
      const rev = (rows || []).find((r) => r && (r.id === wanted || r.revisionId === wanted));
      if (!rev) return { status: 404, body: { error: { code: 'ENOTFOUND', message: 'no such revision for this page', requestId: ctx.requestId } } };
      backup = String((rev.publish && rev.publish.backup) || '').trim();
      fromRevision = rev.id || rev.revisionId || wanted;
      if (!backup) return { status: 422, body: { error: { code: 'EVALID', message: 'that revision recorded no file backup to restore', requestId: ctx.requestId } } };
    }

    const region = String(target.region || '').trim();
    const at = new Date();
    const restored = publish.restoreBackupToFile({ file: resolved.abs, backup, region, selector: publish.configuredRegionOf({ site, settings }), at });
    if (!restored.ok) {
      const status = restored.status || 422;
      return { status, body: { error: { code: restored.code, message: restored.reason, requestId: ctx.requestId } } };
    }

    const audit = {
      op: 'restore', at: at.toISOString(), actor: actorFor(ctx), websiteId: page.websiteId, pageId: page.id,
      file: resolved.rel, region: restored.region, regionTag: restored.regionTag,
      bytesBefore: restored.bytesBefore, bytesAfter: restored.bytesAfter,
      previousRevision: restored.previousRevision, revision: restored.revision,
      backup: restored.backup, versionedBackup: restored.versioned && restored.versioned.name,
      fromRevision, requestId: ctx.requestId,
    };
    let revisionId = null;
    try {
      revisionId = await auditContent(ctx, page, audit, { publish: audit, analysisStale: true, contentHash: hashContent(publish.readPageFile(resolved.abs).text) });
    } catch (e) {
      return {
        status: 500,
        body: { restored: true, audited: false, revision: restored.revision, backup: restored.backup, error: { code: 'EAuditFailed', message: 'the file was restored but the audit record could not be stored: ' + (e.code || e.message), requestId: ctx.requestId } },
      };
    }
    ctx.res.setHeader('etag', '"' + restored.revision + '"');
    return {
      restored: true,
      revision: restored.revision,
      previousRevision: restored.previousRevision,
      backup: restored.backup,
      versionedBackup: restored.versioned && restored.versioned.name,
      region: restored.region,
      bytesBefore: restored.bytesBefore,
      bytesAfter: restored.bytesAfter,
      file: resolved.rel,
      pageId: page.id,
      websiteId: page.websiteId,
      revisionId,
    };
  });

  /* ---- redirects (per website, `_redirects` file in the site root) ---- */

  /**
   * The website's filesystem root, or a typed refusal. The file lives under the site the caller
   * selected: two websites with different roots cannot see each other's rules, and there is no
   * global rule store that could leak one tenant's paths into another's.
   */
  function redirectsRootOf(site) {
    const root = String((site && site.root) || '').trim();
    if (!root) return { error: { status: 422, code: 'ENoSiteRoot', message: 'this website has no filesystem root registered, so it cannot hold a _redirects file' } };
    const abs = path.resolve(root);
    try {
      if (!fs.statSync(abs).isDirectory()) return { error: { status: 422, code: 'EBadSiteRoot', message: 'the website root is not a directory' } };
    } catch {
      return { error: { status: 422, code: 'ENoSiteRoot', message: 'the website root does not exist on this server' } };
    }
    return { root: abs, file: path.join(abs, '_redirects') };
  }

  function readWebsiteRedirects(file) {
    if (!fs.existsSync(file)) return { rules: [], text: '' };
    const text = fs.readFileSync(file, 'utf8');
    return { rules: parseRedirectsFile(text).rules, text };
  }

  /** Backup then write. The same `_redirects.bak` convention the single-site server uses. */
  function writeWebsiteRedirects(file, rules) {
    if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
    const text = serialiseRedirects(rules) + (rules.length ? '\n' : '');
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
    return text;
  }

  function redirectSummary(rules, problems) {
    return {
      file: '_redirects',
      rules,
      problems,
      counts: {
        total: rules.length,
        moved301: rules.filter((r) => r.status === 301).length,
        temporary302: rules.filter((r) => r.status === 302).length,
        gone410: rules.filter((r) => r.status === 410).length,
      },
    };
  }

  add('GET', 'websites/:wid/redirects', 'redirect.read', async (ctx, p) => {
    const site = await api.websiteScope(ctx, p.wid, 'redirect.read');
    const where = redirectsRootOf(site);
    if (where.error) return { status: where.error.status, body: { error: Object.assign({ requestId: ctx.requestId }, where.error) } };
    const { rules } = readWebsiteRedirects(where.file);
    return Object.assign({ websiteId: p.wid }, redirectSummary(rules, validateRedirectRules(rules)));
  });

  add('POST', 'websites/:wid/redirects', 'redirect.manage', async (ctx, p) => {
    const site = await api.websiteScope(ctx, p.wid, 'redirect.manage');
    const where = redirectsRootOf(site);
    if (where.error) return { status: where.error.status, body: { error: Object.assign({ requestId: ctx.requestId }, where.error) } };
    const b = await body(ctx.req);
    const from = String((b && b.from) || '').trim();
    const to = String((b && b.to) || '').trim();
    const status = b && b.status != null ? Number(b.status) : 301;
    if (!from) return { status: 400, body: { error: { code: 'EVALID', message: 'from is required', requestId: ctx.requestId } } };
    if (!REDIRECT_STATUSES.includes(status)) return { status: 400, body: { error: { code: 'EBADSTATUS', message: 'status must be one of ' + REDIRECT_STATUSES.join(', '), requestId: ctx.requestId } } };
    const current = readWebsiteRedirects(where.file).rules;
    if (current.some((r) => r.from === from)) return { status: 409, body: { error: { code: 'EDUPLICATE', message: 'a rule for this source already exists', requestId: ctx.requestId } } };
    const next = current.concat([{ from, to: status === 410 ? '' : to, status }]);
    const problems = validateRedirectRules(next);
    const mine = problems.filter((x) => x.from === from);
    if (mine.length) return { status: 422, body: { error: { code: 'EVALID', message: mine.map((x) => x.problem).join(' · '), problems: mine, requestId: ctx.requestId } } };
    writeWebsiteRedirects(where.file, next);
    const rules = readWebsiteRedirects(where.file).rules;
    ctx.res.setHeader('x-request-id', ctx.requestId);
    return { status: 201, body: Object.assign({ ok: true, websiteId: p.wid }, redirectSummary(rules, validateRedirectRules(rules))) };
  });

  add('DELETE', 'websites/:wid/redirects/:line', 'redirect.manage', async (ctx, p) => {
    const site = await api.websiteScope(ctx, p.wid, 'redirect.manage');
    const where = redirectsRootOf(site);
    if (where.error) return { status: where.error.status, body: { error: Object.assign({ requestId: ctx.requestId }, where.error) } };
    const line = Number(p.line);
    const current = readWebsiteRedirects(where.file).rules;
    const next = current.filter((r) => r.line !== line);
    if (next.length === current.length) return { status: 404, body: { error: { code: 'ENOTFOUND', message: 'no rule on that line', requestId: ctx.requestId } } };
    writeWebsiteRedirects(where.file, next);
    const rules = readWebsiteRedirects(where.file).rules;
    return Object.assign({ ok: true, websiteId: p.wid }, redirectSummary(rules, validateRedirectRules(rules)));
  });

  /* ---- schema preview (generated, never saved) ---- */

  /**
   * Build the JSON-LD the stored record WOULD produce, with the existing `buildSchema` generator.
   * This route is a preview: it does not write the record, the file or the revision history, and it
   * says so in the body (`wrote: false`). The saved block, when one exists, is returned unchanged
   * next to it so a reader can compare the two without mistaking one for the other.
   */
  add('POST', 'websites/:wid/pages/:pid/schema/preview', 'schema.read', async (ctx, p) => {
    const siteRec = await api.websiteScope(ctx, p.wid, 'schema.read');
    const rec = tenantCapable()
      ? (await store.getTenant(orgIdsOf(ctx), p.pid)) || (await store.byUrlTenant(orgIdsOf(ctx), p.pid))
      : (store.get(p.pid) || store.byUrl(p.pid));
    if (!rec || (rec.websiteId || 'site') !== p.wid) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    const settings = (await store.settingsFor(p.wid, orgIdsOf(ctx))) || {};
    const baseUrl = String(settings.baseUrl || siteRec.baseUrl || '').replace(/\/+$/, '');
    if (!baseUrl) return { status: 422, body: { error: { code: 'ENoBaseUrl', message: 'this website has no base URL, so the generator has no origin to build from', requestId: ctx.requestId } } };
    const b = await body(ctx.req);
    const mod = await import('../packages/rankmadar-core/src/engine/schema.js');
    const buildSchema = (mod.default && mod.default.buildSchema) || mod.buildSchema;
    const rel = String(rec.url || '/');
    const input = {
      site: { url: baseUrl, name: settings.name || siteRec.name || '', orgType: 'Organization' },
      urlPath: rel,
      title: b && b.title != null ? String(b.title) : (rec.title || ''),
      description: b && b.description != null ? String(b.description) : (rec.description || ''),
      canonical: b && b.canonical != null ? String(b.canonical) : (rec.canonical || ''),
      ogImage: (rec.og && rec.og.image) || '',
      lang: rec.locale || '',
      h1: (Array.isArray(rec.headings) && rec.headings[0] && rec.headings[0].text) || '',
      pageType: 'WebPage',
      articleType: null,
      breadcrumbTitle: rec.title || '',
      authors: [],
    };
    let preview;
    try {
      preview = buildSchema(input);
    } catch (e) {
      return { status: 422, body: { error: { code: 'ESCHEMA', message: e.message, requestId: ctx.requestId } } };
    }
    return {
      wrote: false,
      websiteId: p.wid,
      pageId: rec.id,
      source: {
        generator: 'packages/rankmadar-core/src/engine/schema.js → buildSchema()',
        origin: baseUrl,
        recordRevision: rec.version,
      },
      saved: rec.schema && typeof rec.schema === 'object' ? rec.schema : null,
      preview,
    };
  });

  /* ---- users / memberships (admin) ---- */
  add('GET', 'users', 'user.read', async (ctx) => {
    const orgIds = [...new Set(ctx.memberships.map((m) => m.orgId))];
    const rows = (await identity.listUsers({ orgIds }))
      .filter((u) => u.memberships.some((m) => orgIds.includes(m.orgId)));
    return { rows, total: rows.length };
  });

  add('POST', 'users', 'user.manage', async (ctx) => {
    const b = await body(ctx.req);
    const orgId = b.orgId || ctx.memberships[0].orgId;
    const u = await identity.createUser({ email: b.email, password: b.password || null, name: b.name || '', orgId, websiteId: b.websiteId || null, role: b.role || 'viewer', actorId: ctx.user.id, requestId: ctx.requestId });
    return { status: 201, body: { user: u } };
  });

  add('POST', 'users/:id/status', 'user.manage', async (ctx, p) => {
    const b = await body(ctx.req);
    const u = await identity.setStatus({ userId: p.id, status: b.status, actorId: ctx.user.id });
    return { user: u };
  });

  add('POST', 'memberships', 'role.manage', async (ctx) => {
    const b = await body(ctx.req);
    const m = await identity.addMembership({ userId: b.userId, orgId: b.orgId, websiteId: b.websiteId || null, role: b.role, actorId: ctx.user.id });
    return { status: 201, body: { membership: m } };
  });

  /* ---- api keys ---- */
  add('GET', 'api-keys', 'apikey.read', async (ctx) => {
    const rows = await identity.listApiKeys({ orgIds: [...new Set(ctx.memberships.map((m) => m.orgId))] });
    return { rows, total: rows.length };
  });

  add('POST', 'api-keys', 'apikey.manage', async (ctx) => {
    const b = await body(ctx.req);
    const orgId = b.orgId || ctx.memberships[0].orgId;
    if (ctx.memberships.every((m) => m.orgId !== orgId)) throw Object.assign(new Error('forbidden'), { code: 'EFORBIDDEN' });
    if (b.websiteId) await api.websiteScope(ctx, b.websiteId, 'apikey.manage');
    const k = await identity.createApiKey({ orgId, websiteId: b.websiteId || null, name: b.name || 'key', permissions: b.permissions || ['metadata.read'], actorId: ctx.user.id, requestId: ctx.requestId });
    return { status: 201, body: k };            // plaintext appears exactly once
  });

  add('DELETE', 'api-keys/:id', 'apikey.manage', async (ctx, p) => {
    await identity.revokeApiKey({ id: p.id, actorId: ctx.user.id, requestId: ctx.requestId });
    return { revoked: p.id };
  });

  add('POST', 'api-keys/:id/rotate', 'apikey.manage', async (ctx, p) => {
    const k = await identity.rotateApiKey({ id: p.id, actorId: ctx.user.id });
    return { status: 201, body: k };
  });

  /* ---- audit ---- */
  add('GET', 'audit', 'audit.read', async (ctx) => {
    const orgIds = [...new Set(ctx.memberships.map((m) => m.orgId))];
    const rows = (await identity.listAudit({ orgIds, limit: pageNum(ctx.url.searchParams.get('limit'), 100) }))
      .filter((e) => !e.orgId || orgIds.includes(e.orgId));
    return { rows, total: rows.length, chain: await identity.verifyAuditChain() };
  });

  /* ---- github app (M8) ---- */
  //
  // The webhook is the ONE anonymous route in this API, and it is not unauthenticated: its
  // authentication is the HMAC of the raw body, checked before a single byte is parsed into
  // meaning. With no webhook secret configured, no delivery can be authenticated at all, so the
  // endpoint answers 401 rather than pretending to accept traffic.
  add('POST', 'github/webhook', null, async (ctx) => {
    if (!gh.configured) {
      return { status: 401, body: { error: { code: 'WEBHOOK_NOT_CONFIGURED', message: 'this server has no GITHUB_WEBHOOK_SECRET, so no delivery can be authenticated', requestId: ctx.requestId } } };
    }
    let raw;
    try {
      raw = await readRaw(ctx.req, 1024 * 1024);
    } catch (e) {
      return { status: 413, body: { error: { code: 'EVALID', message: 'payload too large', requestId: ctx.requestId } } };
    }
    let payload;
    try {
      payload = raw.length ? JSON.parse(raw.toString('utf8')) : {};
    } catch {
      return { status: 400, body: { error: { code: 'EVALID', message: 'invalid json', requestId: ctx.requestId } } };
    }
    const out = await gh.handleWebhook({
      deliveryId: String(ctx.req.headers['x-github-delivery'] || ''),
      event: String(ctx.req.headers['x-github-event'] || ''),
      payload,
      rawBody: raw,
      signature: String(ctx.req.headers['x-hub-signature-256'] || ''),
    });
    const body = out.body && out.body.error ? { ...out.body, requestId: ctx.requestId } : (out.body || {});
    return { status: out.status, body };
  });

  /** The installations this tenant has claimed. Never includes a token. */
  add('GET', 'github/installations', 'website.read', async (ctx) => {
    const rows = await gh.repository.listForOrgs(orgIdsOf(ctx));
    const pending = (await gh.repository.listPending()).length;
    const orgId = orgIdsOf(ctx)[0] || '';
    // The URL a tenant opens to install the App. Only present when the App is configured AND a slug
    // exists; null is honest ("the server cannot build one"), never a guessed github.com path.
    let installUrl = null;
    if (gh.configured && typeof gh.installUrl === 'function') {
      try { installUrl = gh.installUrl(orgId); } catch { installUrl = null; }
    }
    return {
      configured: gh.configured,
      storage: gh.storage,
      permissions: gh.permissions,
      installUrl,
      rows: rows.map((r) => describeGithubInstallation(r)),
      total: rows.length,
      // Unclaimed installations (a webhook arrived, nobody has bound it to an organization yet).
      // Counted, not detailed: an unclaimed installation belongs to no tenant.
      pending,
    };
  });

  /** Bind an unclaimed installation to one of the caller's organizations. */
  add('POST', 'github/installations/:id/claim', 'website.manage', async (ctx, p) => {
    const b = await body(ctx.req);
    const orgId = String(b.orgId || (ctx.memberships[0] && ctx.memberships[0].orgId) || '');
    if (!ctx.memberships.some((m) => m.orgId === orgId)) {
      return { status: 403, body: { error: { code: 'FORBIDDEN', message: 'not a member of that organization', requestId: ctx.requestId } } };
    }
    try {
      const rec = await gh.repository.claim(p.id, orgId);
      return { installation: describeGithubInstallation(rec) };
    } catch (e) {
      if (e.code === 'EConflict') return { status: 409, body: { error: { code: 'EConflict', message: e.message, requestId: ctx.requestId } } };
      if (e.code === 'ENotFound' || e.code === 'EInvalid') return { status: 404, body: { error: { code: 'ENOTFOUND', message: 'no such installation', requestId: ctx.requestId } } };
      throw e;
    }
  });

  /** Authorised repositories — asked of GitHub on every call, never read from a cached list. */
  add('GET', 'github/installations/:id/repositories', 'website.read', async (ctx, p) => {
    const rec = await gh.repository.findByInstallationId(p.id);
    if (!rec || !rec.orgId || !orgIdsOf(ctx).includes(rec.orgId)) {
      return { status: 404, body: { error: { code: 'ENOTFOUND', message: 'no such installation', requestId: ctx.requestId } } };
    }
    if (rec.suspendedAt) return { status: 403, body: { error: { code: 'ESUSPENDED', message: 'the installation is suspended', requestId: ctx.requestId } } };
    if (!gh.configured) return { status: 503, body: { error: { code: 'NOT_CONFIGURED', message: 'the GitHub App is not configured on this server', requestId: ctx.requestId } } };
    try {
      const rows = await gh.client.listInstallationRepositories(p.id);
      return { installationId: String(p.id), rows, total: rows.length };
    } catch (e) {
      if (e.code === 'ERevoked') return { status: 403, body: { error: { code: 'EREVOKED', message: e.message, requestId: ctx.requestId } } };
      if (e.code === 'ERepo') return { status: 502, body: { error: { code: 'ERepo', message: e.message, requestId: ctx.requestId } } };
      throw e;
    }
  });

  /** The pull-request-only SEO workflow. Refuses cleanly instead of half-working. */
  add('POST', 'github/repositories/:owner/:repo/seo-pr', 'apply.run', async (ctx, p) => {
    const b = await body(ctx.req);
    const installationId = String(b.installationId || '');
    const rec = installationId ? await gh.repository.findByInstallationId(installationId) : null;
    if (!rec || !rec.orgId || !orgIdsOf(ctx).includes(rec.orgId)) {
      return { status: 404, body: { error: { code: 'ENOTFOUND', message: 'no such installation', requestId: ctx.requestId } } };
    }
    if (rec.suspendedAt) return { status: 403, body: { error: { code: 'ESUSPENDED', message: 'the installation is suspended', requestId: ctx.requestId } } };
    if (!gh.configured) return { status: 503, body: { error: { code: 'NOT_CONFIGURED', message: 'the GitHub App is not configured on this server', requestId: ctx.requestId } } };
    try {
      const run = await gh.runSeo({
        installationId,
        repository: p.owner + '/' + p.repo,
        keyphrase: String(b.keyphrase || ''),
        ...(b.maxFiles ? { maxFiles: Number(b.maxFiles) } : {}),
      });
      if (run.status === 'refused') return { status: 403, body: { status: 'refused', code: run.code, structure: run.structure, evidence: run.evidence, requestId: ctx.requestId } };
      if (run.status === 'no-change') return { status: 200, body: { ...run, requestId: ctx.requestId } };
      return { status: 201, body: { ...run, requestId: ctx.requestId } };
    } catch (e) {
      const map = { EPermission: 403, ERepo: 403, ERevoked: 403, EProtected: 403, ENoEligibleFiles: 403, EBranchExists: 409, ERateLimit: 429, EAUTH: 502, EWorkflow: 502, EPullRequest: 502 };
      const status = map[e.code] || 500;
      if (status === 429 && e.retryAfterSec != null) ctx.res.setHeader('retry-after', String(e.retryAfterSec));
      if (status === 500) console.error('[github]', ctx.requestId, e.code || 'INTERNAL', e.message);
      return { status, body: { error: { code: e.code || 'INTERNAL', message: status === 500 ? 'internal error' : e.message, requestId: ctx.requestId } } };
    }
  });

  /* ---- explicitly unsupported in M2 ---- */
  // Unimplemented: 501 with no data, no writes, and no tenant scope to authorize against
  // (these routes take no website id). Classified explicitly in tests/m6-row18.test.mjs.
  for (const [method, p] of [['GET', 'sitemaps'], ['POST', 'reports'], ['GET', 'jobs'], ['POST', 'jobs']]) {
    add(method, p, null, () => ({ status: 501, body: { error: { code: 'NOT_IMPLEMENTED', message: 'not available in M2 — tracked for M3+' } } }));
  }

  _lastRoutes = routes;
  return api;
}

/** Exposed for the API-contract test: routes of the most recently created API. */
let _lastRoutes = [];
export function apiRoutes() { return _lastRoutes.map((r) => ({ method: r.method, path: '/' + r.parts.join('/'), permission: r.permission })); }

function timingSafe(a, b) {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

function num(v, dflt) { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.min(n, 500) : dflt; }
function pick(obj, keys) { const out = {}; for (const k of keys) if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') out[k] = obj[k]; return out; }
/**
 * ISO-8601 in UTC, or null. The API never formats a date for a human: an Arabic UI that received a
 * pre-formatted string had to guess the calendar, and the demo rendered Hijri. A client that gets
 * `2026-12-16T12:13:43.795Z` can render Gregorian with `calendar: 'gregory'` — or anything else.
 */
function isoUtc(value) {
  if (value === null || value === undefined || value === '') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** A page record with its timestamps normalised to ISO-8601 UTC (imports may carry an offset). */
function isoRecord(r) {
  if (!r || typeof r !== 'object') return r;
  const out = Object.assign({}, r, { createdAt: isoUtc(r.createdAt), modifiedAt: isoUtc(r.modifiedAt) });
  if (r.analysis && typeof r.analysis === 'object') out.analysis = Object.assign({}, r.analysis, { at: isoUtc(r.analysis.at) });
  return out;
}

/** One row of the page inventory: what the list needs, and the timestamps the UI formats itself. */
function summary(r) {
  return {
    id: r.id,
    url: r.url,
    title: r.title,
    description: r.description,
    keyphrase: r.keyphrase || '',
    contentType: r.contentType || 'page',
    status: r.status || 'published',
    version: r.version,
    stale: r.analysisStale,
    // The real website id, or null for a legacy row — never the string `'site'`, which made a page
    // look like it belonged to a website whose id is literally `site` (no identity ever mints one).
    websiteId: r.websiteId || null,
    createdAt: isoUtc(r.createdAt),
    modifiedAt: isoUtc(r.modifiedAt),
    analyzedAt: isoUtc(r.analysis && r.analysis.at),
  };
}

/** Raw bytes of a request (webhook signatures are computed over exactly these bytes). */
function readRaw(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { tooLarge = true; chunks.length = 0; return; }   // drain, do not kill the socket
      if (!tooLarge) chunks.push(c);
    });
    req.on('end', () => {
      if (tooLarge) return reject(Object.assign(new Error('payload too large'), { code: 'EVALID' }));
      resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function body(req, limit = 1024 * 256) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { tooLarge = true; chunks.length = 0; return; }   // drain, do not kill the socket
      if (!tooLarge) chunks.push(c);
    });
    req.on('end', () => {
      if (tooLarge) return reject(Object.assign(new Error('payload too large'), { code: 'EVALID' }));
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(Object.assign(new Error('invalid json'), { code: 'EVALID' })); }
    });
    req.on('error', reject);
  });
}

export default { createApi, SESSION_COOKIE };

function technicalRow(rec, resolveSite) {
  const resolved = resolveMetadata(rec, resolveSite, {});
  const title = typeof rec.title === 'string' ? rec.title : '';
  const description = typeof rec.description === 'string' ? rec.description : '';
  const schemaBlock = rec.schema && typeof rec.schema === 'object' ? rec.schema : null;
  // The engine's validator wants the <script> element it would have seen. Serialising the stored
  // block into that element runs the SAME REQUIRED-property table — no second rulebook here.
  const jsonLd = schemaBlock
    ? validateLd('<script type="application/ld+json">' + JSON.stringify(schemaBlock) + '</script>')
    : null;
  const hreflangEntries = Array.isArray(rec.hreflang) ? rec.hreflang : [];
  const hreflang = validateHreflang(hreflangEntries, { selfUrl: rec.url || '', pageLang: rec.locale || '' });
  const analysis = rec.analysis && typeof rec.analysis === 'object' ? rec.analysis : null;
  const packChecks = (rows) => (Array.isArray(rows) ? rows : []).map((r) => ({
    id: r.id,
    rating: r.rating || null,
    score: typeof r.score === 'number' ? r.score : null,
    hasScore: r.hasScore !== false,
    state: r.state || null,
    text: typeof r.text === 'string' ? r.text : null,
    source: r.source || null,
  }));
  return {
    id: rec.id,
    url: rec.url || null,
    status: rec.status || null,
    version: rec.version == null ? null : rec.version,
    contentType: rec.contentType || 'page',
    locale: rec.locale || null,
    modifiedAt: isoUtc(rec.modifiedAt),
    analyzedAt: isoUtc(analysis && analysis.at),
    stale: rec.analysisStale === true || !analysis,
    title: { value: rec.title == null ? null : String(rec.title), length: title.length },
    description: { value: rec.description == null ? null : String(rec.description), length: description.length },
    canonical: { value: resolved.canonical.value, state: resolved.canonical.state, from: resolved.canonical.from, stored: rec.canonical == null ? null : String(rec.canonical) },
    robots: { value: resolved.robots.value, state: resolved.robots.state, from: resolved.robots.from, noindex: isNoindex(rec) },
    hreflang: {
      count: hreflang.entries.length,
      state: hreflang.state,
      ok: hreflang.ok,
      problems: hreflang.problems,
      entries: hreflang.entries,
      findings: hreflang.findings.map((f) => ({ id: f.id, state: f.state, detail: f.detail, count: f.count })),
    },
    jsonLd: jsonLd
      ? { stored: true, blocks: jsonLd.blocks, nodes: jsonLd.nodes, types: jsonLd.types, issues: jsonLd.issues, valid: jsonLd.valid }
      : { stored: false },
    analysis: analysis
      ? {
        language: analysis.language || null,
        engine: analysis.engine || null,
        scores: {
          seo: analysis.scores && typeof analysis.scores.seo === 'number' ? analysis.scores.seo : null,
          readability: analysis.scores && typeof analysis.scores.readability === 'number' ? analysis.scores.readability : null,
        },
        scoring: analysis.scoring || null,
        seo: packChecks(analysis.seo),
        readability: packChecks(analysis.readability),
      }
      : null,
  };
}
