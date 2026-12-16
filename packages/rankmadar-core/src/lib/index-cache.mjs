/**
 * Index cache — the difference between "13 seconds every time" and "instant".
 *
 * A page's analysis only changes when the file changes, so key it by
 * (mtime, size). The cache lives next to the site data and is safe to delete.
 */
import fs from 'node:fs';
import path from 'node:path';

const FILE = 'rankmadar-data/index-cache.json';
const VERSION = 2; // bump when the stored shape changes

export function loadCache(site) {
  const f = path.join(site, FILE);
  try {
    const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (raw && raw.version === VERSION) return { file: f, data: raw.pages || {}, hits: 0, misses: 0 };
  } catch { /* missing or corrupt — start clean */ }
  return { file: f, data: {}, hits: 0, misses: 0 };
}

export function saveCache(cache) {
  try {
    fs.mkdirSync(path.dirname(cache.file), { recursive: true });
    const out = { version: VERSION, at: new Date().toISOString(), pages: cache.data };
    fs.writeFileSync(cache.file, JSON.stringify(out));
  } catch { /* cache is an optimisation — never fail the audit for it */ }
}

export function keyOf(stat) {
  return stat.mtimeMs.toFixed(0) + ':' + stat.size;
}

export function prune(cache, keepKeys) {
  const keep = new Set(keepKeys);
  for (const k of Object.keys(cache.data)) if (!keep.has(k)) delete cache.data[k];
}

export default { loadCache, saveCache, keyOf, prune };
