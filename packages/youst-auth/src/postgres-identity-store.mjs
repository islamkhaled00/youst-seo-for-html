/**
 * PostgreSQL identity repository.
 *
 * The identity document is stored as a single versioned JSONB row, guarded by an
 * optimistic version column:
 *
 *   UPDATE youst_identity SET doc = $1, version = version + 1
 *    WHERE id = 'default' AND version = $2
 *
 * Behaviour: `_load()` reads the current document, `_persist()` writes it only if
 * nobody else moved the version (retry once, then fail loudly). `refresh()` is
 * cheap and called once per request by the server, so revocation and lockouts are
 * visible across processes instead of living in a long-lived local snapshot.
 *
 * Limitation (documented): the document is a blob, not normalised tables yet —
 * the normalized schema + RLS is the next M2.1 step.
 */
import { IdentityStore } from './identity-store.mjs';
const SCHEMA_VERSION = 1;

const DDL = `
CREATE TABLE IF NOT EXISTS youst_identity (
  id          TEXT PRIMARY KEY,
  doc         JSONB NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export class PostgresIdentityStore extends IdentityStore {
  constructor({ connectionString, poolOptions = {} }) {
    super({ dir: process.cwd() });          // JSON file is never used when PG is active
    this.connectionString = connectionString;
    this.pool = null;
    this.version = 0;
    this.poolOptions = poolOptions;
  }

  async _pg() {
    if (!this.pool) {
      let pg;
      try { pg = await import('pg'); } catch {
        const e = new Error('ENODEP: حزمة pg غير مثبَّتة — نفّذ: npm i pg');
        e.code = 'ENODEP';
        throw e;
      }
      const Pool = pg.Pool || (pg.default && pg.default.Pool);
      this.pool = new Pool(Object.assign({ connectionString: this.connectionString, max: 5, connectionTimeoutMillis: 5000 }, this.poolOptions));
      this.pool.on('error', (e) => console.warn('[pg] idle identity-store connection error:', e.code || e.message));
    }
    return this.pool;
  }

  async load() {
    const pool = await this._pg();
    await pool.query(DDL);
    const r = await pool.query("SELECT doc, version FROM youst_identity WHERE id = 'default'");
    if (!r.rows.length) {
      this.state = { schemaVersion: SCHEMA_VERSION, orgs: [], websites: [], users: [], memberships: [], sessions: [], apiKeys: [], invites: [], resets: [], audit: [], settings: this.settings };
      this.version = 0;
      this.state.settings = this.settings;
      await this.persist();
    } else {
      this.state = r.rows[0].doc;
      this.version = r.rows[0].version;
      this.settings = Object.assign(this.settings, this.state.settings || {});
    }
    return this;
  }

  /** Reload if another process wrote a newer version. Called per request by the server. */
  async refresh() {
    const pool = await this._pg();
    const r = await pool.query("SELECT version FROM youst_identity WHERE id = 'default'");
    if (r.rows.length && r.rows[0].version !== this.version) await this.load();
    return this;
  }

  /**
   * Write the document with optimistic concurrency.
   * Each attempt serialises the CURRENT state (so a merged document is what gets
   * written), and conflicts are bounded — no recursion, no stale payload.
   */
  async persist() {
    const pool = await this._pg();
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = JSON.stringify(Object.assign({}, this.state, { settings: this.settings }));

      if (this.version === 0) {
        const ins = await pool.query(
          "INSERT INTO youst_identity (id, doc, version) VALUES ('default', $1, 1) ON CONFLICT (id) DO NOTHING RETURNING version", [doc]);
        if (ins.rows.length) { this.version = ins.rows[0].version; return; }
        // row exists already → adopt its version and continue to the UPDATE path
        const cur = await pool.query("SELECT doc, version FROM youst_identity WHERE id = 'default'");
        this.version = cur.rows[0].version;
        this.state = mergeIdentity(cur.rows[0].doc, this.state);
        continue;
      }

      const upd = await pool.query(
        "UPDATE youst_identity SET doc = $1, version = version + 1, updated_at = now() WHERE id = 'default' AND version = $2 RETURNING version",
        [doc, this.version]);
      if (upd.rows.length) { this.version = upd.rows[0].version; return; }

      const cur = await pool.query("SELECT doc, version FROM youst_identity WHERE id = 'default'");
      if (!cur.rows.length) { this.version = 0; continue; }
      this.state = mergeIdentity(cur.rows[0].doc, this.state);
      this.version = cur.rows[0].version;
    }
    const e = new Error('ECONFLICT: identity document changed concurrently (3 attempts)');
    e.code = 'ECONFLICT';
    throw e;
  }

  async health() {
    try {
      const pool = await this._pg();
      const r = await pool.query('SELECT version FROM youst_identity WHERE id = $1', ['default']);
      return { ok: r.rows.length === 1, kind: 'postgres', version: this.version };
    } catch (e) { return { ok: false, kind: 'postgres', error: e.code || e.message }; }
  }

  async close() { if (this.pool) { await this.pool.end(); this.pool = null; } }   // never persist on close
}

/**
 * Merge two identity documents. Append-only collections are unioned; for mutable
 * records the most restrictive state wins (a revocation is never undone).
 */
export function mergeIdentity(remote, local) {
  const out = Object.assign({}, remote);
  const byId = (arr) => new Map((arr || []).map((x) => [x.id, x]));

  const sessions = byId(remote.sessions);
  for (const s of local.sessions || []) {
    const r = sessions.get(s.id);
    if (!r) sessions.set(s.id, s);
    else if (s.revokedAt && !r.revokedAt) sessions.set(s.id, Object.assign({}, r, { revokedAt: s.revokedAt }));
  }
  out.sessions = [...sessions.values()];

  const keys = byId(remote.apiKeys);
  for (const k of local.apiKeys || []) {
    const r = keys.get(k.id);
    if (!r) keys.set(k.id, k);
    else if (k.revokedAt && !r.revokedAt) keys.set(k.id, Object.assign({}, r, { revokedAt: k.revokedAt }));
  }
  out.apiKeys = [...keys.values()];

  const audit = byId(remote.audit);
  for (const a of local.audit || []) if (!audit.has(a.id || a.hash)) audit.set(a.id || a.hash, a);
  out.audit = [...audit.values()].sort((x, y) => (x.seq || 0) - (y.seq || 0));

  const users = byId(remote.users);
  for (const u of local.users || []) if (!users.has(u.id)) users.set(u.id, u);
  out.users = [...users.values()];

  return out;
}

export async function openPostgresIdentity(connectionString, opts = {}) {
  const s = new PostgresIdentityStore(Object.assign({ connectionString }, opts));
  await s.load();
  return s;
}

export default PostgresIdentityStore;
