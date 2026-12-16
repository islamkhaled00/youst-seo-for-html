/**
 * M6 adapter contract.
 *
 * Every adapter turns a page identity into the *resolved* metadata produced by the one
 * authoritative resolver (`resolveMetadata` in @rankmadar/store) — no adapter scores, parses
 * or re-resolves anything itself. Adapters differ only in where they hand the result:
 * Next's Metadata API, a `getStaticProps`/`getServerSideProps` payload, or raw HTML.
 *
 * ## Cache policy (documented values, asserted by tests/m6-cache-live.test.mjs)
 *
 * | Limit | Default | Env override | Meaning |
 * |---|---|---|---|
 * | `DEFAULT_TTL_MS` | 60 000 ms (60 s) | `RANKMADAR_CACHE_TTL_MS` | an entry older than the TTL is refetched |
 * | `DEFAULT_MAX_STALE_MS` | 300 000 ms (5 min) | `RANKMADAR_CACHE_MAX_STALE_MS` | during a store outage a cached value may still be served, but never longer than this |
 *
 * Both are read from the environment when the source is constructed; an explicit option wins
 * over the env var. `RANKMADAR_CACHE_TTL_MS` is the name the installer already generates, so
 * generated apps and hand-written ones are configured by the same variable.
 *
 * Invalidation:
 *   • `invalidate(url)` drops one URL — or every URL plus the settings when called with no argument.
 *   • `reload(url)` re-opens the store through `storeFactory` and then invalidates. The JSON
 *     adapter keeps its state in memory, so a revalidation hook that must see another
 *     process's write has to reload; a database adapter only needs the flush.
 *   • The cache is per process. With more than one app instance behind a load balancer an
 *     in-memory flush is invisible to the others, so `invalidationFile` gives them a shared
 *     stamp: when it changes, every instance sharing the file drops its cache on its next
 *     resolve. It is coarse by design (one flush for all URLs) and costs one small file read
 *     per resolve. Without it, an instance refreshes only when it is invalidated itself or
 *     when its TTL expires — which tests/m6-cache-live.test.mjs asserts too.
 */
import fs from 'node:fs';
import { resolveMetadata } from '@rankmadar/store';

export const CONTRACT_VERSION = 1;
export const ADAPTER_NAMES = ['next-app', 'next-pages', 'express', 'static'];
import { envGet } from '@rankmadar/brand';

/** Documented cache limits — see the table above. */
export const DEFAULT_TTL_MS = 60_000;
export const DEFAULT_MAX_STALE_MS = 300_000;
// The names an operator sets. RANKMADAR_* is canonical; YOUST_* is still read (see envMs).
export const CACHE_ENV = { ttlMs: 'RANKMADAR_CACHE_TTL_MS', maxStaleMs: 'RANKMADAR_CACHE_MAX_STALE_MS' };

/** Milliseconds from the environment, falling back to the documented default. */
function envMs(name, fallback) {
  const raw = envGet(name.slice('RANKMADAR_'.length));
  if (raw == null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * A metadata source owns: store access, per-website settings, caching and failure safety.
 * It always answers with a resolved object or `null` — it never throws into a request.
 *
 * @param store       the repository to read (byUrl / get / settingsFor)
 * @param storeFactory optional `async () => store`; `reload()` uses it to re-open the store
 * @param websiteId   the website this source answers for; foreign records are never served
 * @param ttlMs       cache lifetime in ms (default `RANKMADAR_CACHE_TTL_MS`, else 60 000)
 * @param maxStaleMs  how long a cached value may still be served while the store is failing
 * @param invalidationFile optional stamp file that shares invalidations between instances
 */
export function createMetadataSource({
  store,
  storeFactory = null,
  websiteId,
  baseUrl = '',
  ttlMs = envMs(CACHE_ENV.ttlMs, DEFAULT_TTL_MS),
  maxStaleMs = envMs(CACHE_ENV.maxStaleMs, DEFAULT_MAX_STALE_MS),
  maxEntries = 500,
  invalidationFile = null,
  onError = null,
}) {
  if (!store) throw new Error('createMetadataSource: store is required');
  if (!websiteId) throw new Error('createMetadataSource: websiteId is required');
  if (!(Number(ttlMs) >= 0)) throw new Error('createMetadataSource: ttlMs must be a number >= 0, got ' + ttlMs);
  if (!(Number(maxStaleMs) >= 0)) throw new Error('createMetadataSource: maxStaleMs must be a number >= 0, got ' + maxStaleMs);

  let db = store;               // swappable: reload() re-opens it through storeFactory
  const cache = new Map();      // key -> { resolved, at } — bounded by maxEntries (insertion order)
  let settingsCache = null;     // { value, at }
  let generation = 0;           // bumped by every flush: an older in-flight result must not land
  const inflight = new Map();   // key -> { job, generation }
  const now = () => Date.now();
  const log = onError || ((e) => console.error('[rankmadar] metadata source:', e && e.message ? e.message : e));

  /* ---- shared invalidation stamp (other app instances, e.g. behind a load balancer) ---- */
  const readStamp = () => {
    try { return String(fs.readFileSync(invalidationFile, 'utf8')); } catch { return '0'; }
  };
  let stamp = invalidationFile ? readStamp() : null;
  const writeStamp = () => {
    const value = Date.now().toString(36) + '.' + Math.random().toString(36).slice(2);
    try { fs.writeFileSync(invalidationFile, value); stamp = value; }   // our own write is not a foreign one
    catch (e) { log(e); }
  };

  function flush(url) {
    generation++;
    if (!url) { cache.clear(); settingsCache = null; return; }
    const prefix = url + '\u0000';
    for (const k of [...cache.keys()]) if (k === url || k.startsWith(prefix)) cache.delete(k);
  }

  /** Cheap (one small file read), so it can run on every resolve. */
  function checkStamp() {
    const s = readStamp();
    if (s === stamp) return;
    stamp = s;
    flush(null);                // coarse by design: another instance invalidated something
  }

  async function settings() {
    if (settingsCache && now() - settingsCache.at < ttlMs) return settingsCache.value;
    const own = (await db.settingsFor(websiteId)) || {};
    const value = Object.assign({}, own, {
      name: own.name || '',
      baseUrl: own.baseUrl || baseUrl || '',
      sep: own.sep || ' \u2013 ',
    });
    settingsCache = { value, at: now() };
    return value;
  }

  /** The page record for a URL, with tenant scoping when the adapter is given one. */
  async function record(url, orgIds = null) {
    const direct = orgIds && db.byUrlTenant ? await db.byUrlTenant(orgIds, url) : db.byUrl(url);
    if (direct) return direct;
    return orgIds && db.getTenant ? await db.getTenant(orgIds, url) : await db.get(url);
  }

  /**
   * The last good value for a key, bounded by the documented maximum stale age.
   * Serving stale keeps a broken store from taking the page down; the bound keeps deleted
   * or renamed content from being served forever.
   */
  function staleFor(key) {
    const e = cache.get(key);
    if (!e) return null;
    return now() - e.at <= Math.max(ttlMs, maxStaleMs) ? e.resolved : null;
  }

  async function resolve({ url, generated = {} }) {
    if (invalidationFile) checkStamp();
    // The cache key carries the generated fields: the same URL with a different body
    // (an unsaved edit, a rebuild) must not answer with someone else's metadata.
    const key = url + '\u0000' + (generated.title || '') + '\u0000' + (generated.description || '');
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.resolved;
    const flying = inflight.get(key);
    // A job that started before a flush describes the pre-change state: joining it would hand
    // the post-save caller the old value. Only same-generation jobs are shared.
    if (flying && flying.generation === generation) return flying.job;
    const startedAt = generation;
    const entry = { generation: startedAt, job: null };
    entry.job = (async () => {
      const rec = await record(url);
      if (!rec) return null;
      // Defence in depth: an adapter may hand back a row from another website (the JSON store
      // is site-agnostic), and a metadata source must never serve it.
      if (rec.websiteId && rec.websiteId !== websiteId) return null;
      const site = await settings();
      const resolved = resolveMetadata(rec, site, {
        title: generated.title || rec.title || '',
        description: generated.description || '',
        canonical: site.baseUrl ? site.baseUrl.replace(/\/$/, '') + url : null,
        absoluteUrl: site.baseUrl ? site.baseUrl.replace(/\/$/, '') + url : null,
      });
      // A resolution that began before an invalidation must not repopulate the cache with
      // pre-change data: the generation counter is the tie-breaker.
      if (generation === startedAt) {
        cache.set(key, { resolved, at: now() });
        while (cache.size > maxEntries) cache.delete(cache.keys().next().value);   // bounded
      }
      return resolved;
    })()
      .catch((e) => { log(e); return staleFor(key); })   // failure safety: stale (bounded) or nothing
      .finally(() => { if (inflight.get(key) === entry) inflight.delete(key); });
    inflight.set(key, entry);
    return entry.job;
  }

  return {
    contract: CONTRACT_VERSION,
    adapter: 'source',
    websiteId,
    resolve,
    /**
     * Re-open the store (when a factory was given) and invalidate. Returns false when the store
     * cannot be re-opened: an outage must not empty the cache.
     */
    async reload(url = null) {
      if (storeFactory) {
        try { db = await storeFactory(); }
        catch (e) { log(e); return false; }
      }
      if (invalidationFile) writeStamp();
      flush(url);
      return true;
    },
    /** Invalidate one URL, or everything (settings changes must drop page resolutions too). */
    invalidate(url = null) {
      if (invalidationFile) writeStamp();
      flush(url);
    },
    get cachedUrls() { return [...cache.keys()].map((k) => k.split('\u0000')[0]); },
    stats() { return { cached: cache.size, ttlMs: Number(ttlMs), maxStaleMs: Number(maxStaleMs), maxEntries, generation }; },
  };
}

/** Shape every adapter must satisfy — asserted by the tests, not just documented. */
export function assertAdapter(a, name) {
  const need = ['contract', 'adapter', 'resolve', 'invalidate'];
  for (const k of need) if (a == null || !(k in a)) throw new Error((name || 'adapter') + ' is missing ' + k);
  if (a.contract !== CONTRACT_VERSION) throw new Error((name || 'adapter') + ' speaks contract ' + a.contract + ', expected ' + CONTRACT_VERSION);
  if (typeof a.resolve !== 'function') throw new Error((name || 'adapter') + ': resolve must be a function');
  return a;
}
