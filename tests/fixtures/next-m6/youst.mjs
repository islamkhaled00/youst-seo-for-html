import { openStore } from '@youst/store';
import { createMetadataSource } from '@youst/adapters';

let source = null;

/** Rebuild the source from disk. The JSON store holds state in memory, so a reload is how a
 *  change made by another process (the Youst API) becomes visible. */
export async function reloadSource() {
  const store = await openStore(process.env.YOUST_STORE);
  source = createMetadataSource({
    store,
    websiteId: process.env.YOUST_WEBSITE || 'site',
    baseUrl: process.env.YOUST_BASE || '',
    ttlMs: 0,
    onError: (e) => console.error('[youst] ' + e.message),
  });
  return source;
}

export async function metadataSource() {
  if (!source) await reloadSource();
  return source;
}
