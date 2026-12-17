/**
 * Image SEO routes (M12) — the HTTP face of @rankmadar/images.
 *
 *   GET  /api/v1/images                     the website-wide audit       metadata.read
 *   GET  /api/v1/images/file                one image, or a thumbnail    metadata.read
 *   GET  /api/v1/images/capability          what this server can do      authenticated
 *   GET  /api/v1/images/backups             optimisation backups         metadata.read
 *   POST /api/v1/images/scan                write `images` onto records  metadata.edit
 *   POST /api/v1/images/optimise            preview: measured, no write  metadata.read
 *   POST /api/v1/images/optimise/apply      write, with backup           metadata.edit
 *   POST /api/v1/images/restore             put the original back        metadata.edit
 *
 * Registered in `server/m2.mjs` with one dispatch line, ahead of the JSON API, exactly like the
 * M10 integrations module — this route table owns its paths and its authentication.
 *
 * What this module will NOT do, by construction:
 *   • fetch a remote image. A remote `<img src>` is reported as `remote` and its bytes stay unknown.
 *   • read or write a byte outside the website's registered `root`. Every path goes through
 *     `resolveInsideRoot` (decode → reject `..`/absolute/NUL → lexical containment → realpath).
 *   • return a byte whose signature is not an image, or serve one with a sniffable content type.
 *   • write an optimisation without `confirm: true`, a verified backup, and an atomic rename.
 *
 * Tenant isolation is the same contract as the rest of the API: the website is resolved through the
 * identity store, the caller must hold a membership in that website's organization, an API key is
 * pinned to its own website/org, and a foreign website id answers 404 rather than 403.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createLimiter, DEFAULT_LIMITS, resolveInsideRoot, sniffImage } from '../packages/rankmadar-images/src/security.mjs';
import { buildAudit } from '../packages/rankmadar-images/src/audit.mjs';
import { capability, planOptimisation, applyOptimisation, restoreBackup, listBackups } from '../packages/rankmadar-images/src/optimise.mjs';
import { readPageHtml } from '../packages/rankmadar-images/src/discover.mjs';
import { storedImagesFrom } from '../packages/rankmadar-images/src/extract.mjs';
import { authorize } from '../packages/rankmadar-auth/src/permissions.mjs';

const SESSION_COOKIE = 'rm_sid';
const MAX_PAGES = 2000;

/** The contract the API test asserts. `permission: null` means "any authenticated caller". */
export const ROUTES = Object.freeze([
  { method: 'GET', path: '/api/v1/images', permission: 'metadata.read', website: true },
  { method: 'GET', path: '/api/v1/images/file', permission: 'metadata.read', website: true },
  { method: 'GET', path: '/api/v1/images/capability', permission: null, website: false },
  { method: 'GET', path: '/api/v1/images/backups', permission: 'metadata.read', website: true },
  { method: 'POST', path: '/api/v1/images/scan', permission: 'metadata.edit', website: true },
  { method: 'POST', path: '/api/v1/images/optimise', permission: 'metadata.read', website: true },
  { method: 'POST', path: '/api/v1/images/optimise/apply', permission: 'metadata.edit', website: true },
  { method: 'POST', path: '/api/v1/images/restore', permission: 'metadata.edit', website: true },
]);

const parseCookies = (header) => Object.fromEntries(
  String(header || '').split(';').map((part) => part.trim().split('=')).filter((kv) => kv.length === 2).map(([k, v]) => [k, decodeURIComponent(v)]),
);

const isAbsoluteWeb = (value) => {
  try { const url = new URL(String(value)); return /^https?:$/.test(url.protocol); } catch { return false; }
};

export function createImages({ store, identity = null, config = {}, env = process.env, dataDir = null } = {}) {
  if (!store) throw new Error('createImages: store is required');

  // Backups live under the data directory, never next to the served asset: a backup inside the
  // website root would be published with the rest of the site.
  const backupsRoot = path.resolve(String(dataDir || config.dataDir || './rankmadar-data'), 'backups', 'images');
  const limiter = createLimiter(DEFAULT_LIMITS.concurrency);

  /* ------------------------------------------------------------------ auth ---- */

  async function authenticate(req) {
    const auth = String(req.headers.authorization || '');
    if (auth.startsWith('Bearer ')) {
      if (!identity || typeof identity.verifyApiKey !== 'function') return null;
      const verified = await identity.verifyApiKey(auth.slice(7), { ip: req.socket ? req.socket.remoteAddress : '' });
      return verified ? { apiKey: verified, user: null, session: null, memberships: [] } : null;
    }
    if (!identity || typeof identity.validateSession !== 'function') return null;
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return null;
    const session = await identity.validateSession(token);
    return session ? { user: session.user, session: session.session, memberships: session.memberships || [], apiKey: null } : null;
  }

  /**
   * Resolve the website the caller may act on, and check the route's permission.
   * A website the caller cannot see is a 404 — the same answer a website that does not exist gives,
   * so a foreign id cannot be used to probe for existence.
   */
  async function scope(ctx, websiteId, permission) {
    if (!ctx) return { error: { status: 401, code: 'UNAUTHENTICATED', message: 'login required' } };
    const id = String(websiteId || '').trim();
    if (!id) return { error: { status: 400, code: 'EWEBSITE', message: 'websiteId is required' } };
    const site = identity && typeof identity.getWebsite === 'function' ? await identity.getWebsite(id) : null;
    if (!site) return { error: { status: 404, code: 'NOTFOUND', message: 'website not found' } };

    if (ctx.apiKey) {
      const permissions = (ctx.apiKey && ctx.apiKey.permissions) || [];
      if (permission && !permissions.includes(permission)) {
        return { error: { status: 403, code: 'FORBIDDEN', message: 'permission required: ' + permission } };
      }
      if (ctx.apiKey.websiteId && ctx.apiKey.websiteId !== id) return { error: { status: 403, code: 'FORBIDDEN', message: 'forbidden' } };
      if (ctx.apiKey.orgId && site.orgId && ctx.apiKey.orgId !== site.orgId) return { error: { status: 404, code: 'NOTFOUND', message: 'website not found' } };
      return { site };
    }

    const memberships = ctx.memberships && ctx.memberships.length ? ctx.memberships : await identity.membershipsOf(ctx.user.id);
    if (!memberships.some((m) => m.orgId === site.orgId)) return { error: { status: 404, code: 'NOTFOUND', message: 'website not found' } };
    if (!permission) return { site };
    const scoped = memberships.filter((m) => m.orgId === site.orgId && (!m.websiteId || m.websiteId === id));
    const result = authorize({ memberships: scoped, websiteId: id, permission });
    if (!result.ok) return { error: { status: 403, code: 'FORBIDDEN', message: 'permission required: ' + permission } };
    return { site };
  }

  /* ---------------------------------------------------------------- bodies ---- */

  function readBody(req, limit = DEFAULT_LIMITS.maxRequestBytes) {
    return new Promise((resolve, reject) => {
      if (!req.on) return resolve({});
      let size = 0;
      const chunks = [];
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > limit) { reject(Object.assign(new Error('request body too large'), { code: 'ETOOLARGE' })); return; }
        chunks.push(chunk);
      });
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        if (!raw) return resolve({});
        try { resolve(JSON.parse(raw)); } catch { reject(Object.assign(new Error('body must be JSON'), { code: 'EVALID' })); }
      });
      req.on('error', reject);
    });
  }

  function sendJson(res, status, body) {
    const payload = JSON.stringify(body);
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(payload);
  }

  /* ------------------------------------------------------------ site + pages ---- */

  const rootOf = (site) => String((site && site.root) || config.siteDir || '').trim();
  const baseUrlOf = (site) => String((site && site.baseUrl) || config.publicUrl || '').replace(/\/+$/, '');

  async function pagesFor(ctx, websiteId) {
    const orgIds = [...new Set((ctx.memberships || []).map((m) => m.orgId))];
    if (typeof store.selectPagesTenant === 'function') {
      const out = await store.selectPagesTenant(orgIds, websiteId, { limit: MAX_PAGES });
      return out.rows || [];
    }
    if (typeof store.selectPages === 'function') {
      const out = await store.selectPages(websiteId, { limit: MAX_PAGES });
      return out.rows || [];
    }
    const listed = typeof store.list === 'function' ? store.list({ limit: MAX_PAGES }) : { rows: [] };
    const rows = Array.isArray(listed) ? listed : (listed.rows || []);
    return rows.filter((row) => !row.websiteId || row.websiteId === websiteId);
  }

  /** The discovery input: only what an assessment needs from the record. */
  const pageInput = (record) => ({
    id: record.id,
    url: record.url,
    title: record.title,
    keyphrase: record.keyphrase,
    images: Array.isArray(record.images) ? record.images : null,
  });

  function filtersFrom(url) {
    const get = (name) => url.searchParams.get(name);
    return {
      severity: get('severity') || 'all',
      check: get('check') || '',
      state: get('state') || 'problem',
      format: get('format') || 'all',
      alt: get('alt') || 'all',
      oversized: get('oversized') === '1' || get('oversized') === 'true',
      page: get('page') || '',
      q: get('q') || '',
    };
  }

  async function auditFor(ctx, site, websiteId, url) {
    const root = rootOf(site);
    const baseUrl = baseUrlOf(site);
    const pages = (await pagesFor(ctx, websiteId)).map(pageInput);
    const audit = buildAudit({
      pages,
      root,
      baseUrl,
      limits: DEFAULT_LIMITS,
      filters: filtersFrom(url),
      sort: url.searchParams.get('sort') || 'severity',
      limit: Number(url.searchParams.get('limit') || 200),
      offset: Number(url.searchParams.get('offset') || 0),
    });
    const caps = await capability();
    return Object.assign(audit, {
      websiteId,
      baseUrl: baseUrl || null,
      root: { known: !!root, name: root ? root.split(/[\\/]/).filter(Boolean).pop() || null : null, configured: root ? 'website.root' : null },
      capability: caps,
      sources: audit.sources,
      sourceDocs: {
        record: 'stored page record `images` (written by POST /api/v1/images/scan)',
        html: 'the page file under the website root, parsed on read',
        files: 'bytes and intrinsic size read from the file inside the website root',
        assessment: 'packages/rankmadar-images/src/assess.mjs — deterministic, no clock, no network',
      },
      generatedAt: new Date().toISOString(),
    });
  }

  /* --------------------------------------------------------------- serving ---- */

  async function serveImage(req, res, url, site) {
    const root = rootOf(site);
    if (!root) return sendJson(res, 409, { error: { code: 'ENOROOT', message: 'this website has no filesystem root registered, so no image can be served' } });
    const src = url.searchParams.get('src') || '';
    if (!src) return sendJson(res, 400, { error: { code: 'ESRC', message: 'src is required' } });

    // An absolute URL is accepted only when it is this website's own origin: anything else is a
    // request to fetch someone else's server, which this module never does.
    let rel = src;
    if (isAbsoluteWeb(src)) {
      const host = String(src).replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
      const own = baseUrlOf(site).replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
      if (!own || host !== own) return sendJson(res, 400, { error: { code: 'ESSRF', message: 'refusing to fetch a remote image' } });
      try { rel = decodeURIComponent(new URL(src).pathname).replace(/^\/+/, ''); } catch { return sendJson(res, 400, { error: { code: 'ESRC', message: 'malformed url' } }); }
    }

    const resolved = resolveInsideRoot(root, rel, { mustExist: true });
    if (!resolved.ok) {
      const status = resolved.code === 'ENOENT' || resolved.code === 'ENOROOT' ? 404 : 400;
      return sendJson(res, status, { error: { code: resolved.code, message: resolved.reason } });
    }

    let stat;
    try { stat = fs.statSync(resolved.abs); } catch { return sendJson(res, 404, { error: { code: 'ENOENT', message: 'no such file' } }); }
    if (!stat.isFile()) return sendJson(res, 404, { error: { code: 'ENOTFILE', message: 'not a regular file' } });
    if (stat.size > DEFAULT_LIMITS.maxBytes) return sendJson(res, 413, { error: { code: 'ETOOLARGE', message: 'file is larger than the ' + DEFAULT_LIMITS.maxBytes + '-byte limit' } });

    let buffer;
    try { buffer = fs.readFileSync(resolved.abs); } catch { return sendJson(res, 404, { error: { code: 'ENOENT', message: 'no such file' } }); }
    const type = sniffImage(buffer);
    if (!type.ok) return sendJson(res, 415, { error: { code: type.code, message: type.reason } });

    const etag = '"' + stat.size.toString(16) + '-' + Math.round(stat.mtimeMs).toString(16) + '"';
    if (req.headers['if-none-match'] === etag) {
      res.statusCode = 304;
      res.setHeader('etag', etag);
      return res.end();
    }

    const width = Number(url.searchParams.get('w') || 0);
    let body = buffer;
    let contentType = type.mime;
    if (Number.isFinite(width) && width >= 16) {
      const caps = await capability();
      if (caps.canOptimise && type.format !== 'svg' && type.format !== 'gif') {
        const { sharp } = await (await import('../packages/rankmadar-images/src/optimise.mjs')).loadSharp();
        try {
          body = await limiter.run(() => sharp(buffer, { limitInputPixels: DEFAULT_LIMITS.maxPixels, failOn: 'none' })
            .resize({ width: Math.min(Math.round(width), 1024), withoutEnlargement: true })
            .webp({ quality: 70 })
            .toBuffer());
          contentType = 'image/webp';
        } catch {
          body = buffer; // a thumbnail failure must never turn into a missing image
        }
      }
    }

    res.statusCode = 200;
    res.setHeader('content-type', contentType);
    res.setHeader('content-length', String(body.length));
    res.setHeader('cache-control', 'private, max-age=60');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('etag', etag);
    if (type.format === 'svg') {
      // An SVG is a document: it is served inert, never with a script or a remote resource.
      res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }
    res.end(body);
  }

  /* ----------------------------------------------------------------- scan ---- */

  async function scan(ctx, site, websiteId) {
    const root = rootOf(site);
    if (!root) {
      return {
        state: 'no_root',
        websiteId,
        updated: 0,
        pages: [],
        cannot: [
          'this website has no `root` registered, so there is no HTML to read images from',
          'register the built site directory on the website (POST /api/v1/websites with root) and retry',
        ],
        generatedAt: new Date().toISOString(),
      };
    }
    const records = await pagesFor(ctx, websiteId);
    const orgIds = [...new Set((ctx.memberships || []).map((m) => m.orgId))];
    const rows = [];
    let updated = 0;
    let unchanged = 0;
    let unreadable = 0;

    for (const record of records) {
      const read = readPageHtml(root, record.url, { limits: DEFAULT_LIMITS });
      if (!read.ok) {
        unreadable++;
        rows.push({ pageId: record.id, url: record.url, state: 'unreadable', reason: read.code, images: 0 });
        continue;
      }
      const extracted = storedImagesFrom(read.html);
      const before = JSON.stringify(Array.isArray(record.images) ? record.images : []);
      const after = JSON.stringify(extracted.images);
      if (before === after) {
        unchanged++;
        rows.push({ pageId: record.id, url: record.url, state: 'unchanged', images: extracted.images.length });
        continue;
      }
      try {
        const next = Object.assign({}, record, { images: extracted.images });
        if (typeof store.putTenant === 'function') await store.putTenant(orgIds, next, { actor: 'image-scan', source: 'images' });
        else await store.put(next, { actor: 'image-scan', source: 'images' });
        updated++;
        rows.push({ pageId: record.id, url: record.url, state: 'updated', images: extracted.images.length, dropped: extracted.dropped });
      } catch (error) {
        unreadable++;
        rows.push({ pageId: record.id, url: record.url, state: 'write_failed', reason: error.message });
      }
    }

    return {
      state: 'ok',
      websiteId,
      root: root.split(/[\\/]/).filter(Boolean).pop() || null,
      pages: rows.length,
      updated,
      unchanged,
      unreadable,
      images: rows.reduce((sum, row) => sum + (row.images || 0), 0),
      // A per-page list is useful to a human; a 2000-page scan is not something to serialize whole.
      rows: rows.slice(0, 200),
      truncated: rows.length > 200,
      limitation: 'the scan reads the built HTML; it does not edit it. An alt text is fixed in the source markup or in the editor, then re-scanned.',
      generatedAt: new Date().toISOString(),
    };
  }

  /* ----------------------------------------------------------------- api ---- */

  async function api(req, res, url, path, method) {
    const ctx = await authenticate(req);
    const route = ROUTES.find((r) => r.path === '/api/v1/' + path && (r.method === method || (method === 'HEAD' && r.method === 'GET')));
    if (!route) return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'no such endpoint' } });

    if (!ctx) {
      return sendJson(res, 401, { error: { code: 'UNAUTHENTICATED', message: 'login required' } });
    }

    // CSRF for cookie-authenticated mutations, mirroring the JSON API.
    if (ctx.session && !['GET', 'HEAD'].includes(method)) {
      const sent = req.headers['x-csrf-token'] || '';
      if (!sent || sent !== ctx.session.csrf) return sendJson(res, 403, { error: { code: 'CSRF_FAILED', message: 'csrf token missing or wrong' } });
    }

    if (path === 'images/capability') {
      // Describes this server, not a tenant — any authenticated caller may read it.
      return sendJson(res, 200, { capability: await capability(), generatedAt: new Date().toISOString() });
    }

    const websiteId = String(url.searchParams.get('websiteId') || url.searchParams.get('site') || '').trim();
    const scoped = await scope(ctx, websiteId, route.permission);
    if (scoped.error) return sendJson(res, scoped.error.status, { error: { code: scoped.error.code, message: scoped.error.message } });
    const { site } = scoped;

    switch (path) {
      case 'images':
        return sendJson(res, 200, await auditFor(ctx, site, websiteId, url));

      case 'images/file':
        return serveImage(req, res, url, site);

      case 'images/backups':
        return sendJson(res, 200, { websiteId, backupDir: true, rows: listBackups({ backupDir: backupsRoot }) });

      case 'images/scan': {
        if (method !== 'POST') return sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'POST only' } });
        const body = await readBody(req);
        if (body.confirm !== true) {
          return sendJson(res, 400, {
            error: { code: 'ECONFIRM', message: 'scanning writes `images` onto page records; pass confirm: true' },
            preview: { websiteId, note: 'GET /api/v1/images already reports what a scan would find, without writing' },
          });
        }
        const result = await scan(ctx, site, websiteId);
        return sendJson(res, result.state === 'ok' ? 200 : 409, result);
      }

      case 'images/optimise': {
        if (method !== 'POST') return sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'POST only' } });
        const body = await readBody(req);
        const root = rootOf(site);
        if (!root) return sendJson(res, 409, { error: { code: 'ENOROOT', message: 'this website has no filesystem root registered' } });
        const references = await referencesFor(ctx, websiteId, body.src);
        const planned = await planOptimisation({
          root,
          src: body.src,
          format: body.format || 'webp',
          quality: body.quality,
          maxWidth: body.maxWidth,
          limits: DEFAULT_LIMITS,
          references,
        });
        if (!planned.ok) {
          return sendJson(res, planned.state === 'unavailable' ? 503 : 400, {
            state: planned.state,
            refused: planned.refused,
            capability: await capability(),
          });
        }
        // The encoded buffer is deliberately dropped here: a preview is numbers, not a download.
        return sendJson(res, 200, {
          state: 'ok',
          websiteId,
          plan: planned.plan,
          references,
          capability: await capability(),
          write: 'nothing was written — POST /api/v1/images/optimise/apply with confirm: true',
        });
      }

      case 'images/optimise/apply': {
        if (method !== 'POST') return sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'POST only' } });
        const body = await readBody(req);
        const root = rootOf(site);
        if (!root) return sendJson(res, 409, { error: { code: 'ENOROOT', message: 'this website has no filesystem root registered' } });
        const references = await referencesFor(ctx, websiteId, body.src);
        const applied = await applyOptimisation({
          root,
          backupDir: backupsRoot,
          request: { src: body.src, format: body.format || 'webp', quality: body.quality, maxWidth: body.maxWidth, limits: DEFAULT_LIMITS },
          confirm: body.confirm === true,
          confirmShared: body.confirmShared === true,
          overwrite: body.overwrite === true,
          references,
        });
        if (!applied.ok) {
          const status = applied.refused.code === 'ECONFIRM' ? 400
            : applied.refused.code === 'ESHARED' ? 409
              : applied.refused.code === 'ETARGETEXISTS' ? 409
                : applied.refused.code === 'ENOGAIN' ? 409
                  : applied.state === 'unavailable' ? 503 : 400;
          return sendJson(res, status, { state: applied.state, refused: applied.refused });
        }
        return sendJson(res, 200, Object.assign({ websiteId }, applied));
      }

      case 'images/restore': {
        if (method !== 'POST') return sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'POST only' } });
        const body = await readBody(req);
        if (body.confirm !== true) return sendJson(res, 400, { error: { code: 'ECONFIRM', message: 'restoring overwrites the optimised file; pass confirm: true' } });
        const root = rootOf(site);
        if (!root) return sendJson(res, 409, { error: { code: 'ENOROOT', message: 'this website has no filesystem root registered' } });
        const restored = restoreBackup({ backupDir: backupsRoot, id: body.backupId, root });
        if (!restored.ok) return sendJson(res, restored.refused.code === 'ENOBACKUP' ? 404 : 400, { state: restored.state, refused: restored.refused });
        return sendJson(res, 200, Object.assign({ websiteId }, restored));
      }

      default:
        return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'no such endpoint' } });
    }
  }

  /** Which pages reference the same file — the input to the `confirmShared` refusal. */
  async function referencesFor(ctx, websiteId, src) {
    if (!src) return { pages: [], otherPages: [] };
    try {
      const site = identity && typeof identity.getWebsite === 'function' ? await identity.getWebsite(websiteId) : null;
      const root = rootOf(site);
      const audit = buildAudit({
        pages: (await pagesFor(ctx, websiteId)).map(pageInput),
        root,
        baseUrl: baseUrlOf(site),
        limits: DEFAULT_LIMITS,
        limit: 5000,
      });
      const matches = audit.rows.filter((row) => row.src === src || (row.file && row.file.rel === src));
      const pages = [...new Set(matches.map((row) => row.pageUrl))].map((pageUrl) => ({ pageUrl }));
      const otherPages = pages.slice(1);
      return { pages, otherPages, files: matches.length };
    } catch (error) {
      return { pages: [], otherPages: [], error: error.message };
    }
  }

  return {
    routes: ROUTES,
    backupDir: backupsRoot,

    /** Synchronous path test, so the server's dispatch stays one line. */
    owns(pathname) {
      return pathname === '/api/v1/images' || pathname.startsWith('/api/v1/images/');
    },

    async handle(req, res) {
      const url = new URL(req.url, 'http://local');
      const pathname = url.pathname;
      try {
        const path = pathname.replace(/^\/api\/v1\//, '');
        return await api(req, res, url, path, String(req.method || 'GET').toUpperCase());
      } catch (error) {
        const status = error && error.code === 'EVALID' ? 400 : error && error.code === 'ETOOLARGE' ? 413 : 500;
        if (status === 500) console.error('[images]', error && error.message);
        sendJson(res, status, { error: { code: (error && error.code) || 'INTERNAL', message: status === 500 ? 'internal error' : error.message } });
      }
    },
  };
}

export function imageRoutes() {
  return ROUTES.map((route) => ({ method: route.method, path: route.path, permission: route.permission, website: route.website }));
}

export default { createImages, imageRoutes, ROUTES };
