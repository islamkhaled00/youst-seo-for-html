/**
 * youst — build integration for the persistent SEO store.
 *
 * Commands: init · scan · analyze · apply · verify · export · import · history · rollback · remap
 * Exit codes: 0 ok · 1 findings/failures · 2 usage error
 */
import fs from 'node:fs';
import path from 'node:path';
import { openStore, resolveMetadata, hashContent, ENGINE_VERSION } from '@youst/store';

const settingsCache = new Map();
/** Website-specific settings, cached per run; falls back to the adapter's site object. */
async function siteSettings(store, websiteId, cache) {
  // A run-scoped cache: settings may change between apply runs in the same process.
  const base = store.getSite ? store.getSite() : {};
  if (!websiteId || typeof store.settingsFor !== 'function') return base;
  if (cache.has(websiteId)) return cache.get(websiteId);
  const own = (await store.settingsFor(websiteId)) || {};
  const merged = Object.assign({}, base, own, {
    name: own.name || base.name || '',
    baseUrl: own.baseUrl || base.baseUrl || '',
    sep: own.sep || base.sep || ' – ',
    defaults: Object.assign({}, base.defaults || {}, own.defaults || {}),
    templates: Object.assign({}, base.templates || {}, own.templates || {}),
  });
  cache.set(websiteId, merged);
  return merged;
}
import { analyzePage, measure } from '@youst/core';
import { setHead, valuesFromResolved } from './head.mjs';

const SKIP = new Set(['_next', 'assets', 'img', 'media', 'fonts', 'static', 'node_modules', '.git']);

export function walkSite(dir) {
  const out = [];
  const rec = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!SKIP.has(e.name) && !e.name.startsWith('.')) rec(path.join(d, e.name)); continue; }
      if (/index\.html?$/i.test(e.name)) out.push(path.join(d, e.name));
    }
  };
  rec(path.resolve(dir));
  return out;
}

export const urlOf = (file, dir) => '/' + path.relative(dir, file).split(path.sep).join('/').replace(/(^|\/)index\.html?$/i, '$1');
const slugOf = (url) => String(url).replace(/\/$/, '').split('/').pop() || '';
const typeOf = (url) => {
  const seg = String(url).split('/').filter(Boolean)[0] || 'page';
  return ({ factories: 'factory', industrial_products: 'product', products: 'product', projects: 'project', news: 'article', offers: 'offer', tenders: 'tender', 'tender-item': 'tender', awards: 'award', events: 'event', governorates: 'governorate', 'industrial-zones': 'zone', en: 'page' })[seg] || 'page';
};

const textOf = (html) => html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const firstSentence = (html) => {
  const body = (html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i) || [])[1] || html;
  const t = textOf(body);
  const s = t.split(/(?<=[.!؟])\s/)[0] || t;
  return s.length > 158 ? s.slice(0, 158).replace(/\s\S*$/, '') : s;
};
const h1Of = (html) => {
  const m = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  return m ? textOf(m[1]) : '';
};

/* ------------------------------------------------------------------ */

export async function scan({ site, store, actor = 'cli' }) {
  const root = path.resolve(site);
  const files = walkSite(root);
  const base = store.getSite().baseUrl.replace(/\/$/, '');
  const report = { pages: files.length, created: 0, updated: 0, obsolete: [], redirects: [] };
  const urls = [];

  await store.batch(async () => {
  for (const file of files) {
    const url = urlOf(file, root);
    urls.push(url);
    const html = fs.readFileSync(file, 'utf8');
    const hash = hashContent(html);
    const existing = store.byUrl(url);
    const payload = {
      url,
      slug: existing ? existing.slug : slugOf(url),
      contentType: existing ? existing.contentType : typeOf(url),
      contentHash: hash,
      canonical: existing ? existing.canonical : (base ? base + url : null),
      sourceId: existing ? existing.sourceId : url,
    };
    const r = await store.put(payload, { actor, source: 'scan' });
    if (r.created) report.created++;
    else if (r.revision) report.updated++;
  }

  });

  report.obsolete = store.obsolete(urls);
  report.redirects = store.redirectSuggestions(urls);
  await store.setSite({ lastScanAt: new Date().toISOString() });
  return report;
}

export async function analyze({ site, store, limit = 0, onlyStale = false, actor = 'cli' }) {
  const root = path.resolve(site);
  const files = walkSite(root);
  const report = { analyzed: 0, skipped: 0, thin: 0, errors: [] };
  let done = 0;

  await store.batch(async () => {
  for (const file of files) {
    const url = urlOf(file, root);
    const rec = store.byUrl(url);
    if (!rec) { report.skipped++; continue; }
    if (onlyStale && rec.analysis && !rec.analysisStale && rec.analysis.contentHash === rec.contentHash) { report.skipped++; continue; }
    if (limit && done >= limit) break;

    const html = fs.readFileSync(file, 'utf8');
    try {
      const res = analyzePage(html, { locale: rec.locale, keyphrase: rec.keyphrase || rec.title || '' });
      const m = measure(html);
      if (m.words < 150) report.thin++;
      await store.put(Object.assign({}, rec, {
        analysis: { engineVersion: ENGINE_VERSION, seo: res.seo, readability: res.readability, scores: res.scores, words: m.words, at: new Date().toISOString(), contentHash: rec.contentHash },
        analysisStale: false,
      }), { actor, source: 'analyze' });
      report.analyzed++; done++;
    } catch (e) {
      report.errors.push({ url, error: e.message });
    }
  }
  });
  return report;
}

/** Resolve + write the approved metadata into the built HTML. */
export async function apply({ site, store, dryRun = false, actor = 'cli', only = null }) {
  settingsCache.clear();   // settings may have changed since a previous run in this process
  const root = path.resolve(site);
  const files = walkSite(root);
  const base = store.getSite().baseUrl.replace(/\/$/, '');
  const report = { pages: files.length, changed: 0, unchanged: 0, missingRecords: [], applied: [], removed: [], writes: 0 };

  for (const file of files) {
    const url = urlOf(file, root);
    if (only && !url.includes(only)) continue;
    const rec = store.byUrl(url);
    if (!rec) { report.missingRecords.push(url); continue; }

    const html = fs.readFileSync(file, 'utf8');
    const generated = {
      title: h1Of(html),
      description: firstSentence(html),
      canonical: base ? base + url : null,
      absoluteUrl: base ? base + url : null,
    };
    const resolved = resolveMetadata(rec, await siteSettings(store, rec.websiteId, settingsCache), generated);
    const values = valuesFromResolved(resolved);
    const out = setHead(html, values, rec.states || {});

    if (out.error) continue;
    if (out.html !== html) {
      report.changed++;
      report.applied.push({ url, tags: out.applied });
      if (out.removed.length) report.removed.push({ url, tags: out.removed });
      if (!dryRun) {
        const tmp = file + '.youst-tmp';
        fs.writeFileSync(tmp, out.html);
        fs.renameSync(tmp, file);              // atomic per file
        report.writes++;
      }
    } else {
      report.unchanged++;
    }
  }
  return report;
}

/** Verify that the built HTML still matches the approved metadata. */
export async function verify({ site, store }) {
  const root = path.resolve(site);
  const files = walkSite(root);
  const base = store.getSite().baseUrl.replace(/\/$/, '');
  const drift = [];
  let checked = 0;

  for (const file of files) {
    const url = urlOf(file, root);
    const rec = store.byUrl(url);
    if (!rec) continue;
    const html = fs.readFileSync(file, 'utf8');
    const resolved = resolveMetadata(rec, await siteSettings(store, rec.websiteId, settingsCache), {
      title: h1Of(html), description: firstSentence(html), canonical: base ? base + url : null, absoluteUrl: base ? base + url : null,
    });
    const want = valuesFromResolved(resolved);
    const got = {
      title: (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || null,
      description: (html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)/i) || [])[1] || null,
      canonical: (html.match(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']*)/i) || [])[1] || null,
    };
    checked++;
    for (const k of ['title', 'description', 'canonical']) {
      if ((want[k] ?? null) !== (got[k] ?? null)) drift.push({ url, field: k, want: want[k], got: got[k] });
    }
  }
  return { checked, drift, ok: drift.length === 0 };
}

/* ------------------------------------------------------------------ */

export async function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv;
  const arg = (name, dflt = null) => {
    const i = rest.indexOf('--' + name);
    if (i < 0) return dflt;
    const v = rest[i + 1];
    return v && !v.startsWith('--') ? v : true;
  };
  const flag = (name) => rest.includes('--' + name);

  const storePath = String(arg('store', process.env.YOUST_STORE || './youst-data'));
  const sitePath = String(arg('site', process.env.YOUST_SITE || './out'));
  const actor = String(arg('actor', process.env.YOUST_ACTOR || 'cli'));

  const store = await openStore(storePath);

  switch (cmd) {
    case 'init': {
      await store.setSite({ name: String(arg('name', '')), baseUrl: String(arg('base', '')) });
      if (arg('from')) {
        const legacy = JSON.parse(fs.readFileSync(String(arg('from')), 'utf8'));
        const rep = await store.migrateLegacy(legacy, { actor });
        console.log('migrated:', rep.imported, '· ambiguous:', rep.ambiguous.length, '· skipped:', rep.skipped.length);
      }
      const rep = await scan({ site: sitePath, store, actor });
      console.log(JSON.stringify(rep, null, 2));
      await store.close();
      return 0;
    }
    case 'scan': {
      const rep = await scan({ site: sitePath, store, actor });
      console.log('pages %d · created %d · updated %d · obsolete %d · redirect suggestions %d',
        rep.pages, rep.created, rep.updated, rep.obsolete.length, rep.redirects.length);
      if (rep.obsolete.length) for (const o of rep.obsolete.slice(0, 20)) console.log('  obsolete', o.url, '→', o.current);
      if (rep.redirects.length) for (const r of rep.redirects.slice(0, 20)) console.log('  suggest ', r.from, '→', r.to);
      await store.close();
      return 0;
    }
    case 'analyze': {
      const rep = await analyze({ site: sitePath, store, limit: Number(arg('limit', 0)) || 0, onlyStale: flag('stale'), actor });
      console.log('analyzed %d · skipped %d · thin %d · errors %d', rep.analyzed, rep.skipped, rep.thin, rep.errors.length);
      await store.close();
      return rep.errors.length ? 1 : 0;
    }
    case 'apply': {
      const rep = await apply({ site: sitePath, store, dryRun: flag('dry-run'), actor, only: arg('only', null) });
      console.log('%s pages %d · changed %d · unchanged %d · missing records %d%s',
        flag('dry-run') ? 'DRY-RUN —' : 'APPLIED —', rep.pages, rep.changed, rep.unchanged, rep.missingRecords.length, flag('dry-run') ? '' : ' · writes ' + rep.writes);
      for (const a of rep.applied.slice(0, 10)) console.log('  ' + a.url + ' · ' + a.tags.join(', '));
      await store.close();
      return 0;
    }
    case 'set': {
      const url = String(arg('page', ''));
      const rec = store.byUrl(url);
      if (!rec) { console.error('no record for ' + url + ' — run `youst scan` first'); await store.close(); return 2; }
      const patch = {};
      for (const f of ['title', 'description', 'canonical', 'robots', 'keyphrase', 'locale', 'status']) {
        const v = arg(f, null);
        if (v !== null && v !== true) patch[f] = String(v);
      }
      if (arg('related', null)) patch.relatedKeyphrases = String(arg('related')).split(',').map((s2) => s2.trim()).filter(Boolean);
      if (arg('synonyms', null)) patch.synonyms = String(arg('synonyms')).split(',').map((s2) => s2.trim()).filter(Boolean);
      if (!Object.keys(patch).length) { console.error('nothing to set'); await store.close(); return 2; }
      const state = String(arg('state', 'override'));
      const states = Object.assign({}, rec.states);
      for (const k of ['title', 'description', 'canonical', 'robots']) if (k in patch) states[k] = state;
      const r = await store.setFields(rec.id, Object.assign(patch, { states, origin: 'manual' }), { actor, source: 'cli-set' });
      console.log('set', url, '·', Object.keys(patch).join(', '), '· version', r.record.version, '· revision', r.revision && r.revision.id);
      await store.close();
      return 0;
    }
    case 'verify': {
      const rep = await verify({ site: sitePath, store });
      console.log(rep.ok
        ? 'VERIFIED — ' + rep.checked + ' pages match the store'
        : 'DRIFT — ' + rep.drift.length + ' field(s) differ across ' + rep.checked + ' pages');
      for (const d of rep.drift.slice(0, 10)) console.log('  ' + d.url + ' · ' + d.field + ' want=' + JSON.stringify(d.want) + ' got=' + JSON.stringify(d.got));
      await store.close();
      return rep.ok ? 0 : 1;
    }
    case 'export':
    case 'import': {
      const file = String(arg('file', cmd === 'export' ? 'youst-export.json' : ''));
      if (cmd === 'export') { fs.writeFileSync(file, JSON.stringify(store.exportAll(), null, 2)); console.log('exported →', file); }
      else {
        if (!file || !fs.existsSync(file)) { console.error('usage: youst import --file dump.json [--mode merge|replace]'); return 2; }
        const rep = await store.importAll(JSON.parse(fs.readFileSync(file, 'utf8')), { mode: String(arg('mode', 'merge')), actor });
        console.log('imported', rep.imported, 'records ·', rep.mode);
      }
      await store.close();
      return 0;
    }
    case 'history': {
      const url = arg('page', null);
      const rec = url ? store.byUrl(String(url)) : null;
      const rows = rec ? store.history(rec.id) : store.state.revisions.slice(-20).reverse();
      for (const r of rows) console.log(r.id, r.at, r.op, r.actor, r.pageId, Object.keys(r.diff || {}).join(','));
      await store.close();
      return 0;
    }
    case 'rollback': {
      const url = String(arg('page', '')), rev = String(arg('rev', ''));
      const rec = store.byUrl(url);
      if (!rec || !rev) { console.error('usage: youst rollback --page /url/ --rev <revisionId>'); return 2; }
      await store.rollback(rec.id, rev, { actor });
      console.log('rolled back', url, 'to', rev, '— as a new revision');
      await store.close();
      return 0;
    }
    case 'remap': {
      const from = String(arg('from', '')), to = String(arg('to', ''));
      const rec = store.byUrl(from);
      if (!rec || !to) { console.error('usage: youst remap --from /old/ --to /new/'); return 2; }
      await store.remap(rec.id, to, { actor });
      console.log('remapped', from, '→', to, '(id kept:', rec.id + ')');
      await store.close();
      return 0;
    }
    default:
      console.log('youst <init|scan|analyze|apply|verify|export|import|history|rollback|remap> [--site dir] [--store dir] [--base url] [--dry-run]');
      await store.close();
      return cmd ? 2 : 0;
  }
}

export default { main };
