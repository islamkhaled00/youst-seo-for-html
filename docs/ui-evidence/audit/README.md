# Website SEO Audit — UI evidence (UX-E3)

The audit screen lives at `dashboard/src/features/audit/**` and its route is
`dashboard/src/routes/_authenticated/audit.tsx`, mounted by the product server at `/admin/app/audit`.
Navigation entry (`src/lib/nav.ts`) is owned by the orchestrator, so it is **not** in this branch;
the screen is reachable today by URL and by any nav row that points at `/audit`.

Everything below was produced from this worktree on a throwaway instance:

```
RANKMADAR_DATA='E:/tmp/wt-e3-demo/data' RANKMADAR_HOST=127.0.0.1 RANKMADAR_PORT=4613 \
RANKMADAR_STORAGE=json RANKMADAR_IDENTITY=json NODE_ENV=test node server/m2.mjs

node docs/ui-evidence/audit/capture.mjs http://127.0.0.1:4613 \
     E:/youst-demo/ADMIN-CREDENTIALS.txt docs/ui-evidence/audit
```

* The data is a **copy** of the owner's demo installation (`E:/youst-demo/data` → `E:/tmp/wt-e3-demo/data`).
  The owner's installation was never written to.
* The session is obtained through the product's own `POST /api/v1/auth/login` (read from the demo's
  `ADMIN-CREDENTIALS.txt` at run time). No password is typed into the sign-in form and none is
  written into this folder.
* `dashboard/dist` is the built SPA served by `server/admin.mjs`; there is no dev server in the run.

## Endpoints the screen uses

| Call | Why |
|---|---|
| `GET /api/v1/websites/:id/technical?limit=500` | one row per stored page: the record's technical fields, the stored analysis (`scores`, `seo[]`, `readability[]`, `scoring`), `analyzedAt`, `stale` |
| `GET /api/admin/sites` | the sidebar's website inventory (`SiteProvider`, existing) — the audit is per website |
| `GET /api/v1/websites/:id/pages/:pid` | reached through the row's "Page record" link (existing page-detail screen) |
| `/editor?site=:wid&page=:pid&lang=:lang` | the product's own editor, reached through the row's "Open in editor" link |

No other request is made. The audit adds no endpoint, no aggregation route and no client-side score.

## How each class is computed

One class per page, first match wins. Every input is a field the endpoint returned; the 41/71 bands
are the product's own (`scoreRating` in `server/api-v1.mjs`).

| # | Class | Rule | Fields read |
|---|---|---|---|
| 1 | **Not analysed** | `analysis === null` | `analysis` |
| 2 | **Assessment unavailable** | an analysis is stored but `analysis.scores.seo` is not a number | `analysis.scores.seo` |
| 3 | **Critical technical** | `robots.noindex === true`, **or** a stored JSON-LD block the engine validator rejects (`jsonLd.stored && !jsonLd.valid`), **or** an hreflang structural defect (`hreflang.ok === false`, findings whose state is not `ok`/`good`/`not_applicable`) | `robots.noindex`, `jsonLd.{stored,valid,issues}`, `hreflang.{ok,findings,problems}` |
| 4 | **SEO problems** | ≥ 1 stored assessment rated `bad`, or `scores.seo ≤ 40` | `analysis.seo[]`, `analysis.readability[]` (`rating`), `analysis.scores.seo` |
| 5 | **Needs improvement** | no `bad` rating and `scores.seo` in 41–70 | same |
| 6 | **Optimized** | no `bad` rating and `scores.seo ≥ 71` | same |

A `needs_site` / `not_applicable` row is never counted as a problem or as an improvement: it is the
engine saying it cannot answer. Precedence 1–2 comes first because a missing number must not read as
a good one; 3 comes next because an unindexable page is not a content problem. The screen prints the
fired rule per row ("Why this class") and the whole table under *How each class is computed*.

**Indexability** is read off `robots`, the same field `/sitemap.xml` excludes on:
`noindex` when the server's own `noindex` flag is true, `indexable` when a directive is stored and it
is not noindex, and *no directive stored* when the record holds none (the server emits nothing, so
crawlers index by default — the screen does not invent a directive).

**Findings column** = assessments rated `bad` + technical defects. Sorting by that column uses the
same sum, and the cell prints the split (`2` / `+1 technical`).

## Filters, sorting, deep links

* Filters: free text (title / path / id / locale, client-side over the returned rows), class (the six
  cards or the selector), indexability. The active filters live in the query string
  (`?cls=critical&index=noindex&q=legacy&sort=problems&dir=desc`), so a filtered audit is a link.
* Sorting: SEO score, readability, findings, last analysed, indexability, page — header buttons with
  `aria-sort`, plus a "Sort by" selector for narrow screens. A column sorts by that column only; a
  page with no score sorts last in both directions.
* Row actions: **Open in editor** (`/editor?site=…&page=…&lang=…`, new tab), **Page record**
  (`/pages/:pid`), and **Jump to a finding** — a submenu of that page's technical defects and `bad`
  assessments. Choosing one writes `?row=:pid&finding=:pid::<scope>/<checkId>`; the row expands, the
  finding scrolls into view and is ringed. Every finding in the expanded panel carries the same link.
* If a finding link points at a page the current filters hide, the screen says so and offers to
  clear the filters instead of silently landing nowhere.

## Screenshots (1440 × 900 unless stated, full page)

| File | Proves |
|---|---|
| `01-audit-1440-ar-light.png` | the screen in Arabic, `dir=rtl`, `lang=ar`: seven-card summary strip, filters, table, footer with rules and limitations |
| `02-audit-1440-en-light.png` | the same in English (`dir=ltr`), translated headings and labels |
| `03-audit-1440-ar-dark.png`, `04-audit-1440-en-dark.png` | both themes in both languages |
| `05-audit-sort-score-1440-en-light.png` | default sort: SEO score worst-first, unscored page last |
| `06-audit-sort-findings-1440-en-light.png` | sorted by findings, most first |
| `07-audit-filter-critical-1440-en-light.png` | the "critical technical" card filters to exactly the two critical pages |
| `08-audit-filter-noindex-1440-en-light.png` | indexability filter → the one `noindex` page |
| `09-audit-search-1440-en-light.png` | text filter over title/path/id |
| `10-audit-findings-1440-en-light.png` | `?row=` opens the findings panel: technical defect (validator id + state + detail) and the stored `bad` rows with score, state and text |
| `11-audit-jump-finding-1440-ar-dark.png` | after "Jump to a finding": the URL carries the finding, the target row is open and the finding is ringed (Arabic, dark) |
| `12-audit-empty-class-1440-en-light.png` | a class with no page explains itself and keeps the row count honest ("0 of 9 pages") |
| `13-audit-error-403-1440-en-light.png` | a refused read prints the server's own status and code (`HTTP 403 · EFORBIDDEN`) — never an empty list |
| `14-audit-390-ar-light.png`, `14-audit-390-en-dark.png` | 390 px: no horizontal page overflow, the table scrolls inside its card |
| `15-audit-390-findings-ar-light.png`, `15-audit-390-findings-en-dark.png` | 390 px with a findings panel open: still no page overflow |
| `16-editor-deeplink-1440-en-light.png` | the row's editor link opens `/editor` on the same website and page (title field matches the API's record) |
| `17-audit-loading-1440-en-light.png` | the loading state names what it is waiting for (endpoint answer delayed 2.5 s for the shot; the caption is the screen's own) |
| `18-audit-no-website-1440-en-light.png` | an account with no readable website says so — plain "no data" is never dressed up as an empty table (inventory stubbed empty for the shot; the copy is the screen's own) |

`checks.json` holds all **84** assertions (0 failed) with expected/actual, plus the per-language
console/page-error counts. No rendered element uses a physical `left`/`right` utility: direction is
carried by logical properties (`ps-`, `pe-`, `text-start`, `inset-s`), and ids, paths, scores and
verdict tokens are wrapped in `<bdi dir="ltr">`.

## The raw payload the screen consumes

`api/` holds exactly what the browser read, captured with the browser's own session:

| File | Content |
|---|---|
| `api/01-login.json`, `api/02-auth-state.json` | the API login (credentials redacted) and the session state (CSRF redacted) |
| `api/03-admin-sites.json` | the website inventory, 2 sites |
| `api/04-technical.json` | the full audit payload — 9 pages with their technical fields, scores and assessment rows |
| `api/04b-technical-summary.json` | the same, flattened to what a reader needs to check the classes (per page: scores, ratings, noindex, JSON-LD verdict) |
| `api/05-page-e3-strong.json` | the page record behind the editor deep link |

## The data: a copy, plus four records the demo does not have

The demo installation has **7** stored pages on 2 websites, **all 7 analysed**, so it exercises
exactly one class ("SEO problems"). To show the other classes honestly, `prepare-demo-copy.mjs` adds
four records **to the copy** — written through the product's own store (`@rankmadar/store` `put()`)
with analyses produced by the product's own engine
(`packages/rankmadar-core/src/lib/independent-analysis.mjs` → `analyzeIndependent()`, the same
function the analysis route calls):

| Record | What it is | Class |
|---|---|---|
| `e3-unanalysed` `/wholesale/` | a stored page with no analysis | Not analysed |
| `e3-noindex` `/draft-2027/` | `robots: "noindex, follow"` + a real analysis | Critical technical (robots) |
| `e3-schema` `/legacy-catalogue/` | a stored `Article` JSON-LD block the engine validator rejects + a real analysis | Critical technical (JSON-LD) |
| `e3-strong` `/food-grade-containers/` | a genuinely well-written page (one H1, keyphrase in title/description/heading/opening, 300 words) → seo 80, no `bad` row | Optimized |

Resulting totals for `web_iNoEzTBVYD3b` (9 pages, from `api/04b-technical-summary.json`):
critical 2 · SEO problems 5 · needs improvement 0 · optimized 1 · not analysed 1 · assessment
unavailable 0. Indexability: 1 `noindex`, 8 with no directive stored.

Two classes are **empty on purpose**:

* **Needs improvement** — no page in the copy has "no `bad` row and a score of 41–70". With this
  engine, a page whose counted assessments are all `ok`/`good` lands at 71 or above; every page that
  scored 41–70 in the demo carries at least one `bad` row (usually `h1` or `readability`), which
  correctly makes it "SEO problems". `12-audit-empty-class-…png` is the screen's answer.
* **Assessment unavailable** — producing it would mean writing a record whose analysis exists but has
  no numeric score, i.e. fabricating storage state. The rule is implemented and unit-visible in
  `classify.ts`; no row was invented to fill it.

## What this API cannot provide (stated, not hidden)

* **No crawl or search-console data.** Nothing here fetches the live site: `canonical`, `robots`,
  `hreflang` and JSON-LD are what the *record* stores. A JSON-LD block that only exists in the
  site's HTML file, or a robots tag added by the server, is invisible to this screen.
* **No real index status.** "Indexability" is the record's own directive, not Google's verdict. The
  API has no "indexed / not indexed" field and the screen does not invent one.
* **No per-page pixel measurement.** The engine's title/description checks run in Node, so the width
  is a nominal estimate (`titleWidthEstimate`), not a canvas measurement.
* **No internal link graph, images or site-wide checks per page.** Those rows come back as
  `needs_site` / `not_applicable` and are listed as *not assessed* — the technical endpoint's own
  `limitations` array says why and is printed in the footer.
* **hreflang is structural only** (missing url, duplicate pair, missing self-reference); languages are
  not matched against a registry.
* **Findings are assessment ids, not DOM anchors.** The stored analysis identifies a check
  (`h1`, `contentLength`, `readability`, `keyphrase:<phrase>`) and carries its text; it does not
  point at a paragraph or a `<script>` block, so "jump to a finding" lands on the finding row inside
  the audit, not on the element in the page HTML.
* **No schema preview/generation route** in this build, and no "run analysis now" button on this
  screen: `POST /websites/:id/pages/:pid/analysis` belongs to the editor, and the audit reads the
  stored result rather than triggering work.
* **A 500-row window.** `limit=500` is the same window the page list and Technical SEO read. When
  `hasMore` is true the footer says the totals describe the rows returned, not the website total.
* **The class taxonomy is this screen's, not the product's.** The API returns numbers and ratings; it
  has no "optimized/needs improvement" verdict, so the six rules above are the contract and are
  printed on the screen itself rather than hidden in code.
