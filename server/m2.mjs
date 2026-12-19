#!/usr/bin/env node
/**
 * RankMadar server (M2): REST API v1 + optional static site, fail-closed config.
 *
 *   NODE_ENV=production RANKMADAR_PUBLIC_URL=https://seo.example \
 *   RANKMADAR_ALLOWED_ORIGINS=https://seo.example RANKMADAR_STORAGE=postgres://… \
 *   node server/m2.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, assertConfig } from './config.mjs';
import { createApi } from './api-v1.mjs';
import { createAdminApi } from './admin.mjs';
import { openIdentity } from '../packages/rankmadar-auth/src/index.mjs';
import { openSqlIdentity } from '../packages/rankmadar-auth/src/sql-identity-repository.mjs';
import { PgRateLimiter } from '../packages/rankmadar-auth/src/pg-rate-limit.mjs';
import { openStore } from '@rankmadar/store';
import { editorHtml, editorAsset } from '@rankmadar/editor';
import { createIntegrations } from './integrations.mjs';
import { createImages } from './images.mjs';
// The same `_redirects` parser/matcher the manager writes against (no second implementation).
import { parseRedirectsText, matchRedirect } from '../packages/rankmadar-integrations/src/redirects.mjs';

export async function startServer({ env = process.env } = {}) {
  const cfg = loadConfig(env);
  const bad = assertConfig(cfg);
  if (bad) {
    console.error(bad.message);
    console.error('الخادم لم يبدأ. صحّح الإعدادات أو شغّل محلياً بدون NODE_ENV=production.');
    process.exit(1);
  }

  const identityDir = path.resolve(cfg.dataDir, 'identity');
  // PostgreSQL identity is authoritative when selected; JSON stays for local dev
  // PostgreSQL mode uses the normalized tables — no authoritative JSON document.
  // The legacy JSONB store stays available for migration only.
  const identity = cfg.identityKind === 'postgres'
    ? await openSqlIdentity(cfg.storage)
    : await openIdentity(identityDir);
  const store = await openStore(cfg.storageKind === 'postgres' ? cfg.storage : path.resolve(cfg.dataDir, 'seo'),
    { ensureSchema: envGet('ENSURECHEMA', env) !== '0' });

  // PostgreSQL mode must not rely on a process-local limiter
  // A superuser or BYPASSRLS role makes every RLS guarantee meaningless.
  if (cfg.identityKind === 'postgres' && typeof identity.health === 'function') {
    const role = await identity.q('SELECT current_user AS u, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user').catch(() => null);
    if (role && role.rows.length) {
      const r0 = role.rows[0];
      if (r0.rolsuper || r0.rolbypassrls) {
        const msg = 'دور القاعدة ' + r0.u + ' هو superuser/BYPASSRLS — RLS غير مُنفَّذ. استخدم rankmadar_runtime.';
        if (cfg.production) { console.error(msg); process.exit(1); }
        console.warn('[warn] ' + msg);
      }
    }
  }

  const limiter = cfg.identityKind === 'postgres' ? await PgRateLimiter.open({ connectionString: cfg.storage }) : null;

  // Plugins are opt-in: no directory means no plugin code runs. A broken plugin in
  // an explicit directory is a startup error, never a silent skip.
  let plugins = null;
  const pluginDirs = String(envGet('PLUGIN_DIRS', env) || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (pluginDirs.length) {
    const { createRegistry, loadPlugin } = await import('../packages/rankmadar-plugin-sdk/src/index.mjs');
    const allow = String(envGet('PLUGIN_PERMISSIONS', env) || '').split(',').map((s) => s.trim()).filter(Boolean);
    plugins = createRegistry({ allowedPermissions: allow.length ? allow : ['metadata.read'] });
    for (const dir of pluginDirs) {
      try { await loadPlugin({ dir: path.resolve(dir), registry: plugins, allow: allow.length ? allow : ['metadata.read'] }); }
      catch (e) { console.error('plugin "' + dir + '" refused: ' + e.message); process.exit(1); }
    }
    console.log('[plugins] loaded ' + plugins.list().length + ' from ' + pluginDirs.length + ' directory(ies)');
  }

  const api = await createApi({ identity, store, config: cfg, limiter, plugins });
  const admin = createAdminApi({ identity, store, config: cfg, limiter });

  // M10 integrations: robots.txt / sitemap.xml / IndexNow key file (public) and
  // /api/v1/integrations/* (deny-by-default). Dispatched before the JSON API owns the path.
  const integrations = createIntegrations({ store, identity, config: cfg, env, dataDir: path.resolve(cfg.dataDir) });

  // M12 image SEO: the audit, the served bytes and local optimisation. Dispatched ahead of the
  // JSON API because it owns its paths, its authentication and its refusals.
  const images = createImages({ store, identity, config: cfg, env, dataDir: path.resolve(cfg.dataDir) });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    if (integrations.owns(url.pathname)) return integrations.handle(req, res);
    if (images.owns(url.pathname)) return images.handle(req, res);
    // Public redirect resolver: applies a website's `_redirects` file with the same matcher the
    // manager edits. Default answer is the redirect itself (301/302 with Location, 410 bare);
    // `?format=json` reports the decision without moving the client, for evidence and tests.
    if (url.pathname === '/__redirects') {
      const websiteId = url.searchParams.get('site') || url.searchParams.get('websiteId') || '';
      const target = url.searchParams.get('path') || '/';
      const siteRec = websiteId ? await identity.getWebsite(websiteId) : null;
      const root = siteRec && siteRec.root ? path.resolve(siteRec.root) : '';
      const file = root ? path.join(root, '_redirects') : '';
      let hit = null;
      if (file && fs.existsSync(file)) {
        try { hit = matchRedirect(parseRedirectsText(fs.readFileSync(file, 'utf8')).rules, target); }
        catch { hit = null; }
      }
      const asJson = url.searchParams.get('format') === 'json';
      if (asJson) {
        res.statusCode = hit ? 200 : 404;
        res.setHeader('content-type', 'application/json; charset=utf-8');
        res.setHeader('cache-control', 'no-store');
        return res.end(JSON.stringify({ websiteId: websiteId || null, path: target, matched: !!hit, status: hit ? hit.status : null, location: hit ? hit.location : null, from: hit ? hit.from : null }));
      }
      if (!hit) {
        res.statusCode = 404;
        res.setHeader('content-type', 'application/json; charset=utf-8');
        return res.end(JSON.stringify({ error: { code: 'NO_REDIRECT', message: 'no rule matches this path for that website' } }));
      }
      res.statusCode = hit.status;
      if (hit.location) res.setHeader('location', hit.location);
      res.setHeader('cache-control', 'no-store');
      res.setHeader('x-rankmadar-redirect', String(hit.status));
      return res.end();
    }
    if (url.pathname.startsWith('/api/v1/')) return api.handle(req, res);
    // M9: central multi-site dashboard — inventory API, bulk analysis and the AR/EN UI.
    if (url.pathname === '/admin' || url.pathname.startsWith('/admin/') || url.pathname.startsWith('/__rankmadar/admin/') || url.pathname.startsWith('/api/admin')) return admin.handle(req, res);
    if (url.pathname === '/healthz') {
      res.statusCode = 200; res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ status: 'ok', uptimeSec: Math.round(process.uptime()) }));
    }
    if (url.pathname === '/readyz') {
      // delegate to the same real probe used by /api/v1/readyz
      req.url = '/api/v1/readyz';
      return api.handle(req, res);
    }
    if (url.pathname === '/editor' || url.pathname === '/editor/') {
      // Standalone editor: the page is public, every byte of data behind it is not.
      const lang = url.searchParams.get('lang') || envGet('EDITOR_LANG', env) || 'ar';
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('x-content-type-options', 'nosniff');
      return res.end(editorHtml({ lang, apiBase: '/api/v1', assetBase: '/__rankmadar/editor' }));
    }
    if (url.pathname.startsWith('/__rankmadar/editor/')) {
      const name = url.pathname.slice('/__rankmadar/editor/'.length);
      try {
        const body = editorAsset(name);
        res.statusCode = 200;
        res.setHeader('content-type', name.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8');
        // revalidate on every load: an upgraded editor must never be served from a
        // stale browser cache (the query string only busts caches, it does not version).
        res.setHeader('cache-control', 'no-cache');
        res.setHeader('x-content-type-options', 'nosniff');
        return res.end(body);
      } catch (e) {
        res.statusCode = 404;
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'no such editor asset' } }));
      }
    }
    if (url.pathname === '/') {
      res.statusCode = 200; res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ service: 'rankmadar', api: '/api/v1', bootstrapped: identity.bootstrapped }));
    }
    res.statusCode = 404; res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'not found' } }));
  });

  await new Promise((resolve) => server.listen(cfg.port, cfg.host, resolve));
  const addr = server.address();
  return { server, api, identity, store, limiter, cfg, integrations, images, url: 'http://' + (addr.address === '::' ? '127.0.0.1' : addr.address) + ':' + addr.port };
}

import { pathToFileURL } from 'node:url';
import { envGet } from '@rankmadar/brand';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().then((s) => {
    console.log('rankmadar listening on', s.url, '· storage', s.cfg.storageKind, '· production', s.cfg.isProd);
    process.on('SIGINT', () => { s.server.close(); s.store.close && s.store.close(); process.exit(0); });
  }).catch((e) => { console.error(e.message); process.exit(1); });
}

export default { startServer };
