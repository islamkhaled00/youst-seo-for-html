import path from 'node:path';
import { BaseStore } from './base-store.mjs';
import { SCHEMA_VERSION } from './schema.mjs';

/**
 * SQLite adapter using Node's built-in `node:sqlite` (no native dependency).
 * Rows hold the record as JSON; the table shape is intentionally boring so a
 * Postgres adapter can mirror it column-for-column later.
 */
export class SqliteStore extends BaseStore {
  constructor(options = {}) {
    super(options);
    this.file = path.resolve(options.file || path.join(options.dir || '.', 'youst-seo.db'));
    this.db = null;
    this._snapshot = new Map();
  }

  async _load() {
    const { DatabaseSync } = await import('node:sqlite');
    this.db = new DatabaseSync(this.file);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS pages (id TEXT PRIMARY KEY, url TEXT, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS revisions (id TEXT PRIMARY KEY, page_id TEXT, seq INTEGER, at TEXT, json TEXT NOT NULL);
    `);
    const meta = this.db.prepare('SELECT key, value FROM meta').all();
    const m = Object.fromEntries(meta.map((r) => [r.key, JSON.parse(r.value)]));
    this.state = {
      schemaVersion: m.schemaVersion || SCHEMA_VERSION,
      site: Object.assign({ id: 'site', name: '', baseUrl: '', defaults: {}, templates: {} }, m.site || {}),
      websites: m.websites || {},      // the website registry, stored as one meta row
      pages: {},
      revisions: [],
      urls: {},
    };
    for (const row of this.db.prepare('SELECT json FROM pages').all()) {
      const rec = JSON.parse(row.json);
      this.state.pages[rec.id] = rec;
      this._snapshot.set(rec.id, row.json);
    }
    for (const row of this.db.prepare('SELECT json FROM revisions').all()) this.state.revisions.push(JSON.parse(row.json));
  }

  async _persist() {
    const upPage = this.db.prepare('INSERT INTO pages (id, url, json) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET url=excluded.url, json=excluded.json');
    const delPage = this.db.prepare('DELETE FROM pages WHERE id = ?');
    for (const [id, rec] of Object.entries(this.state.pages)) {
      const json = JSON.stringify(rec);
      if (this._snapshot.get(id) === json) continue;
      upPage.run(id, rec.url || '', json);
      this._snapshot.set(id, json);
    }
    for (const id of [...this._snapshot.keys()]) {
      if (!this.state.pages[id]) { delPage.run(id); this._snapshot.delete(id); }
    }
    // A revision is immutable, with one exception: legacy adoption re-keys the page it belongs to,
    // so the row's page_id (and the snapshot that names it) has to move with the page. Any other
    // revision keeps its row untouched, which is what DO UPDATE ... WHERE page_id <> excluded gives.
    const upRev = this.db.prepare(
      'INSERT INTO revisions (id, page_id, seq, at, json) VALUES (?, ?, ?, ?, ?) ' +
      'ON CONFLICT(id) DO UPDATE SET page_id = excluded.page_id, json = excluded.json ' +
      'WHERE revisions.page_id <> excluded.page_id');
    for (const r of this.state.revisions) upRev.run(r.id, r.pageId, r.seq || 0, r.at || '', JSON.stringify(r));
    const upMeta = this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    upMeta.run('schemaVersion', JSON.stringify(SCHEMA_VERSION));
    upMeta.run('site', JSON.stringify(this.state.site));
    upMeta.run('websites', JSON.stringify(this.state.websites || {}));
  }

  async close() {
    if (this.db) { await this._persist(); this.db.close(); this.db = null; }
  }
}

export default SqliteStore;
