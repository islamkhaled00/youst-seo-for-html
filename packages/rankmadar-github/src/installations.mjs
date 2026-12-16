/**
 * Tenant-scoped installation records, stored through the EXISTING store abstraction.
 *
 * No new database is introduced: the collection rides the adapter the SEO store already
 * uses —
 *
 *   JsonStore      → one more document in the same data directory (`rankmadar-github.json`)
 *   SqliteStore    → two more tables in the same SQLite file, on the same open handle
 *   PostgresStore  → two tables created by `src/migrations.mjs`, read/written through
 *                    `store.withTenant()` so RLS filters them like every other tenant table
 *   (no store)     → in-memory, for unit use only
 *
 * The table/collection is *additive*: the SEO store never reads it, so no existing
 * behaviour changes and no migration of existing rows is needed.
 *
 * A record is the tenant's claim on an installation:
 *   { installationId, orgId, accountLogin, accountType, repositorySelection,
 *     repositories[], suspendedAt, createdAt, updatedAt, source }
 * `orgId` is null between the webhook that announces an installation and the claim that
 * binds it to a tenant — an installation is never silently assigned to somebody.
 */
import fs from 'node:fs';
import path from 'node:path';

const COLLECTION = 'youst_github_installations';
const DELIVERIES = 'youst_github_deliveries';
export const DEDUPE_TTL_MS = 24 * 3600_000;      // a delivery id is replay-proof for a day
export const DEDUPE_MAX = 1000;                  // bounded: the oldest ids are dropped first

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

/** Digits only: GitHub installation ids are numeric, and a string comparison would allow "01". */
export function canonicalInstallationId(value) {
  const s = String(value == null ? '' : value).trim();
  if (!/^[0-9]{1,20}$/.test(s)) throw fail('EInvalid', 'installation id must be numeric');
  return s;
}

/** The public shape of an installation — never contains a token, a JWT or a key. */
export function describeInstallation(rec) {
  if (!rec) return null;
  return {
    installationId: rec.installationId,
    orgId: rec.orgId || null,
    accountLogin: rec.accountLogin,
    accountType: rec.accountType || null,
    repositorySelection: rec.repositorySelection || null,
    repositories: (rec.repositories || []).map((r) => ({ id: r.id, fullName: r.fullName, private: !!r.private })),
    repositoryCount: (rec.repositories || []).length,
    suspended: !!rec.suspendedAt,
    suspendedAt: rec.suspendedAt || null,
    claimed: !!rec.orgId,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    source: rec.source || null,
  };
}

/** Map a webhook `installation` object onto our record (without touching orgId). */
export function fromGithubInstallation(inst, { now = Date.now(), source = 'webhook' } = {}) {
  if (!inst || inst.id == null) throw fail('EInvalid', 'installation payload has no id');
  const repos = Array.isArray(inst.repositories) ? inst.repositories : [];
  return {
    installationId: canonicalInstallationId(inst.id),
    accountLogin: (inst.account && (inst.account.login || inst.account.slug)) || inst.account_login || null,
    accountType: (inst.account && inst.account.type) || inst.account_type || null,
    repositorySelection: inst.repository_selection || null,
    repositories: repos.map((r) => ({ id: r.id != null ? String(r.id) : null, fullName: r.full_name || r.name || null, private: !!r.private })),
    suspendedAt: inst.suspended_at || null,
    updatedAt: new Date(now).toISOString(),
    source,
  };
}

/** Map one repository object from a webhook (`repositories` / `installation_repositories`). */
export function fromGithubRepository(r) {
  return { id: r && r.id != null ? String(r.id) : null, fullName: (r && (r.full_name || r.name)) || null, private: !!(r && r.private) };
}

export class InstallationRepository {
  /**
   * @param {object} collection   { kind, listForOrgs, listPending, get, save, remove, claim, noteDelivery, close }
   */
  constructor(collection, { clock = () => Date.now(), dedupeTtlMs = DEDUPE_TTL_MS, dedupeMax = DEDUPE_MAX } = {}) {
    this.collection = collection;
    this.kind = collection.kind;
    this.clock = clock;
    this.dedupeTtlMs = dedupeTtlMs;
    this.dedupeMax = dedupeMax;
  }

  /** Installations belonging to the caller's organizations. Empty scope → empty list, never "all". */
  async listForOrgs(orgIds) {
    const ids = (orgIds || []).filter((x) => typeof x === 'string' && x);
    if (!ids.length) return [];
    return (await this.collection.listForOrgs(ids)).map((r) => r);
  }

  /** Installations that nobody has claimed yet (offered to the first tenant that proves ownership). */
  async listPending() { return this.collection.listPending(); }

  /** System lookup by installation id — used by the webhook, which has no tenant context. */
  async findByInstallationId(id) { return this.collection.get(canonicalInstallationId(id)); }

  /**
   * Insert or update an installation (idempotent). Keeps an existing orgId: a webhook may never
   * move an installation from one tenant to another.
   */
  async save(record) {
    const id = canonicalInstallationId(record.installationId);
    const existing = await this.findByInstallationId(id);
    const now = new Date(this.clock()).toISOString();
    const next = {
      ...(existing || {}),
      ...record,
      installationId: id,
      orgId: existing ? (existing.orgId || null) : (record.orgId || null),
      createdAt: (existing && existing.createdAt) || record.createdAt || now,
      updatedAt: now,
    };
    await this.collection.save(next);
    return next;
  }

  async remove(id) { await this.collection.remove(canonicalInstallationId(id)); return true; }

  /** Suspend/unsuspend without losing the tenant claim. */
  async setSuspended(id, suspendedAt) {
    const rec = await this.findByInstallationId(id);
    if (!rec) return null;
    const next = { ...rec, suspendedAt: suspendedAt || null, updatedAt: new Date(this.clock()).toISOString() };
    await this.collection.save(next);
    return next;
  }

  /** Add repositories to the granted set (idempotent by full name). */
  async addRepositories(id, repos) {
    const rec = await this.findByInstallationId(id);
    if (!rec) return null;
    const map = new Map((rec.repositories || []).map((r) => [r.fullName, r]));
    for (const r of repos) if (r && r.fullName) map.set(r.fullName, { id: r.id != null ? String(r.id) : (map.get(r.fullName) || {}).id || null, fullName: r.fullName, private: !!r.private });
    const next = { ...rec, repositorySelection: 'selected', repositories: [...map.values()], updatedAt: new Date(this.clock()).toISOString() };
    await this.collection.save(next);
    return next;
  }

  /** Remove repositories from the granted set (idempotent). */
  async removeRepositories(id, repos) {
    const rec = await this.findByInstallationId(id);
    if (!rec) return null;
    const drop = new Set(repos.map((r) => r && r.fullName).filter(Boolean));
    const next = { ...rec, repositories: (rec.repositories || []).filter((r) => !drop.has(r.fullName)), updatedAt: new Date(this.clock()).toISOString() };
    await this.collection.save(next);
    return next;
  }

  /**
   * Bind an unclaimed installation to one organization. Claiming twice by the same org is a
   * no-op; claiming somebody else's installation is a conflict, never a silent steal.
   */
  async claim(id, orgId) {
    const installationId = canonicalInstallationId(id);
    if (!orgId) throw fail('EInvalid', 'orgId is required');
    const rec = await this.findByInstallationId(installationId);
    if (!rec) throw fail('ENotFound', 'installation not found');
    if (rec.orgId && rec.orgId !== orgId) throw fail('EConflict', 'installation already belongs to another organization');
    if (rec.orgId === orgId) return rec;
    const next = { ...rec, orgId, claimedAt: new Date(this.clock()).toISOString(), updatedAt: new Date(this.clock()).toISOString() };
    await this.collection.save(next);
    return next;
  }

  /**
   * Record a webhook delivery id. Returns `{ fresh: true }` the first time and
   * `{ fresh: false }` for a replay, so the caller performs no work twice.
   * Bounded: at most `dedupeMax` ids, no older than the TTL.
   */
  async noteDelivery(deliveryId, at = null) {
    if (!deliveryId || typeof deliveryId !== 'string') throw fail('EInvalid', 'delivery id is required');
    const now = at == null ? this.clock() : Number(at);
    const fresh = await this.collection.noteDelivery(deliveryId, now, { ttlMs: this.dedupeTtlMs, max: this.dedupeMax });
    return { fresh: fresh !== false, deliveryId };
  }

  /** Whether a delivery id was already processed (diagnostics/tests; noteDelivery is the gate). */
  async seenDelivery(deliveryId, at = null) {
    return !(await this.noteDelivery(deliveryId, at)).fresh;
  }

  async close() { if (this.collection.close) await this.collection.close(); }
}

/* ------------------------------------------------------------------ adapters ---- */

export class MemoryCollection {
  constructor({ clock = () => Date.now() } = {}) {
    this.kind = 'memory';
    this.clock = clock;
    this.records = new Map();
    this.deliveries = new Map();
  }
  async listForOrgs(ids) { return [...this.records.values()].filter((r) => r.orgId && ids.includes(r.orgId)).map(clone); }
  async listPending() { return [...this.records.values()].filter((r) => !r.orgId).map(clone); }
  async get(id) { const r = this.records.get(String(id)); return r ? clone(r) : null; }
  async save(rec) { this.records.set(String(rec.installationId), clone(rec)); }
  async remove(id) { this.records.delete(String(id)); }
  async noteDelivery(id, at, { ttlMs, max }) { return pruneAndInsert(this.deliveries, id, at, ttlMs, max); }
  async close() {}
}

export class JsonCollection {
  /** @param {{file:string}} o path of the collection document (same directory as the store) */
  constructor({ file, clock = () => Date.now() } = {}) {
    if (!file) throw fail('EConfig', 'JsonCollection needs a file');
    this.kind = 'json';
    this.file = file;
    this.clock = clock;
    this.doc = null;
  }
  _read() {
    if (this.doc) return this.doc;
    let parsed = null;
    try {
      if (fs.existsSync(this.file)) parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch { parsed = null; }
    this.doc = {
      version: 1,
      installations: (parsed && parsed.installations) || {},
      // a Map in memory (so the same bounded-pruning helper works for every adapter),
      // a plain object on disk
      deliveries: new Map(Object.entries((parsed && parsed.deliveries) || {})),
    };
    return this.doc;
  }
  _write() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp-' + process.pid;
    const doc = this._read();
    fs.writeFileSync(tmp, JSON.stringify({ version: doc.version, installations: doc.installations, deliveries: Object.fromEntries(doc.deliveries) }));
    fs.renameSync(tmp, this.file);      // atomic on the same volume, like JsonStore
  }
  async listForOrgs(ids) { return Object.values(this._read().installations).filter((r) => r.orgId && ids.includes(r.orgId)).map(clone); }
  async listPending() { return Object.values(this._read().installations).filter((r) => !r.orgId).map(clone); }
  async get(id) { const r = this._read().installations[String(id)]; return r ? clone(r) : null; }
  async save(rec) { this._read().installations[String(rec.installationId)] = clone(rec); this._write(); }
  async remove(id) { const d = this._read(); delete d.installations[String(id)]; this._write(); }
  async noteDelivery(id, at, { ttlMs, max }) { const fresh = pruneAndInsert(this._read().deliveries, id, at, ttlMs, max); if (fresh) this._write(); return fresh; }
  async close() {}
}

export class SqliteCollection {
  /** @param {{db:DatabaseSync, clock?:Function}} o an already-open handle (the SEO store's own db) */
  constructor({ db, clock = () => Date.now() } = {}) {
    if (!db) throw fail('EConfig', 'SqliteCollection needs an open node:sqlite DatabaseSync');
    this.kind = 'sqlite';
    this.db = db;
    this.clock = clock;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ${COLLECTION} (installation_id TEXT PRIMARY KEY, org_id TEXT, json TEXT NOT NULL, updated_at TEXT);
      CREATE TABLE IF NOT EXISTS ${DELIVERIES} (delivery_id TEXT PRIMARY KEY, at INTEGER NOT NULL);
    `);
  }
  async listForOrgs(ids) {
    const q = 'SELECT json FROM ' + COLLECTION + ' WHERE org_id IN (' + ids.map(() => '?').join(',') + ')';
    return this.db.prepare(q).all(...ids).map((r) => JSON.parse(r.json));
  }
  async listPending() { return this.db.prepare('SELECT json FROM ' + COLLECTION + ' WHERE org_id IS NULL').all().map((r) => JSON.parse(r.json)); }
  async get(id) { const r = this.db.prepare('SELECT json FROM ' + COLLECTION + ' WHERE installation_id = ?').get(String(id)); return r ? JSON.parse(r.json) : null; }
  async save(rec) {
    this.db.prepare('INSERT INTO ' + COLLECTION + ' (installation_id, org_id, json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(installation_id) DO UPDATE SET org_id=excluded.org_id, json=excluded.json, updated_at=excluded.updated_at')
      .run(String(rec.installationId), rec.orgId || null, JSON.stringify(rec), rec.updatedAt || new Date(this.clock()).toISOString());
  }
  async remove(id) { this.db.prepare('DELETE FROM ' + COLLECTION + ' WHERE installation_id = ?').run(String(id)); }
  async noteDelivery(id, at, { ttlMs, max }) {
    const cutoff = Number(at) - ttlMs;
    this.db.prepare('DELETE FROM ' + DELIVERIES + ' WHERE at < ?').run(cutoff);
    this.db.prepare('DELETE FROM ' + DELIVERIES + ' WHERE delivery_id IN (SELECT delivery_id FROM ' + DELIVERIES + ' ORDER BY at DESC LIMIT -1 OFFSET ?)').run(max);
    const ins = this.db.prepare('INSERT INTO ' + DELIVERIES + ' (delivery_id, at) VALUES (?, ?) ON CONFLICT(delivery_id) DO NOTHING').run(String(id), Number(at));
    return ins.changes > 0;
  }
  async close() {}
}

export class PostgresCollection {
  /**
   * @param {{store:object, clock?:Function}} o the open PostgresStore: `withTenant()` for tenant
   *        reads and its pool for the App-level (webhook) path.
   */
  constructor({ store, clock = () => Date.now() } = {}) {
    if (!store || typeof store.withTenant !== 'function') throw fail('EConfig', 'PostgresCollection needs an open PostgresStore');
    this.kind = 'postgres';
    this.store = store;
    this.clock = clock;
  }
  async _pool() {
    if (this.store.pool) return this.store.pool;
    if (typeof this.store._pg === 'function') return this.store._pg();
    throw fail('EConfig', 'the Postgres store has no pool');
  }
  async listForOrgs(ids) {
    return this.store.withTenant(ids, async (c) => {
      const r = await c.query('SELECT record FROM ' + COLLECTION + ' WHERE org_id = ANY($1::text[])', [ids]);
      return r.rows.map((x) => x.record);
    });
  }
  async listPending() {
    const r = await (await this._pool()).query('SELECT * FROM youst_github_pending_installations()');
    return r.rows.map((x) => x.record);
  }
  async get(id) {
    const r = await (await this._pool()).query('SELECT * FROM youst_github_installation($1)', [String(id)]);
    return r.rows[0] ? r.rows[0].record : null;
  }
  async save(rec) { await (await this._pool()).query('SELECT youst_github_save($1::jsonb)', [JSON.stringify(rec)]); }
  async remove(id) { await (await this._pool()).query('SELECT youst_github_delete($1)', [String(id)]); }
  async noteDelivery(id, at, { ttlMs, max }) {
    const r = await (await this._pool()).query('SELECT youst_github_note_delivery($1, $2, $3, $4) AS fresh', [String(id), Number(at), Number(ttlMs), Number(max)]);
    return !!(r.rows[0] && r.rows[0].fresh);
  }
  async close() {}
}

/* ------------------------------------------------------------------ selection ---- */

/** Which adapter the SEO store already uses. */
export function storeKind(store) {
  if (!store) return 'memory';
  if (typeof store.withTenant === 'function' && (store.pool || typeof store._pg === 'function')) return 'postgres';
  const name = (store.constructor && store.constructor.name) || '';
  if (name === 'SqliteStore' || (store.db && typeof store.db.prepare === 'function')) return 'sqlite';
  if (name === 'JsonStore' || (store.file && /\.json$/i.test(store.file))) return 'json';
  return 'memory';
}

/**
 * Attach the installation collection to an already-open SEO store.
 * @param store  an open @rankmadar/store adapter (or null for an in-memory repository)
 */
export async function openInstallationRepository(store, options = {}) {
  const kind = options.kind || storeKind(store);
  const clock = options.clock || (() => Date.now());
  let collection;
  if (kind === 'postgres') collection = new PostgresCollection({ store, clock });
  else if (kind === 'sqlite') {
    let db = store && store.db;
    if (!db && options.db) db = options.db;
    if (!db) throw fail('EConfig', 'the SQLite store must be open before the installation collection is attached');
    collection = new SqliteCollection({ db, clock });
  } else if (kind === 'json') {
    const file = options.file || path.join(path.dirname(store.file), 'rankmadar-github.json');
    collection = new JsonCollection({ file, clock });
  } else collection = new MemoryCollection({ clock });
  return new InstallationRepository(collection, options);
}

/* ------------------------------------------------------------------ helpers ---- */

function clone(value) { return JSON.parse(JSON.stringify(value)); }

/** Oldest-first pruning: TTL and a hard cap, so the dedupe store cannot grow without bound. */
function pruneAndInsert(map, id, at, ttlMs, max) {
  const cutoff = Number(at) - Number(ttlMs);
  for (const [key, when] of map) if (Number(when) < cutoff) map.delete(key);
  if (map.has(id)) return false;
  map.set(id, Number(at));
  if (map.size > max) {
    const sorted = [...map.entries()].sort((a, b) => a[1] - b[1]);
    while (map.size > max && sorted.length) { const [key] = sorted.shift(); map.delete(key); }
  }
  return true;
}

export default {
  InstallationRepository, openInstallationRepository, storeKind,
  MemoryCollection, JsonCollection, SqliteCollection, PostgresCollection,
  describeInstallation, fromGithubInstallation, fromGithubRepository, canonicalInstallationId,
  DEDUPE_TTL_MS, DEDUPE_MAX,
};
