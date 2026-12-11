/**
 * @youst/store — open('dir' | 'file.json' | 'file.db' | 'postgres://…')
 * The engine never imports an adapter directly; it asks for a repository.
 */
import path from 'node:path';
import { JsonStore } from './json-store.mjs';
import { SqliteStore } from './sqlite-store.mjs';
import { PostgresStore, PG_DDL } from './postgres-store.mjs';
import { resolveMetadata, renderTemplate, STATES } from './resolve.mjs';
import { SCHEMA_VERSION, ENGINE_VERSION, hashContent, emptyRecord, isStale, pageIdFor } from './schema.mjs';

export { JsonStore, SqliteStore, PostgresStore, PG_DDL };
export { resolveMetadata, renderTemplate, STATES };
export { SCHEMA_VERSION, ENGINE_VERSION, hashContent, emptyRecord, isStale, pageIdFor };
export { DDL } from './postgres.mjs';

/** Choose an adapter from the target string and open it. */
export async function openStore(target = './youst-data', opts = {}) {
  const t = String(target);
  if (/^postgres(ql)?:\/\//i.test(t)) return new PostgresStore(Object.assign({ connectionString: t }, opts)).open();
  if (/\.db$|\.sqlite3?$/i.test(t)) return new SqliteStore(Object.assign({ file: t }, opts)).open();
  if (/\.json$/i.test(t)) return new JsonStore(Object.assign({ file: t }, opts)).open();
  return new JsonStore(Object.assign({ dir: t }, opts)).open();
}

export default { openStore };
