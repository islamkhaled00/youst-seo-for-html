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
// Narrow subpath import: the store needs one pure function, not the whole engine (the wasm loader
// must never be pulled in by opening a store).
import { normaliseHeadings } from '@rankmadar/core/lib/headings.mjs';
import { SCHEMA_VERSION, ENGINE_VERSION, emptyRecord, pageIdFor, newRevisionId, changedFields, WRITABLE,
  ANALYSIS_INPUTS, newWebsiteId, normaliseBaseUrl, websiteSlug, normaliseRoot } from './schema.mjs';

/** Pagination defaults for `selectPages`, shared by the API and the CLI. */
export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 500;
export const PAGE_SORTS = Object.freeze(['url', '-url', 'title', '-title', 'modified', '-modified', 'version', '-version']);

export class BaseStore {
  constructor(options = {}) {
    this.options = options;
    this.state = {
      schemaVersion: SCHEMA_VERSION,
      site: { id: 'site', name: '', baseUrl: '', defaults: {}, templates: {} },
      websites: {},       // registered websites: id → {id, name, baseUrl, root, source, createdAt}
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
    // Two indexes: `siteUrls` is the correct one (a URL is only unique INSIDE a website — `/about/`
    // exists on every site), `urls` is the historical single-site index kept so older callers keep
    // working. First writer wins in the global index, so it never flips between two websites.
    this.state.urls = {};
    this.state.siteUrls = {};
    for (const [id, p] of Object.entries(this.state.pages)) this._index(p, id);
    this.state.revisions.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.seq - b.seq));
  }

  /** Point the URL indexes at `id` (current URL and every historical URL). */
  _index(rec, id = rec.id) {
    this.state.siteUrls = this.state.siteUrls || {};
    for (const url of [rec.url, ...(rec.historicalUrls || [])]) {
      if (!url) continue;
      this.state.siteUrls[(rec.websiteId || '') + '|' + url] = id;
      if (!this.state.urls[url]) this.state.urls[url] = id;
    }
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

  /* ---------------- websites ---------------- */
  /**
   * The page store's own website registry.
   *
   * A page record carries `websiteId`, and the admin/editor read pages through
   * `GET /websites/:wid/pages`. The two can only agree when the writer knows the website's *real*
   * id (`web_…`, minted by the identity store). The registry is how the page store learns it:
   * `rankmadar scan --identity <file>` registers every website the identity knows, `--website <id>`
   * registers one an operator named, and `--create-website` mints a new one. Nothing is guessed
   * from the legacy `site.id` — that fallback is exactly the defect (`websiteId: "site"` on every
   * scanned page, invisible in every website inventory).
   */
  async listWebsites() {
    return Object.values(this.state.websites || {})
      .map((w) => Object.assign({ source: 'registry' }, w))
      .sort((a, b) => (String(a.name || a.id) < String(b.name || b.id) ? -1 : 1));
  }

  async getWebsite(id) {
    if (!id) return null;
    return (this.state.websites || {})[id] || null;
  }

  /** Create or update one website. The id is preserved; an unknown id must be supplied explicitly. */
  async registerWebsite({ id = null, name = '', baseUrl = '', root = '', source = 'manual' } = {}) {
    this.state.websites = this.state.websites || {};
    const key = id || newWebsiteId();
    const prev = this.state.websites[key] || null;
    const rec = {
      id: key,
      name: name || (prev && prev.name) || '',
      baseUrl: baseUrl || (prev && prev.baseUrl) || '',
      root: root || (prev && prev.root) || '',
      source: source || (prev && prev.source) || 'manual',
      createdAt: (prev && prev.createdAt) || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.state.websites[key] = rec;
    await this._maybePersist();
    return rec;
  }

  /**
   * Resolve ONE website, or say why it cannot be resolved.
   *
   * Query fields, tried in this order: `id`, `url`/`baseUrl`, `host`, `name`, `slug`, `root`.
   * Within a field an exact match wins; two matches at the same level are an error
   * (`EWEBSITEAMBIGUOUS`) rather than a coin flip. With `create: true` and nothing matching, a
   * website is registered from the query's own name/baseUrl — never silently, and never with an
   * id invented on the caller's behalf when `query.id` was given.
   *
   * @returns {{website, matchedBy, created:boolean}}
   */
  async resolveWebsite(query = {}, { create = false } = {}) {
    const sites = Object.values(this.state.websites || {});
    const q = query || {};
    const wantUrl = normaliseBaseUrl(q.url || q.baseUrl || '');
    const tiers = [];
    if (q.id) tiers.push(['id', (w) => w.id === String(q.id)]);
    if (wantUrl) tiers.push(['url', (w) => normaliseBaseUrl(w.baseUrl) === wantUrl]);
    if (q.host) {
      const host = String(q.host).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      tiers.push(['host', (w) => normaliseBaseUrl(w.baseUrl).split('/')[0] === host]);
    }
    if (q.name) {
      const name = String(q.name).trim().toLowerCase();
      tiers.push(['name', (w) => String(w.name || '').trim().toLowerCase() === name]);
    }
    if (q.slug) {
      const slug = String(q.slug).replace(/^\/|\/$/g, '').toLowerCase();
      tiers.push(['slug', (w) => websiteSlug(w.baseUrl) === slug || String(w.name || '').toLowerCase().replace(/\s+/g, '-') === slug]);
    }
    if (q.root) {
      const root = normaliseRoot(q.root);
      tiers.push(['root', (w) => normaliseRoot(w.root) === root]);
    }
    if (q.any) {
      const any = String(q.any).trim();
      tiers.push(['any:id', (w) => w.id === any]);
      tiers.push(['any:url', (w) => normaliseBaseUrl(w.baseUrl) === normaliseBaseUrl(any)]);
      tiers.push(['any:name', (w) => String(w.name || '').trim().toLowerCase() === any.toLowerCase()]);
      tiers.push(['any:slug', (w) => websiteSlug(w.baseUrl) === any.replace(/^\/|\/$/g, '').toLowerCase()]);
      tiers.push(['any:root', (w) => normaliseRoot(w.root) === normaliseRoot(any)]);
    }

    for (const [matchedBy, test] of tiers) {
      const hits = sites.filter(test);
      if (hits.length === 1) return { website: hits[0], matchedBy, created: false };
      if (hits.length > 1) {
        const e = new Error('EWEBSITEAMBIGUOUS: ' + hits.length + ' websites match ' + JSON.stringify(matchedBy)
          + ' — ' + hits.map((h) => h.id + ' (' + (h.name || h.baseUrl || '?') + ')').join(', '));
        e.code = 'EWEBSITEAMBIGUOUS';
        e.candidates = hits.map((h) => ({ id: h.id, name: h.name, baseUrl: h.baseUrl, root: h.root }));
        throw e;
      }
    }

    if (!create) {
      const e = new Error('EWEBSITENOTFOUND: no registered website matches ' + JSON.stringify(q)
        + (sites.length ? ' — registered: ' + sites.map((w) => w.id + ' (' + (w.name || w.baseUrl || '?') + ')').join(', ') : ' — none registered'));
      e.code = 'EWEBSITENOTFOUND';
      e.registered = sites.map((w) => ({ id: w.id, name: w.name, baseUrl: w.baseUrl, root: w.root }));
      throw e;
    }

    const created = await this.registerWebsite({
      id: q.id || null,
      name: q.name || q.any || '',
      baseUrl: q.baseUrl || q.url || '',
      root: q.root || '',
      source: 'created',
    });
    return { website: created, matchedBy: 'created', created: true };
  }

  /**
   * The `websiteId` a write belongs to.
   *
   * Explicit wins. With no explicit id: a store with exactly one registered website uses it, a
   * store with several refuses to guess (`EWEBSITEREQUIRED`), and a store with no registry at all
   * stays in legacy single-site mode (`site`), which the CLI announces on stderr. The old code did
   * the last of these for every store, which is why scanned pages never reached an inventory.
   */
  async _websiteIdForWrite(input) {
    if (input && input.websiteId) {
      // A record being updated keeps the website it already belongs to, even when its id is not in
      // the registry yet (a legacy row): refusing there would block every edit of legacy data.
      return input.websiteId;
    }
    const sites = Object.values(this.state.websites || {});
    if (sites.length === 1) return sites[0].id;
    if (sites.length > 1) {
      const e = new Error('EWEBSITEREQUIRED: this store holds ' + sites.length + ' websites ('
        + sites.map((w) => w.id).join(', ') + '); pass an explicit websiteId');
      e.code = 'EWEBSITEREQUIRED';
      e.candidates = sites.map((w) => ({ id: w.id, name: w.name }));
      throw e;
    }
    return this.state.site.id;
  }

  /**
   * Adopt pages stored under the wrong website id — the legacy-adoption path.
   *
   * The page id is derived from `websiteId|sourceId`, so adopting a page re-keys it. Nothing is
   * thrown away: the record moves, its revisions follow it (`history(pageId)` keeps working), and
   * an `adopt` revision records the move. When the same page is already stored under the target id,
   * the two are merged — the target keeps its newer fields, missing values are filled from the
   * legacy row, versions do not go backwards, and both revision sets survive under the new id.
   *
   * @param {object} opts
   * @param {string} opts.websiteId   the website that should own these pages
   * @param {string[]|null} opts.from website ids to adopt from; default = every id that is not
   *                                  registered (`site` and any other unknown id)
   * @param {boolean} opts.dryRun     report the plan, change nothing
   * @returns {{websiteId, moved, merged, skipped, dryRun}} with the real ids in `moved`
   */
  async adoptOrphanPages({ websiteId, from = null, dryRun = false, actor = 'adoption' } = {}) {
    const target = await this.getWebsite(websiteId);
    if (!target) {
      const e = new Error('EWEBSITENOTFOUND: cannot adopt into unregistered website ' + JSON.stringify(websiteId));
      e.code = 'EWEBSITENOTFOUND';
      throw e;
    }
    const known = new Set(Object.keys(this.state.websites || {}));
    const fromSet = Array.isArray(from) && from.length ? new Set(from.map(String)) : null;
    const candidates = Object.values(this.state.pages).filter((p) => {
      if (!p.websiteId) return true;                                     // never assigned
      if (p.websiteId === websiteId) return false;
      return fromSet ? fromSet.has(p.websiteId) : !known.has(p.websiteId); // legacy/unknown ids only
    });

    const moved = [], merged = [], skipped = [];
    for (const p of candidates) {
      const sourceId = p.sourceId || p.url;
      const newId = pageIdFor(websiteId, sourceId);
      if (newId === p.id) { skipped.push({ id: p.id, url: p.url, reason: 'already-adopted' }); continue; }
      const existing = this.state.pages[newId] || null;
      moved.push({ from: p.id, to: newId, url: p.url, fromWebsiteId: p.websiteId || null, merged: !!existing });
      if (dryRun) continue;

      if (existing) {
        // Same page stored twice: keep the target's values, fill only what it is missing.
        const filled = Object.assign({}, existing);
        for (const [k, v] of Object.entries(p)) {
          if (filled[k] === null || filled[k] === undefined || filled[k] === '') filled[k] = v;
        }
        filled.id = newId;
        filled.websiteId = websiteId;
        filled.sourceId = existing.sourceId || sourceId;
        filled.version = Math.max(existing.version || 0, p.version || 0) + 1;
        filled.createdAt = existing.createdAt || p.createdAt;
        filled.modifiedAt = new Date().toISOString();
        this.state.pages[newId] = filled;
        delete this.state.pages[p.id];
        await this._repointRevisions(p.id, newId, websiteId);
        this._addRevision(filled, existing, { actor, source: 'adopt', op: 'adopt', diff: changedFields(existing, filled) });
        merged.push({ from: p.id, to: newId, url: p.url });
      } else {
        const rec = Object.assign({}, p, { id: newId, websiteId, modifiedAt: new Date().toISOString() });
        delete this.state.pages[p.id];
        this.state.pages[newId] = rec;
        await this._repointRevisions(p.id, newId, websiteId);
        this._addRevision(rec, p, { actor, source: 'adopt', op: 'adopt', diff: { websiteId: { from: p.websiteId || null, to: websiteId } } });
      }
    }
    if (!dryRun && moved.length) {
      this._reindex();
      await this._maybePersist();
    }
    return { websiteId, moved, merged, skipped, dryRun: !!dryRun, from: fromSet ? [...fromSet] : null };
  }

  /** Pages whose website id no registered website claims — what `adoptOrphanPages` would move. */
  async orphanPages() {
    const known = new Set(Object.keys(this.state.websites || {}));
    return Object.values(this.state.pages).filter((p) => !p.websiteId || !known.has(p.websiteId));
  }

  /** Move a page's revision history to its new page id. Adapters may override (SQL). */
  async _repointRevisions(fromId, toId, websiteId) {
    for (const r of this.state.revisions) {
      if (r.pageId === fromId) {
        r.pageId = toId;
        r.websiteId = websiteId;
      }
    }
  }

  /**
   * One website's pages, searched and paginated — the API's page-selection query.
   *
   * `search` is a case-insensitive substring over url, title, description, keyphrase and slug; an
   * empty search is every page. `sort` is one of PAGE_SORTS (url is the deterministic default, with
   * the page id as tie-break so two calls never disagree). `total` is the match count BEFORE the
   * page window, so a UI can render "1–20 of 340" without a second call.
   */
  async selectPages(websiteId, opts = {}) {
    const { needle, wantStatus, wantStale, contentType, sort, lim, off } = normalisePageQuery(opts);
    let rows = Object.values(this.state.pages).filter((r) => {
      if (websiteId && r.websiteId !== websiteId) return false;
      if (contentType && r.contentType !== contentType) return false;
      if (wantStatus && wantStatus !== 'all' && String(r.status || '').toLowerCase() !== wantStatus) return false;
      if (wantStale !== null && !!r.analysisStale !== wantStale) return false;
      if (!needle) return true;
      return [r.url, r.title, r.description, r.keyphrase, r.slug]
        .some((v) => String(v == null ? '' : v).toLowerCase().includes(needle));
    });

    rows = rows.sort(pageComparator(sort));
    const total = rows.length;
    const page = rows.slice(off, off + lim);
    return {
      rows: page, total, limit: lim, offset: off,
      hasMore: off + page.length < total,
      websiteId, search: needle, sort: PAGE_SORTS.includes(sort) ? sort : 'url',
    };
  }

  /**
   * The tenant-scoped form of `selectPages`. The single-file adapters hold one tenant, so they
   * delegate; PostgreSQL overrides this to read through the caller's organization scope.
   */
  async selectPagesTenant(orgIds, websiteId, opts = {}) {
    return this.selectPages(websiteId, opts);
  }

  /* ---------------- pages ---------------- */
  get(id) { return this.state.pages[id] || null; }

  /**
   * The page at `url` — inside one website when `websiteId` is given, otherwise the legacy global
   * index. Scoping matters: two websites routinely own the same path, and a scan that looked up a
   * URL globally could copy another website's `canonical`/`sourceId` into a new record.
   */
  byUrl(url, websiteId = null) {
    if (websiteId !== null && websiteId !== undefined) {
      const scoped = this.state.siteUrls && this.state.siteUrls[(websiteId || '') + '|' + url];
      return scoped ? (this.state.pages[scoped] || null) : null;
    }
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
  async put(input, { actor = 'system', source = 'manual', expectedVersion = null, op = null, revisionExtra = null } = {}) {
    const websiteId = await this._websiteIdForWrite(input);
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
      // One canonical outline shape whatever the writer supplied (objects from the scanner,
      // `'## Title'` strings from the editor) — every adapter then persists the same thing.
      headings: input.headings !== undefined ? normaliseHeadings(input.headings) : ((prev && prev.headings) || []),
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
    } else if (prev && !input.analysis) {
      // No new analysis came with this write: if an input the analysis was computed from moved
      // (title, description, keyphrase, slug, content hash, heading outline), the stored numbers no
      // longer describe the record. A writer that DOES bring an analysis (analyze, bulk) sets
      // `analysisStale` itself and is never second-guessed here.
      // `headings` is normalised to `[]` before comparing: a record written before the field
      // existed has no outline rather than an empty one, and that is not a change.
      const value = (rec, k) => (k === 'headings' ? (rec.headings || []) : (rec[k] ?? null));
      const moved = ANALYSIS_INPUTS.filter((k) => JSON.stringify(value(prev, k)) !== JSON.stringify(value(next, k)));
      if (moved.length) next.analysisStale = true;
    }
    for (const k of WRITABLE) if (!(k in next)) next[k] = prev ? prev[k] : emptyRecord()[k];

    this.state.pages[id] = next;
    this._index(next, id);

    const diff = changedFields(prev, next);
    let revision = null;
    // `op` is an explicit "this write is an event, record it" — a publish that changes no metadata
    // field is still a publish, and its audit trail must exist.
    if (!prev || op || Object.keys(diff).length) {
      revision = this._addRevision(next, prev, { actor, source, diff, op: op || (prev ? 'update' : 'create'), extra: revisionExtra });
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
  _addRevision(record, prev, { actor, source, diff, op, extra = null }) {
    const rev = Object.assign({}, extra || {}, {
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
    });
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
    this._index(r.record, pageId);
    await this._maybePersist();
    return r;
  }

  /**
   * Every stored URL (current or historical) that the fresh build does not
   * contain. A moved page therefore reports its old URL, not itself.
   */
  obsolete(builtUrls, websiteId = null) {
    const set = new Set(builtUrls);
    const out = [];
    for (const p of Object.values(this.state.pages)) {
      if (websiteId !== null && websiteId !== undefined && p.websiteId !== websiteId) continue;
      for (const u of new Set([p.url, ...(p.historicalUrls || [])])) {
        if (u && !set.has(u)) out.push({ url: u, pageId: p.id, current: p.url });
      }
    }
    return out;
  }

  /** Redirect suggestions: old URL → closest current URL (never a loop). */
  redirectSuggestions(builtUrls, websiteId = null) {
    const set = new Set(builtUrls);
    const out = [];
    for (const o of this.obsolete(builtUrls, websiteId)) {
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
        headings: normaliseHeadings(rec.headings),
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

  /** Import the legacy files an older RankMadar install left behind. */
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

/** Clamp a caller's `limit` into the documented window; `Number(null) === 0` must not mean "zero rows". */
export function clampPageLimit(value, fallback = DEFAULT_PAGE_LIMIT, max = MAX_PAGE_LIMIT) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

/**
 * Normalise the page-selection query ONCE, so every adapter filters the same request the same way.
 * `q` and `search` are accepted as synonyms — the editor shell offers one box and the API documents
 * the long name.
 */
export function normalisePageQuery(opts = {}) {
  const o = opts || {};
  const search = o.search != null ? o.search : (o.q != null ? o.q : '');
  const staleRaw = o.stale;
  return {
    needle: String(search == null ? '' : search).trim().toLowerCase(),
    wantStatus: String(o.status == null ? '' : o.status).trim().toLowerCase(),
    wantStale: staleRaw === null || staleRaw === undefined || staleRaw === '' ? null
      : (staleRaw === true || staleRaw === 'true' || staleRaw === '1' || staleRaw === 'stale'),
    contentType: String(o.contentType == null ? '' : o.contentType).trim(),
    sort: PAGE_SORTS.includes(o.sort) ? o.sort : 'url',
    lim: clampPageLimit(o.limit),
    off: Number.isFinite(Number(o.offset)) && Number(o.offset) > 0 ? Math.floor(Number(o.offset)) : 0,
  };
}

/**
 * The SQL expression a page query sorts by. Kept next to `normalisePageQuery` so the PostgreSQL
 * adapter and the in-memory one order rows identically — including the id tie-break, which is what
 * makes offset pagination stable across requests.
 */
export function pageSortSql(sort) {
  const key = PAGE_SORTS.includes(sort) ? sort : 'url';
  const dir = key.startsWith('-') ? 'DESC' : 'ASC';
  const field = key.replace(/^-/, '');
  const expr = field === 'modified' ? "coalesce(record->>'modifiedAt','')"
    : field === 'version' ? 'version'
      : field === 'title' ? "lower(coalesce(record->>'title',''))"
        : "coalesce(record->>'url','')";
  return { expr, dir };
}

/** Deterministic ordering for `selectPages`; the page id breaks every tie. */
function pageComparator(sort) {
  const key = PAGE_SORTS.includes(sort) ? sort : 'url';
  const desc = key.startsWith('-');
  const field = key.replace(/^-/, '');
  const value = (r) => {
    if (field === 'modified') return r.modifiedAt || '';
    if (field === 'version') return r.version || 0;
    if (field === 'title') return String(r.title || '').toLowerCase();
    return String(r.url || '');
  };
  return (a, b) => {
    const va = value(a), vb = value(b);
    const cmp = va < vb ? -1 : va > vb ? 1 : 0;
    if (cmp !== 0) return desc ? -cmp : cmp;
    return String(a.id) < String(b.id) ? -1 : 1;
  };
}

function pick(rec) {
  const out = {};
  for (const k of ['title', 'description', 'canonical', 'robots', 'keyphrase', 'keyphrases', 'relatedKeyphrases', 'synonyms', 'og', 'twitter', 'schema', 'hreflang', 'cornerstone', 'locale', 'contentType', 'slug', 'url', 'status', 'states', 'websiteId', 'sourceId', 'headings', 'images',
    // The publish audit (file, region, bytes, backup, revision, actor, time) travels with the record:
    // it is what `history` shows and what `restore … {revision}` reads to find its backup.
    'publish']) {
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
