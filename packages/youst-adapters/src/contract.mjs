/**
 * M6 adapter contract.
 *
 * Every adapter turns a page identity into the *resolved* metadata produced by the one
 * authoritative resolver (`resolveMetadata` in @youst/store) — no adapter scores, parses
 * or re-resolves anything itself. Adapters differ only in where they hand the result:
 * Next's Metadata API, a `getStaticProps`/`getServerSideProps` payload, or raw HTML.
 */
import { resolveMetadata } from '@youst/store';

export const CONTRACT_VERSION = 1;
export const ADAPTER_NAMES = ['next-app', 'next-pages', 'express', 'static'];

/**
 * A metadata source owns: store access, per-website settings, caching and failure safety.
 * It always answers with a resolved object or `null` — it never throws into a request.
 */
export function createMetadataSource({ store, websiteId, baseUrl = '', ttlMs = 60_000, maxEntries = 500, onError = null }) {
  if (!store) throw new Error('createMetadataSource: store is required');
  if (!websiteId) throw new Error('createMetadataSource: websiteId is required');

  const cache = new Map();      // key -> { resolved, at } — bounded by maxEntries (insertion order)
  let settingsCache = null;     // { value, at }
  let generation = 0;           // bumped by invalidate(): an older in-flight result must not land
  const inflight = new Map();
  const now = () => Date.now();
  const log = onError || ((e) => console.error('[youst] metadata source:', e && e.message ? e.message : e));

  async function settings() {
    if (settingsCache && now() - settingsCache.at < ttlMs) return settingsCache.value;
    const own = (await store.settingsFor(websiteId)) || {};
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
    const direct = orgIds && store.byUrlTenant ? await store.byUrlTenant(orgIds, url) : store.byUrl(url);
    if (direct) return direct;
    return orgIds && store.getTenant ? await store.getTenant(orgIds, url) : await store.get(url);
  }

  async function resolve({ url, generated = {} }) {
    // The cache key carries the generated fields: the same URL with a different body
    // (an unsaved edit, a rebuild) must not answer with someone else's metadata.
    const key = url + '\u0000' + (generated.title || '') + '\u0000' + (generated.description || '');
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.resolved;
    if (inflight.has(key)) return inflight.get(key);          // single-flight: one resolve per URL
    const startedAt = generation;
    const job = (async () => {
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
      .catch((e) => { log(e); return hit ? hit.resolved : null; })   // failure safety: serve stale or nothing
      .finally(() => inflight.delete(key));
    inflight.set(key, job);
    return job;
  }

  return {
    contract: CONTRACT_VERSION,
    adapter: 'source',
    websiteId,
    resolve,
    /** Invalidate one URL, or everything (settings changes must drop page resolutions too). */
    invalidate(url = null) {
      generation++;
      if (!url) { cache.clear(); settingsCache = null; return; }
      const prefix = url + '\u0000';
      for (const k of [...cache.keys()]) if (k === url || k.startsWith(prefix)) cache.delete(k);
    },
    get cachedUrls() { return [...cache.keys()].map((k) => k.split('\u0000')[0]); },
    stats() { return { cached: cache.size, ttlMs, maxEntries, generation }; },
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
