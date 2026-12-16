#!/usr/bin/env node
/**
 * M6 / cache (LIVE): the metadata cache proved against RUNNING servers.
 *
 * The existing m6-cache suite drives `createMetadataSource` in-process. This one starts a real
 * Express app and a real `next build` + `next start`, writes metadata through the authorized
 * RankMadar API, and asserts what an HTTP client actually receives — so a cache bug that only shows
 * up in a long-lived server (stale HTML, a stale page repopulating an invalidated key, a dead
 * store serving forever) fails here.
 *
 * Integration contract under test (this is how the product is meant to be wired):
 *
 *   editor/API save ──▶ app's own authenticated revalidation hook ──▶ source.reload(path)
 *                                                                            │
 *                                           re-open the store (JSON is in memory) + flush the URL
 *
 * Deriving this from the code, not inventing it: `docs/ADAPTERS.md` and the installer templates
 * both say "after saving metadata in the editor, call POST /api/revalidate"; nothing in
 * server/api-v1.mjs pushes to the app, so invalidation is push from the app's own hook.
 * The store is the JSON adapter, which keeps its state in memory, so the hook must re-open it —
 * `source.reload()` does both. The test servers read through a small wrapper (written below)
 * that re-opens the JSON file when it changes, i.e. the behaviour a database-backed store has;
 * that models "the adapter reads committed writes", which is what a Postgres deployment gets.
 *
 * Documented cache limits (see packages/rankmadar-adapters/src/contract.mjs):
 *   • TTL:            DEFAULT_TTL_MS = 60 000 ms = 60 s, override RANKMADAR_CACHE_TTL_MS
 *   • maximum stale:  DEFAULT_MAX_STALE_MS = 300 000 ms = 5 min, override RANKMADAR_CACHE_MAX_STALE_MS
 * Documentation follow-up (outside this unit's file ownership, so not edited here):
 * docs/ADAPTERS.md does not list either limit yet; the authoritative values are the exported
 * constants in contract.mjs, and the assertions below pin them.
 *
 * Verified while building this suite (recorded because it changes what "Next needs" means):
 * with next 15.5.29 + `transpilePackages`, the app-root `rankmadar.mjs` is ONE module instance per
 * process — the App Router page and the route handler shared it (measured by counting
 * instantiations), so the hook's in-process flush reaches the pages directly. The shared
 * invalidation stamp therefore matters for several app INSTANCES (a load balancer), and that is
 * where it is proven: check [1b], with two servers for one website.
 *
 * The seven cases required of BOTH adapters:
 *   1 save invalidates that page, an unrelated page stays byte-identical
 *   2 a website settings change invalidates that website only (same path on site B untouched)
 *   3 a revision rollback invalidates and serves the restored metadata
 *   4 an entry older than the documented, env-configurable TTL is refetched
 *   5 deleted content stops being served  → BLOCKER for the API path, see note (5) below
 *   6 a store outage serves stale (bounded) and recovers to fresh data
 *   7 an in-flight read that started before a save cannot repopulate the invalidated key
 *
 * NOTE (5) — BLOCKED: the product has no delete operation. `server/api-v1.mjs` exposes no
 * DELETE for a page, and BaseStore (JSON/SQLite) has no `delete`/`remove` method, so "a page is
 * deleted" cannot be performed through the API. The check below therefore *asserts the gap*
 * (DELETE is refused), and then proves the adapter's own contract for a row that is gone:
 * with the row removed from the store (a delete committed by another process / by the database),
 * the adapter stops returning its metadata — immediately on invalidation, and on its own once
 * the TTL expires. What is served instead is the app's untouched HTML (Express) and
 * `{ title: 'Not found' }` (Next App Router) — documented, not invented.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createMetadataSource, DEFAULT_TTL_MS, DEFAULT_MAX_STALE_MS, CACHE_ENV,
} from '@rankmadar/adapters';
import { openStore } from '@rankmadar/store';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { startServer } = await import(pathToFileURL(path.join(root, 'server/m2.mjs')).href);
const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const HAS_NEXT = fs.existsSync(nextBin) && process.env.RANKMADAR_SKIP_NEXT !== '1';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const skip = (name, why) => console.log('–', name, '—', why);
const H = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const titleOf = (html) => (html.match(/<title[^>]*>([^<]*)<\/title>/) || [])[1];
const metaOf = (html, name) => (html.match(new RegExp('<meta name="' + name + '" content="([^"]*)"')) || [])[1];
const canonOf = (html) => (html.match(/<link rel="canonical" href="([^"]*)"/) || [])[1];

const W = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-cache-live-'));
const DATA = path.join(W, 'data');
const SEO = path.join(DATA, 'seo');            // the server keeps the SEO store in data/seo
const STAMP = path.join(W, 'invalidate.stamp');
const BREAK = path.join(W, 'store-down');
const SLOW = path.join(W, 'store-slow-ms');
const EXPRESS_APP = path.join(W, 'express');
const NEXT_APP = path.join(W, 'nextapp');
const SECRET = 'cache-live-' + process.pid;

fs.mkdirSync(SEO, { recursive: true });
fs.mkdirSync(EXPRESS_APP, { recursive: true });
fs.mkdirSync(NEXT_APP, { recursive: true });

/* ---------------------------------------------------------------------------------------
 * A store wrapper both servers share. It behaves like a database: every read sees committed
 * writes (re-opens the JSON file when it changed) and `reopen()` is a real re-open. The two
 * behaviours the outage/in-flight cases need are injectable, so the Express server flips them
 * in-process and the Next app flips them through files (separate bundles cannot share memory).
 * ------------------------------------------------------------------------------------- */
const LIVE_STORE_SRC = `// Test instrumentation: a read-through store with switchable failure/slowdown.
import fs from 'node:fs';
import path from 'node:path';
import { openStore } from '@rankmadar/store';

export async function createLiveStore({ dir, isBroken = () => false, delayMs = () => 0 }) {
  let inner = await openStore(dir);
  let seen = -1;
  const state = { reads: 0, reloads: 0 };
  const mtime = () => { try { return fs.statSync(path.join(dir, 'rankmadar-seo.json')).mtimeMs; } catch { return 0; } };
  async function fresh() {
    const m = mtime();
    if (m !== seen) { inner = await openStore(dir); seen = m; }
    return inner;
  }
  /** A read that fails when the database is down, and that counts every query. */
  async function enter() {
    state.reads++;
    if (isBroken()) throw Object.assign(new Error('store unavailable'), { code: 'ECONNREFUSED' });
  }
  /**
   * Latency AFTER the row was read: the caller holds a value that is already old when the
   * answer is delivered — the shape of the in-flight case (a slow query, not a slow commit).
   */
  async function pause() {
    const ms = Number(delayMs()) || 0;
    if (ms > 0) await new Promise((r) => setTimeout(r, ms));
  }
  return {
    state,
    async reopen() { state.reloads++; inner = await openStore(dir); seen = mtime(); return inner; },
    async byUrl(url) { await enter(); const rec = (await fresh()).byUrl(url); await pause(); return rec; },
    async get(id) { await enter(); const rec = (await fresh()).get(id); await pause(); return rec; },
    async settingsFor(websiteId) { await enter(); const v = await (await fresh()).settingsFor(websiteId); await pause(); return v; },
  };
}
`;

const EXPRESS_SERVER_SRC = `import express from 'express';
import { createMetadataSource, expressMetadata } from '@rankmadar/adapters';
import { createLiveStore } from './rankmadar-live-store.mjs';

const SECRET = process.env.RANKMADAR_REVALIDATE_SECRET;
// The outage and slow-read switches live in this process: one server, one cache.
const ctl = { broken: false, delayMs: 0 };
const db = await createLiveStore({
  dir: process.env.RANKMADAR_STORE,
  isBroken: () => ctl.broken,
  delayMs: () => ctl.delayMs,
});
const source = createMetadataSource({
  store: db,
  // reload() re-opens the store *through the wrapper*, so the instrumentation (and the
  // failure/slowdown switches) stay in front of every read.
  storeFactory: async () => { await db.reopen(); return db; },
  websiteId: process.env.RANKMADAR_WEBSITE,
  baseUrl: process.env.RANKMADAR_BASE,
  // Shared stamp: an instance with this set refreshes when another instance invalidates.
  invalidationFile: process.env.RANKMADAR_INVALIDATION_FILE || null,
  onError: (e) => console.error('[rankmadar] ' + (e && e.message ? e.message : e)),
});

const app = express();
app.use(express.json());
app.use(expressMetadata({ source }));

// The app's own pages. '<title>raw-page' is what is served when the adapter has nothing to say.
const page = (h1) => '<!DOCTYPE html><html lang="en"><head><title>raw-page</title></head><body><h1>' + h1 + '</h1><p>Body copy for this page.</p></body></html>';
app.get('/pricing/', (req, res) => res.send(page('Pricing')));
app.get('/guide/', (req, res) => res.send(page('Guide')));
app.get('/specs/', (req, res) => res.send(page('Specs')));
app.get('/drafts/', (req, res) => res.send(page('Drafts')));
app.get('/temp/', (req, res) => res.send(page('Temp')));
app.get('/m1/', (req, res) => res.send(page('M1')));
app.get('/catalog/', (req, res) => res.send(page('Catalog')));
app.get('/blog/:slug/', (req, res) => res.send(page('Bottles')));

// The authenticated revalidation hook the installer generates (POST /api/revalidate) and the
// test's own instrumentation endpoints.
app.post('/_youst/revalidate', async (req, res) => {
  if (req.get('x-rankmadar-secret') !== SECRET) return res.status(401).json({ error: 'unauthorized' });
  const rel = await source.reload(req.body && req.body.path ? String(req.body.path) : null);
  res.json({ revalidated: rel, path: (req.body && req.body.path) || null, cache: source.stats() });
});
app.get('/_youst/stats', (req, res) => res.json({
  cache: source.stats(), reads: db.state.reads, reloads: db.state.reloads, cachedUrls: source.cachedUrls,
}));
app.post('/_youst/break', (req, res) => { ctl.broken = true; res.json({ broken: true }); });
app.post('/_youst/heal', (req, res) => { ctl.broken = false; res.json({ broken: false }); });
app.post('/_youst/slow', (req, res) => { ctl.delayMs = Number((req.body && req.body.ms) || 0); res.json({ delayMs: ctl.delayMs }); });

const server = app.listen(0, () => console.log('PORT ' + server.address().port));
`;

const NEXT_YOUST_SRC = `import fs from 'node:fs';
import { createMetadataSource } from '@rankmadar/adapters';
import { createLiveStore } from './rankmadar-live-store.mjs';

// ONE source per module instance — verified for next 15.5 with transpilePackages: the page and
// the route handler share this module (one instance per process), so the hook's reload() flushes
// the same cache the pages read. The stamp file stays wired for a deployment that runs the hook
// in a different process from the page; see the multi-instance check on the Express side.
let pending = null;
export async function metadataSource() {
  if (pending) return pending;
  pending = (async () => {
    const db = await createLiveStore({
      dir: process.env.RANKMADAR_STORE,
      isBroken: () => !!process.env.RANKMADAR_BREAK_FLAG && fs.existsSync(process.env.RANKMADAR_BREAK_FLAG),
      delayMs: () => {
        try { return Number(String(fs.readFileSync(process.env.RANKMADAR_SLOW_FILE, 'utf8')).trim()) || 0; } catch { return 0; }
      },
    });
    return createMetadataSource({
      store: db,
      storeFactory: async () => { await db.reopen(); return db; },
      websiteId: process.env.RANKMADAR_WEBSITE,
      baseUrl: process.env.RANKMADAR_BASE,
      invalidationFile: process.env.RANKMADAR_INVALIDATION_FILE || null,
      onError: (e) => console.error('[rankmadar] ' + (e && e.message ? e.message : e)),
    });
  })();
  return pending;
}
`;

const NEXT_LAYOUT = `export const metadata = { title: 'next-live' };
export default function Root({ children }) {
  return (<html lang="en"><body>{children}</body></html>);
}
`;

const NEXT_PAGE = `import { appMetadata } from '@rankmadar/adapters';
import { metadataSource } from '../../../rankmadar.mjs';

export async function generateMetadata(props) {
  const source = await metadataSource();
  return appMetadata({
    source,
    pathFor: (params) => '/product/' + params.slug + '/',
    title: (params) => 'Product ' + params.slug,
  })(props);
}

export default async function Product({ params }) {
  const source = await metadataSource();
  const resolved = await source.resolve({ url: '/product/' + params.slug + '/' });
  return (<main><h1>Product {params.slug}</h1><p>Server-rendered: {resolved ? resolved.title.value : 'none'}.</p></main>);
}
`;

const NEXT_ROUTE = `import { revalidatePath } from 'next/cache';
import { metadataSource } from '../../../rankmadar.mjs';

export async function GET() {
  const source = await metadataSource();
  return Response.json({ cache: source.stats(), cachedUrls: source.cachedUrls });
}

export async function POST(request) {
  const secret = process.env.RANKMADAR_REVALIDATE_SECRET;
  if (!secret || request.headers.get('x-rankmadar-secret') !== secret) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  const body = await request.json().catch(() => ({}));
  const source = await metadataSource();
  const target = body.path ? String(body.path) : null;
  const revalidated = await source.reload(target);
  if (target) revalidatePath(target.replace(/\\/+$/, '') || '/');
  return Response.json({ revalidated, path: target, cache: source.stats() });
}
`;

const NEXT_CONFIG = `export default {
  transpilePackages: ['@rankmadar/adapters', '@rankmadar/store', '@rankmadar/cli', '@rankmadar/core'],
  trailingSlash: true,
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
};
`;

/* ---------------------------------------------------------------- the authorized API ------- */
let api = null;
let cookie = '';
let csrf = '';
const PASS = 'Quartz-Orbit-9n!v';
const apiCall = async (p, { method = 'GET', body } = {}) => {
  const h = {};
  if (cookie) h.cookie = cookie;
  if (csrf && method !== 'GET') h['x-csrf-token'] = csrf;
  if (body !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(api.url + '/api/v1/' + p, {
    method, headers: h, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('rm_sid=')) cookie = kv; }
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
};
const stopApi = async () => {
  if (!api) return;
  try { api.server.close(); if (api.identity.close) await api.identity.close(); if (api.store.close) await api.store.close(); } catch {}
  api = null;
};
const startApi = async () => {
  api = await startServer({ env: { ...process.env, RANKMADAR_DATA: DATA, RANKMADAR_PORT: '0', NODE_ENV: 'test' } });
};

/* ---------------------------------------------------------------- the Express servers ----- */
const startExpress = async (env) => {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(EXPRESS_APP, 'server.mjs')], {
    cwd: EXPRESS_APP,
    env: Object.assign({}, process.env, {
      RANKMADAR_STORE: SEO, RANKMADAR_REVALIDATE_SECRET: SECRET, RANKMADAR_PORT: String(port), NODE_ENV: 'test',
    }, env),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  child.stderr.on('data', (d) => { err += d.toString(); if (process.env.RANKMADAR_DEBUG) process.stderr.write('[express] ' + d); });
  const ready = await new Promise((resolve) => {
    let buf = '';
    child.stdout.on('data', (d) => { buf += d.toString(); const m = buf.match(/PORT (\d+)/); if (m) resolve(Number(m[1])); });
    setTimeout(() => resolve(null), 20000);
  });
  if (!ready) throw new Error('express app did not start: ' + err);
  const base = 'http://127.0.0.1:' + ready;
  // Prove it answers before any assertion depends on it (a child that dies after printing
  // PORT must be reported here, with its stderr, not as an ECONNREFUSED three checks later).
  let live = false;
  for (let i = 0; i < 60 && !live; i++) {
    try { const r = await fetch(base + '/_youst/stats'); live = r.ok; } catch { await sleep(150); }
  }
  if (!live) throw new Error('express app never answered on ' + base + ': ' + err);
  const get = async (u) => {
    const r = await fetch(base + u, { headers: { 'user-agent': 'curl/8.0' } });
    return { status: r.status, body: await r.text() };
  };
  const post = async (u, body) => {
    const r = await fetch(base + u, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-rankmadar-secret': SECRET },
      body: JSON.stringify(body || {}),
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const stats = async () => {
    const r = await get('/_youst/stats');
    return JSON.parse(r.body);
  };
  return {
    port, child, base, get, post, stats,
    revalidate: (target) => post('/_youst/revalidate', target === undefined ? {} : { path: target }),
    stop: () => { try { child.kill('SIGKILL'); } catch {} },
  };
};

/* ---------------------------------------------------------------- the Next server --------- */
const startNext = async (env) => {
  const port = await freePort();
  const child = spawn(process.execPath, [nextBin, 'start', '-p', String(port)], {
    cwd: NEXT_APP,
    env: Object.assign({}, process.env, {
      RANKMADAR_STORE: SEO, RANKMADAR_REVALIDATE_SECRET: SECRET,
      RANKMADAR_INVALIDATION_FILE: STAMP, RANKMADAR_BREAK_FLAG: BREAK, RANKMADAR_SLOW_FILE: SLOW,
      NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'production',
    }, env),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  child.stderr.on('data', (d) => { err += d.toString(); if (process.env.RANKMADAR_DEBUG) process.stderr.write('[next] ' + d); });
  const base = 'http://127.0.0.1:' + port;
  // `next start` needs a moment before it accepts connections: prove it answers here, so a
  // crash is reported with its own stderr rather than as an ECONNREFUSED later.
  let live = false;
  for (let i = 0; i < 240 && !live; i++) {
    try { const r = await fetch(base + '/api/yt/'); live = r.ok; } catch { await sleep(500); }
  }
  if (!live) throw new Error('next did not start on ' + base + ': ' + err);
  const get = async (u) => {
    const r = await fetch(base + u, { headers: { 'user-agent': 'curl/8.0' } });
    return { status: r.status, body: await r.text() };
  };
  const post = async (u, body) => {
    const r = await fetch(base + u, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-rankmadar-secret': SECRET },
      body: JSON.stringify(body || {}),
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  return {
    port, child, base, get, post,
    revalidate: (target) => post('/api/yt/', target === undefined ? {} : { path: target }),
    stats: async () => (await get('/api/yt/')).body,
    /** Regeneration is eventual: poll the served page instead of sampling one instant. */
    waitTitle: async (u, expected, tries = 12) => {
      let last = null;
      for (let i = 0; i < tries; i++) {
        const r = await get(u);
        last = { status: r.status, title: titleOf(r.body), body: r.body };
        if (last.title === expected) return last;
        await sleep(400);
      }
      return last;
    },
    stop: () => { try { child.kill('SIGKILL'); } catch {} },
  };
};

/* ---------------------------------------------------------------- helpers ---------------- */
const settingsOf = (name, baseUrl, sep) => ({
  name, baseUrl, sep,
  templates: { page: { title: '%%title%% %%sep%% %%sitename%%' } },
  defaults: { description: 'Default description for ' + name + '.', robots: 'index,follow' },
});

/** Remove a page from the JSON store the way another process would after committing a delete. */
const deleteRowFromStore = (file, pageId) => {
  const db = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(db.pages && db.pages[pageId], 'seeded page must exist before it can be deleted: ' + pageId);
  delete db.pages[pageId];
  fs.writeFileSync(file, JSON.stringify(db));
  return true;
};
const STORE_FILE = path.join(SEO, 'rankmadar-seo.json');

let A = null, B = null, A2 = null, A3 = null, FAST = null, N1 = null, N2 = null;
let siteA = null, siteB = null, siteC = null;

try {
  /* ==========================================================================================
   * Setup: API + three websites on one store, then two live Express servers and one Next build.
   * ======================================================================================== */
  await ok('setup: owner session, three websites, seeded pages, two live Express servers', async () => {
    await startApi();
    const s = await apiCall('auth/setup', {
      method: 'POST',
      body: { email: 'cache@rankmadar.test', password: PASS, orgName: 'Cache Live', website: { name: 'Site A', baseUrl: 'https://a.test' } },
    });
    assert.ok([201, 400, 409].includes(s.status), JSON.stringify(s.json));
    if (s.status === 201) { csrf = s.json.csrf; siteA = s.json.website.id; }
    const login = await apiCall('auth/login', { method: 'POST', body: { email: 'cache@rankmadar.test', password: PASS } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    csrf = login.json.csrf;
    const sites = await apiCall('websites');
    const names = (sites.json.rows || []).map((w) => w.name);
    siteA = siteA || (sites.json.rows.find((w) => w.name === 'Site A') || {}).id;
    assert.ok(siteA, 'the setup website exists: ' + JSON.stringify(names));
    for (const [name, baseUrl, key] of [['Site B', 'https://b.test', 'B'], ['Site C', 'https://c.test', 'C']]) {
      if (names.includes(name)) continue;
      const w = await apiCall('websites', { method: 'POST', body: { name, baseUrl } });
      assert.equal(w.status, 201, JSON.stringify(w.json));
      if (key === 'B') siteB = w.json.website.id; else siteC = w.json.website.id;
    }
    if (!siteB) siteB = sites.json.rows.find((w) => w.name === 'Site B').id;
    if (!siteC) siteC = sites.json.rows.find((w) => w.name === 'Site C').id;

    // The JSON store lives in the API process; seed it while the API is down, then restart it.
    await stopApi();
    const store = await openStore(SEO);
    await store.putSiteSettings(siteA, settingsOf('Site A', 'https://a.test', ' | '));
    await store.putSiteSettings(siteB, settingsOf('Site B', 'https://b.test', ' :: '));
    await store.putSiteSettings(siteC, settingsOf('Site C', 'https://c.test', ' ~ '));
    const seed = (id, websiteId, url, extra = {}) => store.put(
      Object.assign({ id, websiteId, url, contentType: 'page', slug: url.split('/').filter(Boolean).pop() }, extra), { actor: 'seed' });
    await seed('p_a_price', siteA, '/pricing/');
    await seed('p_a_guide', siteA, '/guide/');
    await seed('p_a_specs', siteA, '/specs/');
    await seed('p_a_drafts', siteA, '/drafts/');
    await seed('p_a_temp', siteA, '/temp/', { title: 'Temp', states: { title: 'override' } });
    await seed('p_a_m1', siteA, '/m1/');
    await seed('p_a_blog', siteA, '/blog/bottles/', { title: 'Bottles', states: { title: 'override' } });
    await seed('p_b_cat', siteB, '/catalog/');
    await seed('p_c_red', siteC, '/product/red/');
    await seed('p_c_green', siteC, '/product/green/');
    await seed('p_c_blue', siteC, '/product/blue/', { title: 'Blue', states: { title: 'override' } });
    await store.close();

    await startApi();
    cookie = ''; csrf = '';
    const again = await apiCall('auth/login', { method: 'POST', body: { email: 'cache@rankmadar.test', password: PASS } });
    assert.equal(again.status, 200, JSON.stringify(again.json));
    csrf = again.json.csrf;

    // Real express@4 in a fresh application directory, and the workspace packages on the path.
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const inst = spawnSync(npm, ['install', 'express@4', '--no-audit', '--no-fund', '--no-save', '--silent'],
      { cwd: EXPRESS_APP, encoding: 'utf8', shell: process.platform === 'win32' });
    assert.equal(inst.status, 0, 'npm install express@4 failed:\n' + (inst.stdout || '') + (inst.stderr || ''));
    fs.symlinkSync(path.join(root, 'node_modules', '@rankmadar'), path.join(EXPRESS_APP, 'node_modules', '@rankmadar'), 'junction');
    fs.writeFileSync(path.join(EXPRESS_APP, 'rankmadar-live-store.mjs'), LIVE_STORE_SRC);
    fs.writeFileSync(path.join(EXPRESS_APP, 'server.mjs'), EXPRESS_SERVER_SRC);

    A = await startExpress({ RANKMADAR_WEBSITE: siteA, RANKMADAR_BASE: 'https://a.test', RANKMADAR_INVALIDATION_FILE: STAMP });
    B = await startExpress({ RANKMADAR_WEBSITE: siteB, RANKMADAR_BASE: 'https://b.test' });
    assert.match((await A.get('/pricing/')).body, /Pricing \| Site A/, 'server A serves its own template');
    assert.match((await B.get('/catalog/')).body, /Catalog :: Site B/, 'server B serves its own template');
  });

  /* ==========================================================================================
   * CASES 1 and 7 — Express
   * ======================================================================================== */
  let priceBefore = null, prodBefore = null;
  await ok('[1] express: a save through the API invalidates that page, and only that page', async () => {
    priceBefore = await A.get('/pricing/');
    prodBefore = await A.get('/blog/bottles/');
    assert.equal(priceBefore.status, 200);
    assert.equal(titleOf(priceBefore.body), 'Pricing | Site A', 'template title from the real resolver: ' + titleOf(priceBefore.body));
    assert.equal(metaOf(priceBefore.body, 'description'), 'Default description for Site A.');
    assert.equal(canonOf(priceBefore.body), 'https://a.test/pricing/');
    assert.equal(titleOf(prodBefore.body), 'Bottles');
    const before = await A.stats();
    assert.ok(before.reads > 0, 'the first read must have reached the store');
    assert.equal(before.cache.ttlMs, DEFAULT_TTL_MS, 'a server started with no TTL env uses the documented 60 s default');

    const put = await apiCall('websites/' + siteA + '/pages/p_a_price', {
      method: 'PUT', body: { title: 'Pricing v2', description: 'Edited in the editor.' },
    });
    assert.equal(put.status, 200, JSON.stringify(put.json));

    // No invalidation yet: the live cache must still answer with the pre-save document. This is
    // the assertion that proves a cache actually exists in the running server.
    const held = await A.get('/pricing/');
    assert.equal(held.body, priceBefore.body, 'the cached document must still be served before revalidation');
    assert.equal((await A.stats()).reads, before.reads, 'a cache hit must not touch the store');

    const rev = await A.revalidate('/pricing/');
    assert.equal(rev.status, 200, JSON.stringify(rev.json));
    assert.equal(rev.json.revalidated, true);

    const after = await A.get('/pricing/');
    assert.equal(titleOf(after.body), 'Pricing v2', 'the revalidated page serves the saved title: ' + titleOf(after.body));
    assert.equal(metaOf(after.body, 'description'), 'Edited in the editor.');
    assert.equal(canonOf(after.body), 'https://a.test/pricing/', 'the canonical is the page URL, not a template string');

    const prodAfter = await A.get('/blog/bottles/');
    assert.equal(prodAfter.body, prodBefore.body, 'an unrelated page must stay byte-identical');
    const mid = await A.stats();
    assert.equal(mid.reads, before.reads + 1, 'only the invalidated URL was re-read, got ' + (mid.reads - before.reads));
    assert.ok(mid.cachedUrls.includes('/blog/bottles/'), 'the unrelated entry is still cached');
    assert.ok(!mid.cachedUrls.includes('/pricing/') || mid.cachedUrls.filter((u) => u === '/pricing/').length === 1,
      'the invalidated URL was replaced, not duplicated');
  });

  await ok('[1b] express: a second app instance refreshes through the shared stamp, a third does not', async () => {
    // Two more instances of the same website, as a load balancer would run them. A2 shares the
    // invalidation stamp with A; A3 does not share anything but the store.
    A2 = await startExpress({ RANKMADAR_WEBSITE: siteA, RANKMADAR_BASE: 'https://a.test', RANKMADAR_INVALIDATION_FILE: STAMP });
    A3 = await startExpress({ RANKMADAR_WEBSITE: siteA, RANKMADAR_BASE: 'https://a.test' });
    assert.equal(titleOf((await A2.get('/m1/')).body), 'M1 | Site A');
    assert.equal(titleOf((await A3.get('/m1/')).body), 'M1 | Site A');

    const put = await apiCall('websites/' + siteA + '/pages/p_a_m1', { method: 'PUT', body: { title: 'M1 v2' } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    assert.equal((await A.revalidate('/m1/')).status, 200);

    assert.equal(titleOf((await A.get('/m1/')).body), 'M1 v2', 'the instance that was told serves the new value');
    assert.equal(titleOf((await A2.get('/m1/')).body), 'M1 v2',
      'an instance sharing the stamp drops its cache on its next resolve');
    // Documented limit, asserted rather than assumed: nothing is shared but the store, so an
    // instance that is neither told nor sharing the stamp keeps its cached copy until the TTL.
    assert.equal(titleOf((await A3.get('/m1/')).body), 'M1 | Site A',
      'an instance that shares nothing keeps its cached copy');
    assert.equal((await A3.revalidate('/m1/')).status, 200);
    assert.equal(titleOf((await A3.get('/m1/')).body), 'M1 v2', 'and serves the new value once it is told');
  });

  await ok('[7] express: a read that started before the save cannot repopulate the invalidated key', async () => {
    await A.post('/_youst/slow', { ms: 700 });
    const inFlight = A.get('/guide/');                       // cold key, slow store read
    await sleep(150);
    const put = await apiCall('websites/' + siteA + '/pages/p_a_guide', { method: 'PUT', body: { title: 'Guide v2' } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    const rev = await A.revalidate('/guide/');               // the save's revalidation lands mid-read
    assert.equal(rev.status, 200);
    await A.post('/_youst/slow', { ms: 0 });                 // the next read is not slow
    const second = A.get('/guide/');                         // issued WHILE the first read is still open
    const first = await inFlight;
    const after = await second;
    assert.equal(titleOf(first.body), 'Guide | Site A', 'the response that began before the save may be the old value: ' + titleOf(first.body));
    assert.equal(titleOf(after.body), 'Guide v2',
      'the post-invalidation read must not be the pre-save value (an in-flight job must not answer it): ' + titleOf(after.body));
    const stats = await A.stats();
    assert.ok(stats.reads >= 3, 'the post-invalidation read went to the store, reads=' + stats.reads);
  });

  /* ==========================================================================================
   * CASE 3 — Express: revision rollback
   * ======================================================================================== */
  await ok('[3] express: a revision rollback invalidates and serves the restored metadata', async () => {
    const served = await A.get('/pricing/');
    assert.equal(titleOf(served.body), 'Pricing v2');
    const hist = await apiCall('websites/' + siteA + '/pages/p_a_price/revisions');
    assert.equal(hist.status, 200, JSON.stringify(hist.json));
    const rows = hist.json.rows || [];
    assert.ok(rows.length >= 2, 'the history holds both versions: ' + rows.length);

    let restored = false;
    for (const rev of [rows[rows.length - 1], rows[0]]) {
      const rb = await apiCall('websites/' + siteA + '/pages/p_a_price/rollback', { method: 'POST', body: { revisionId: rev.id } });
      assert.equal(rb.status, 200, JSON.stringify(rb.json));
      const now = await apiCall('websites/' + siteA + '/pages/p_a_price');
      assert.equal(now.status, 200);
      if (!now.json.record.title) { restored = true; break; }
    }
    assert.ok(restored, 'a rollback must clear the override');

    // Still the pre-rollback document: nothing is invalidated implicitly.
    const stale = await A.get('/pricing/');
    assert.equal(titleOf(stale.body), 'Pricing v2', 'a rollback does not touch the cache by itself');

    assert.equal((await A.revalidate('/pricing/')).status, 200);
    const back = await A.get('/pricing/');
    assert.equal(titleOf(back.body), 'Pricing | Site A', 'the restored metadata is served after invalidation: ' + titleOf(back.body));
    assert.equal(metaOf(back.body, 'description'), 'Default description for Site A.', 'the restored description is served too');
    assert.equal(canonOf(back.body), 'https://a.test/pricing/');
  });

  /* ==========================================================================================
   * CASE 2 — Express: settings change, tenant isolation
   * ======================================================================================== */
  await ok('[2] express: a website settings change invalidates that website only', async () => {
    const specsA = await A.get('/specs/');
    assert.equal(titleOf(specsA.body), 'Specs | Site A', 'the page uses the template: ' + titleOf(specsA.body));
    const catB = await B.get('/catalog/');
    assert.equal(titleOf(catB.body), 'Catalog :: Site B');
    const crossB = await B.get('/pricing/');                  // site A's path, on site B
    assert.equal(titleOf(crossB.body), 'raw-page', 'a website must never serve another website\'s record');
    assert.equal(canonOf(crossB.body), undefined, 'and must not inherit its canonical');
    // A URL this website does not own resolves to null, and a null is not cacheable — so that
    // path is re-read every time. What must not change is the entry for a page it does own.
    const bReads = (await B.stats()).reads;

    const put = await apiCall('websites/' + siteA + '/settings', { method: 'PUT', body: { name: 'Site A v2', sep: ' ~ ' } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    assert.equal((await A.revalidate()).status, 200, 'a settings change flushes the whole source');

    const after = await A.get('/specs/');
    assert.equal(titleOf(after.body), 'Specs ~ Site A v2', 'the new name and separator are served: ' + titleOf(after.body));

    const catAfter = await B.get('/catalog/');
    assert.equal(catAfter.body, catB.body, 'site B\'s page must stay byte-identical');
    assert.equal((await B.stats()).reads, bReads, 'site B\'s own cache entry was not invalidated');
    const crossAfter = await B.get('/pricing/');
    assert.equal(crossAfter.body, crossB.body, 'the same URL path on the second website must not change');

    // …and the other direction: site B's own settings change leaves site A alone.
    const specsHash = H(after.body);
    const putB = await apiCall('websites/' + siteB + '/settings', { method: 'PUT', body: { name: 'Site B v2' } });
    assert.equal(putB.status, 200, JSON.stringify(putB.json));
    assert.equal((await B.revalidate()).status, 200);
    const catB2 = await B.get('/catalog/');
    assert.equal(titleOf(catB2.body), 'Catalog :: Site B v2', 'site B\'s own change applies: ' + titleOf(catB2.body));
    assert.equal(H((await A.get('/specs/')).body), specsHash, 'site A must not change when site B does');
  });

  /* ==========================================================================================
   * CASE 4 — documented TTL, configurable through the environment
   * ======================================================================================== */
  await ok('[4] express: the documented TTL is env-configurable and an older entry is refetched', async () => {
    // The documented values, asserted from the package's own exports.
    assert.equal(DEFAULT_TTL_MS, 60_000, 'documented default TTL is 60 s');
    assert.equal(DEFAULT_MAX_STALE_MS, 300_000, 'documented maximum stale age is 5 min');
    assert.equal(CACHE_ENV.ttlMs, 'RANKMADAR_CACHE_TTL_MS', 'documented TTL env var');
    assert.equal(CACHE_ENV.maxStaleMs, 'RANKMADAR_CACHE_MAX_STALE_MS', 'documented max-stale env var');

    const stub = { byUrl: () => null, get: () => null, settingsFor: () => ({}) };
    assert.equal(createMetadataSource({ store: stub, websiteId: 'x' }).stats().ttlMs, DEFAULT_TTL_MS,
      'with no env var the source uses the documented default');
    const saved = process.env[CACHE_ENV.ttlMs];
    process.env[CACHE_ENV.ttlMs] = '1234';
    assert.equal(createMetadataSource({ store: stub, websiteId: 'x' }).stats().ttlMs, 1234,
      'RANKMADAR_CACHE_TTL_MS configures the TTL');
    process.env[CACHE_ENV.ttlMs] = 'not-a-number';
    assert.equal(createMetadataSource({ store: stub, websiteId: 'x' }).stats().ttlMs, DEFAULT_TTL_MS,
      'a garbage env value falls back to the documented default');
    if (saved === undefined) delete process.env[CACHE_ENV.ttlMs]; else process.env[CACHE_ENV.ttlMs] = saved;

    // A live server started with a short TTL, and the default one, reported by the servers.
    FAST = await startExpress({ RANKMADAR_WEBSITE: siteA, RANKMADAR_BASE: 'https://a.test', RANKMADAR_CACHE_TTL_MS: '400', RANKMADAR_CACHE_MAX_STALE_MS: '900' });
    assert.equal((await FAST.stats()).cache.ttlMs, 400, 'the running server honours RANKMADAR_CACHE_TTL_MS');
    assert.equal((await FAST.stats()).cache.maxStaleMs, 900, 'and RANKMADAR_CACHE_MAX_STALE_MS');
    assert.equal((await A.stats()).cache.ttlMs, DEFAULT_TTL_MS, 'a server without the env var reports the default');
    assert.equal((await A.stats()).cache.maxStaleMs, DEFAULT_MAX_STALE_MS, 'including the documented maximum stale age');

    const warm = await FAST.get('/specs/');
    assert.equal(titleOf(warm.body), 'Specs ~ Site A v2', 'short-TTL server resolves the same metadata');
    const reads0 = (await FAST.stats()).reads;
    const put = await apiCall('websites/' + siteA + '/pages/p_a_specs', { method: 'PUT', body: { title: 'Specs v3' } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    const held = await FAST.get('/specs/');
    assert.equal(titleOf(held.body), 'Specs ~ Site A v2', 'inside the TTL the cached value is served');

    await sleep(600);                                        // > 400 ms: the entry is older than the TTL
    const refreshed = await FAST.get('/specs/');
    assert.equal(titleOf(refreshed.body), 'Specs v3', 'an entry older than the TTL is refetched: ' + titleOf(refreshed.body));
    assert.ok((await FAST.stats()).reads > reads0, 'the refetch went to the store');
  });

  /* ==========================================================================================
   * CASE 6 — Express: outage serves stale (bounded) then recovers
   * ======================================================================================== */
  await ok('[6] express: a store outage serves bounded stale and recovers to fresh data', async () => {
    const warm = await FAST.get('/blog/bottles/');
    assert.equal(titleOf(warm.body), 'Bottles', 'warm read: ' + titleOf(warm.body));
    await FAST.post('/_youst/break', {});
    const hit = await FAST.get('/blog/bottles/');
    assert.equal(hit.status, 200, 'a store outage never takes the page down');
    assert.equal(titleOf(hit.body), 'Bottles', 'the cached document is still served');

    await sleep(600);                                        // past the TTL, inside the stale window
    const stale = await FAST.get('/blog/bottles/');
    assert.equal(stale.status, 200);
    assert.equal(titleOf(stale.body), 'Bottles', 'stale is served while the store is down: ' + titleOf(stale.body));

    const put = await apiCall('websites/' + siteA + '/pages/p_a_blog', { method: 'PUT', body: { title: 'Bottles v2' } });
    assert.equal(put.status, 200, 'the write path is a different process: it still succeeds');
    const duringOutage = await FAST.get('/blog/bottles/');
    assert.equal(titleOf(duringOutage.body), 'Bottles', 'the outage keeps the last good value');

    await FAST.post('/_youst/heal', {});
    const recovered = await FAST.get('/blog/bottles/');
    assert.equal(titleOf(recovered.body), 'Bottles v2', 'once the store answers, the fresh value is served: ' + titleOf(recovered.body));

    // The stale window is bounded: past DEFAULT_MAX_STALE_MS the adapter stops serving the old
    // document and the app's own HTML is served untouched.
    await FAST.post('/_youst/break', {});
    await sleep(1050);                                       // > the 900 ms window this server was given
    const tooStale = await FAST.get('/blog/bottles/');
    assert.equal(tooStale.status, 200, 'still a page, not an error');
    assert.equal(titleOf(tooStale.body), 'raw-page',
      'stale is not served beyond the documented maximum stale age: ' + titleOf(tooStale.body));
    assert.equal(canonOf(tooStale.body), undefined, 'no metadata is invented either');
    await FAST.post('/_youst/heal', {});
    assert.equal(titleOf((await FAST.get('/blog/bottles/')).body), 'Bottles v2', 'and it recovers again after healing');
  });

  /* ==========================================================================================
   * CASE 5 — deleted content
   * ======================================================================================== */
  await ok('[5] express: deleted content stops being served (API delete: BLOCKED, see the note above)', async () => {
    // The gap, asserted rather than assumed: there is no delete operation to call.
    const del = await apiCall('websites/' + siteA + '/pages/p_a_temp', { method: 'DELETE' });
    assert.ok([404, 405].includes(del.status),
      'BLOCKER: the API has no page-delete route, so deletion cannot be driven through the API (got ' + del.status + ')');

    const live = await A.get('/temp/');
    assert.equal(titleOf(live.body), 'Temp', 'the page resolves while it exists: ' + titleOf(live.body));

    // A delete committed elsewhere (another process, or the database): the row is gone.
    deleteRowFromStore(STORE_FILE, 'p_a_temp');
    const held = await A.get('/temp/');
    assert.equal(titleOf(held.body), 'Temp', 'the cached copy survives until it is invalidated or expires');

    assert.equal((await A.revalidate('/temp/')).status, 200);
    const gone = await A.get('/temp/');
    assert.equal(gone.status, 200, 'the app still owns the route');
    assert.equal(titleOf(gone.body), 'raw-page', 'the adapter stops returning metadata and the original HTML is served');
    assert.equal(canonOf(gone.body), undefined);

    // …and the TTL alone is enough: no invalidation, the short-TTL server drops it by itself.
    assert.equal(titleOf((await FAST.get('/drafts/')).body), 'Drafts ~ Site A v2', 'the drafts page resolves first');
    deleteRowFromStore(STORE_FILE, 'p_a_drafts');
    await sleep(600);                                        // > the 400 ms TTL
    const expired = await FAST.get('/drafts/');
    assert.equal(titleOf(expired.body), 'raw-page', 'deleted content is not served past its TTL: ' + titleOf(expired.body));
  });

  /* ==========================================================================================
   * The Next adapter, against `next build` + `next start`
   * ======================================================================================== */
  if (!HAS_NEXT) {
    skip('Next adapter cases', 'next is not installed in this workspace (RANKMADAR_SKIP_NEXT)');
  } else {
    const buildEnv = Object.assign({}, process.env, { NEXT_TELEMETRY_DISABLED: '1' });
    await ok('setup: a real next build of the fixture app', async () => {
      fs.writeFileSync(path.join(NEXT_APP, 'rankmadar-live-store.mjs'), LIVE_STORE_SRC);
      fs.writeFileSync(path.join(NEXT_APP, 'rankmadar.mjs'), NEXT_YOUST_SRC);
      fs.writeFileSync(path.join(NEXT_APP, 'next.config.mjs'), NEXT_CONFIG);
      fs.mkdirSync(path.join(NEXT_APP, 'app', 'product', '[slug]'), { recursive: true });
      fs.mkdirSync(path.join(NEXT_APP, 'app', 'api', 'yt'), { recursive: true });
      fs.writeFileSync(path.join(NEXT_APP, 'app', 'layout.jsx'), NEXT_LAYOUT);
      fs.writeFileSync(path.join(NEXT_APP, 'app', 'product', '[slug]', 'page.jsx'), NEXT_PAGE);
      fs.writeFileSync(path.join(NEXT_APP, 'app', 'api', 'yt', 'route.js'), NEXT_ROUTE);
      fs.writeFileSync(path.join(NEXT_APP, 'package.json'), JSON.stringify({ name: 'rankmadar-cache-live-next', private: true }, null, 2));
      try { fs.symlinkSync(path.join(root, 'node_modules'), path.join(NEXT_APP, 'node_modules'), 'junction'); }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
      const r = spawnSync(process.execPath, [nextBin, 'build', '.'], { cwd: NEXT_APP, env: buildEnv, encoding: 'utf8' });
      if (r.status !== 0) {
        // A temp dir on another drive than the workspace makes webpack fail to resolve next;
        // say so instead of presenting it as a cache failure.
        console.error((r.stdout || '') + (r.stderr || ''));
      }
      assert.equal(r.status, 0, 'next build failed');
      assert.match(r.stdout, /Compiled successfully|✓ Compiled/);
      fs.writeFileSync(STAMP, 'boot');
      N1 = await startNext({ RANKMADAR_WEBSITE: siteC, RANKMADAR_BASE: 'https://c.test' });
      const ready = await N1.waitTitle('/product/red/', 'Product red ~ Site C', 30);
      assert.equal(ready.title, 'Product red ~ Site C', 'the Next app serves resolved metadata: ' + ready.title);
    });

    let blueNext = null;
    await ok('[1] next: a save through the API invalidates that page, and only that page', async () => {
      const red1 = await N1.get('/product/red/');
      assert.equal(titleOf(red1.body), 'Product red ~ Site C');
      blueNext = await N1.get('/product/blue/');
      assert.equal(titleOf(blueNext.body), 'Blue');
      const statsBefore = JSON.parse(await N1.stats());

      const put = await apiCall('websites/' + siteC + '/pages/p_c_red', { method: 'PUT', body: { title: 'Red v2' } });
      assert.equal(put.status, 200, JSON.stringify(put.json));

      const held = await N1.get('/product/red/');
      assert.equal(titleOf(held.body), 'Product red ~ Site C',
        'without revalidation the live page bundle keeps serving the cached resolution: ' + titleOf(held.body));

      const rev = await N1.revalidate('/product/red/');
      assert.equal(rev.status, 200, JSON.stringify(rev.json));
      const after = await N1.waitTitle('/product/red/', 'Red v2');
      assert.equal(after.title, 'Red v2', 'the revalidated page serves the saved title: ' + after.title);
      assert.equal((await N1.get('/product/blue/')).body, blueNext.body, 'the unrelated route stays byte-identical');
      assert.ok(statsBefore.cache, 'the route handler reports a cache');
      assert.equal(statsBefore.cache.ttlMs, DEFAULT_TTL_MS, 'the Next app also uses the documented 60 s default');
    });

    await ok('[2] next: a settings change applies to its own website and not to the other live servers', async () => {
      const green = await N1.get('/product/green/');
      assert.equal(titleOf(green.body), 'Product green ~ Site C', 'template title: ' + titleOf(green.body));
      const catB = await B.get('/catalog/');
      const specsA = await A.get('/specs/');

      const put = await apiCall('websites/' + siteC + '/settings', { method: 'PUT', body: { name: 'Site C v2', sep: ' - ' } });
      assert.equal(put.status, 200, JSON.stringify(put.json));
      assert.equal((await N1.revalidate()).status, 200);

      const after = await N1.waitTitle('/product/green/', 'Product green - Site C v2');
      assert.equal(after.title, 'Product green - Site C v2', 'the new template values are served: ' + after.title);
      assert.equal((await B.get('/catalog/')).body, catB.body, 'the Express site B is untouched');
      assert.equal((await A.get('/specs/')).body, specsA.body, 'the Express site A is untouched');
    });

    await ok('[3] next: a revision rollback invalidates and serves the restored metadata', async () => {
      assert.equal(titleOf((await N1.get('/product/red/')).body), 'Red v2');
      const hist = await apiCall('websites/' + siteC + '/pages/p_c_red/revisions');
      assert.equal(hist.status, 200, JSON.stringify(hist.json));
      const rows = hist.json.rows || [];
      assert.ok(rows.length >= 2, 'history: ' + rows.length);
      let restored = false;
      for (const rev of [rows[rows.length - 1], rows[0]]) {
        const rb = await apiCall('websites/' + siteC + '/pages/p_c_red/rollback', { method: 'POST', body: { revisionId: rev.id } });
        assert.equal(rb.status, 200, JSON.stringify(rb.json));
        const now = await apiCall('websites/' + siteC + '/pages/p_c_red');
        if (!now.json.record.title) { restored = true; break; }
      }
      assert.ok(restored, 'a rollback must clear the override');
      const stale = await N1.get('/product/red/');
      assert.equal(titleOf(stale.body), 'Red v2', 'the rollback alone does not change the served page');
      assert.equal((await N1.revalidate('/product/red/')).status, 200);
      const back = await N1.waitTitle('/product/red/', 'Product red - Site C v2');
      assert.equal(back.title, 'Product red - Site C v2', 'the restored template metadata is served: ' + back.title);
    });

    await ok('[4] next: a short TTL from the environment refetches without any invalidation', async () => {
      N1.stop();
      N2 = await startNext({ RANKMADAR_WEBSITE: siteC, RANKMADAR_BASE: 'https://c.test', RANKMADAR_CACHE_TTL_MS: '800' });
      const stats = JSON.parse(await N2.stats());
      assert.equal(stats.cache.ttlMs, 800, 'the Next server honours RANKMADAR_CACHE_TTL_MS');
      const warm = await N2.waitTitle('/product/green/', 'Product green - Site C v2', 20);
      assert.equal(warm.title, 'Product green - Site C v2');
      const put = await apiCall('websites/' + siteC + '/pages/p_c_green', { method: 'PUT', body: { title: 'Green v2' } });
      assert.equal(put.status, 200, JSON.stringify(put.json));
      assert.equal(titleOf((await N2.get('/product/green/')).body), 'Product green - Site C v2', 'inside the TTL the cache answers');
      await sleep(1000);
      const fresh = await N2.waitTitle('/product/green/', 'Green v2', 6);
      assert.equal(fresh.title, 'Green v2', 'an entry older than the TTL is refetched: ' + fresh.title);
    });

    await ok('[5] next: deleted content stops being served (App Router reports not-found metadata)', async () => {
      const live = await N2.get('/product/blue/');
      assert.equal(titleOf(live.body), 'Blue', 'resolves while it exists: ' + titleOf(live.body));
      deleteRowFromStore(STORE_FILE, 'p_c_blue');
      assert.equal((await N2.revalidate('/product/blue/')).status, 200);
      const gone = await N2.waitTitle('/product/blue/', 'Not found', 10);
      assert.equal(gone.title, 'Not found',
        'with the row gone the App Router adapter returns its documented not-found metadata: ' + gone.title);
    });

    await ok('[7] next: a read that started before the save cannot repopulate the invalidated key', async () => {
      // Cold key + slow store read on the live server.
      assert.equal((await N2.revalidate('/product/green/')).status, 200);
      fs.writeFileSync(SLOW, '800');
      const inFlight = N2.get('/product/green/');
      await sleep(200);
      const put = await apiCall('websites/' + siteC + '/pages/p_c_green', { method: 'PUT', body: { title: 'Green v3' } });
      assert.equal(put.status, 200, JSON.stringify(put.json));
      assert.equal((await N2.revalidate('/product/green/')).status, 200);
      fs.writeFileSync(SLOW, '0');
      const second = N2.get('/product/green/');              // issued while the first read is still open
      const first = await inFlight;
      const after = await second;
      assert.equal(titleOf(first.body), 'Green v2', 'the in-flight response may be the old value: ' + titleOf(first.body));
      assert.equal(titleOf(after.body), 'Green v3',
        'the post-invalidation read must not be the pre-save value: ' + titleOf(after.body));
    });

    await ok('[6] next: a store outage serves stale and recovers to fresh data', async () => {
      const warm = await N2.waitTitle('/product/red/', 'Product red - Site C v2', 10);
      assert.equal(warm.title, 'Product red - Site C v2', 'warm read on the short-TTL server: ' + warm.title);
      fs.writeFileSync(BREAK, 'down');
      const cached = await N2.get('/product/red/');
      assert.equal(cached.status, 200, 'a store outage never takes the page down');
      assert.equal(titleOf(cached.body), 'Product red - Site C v2', 'the cached resolution is still served');

      await sleep(1100);                                      // past the 800 ms TTL, inside the stale window
      const stale = await N2.get('/product/red/');
      assert.equal(stale.status, 200);
      assert.equal(titleOf(stale.body), 'Product red - Site C v2', 'stale is served while the store is down: ' + titleOf(stale.body));

      const put = await apiCall('websites/' + siteC + '/pages/p_c_red', { method: 'PUT', body: { title: 'Red after outage' } });
      assert.equal(put.status, 200, JSON.stringify(put.json));
      assert.equal(titleOf((await N2.get('/product/red/')).body), 'Product red - Site C v2', 'the outage keeps the last good value');

      fs.rmSync(BREAK, { force: true });
      const recovered = await N2.waitTitle('/product/red/', 'Red after outage', 10);
      assert.equal(recovered.title, 'Red after outage', 'once the store answers, the fresh value is served: ' + recovered.title);
    });
  }
} finally {
  for (const s of [A, A2, A3, B, FAST, N1, N2]) if (s) s.stop();
  await stopApi();
  if (process.env.RANKMADAR_KEEP_W === '1') console.error('kept workspace: ' + W);
  else fs.rmSync(W, { recursive: true, force: true });
}
console.log('\nALL ' + n + ' LIVE CACHE CHECKS PASSED');
