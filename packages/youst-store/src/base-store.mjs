/**
 * Storage-independent repository.
 *
 * Semantics (identical for every adapter):
 *   • one record per page, keyed by a STABLE page id (not the URL)
 *   • every write creates an immutable revision (rollback = a new revision)
 *   • optimistic concurrency: pass `expectedVersion` and get ECONFLICT if the
 *     record moved underneath you
 *   • analysis results are marked stale when content/engine changes
 *
 * Adapters only implement `_load()` and `_persist()`. Keep this class boring:
 * that is what makes JSON, SQLite and Postgres interchangeable.
 */
import { SCHEMA_VERSION, ENGINE_VERSION, emptyRecord, pageIdFor, newRevisionId, changedFields, WRITABLE } from './schema.mjs';

export class BaseStore {
  constructor(options = {}) {
    this.options = options;
    this.state = {
      schemaVersion: SCHEMA_VERSION,
      site: { id: 'site', name: '', baseUrl: '', defaults: {}, templates: {} },
      pages: {},
      revisions: [],
      urls: {},           // current url → page id
    };
    this._loaded = false;
    this._defer = 0;
  }

  /**
   * Batch many writes into ONE persist. Without this, a 10k-page scan rewrites
   * the whole JSON file 10k times.
   */
  async batch(fn) {
    this._defer++;
    try { return await fn(); }
    finally {
      this._defer--;
      if (this._defer === 0) await this._persist();
    }
  }

  async _maybePersist() {
    if (this._defer === 0) await this._persist();
  }

  /* ---------------- adapter hooks ---------------- */
  async _load() { throw new Error('not implemented'); }
  async _persist() { throw new Error('not implemented'); }
  async close() { if (this._loaded) await this._maybePersist(); }

  async open() {
    if (this._loaded) return this;
    await this._load();
    this._reindex();
    this._loaded = true;
    return this;
  }

  _reindex() {
    this.state.urls = {};
    for (const [id, p] of Object.entries(this.state.pages)) {
      if (p.url) this.state.urls[p.url] = id;
      for (const h of p.historicalUrls || []) this.state.urls[h] = this.state.urls[h] || id;
    }
    this.state.revisions.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.seq - b.seq));
  }

  /* ---------------- site ---------------- */
  /** The single-site view: `site` with the per-website record layered on top when present. */
  getSite() {
    const scoped = (this.state.sites && this.state.sites.site) || (this.state.sites && Object.values(this.state.sites)[0]) || null;
    return scoped ? Object.assign({}, this.state.site, scoped) : this.state.site;
  }

  /** The JSON store is single-site: the website id is accepted and ignored. */
  /** Settings are per website in this adapter too; `state.site` remains the single-site default. */
  async settingsFor(websiteId) {
    const perSite = websiteId && this.state.sites ? this.state.sites[websiteId] : null;
    const s = perSite || this.state.site || {};
    return { name: s.name || '', baseUrl: s.baseUrl || '', sep: s.sep || ' – ', defaults: s.defaults || {}, templates: s.templates || {} };
  }

  async putSiteSettings(websiteId, settings = {}) {
    if (websiteId) {
      this.state.sites = this.state.sites || {};
      const scoped = (this.state.sites[websiteId] = Object.assign(
        { name: '', baseUrl: '', sep: ' – ', defaults: {}, templates: {} },
        this.state.sites[websiteId] || {},
      ));
      return this._mergeSettings(scoped, websiteId, settings);
    }
    return this._mergeSettings(this.state.site, websiteId, settings);
  }

  async _mergeSettings(s, websiteId, settings = {}) {
    if (settings.name !== undefined) s.name = settings.name;
    if (settings.baseUrl !== undefined) s.baseUrl = settings.baseUrl;
    if (settings.sep !== undefined) s.sep = settings.sep;
    if (settings.defaults !== undefined) s.defaults = Object.assign({}, s.defaults, settings.defaults);
    if (settings.templates !== undefined) {
      s.templates = s.templates || {};
      for (const [type, tpl] of Object.entries(settings.templates)) s.templates[type] = Object.assign({}, s.templates[type], tpl);
    }
    await this._maybePersist();
    return this.settingsFor(websiteId);
  }

  async setSite(patch) {
    Object.assign(this.state.site, patch);
    await this._maybePersist();
    return this.state.site;
  }

  async setDefaults(defaults) {
    this.state.site.defaults = Object.assign({}, this.state.site.defaults, defaults);
    await this._maybePersist();
  }

  async setTemplate(contentType, template) {
    this.state.site.templates = this.state.site.templates || {};
    this.state.site.templates[contentType] = Object.assign({}, this.state.site.templates[contentType], template);
    await this._maybePersist();
  }

  /* ---------------- pages ---------------- */
  get(id) { return this.state.pages[id] || null; }

  byUrl(url) {
    const id = this.state.urls[url];
    return id ? this.state.pages[id] : null;
  }

  list(filter = {}) {
    let rows = Object.values(this.state.pages);
    if (filter.contentType) rows = rows.filter((r) => r.contentType === filter.contentType);
    if (filter.stale) rows = rows.filter((r) => r.analysisStale);
    if (filter.status) rows = rows.filter((r) => r.status === filter.status);
    rows.sort((a, b) => (a.url < b.url ? -1 : 1));
    const offset = filter.offset || 0;
    const limit = filter.limit || rows.length;
    return { total: rows.length, rows: rows.slice(offset, offset + limit) };
  }

  /**
   * Insert or update a page. Creates a revision when writable fields changed.
   * @returns {{record, revision, created:boolean}}
   */
  async put(input, { actor = 'system', source = 'manual', expectedVersion = null } = {}) {
    const websiteId = input.websiteId || this.state.site.id;
    const sourceId = input.sourceId || input.url;
    const id = input.id || pageIdFor(websiteId, sourceId);
    const prev = this.state.pages[id] || null;

    if (prev && expectedVersion !== null && prev.version !== expectedVersion) {
      const e = new Error('ECONFLICT: الصفحة تغيّرت (النسخة ' + prev.version + '، المتوقع ' + expectedVersion + ')');
      e.code = 'ECONFLICT';
      e.current = prev;
      throw e;
    }

    const next = Object.assign(emptyRecord(), prev || {}, input, {
      id, websiteId, sourceId: input.sourceId || (prev && prev.sourceId) || sourceId,
      version: (prev ? prev.version : 0) + 1,
      modifiedAt: new Date().toISOString(),
      createdAt: prev ? prev.createdAt : new Date().toISOString(),
      engineVersion: ENGINE_VERSION,
    });

    // URL history: keep every URL the page ever had
    if (prev && prev.url && next.url && prev.url !== next.url) {
      next.historicalUrls = Array.from(new Set([...(prev.historicalUrls || []), prev.url]));
    }
    if (prev && next.contentHash && prev.contentHash && next.contentHash !== prev.contentHash) {
      next.analysisStale = true;
    }
    for (const k of WRITABLE) if (!(k in next)) next[k] = prev ? prev[k] : emptyRecord()[k];

    this.state.pages[id] = next;
    this.state.urls[next.url] = id;

    const diff = changedFields(prev, next);
    let revision = null;
    if (!prev || Object.keys(diff).length) {
      revision = this._addRevision(next, prev, { actor, source, diff, op: prev ? 'update' : 'create' });
    }
    await this._maybePersist();
    return { record: next, revision, created: !prev };
  }

  async setFields(id, fields, opts = {}) {
    const prev = this.get(id);
    if (!prev) throw new Error('not found: ' + id);
    return this.put(Object.assign({}, prev, fields), opts);
  }

  /** Explicitly disable a field (writes nothing to the page). */
  async disable(id, field, actor = 'system') {
    const prev = this.get(id);
    if (!prev) throw new Error('not found: ' + id);
    const states = Object.assign({}, prev.states, { [field]: 'disabled' });
    return this.put(Object.assign({}, prev, { states }), { actor, source: 'manual' });
  }

  /* ---------------- revisions ---------------- */
  _addRevision(record, prev, { actor, source, diff, op }) {
    const rev = {
      id: newRevisionId(),
      seq: this.state.revisions.length + 1,
      revisionId: this.state.revisions.length + 1,
      pageId: record.id,
      websiteId: record.websiteId,
      op,
      actor,
      source,
      at: new Date().toISOString(),
      fromVersion: prev ? prev.version : 0,
      toVersion: record.version,
      previous: prev ? pick(prev) : null,
      next: pick(record),
      diff,
    };
    this.state.revisions.push(rev);
    return rev;
  }

  history(pageId) {
    return this.state.revisions.filter((r) => r.pageId === pageId).slice().reverse();
  }

  revision(revId) {
    return this.state.revisions.find((r) => r.id === revId) || null;
  }

  /** Restore the record as it was after `revId` — as a NEW revision, never by erasing history. */
  async rollback(pageId, revId, { actor = 'system' } = {}) {
    const rev = this.revision(revId);
    if (!rev || rev.pageId !== pageId) throw new Error('revision not found for page: ' + revId);
    const target = rev.next;                 // the state that existed after that revision
    if (!target) throw new Error('revision has no snapshot: ' + revId);
    const { id, version, createdAt, modifiedAt, ...restorable } = target;
    return this.put(Object.assign({}, restorable, { id: pageId }), { actor, source: 'rollback:' + revId });
  }

  /** Compare two revisions of the same page. */
  diffRevisions(revA, revB) {
    const a = this.revision(revA), b = this.revision(revB);
    if (!a || !b) throw new Error('revision not found');
    return changedFields(a.next || {}, b.next || {});
  }

  /* ---------------- URL lifecycle ---------------- */
  /** Move a page to a new URL, keeping its id and recording the old one. */
  async remap(pageId, newUrl, { actor = 'system' } = {}) {
    const prev = this.get(pageId);
    if (!prev) throw new Error('not found: ' + pageId);
    const record = Object.assign({}, prev, { url: newUrl, historicalUrls: Array.from(new Set([...(prev.historicalUrls || []), prev.url])) });
    const r = await this.put(record, { actor, source: 'remap' });
    this.state.urls[newUrl] = pageId;
    await this._maybePersist();
    return r;
  }

  /**
   * Every stored URL (current or historical) that the fresh build does not
   * contain. A moved page therefore reports its old URL, not itself.
   */
  obsolete(builtUrls) {
    const set = new Set(builtUrls);
    const out = [];
    for (const p of Object.values(this.state.pages)) {
      for (const u of new Set([p.url, ...(p.historicalUrls || [])])) {
        if (u && !set.has(u)) out.push({ url: u, pageId: p.id, current: p.url });
      }
    }
    return out;
  }

  /** Redirect suggestions: old URL → closest current URL (never a loop). */
  redirectSuggestions(builtUrls) {
    const set = new Set(builtUrls);
    const out = [];
    for (const o of this.obsolete(builtUrls)) {
      // prefer the page's own new URL; otherwise the closest slug that exists
      const target = set.has(o.current) ? o.current : closest({ url: o.url }, set);
      if (!target || target === o.url) continue;
      out.push({ from: o.url, to: target, pageId: o.pageId, reason: set.has(o.current) ? 'page-moved' : 'slug-similarity' });
    }
    return out;
  }

  /* ---------------- import / export ---------------- */
  exportAll() {
    return JSON.parse(JSON.stringify({ schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), site: this.state.site, pages: this.state.pages, revisions: this.state.revisions }));
  }

  async importAll(payload, { mode = 'merge', actor = 'import' } = {}) {
    if (!payload || typeof payload !== 'object') throw new Error('invalid payload');
    if (payload.site) this.state.site = Object.assign({}, this.state.site, payload.site);
    if (mode === 'replace') { this.state.pages = {}; this.state.revisions = []; }
    let count = 0;
    for (const rec of Object.values(payload.pages || {})) {
      const prev = this.state.pages[rec.id];
      this.state.pages[rec.id] = Object.assign(emptyRecord(), rec, {
        version: prev ? Math.max(prev.version, rec.version || 0) : rec.version || 1,
        createdAt: rec.createdAt || new Date().toISOString(),
        modifiedAt: new Date().toISOString(),
      });
      count++;
    }
    if (Array.isArray(payload.revisions)) {
      const known = new Set(this.state.revisions.map((r) => r.id));
      for (const r of payload.revisions) if (!known.has(r.id)) this.state.revisions.push(r);
    }
    this._reindex();
    await this._maybePersist();
    return { imported: count, mode };
  }

  /** Import the legacy files an older Youst install left behind. */
  async migrateLegacy(legacy, { actor = 'migration' } = {}) {
    const report = { imported: 0, ambiguous: [], skipped: [] };
    const pages = legacy.pages || [];
    for (const p of pages) {
      if (!p || !p.url) { report.skipped.push(p); continue; }
      const existing = this.byUrl(p.url);
      const clash = existing && existing.title && p.title && existing.title !== p.title;
      if (clash) report.ambiguous.push({ url: p.url, kept: existing.title, found: p.title });
      await this.put({
        url: p.url, slug: p.slug || slugOf(p.url),
        // never reset what is already stored: a clash keeps the existing value
        title: clash ? existing.title : (p.title || null),
        description: clash ? (existing.description || p.description || null) : (p.description || null),
        canonical: p.canonical || (existing && existing.canonical) || null,
        robots: p.robots || (existing && existing.robots) || null,
        keyphrase: p.keyphrase || (existing && existing.keyphrase) || '',
        keyphrases: Array.isArray(p.keyphrases) ? p.keyphrases : (existing && existing.keyphrases) || [],
        states: { title: 'source', description: 'source' },
        origin: 'import',
      }, { actor, source: 'legacy' });
      report.imported++;
    }
    return report;
  }
}

function pick(rec) {
  const out = {};
  for (const k of ['title', 'description', 'canonical', 'robots', 'keyphrase', 'keyphrases', 'relatedKeyphrases', 'synonyms', 'og', 'twitter', 'schema', 'hreflang', 'cornerstone', 'locale', 'contentType', 'slug', 'url', 'status', 'states', 'websiteId', 'sourceId']) {
    if (rec[k] !== undefined) out[k] = rec[k];
  }
  return out;
}

const slugOf = (url) => String(url).replace(/\/$/, '').split('/').pop() || '';

function closest(page, candidates) {
  const slug = slugOf(page.url);
  let best = null, bestScore = 0;
  for (const url of candidates) {
    const s = slugOf(url);
    const score = commonPrefix(slug, s) / Math.max(slug.length, s.length, 1);
    if (score > bestScore) { bestScore = score; best = url; }
  }
  return bestScore >= 0.5 ? best : null;
}

function commonPrefix(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

export default BaseStore;
