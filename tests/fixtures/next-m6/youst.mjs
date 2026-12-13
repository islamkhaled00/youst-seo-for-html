import { openStore } from '@youst/store';
import { createMetadataSource } from '@youst/adapters';

let source = null;
/** One store connection per server process — the adapter caches per URL. */
export async function metadataSource() {
  if (source) return source;
  const store = await openStore(process.env.YOUST_STORE);
  source = createMetadataSource({
    store,
    websiteId: process.env.YOUST_WEBSITE || 'site',
    baseUrl: process.env.YOUST_BASE || '',
    ttlMs: 0,
  });
  return source;
}
