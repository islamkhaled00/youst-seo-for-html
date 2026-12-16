/**
 * @rankmadar/store — open('dir' | 'file.json' | 'file.db' | 'postgres://…')
 * The engine never imports an adapter directly; it asks for a repository.
 */
import path from 'node:path';
import { JsonStore } from './json-store.mjs';
import { SqliteStore } from './sqlite-store.mjs';
import { PostgresStore, PG_DDL } from './postgres-store.mjs';
import { resolveMetadata, renderTemplate, STATES } from './resolve.mjs';
import { SCHEMA_VERSION, ENGINE_VERSION, hashContent, emptyRecord, isStale, pageIdFor,
  newWebsiteId, normaliseBaseUrl, websiteSlug, normaliseRoot } from './schema.mjs';
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, PAGE_SORTS, clampPageLimit, normalisePageQuery, pageSortSql } from './base-store.mjs';

export { JsonStore, SqliteStore, PostgresStore, PG_DDL };
export { resolveMetadata, renderTemplate, STATES };
export { SCHEMA_VERSION, ENGINE_VERSION, hashContent, emptyRecord, isStale, pageIdFor };
// Website resolution (the id a scan must write) and the page-selection query shared by the API.
export { newWebsiteId, normaliseBaseUrl, websiteSlug, normaliseRoot };
export { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, PAGE_SORTS, clampPageLimit, normalisePageQuery, pageSortSql };
export { DDL } from './postgres.mjs';

/** Choose an adapter from the target string and open it. */
export async function openStore(target = './rankmadar-data', opts = {}) {
  const t = String(target);
  if (/^postgres(ql)?:\/\//i.test(t)) return new PostgresStore(Object.assign({ connectionString: t }, opts)).open();
  if (/\.db$|\.sqlite3?$/i.test(t)) return new SqliteStore(Object.assign({ file: t }, opts)).open();
  if (/\.json$/i.test(t)) return new JsonStore(Object.assign({ file: t }, opts)).open();
  return new JsonStore(Object.assign({ dir: t }, opts)).open();
}

export default { openStore };
