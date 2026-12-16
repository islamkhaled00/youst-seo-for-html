/**
 * rankmadar — build integration for the persistent SEO store.
 *
 * Commands: init · scan · analyze · apply · verify · export · import · history · rollback · remap
 * Exit codes: 0 ok · 1 findings/failures · 2 usage error
 */
import fs from 'node:fs';
import path from 'node:path';
import { openStore, resolveMetadata, hashContent, ENGINE_VERSION } from '@rankmadar/store';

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
import { measure, htmlToText, headingOutline, headingLines, headingText } from '@rankmadar/core';
import { analyzeIndependent } from '@rankmadar/core/lib/independent-analysis.mjs';
import { setHead, valuesFromResolved, h1Of, firstSentence } from './head.mjs';
import { envGet } from '@rankmadar/brand';
import { IDENTITY_JSON, IDENTITY_JSON_LEGACY } from '@rankmadar/brand';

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



/* ------------------------------------------------------------------ */

/* ------------------------------ websites: which id does a scan write? ------------------------- */

/**
 * Where an installation keeps its identity document, most specific first.
 *
 * The page store knows page records; the *website ids* (`web_…`) live in the identity store the
 * server creates. `rankmadar scan` therefore looks for that document next to its own store — the
 * documented layout is `<data>/seo/rankmadar-seo.json` beside `<data>/identity/rankmadar-identity.json` —
 * and only then falls back to the page store's own registry. Nothing is guessed: an identity file
 * that is found is named in the output, and a scan that cannot name a website says so instead of
 * writing `websiteId: "site"` for pages no inventory will ever list.
 */
export function defaultIdentityPaths(storeTarget, siteTarget = null) {
  const out = [];
  const t = String(storeTarget || '');
  const isFile = /\.(json|db|sqlite3?)$/i.test(t);
  const dir = isFile ? path.dirname(t) : t;
  out.push(path.join(dir, 'identity', IDENTITY_JSON));
  out.push(path.join(dir, IDENTITY_JSON));
  out.push(path.join(path.dirname(dir), 'identity', IDENTITY_JSON));
  out.push(path.join(path.dirname(dir), IDENTITY_JSON));
  // An installation created before the rename keeps its identity under the old file name.
  out.push(path.join(dir, 'identity', IDENTITY_JSON_LEGACY));
  out.push(path.join(dir, IDENTITY_JSON_LEGACY));
  out.push(path.join(path.dirname(dir), 'identity', IDENTITY_JSON_LEGACY));
  out.push(path.join(path.dirname(dir), IDENTITY_JSON_LEGACY));
  const data = envGet('DATA') && path.join(envGet('DATA'), 'identity', IDENTITY_JSON);
  if (data) out.push(data);
  if (siteTarget) out.push(path.join(path.resolve(siteTarget), '..', 'identity', IDENTITY_JSON));
  return [...new Set(out)];
}

/** The websites an identity document names — `{id, name, baseUrl, root}`, nothing else. */
export function readIdentityWebsites(file) {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!doc || typeof doc !== 'object') throw new Error('invalid identity document: ' + file);
  const websites = Array.isArray(doc.websites) ? doc.websites : [];
  return websites
    .filter((w) => w && typeof w.id === 'string' && w.id)
    .map((w) => ({ id: w.id, name: w.name || '', baseUrl: w.baseUrl || '', root: w.root || '' }));
}

/** Copy the identity's websites into the page store's registry (idempotent). */
export async function syncWebsites(store, websites) {
  const registered = [];
  for (const w of websites) {
    const rec = await store.registerWebsite(Object.assign({ source: 'identity' }, w));
    registered.push(rec);
  }
  return registered;
}

/**
 * Decide which website the pages of `site` belong to.
 *
 * Order, and why:
 *   1. `--website <id|url|name|slug|root>` — the operator said it;
 *   2. the folder the pages live in (`root`) — the identity records the site root, so a scan of
 *      that folder is unambiguous;
 *   3. exactly ONE registered website — nothing else it could be;
 *   … and when none of those hold, legacy single-site mode (`site`), announced on stderr, or a hard
 *   error with `--require-website`. A store with several websites never silently picks one.
 */
export async function resolveScanWebsite({
  store, site, storePath = null, website = null, identity = null,
  createWebsite = false, base = null, name = null, requireWebsite = false,
} = {}) {
  const root = path.resolve(String(site));
  const out = { websiteId: null, matchedBy: null, identityFile: null, registered: [], created: false, legacy: false };

  // 1. Load the identity document, if there is one. `identity: false` means "do not look for one"
  //    (the CLI's `--no-identity`), which is how a single-site install stays single-site on purpose.
  let identityFile = identity === false ? null : (identity ? path.resolve(String(identity)) : null);
  if (identityFile && !fs.existsSync(identityFile)) throw new Error('identity document not found: ' + identityFile);
  if (!identityFile && identity !== false) {
    identityFile = defaultIdentityPaths(storePath || (store.file || store.dir || process.cwd()), site)
      .find((p) => fs.existsSync(p)) || null;
  }
  if (identityFile) {
    out.identityFile = identityFile;
    const sites = readIdentityWebsites(identityFile);
    out.registered = await syncWebsites(store, sites);
  } else {
    out.registered = await store.listWebsites();
  }

  const known = await store.listWebsites();
  const explicit = website && website !== true ? String(website) : null;

  // 2. The operator named a website.
  if (explicit) {
    try {
      const r = await store.resolveWebsite({ any: explicit });
      out.websiteId = r.website.id;
      out.matchedBy = r.matchedBy;
      out.website = r.website;
      return out;
    } catch (e) {
      if (e.code === 'EWEBSITEAMBIGUOUS') throw e;
      if (e.code !== 'EWEBSITENOTFOUND') throw e;
      if (createWebsite) {
        const looksLikeId = /^web_/.test(explicit);
        const r = await store.resolveWebsite({
          id: looksLikeId ? explicit : null,
          name: looksLikeId ? null : explicit,
          baseUrl: base || (looksLikeId ? '' : (/^https?:\/\//.test(explicit) ? explicit : '')),
        }, { create: true });
        out.websiteId = r.website.id;
        out.matchedBy = 'created';
        out.created = true;
        out.website = r.website;
        return out;
      }
      // An id nobody registered is still the operator's answer when it cannot be contradicted:
      // accept it, register it, and say so. Anything else (a name, a URL) must be created.
      if (/^web_/.test(explicit)) {
        const rec = await store.registerWebsite({ id: explicit, name: name || '', baseUrl: base || '', root, source: 'cli-flag' });
        out.websiteId = rec.id;
        out.matchedBy = 'cli-flag';
        out.website = rec;
        return out;
      }
      const e2 = new Error(
        'EWEBSITENOTFOUND: --website ' + JSON.stringify(explicit) + ' matches no registered website'
        + (known.length ? ' (' + known.map((w) => w.id + ' ' + (w.name || w.baseUrl || '?')).join(', ') + ')' : '')
        + '. Pass the website id, add --create-website, or point --identity at the installation\'s rankmadar-identity.json.',
      );
      e2.code = 'EWEBSITENOTFOUND';
      throw e2;
    }
  }

  // 3. The folder the pages live in.
  if (known.some((w) => w.root)) {
    try {
      const r = await store.resolveWebsite({ root });
      out.websiteId = r.website.id;
      out.matchedBy = r.matchedBy;
      out.website = r.website;
      return out;
    } catch (e) {
      if (e.code !== 'EWEBSITENOTFOUND') throw e;
    }
  }

  // 4. Exactly one website, or an explicit creation.
  if (known.length === 1) {
    out.websiteId = known[0].id;
    out.matchedBy = 'only-website';
    out.website = known[0];
    return out;
  }
  if (known.length > 1 && createWebsite) {
    const r = await store.registerWebsite({
      name: name || path.basename(root), baseUrl: base || '', root, source: 'created',
    });
    out.websiteId = r.id;
    out.matchedBy = 'created';
    out.created = true;
    out.website = r;
    return out;
  }
  if (known.length > 1) {
    const e = new Error(
      'EWEBSITEREQUIRED: this store holds ' + known.length + ' websites ('
      + known.map((w) => w.id + ' ' + (w.name || w.baseUrl || '?')).join(', ')
      + ') and none of them claims the folder ' + root
      + '. Pass --website <id|url|name> (or set the website\'s root) so the scan cannot guess wrong.',
    );
    e.code = 'EWEBSITEREQUIRED';
    e.candidates = known;
    throw e;
  }

  // 5. Legacy single-site mode: no website is known at all.
  if (requireWebsite) {
    const e = new Error('EWEBSITEREQUIRED: no website is registered for this store. Pass --identity <file>, '
      + '--website <id|url>, or --create-website so the scanned pages land in an inventory.');
    e.code = 'EWEBSITEREQUIRED';
    throw e;
  }
  out.websiteId = store.state.site.id;
  out.matchedBy = 'legacy-single-site';
  out.legacy = true;
  return out;
}

/** Pages whose website id no registered website claims — the rows no inventory can show. */
export async function legacyPages(store) {
  return typeof store.orphanPages === 'function' ? store.orphanPages() : [];
}

export async function scan({ site, store, actor = 'cli', website = null, identity = null, storePath = null,
  createWebsite = false, base = null, name = null, requireWebsite = false, adoptLegacy = false,
  from = null, orgIds = null, dryRunAdoption = false } = {}) {
  const root = path.resolve(site);
  const resolved = await resolveScanWebsite({
    store, site: root, storePath, website, identity, createWebsite, base, name, requireWebsite,
  });
  const websiteId = resolved.websiteId;
  const files = walkSite(root);
  const siteSettings = await store.settingsFor(websiteId);
  // Canonical base, in order: the website's own settings, then the base the website was registered
  // with (the identity records it), then the store's single-site base, then --base. Without the
  // registry step a freshly registered website scanned to `canonical: null` on every page.
  const baseUrl = String(
    (siteSettings && siteSettings.baseUrl)
    || (resolved.website && resolved.website.baseUrl)
    || store.getSite().baseUrl
    || base || '',
  ).replace(/\/$/, '');
  const report = {
    pages: files.length, created: 0, updated: 0, obsolete: [], redirects: [],
    website: { id: websiteId, matchedBy: resolved.matchedBy, created: !!resolved.created, legacy: !!resolved.legacy },
    identity: resolved.identityFile,
    legacy: { before: (await legacyPages(store)).length, adoption: null },
  };

  // Adopt first: re-keying an old row before the scan writes keeps one record per page instead of
  // leaving the legacy row behind as an orphan the scan cannot see. Adoption is only ever done when
  // the operator asks for it — the count in `report.legacy` is the signal, not an implicit migration.
  if (resolved.legacy && adoptLegacy) {
    throw new Error('cannot adopt legacy pages into the legacy id — name the target website (--website or --identity)');
  }
  if (!resolved.legacy && adoptLegacy) {
    report.legacy.adoption = await store.adoptOrphanPages({ websiteId, from, dryRun: dryRunAdoption, actor, orgIds });
  }
  if (resolved.legacy) {
    process.stderr.write('[rankmadar] single-site mode: no website is registered for this store, so pages are stored under the legacy id '
      + JSON.stringify(websiteId) + ' — they will not appear in any website inventory.\n'
      + '[rankmadar] pass --identity <data>/identity/rankmadar-identity.json (or --website <web_…>) to bind the scan to a website.\n');
  }

  const urls = [];
  await store.batch(async () => {
  for (const file of files) {
    const url = urlOf(file, root);
    urls.push(url);
    const html = fs.readFileSync(file, 'utf8');
    const hash = hashContent(html);
    // Scoped lookup: `/about/` exists on every site, so a global lookup could inherit another
    // website's canonical/sourceId. The page id is derived from websiteId + sourceId anyway.
    const existing = store.byUrl(url, websiteId);
    // What the crawler sees, stored once: the visible text AND the heading outline. The text alone
    // cannot say "this is an H1" — `htmlToText` flattens `<h1>Title</h1>` into a line — so a page
    // with exactly one H1 used to analyse as a page with none (`h1: missing`), a false finding
    // produced by our own import path. Both fields come from the same HTML on disk.
    const payload = {
      websiteId,
      url,
      slug: existing ? existing.slug : slugOf(url),
      contentType: existing ? existing.contentType : typeOf(url),
      contentHash: hash,
      canonical: existing ? existing.canonical : (baseUrl ? baseUrl + url : null),
      sourceId: existing ? existing.sourceId : url,
      content: htmlToText(html),
      headings: headingOutline(html),
    };
    const r = await store.put(payload, { actor, source: 'scan' });
    if (r.created) report.created++;
    else if (r.revision) report.updated++;
  }
  });

  // Scoped to this website too: another website's pages are not "obsolete" just because this scan
  // did not build them.
  report.obsolete = store.obsolete(urls, websiteId);
  report.redirects = store.redirectSuggestions(urls, websiteId);
  report.legacy.after = (await legacyPages(store)).length;
  await store.setSite({ lastScanAt: new Date().toISOString() });
  return report;
}

/**
 * Language of a page, in precedence order — and why it is that order:
 *
 *   1. a per-page override — `rankmadar set --page … --locale en` marks `states.locale = 'override'`,
 *      so a human decision about one page always wins;
 *   2. the document's own `<html lang>` attribute — the page saying what it is;
 *   3. a per-page locale recorded without an override mark (an API/import value, or a record written
 *      by an older version, whose `'ar'` was the store's default rather than a decision);
 *   4. the site locale persisted by `rankmadar init --locale`;
 *   5. `DEFAULT_LANGUAGE` ('ar'), the historical fallback, only when nothing declares a language.
 *
 * The bug this replaces let the store's hardcoded `locale: 'ar'` outrank step 2, so every English
 * page was analysed with Arabic readability thresholds (readability 70 plus Arabic advice instead of
 * 40 plus English advice). The value *and its source* are returned, so a wrong guess is visible in
 * the output instead of being indistinguishable from a right one.
 */
export const DEFAULT_LANGUAGE = 'ar';
/** The languages the analysis engine implements (see `rust/…/src/content.rs`). */
export const SUPPORTED_LANGUAGES = new Set(['ar', 'en']);
const langCode = (value) => (String(value == null ? '' : value).toLowerCase().match(/^([a-z]{2,3})(?:[-_]|$)/) || [])[1] || '';
const documentLang = (html) => langCode((String(html).match(/<html\b[^>]*\blang\s*=\s*["']([^"']+)["']/i) || [])[1] || '');

const langOf = (html, rec, site) => {
  const own = langCode(rec && rec.locale);
  const overridden = !!(rec && rec.states && rec.states.locale === 'override');
  if (own && overridden) return { language: own, source: 'record-override' };
  const doc = documentLang(html);
  if (doc) return { language: doc, source: 'document' };
  if (own) return { language: own, source: 'record' };
  const siteLocale = langCode(site && site.locale);
  if (siteLocale) return { language: siteLocale, source: 'site' };
  return { language: DEFAULT_LANGUAGE, source: 'default' };
};

/** Title/description actually present in the markup, for records without an approved value. */
const headFields = (html) => ({
  title: ((String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim(),
  description: ((String(html).match(/<meta\s+[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i) || [])[1] || '').trim(),
});

/**
 * Analyse every page with the independent Rust/WASM engine and store the result.
 *
 * This is SEO analysis, not metadata application: `apply()` writes HTML through `patchHtml` and
 * never analyses, and this function never writes the site. The stored record keeps the historical
 * `seo`/`readability`/`scores` keys (so older readers do not break) but they now hold independent
 * rows and rust-score numbers, and `engine: 'rust-wasm'` says so explicitly.
 */
export async function analyze({ site, store, limit = 0, onlyStale = false, actor = 'cli' }) {
  const root = path.resolve(site);
  const files = walkSite(root);
  const siteSettings = store.getSite();
  const base = String(siteSettings.baseUrl || '').replace(/\/$/, '');
  const report = { analyzed: 0, skipped: 0, thin: 0, errors: [], engine: 'rust-wasm', languages: {}, pages: [] };
  let done = 0;

  await store.batch(async () => {
  for (const file of files) {
    const url = urlOf(file, root);
    const rec = store.byUrl(url);
    if (!rec) { report.skipped++; continue; }
    // A record analysed by the legacy engine (no `engine` marker) is stale for this command even
    // when the content hash matches: the numbers came from a different engine.
    const fresh = rec.analysis && rec.analysis.engine === 'rust-wasm' && !rec.analysisStale && rec.analysis.contentHash === rec.contentHash;
    if (onlyStale && fresh) { report.skipped++; continue; }
    if (limit && done >= limit) break;

    const html = fs.readFileSync(file, 'utf8');
    try {
      const m = measure(html);
      if (m.words < 150) report.thin++;
      const head = headFields(html);
      // The language decides which sentence thresholds and which recommendation wording apply, so
      // it is resolved explicitly and reported rather than assumed (see `langOf`).
      const picked = langOf(html, rec, siteSettings);
      // The engine implements ar and en only; every other tag is scored with the English rules, so
      // the label says what was actually applied (`languageDeclared` keeps what the page claimed).
      const lang = SUPPORTED_LANGUAGES.has(picked.language) ? picked.language : 'en';
      // The page's own structure, extracted from the same HTML the text came from. Without it the
      // structure assessments see an empty heading list and report a missing H1 on a page that has
      // one. `headings` carries the levels ('## Sub') for the content rows; `headingsText` is the
      // plain text the keyphrase-in-headings verdict searches.
      const outline = headingOutline(html);
      const res = await analyzeIndependent({
        content: htmlToText(html),
        headings: headingLines(outline),
        headingsText: headingText(outline),
        title: rec.title || head.title,
        description: rec.description || head.description,
        slug: rec.slug || slugOf(url),
        keyphrase: rec.keyphrase || rec.title || head.title || '',
        keyphrases: Array.isArray(rec.keyphrases) ? rec.keyphrases : [],
        lang,
        permalink: base ? base + url : url,
      });
      await store.put(Object.assign({}, rec, {
        // A re-scan or a re-analyze refreshes the outline: the record and the analysis it carries
        // describe the same markup, and a record written before headings existed gains them here.
        headings: outline,
        content: typeof rec.content === 'string' && rec.content ? rec.content : htmlToText(html),
        analysis: {
          engine: res.engine,
          engineVersion: ENGINE_VERSION,
          // Historical keys, now populated from the independent assessments.
          seo: res.checks.seo,
          readability: res.checks.readability,
          scores: { seo: res.scores.seo, readability: res.scores.readability, seoState: res.scores.seoState, readabilityState: res.scores.readabilityState },
          // The independent detail, so a stored analysis is auditable without re-running.
          scoring: res.scoring,
          distribution: res.distribution,
          keyphrases: res.keyphrases,
          contentAssessments: res.contentAssessments,
          language: res.language,
          // Where the language came from: record-override · document · record · site · default,
          // plus what the page itself declared when it was not a language the engine implements.
          languageSource: picked.source,
          languageDeclared: picked.language,
          words: m.words,
          at: new Date().toISOString(),
          contentHash: rec.contentHash,
        },
        analysisStale: false,
      }), { actor, source: 'analyze' });
      report.analyzed++; done++;
      report.languages[lang] = (report.languages[lang] || 0) + 1;
      report.pages.push({ url, language: lang, languageSource: picked.source, seo: res.scores.seo, readability: res.scores.readability });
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
        const tmp = file + '.rankmadar-tmp';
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

  const storePath = String(arg('store', envGet('STORE') || './rankmadar-data'));
  const sitePath = String(arg('site', envGet('SITE') || './out'));
  const actor = String(arg('actor', envGet('ACTOR') || 'cli'));

  const store = await openStore(storePath);

  switch (cmd) {
    case 'init': {
      const sitePatch = { name: String(arg('name', '')), baseUrl: String(arg('base', '')) };
      // `--locale` used to be accepted here and silently discarded, so `rankmadar analyze` fell back to
      // the store default. It is now persisted, and a value that is not a language tag fails loudly
      // instead of being ignored.
      const localeArg = arg('locale', null);
      if (localeArg !== null) {
        const lang = localeArg === true ? '' : langCode(localeArg);
        if (!lang || !SUPPORTED_LANGUAGES.has(lang)) {
          console.error('unsupported --locale ' + JSON.stringify(localeArg) + ': the analysis engine implements ar and en');
          await store.close();
          return 2;
        }
        sitePatch.locale = lang;
      }
      await store.setSite(sitePatch);
      if (arg('from')) {
        const legacy = JSON.parse(fs.readFileSync(String(arg('from')), 'utf8'));
        const rep = await store.migrateLegacy(legacy, { actor });
        console.log('migrated:', rep.imported, '· ambiguous:', rep.ambiguous.length, '· skipped:', rep.skipped.length);
      }
      // `init` runs the same scan, so it must be able to name the website too — otherwise a
      // multi-website store would leave it without a way out of EWEBSITEREQUIRED.
      let rep;
      try {
        rep = await scan({
          site: sitePath,
          store,
          actor,
          storePath,
          website: arg('website', null),
          identity: flag('no-identity') ? false : arg('identity', null),
          createWebsite: flag('create-website'),
          base: arg('base', null),
          name: arg('name', null),
          requireWebsite: flag('require-website'),
        });
      } catch (e) {
        console.error('rankmadar init: ' + (e.message || e));
        if (e.candidates) for (const c of e.candidates) console.error('  candidate: ' + (c.id || c) + ' ' + (c.name || c.baseUrl || ''));
        await store.close();
        return 2;
      }
      console.log(JSON.stringify(rep, null, 2));
      await store.close();
      return 0;
    }
    case 'scan': {
      // Which website the pages belong to. An installation's identity document is discovered next to
      // the store; `--identity` names it explicitly, `--website` names one website (id, URL, name or
      // folder), and `--create-website` is the ONLY way a scan invents an id.
      const scanOpts = {
        site: sitePath,
        store,
        actor,
        storePath,
        website: arg('website', null),
        // `--no-identity` keeps a single-site store single-site on purpose (no discovery).
        identity: flag('no-identity') ? false : arg('identity', null),
        createWebsite: flag('create-website'),
        base: arg('base', null),
        name: arg('name', null),
        requireWebsite: flag('require-website'),
        adoptLegacy: flag('adopt-legacy'),
        from: arg('from', null) ? String(arg('from')).split(',').map((s) => s.trim()).filter(Boolean) : null,
        orgIds: arg('org', null) ? [String(arg('org'))] : null,
        dryRunAdoption: flag('dry-run'),
      };
      let rep;
      try {
        rep = await scan(scanOpts);
      } catch (e) {
        console.error('rankmadar scan: ' + (e.message || e));
        if (e.candidates) for (const c of e.candidates) console.error('  candidate: ' + (c.id || c) + ' ' + (c.name || c.baseUrl || ''));
        await store.close();
        return 2;
      }
      console.log('website   : %s (%s)%s', rep.website.id, rep.website.matchedBy, rep.identity ? ' · identity ' + rep.identity : '');
      console.log('pages %d · created %d · updated %d · obsolete %d · redirect suggestions %d',
        rep.pages, rep.created, rep.updated, rep.obsolete.length, rep.redirects.length);
      if (rep.legacy.before) {
        const adoption = rep.legacy.adoption;
        if (adoption) {
          console.log('legacy    : %d page(s) adopted → %s · merged %d · remaining %d%s',
            adoption.moved.length, rep.website.id, adoption.merged.length, rep.legacy.after, adoption.dryRun ? ' (DRY-RUN — nothing written)' : '');
          for (const m of adoption.moved.slice(0, 10)) console.log('  %s → %s  %s%s', m.from, m.to, m.url, m.merged ? '  (merged)' : '');
        } else {
          console.log('legacy    : %d page(s) still carry a website id no inventory knows — adopt with: rankmadar scan --site "%s" --store "%s" --website %s --adopt-legacy',
            rep.legacy.before, sitePath, storePath, rep.website.id);
        }
      }
      if (rep.obsolete.length) for (const o of rep.obsolete.slice(0, 20)) console.log('  obsolete', o.url, '→', o.current);
      if (rep.redirects.length) for (const r of rep.redirects.slice(0, 20)) console.log('  suggest ', r.from, '→', r.to);
      await store.close();
      return 0;
    }
    case 'analyze': {
      const rep = await analyze({ site: sitePath, store, limit: Number(arg('limit', 0)) || 0, onlyStale: flag('stale'), actor });
      console.log('analyzed %d · skipped %d · thin %d · errors %d', rep.analyzed, rep.skipped, rep.thin, rep.errors.length);
      // The language each page was scored in, and where it came from, so a wrong guess is visible
      // here instead of hiding inside a score.
      for (const p of rep.pages.slice(0, 20)) {
        console.log('  %s · %s (%s) · seo %s · readability %s', p.url, p.language, p.languageSource, p.seo, p.readability);
      }
      if (rep.pages.length > 20) console.log('  … and %d more', rep.pages.length - 20);
      const langs = Object.entries(rep.languages).map(([k, v]) => k + ' ' + v).join(' · ');
      if (langs) console.log('language  :', langs);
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
      if (!rec) { console.error('no record for ' + url + ' — run `rankmadar scan` first'); await store.close(); return 2; }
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
      // A field set by hand is marked as such: `analyze` only prefers a recorded locale over the
      // document's own `<html lang>` when this mark is present.
      for (const k of ['title', 'description', 'canonical', 'robots', 'locale']) if (k in patch) states[k] = state;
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
      const file = String(arg('file', cmd === 'export' ? 'rankmadar-export.json' : ''));
      if (cmd === 'export') {
        fs.writeFileSync(file, JSON.stringify(store.exportAll(), null, 2));
        console.log('exported →', file);
        await store.close();
        return 0;
      }
      if (!file || !fs.existsSync(file)) {
        console.error('usage: rankmadar import --file dump.json [--mode merge|replace] '
          + '[--identity <rankmadar-identity.json>] [--website <id|url>] [--adopt-legacy]');
        await store.close();
        return 2;
      }
      // An import lands in a website like a scan does: the dump may not know the id (or may carry the
      // legacy `site`), and adoption fixes those rows without dropping their revisions.
      let resolved = null;
      try {
        resolved = await resolveScanWebsite({
          store, site: sitePath, storePath,
          website: arg('website', null), identity: arg('identity', null),
          createWebsite: flag('create-website'), base: arg('base', null), name: arg('name', null),
          requireWebsite: flag('require-website'),
        });
      } catch (e) {
        console.error('rankmadar import: ' + (e.message || e));
        await store.close();
        return 2;
      }
      const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
      // A dump produced by an exporter that kept the markup in `content` still carries the page's
      // structure: derive the outline once, so the imported record analyses like a scanned one.
      // A dump with flattened text has no outline to recover — re-scanning the site is the way to
      // refresh it (`rankmadar scan`), and the record then analyses with an empty list rather than a
      // guessed one.
      let derived = 0;
      for (const rec of Object.values(payload.pages || {})) {
        if (!rec || typeof rec !== 'object') continue;
        if (Array.isArray(rec.headings) && rec.headings.length) continue;
        const markup = typeof rec.content === 'string' ? rec.content : (typeof rec.html === 'string' ? rec.html : '');
        if (!/<h[1-6]\b/i.test(markup)) continue;
        rec.headings = headingOutline(markup);
        derived++;
      }
      if (derived) console.log('headings  : derived for %d imported page(s) from the HTML in the dump', derived);
      const rep = await store.importAll(payload, { mode: String(arg('mode', 'merge')), actor });
      console.log('imported %d records · %s · website %s (%s)%s',
        rep.imported, rep.mode, resolved.websiteId, resolved.matchedBy, resolved.identityFile ? ' · identity ' + resolved.identityFile : '');
      if (flag('adopt-legacy')) {
        if (resolved.legacy) {
          console.error('cannot adopt legacy pages into the legacy id — name the target website (--website or --identity)');
          await store.close();
          return 2;
        }
        const adopted = await store.adoptOrphanPages({
          websiteId: resolved.websiteId,
          from: arg('from', null) ? String(arg('from')).split(',').map((s) => s.trim()).filter(Boolean) : null,
          dryRun: flag('dry-run'),
          actor,
          orgIds: arg('org', null) ? [String(arg('org'))] : null,
        });
        console.log('adopted %d page(s) → %s · merged %d · remaining %d%s',
          adopted.moved.length, resolved.websiteId, adopted.merged.length, (await legacyPages(store)).length, adopted.dryRun ? ' (DRY-RUN — nothing written)' : '');
        for (const m of adopted.moved.slice(0, 10)) console.log('  %s → %s  %s', m.from, m.to, m.url);
      } else if ((await legacyPages(store)).length) {
        console.log('note: %d imported page(s) carry a website id no inventory knows — re-run with --adopt-legacy to adopt them',
          (await legacyPages(store)).length);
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
      if (!rec || !rev) { console.error('usage: rankmadar rollback --page /url/ --rev <revisionId>'); return 2; }
      await store.rollback(rec.id, rev, { actor });
      console.log('rolled back', url, 'to', rev, '— as a new revision');
      await store.close();
      return 0;
    }
    case 'remap': {
      const from = String(arg('from', '')), to = String(arg('to', ''));
      const rec = store.byUrl(from);
      if (!rec || !to) { console.error('usage: rankmadar remap --from /old/ --to /new/'); return 2; }
      await store.remap(rec.id, to, { actor });
      console.log('remapped', from, '→', to, '(id kept:', rec.id + ')');
      await store.close();
      return 0;
    }
    default:
      console.log('rankmadar <init|scan|analyze|apply|verify|export|import|history|rollback|remap> [--site dir] [--store dir] [--base url] [--dry-run]');
      await store.close();
      return cmd ? 2 : 0;
  }
}

export default { main };
