#!/usr/bin/env node
/**
 * readiness — the operational answer to "can this installation serve?" that includes the one thing
 * `/api/v1/ready` cannot know from inside a running process: the migration state of the data on disk.
 *
 *   node tools/release/ready.mjs --store .rankmadar/data            # JSON store
 *   node tools/release/ready.mjs --store .rankmadar/data/seo.db     # SQLite store
 *   node tools/release/ready.mjs --store postgres://…           # PostgreSQL
 *   node tools/release/ready.mjs --store … --url http://127.0.0.1:4757
 *
 * Prints one JSON object:
 *   ready                 every probe passed
 *   store.kind            json | sqlite | postgres, decided from the target, not from a label
 *   schema.onDisk         the version recorded by the store
 *   schema.expected       the version this release writes
 *   schema.state          current | needs-upgrade | legacy-shape | empty | corrupted
 *   server                the live `/api/v1/ready` + `/healthz` answers, when --url is given
 *
 * Exit codes: 0 ready, 1 not ready (or unreachable), so a container healthcheck can use it directly.
 * No paths, credentials or row contents are printed — only kinds, versions and counts.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { envGet } from '@rankmadar/brand';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');

function argv(name, dflt = null) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : dflt;
}

function kindOf(target) {
  const t = String(target || '');
  if (/^postgres(ql)?:\/\//i.test(t)) return 'postgres';
  if (/\.sqlite3?$|\.db$/i.test(t)) return 'sqlite';
  return 'json';
}

function jsonPath(target) {
  const t = String(target);
  if (/\.json$/i.test(t)) return path.resolve(t);
  return path.join(path.resolve(t), 'rankmadar-seo.json');
}

async function expectedVersion() {
  const mod = await import(pathToFileURL(path.join(REPO, 'packages', 'rankmadar-store', 'src', 'schema.mjs')).href);
  return mod.SCHEMA_VERSION;
}

async function probeJson(target) {
  const file = jsonPath(target);
  const out = { kind: 'json', target: String(target), file, exists: fs.existsSync(file) };
  if (!out.exists) return Object.assign(out, { state: 'empty', detail: 'the store file does not exist yet — `rankmadar init` creates it' });
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return Object.assign(out, { state: 'corrupted', detail: 'the store file is not JSON: ' + e.message }); }
  const pages = data.pages;
  // A store from before the versioned shape: no schemaVersion and no revision log (pages may be
  // an array in the very oldest export/legacy file).
  const legacyShape = Array.isArray(pages) || (data.schemaVersion === undefined && data.revisions === undefined);
  return Object.assign(out, {
    bytes: fs.statSync(file).size,
    onDisk: data.schemaVersion === undefined ? null : data.schemaVersion,
    pages: Array.isArray(pages) ? pages.length : Object.keys(pages || {}).length,
    revisions: Array.isArray(data.revisions) ? data.revisions.length : 0,
    updatedAt: data.updatedAt || null,
    site: (data.site && data.site.baseUrl) || null,
    legacyShape: !!legacyShape,
  });
}

async function probeSqlite(target) {
  const file = path.resolve(/\.sqlite3?$|\.db$/i.test(String(target)) ? String(target) : path.join(String(target), 'rankmadar-seo.db'));
  const out = { kind: 'sqlite', target: String(target), file, exists: fs.existsSync(file) };
  if (!out.exists) return Object.assign(out, { state: 'empty', detail: 'the database file does not exist yet — `rankmadar init` creates it' });
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); }
  catch (e) { return Object.assign(out, { state: 'unavailable', detail: 'node:sqlite is not available in this Node build: ' + e.message }); }
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
    const meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, JSON.parse(r.value)]));
    const pages = db.prepare('SELECT count(*) AS n FROM pages').get().n;
    const revisions = db.prepare('SELECT count(*) AS n FROM revisions').get().n;
    return Object.assign(out, {
      bytes: fs.statSync(file).size,
      tables,
      onDisk: meta.schemaVersion === undefined ? null : meta.schemaVersion,
      pages,
      revisions,
      site: (meta.site && meta.site.baseUrl) || null,
    });
  } catch (e) {
    return Object.assign(out, { state: 'corrupted', detail: 'the database could not be read: ' + (e.code || e.message) });
  } finally {
    try { if (db) db.close(); } catch { /* read-only handle, nothing to flush */ }
  }
}

async function probePostgres(target) {
  const out = { kind: 'postgres', target: String(target).replace(/\/\/[^@]*@/, '//***@'), exercised: false };
  // Reachability first: a refused socket must never look like a schema problem.
  const net = await import('node:net');
  const reachable = await new Promise((resolve) => {
    let url;
    try { url = new URL(target); } catch { return resolve(false); }
    const socket = net.createConnection({ host: url.hostname, port: Number(url.port || 5432), timeout: 1500 });
    socket.on('connect', () => { socket.destroy(); resolve(true); });
    socket.on('timeout', () => { socket.destroy(); resolve(false); });
    socket.on('error', () => resolve(false));
  });
  if (!reachable) return Object.assign(out, { state: 'unreachable', detail: 'the server did not accept a TCP connection — this probe is CI-bound' });
  try {
    const { PostgresStore } = await import(pathToFileURL(path.join(REPO, 'packages', 'rankmadar-store', 'src', 'index.mjs')).href);
    const store = await new PostgresStore({ connectionString: target }).open();
    const health = await store.health();
    const state = await import(pathToFileURL(path.join(REPO, 'packages', 'rankmadar-store', 'src', 'schema.mjs')).href);
    await store.close();
    return Object.assign(out, { exercised: true, onDisk: state.SCHEMA_VERSION, pages: health.pages, pool: health.pool });
  } catch (e) {
    return Object.assign(out, { state: 'error', detail: e.code || e.message });
  }
}

async function probeServer(base) {
  const url = new URL(String(base));
  // node:http with agent:false — a one-shot socket per probe, so no keep-alive handle can survive
  // the process and turn a clean exit code into a libuv assertion on Windows.
  const get = (p) => new Promise((resolve) => {
    const req = http.request({
      protocol: url.protocol, hostname: url.hostname, port: url.port || 80, path: p, method: 'GET',
      timeout: 3000, agent: false, headers: { accept: 'application/json' },
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; if (body.length > 1e6) req.destroy(); });
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(body); } catch { parsed = null; }
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on('timeout', () => { req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); });
    req.on('error', (e) => resolve({ status: 0, error: e.code || e.message }));
    req.end();
  });
  return { url: url.origin, healthz: await get('/healthz'), ready: await get('/api/v1/ready'), readyz: await get('/readyz') };
}

/* ------------------------------------------------------------------ main */

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = argv('store', envGet('STORE') || envGet('DATA') || './rankmadar-data');
  const url = argv('url');
  const kind = kindOf(target);

  const expected = await expectedVersion();
  const store = kind === 'postgres' ? await probePostgres(target)
    : kind === 'sqlite' ? await probeSqlite(target)
      : await probeJson(target);

  const onDisk = store.onDisk === undefined ? null : store.onDisk;
  let state = store.state || null;
  if (!state) {
    if (onDisk === expected) state = 'current';
    else if (onDisk === null) state = store.legacyShape ? 'legacy-shape' : 'needs-upgrade';
    else state = 'needs-upgrade';
  }
  const migrations = state === 'current'
    ? { pending: 0, note: 'the store records the version this release writes' }
    : state === 'legacy-shape'
      ? { pending: 1, note: 'the store predates the versioned shape — `rankmadar init --from <legacy.json>` migrates it incrementally' }
      : state === 'needs-upgrade'
        ? { pending: 1, note: 'the store records version ' + onDisk + ' but this release writes ' + expected + ' — open it once with the new release to upgrade' }
        : { pending: null, note: 'the store could not be inspected' };

  const server = url ? await probeServer(url) : null;
  const report = {
    ready: (state === 'current') && (!server || (server.ready.status === 200 && server.healthz.status === 200)),
    at: new Date().toISOString(),
    node: process.version,
    store,
    schema: { onDisk, expected, state, migrations: migrations.pending, note: migrations.note },
    server,
  };

  console.log(JSON.stringify(report, null, 2));
  // exitCode, not exit(): a forced exit while an experimental module still holds a handle is what
  // turns a clean readiness answer into a libuv assertion on Windows.
  process.exitCode = report.ready ? 0 : 1;
}

export default { kindOf };
