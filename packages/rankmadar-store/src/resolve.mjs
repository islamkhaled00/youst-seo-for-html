/**
 * Metadata resolution — one place that decides where a value comes from.
 *
 * Precedence (highest first):
 *   1. explicit page override          state: 'override'
 *   2. preserved source value          state: 'source'
 *   3. content-type template           state: 'template'
 *   4. website defaults                state: 'site'
 *   5. generated fallback              state: 'generated'
 *   6. explicitly disabled             state: 'disabled'  → emit nothing
 *
 * The result carries provenance for every field, so the UI and the apply report
 * can say *why* a page has this title instead of guessing.
 */
export const STATES = ['override', 'source', 'template', 'site', 'generated', 'disabled'];

const FIELDS = ['title', 'description', 'canonical', 'robots'];

/** Render a template string with RankMadar placeholders. */
export function renderTemplate(tpl, ctx = {}) {
  if (!tpl) return '';
  const sep = ctx.sep || ' – ';
  let out = String(tpl)
    .replace(/%%title%%/g, ctx.title || '')
    .replace(/%%sitename%%/g, ctx.sitename || '')
    .replace(/%%sep%%/g, sep)
    .replace(/%%excerpt%%/g, ctx.excerpt || '')
    .replace(/%%slug%%/g, ctx.slug || '')
    .replace(/%%keyphrase%%/g, ctx.keyphrase || '')
    .replace(/\s+/g, ' ')
    .trim();
  // An empty placeholder must not leave a dangling separator ("| Site" / "Page |").
  const esc = sep.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (esc) {
    out = out.replace(new RegExp('^(?:\\s*' + esc + '\\s*)+'), '').replace(new RegExp('(?:\\s*' + esc + '\\s*)+$'), '');
  }
  out = out.replace(/^[|·–—-]+/, '').trim();
  return out.replace(/\s+/g, ' ');
}

/**
 * @param page      the stored record
 * @param site      {defaults, templates}
 * @param generated fallbacks derived from the built HTML (h1, first paragraph…)
 * @returns {{title, description, canonical, robots, og, twitter, schema}} each
 *          value as {value, state, from}
 */
export function resolveMetadata(page = {}, site = {}, generated = {}) {
  const states = page.states || {};
  const tpl = (site.templates || {})[page.contentType || 'page'] || {};
  const def = site.defaults || {};
  const ctx = {
    title: generated.title || '',
    sitename: site.name || def.sitename || '',
    slug: page.slug || '',
    keyphrase: page.keyphrase || '',
    excerpt: generated.description || '',
    sep: site.sep || def.sep || ' – ',          // the editor exposes this as "title separator"
  };

  const pickOne = (field, pageValue, tplValue, siteValue, genValue) => {
    const state = states[field];
    if (state === 'disabled') return { value: null, state: 'disabled', from: 'disabled' };
    if (state === 'override' || state === 'source') return { value: pageValue ?? null, state, from: 'page' };
    if (pageValue !== null && pageValue !== undefined && pageValue !== '') {
      return { value: pageValue, state: states[field] || 'source', from: 'page' };
    }
    if (tplValue) {
      const rendered = renderTemplate(tplValue, ctx);
      // A template that renders to nothing (e.g. %%excerpt%% with no excerpt) must
      // not beat the site default — an empty string is not a value.
      if (rendered) return { value: rendered, state: 'template', from: 'template:' + (page.contentType || 'page') };
    }
    if (siteValue !== undefined && siteValue !== null && siteValue !== '') return { value: siteValue, state: 'site', from: 'site:defaults' };
    if (genValue !== undefined && genValue !== null && genValue !== '') return { value: genValue, state: 'generated', from: 'generated' };
    return { value: null, state: 'generated', from: 'none' };
  };

  const out = {};
  out.title = pickOne('title', page.title, tpl.title, def.title, generated.title);
  out.description = pickOne('description', page.description, tpl.description, def.description, generated.description);
  out.canonical = pickOne('canonical', page.canonical, null, null, generated.canonical);
  out.robots = pickOne('robots', page.robots, null, def.robots, generated.robots);

  // Social/schema are only emitted when something actually exists — never invented.
  out.og = {
    title: firstDefined(page.og && page.og.title, out.title.value),
    description: firstDefined(page.og && page.og.description, out.description.value),
    image: firstDefined(page.og && page.og.image, def.ogImage, null),
    type: firstDefined(page.og && page.og.type, 'website'),
    url: firstDefined(page.og && page.og.url, generated.absoluteUrl, null),
  };
  out.twitter = {
    card: firstDefined(page.twitter && page.twitter.card, 'summary_large_image'),
    title: firstDefined(page.twitter && page.twitter.title, out.og.title),
    description: firstDefined(page.twitter && page.twitter.description, out.og.description),
    image: firstDefined(page.twitter && page.twitter.image, out.og.image),
  };
  out.schema = page.schema || null;
  out.hreflang = page.hreflang || [];
  out.provenance = FIELDS.reduce((m, f) => { m[f] = { state: out[f].state, from: out[f].from }; return m; }, {});
  return out;
}

function firstDefined(...vals) {
  for (const v of vals) if (v !== undefined && v !== null && v !== '') return v;
  return null;
}

export default { resolveMetadata, renderTemplate, STATES };
