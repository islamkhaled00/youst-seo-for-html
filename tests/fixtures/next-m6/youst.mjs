import { openStore } from '@youst/store';
import { createMetadataSource } from '@youst/adapters';

/**
 * A fresh source per call.
 *
 * Next bundles API routes and pages separately, so a module-level singleton exists once per
 * bundle: reloading it from a revalidation hook only refreshed the hook's own copy and the page
 * kept rendering stale metadata. Reading through the store each time removes that split.
 * A database adapter makes this a pooled read; the JSON adapter makes it a file read.
 */
export async function metadataSource() {
  const store = await openStore(process.env.YOUST_STORE);
  return createMetadataSource({
    store,
    websiteId: process.env.YOUST_WEBSITE || 'site',
    baseUrl: process.env.YOUST_BASE || '',
    ttlMs: 0,
    onError: (e) => console.error('[youst] ' + e.message),
  });
}

/** Kept for the revalidation hooks: they no longer need a separate reload step. */
export async function reloadSource() {
  return metadataSource();
}
