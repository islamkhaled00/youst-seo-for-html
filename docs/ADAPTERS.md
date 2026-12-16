# Framework adapters (M6)

`@rankmadar/adapters` carries one contract and three delivery shapes over the **same** resolver
(`resolveMetadata` from `@rankmadar/store`). No adapter parses, scores or re-resolves metadata.

```js
import { createMetadataSource } from '@rankmadar/adapters';
const source = createMetadataSource({ store, websiteId, baseUrl, ttlMs: 60_000 });
```

| Adapter | Entry | Used by |
|---|---|---|
| Next.js App Router | `appMetadata({ source, pathFor })` → `generateMetadata` | `app/**/page.jsx` |
| Next.js Pages Router | `pagesProps({ source, revalidate })` → `getStaticProps`/`getServerSideProps` | `pages/**` |
| Express / Node | `expressMetadata({ source })`, `injectResolved(html, resolved)` | any HTML response |

Properties proven by `tests/m6-adapters.test.mjs` and `tests/m6-next.test.mjs`:

- The adapter returns **exactly** what the resolver returns (deep-equal assertion).
- Cache key includes the generated fields; `invalidate(url)` and `invalidate()` are explicit.
- Single-flight: two concurrent requests for one URL read the store once.
- Failure safety: a broken store serves the last good value, then `null` — and the Express
  middleware serves the **original HTML byte-identically** while reporting the failure.
- Raw HTML from a real `next build` + `next start` (next 15.5.29, react 19.3.1): App Router
  dynamic route, Pages Router SSR, SSG with `revalidate: 30` — one `<title>`, one canonical,
  nothing set from client JavaScript.

The template that renders is the website's own template (M5 settings), so editor → resolver →
framework output is one chain, not three.

## Known limits

- The JSON store keeps its state in memory; changing settings requires a server restart there
  (PostgreSQL does not). The Next build output never needs rebuilding for metadata changes.
- Next.js middleware/edge runtime is untested; adapters run in the Node runtime.
