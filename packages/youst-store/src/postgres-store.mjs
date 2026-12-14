/**
 * Real PostgreSQL adapter.
 *
 * Mirrors the JSON/SQLite contract (BaseStore): rows are the durable form, the
 * in-memory map is a cache, and `_persist()` writes the diff inside a single
 * transaction so a metadata update and its revision commit together or not at all.
 *
 * Requires the `pg` package (`npm i pg`) and a reachable server:
 *   YOUST_STORAGE=postgres://user:pass@host:5432/youst
 *
 * If `pg` is missing, `open()` fails with ENODEP — it never pretends to work.
 */
import { BaseStore } from './base-store.mjs';
import { SCHEMA_VERSION } from './schema.mjs';

export const PG_DDL = `
CREATE TABLE IF NOT EXISTS youst_meta (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS youst_pages (
  id             TEXT PRIMARY KEY,
  website_id     TEXT NOT NULL,
  content_type   TEXT NOT NULL DEFAULT 'page',
  url            TEXT NOT NULL,
  version        INTEGER NOT NULL DEFAULT 0,
  analysis_stale BOOLEAN NOT NULL DEFAULT FALSE,
  content_hash   TEXT,
  record         JSONB NOT NULL,
  modified_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS youst_pages_url_idx  ON youst_pages (url);
CREATE INDEX IF NOT EXISTS youst_pages_site_idx ON youst_pages (website_id);

CREATE TABLE IF NOT EXISTS youst_revisions (
  id         TEXT PRIMARY KEY,
  page_id    TEXT NOT NULL,
  website_id TEXT NOT NULL,
  seq        INTEGER NOT NULL,
  op         TEXT NOT NULL,
  actor      TEXT NOT NULL,
  source     TEXT NOT NULL,
  at         TIMESTAMPTZ NOT NULL,
  record     JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS youst_revisions_page_idx ON youst_revisions (page_id, seq);

CREATE TABLE IF NOT EXISTS youst_sites (
  website_id TEXT PRIMARY KEY,
  settings   JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS youst_schema_versions (
  version    INTEGER PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  note       TEXT
);
`;

export class PostgresStore extends BaseStore {
  constructor(options = {}) {
    super(options);
    this.connectionString = options.connectionString || options.url;
    this.pool = null;
    this._snapshot = new Map();
    this._revSnapshot = new Set();
    this._ensureSchema = options.ensureSchema !== false;
  }

  set ensureSchema(v) { this._ensureSchema = v; }
  get ensureSchema() { return this._ensureSchema !== false; }

  async _pg() {
    if (!this.pool) {
      let pg;
      try { pg = await import('pg'); } catch {
        const e = new Error('ENODEP: حزمة pg غير مثبَّتة — نفّذ: npm i pg');
        e.code = 'ENODEP';
        throw e;
      }
      const Pool = pg.Pool || (pg.default && pg.default.Pool);
      this.pool = new Pool({ connectionString: this.connectionString, max: Number(process.env.YOUST_PG_POOL || 5), connectionTimeoutMillis: 5000 });
      // idle client errors must not become uncaught exceptions (see SqlIdentityRepository)
      this.pool.on('error', (e) => console.warn('[pg] idle store connection error:', e.code || e.message));
    }
    return this.pool;
  }

  /** Site settings are per website in this adapter; the CLI resolves them per page. */
  getSite() { return { name: '', baseUrl: '', defaults: {}, templates: {} }; }

  /** Settings for one website — {name, baseUrl, defaults, templates}. */
  async settingsFor(websiteId, orgIds = null) {
    const sql = 'SELECT settings FROM youst_sites WHERE website_id = $1';
    if (orgIds && orgIds.length) {
      return this.withTenant(orgIds, async (c) => {
        const r = await c.query(sql, [websiteId]);
        return r.rows[0] ? r.rows[0].settings : null;
      });
    }
    const r = await (await this._pg()).query(sql, [websiteId]);
    return r.rows[0] ? r.rows[0].settings : null;
  }

  async putSiteSettings(websiteId, settings) {
    const body = JSON.stringify(settings || {});
    await (await this._pg()).query(
      `INSERT INTO youst_sites (website_id, settings, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (website_id) DO UPDATE SET settings = $2::jsonb, updated_at = now()`,
      [websiteId, body]);
    return settings;
  }

  async _load() {
    const pool = await this._pg();
    // A restricted runtime role cannot (and must not) create schema objects.
    if (this._ensureSchema !== false) {
      await pool.query(PG_DDL);
      await pool.query('INSERT INTO youst_schema_versions (version, note) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING', [SCHEMA_VERSION, 'base schema']);
    }

    const meta = await pool.query('SELECT key, value FROM youst_meta');
    const m = Object.fromEntries(meta.rows.map((r) => [r.key, r.value]));
    this.state = {
      schemaVersion: (m.schemaVersion && m.schemaVersion.v) || SCHEMA_VERSION,
      site: Object.assign({ id: 'site', name: '', baseUrl: '', defaults: {}, templates: {} }, m.site || {}),
      pages: {}, revisions: [], urls: {},
    };
    const pages = await pool.query('SELECT id, record FROM youst_pages');
    for (const row of pages.rows) {
      this.state.pages[row.id] = row.record;
      this._snapshot.set(row.id, JSON.stringify(row.record));
    }
    const revs = await pool.query('SELECT id, record FROM youst_revisions ORDER BY seq');
    // Load revisions as REVISIONS: the stored payload is the page record, whose `id` is the page,
    // so pushing it raw put page records into the revision list under the page id — and the next
    // persist tried to insert them as revisions.
    for (const row of revs.rows) {
      this.state.revisions.push(Object.assign({}, row.record, {
        id: row.id,
        pageId: (row.record && row.record.id) || null,
      }));
      this._revSnapshot.add(row.id);
    }
  }

  /**
   * Run `fn(client)` on ONE pooled connection inside a transaction whose tenant
   * context is the authorized organization set. PostgreSQL RLS then filters every
   * protected table. Empty scope is denied by construction.
   */
  async withTenant(orgIds, fn) {
    const ids = (orgIds || []).filter((x) => typeof x === 'string' && x);
    if (!ids.length) throw Object.assign(new Error('no authorized tenant context'), { code: 'ENOTENANT' });
    const pool = await this._pg();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.org_ids', $1, true)", [ids.join(',')]);
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch {}
      throw e;
    } finally {
      client.release();
    }
  }

  /* ---- Increment B: tenant-aware reads, no snapshot, no process memory ---- */
  async listTenant(orgIds, { limit = 50, offset = 0, websiteId = null } = {}) {
    return this.withTenant(orgIds, async (c) => {
      const r = await c.query(
        `SELECT id, website_id, record FROM youst_pages
          ${websiteId ? 'WHERE website_id = $3' : ''}
          ORDER BY id LIMIT $1 OFFSET $2`,
        websiteId ? [limit, offset, websiteId] : [limit, offset]);
      return { rows: r.rows.map((x) => Object.assign({ id: x.id, websiteId: x.website_id }, x.record)), total: r.rows.length };
    });
  }

  async getTenant(orgIds, id) {
    return this.withTenant(orgIds, async (c) => {
      const r = await c.query('SELECT record FROM youst_pages WHERE id = $1', [id]);
      return r.rows[0] ? Object.assign({ id: r.rows[0].id || id }, r.rows[0].record) : null;
    });
  }

  async byUrlTenant(orgIds, url) {
    return this.withTenant(orgIds, async (c) => {
      const r = await c.query('SELECT record FROM youst_pages WHERE url = $1 LIMIT 1', [url]);
      return r.rows[0] ? r.rows[0].record : null;
    });
  }

  async historyTenant(orgIds, pageId) {
    return this.withTenant(orgIds, async (c) => {
      // The revision's own id has to travel with the row: `rollbackTenant` looks revisions up by
      // it, and JSON/SQLite already expose it. Without this a client could list revisions on
      // PostgreSQL and then be told "revision not found" for every one of them.
      const r = await c.query(
        'SELECT id, seq, record FROM youst_revisions WHERE page_id = $1 ORDER BY seq ASC',
        [pageId],
      );
      // `id` on a revision row must be the revision id, matching the JSON store, whose history
      // rows are revisions and whose record lives under `next`. The page id the snapshot carries is
      // kept as pageId so nothing that reads it is surprised.
      return r.rows.map((x) => Object.assign({}, x.record, {
        id: x.id,
        revisionId: x.id,
        pageId: (x.record && x.record.id) || pageId,
        revisionSeq: x.seq,
      }));
    });
  }

  /* ---- Increment C: atomic writes inside the tenant transaction ---- */
  async putTenant(orgIds, input, { expectedVersion = null, actor = 'system', source = 'manual' } = {}) {
    const id = input.id;
    if (!id) throw Object.assign(new Error('id required'), { code: 'EVALID' });
    return this.withTenant(orgIds, async (c) => {
      const cur = await c.query('SELECT record, version, website_id FROM youst_pages WHERE id = $1 FOR UPDATE', [id]);
      const prev = cur.rows[0] || null;
      if (prev && expectedVersion !== null && Number(prev.version) !== Number(expectedVersion)) {
        throw Object.assign(new Error('ECONFLICT: version ' + prev.version + ' != ' + expectedVersion), { code: 'ECONFLICT' });
      }
      const version = (prev ? Number(prev.version) : 0) + 1;
      const record = Object.assign({}, prev ? prev.record : {}, input, {
        id, websiteId: input.websiteId || (prev ? prev.website_id : null), version, modifiedAt: new Date().toISOString(),
      });
      const up = await c.query(
        `INSERT INTO youst_pages (id, website_id, content_type, url, version, record, modified_at)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb, now())
         ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, record = EXCLUDED.record,
           url = EXCLUDED.url, website_id = EXCLUDED.website_id, modified_at = now()
         WHERE youst_pages.version = EXCLUDED.version - 1
         RETURNING id`,
        [id, record.websiteId, input.contentType || record.contentType || 'page', record.url || '', version, JSON.stringify(record)]);
      if (!up.rows.length) throw Object.assign(new Error('ECONFLICT: concurrent write'), { code: 'ECONFLICT' });
      const revId = 'r_' + Math.random().toString(36).slice(2, 12);
      await c.query(
        `INSERT INTO youst_revisions (id, page_id, website_id, seq, op, actor, source, at, record)
         VALUES ($1,$2,$3,$4,$5,$6,$7, now(), $8::jsonb)`,
        [revId, id, record.websiteId, version, prev ? 'update' : 'create', actor, source, JSON.stringify(record)]);
      return { record, revisionId: revId, created: !prev };
    });
  }

  async rollbackTenant(orgIds, pageId, revisionId, { actor = 'system' } = {}) {
    return this.withTenant(orgIds, async (c) => {
      const rev = await c.query('SELECT record FROM youst_revisions WHERE id = $1 AND page_id = $2', [revisionId, pageId]);
      if (!rev.rows.length) throw Object.assign(new Error('revision not found'), { code: 'ENOTFOUND' });
      const target = rev.rows[0].record;
      const cur = await c.query('SELECT record, version FROM youst_pages WHERE id = $1 FOR UPDATE', [pageId]);
      if (!cur.rows.length) throw Object.assign(new Error('page not found'), { code: 'ENOTFOUND' });
      const version = Number(cur.rows[0].version) + 1;
      const record = Object.assign({}, target, { id: pageId, version, modifiedAt: new Date().toISOString() });
      await c.query('UPDATE youst_pages SET version = $1, record = $2::jsonb, modified_at = now() WHERE id = $3',
        [version, JSON.stringify(record), pageId]);
      const newRev = 'r_' + Math.random().toString(36).slice(2, 12);
      await c.query(
        `INSERT INTO youst_revisions (id, page_id, website_id, seq, op, actor, source, at, record)
         VALUES ($1,$2,$3,$4,'rollback',$5,'rollback', now(), $6::jsonb)`,
        [newRev, pageId, record.websiteId || null, version, actor, JSON.stringify(record)]);
      return { record, revisionId: newRev };
    });
  }

  /** Reload authoritative state from the database (no stale process-local view). */
  async refresh() {
    this._snapshot = new Map();
    this._revSnapshot = new Set();
    this.state = null;
    await this._load();
    return this;
  }

  async _persist() {
    const pool = await this._pg();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const [id, rec] of Object.entries(this.state.pages)) {
        const json = JSON.stringify(rec);
        if (this._snapshot.get(id) === json) continue;
        // The database — not this process — decides whether the write wins.
        // A stale row means another process already advanced the version.
        const up = await client.query(
          `INSERT INTO youst_pages (id, website_id, content_type, url, version, analysis_stale, content_hash, record, modified_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
           ON CONFLICT (id) DO UPDATE SET website_id=EXCLUDED.website_id, content_type=EXCLUDED.content_type,
             url=EXCLUDED.url, version=EXCLUDED.version, analysis_stale=EXCLUDED.analysis_stale,
             content_hash=EXCLUDED.content_hash, record=EXCLUDED.record, modified_at=now()
           WHERE youst_pages.version = EXCLUDED.version - 1
           RETURNING id`,
          [id, rec.websiteId || 'site', rec.contentType || 'page', rec.url || '', rec.version || 0, !!rec.analysisStale, rec.contentHash, json]);
        if (!up.rows.length) {
          const e = new Error('ECONFLICT: الصفحة تغيّرت من عملية أخرى (' + id + ')');
          e.code = 'ECONFLICT';
          throw e;
        }
        this._snapshot.set(id, json);
      }
      for (const id of [...this._snapshot.keys()]) {
        if (!this.state.pages[id]) { await client.query('DELETE FROM youst_pages WHERE id=$1', [id]); this._snapshot.delete(id); }
      }
      for (const r of this.state.revisions) {
        if (this._revSnapshot.has(r.id)) continue;
        // A revision written by putTenant stores the page record itself, so it carries `id` where
        // an in-memory revision carries `pageId`. Reading only r.pageId sent NULL into a NOT NULL
        // column; the page identity is the same either way.
        const pageId = r.pageId || (r.record && (r.record.pageId || r.record.id)) || null;
        if (!pageId) {
          throw Object.assign(
            new Error('revision without a page identity: ' + r.id + ' op=' + (r.op || '?') + ' source=' + (r.source || '?')),
            { code: 'EVALID' },
          );
        }
        await client.query(
          'INSERT INTO youst_revisions (id, page_id, website_id, seq, op, actor, source, at, record) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO NOTHING',
          [r.id, pageId, r.websiteId || 'site', r.seq || 0, r.op || 'update', r.actor || 'system', r.source || 'manual', r.at, JSON.stringify(r)]);
        this._revSnapshot.add(r.id);
      }
      await client.query("INSERT INTO youst_meta (key, value) VALUES ('site', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [JSON.stringify(this.state.site)]);
      await client.query("INSERT INTO youst_meta (key, value) VALUES ('schemaVersion', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [JSON.stringify({ v: SCHEMA_VERSION })]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally { client.release(); }
  }

  /** Health probe used by /ready and ops. */
  async health() {
    const pool = await this._pg();
    const r = await pool.query('SELECT 1 AS ok, count(*)::int AS pages FROM youst_pages');
    return { ok: r.rows[0].ok === 1, pages: r.rows[0].pages, pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount } };
  }

  async close() {
    if (this.pool) { await this._persist(); await this.pool.end(); this.pool = null; }
  }
}

export default PostgresStore;
