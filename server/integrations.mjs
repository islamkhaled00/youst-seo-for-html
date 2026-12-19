/**
 * Integration routes (M10) — the HTTP face of @rankmadar/integrations.
 *
 * Mounted ahead of the JSON API because two of these endpoints are not JSON and must be
 * anonymous, exactly like any robots.txt a crawler fetches:
 *
 *   GET /robots.txt                 per-website robots.txt (generated from stored settings)
 *   GET /sitemap.xml                urlset, or a sitemap index when the site is large
 *   GET /sitemap-<n>.xml            one part of that index
 *   GET /<indexnow-key>.txt         the IndexNow key file (only when the key matches)
 *
 * The JSON endpoints are deny-by-default and every one of them names its permission:
 *
 *   GET    /api/v1/integrations/status                  report.read
 *   GET    /api/v1/integrations/search-console/sites     report.read
 *   GET    /api/v1/integrations/search-console/report    report.read
 *   POST   /api/v1/integrations/search-console/property  website.manage
 *   GET    /api/v1/integrations/vitals                   report.read
 *   GET    /api/v1/integrations/opportunities            report.read
 *   GET    /api/v1/integrations/indexnow/verify          sitemap.read
 *   POST   /api/v1/integrations/indexnow/submit          sitemap.manage
 *   GET    /api/v1/integrations/robots                   sitemap.read
 *   PUT    /api/v1/integrations/robots                   sitemap.manage
 *   GET    /api/v1/integrations/sitemap                  sitemap.read
 *
 * Provider data is never fabricated here: an unconfigured provider answers
 * { state: 'needs_credentials', value: null }. The transport is injectable, so the test suite drives
 * every one of these with a recorded provider and no socket.
 */
import { createProviderClients, createTransport } from '../packages/rankmadar-integrations/src/index.mjs';
import { buildSitemaps } from '../packages/rankmadar-integrations/src/sitemaps.mjs';
import { buildRobotsTxt, validateRobotsSettings, defaultRobotsSettings } from '../packages/rankmadar-integrations/src/robots.mjs';
import { createVault, vaultPortFor, memoryPort, vaultKeyFromEnv } from '../packages/rankmadar-integrations/src/vault.mjs';
import { generateKey, validateKey } from '../packages/rankmadar-integrations/src/indexnow.mjs';
import { buildOpportunities, summariseOpportunities } from '../packages/rankmadar-core/src/lib/opportunities.mjs';
import { authorize } from '../packages/rankmadar-auth/src/permissions.mjs';
import { envGet } from '@rankmadar/brand';

const SESSION_COOKIE = 'rm_sid';

/** Every JSON route, in the order the docs list them. Used by the contract test. */
export const ROUTES = Object.freeze([
  { method: 'GET', path: '/api/v1/integrations/status', permission: 'report.read' },
  { method: 'GET', path: '/api/v1/integrations/search-console/sites', permission: 'report.read' },
  { method: 'GET', path: '/api/v1/integrations/search-console/report', permission: 'report.read' },
  { method: 'POST', path: '/api/v1/integrations/search-console/property', permission: 'website.manage' },
  { method: 'GET', path: '/api/v1/integrations/vitals', permission: 'report.read' },
  { method: 'GET', path: '/api/v1/integrations/opportunities', permission: 'report.read' },
  { method: 'GET', path: '/api/v1/integrations/indexnow/verify', permission: 'sitemap.read' },
  { method: 'POST', path: '/api/v1/integrations/indexnow/submit', permission: 'sitemap.manage' },
  { method: 'POST', path: '/api/v1/integrations/indexnow/key', permission: 'sitemap.manage' },
  { method: 'GET', path: '/api/v1/integrations/robots', permission: 'sitemap.read' },
  { method: 'PUT', path: '/api/v1/integrations/robots', permission: 'sitemap.manage' },
  { method: 'GET', path: '/api/v1/integrations/sitemap', permission: 'sitemap.read' },
]);

export const PUBLIC_ROUTES = Object.freeze(['/robots.txt', '/sitemap.xml', '/sitemap-<n>.xml', '/<indexnow-key>.txt']);

const parseCookies = (header) => Object.fromEntries(String(header || '').split(';').map((p) => p.trim().split('=')).filter((kv) => kv.length === 2).map(([k, v]) => [k, decodeURIComponent(v)]));

/** A flattened typed state: `{ state, ...value }` plus `missing`/`detail` when not ok. */
function flatten(result) {
  if (!result) return { state: 'unavailable', detail: 'no result' };
  if (result.state === 'ok') return Object.assign({ state: 'ok', cached: !!result.cached }, result.value || {});
  return {
    state: result.state,
    value: null,
    detail: result.detail || result.reason || null,
    missing: result.missing || [],
    retryAfterMs: result.retryAfterMs == null ? undefined : result.retryAfterMs,
    lastKnown: result.lastKnown || undefined,
  };
}

const isAbsolute = (u) => { try { const x = new URL(String(u)); return /^https?:$/.test(x.protocol); } catch { return false; } };

export function createIntegrations({ store, identity = null, config = {}, env = process.env, transport = null, clock = () => Date.now(), vaultPort = null, dataDir = null } = {}) {
  if (!store) throw new Error('createIntegrations: store is required');
  const net = transport || createTransport({ clock });
  let port;
  try { port = vaultPort || vaultPortFor(store, { dataDir: dataDir || config.dataDir || null }); }
  catch (e) { console.warn('[integrations] vault unavailable (' + e.message + ') — provider secrets will not persist'); port = memoryPort(); }
  const vault = createVault({ port, key: vaultKeyFromEnv(env), clock });

  /* --------------------------------------------------------------- helpers ---- */

  const records = () => {
    const listed = typeof store.list === 'function' ? store.list({}) : { rows: [] };
    return Array.isArray(listed) ? listed : (listed.rows || []);
  };

  /** The JSON store is single-site; per-website filtering only applies when the store is per-website. */
  const recordsFor = (websiteId) => {
    const all = records();
    if (!websiteId) return all;
    const perWebsite = !!(store.state && store.state.sites && store.state.sites[websiteId]);
    if (!perWebsite) return all;
    return all.filter((r) => !r.websiteId || r.websiteId === websiteId);
  };

  async function baseUrlInfoFor(websiteId, siteRecord = null) {
    try {
      const settings = await store.settingsFor(websiteId);
      if (settings && settings.baseUrl) return { value: String(settings.baseUrl).replace(/\/+$/, ''), source: 'site_settings' };
    } catch { /* fall through */ }
    if (siteRecord && siteRecord.baseUrl) return { value: String(siteRecord.baseUrl).replace(/\/+$/, ''), source: 'website_record' };
    if (config.publicUrl) return { value: String(config.publicUrl).replace(/\/+$/, ''), source: 'server_config' };
    return { value: '', source: null };
  }
  async function baseUrlFor(websiteId, siteRecord = null) {
    return (await baseUrlInfoFor(websiteId, siteRecord)).value;
  }

  // Setup may have persisted the generated robots default before an admin saved a canonical base.
  // Rebase only that default sitemap entry; keep every custom robots directive and sitemap intact.
  function robotsForBase(saved, baseUrl, site) {
    if (!saved) return defaultRobotsSettings({ baseUrl });
    const previous = String((site && site.baseUrl) || '').replace(/\/+$/, '');
    if (previous && previous !== baseUrl && Array.isArray(saved.sitemaps) &&
        saved.sitemaps.length === 1 && saved.sitemaps[0] === previous + '/sitemap.xml') {
      return { ...saved, sitemaps: [baseUrl + '/sitemap.xml'] };
    }
    return saved;
  }

  async function getSetting(websiteId, tenantId, name) {
    try {
      const found = await vault.getSettings({ tenantId, websiteId, name });
      return found ? found.value : null;
    } catch { return null; }
  }

  const tenantOf = (siteRecord) => (siteRecord && siteRecord.orgId) || 'default';

  /* ---------------------------------------------------------------- auth ---- */

  async function authenticate(req) {
    const auth = String(req.headers.authorization || '');
    if (auth.startsWith('Bearer ')) {
      if (!identity || typeof identity.verifyApiKey !== 'function') return null;
      const verified = await identity.verifyApiKey(auth.slice(7), { ip: req.socket ? req.socket.remoteAddress : '' });
      return verified ? { apiKey: verified.key, user: null, session: null } : null;
    }
    if (!identity || typeof identity.validateSession !== 'function') return null;
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return null;
    const s = await identity.validateSession(token);
    return s ? { user: s.user, session: s.session, memberships: s.memberships || [], apiKey: null } : null;
  }

  /** Resolve a website the caller may act on, and check the route permission. */
  async function scope(ctx, websiteId, permission) {
    if (!ctx) return { error: { status: 401, code: 'UNAUTHENTICATED', message: 'login required' } };
    const site = websiteId && identity && typeof identity.getWebsite === 'function' ? await identity.getWebsite(websiteId) : null;
    if (!site) return { error: { status: 404, code: 'NOTFOUND', message: 'website not found' } };
    if (ctx.apiKey) {
      if (!ctx.apiKey.permissions.includes(permission)) return { error: { status: 403, code: 'FORBIDDEN', message: 'permission required: ' + permission } };
      if (ctx.apiKey.websiteId && ctx.apiKey.websiteId !== websiteId) return { error: { status: 403, code: 'FORBIDDEN', message: 'forbidden' } };
      if (ctx.apiKey.orgId && site.orgId && ctx.apiKey.orgId !== site.orgId) return { error: { status: 404, code: 'NOTFOUND', message: 'website not found' } };
      return { site };
    }
    const memberships = ctx.memberships.length ? ctx.memberships : await identity.membershipsOf(ctx.user.id);
    if (!memberships.some((m) => m.orgId === site.orgId)) return { error: { status: 404, code: 'NOTFOUND', message: 'website not found' } };
    const ms = memberships.filter((m) => m.orgId === site.orgId && (!m.websiteId || m.websiteId === websiteId));
    const res = authorize({ memberships: ms, websiteId, permission });
    if (!res.ok) return { error: { status: 403, code: 'FORBIDDEN', message: 'permission required: ' + permission } };
    return { site };
  }

  /* --------------------------------------------------------------- bodies ---- */

  function readBody(req, limit = 2 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      if (!req.on) return resolve({});
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) { reject(Object.assign(new Error('request body too large'), { code: 'EVALID' })); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        if (!raw) return resolve({});
        try { resolve(JSON.parse(raw)); } catch { reject(Object.assign(new Error('body must be JSON'), { code: 'EVALID' })); }
      });
      req.on('error', reject);
    });
  }

  /* -------------------------------------------------------------- writers ---- */

  function sendJson(res, status, body) {
    const payload = JSON.stringify(body);
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(payload);
  }

  function sendText(res, status, body, contentType, cacheControl = 'no-store') {
    res.statusCode = status;
    res.setHeader('content-type', contentType);
    res.setHeader('cache-control', cacheControl);
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(body);
  }

  /* ------------------------------------------------------- public documents ---- */

  async function sitemapSettings(websiteId, tenantId) {
    const saved = await getSetting(websiteId, tenantId, 'sitemap');
    const s = saved && typeof saved === 'object' ? saved : {};
    return {
      maxUrls: Number.isFinite(Number(s.maxUrls)) && Number(s.maxUrls) > 0 ? Number(s.maxUrls) : undefined,
      images: s.images === true,
      index: ['auto', 'always', 'never'].includes(s.index) ? s.index : 'auto',
    };
  }

  async function serveSitemap(req, res, url, part = null) {
    const websiteId = url.searchParams.get('site') || url.searchParams.get('websiteId') || null;
    const site = websiteId && identity ? await identity.getWebsite(websiteId) : null;
    const base = await baseUrlFor(websiteId, site);
    if (!base) return sendJson(res, 503, { error: { code: 'NOT_CONFIGURED', message: 'this website has no baseUrl configured, so a sitemap cannot contain absolute URLs' } });
    const tenantId = tenantOf(site);
    const opts = await sitemapSettings(websiteId, tenantId);
    const built = buildSitemaps(Object.assign({ records: recordsFor(websiteId), baseUrl: base }, opts));

    if (part != null) {
      const found = built.parts.find((p) => p.filename === part);
      if (!found) return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'no such sitemap part' } });
      return sendText(res, 200, found.xml, 'application/xml; charset=utf-8', 'public, max-age=3600');
    }
    return sendText(res, 200, built.xml, 'application/xml; charset=utf-8', 'public, max-age=3600');
  }

  async function serveRobots(req, res, url) {
    const websiteId = url.searchParams.get('site') || url.searchParams.get('websiteId') || null;
    const site = websiteId && identity ? await identity.getWebsite(websiteId) : null;
    const base = await baseUrlFor(websiteId, site);
    const tenantId = tenantOf(site);
    const saved = await getSetting(websiteId, tenantId, 'robots');
    const settings = robotsForBase(saved, base, site);
    const check = validateRobotsSettings(settings);
    if (!check.valid) {
      // Never emit a file from settings that failed validation: that is how a site is de-indexed.
      return sendJson(res, 500, { error: { code: 'ROBOTS_INVALID', message: 'stored robots settings are invalid', errors: check.errors } });
    }
    return sendText(res, 200, buildRobotsTxt({ settings, baseUrl: base }), 'text/plain; charset=utf-8', 'public, max-age=300');
  }

  async function serveIndexNowKey(res, key) {
    const candidates = [envGet('INDEXNOW_KEY', env)].filter(Boolean);
    if (typeof port.keys === 'function') {
      try {
        for (const name of await port.keys('settings:')) {
          if (!name.endsWith(':indexnow')) continue;
          const rec = await port.get(name);
          if (rec && rec.value && typeof rec.value.key === 'string') candidates.push(rec.value.key);
        }
      } catch { /* no listing support: the env key is still served */ }
    }
    if (!candidates.includes(key)) return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'no such file' } });
    return sendText(res, 200, key + '\n', 'text/plain; charset=utf-8', 'public, max-age=3600');
  }

  /* --------------------------------------------------------------- client ---- */

  function clientsFor({ websiteId, site, baseUrl }) {
    const host = String(baseUrl || (site && site.baseUrl) || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    return createProviderClients({
      transport: net, vault, tenantId: tenantOf(site), websiteId, host, env, clock,
      property: null,
    });
  }

  async function gscClientFor({ websiteId, site, baseUrl }) {
    const clients = clientsFor({ websiteId, site, baseUrl });
    const saved = await getSetting(websiteId, tenantOf(site), 'gsc');
    if (saved && saved.property) {
      const set = clients.gsc.useProperty(saved.property);
      if (set.state !== 'ok') return { gsc: clients.gsc, warning: set };
    }
    return { gsc: clients.gsc, warning: null };
  }

  const rangeFrom = (url) => {
    const start = url.searchParams.get('start');
    const end = url.searchParams.get('end');
    if (start && end) return { startDate: start, endDate: end };
    return null;
  };

  const dimensionOf = (raw) => {
    const d = String(raw || 'query').toLowerCase();
    if (d === 'totals' || d === 'total') return [];
    if (d === 'page') return ['page'];
    if (d === 'querypage' || d === 'query,page') return ['query', 'page'];
    if (d === 'date') return ['date'];
    return ['query'];
  };

  /* ----------------------------------------------------------------- api ---- */

  async function api(req, res, url, path, method) {
    const ctx = await authenticate(req);
    const websiteId = url.searchParams.get('websiteId') || url.searchParams.get('site') || '';
    const route = ROUTES.find((r) => r.path === '/api/v1/' + path && (r.method === method || (method === 'HEAD' && r.method === 'GET')));
    if (!route) return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'no such endpoint' } });
    const scoped = await scope(ctx, websiteId, route.permission);
    if (scoped.error) return sendJson(res, scoped.error.status, { error: { code: scoped.error.code, message: scoped.error.message } });

    // CSRF for cookie-authenticated mutations, mirroring the JSON API.
    if (ctx.session && !['GET', 'HEAD'].includes(method)) {
      const sent = req.headers['x-csrf-token'] || '';
      if (!sent || sent !== ctx.session.csrf) return sendJson(res, 403, { error: { code: 'CSRF_FAILED', message: 'csrf token missing or wrong' } });
    }

    const { site } = scoped;
    const baseUrl = await baseUrlFor(websiteId, site);
    const tenantId = tenantOf(site);

    switch (path) {
      case 'integrations/status': {
        const { gsc } = await gscClientFor({ websiteId, site, baseUrl });
        const clients = clientsFor({ websiteId, site, baseUrl });
        const sitemap = buildSitemaps(Object.assign({ records: recordsFor(websiteId), baseUrl: baseUrl || 'https://example.invalid' }, await sitemapSettings(websiteId, tenantId)));
        const robotsSettings = robotsForBase(await getSetting(websiteId, tenantId, 'robots'), baseUrl, site);
        const robotsCheck = validateRobotsSettings(robotsSettings);
        return sendJson(res, 200, {
          websiteId,
          baseUrl: baseUrl || null,
          providers: {
            gsc: flatten(await gsc.status()),
            psi: flatten(await clients.psi.status()),
            indexnow: flatten(await clients.indexnow.status()),
          },
          sitemap: { state: 'ok', kind: sitemap.kind, count: sitemap.count, excluded: sitemap.excluded.length, parts: sitemap.parts.length },
          robots: { state: robotsCheck.valid ? 'ok' : 'invalid', errors: robotsCheck.errors, warnings: robotsCheck.warnings, sitemaps: robotsCheck.settings.sitemaps },
        });
      }

      case 'integrations/search-console/sites': {
        const { gsc } = await gscClientFor({ websiteId, site, baseUrl });
        const out = await gsc.sites();
        return sendJson(res, out.state === 'ok' ? 200 : (out.state === 'needs_credentials' ? 409 : 503), flatten(out));
      }

      case 'integrations/search-console/report': {
        const { gsc, warning } = await gscClientFor({ websiteId, site, baseUrl });
        const dimensions = dimensionOf(url.searchParams.get('dimension'));
        const range = rangeFrom(url) || undefined;
        const out = range
          ? await gsc.query({ startDate: range.startDate, endDate: range.endDate, dimensions, rowLimit: Number(url.searchParams.get('rowLimit') || 100) })
          : await gsc.query(Object.assign({ dimensions, rowLimit: Number(url.searchParams.get('rowLimit') || 100) }, defaultDates(clock())));
        const body = flatten(out);
        if (warning) body.propertyWarning = flatten(warning);
        return sendJson(res, out.state === 'ok' ? 200 : (out.state === 'needs_credentials' ? 409 : 503), body);
      }

      case 'integrations/search-console/property': {
        if (method !== 'POST') return sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'POST only' } });
        const body = await readBody(req);
        const clients = clientsFor({ websiteId, site, baseUrl });
        const set = clients.gsc.useProperty(body.property);
        if (set.state !== 'ok') return sendJson(res, 400, flatten(set));
        await vault.putSettings({ tenantId, websiteId, name: 'gsc', value: { property: set.value.property } });
        return sendJson(res, 200, { state: 'ok', property: set.value.property });
      }

      case 'integrations/vitals': {
        const clients = clientsFor({ websiteId, site, baseUrl });
        const strategy = url.searchParams.get('strategy') || 'mobile';
        const target = url.searchParams.get('url') || (baseUrl ? baseUrl + '/' : '');
        if (!isAbsolute(target)) return sendJson(res, 400, { state: 'unavailable', reason: 'invalid_request', detail: 'url must be absolute', value: null });
        const scope = url.searchParams.get('scope') || 'page';
        if (scope === 'origin') {
          const out = await clients.psi.crux({ origin: new URL(target).origin, formFactor: strategy === 'desktop' ? 'DESKTOP' : 'PHONE' });
          return sendJson(res, out.state === 'ok' ? 200 : (out.state === 'needs_credentials' ? 409 : 503), flatten(out));
        }
        const out = await clients.psi.pageSpeed({ url: target, strategy });
        return sendJson(res, out.state === 'ok' ? 200 : (out.state === 'needs_credentials' ? 409 : 503), flatten(out));
      }

      case 'integrations/opportunities': {
        const { gsc } = await gscClientFor({ websiteId, site, baseUrl });
        const dimension = (url.searchParams.get('dimension') || 'query').toLowerCase();
        const dimensions = dimensionOf(dimension);
        const engineDimension = dimensions.length === 2 ? 'queryPage' : dimension === 'page' ? 'page' : 'query';
        const range = rangeFrom(url);
        const report = await (range
          ? gsc.query({ startDate: range.startDate, endDate: range.endDate, dimensions, rowLimit: Number(url.searchParams.get('rowLimit') || 500) })
          : gsc.query(Object.assign({ dimensions, rowLimit: Number(url.searchParams.get('rowLimit') || 500) }, defaultDates(clock()))));
        const built = buildOpportunities({ searchAnalytics: report, dimension: engineDimension, baseUrl, pages: recordsFor(websiteId) });
        return sendJson(res, report.state === 'ok' ? 200 : (report.state === 'needs_credentials' ? 409 : 503),
          Object.assign({ websiteId, dimension: engineDimension }, built, { summary: summariseOpportunities(built) }));
      }

      case 'integrations/indexnow/verify': {
        const clients = clientsFor({ websiteId, site, baseUrl });
        const out = await clients.indexnow.verify();
        return sendJson(res, out.state === 'ok' ? 200 : (out.state === 'needs_credentials' ? 409 : 503), flatten(out));
      }

      case 'integrations/indexnow/submit': {
        if (method !== 'POST') return sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'POST only' } });
        const body = await readBody(req);
        const clients = clientsFor({ websiteId, site, baseUrl });
        const out = await clients.indexnow.submit({ urls: body.urls });
        const payload = flatten(out);
        payload.audit = out.audit || (out.value && out.value.audit) || null;
        return sendJson(res, out.state === 'ok' ? 200 : (out.state === 'needs_credentials' ? 409 : 503), payload);
      }

      case 'integrations/robots': {
        if (method === 'GET') {
          const saved = await getSetting(websiteId, tenantId, 'robots');
          const settings = robotsForBase(saved, baseUrl, site);
          const check = validateRobotsSettings(settings);
          let text = null;
          if (check.valid) text = buildRobotsTxt({ settings, baseUrl });
          return sendJson(res, 200, { websiteId, baseUrl, baseUrlSource: (await baseUrlInfoFor(websiteId, site)).source, settings, valid: check.valid, errors: check.errors, warnings: check.warnings, text });
        }
        const body = await readBody(req);
        const check = validateRobotsSettings(body);
        if (!check.valid) return sendJson(res, 400, { error: { code: 'VALIDATION_FAILED', message: 'robots settings are invalid', errors: check.errors }, warnings: check.warnings });
        await vault.putSettings({ tenantId, websiteId, name: 'robots', value: body });
        return sendJson(res, 200, { state: 'ok', settings: body, warnings: check.warnings, text: buildRobotsTxt({ settings: body, baseUrl }) });
      }

      case 'integrations/sitemap': {
        const built = buildSitemaps(Object.assign({ records: recordsFor(websiteId), baseUrl: baseUrl || 'https://example.invalid' }, await sitemapSettings(websiteId, tenantId)));
        return sendJson(res, 200, {
          websiteId, baseUrl: baseUrl || null, baseUrlSource: (await baseUrlInfoFor(websiteId, site)).source, kind: built.kind, count: built.count,
          excluded: built.excluded, parts: built.parts.map((p) => ({ filename: p.filename, loc: p.loc, count: p.count, lastmod: p.lastmod })),
        });
      }

      case 'integrations/indexnow/key': {
        if (method !== 'POST') return sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'POST only' } });
        const key = generateKey();
        const valid = validateKey(key);
        try {
          await vault.put({ tenantId, websiteId, kind: 'indexnow_key', value: key });
        } catch (e) {
          // Without an encryption key the secret is NOT stored; say so instead of writing plaintext.
          return sendJson(res, 409, { error: { code: e.code || 'ENOKEY', message: e.message } });
        }
        return sendJson(res, 200, { state: valid.valid ? 'ok' : 'unavailable', key, keyLocation: 'https://' + (baseUrl || '').replace(/^https?:\/\//, '') + '/' + key + '.txt' });
      }

      default:
        return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'no such endpoint' } });
    }
  }

  function defaultDates(nowMs) {
    const end = new Date(nowMs - 3 * 86400000);
    const start = new Date(end.getTime() - 27 * 86400000);
    return { startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10) };
  }

  /* ---------------------------------------------------------- dispatcher ---- */

  const KEY_FILE = /^\/([A-Za-z0-9-]{8,128})\.txt$/;
  const PART = /^\/sitemap-(\d+)\.xml$/;

  return {
    routes: ROUTES,
    publicRoutes: PUBLIC_ROUTES,
    vault,

    /** Synchronous: does this module own the path? Keeps the server's dispatch a single line. */
    owns(pathname) {
      if (pathname === '/robots.txt' || pathname === '/sitemap.xml') return true;
      if (PART.test(pathname)) return true;
      if (pathname.startsWith('/api/v1/integrations/')) return true;
      return KEY_FILE.test(pathname) && !!envGet('INDEXNOW_KEY', env);
    },

    async handle(req, res) {
      const url = new URL(req.url, 'http://local');
      const pathname = url.pathname;
      try {
        if (pathname === '/robots.txt') return void await serveRobots(req, res, url);
        if (pathname === '/sitemap.xml') return void await serveSitemap(req, res, url);
        const part = PART.exec(pathname);
        if (part) return void await serveSitemap(req, res, url, 'sitemap-' + part[1] + '.xml');
        const keyFile = KEY_FILE.exec(pathname);
        if (keyFile) return void await serveIndexNowKey(res, keyFile[1]);
        const path = pathname.replace(/^\/api\/v1\//, '');
        return void await api(req, res, url, path, String(req.method || 'GET').toUpperCase());
      } catch (e) {
        const status = e && e.code === 'EVALID' ? 400 : 500;
        if (status === 500) console.error('[integrations]', e && e.message);
        sendJson(res, status, { error: { code: (e && e.code) || 'INTERNAL', message: status === 500 ? 'internal error' : e.message } });
      }
    },
  };
}

/** The route table, for the API-contract test (mirrors api-v1's apiRoutes()). */
export function integrationRoutes() {
  return ROUTES.map((r) => ({ method: r.method, path: r.path, permission: r.permission }));
}

export default { createIntegrations, integrationRoutes, ROUTES, PUBLIC_ROUTES };
