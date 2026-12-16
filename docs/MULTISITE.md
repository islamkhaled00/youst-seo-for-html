# M9 — Multi-site central management (إدارة مركزية لعدة مواقع)

Central, tenant-scoped management for every website a caller can reach: one inventory of sites with
health aggregates computed from what is already stored, a per-site drill-down, and a bounded,
resumable bulk analysis that runs the **existing** independent engine over a site's pages.

Nothing on this surface invents a number. Every score, average, issue count and timestamp comes from
a stored page record or from an analysis that `analyzeIndependent` (the Rust/WASM component)
produced. The dashboard is read-mostly: the only write is a bulk analysis, and it writes exactly what
the CLI's `rankmadar analyze` writes.

## Surfaces

| Path | Purpose |
| --- | --- |
| `GET /admin?lang=ar\|en` | dashboard shell (public page, no tenant data) |
| `GET /__rankmadar/admin/admin.css`, `/__rankmadar/admin/admin.js` | the bundle (no build step, no CDN) |
| `GET /api/admin/me` | caller, org ids, effective permissions, documented limits, CSRF token |
| `GET /api/admin/sites` | inventory: search, status filter, pagination |
| `GET /api/admin/sites/:wid` | per-site detail: settings, health by assessment, revisions, page sample |
| `POST /api/admin/sites/:wid/bulk-analysis` | bounded, resumable bulk analysis run |

The routes are mounted by one line in `server/m2.mjs`; the layer behind them is
`packages/rankmadar-core/src/lib/multisite.mjs` and the HTTP adapter is `server/admin.mjs`.

## Authentication and tenancy

* A **session cookie** (`rm_sid`, the same one the REST API and the editor use) or an **API key**
  (`Authorization: Bearer …`) identifies the caller. Identity never comes from a request body.
* Cookie-authenticated `POST` requests must send `x-csrf-token` equal to the session's CSRF token
  (`GET /api/admin/me` returns it). A bearer key has no ambient credentials and needs none.
* Every request resolves the caller's **org ids** from their memberships. Every website is then
  checked against those orgs, and every page read is filtered by **website id *and* org**.
* A website belonging to another organization answers **404 `ENOTFOUND`** — the same answer an id
  that does not exist gets, byte for byte. The site's name is never echoed. There is no 403 that
  would confirm an id exists elsewhere.
* A cursor is bound to the website that minted it (`{v, w, a}`); using it on another site is a
  `400 EVALID`, even for a caller who is allowed to analyse that other site.
* An API key must be scoped to a website to enumerate anything; an unscoped key gets
  `403 FORBIDDEN` rather than a cross-site listing.

## Inventory

`GET /api/admin/sites?q=&status=&limit=&offset=`

| param | meaning |
| --- | --- |
| `q` | case-insensitive substring over the site **name**, **base URL** and id |
| `status` | `ok` \| `partial` \| `stale` \| `empty` \| `all` — an unknown value matches nothing, never everything |
| `limit` | default **20**, maximum **100**; `0`, negative or garbage falls back to the default |
| `offset` | zero-based; the response echoes `limit`, `offset`, `total`, `hasMore` |

Derived site status, in this priority order:

1. `empty` — the site has no page records at all;
2. `stale` — at least one stored analysis no longer matches its record;
3. `partial` — some pages have no stored independent analysis;
4. `ok` — every page is analysed and fresh.

Row shape (abridged):

```json
{
  "id": "web_…", "orgId": "org_…", "name": "Alpha Packaging", "baseUrl": "https://alpha.test",
  "status": "partial",
  "pages": { "total": 7, "analysed": 2, "unanalysed": 5, "stale": 0, "truncated": false },
  "scores": { "seo": 78.5, "readability": 61, "seoPages": 2, "readabilityPages": 2 },
  "issues": { "bad": 9, "ok": 14, "good": 4, "total": 27 },
  "states": { "missing": 2, "overused": 1, "good": 4, "…": 0 },
  "lastAnalysedAt": "2026-12-15T09:10:11.000Z",
  "modifiedAt": "2026-12-15T09:10:11.000Z",
  "capabilities": { "read": true, "analyse": true, "selectable": true }
}
```

Definitions:

* **page count** — page records stored for that website.
* **analysed** — records carrying a *stored independent analysis* (`analysis.engine === 'rust-wasm'`
  or `analysis.scoring.source === 'rust-score'`). Anything else counts as unanalysed, so a legacy
  blob can never drag an average.
* **average seo / readability** — arithmetic mean of the stored `analysis.scores.*`, rounded to one
  decimal place, over the pages that have a numeric score. `null` when no page has one.
* **issues count by state** — every finding in the stored analyses (`analysis.seo` +
  `analysis.readability`) counted by its `rating` (`bad`/`ok`/`good`); `states` keeps the raw
  assessment states (`missing`, `overused`, `even`, `not_applicable`, …) when present.
* **last analysed** — the newest `analysis.at`.
* **bulk flag** — `capabilities.selectable` is true only when the caller holds `analysis.run` on that
  site; the UI disables the checkbox otherwise.

Aggregates read at most `MAX_SITE_PAGES` (2000) records per site and `MAX_INVENTORY_PAGES` (20000)
per inventory page; when the ceiling is reached the count is what was read, and `pages.truncated`
says so.

## Per-site detail

`GET /api/admin/sites/:wid` returns:

* `site` — identity row (id, orgId, name, baseUrl, root, createdAt);
* `siteStatus`, `pages`, `scores`, `issues`, `states`, `lastAnalysedAt` — the same aggregates as above;
* `settings` — `name`, `baseUrl`, `sep`, and the **keys** of `defaults` and `templates` (a summary,
  not the whole settings document);
* `health` — one row per assessment id: `{ id, category, pages, bad, ok, good, total }`, sorted by
  `bad` then volume, plus `totals`;
* `revisions` — `{ recent, total, windowDays, windowApplied, scannedPages, truncated }`. Per-page
  history is the only portable read, so the scan covers at most `MAX_REVISION_SCAN_PAGES` (200)
  pages. When an adapter's revision rows carry no timestamp (PostgreSQL exposes the snapshot, not
  the clock), `windowApplied` is `false` and `recent` equals `total` — an unanswered "last 7 days"
  question is never dressed up as an answer;
* `pageRows` — up to 20 pages (`id`, `url`, `title`, `slug`, `status`, `analysed`, `stale`, `seo`,
  `readability`, `modifiedAt`), enough to drill in without shipping the site;
* `capabilities`, `bulk` limits, `generatedAt`.

## Bulk analysis

`POST /api/admin/sites/:wid/bulk-analysis`

```json
{ "cursor": "eyJ2IjoxLCJ3Ijoi…", "maxPages": 5, "concurrency": 2,
  "includeAnalysed": false, "lang": "en" }
```

| field | default | bounds |
| --- | --- | --- |
| `maxPages` | 5 | 1 … **25** (`MAX_BULK_PAGES`) |
| `concurrency` | 2 | 1 … **4** (`MAX_BULK_CONCURRENCY`) |
| `includeAnalysed` | `false` | when true, fresh analyses are redone as well |
| `lang` | record's `locale`, else `ar` | `ar` \| `en`; the answer reports the language and its source |
| `cursor` | — | opaque; only valid for the website that minted it |

Response:

```json
{
  "websiteId": "web_…",
  "analysed": [{ "id": "p_…", "url": "/about/", "seo": 74, "readability": 61,
                 "language": "en", "languageSource": "record", "ms": 12 }],
  "skipped": [{ "id": "p_…", "url": "/empty/", "reason": "no-stored-content" }],
  "errors":  [{ "id": "p_…", "reason": "conflict", "message": "ECONFLICT: version 3 != 2" }],
  "cursor": "eyJ2IjoxLCJ3Ijoi…", "nextCursor": "…", "done": false, "remaining": 3,
  "eligible": 5,
  "limits": { "maxPages": 25, "maxConcurrency": 4, "pageLimit": 5, "concurrency": 2 },
  "totals": { "pages": 7, "analysedBefore": 2, "analysedNow": 2, "skipped": 0, "errors": 0 }
}
```

Behaviour, in order:

1. The site is resolved through the caller's orgs and `analysis.run` is required — otherwise 404.
2. The site's pages are loaded through the tenant scope (`listTenant(orgIds, { websiteId })` on
   PostgreSQL; `list()` filtered by website id on the single-file adapters) and re-checked one by one
   against `websiteId` before anything is analysed. A foreign row is reported as
   `skipped.reason = "foreign-website"`, never analysed.
3. Pages are ordered by id (stable across requests) and filtered to those with no stored independent
   analysis, or a stale one, unless `includeAnalysed` is set.
4. The cursor names the last page id of the previous batch; the next request continues strictly after
   it. `done: true` and `cursor: null` mean the run is finished.
5. Each page is analysed by `analyzeIndependent` — the same engine, the same input mapping the CLI
   uses (`content`, `title`, `description`, `slug`, `keyphrase`, `keyphrases`, `lang`, `permalink`) —
   at most `concurrency` at a time.
6. The result is written back as `analysis` in the CLI's stored shape (`engine`, `engineVersion`,
   `seo`, `readability`, `scores`, `scoring`, `distribution`, `keyphrases`, `contentAssessments`,
   `language`, `languageSource`, `input`, `words`, `at`, `contentHash`) with `analysisStale: false`,
   under optimistic concurrency on the record's version. A concurrent edit surfaces as
   `errors[].reason = "conflict"` and changes nothing else.

Honest limits:

* A page with **no stored content** (`content`, or `html`) is skipped with
  `reason: "no-stored-content"`. The bulk job does **not** fetch the live URL: a server-side crawl of
  customer domains is an SSRF surface this milestone deliberately leaves out.
* Re-analysis is page-local: it never re-writes metadata, URLs or states.
* `includeAnalysed: true` redoes the whole site, one bounded batch at a time.

## Admin UI

`/admin` serves a single vanilla bundle (`packages/rankmadar-editor/assets/admin.js` +
`admin.css`): no framework, no build step, no third-party asset, and a strict CSP
(`default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'`) with no inline
styles.

* **Inventory**: cards with status, pages (analysed / total), SEO and readability averages, issue
  count and last-analysis time. Search box (debounced), status filter, pagination, "select all".
* **Bulk analysis**: a sticky bar with a progress element that walks the cursor until `done`,
  reporting pages analysed and errors; cancel stops after the in-flight request. One page per
  request per site, at the documented bounds.
* **Drill-down**: settings summary, findings by assessment, revision window, page sample with
  per-page scores.
* **States**: loading, empty ("no sites yet"), filtered-empty ("no matching sites" + clear), error
  with retry, and sign-in when the session is gone. The shell is public; the data is not.
* **Arabic RTL / English LTR**: one layout built from logical CSS properties, switched by a header
  control, persisted in `localStorage`, and the document's `lang`/`dir` follow it.

## Limits catalogue

| constant | value | meaning |
| --- | --- | --- |
| `DEFAULT_INVENTORY_LIMIT` | 20 | default page size for the inventory |
| `MAX_INVENTORY_LIMIT` | 100 | hard ceiling for `limit` |
| `DEFAULT_BULK_PAGES` | 5 | pages per bulk request by default |
| `MAX_BULK_PAGES` | 25 | hard ceiling for `maxPages` |
| `DEFAULT_BULK_CONCURRENCY` | 2 | parallel analyses by default |
| `MAX_BULK_CONCURRENCY` | 4 | hard ceiling for `concurrency` |
| `MAX_SITE_PAGES` | 2000 | records aggregated per site |
| `MAX_INVENTORY_PAGES` | 20000 | records read per inventory page |
| `MAX_REVISION_SCAN_PAGES` | 200 | pages scanned for recent revisions |
| `REVISION_WINDOW_DAYS` | 7 | the "recent" window |

## Storage notes

* **JSON / SQLite** adapters keep one URL index for the whole store, so the same path on two websites
  is two records (ids are derived from `websiteId|sourceId`) but `byUrl()` may resolve either of
  them. The admin surface identifies pages by **id**, never by URL, so this does not leak or confuse;
  the per-site lists are built from records filtered by website id.
* **PostgreSQL** keeps pages and revisions per website and enforces row-level security inside the
  tenant transaction, so `listTenant`/`putTenant` are used whenever the adapter provides them.
* Nothing here changes deployment topology: this is a single-instance surface and multi-instance
  deployment remains disabled, exactly as before.

## Tests

`node tests/m9-multisite.test.mjs` (also `npm run test:m9-multisite`, and part of `npm run test:all`).

A real server, a temporary data dir, two organizations, three websites and pages with stored
analyses. The test recomputes every expected average and issue count from the seed it wrote, then
asserts: inventory contents and aggregates, search and status filtering, pagination clamping, detail
health per assessment, revisions, cross-org 404 (indistinguishable from an unknown id, no name
leak), the same `/about/` path on two sites staying independent, bounded and resumable bulk runs
(`2 → 2 → 1`, then `done`), concurrency/page clamping, cursor rejection across sites, that a bulk run
never touches another tenant's pages, that a page without stored content is skipped rather than
scored, the stale→status transition, the empty-site zeros, and that unknown routes answer 404 with no
internals.
