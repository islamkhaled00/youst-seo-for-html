/**
 * M9 — the central multi-site admin surface.
 *
 * Three things live here, all mounted from `server/m2.mjs` with one line:
 *
 *   /api/admin/sites                       tenant-scoped inventory with per-site health aggregates
 *   /api/admin/sites/:wid                  per-site detail: settings, health by assessment, revisions
 *   /api/admin/sites/:wid/bulk-analysis    bounded, resumable bulk run of the existing engine
 *   /admin, /__rankmadar/admin/*               the vanilla AR/EN dashboard bundle
 *   /admin/app, /admin/app/*               the built RankMadar SPA (dashboard/dist), history fallback
 *
 * The SPA is static output from `npm run build` inside `dashboard/`; this server is the only
 * thing that serves it, so production needs no second dev server. Its data all comes from the
 * same-origin /api/v1 and /api/admin endpoints below — the page itself is public, the data is not.
 *
 * Design rules, the same ones the REST API enforces:
 *   • identity comes from the session cookie or an API key — never from the request body;
 *   • every route resolves the caller's org ids and every site is checked against them; a website
 *     from another organization answers 404, never 403 (its existence is not disclosed);
 *   • mutating cookie-authenticated requests need the session CSRF token;
 *   • errors carry a code and a request id, never a stack trace or a path;
 *   • the shell page is public, every byte of data behind it is not.
 *
 * The heavy lifting (aggregation, cursors, bulk bounds) is in
 * `packages/rankmadar-core/src/lib/multisite.mjs`; this file is the HTTP adapter.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import apiV1 from './api-v1.mjs';
import { ENGINE_VERSION } from '@rankmadar/store';
import { RateLimiter } from '../packages/rankmadar-auth/src/rate-limit.mjs';
import { authorize } from '../packages/rankmadar-auth/src/permissions.mjs';
import {
  MULTISITE_VERSION, DEFAULT_INVENTORY_LIMIT, MAX_INVENTORY_LIMIT, DEFAULT_BULK_PAGES, MAX_BULK_PAGES,
  DEFAULT_BULK_CONCURRENCY, MAX_BULK_CONCURRENCY, SITE_STATUSES,
  summariseSite, assessmentHealth, filterSites, paginate, clampLimit, loadPagesBySite, loadSitePages,
  recentRevisions, runBulkAnalysis, byId,
} from '../packages/rankmadar-core/src/lib/multisite.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// The session cookie name is owned by the REST API; read it from its public default export so the
// two surfaces can never disagree about which cookie carries the session.
const SESSION_COOKIE = (apiV1 && apiV1.SESSION_COOKIE) || 'rm_sid';
const ASSETS_DIR = path.resolve(here, '..', 'packages', 'rankmadar-editor', 'assets');
const ADMIN_VERSION = '1.0.0';
const ASSETS = Object.freeze({
  'admin.css': 'text/css; charset=utf-8',
  'admin.js': 'application/javascript; charset=utf-8',
});

/* ---------------------------------------------------------------- RankMadar SPA */

/**
 * The dashboard is built by Vite into `dashboard/dist` and served here under /admin/app.
 * Its router basepath is compiled in, so the mount point must match `vite.config.ts` `base`.
 */
const SPA_PREFIX = '/admin/app';
const SPA_DIR = path.resolve(here, '..', 'dashboard', 'dist');

const SPA_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
});

/** The SPA needs its own CSP: scripts and styles are same-origin files, nothing is remote. */
const SPA_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function spaFileFor(pathname) {
  const rel = pathname.slice(SPA_PREFIX.length);
  const clean = decodeURIComponent(rel || '/');
  const candidate = path.resolve(SPA_DIR, '.' + (clean.startsWith('/') ? clean : '/' + clean));
  // never serve outside the built directory, whatever the request said
  if (!candidate.startsWith(SPA_DIR + path.sep) && candidate !== SPA_DIR) return null;
  return candidate;
}

/** JSON for the SPA's own error paths (module scope: the API's `json()` lives inside the factory). */
function spaJson(res, status, payload) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.end(JSON.stringify(payload));
}

function serveSpa(req, res, url) {
  if (!fs.existsSync(SPA_DIR)) {
    return spaJson(res, 503, {
      error: {
        code: 'SPA_NOT_BUILT',
        message: 'dashboard/dist is missing — run `npm run build` in dashboard/',
      },
    });
  }

  let file = null;
  try { file = spaFileFor(url.pathname); } catch { file = null; }      // bad %-escape
  if (!file) return spaJson(res, 400, { error: { code: 'EVALID', message: 'invalid path' } });

  const isAsset = url.pathname.startsWith(SPA_PREFIX + '/assets/') || /\.(png|svg|ico|webp|jpe?g|woff2?)$/i.test(url.pathname);
  const exists = fs.existsSync(file) && fs.statSync(file).isFile();

  // history fallback: an unknown path WITHOUT a file extension is a client route, not a missing
  // asset — a missing .js must 404 rather than answer with index.html and break the module graph
  const wantsHtml = !exists && !/\.[a-z0-9]+$/i.test(url.pathname);
  if (!exists && !wantsHtml) return spaJson(res, 404, { error: { code: 'NOT_FOUND', message: 'no such asset' } });

  const target = exists ? file : path.join(SPA_DIR, 'index.html');
  let body;
  try { body = fs.readFileSync(target); } catch { return spaJson(res, 404, { error: { code: 'NOT_FOUND', message: 'not found' } }); }

  const ext = path.extname(target).toLowerCase();
  res.statusCode = 200;
  res.setHeader('content-type', SPA_TYPES[ext] || 'application/octet-stream');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-frame-options', 'DENY');
  if (ext === '.html') {
    res.setHeader('cache-control', 'no-store');           // an upgraded UI must never come from cache
    res.setHeader('content-security-policy', SPA_CSP);
  } else if (isAsset) {
    // vite fingerprints every asset name, so a long cache is safe for those and only those
    res.setHeader('cache-control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader('cache-control', 'no-cache');
  }
  if (req.method === 'HEAD') return res.end();
  return res.end(body);
}

/** Detail view: how many pages are listed, and how many are scanned for revisions. */
const DETAIL_PAGE_ROWS = 20;

const ERROR_STATUS = {
  EFORBIDDEN: 403, ENOTFOUND: 404, EVALID: 400, ECONFLICT: 409, EALREADY: 409,
  EUNKNOWN: 401, ENOASSET: 404, ETENANT: 403,
};

function parseCookies(header) {
  return Object.fromEntries(String(header || '').split(';').map((p) => {
    const i = p.indexOf('=');
    return i < 0 ? [p.trim(), ''] : [p.slice(0, i).trim(), decodeURIComponent(p.slice(i + 1).trim())];
  }).filter(([k]) => k));
}

const notFound = () => Object.assign(new Error('website not found'), { code: 'ENOTFOUND' });
const forbidden = (msg = 'forbidden') => Object.assign(new Error(msg), { code: 'EFORBIDDEN' });
const invalid = (msg) => Object.assign(new Error(msg), { code: 'EVALID' });

async function body(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { tooLarge = true; chunks.length = 0; return; }
      if (!tooLarge) chunks.push(c);
    });
    req.on('end', () => {
      if (tooLarge) return reject(invalid('payload too large'));
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(invalid('invalid json')); }
    });
    req.on('error', reject);
  });
}

/** Shell page. Language and direction are decided server-side, like the editor shell. */
export function adminHtml({ lang = 'ar', apiBase = '/api/admin', assetBase = '/__rankmadar/admin' } = {}) {
  const l = lang === 'en' ? 'en' : 'ar';
  const dir = l === 'ar' ? 'rtl' : 'ltr';
  const title = l === 'ar' ? 'إدارة المواقع — RankMadar SEO' : 'Multi-site dashboard — RankMadar SEO';
  return `<!DOCTYPE html>
<html lang="${l}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${title}</title>
<link rel="stylesheet" href="${assetBase}/admin.css?v=${ADMIN_VERSION}">
</head>
<body>
<div id="rankmadar-admin"
     data-api="${apiBase}"
     data-lang="${l}"
     data-version="${ADMIN_VERSION}"
     data-max-pages="${MAX_BULK_PAGES}"
     data-max-concurrency="${MAX_BULK_CONCURRENCY}"
     data-default-pages="${DEFAULT_BULK_PAGES}">
  <div class="ya-boot"><span class="ya-spinner" aria-hidden="true"></span><span>…</span></div>
</div>
<script src="${assetBase}/admin.js?v=${ADMIN_VERSION}"></script>
</body>
</html>`;
}

/** One shipped asset by exact name — no traversal, no directory listing. */
export function adminAsset(name) {
  if (!Object.prototype.hasOwnProperty.call(ASSETS, name)) {
    throw Object.assign(new Error('unknown admin asset'), { code: 'ENOASSET' });
  }
  const file = path.join(ASSETS_DIR, name);
  if (!fs.existsSync(file)) throw Object.assign(new Error('admin asset missing on disk'), { code: 'ENOASSET' });
  return { body: fs.readFileSync(file), type: ASSETS[name] };
}

/**
 * @param {{identity: object, store: object, config?: object, limiter?: object}} deps
 */
export function createAdminApi({ identity, store, config = {}, limiter = null }) {
  const rateLimiter = limiter || new RateLimiter();
  const routes = [
    { method: 'GET', parts: ['sites'], permission: 'website.read', handler: inventory },
    { method: 'GET', parts: ['sites', ':wid'], permission: 'website.read', handler: detail },
    { method: 'POST', parts: ['sites', ':wid', 'bulk-analysis'], permission: 'analysis.run', handler: bulk },
    { method: 'GET', parts: ['me'], permission: null, handler: me },
  ];

  /* ------------------------------------------------------------ tenant resolution */

  function orgIdsOf(ctx) {
    return [...new Set((ctx.memberships || []).map((m) => m.orgId).filter(Boolean))];
  }

  /**
   * Websites this caller may read. A human's list comes from their memberships; an API key is
   * bound to one website (or, without one, to nothing — an unscoped key must not enumerate).
   */
  async function sitesForCaller(ctx) {
    if (ctx.apiKey) {
      if (!ctx.apiKey.websiteId) throw forbidden('this API key is not scoped to a website');
      const site = await identity.getWebsite(ctx.apiKey.websiteId);
      if (!site || site.orgId !== ctx.apiKey.orgId) return [];
      return [site];
    }
    if (!ctx.user) return [];
    const rows = (await identity.websitesFor(ctx.user.id)) || [];
    const orgIds = new Set(orgIdsOf(ctx));
    return rows.filter((w) => w && orgIds.has(w.orgId));
  }

  /**
   * Resolve one website for this caller. A site in another organization is a 404, so the answer
   * never confirms that an id exists somewhere else.
   */
  async function resolveSite(ctx, websiteId, permission) {
    const site = await identity.getWebsite(websiteId);
    if (!site) throw notFound();

    if (ctx.apiKey) {
      if (site.orgId !== ctx.apiKey.orgId) throw notFound();
      if (ctx.apiKey.websiteId && ctx.apiKey.websiteId !== websiteId) throw notFound();
      if (!(ctx.apiKey.permissions || []).includes(permission)) throw forbidden('permission required: ' + permission);
      return site;
    }

    if (!ctx.user) throw Object.assign(new Error('login required'), { code: 'EUNKNOWN' });
    const memberships = (await identity.membershipsOf(ctx.user.id)) || [];
    if (!memberships.some((m) => m.orgId === site.orgId)) throw notFound();
    const scoped = memberships.filter((m) => m.orgId === site.orgId && (!m.websiteId || m.websiteId === websiteId));
    const verdict = authorize({ memberships: scoped, websiteId, permission });
    if (!verdict.ok) throw forbidden('permission required: ' + permission);
    return site;
  }

  /** What this caller may do with one site — drives the bulk checkbox in the UI. */
  async function capabilitiesFor(ctx, site) {
    if (ctx.apiKey) {
      const perms = ctx.apiKey.permissions || [];
      const sameOrg = site.orgId === ctx.apiKey.orgId;
      const sameSite = !ctx.apiKey.websiteId || ctx.apiKey.websiteId === site.id;
      return { read: sameOrg && sameSite && perms.includes('website.read'), analyse: sameOrg && sameSite && perms.includes('analysis.run') };
    }
    const memberships = (await identity.membershipsOf(ctx.user.id)) || [];
    const scoped = memberships.filter((m) => m.orgId === site.orgId && (!m.websiteId || m.websiteId === site.id));
    return {
      read: authorize({ memberships: scoped, websiteId: site.id, permission: 'website.read' }).ok,
      analyse: authorize({ memberships: scoped, websiteId: site.id, permission: 'analysis.run' }).ok,
    };
  }

  /* ------------------------------------------------------------ handlers */

  async function inventory(ctx) {
    const orgIds = orgIdsOf(ctx);
    const sites = await sitesForCaller(ctx);

    const rows = [];
    const readable = [];
    for (const site of sites) {
      const caps = await capabilitiesFor(ctx, site);
      if (!caps.read) continue;                       // a membership that cannot read is not listed
      readable.push({ site, caps });
    }

    const pagesBySite = await loadPagesBySite(store, orgIds, readable.map((r) => r.site.id));
    for (const { site, caps } of readable) {
      const settings = (await store.settingsFor(site.id, orgIds)) || {};
      rows.push(summariseSite({ website: site, settings, records: pagesBySite.get(site.id) || [], capabilities: caps }));
    }

    const filtered = filterSites(rows, { search: ctx.url.searchParams.get('q'), status: ctx.url.searchParams.get('status') });
    const page = paginate(filtered, {
      limit: ctx.url.searchParams.get('limit'),
      offset: ctx.url.searchParams.get('offset'),
    });

    const byStatus = Object.fromEntries(SITE_STATUSES.map((s) => [s, filtered.filter((r) => r.status === s).length]));
    return {
      rows: page.rows,
      total: page.total,
      limit: page.limit,
      offset: page.offset,
      hasMore: page.hasMore,
      counts: { sites: rows.length, filtered: filtered.length, byStatus },
      limits: { defaultLimit: DEFAULT_INVENTORY_LIMIT, maxLimit: MAX_INVENTORY_LIMIT },
      generatedAt: new Date().toISOString(),
    };
  }

  async function detail(ctx, params) {
    const site = await resolveSite(ctx, params.wid, 'website.read');
    const orgIds = orgIdsOf(ctx);
    const caps = await capabilitiesFor(ctx, site);

    const records = await loadSitePages(store, orgIds, site.id);
    const settings = (await store.settingsFor(site.id, orgIds)) || {};
    const summary = summariseSite({ website: site, settings, records, capabilities: caps });
    const health = assessmentHealth(records);
    const revisions = await recentRevisions(store, orgIds, records);

    return {
      site: {
        id: site.id, orgId: site.orgId, name: summary.name, baseUrl: summary.baseUrl,
        root: site.root || '', createdAt: site.createdAt || null,
      },
      siteStatus: summary.status,
      pages: summary.pages,
      scores: summary.scores,
      issues: summary.issues,
      states: summary.states,
      lastAnalysedAt: summary.lastAnalysedAt,
      settings: {
        name: settings.name || summary.name,
        baseUrl: settings.baseUrl || summary.baseUrl,
        sep: settings.sep || '',
        defaults: Object.keys(settings.defaults || {}),
        templates: Object.keys(settings.templates || {}),
      },
      health,
      revisions,
      // Enough of the page list to drill into, never the whole site on one response.
      pageRows: records.slice().sort(byId).slice(0, DETAIL_PAGE_ROWS).map((r) => ({
        id: r.id, url: r.url || null, title: r.title || null, slug: r.slug || null,
        status: r.status || null, analysed: !!r.analysis, stale: r.analysisStale === true,
        seo: (r.analysis && r.analysis.scores && typeof r.analysis.scores.seo === 'number') ? r.analysis.scores.seo : null,
        readability: (r.analysis && r.analysis.scores && typeof r.analysis.scores.readability === 'number') ? r.analysis.scores.readability : null,
        modifiedAt: r.modifiedAt || null,
      })),
      pageRowCount: Math.min(records.length, DETAIL_PAGE_ROWS),
      capabilities: summary.capabilities,
      bulk: { maxPages: MAX_BULK_PAGES, maxConcurrency: MAX_BULK_CONCURRENCY, defaultPages: DEFAULT_BULK_PAGES },
      generatedAt: new Date().toISOString(),
    };
  }

  async function bulk(ctx, params) {
    const site = await resolveSite(ctx, params.wid, 'analysis.run');
    const orgIds = orgIdsOf(ctx);
    const payload = await body(ctx.req);

    // Bounds are clamped here, and the response echoes what was actually applied.
    const maxPages = payload.maxPages == null ? DEFAULT_BULK_PAGES : clampLimit(payload.maxPages, DEFAULT_BULK_PAGES, MAX_BULK_PAGES);
    const concurrency = payload.concurrency == null ? DEFAULT_BULK_CONCURRENCY : clampLimit(payload.concurrency, DEFAULT_BULK_CONCURRENCY, MAX_BULK_CONCURRENCY);

    const out = await runBulkAnalysis(store, {
      orgIds,
      websiteId: site.id,
      cursor: typeof payload.cursor === 'string' && payload.cursor ? payload.cursor : null,
      maxPages,
      concurrency,
      includeAnalysed: payload.includeAnalysed === true,
      lang: payload.lang == null ? null : String(payload.lang),
      actor: ctx.user ? ctx.user.id : (ctx.apiKey ? 'apikey:' + ctx.apiKey.id : 'system'),
      engineVersion: ENGINE_VERSION,
    });

    return {
      websiteId: site.id,
      ...out,
      generatedAt: new Date().toISOString(),
    };
  }

  async function me(ctx) {
    if (ctx.apiKey) {
      return {
        apiKey: { id: ctx.apiKey.id, orgId: ctx.apiKey.orgId, websiteId: ctx.apiKey.websiteId || null, permissions: ctx.apiKey.permissions || [] },
        user: null,
        permissions: ctx.apiKey.permissions || [],
        limits: limitsFor(),
      };
    }
    if (!ctx.user) return { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'login required', requestId: ctx.requestId } } };
    return {
      user: { id: ctx.user.id, email: ctx.user.email, name: ctx.user.name || '' },
      organizations: orgIdsOf(ctx),
      permissions: await identity.permissionsFor(ctx.user.id),
      csrf: ctx.session ? ctx.session.csrf : null,
      limits: limitsFor(),
    };
  }

  function limitsFor() {
    return {
      inventory: { defaultLimit: DEFAULT_INVENTORY_LIMIT, maxLimit: MAX_INVENTORY_LIMIT },
      bulk: { maxPages: MAX_BULK_PAGES, maxConcurrency: MAX_BULK_CONCURRENCY, defaultPages: DEFAULT_BULK_PAGES },
    };
  }

  /* ------------------------------------------------------------ HTTP plumbing */

  function match(method, pathname) {
    const segs = pathname.replace(/^\/api\/admin\/?/, '').split('/').filter(Boolean);
    for (const r of routes) {
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) continue;
      if (r.parts.length !== segs.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < segs.length; i++) {
        if (r.parts[i].startsWith(':')) params[r.parts[i].slice(1)] = decodeURIComponent(segs[i]);
        else if (r.parts[i] !== segs[i]) { ok = false; break; }
      }
      if (ok) return { route: r, params };
    }
    return null;
  }

  async function authenticate(req) {
    const ctx = { user: null, session: null, memberships: [], apiKey: null };
    const header = String(req.headers.authorization || '');
    if (header.startsWith('Bearer ')) {
      const key = await identity.verifyApiKey(header.slice(7), { ip: req.socket && req.socket.remoteAddress });
      if (!key) throw Object.assign(new Error('invalid api key'), { code: 'EUNKNOWN' });
      ctx.apiKey = key.key;
      return ctx;
    }
    const token = parseCookies(req.headers.cookie || '')[SESSION_COOKIE];
    if (!token) return ctx;
    const session = await identity.validateSession(token);
    if (session) {
      ctx.user = session.user;
      ctx.session = session.session;
      ctx.memberships = session.memberships || [];
    }
    return ctx;
  }

  function json(res, status, payload, requestId) {
    if (res.writableEnded) return;
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    if (requestId) res.setHeader('x-request-id', requestId);
    res.end(JSON.stringify(payload));
  }

  async function serveAsset(res, name) {
    let asset;
    try { asset = adminAsset(name); } catch { return json(res, 404, { error: { code: 'NOT_FOUND', message: 'no such asset' } }); }
    res.statusCode = 200;
    res.setHeader('content-type', asset.type);
    res.setHeader('cache-control', 'no-cache');           // an upgraded UI must never come from cache
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(asset.body);
  }

  async function handleApi(req, res, url, requestId) {
    const method = String(req.method || 'GET').toUpperCase();
    const found = match(method, url.pathname);
    if (!found) return json(res, 404, { error: { code: 'NOT_FOUND', message: 'no such endpoint', requestId } }, requestId);

    try {
      if (typeof identity.refresh === 'function') { try { await identity.refresh(); } catch { /* surfaced on /readyz */ } }
      const ctx = await authenticate(req);
      ctx.url = url;
      ctx.req = req;
      ctx.requestId = requestId;

      const bucket = ctx.apiKey ? 'key:' + ctx.apiKey.id : (ctx.user ? 'user:' + ctx.user.id : 'ip:' + (req.socket && req.socket.remoteAddress));
      const limit = await rateLimiter.hit('admin:' + bucket, 240, 60000);
      if (limit && limit.ok === false) {
        res.setHeader('retry-after', String(limit.retryAfterSec || 60));
        return json(res, 429, { error: { code: 'RATE_LIMITED', message: 'too many requests', requestId } }, requestId);
      }

      const route = found.route;
      if (route.permission) {
        if (ctx.apiKey) {
          if (!(ctx.apiKey.permissions || []).includes(route.permission)) {
            return json(res, 403, { error: { code: 'FORBIDDEN', message: 'permission required: ' + route.permission, requestId } }, requestId);
          }
        } else if (!ctx.user) {
          return json(res, 401, { error: { code: 'UNAUTHENTICATED', message: 'login required', requestId } }, requestId);
        } else if (!(await identity.permissionsFor(ctx.user.id)).includes(route.permission)) {
          return json(res, 403, { error: { code: 'FORBIDDEN', message: 'permission required: ' + route.permission, requestId } }, requestId);
        }
      }

      // CSRF for cookie-authenticated mutations; a bearer key has no ambient credentials.
      if (ctx.session && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        const sent = req.headers['x-csrf-token'] || '';
        if (!sent || sent !== ctx.session.csrf) {
          return json(res, 403, { error: { code: 'CSRF_FAILED', message: 'csrf token missing or wrong', requestId } }, requestId);
        }
      }

      const out = await route.handler(ctx, found.params || {});
      if (out === undefined) return;
      // A handler may return a payload that happens to have a `status` key (a site's derived
      // status, for instance). Only a numeric status is an HTTP envelope.
      const enveloped = out && typeof out === 'object' && typeof out.status === 'number';
      const status = enveloped ? out.status : 200;
      return json(res, status, enveloped && out.body !== undefined ? out.body : out, requestId);
    } catch (e) {
      const status = ERROR_STATUS[e.code] || 500;
      const payload = { error: { code: e.code || 'INTERNAL', message: status === 500 ? 'internal error' : (e.message || 'error'), requestId } };
      if (status === 500) console.error('[admin]', requestId, e && e.message);
      return json(res, status, payload, requestId);
    }
  }

  /**
   * Single entry point. `server/m2.mjs` hands it `/admin`, `/__rankmadar/admin/*` and `/api/admin/*`.
   */
  async function handle(req, res) {
    const requestId = req.headers['x-request-id'] || crypto.randomUUID();
    const url = new URL(req.url, 'http://local');

    if (url.pathname.startsWith('/api/admin/') || url.pathname === '/api/admin') {
      return handleApi(req, res, url, requestId);
    }

    // RankMadar SPA: the built dashboard, mounted under /admin/app (history fallback included).
    if (url.pathname === SPA_PREFIX || url.pathname.startsWith(SPA_PREFIX + '/')) {
      return serveSpa(req, res, url);
    }

    if (url.pathname === '/admin' || url.pathname === '/admin/') {
      const lang = url.searchParams.get('lang') || 'ar';
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('referrer-policy', 'no-referrer');
      res.setHeader('x-frame-options', 'DENY');
      res.setHeader('content-security-policy', [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self' data:",
        "connect-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join('; '));
      return res.end(adminHtml({ lang, apiBase: '/api/admin', assetBase: '/__rankmadar/admin' }));
    }

    if (url.pathname.startsWith('/__rankmadar/admin/')) {
      return serveAsset(res, url.pathname.slice('/__rankmadar/admin/'.length));
    }

    return json(res, 404, { error: { code: 'NOT_FOUND', message: 'not found', requestId } }, requestId);
  }

  return {
    handle,
    version: ADMIN_VERSION,
    multisiteVersion: MULTISITE_VERSION,
    limits: limitsFor(),
    routes: () => routes.map((r) => ({ method: r.method, path: '/api/admin/' + r.parts.join('/'), permission: r.permission })),
  };
}

export default { createAdminApi, adminHtml, adminAsset };
