/**
 * Next.js adapter — App Router (Metadata API) and Pages Router (props + <Head>.
 *
 * Nothing here re-implements SEO: `source.resolve()` returns what the shared resolver
 * decided, and this file only maps it into the shapes Next understands.
 */
import { assertAdapter, CONTRACT_VERSION } from './contract.mjs';
import { serializeJsonLd } from './jsonld.mjs';

const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const robotsValue = (r) => {
  if (!r) return undefined;
  const parts = String(r).split(',').map((s) => s.trim()).filter(Boolean);
  const index = !parts.includes('noindex');
  const follow = !parts.includes('nofollow');
  const extra = {};
  if (parts.includes('noarchive')) extra.noarchive = true;
  if (parts.includes('nosnippet')) extra.nosnippet = true;
  return Object.assign({ index, follow }, extra);
};

/** App Router: `export const generateMetadata = appMetadata({ source })`. */
export function appMetadata({ source, metadataBase = null, pathFor = null, title = null }) {
  assertAdapter(source, 'metadata source');
  return async function generateMetadata(props = {}) {
    const params = props.params || {};
    // The route prefix is not derivable from params (a [slug] can live under /product/),
    // so the app may supply pathFor; otherwise we fall back to the param-derived path.
    const url = props.url || (typeof pathFor === 'function' ? pathFor(params, props) : urlFor(params, props));
    // The metadata hook never sees the rendered body, so the page title must be supplied:
    // a string, or a function of params. Without it %%title%% renders empty and the template
    // collapses to the site name.
    const pageTitle = typeof title === 'function' ? title(params, props) : (title || props.title || '');
    const resolved = await source.resolve({ url, generated: { title: pageTitle, description: props.description || '' } });
    if (!resolved) return { title: 'Not found' };
    const meta = {
      title: resolved.title.value || undefined,
      description: resolved.description.value || undefined,
      robots: robotsValue(resolved.robots.value),
      alternates: resolved.canonical.value ? { canonical: resolved.canonical.value } : undefined,
      openGraph: {
        title: resolved.og.title || undefined,
        description: resolved.og.description || undefined,
        type: resolved.og.type || 'website',
        url: resolved.og.url || undefined,
        images: asArray(resolved.og.image).filter(Boolean),
      },
      twitter: {
        card: resolved.twitter.card || 'summary_large_image',
        title: resolved.twitter.title || undefined,
        description: resolved.twitter.description || undefined,
        images: asArray(resolved.twitter.image).filter(Boolean),
      },
      other: {},
    };
    const base = metadataBase || (resolved.canonical.value ? new URL(resolved.canonical.value).origin : null);
    if (base) meta.metadataBase = new URL(base);
    for (const alt of resolved.hreflang || []) {
      meta.alternates = meta.alternates || {};
      meta.alternates.languages = meta.alternates.languages || {};
      meta.alternates.languages[alt.hreflang] = alt.href;
    }
    // Structured data is NOT a metadata field: Next would render it as a <meta>, which is
    // not valid JSON-LD. Render `jsonLdScript(resolved)` in the page instead.
    if (!Object.keys(meta.other).length) delete meta.other;
    return meta;
  };
}

/** Pages Router: `export const getStaticProps = pagesProps({ source, revalidate: 60 })`. */
export function pagesProps({ source, revalidate = false, notFoundOnMissing = true, title = null }) {
  assertAdapter(source, 'metadata source');
  return async function getProps(ctx = {}) {
    const url = ctx.asPath || ctx.resolvedUrl || urlFor(ctx.params || {}, ctx);
    // Same rule as the App Router hook: the props step never sees the rendered body, so the
    // page title must be supplied or %%title%% renders empty.
    const pageTitle = typeof title === 'function' ? title(ctx) : (title || '');
    const resolved = await source.resolve({ url, generated: { title: pageTitle, description: '' } });
    if (!resolved) return notFoundOnMissing ? { notFound: true } : { props: { rankmadar: null, youst: null } };
    const payload = {
      rankmadar: {
        url,
        title: resolved.title.value,
        description: resolved.description.value,
        canonical: resolved.canonical.value,
        robots: resolved.robots.value,
        og: resolved.og,
        twitter: resolved.twitter,
        schema: resolved.schema,
        jsonLd: resolved.schema ? serializeJsonLd(resolved.schema) : '',
        hreflang: resolved.hreflang,
        provenance: resolved.provenance,
      },
    };
    // `youst` is the pre-rename key, kept so a page written against the previous adapter keeps
    // reading its metadata. Both keys are the identical object — not a copy that can drift.
    payload.youst = payload.rankmadar;
    return revalidate ? { props: payload, revalidate } : { props: payload };
  };
}

/** Static/ISR hook: `export async function getStaticPaths` partner. */
export function staticPathsFrom({ source, urls }) {
  return async function getStaticPaths() {
    return { paths: urls.map((url) => ({ params: { slug: url.replace(/^\/|\/$/g, '') } })), fallback: 'blocking' };
  };
}

function urlFor(params, props) {
  if (props && props.asPath) return props.asPath;
  const slug = params.slug;
  if (Array.isArray(slug)) return '/' + slug.join('/') + '/';
  if (typeof slug === 'string') return '/' + slug.replace(/^\//, '') + '/';
  return '/';
}

export function nextAdapter(opts) {
  const source = opts.source;
  assertAdapter(source, 'metadata source');
  return {
    contract: CONTRACT_VERSION,
    adapter: 'next-app',
    resolve: (a) => source.resolve(a),
    invalidate: (u) => source.invalidate(u),
    // A revalidation hook needs this: flush AND re-open the store (see contract.mjs).
    reload: (u) => source.reload(u),
    generateMetadata: appMetadata(opts),
    getStaticProps: pagesProps(opts),
    getStaticPaths: (urls) => staticPathsFrom({ source, urls }),
  };
}
