# M7 parity audit — every row against evidence in this worktree

Unit `u5-parity-audit`, branch `hermes/u5-parity-audit`, worktree `E:/tmp/wt-parity`,
HEAD `4d52476` (`origin/m7-parity`). This file replaces the v28 snapshot (26 ✅ / 12 🟡 / 18 ❌ / 3 ❓).

## What this file is, and what "verified" means here

- `docs/PARITY.md` remains the **source of truth** and the matrix the CI checker reads; its statistics block
  is generated from the matrix by `scripts/parity-stats.mjs` (the script was not modified).
- A row is **implemented+verified** only when a named test exercises it *and* that test was run in this
  worktree (or its suite output is pasted below). A file existing is not evidence.
- A row whose work belongs to M8–M11 is **out-of-scope-for-M7**, never "missing". Those nine rows moved to a
  separate table in `docs/PARITY.md` with non-numeric ids, so the checker does not count them as M7 gaps.
- Nothing here claims equivalence with the reference product's assessment set. Where YOUST uses its own
  thresholds or heuristics the row says so; the two are not interchangeable.

## Milestone ladder (and why a row carries M6)

No M8–M11 plan exists in this repository; the ladder below is the forward plan this audit uses, derived from
the work already shipped and the deferred list in `docs/ROADMAP.md` and `docs/limits.md`.

| milestone | scope | state |
|---|---|---|
| M6 | runtime, adapters (Next App/Pages, Express, static), installer, cache, PostgreSQL-backed editor, plus the inherited v28 surface that still ships (`server/serve.mjs`, `admin/`) | delivered |
| M7 | parity: independent Rust/WASM engine authoritative in API/editor/CLI, content/structure/image/link/readability assessments, keyphrase group and persistence, `rust-score` | delivered (this audit) |
| M8 | measurement integrations that need external credentials: Search Console, PageSpeed/CrUX, field CWV, IndexNow | not started |
| M9 | remaining framework adapters (Nuxt/Astro/Vite/Laravel/Django/ASP.NET), headless-CMS connectors, GitHub App install flow | partially started (adapters) |
| M10 | site operations: redirect manager UI, automated 404 handling, robots.txt editor, sitemap index/media sitemaps, cross-site dashboard | not started |
| M11 | Premium/AI content: competing-content comparison, visual schema block editor, cornerstone, internal-linking AI | not started |

Work delivered before M6 (M1–M5: store, auth, installer, editor, settings) is carried by the M6 row it is
re-verified under; the row's text keeps its original provenance. M8–M11 rows are never called "missing".

## The parity checker, as it ran

```
$ node scripts/parity-stats.mjs --check
parity statistics consistent: {"total":{"ok":33,"partial":18,"missing":0,"unverified":4},"yoast":{"ok":15,"partial":10,"missing":0,"unverified":3},"platform":{"ok":2,"partial":1,"missing":0,"unverified":0},"infra":{"ok":16,"partial":7,"missing":0,"unverified":1}}
```

It fails on this checkout only when Git rewrites the file to CRLF (`core.autocrlf=true`); with the file at
its committed LF form the check passes, which is the form CI sees. This was true at HEAD before the rewrite
and is not introduced here.

## Counts: before and after

| | ✅ verified | 🟡 partial | ❌ missing | ❓ unverified | ⏭ out-of-scope | rows counted |
|---|---|---|---|---|---|---|
| v28 snapshot (as committed) | 26 | 12 | 18 | 3 | 0 | 59 |
| this audit | 33 | 18 | 0 | 4 | 9 | 55 |

The denominator changed on purpose: nine rows are M8–M11 work, so they are counted as deferred, not as gaps.
Of the 18 ❌ rows in the snapshot, 9 are M8–M11 work (now deferred) and 9 were real: 3 are now ✅ and 6 🟡.
Two rows that were ✅ are downgraded (15, 24). No row was upgraded because a file exists.

## In-scope matrix (M6/M7)

`runtime`: **rust-wasm** = the Rust/WASM artifact computes it · **still legacy** = the pre-M7 JavaScript
implementation computes it (not the third-party engine) · **none** = no implementation. `score`: whether the
assessment can move the aggregate under `rust-score`.

| id | ms | what exists (paths) | test evidence (file + command) | runtime | score | API | editor | storage | lang | known limitation | status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | M7 | rust/keyphrase-distribution-rs/src/{content,keyphrases}.rs · packages/youst-core/src/lib/independent-analysis.mjs · packages/youst-core/src/engine/entry.js (legacy 18 ids) | tests/m7-content-assessments.test.mjs (8) `node tests/m7-content-assessments.test.mjs` · tests/m7-keyphrase-group.test.mjs (9) · tests/run.mjs (53) for the legacy id set | rust-wasm (API, editor, CLI `analyze`) · legacy only via `analyzePage`, `cli/scan.mjs` or YOUST_LEGACY_ENGINE=1 | rust-score (weights in src/score.rs) | yes | yes | n-a | AR+EN | The 18 Yoast ids are produced only by the legacy analyser; the shipping independent path returns 9 content assessments + one row per keyphrase + the distribution verdict. No check-for-check equivalence is claimed. | implemented+verified |
| 2 | M7 | rust/keyphrase-distribution-rs/src/content.rs (readability row, separate AR thresholds and advice) | tests/m7-content-assessments.test.mjs (8) `node tests/m7-content-assessments.test.mjs` | rust-wasm | rust-score (readability weight 1.0 in score.rs) | yes | yes | n-a | AR+EN | YOUST's own sentence/paragraph thresholds; not Yoast's Flesch, transition-word or passive-voice set. | implemented+verified |
| 3 | M7 | rust/keyphrase-distribution-rs/src/score.rs (weights + weighted mean) · independent-analysis.mjs RATING mapping | tests/m7-distribution-scoring.test.mjs (6) `node tests/m7-distribution-scoring.test.mjs` · tests/run.mjs (53) for scoreToRating | rust-wasm | rust-score | yes | yes | n-a | AR+EN | Weights are the documented YOUST table, not per-check Yoast weights; a category with nothing applicable reports `unavailable`, never 100. | implemented+verified |
| 4 | M7 | rust/keyphrase-distribution-rs/src/keyphrases.rs · editor additional keyphrases · store `keyphrases[]` with synonyms | tests/m7-keyphrase-group.test.mjs (9) · tests/m7-keyphrase-persistence.test.mjs (18) `node tests/m7-keyphrase-persistence.test.mjs` · `npx playwright test tests/browser/m7-distribution.spec.mjs` (18 passed) | rust-wasm | not scored by design (per-keyphrase diagnostics never enter the aggregate — asserted) | yes | yes | yes (JSON/SQLite; PostgreSQL in CI) | AR+EN | This is YOUST's keyphrase group, not Yoast Premium's related-keyphrase feature: diagnostics only, and extra keyphrases cannot move the score. | implemented+verified |
| 6 | M7 | rust/keyphrase-distribution-rs/src/arabic.rs · packages/youst-core/src/engine/ar.js | tests/ar.test.mjs (8) `node tests/ar.test.mjs` · tests/m7-content-intel.test.mjs (43) | rust-wasm (independent path) · legacy JS (ar.js) only on the legacy path | rust-score (through the text handed to the assessments) | yes | yes | n-a | AR primary; EN unaffected | Hamza/taa/yaa/tashkeel folding plus light prefix stemming — documented YOUST heuristics, not Yoast morphology. | implemented+verified |
| 7 | M7 | packages/youst-core/src/lib/render-text.mjs · content-region.mjs | tests/measure.test.mjs (7) `node tests/measure.test.mjs` | still legacy (own JS measurement layer, not Rust) | rust-score (the text handed to contentLength/readability) | n-a | n-a | n-a | AR+EN | The v28 figures (824 -> 554 words) came from a site that is not in this worktree and cannot be reproduced. | implemented+verified |
| 8 | M6 | packages/youst-core/src/engine/patch.js · api-v1 save · editor fields · cli apply | tests/patch.test.mjs (29) `node tests/patch.test.mjs` · tests/seo-verify.test.mjs (5) · tests/m4-editor-http.test.mjs (11) · tests/m5-apply.test.mjs (6) | still legacy (patch.js) | not scored | yes | yes | yes | AR+EN | Writes <head> only; a page without <head> is refused (docs/limits.md). | implemented+verified |
| 9 | M6 | packages/youst-adapters/src/next.mjs · packages/youst-next/src/index.mjs (og/twitter tags) · engine/patch.js | tests/m6-adapters.test.mjs (11, asserts twitter card) · tests/m6-next.test.mjs (8, og:title in raw HTML) · packages/youst-next/test/process.test.mjs (8) | still legacy (JS adapters) | not scored | yes (adapters) | partial (social fields render in the standalone app, not the embedded editor) | yes | AR+EN | Five tags by default (og:title/description/type/url, twitter:card); og:image only when a value is stored. | implemented+verified |
| 10 | M6 | packages/youst-editor/assets/editor.js (previewHtml, desktop/mobile) · app/youst-seo.html (Google preview) | none — the browser suite asserts findings, not the preview | still legacy (editor JS) | not scored | n-a | yes | n-a | AR+EN | Rendered but not asserted anywhere: a change to the preview would not fail any suite. | implemented+partial |
| 11 | M6 | app/youst-seo.html (Facebook + X card mock) · admin/admin.js renderSocial | none | still legacy (editor JS) | not scored | n-a | partial (standalone app and legacy admin only; the M4 embedded editor has no social preview) | n-a | AR only | No suite asserts it, and the shipping editor does not render it. | implemented+partial |
| 12 | M6 | packages/youst-store/src/resolve.mjs (%%title%% %%sep%% %%sitename%% %%excerpt%%) · api-v1 settings + preview · CLI apply | tests/m5-settings.test.mjs (12) `node tests/m5-settings.test.mjs` · tests/m5-apply.test.mjs (6) | still legacy (JS resolver) | not scored | yes | yes | yes | AR+EN | The v28 admin bulk screens (bulk-plan/bulk-apply) still have no test; the verified path is settings templates + CLI apply. | implemented+verified |
| 13 | M9 | packages/youst-core/src/lib/cross.mjs (reciprocity) · packages/youst-adapters/src/next.mjs alternates.languages | none asserts hreflang (features.test covers duplicates/orphans only) | still legacy (JS) | not scored | partial (cross report field) | no | n-a | AR+EN | Detection and adapter emission exist; neither is asserted, and there is no generator outside the Next adapter. | implemented+partial |
| 14 | M7 | packages/youst-core/src/engine/schema.js (BreadcrumbList with named ancestors) | tests/schema-bulk.test.mjs (15) `node tests/schema-bulk.test.mjs` | still legacy (JS) | not scored | yes (schema-preview) | partial (type selector only) | n-a | AR+EN | JSON-LD only: no visible trail, no breadcrumb settings. | implemented+partial |
| 15 | M7 | packages/youst-core/src/engine/schema.js (@graph: Organization, WebSite, WebPage, ImageObject, BreadcrumbList, Person, Article) · cli/build-products.mjs (own Product block) | tests/schema-bulk.test.mjs (15) `node tests/schema-bulk.test.mjs` | still legacy (JS) | not scored | yes | partial | n-a | AR+EN | Product/Event/FAQ/HowTo are not generated by schema.js; the products builder emits its own Product block and has no suite. DOWNGRADED. | implemented+partial |
| 16 | M7 | packages/youst-core/src/lib/schema-validate.mjs | tests/schema-validate.test.mjs (8) `node tests/schema-validate.test.mjs` | still legacy (JS) | not scored | yes | partial | n-a | AR+EN | Checks required fields for the types it knows; it is not a Google Rich Results test. | implemented+verified |
| 18 | M7 | packages/youst-core/src/engine/schema.js returns one @context/@graph per page | tests/schema-bulk.test.mjs (15) `node tests/schema-bulk.test.mjs` | still legacy (JS) | not scored | yes | partial | n-a | AR+EN | One @graph per page, built from site+page data; not the full Yoast graph (no Product/FAQ/HowTo nodes). | implemented+verified |
| 19 | M6 | packages/youst-next/src/index.mjs (sitemap.xml with lastmod from mtime) | packages/youst-next/test/process.test.mjs (8) `node packages/youst-next/test/process.test.mjs` | still legacy (build-time JS) | not scored | n-a | no | n-a | n/a | A static urlset written at build time; no dynamic regeneration. | implemented+verified |
| 22 | M6 | packages/youst-core/src/lib/cross.mjs (sitemap {urls, missing}) · admin cross screen · /api/cross | tests/features.test.mjs (10) `node tests/features.test.mjs` | still legacy (JS) | not scored | yes | yes (legacy admin) | n-a | AR+EN | Tested on a small fixture; the 8,378-page figure is from a site that is not present here. | implemented+verified |
| 24 | M7 | cli/crawl.mjs · packages/youst-core/src/lib/fetch-page.mjs | tests/features.test.mjs (10) covers fetch-page (301 chain, x-robots-tag, canonical verdict); no suite invokes cli/crawl.mjs | still legacy (JS) | not scored | yes (reads reports/crawl.json) | yes (legacy admin) | n-a | n/a | The crawler itself is untested; the 10/10=200 and 315ms figures are historical. DOWNGRADED. | implemented+partial |
| 25 | M6 | server/serve.mjs (/api/redirects, _redirects writer with .bak) · admin redirects screen | tests/features.test.mjs (10) add / duplicate / loop / .bak `node tests/features.test.mjs` | still legacy (JS) | not scored | yes (legacy token API; api-v1 /redirects is an explicit 501 stub) | yes (legacy admin) | yes (_redirects + .bak) | AR+EN | The 959 rules / 0 loops figure is historical; rules are applied by the host, not by the preview server. | implemented+verified |
| 26 | M7 | server/serve.mjs (youst-data/404.json) · admin redirects screen | tests/features.test.mjs (10) `node tests/features.test.mjs` | still legacy (JS) | not scored | yes | yes (legacy admin) | yes | AR+EN | Detection only; automatic redirect creation is M10. | implemented+partial |
| 27 | M7 | server/serve.mjs linkSuggest · editor insert button | tests/features.test.mjs (10) `node tests/features.test.mjs` | still legacy (JS) | not scored | yes | yes | n-a | AR+EN | Title/description similarity heuristic; not Yoast's internal-linking AI. | implemented+partial |
| 28 | M7 | rust/keyphrase-distribution-rs/src/content.rs (links row) · legacy internalLinks/externalLinks checks | tests/m7-content-assessments.test.mjs (8) `node tests/m7-content-assessments.test.mjs` | rust-wasm | rust-score (links weight 1.0, only when an inventory is supplied) | yes | yes | n-a | AR+EN | Without a link inventory the row is needs_site and leaves the score; there is no site-wide counter outside the legacy checks. | implemented+partial |
| 29 | M6 | packages/youst-core/src/lib/cross.mjs (orphans) · admin tile · /api/cross | tests/features.test.mjs (10) `node tests/features.test.mjs` | still legacy (JS) | not scored | yes | yes (legacy admin) | n-a | AR+EN | 317 pages (3.8%) was measured on the v28 site and is not reproducible here. | implemented+verified |
| 32 | M8 | packages/youst-core/src/lib/gsc.mjs (RS256 JWT) · cli/gsc.mjs · reports/gsc.json | tests/gsc.test.mjs (5) `node tests/gsc.test.mjs` — signing only, no API call | still legacy (JS client) | not scored | yes (reads a report file) | yes (legacy admin) | n-a | n/a | Never executed against Google: no key in the repo or the environment. No live evidence. | unverified |
| 33 | M8 | packages/youst-core/src/lib/psi.mjs · cli/psi.mjs | tests/psi.test.mjs (5) `node tests/psi.test.mjs` — recorded payload parsing and thresholds only | still legacy (JS client) | not scored | yes (reads a report file) | yes (legacy admin) | n-a | n/a | No live PageSpeed/CrUX call was made; the parser is what is tested. | unverified |
| 34 | M8 | packages/youst-core/src/lib/psi.mjs (CrUX field metrics + thresholds) | tests/psi.test.mjs (5) `node tests/psi.test.mjs` — thresholds only | still legacy (JS client) | not scored | yes | yes (legacy admin) | n-a | n/a | Field CWV requires the PSI integration to run; it never has, so there is no field measurement. | unverified |
| 36 | M6 | reports/*.json (cross-audit, crawl, gsc, schema, fix) · youst-report.json | tests/features.test.mjs (10) asserts the cross report shape | still legacy (JS) | not scored | yes | partial | n-a | n/a | JSON only: there is no Markdown or PDF exporter, despite the old claim. CLAIM CORRECTED. | implemented+partial |
| 37 | M6 | packages/youst-adapters · packages/youst-next · packages/youst-installer · cli apply | tests/m6-next.test.mjs (8, real Next 15.5.29 build) `node tests/m6-next.test.mjs` · tests/m6-express.test.mjs (6) · scripts/acceptance-m1.mjs (16) | still legacy (build-time JS) | not scored | yes | n-a | yes | AR+EN | Static/SSG for the batch path; the Next adapter needs `next build && youst-next --site out`, not the webpack hook. | implemented+verified |
| 38 | M6 | packages/youst-adapters/src/next.mjs (generateMetadata, ISR revalidate, Pages Router props) · admin rollback | tests/m6-isr.test.mjs (8) `node tests/m6-isr.test.mjs` · tests/m6-pages-runtime.test.mjs (8) `node tests/m6-pages-runtime.test.mjs` | still legacy (adapter JS) | not scored | yes | yes | yes | AR+EN | SSR/ISR exist only through the Next adapter; the webpack `done` hook still runs before out/ is written. | implemented+verified |
| 39 | M9 | packages/youst-store/src/postgres-store.mjs · packages/youst-auth/src/sql-identity-repository.mjs · no CMS connector | packages/youst-store/test/store.test.mjs (20) `node packages/youst-store/test/store.test.mjs`; PostgreSQL suites are CI-only | still legacy (JS) | not scored | yes | n-a | yes (PostgreSQL, CI-only) | n/a | Database storage exists; headless-CMS connectors (Contentful/Sanity/Strapi) do not. No live PostgreSQL here. | implemented+partial |
| 40 | M9 | packages/youst-adapters (next, express) · packages/youst-installer (static/express/next) · cli apply | tests/m6-adapters.test.mjs (11) · tests/m6-next.test.mjs (8) · tests/m6-express.test.mjs (6) · tests/m6-installer.test.mjs (8) | still legacy (JS) | not scored | yes | n-a | yes | AR+EN | Nuxt/Astro/Vite/Laravel/Django/ASP.NET are absent — M9. | implemented+partial |
| 41 | M6 | packages/youst-store (JSON/SQLite/PostgreSQL adapters, revisions, resolve) | packages/youst-store/test/store.test.mjs (20) · scripts/acceptance-m1.mjs (16) `node scripts/acceptance-m1.mjs .` · tests/m5-apply.test.mjs (6) | still legacy (JS) | not scored | yes | yes | yes | AR+EN | SQLite tested; PostgreSQL only in CI. | implemented+verified |
| 42 | M6 | api-v1 /websites/:wid/settings + preview · packages/youst-store/src/resolve.mjs · editor settings section · youst.map.json types | tests/m5-settings.test.mjs (12) `node tests/m5-settings.test.mjs` · tests/m5-apply.test.mjs (6) | still legacy (JS) | not scored | yes | yes | yes | AR+EN | Content types come from the pages present plus `page`; there is no type builder beyond templates. | implemented+verified |
| 43 | M6 | packages/youst-auth (scrypt, sessions, lockout, invites, reset, MFA, RBAC) · api-v1 | tests/m2-auth.test.mjs (18) `node tests/m2-auth.test.mjs` · tests/m2-security.test.mjs (26) | still legacy (JS) | not scored | yes | yes (login/setup/CSRF) | yes (JSON; PostgreSQL in CI) | AR+EN | MFA over HTTP and mail are CI-only (PostgreSQL + Mailpit) and were not executed here; SSO is not implemented. | implemented+verified |
| 44 | M6 | packages/youst-store/src/base-store.mjs (append-only revisions) · api-v1 revisions/rollback · editor history panel | packages/youst-store/test/store.test.mjs (20) · tests/m4-editor-analysis.test.mjs (10) · tests/m4-editor-http.test.mjs (11) · `npx playwright test tests/browser/m7-distribution.spec.mjs` (18) restore step | still legacy (JS) | not scored | yes | yes | yes | AR+EN | Rollback creates a new revision; the audit hash chain is a separate mechanism from SEO revisions. | implemented+verified |
| 45 | M6 | packages/youst-core/src/lib/ssrf-fetch.mjs · engine/patch.js escaping · adapters jsonld.mjs · upload whitelist | tests/ssrf.test.mjs (10) · tests/m2-auth.test.mjs (dangerous URLs, JSON-LD cannot close its script) · tests/m6-express.test.mjs (hostile metadata escaped) · tests/plugin-server.test.mjs (traversal) | still legacy (JS) | not scored | yes | partial | n-a | n/a | No adversarial XSS test against the rich editor; uploads are whitelisted (images; pdf/docx/xlsx in the media library) with no malware scanning. | implemented+partial |
| 46 | M6 | server/api-v1.mjs (48 routes) · docs/openapi.yaml · ETag, request id, unified errors | tests/m2-api-contract.test.mjs (3 · routes 48 · documented 48) · tests/m2-security.test.mjs (26) · tests/m6-row18.test.mjs (10) | still legacy (JS) | not scored | yes | yes | yes | AR+EN | /api/v1 has no breaking-change policy or deprecation window; /jobs, /reports and /sitemaps are explicit 501s. | implemented+verified |
| 47 | M6 | packages/youst-core/src/lib/parallel.mjs · scan-worker.mjs · cli scan --jobs | tests/scan.test.mjs (5) `node tests/scan.test.mjs` | still legacy (JS) | not scored | no | no | n-a | n/a | Worker threads for scanning only: no durable queue, no retries or scheduling (/jobs -> 501). The 39.4s->17.7s figure is historical. | implemented+partial |
| 49 | M10 | multi-tenant store and identity · editor website list · api-v1 websiteScope | tests/m6-row18.test.mjs (10) cross-tenant denial `node tests/m6-row18.test.mjs` · tests/m4-editor-http.test.mjs (11, foreign website 404) | still legacy (JS) | not scored | yes | yes (per-website picker) | yes | AR+EN | Multi-tenant data and switching are verified; there is no cross-site dashboard or roll-up (M10). | implemented+partial |
| 50 | M6 | packages/youst-auth (scrypt, sessions, lockout, invites, reset, MFA) | tests/m2-auth.test.mjs (18) `node tests/m2-auth.test.mjs` | still legacy (JS) | not scored | yes | partial | yes | AR+EN | MFA over HTTP, mail and PostgreSQL paths are CI-only. | implemented+verified |
| 51 | M6 | packages/youst-auth/src/permissions.mjs (deny-by-default, website-scoped) | tests/m2-security.test.mjs (26, incl. role matrix 10/11) `node tests/m2-security.test.mjs` · tests/m2-auth.test.mjs | still legacy (JS) | not scored | yes | yes | yes | AR+EN | Six roles; no custom-role builder. | implemented+verified |
| 52 | M6 | api-v1 websiteScope / tenant resolution · store tenant scoping | tests/m2-security.test.mjs (26, checks 13/14) · tests/m6-row18.test.mjs (10) | still legacy (JS) | not scored | yes | yes | yes | AR+EN | Cross-tenant denial is 404 by design; the PostgreSQL RLS path is CI-only. | implemented+verified |
| 53 | M6 | server/api-v1.mjs (pagination, ETag, X-Request-Id, unified errors) · docs/openapi.yaml | tests/m2-api-contract.test.mjs (3 · 48/48) · tests/m2-security.test.mjs (26) | still legacy (JS) | not scored | yes | yes | yes | AR+EN | Contract is documentation-tested, not schema-validated at runtime. | implemented+verified |
| 54 | M6 | packages/youst-auth token store (hashed, scoped, revocable, rotating, IP-bound) | tests/m2-auth.test.mjs (18) · tests/m2-security.test.mjs (26, check 15) | still legacy (JS) | not scored | yes | partial | yes | n/a | No key-management UI (create/rotate through the API only). | implemented+verified |
| 55 | M6 | server CSRF + CORS + security headers | tests/m2-security.test.mjs (26) checks 4, 5, 6, 16, 17 | still legacy (JS) | not scored | yes | yes | n-a | n/a | Same-origin only by default; a site with a strict CSP cannot use the injected editor button (docs/limits.md). | implemented+verified |
| 56 | M6 | packages/youst-store/src/postgres-store.mjs · packages/youst-auth/src/sql-identity-repository.mjs · migrations/*.sql | ci.yml postgres job only (verify-postgres, m2-postgres-http, m2-tenant-http, m2-two-server, m2-resilience, m5-apply-pg, m6-row18-pg, m3-install-pg) — NOT executed in this worktree | still legacy (JS) | not scored | yes | n-a | yes | n/a | No PostgreSQL or Docker in this environment, so no output was produced locally; it cannot be upgraded on the strength of the workflow file alone. | implemented+partial |
| 57 | M6 | packages/youst-editor (login, setup, logout, CSRF bootstrap) · api-v1 /users, /users/:id/status, /auth/invite | tests/m2-security.test.mjs (setup, login, CSRF, headers) · tests/m4-editor-http.test.mjs (11) | still legacy (JS) | not scored | yes | yes | yes | AR+EN | No user/role management screen: invitations and role changes are API-only. | implemented+partial |
| 58 | M6 | packages/youst-auth/src/rate-limit.mjs · pg-rate-limit.mjs | tests/m2-security.test.mjs (26, check 19 login 429) · tests/m2-auth.test.mjs (rate limiter) | still legacy (JS) | not scored | yes | n-a | in-memory or PostgreSQL | n/a | The in-memory limiter is per process; the PostgreSQL limiter is CI-only. | implemented+verified |
| 59 | M6 | identity audit_logs hash chain · GET /audit · verifyAuditChain | tests/m2-auth.test.mjs (18) · tests/m2-security.test.mjs (26, check 20 actor) | still legacy (JS) | not scored | yes | n/a | yes | n/a | The SECURITY DEFINER head review (m2-audit-head) is CI-only. | implemented+verified |
| 60 | M7 | packages/youst-core/src/lib/independent-analysis.mjs · keyphrase-distribution-wasm.mjs · api-v1 default path · `youst analyze` | tests/m7-independent-runtime.test.mjs (9) `node tests/m7-independent-runtime.test.mjs` (yoastseo blocked at resolution and renamed on disk) · tests/m7-distribution-http.test.mjs (6) | rust-wasm | rust-score | yes | yes | yes | AR+EN | cli/scan.mjs and cli/collect-strings.mjs still require the legacy engine; YOUST_LEGACY_ENGINE=1 keeps a comparison path. | implemented+verified |
| 61 | M7 | packages/youst-core/src/lib/content-intel.mjs (sentences, terms, n-gram phrases, topic ranking) | tests/m7-content-intel.test.mjs (43) `node tests/m7-content-intel.test.mjs` | still legacy (own JS module, not Rust) | not scored | no | no | n-a | AR+EN | Exported from @youst/core but no consumer: nothing in the API, editor or CLI calls it. Declared heuristic output (no AI). | implemented+partial |
| 62 | M6 | packages/youst-installer (detect/plan/apply/upgrade/rollback/uninstall) · packages/youst-plugin-sdk (hooks, veto, timeout) | tests/m6-installer.test.mjs (8) `node tests/m6-installer.test.mjs` · tests/m6-installer-lifecycle.test.mjs (7) · tests/m3-plugin-sdk.test.mjs (10) · tests/m3-plugin-host.test.mjs (5) | still legacy (JS) | not scored | n-a | n-a | yes (installer config) | AR+EN (setup text) | The WordPress mu-plugin is a generated fixture validated with php -l; no live WordPress runtime. | implemented+verified |
| 63 | M6 | tests/browser/pg-persistence.spec.mjs · scripts/seed-pw-postgres.mjs · ci.yml postgres job | npx playwright test tests/browser/pg-persistence.spec.mjs — requires YOUST_PG_URL; not run in this worktree | rust-wasm (analysis) over PostgreSQL | rust-score | yes | yes | yes (PostgreSQL) | AR+EN | No PostgreSQL here, so the suite could not run; the JSON-backed browser suite did run (18 passed) but does not cover this row. | unverified |
| 64 | M6 | packages/youst-core/src/lib/index-cache.mjs · packages/youst-adapters cache/invalidate | tests/m6-cache.test.mjs (11) `node tests/m6-cache.test.mjs` | still legacy (JS) | not scored | yes | yes | n-a | AR+EN | Invalidation is in-process; with several server processes a save does not invalidate another process cache (multi-instance is disabled). | implemented+verified |

## Deferred: M8–M11 (out-of-scope-for-M7)

| id | previous id | feature | milestone | why it is not an M7 gap |
|---|---|---|---|---|
| M11-5 | 5 | مقارنة المحتوى المنافس (Premium) | M11 | لا كود ولا خطة تنفيذ: خصيصة Premium تتطلب مزوّد SERP أو محتوى منافساً مُدخلاً. |
| M11-17 | 17 | محرر بلوكات Schema بصري (Premium) | M11 | لا محرّر بلوكات Schema؛ المحرّر يختار نوع الصفحة فقط. |
| M10-20 | 20 | sitemap صور/فيديو/أخبار | M10 | لا خرائط صور/فيديو/أخبار؛ sitemaps/products.xml موجود لكنه ليس خريطة وسائط. |
| M10-21 | 21 | sitemap index للمواقع الكبيرة | M10 | ملف urlset واحد؛ لا sitemap index ولا تقسيم للمواقع الكبيرة. |
| M10-23 | 23 | إدارة robots.txt | M10 | لا محرّر robots.txt؛ meta robots فقط. |
| M11-30 | 30 | Cornerstone content | M11 | content-intel يعلن bucket فارغاً باسم cornerstone بلا فحص. |
| M11-31 | 31 | Internal linking AI (Premium) | M11 | لا اقتراحات ربط داخلي بالذكاء الاصطناعي. |
| M8-35 | 35 | IndexNow | M8 | لا أثر لـIndexNow في الكود. |
| M9-48 | 48 | GitHub App (تركيب كإضافة) | M9 | لا تطبيق GitHub ولا تدفّق تثبيت/PR. |

## Downgrades (as important as upgrades)

| id | before | after | why |
|---|---|---|---|
| 15 JSON-LD generation | ✅ | 🟡 | `schema.js` emits Organization/WebSite/WebPage/ImageObject/BreadcrumbList/Person/Article. `Product` is emitted only by the separate `cli/build-products.mjs` (no suite); `Event`/`FAQ`/`HowTo` do not exist. The v28 row claimed the whole Yoast type set. |
| 24 real crawl | ✅ | 🟡 | No suite invokes `cli/crawl.mjs`. The old ✅ rested on a live-site run (10/10 = 200, ttfb 315 ms) that cannot be reproduced from this worktree; only `lib/fetch-page.mjs` is asserted, through `tests/features.test.mjs`. |

Claim corrections that did not change a status (the old text overstated what the code does):

- **36 exportable reports**: there is no Markdown or PDF exporter anywhere in the tree; reports are JSON
  (`reports/*.json`, `youst-report.json`). The row had invented "MD" support.
- **12 bulk templates**: the verified path is website settings + `%%title%%` templates and CLI apply. The v28
  admin bulk screens (`bulk-plan`/`bulk-apply`) still have no test; the row implied the panel was verified.
- **22 / 25 / 29 / 47 / 1**: the site figures (8,378 pages, 959 redirect rules, 317 orphans, 39.4s→17.7s,
  "18 checks returned") are historical measurements from a site that is not in this worktree. The rows keep
  their status because a test exercises the code, but the numbers are no longer presented as current evidence.

## Upgrades

| id | before | after | evidence |
|---|---|---|---|
| 4 multiple / related keyphrases | ❌ | ✅ | `keyphrases.rs` group + persistence + editor controls; `m7-keyphrase-group` 9, `m7-keyphrase-persistence` 18, browser 18. Documented as YOUST's group, not Yoast Premium related keyphrases. |
| 10 SERP preview | ❌ | 🟡 | `editor.js previewHtml` renders desktop/mobile search appearance. No test asserts it. |
| 11 social preview | ❌ | 🟡 | `app/youst-seo.html` renders Facebook and X cards; the embedded editor does not. No test. |
| 18 @graph | 🟡 | ✅ | `schema.js` builds one `@graph`; `schema-bulk` 15 asserts it. |
| 38 SSR / ISR | ❌ | ✅ | `m6-isr` 8 and `m6-pages-runtime` 8 on a real Next build; revision restore regenerates the page. |
| 39 database storage | ❌ | 🟡 | PostgreSQL store and SQL identity exist; no CMS connector and no live PostgreSQL here. |
| 40 adapters | ❌ | 🟡 | Next App/Pages, Express and static verified (`m6-adapters` 11, `m6-next` 8, `m6-express` 6, `m6-installer` 8); five frameworks absent. |
| 42 settings / templates | 🟡 | ✅ | `m5-settings` 12, `m5-apply` 6 (`%%title%%`, separator, precedence). |
| 43 users / roles / tenancy | ❌ | ✅ | `m2-auth` 18, `m2-security` 26. |
| 46 REST API | 🟡 | ✅ | 48 routes, `m2-api-contract` 3 (48/48), `m2-security` 26, `m6-row18` 10. |
| 49 multi-site | ❌ | 🟡 | multi-tenant data and a website picker verified; no cross-site dashboard. |
| 57 auth UI | ❌ | 🟡 | editor login/setup/CSRF verified; no user-management screen. |

## Implemented but not verified — and what would verify each

| id | row | blocker | what would verify it |
|---|---|---|---|
| 32 | Search Console | no key, no live call; only JWT signing is tested | a recorded real `searchanalytics` response against a property the owner controls |
| 33 | PageSpeed / CrUX | parser tested on recorded payloads | one live PSI response with a key, stored as evidence |
| 34 | field CWV | depends on 33 | same |
| 56 | PostgreSQL adapter | no Docker/PostgreSQL in this environment | the CI postgres job output, or a local server run |
| 63 | PostgreSQL browser workflow | same | `npx playwright test tests/browser/pg-persistence.spec.mjs` with `YOUST_PG_URL` |

Rows that stay **partial** although code exists, because no test asserts the behaviour: 10, 11, 13, 14, 45
(no adversarial XSS test on the rich editor), 47 (no queue), 61 (content intelligence has no consumer).

Rows 13, 32, 33, 34, 39, 40, 49 and 57 carry a later milestone but **stay in the counted matrix**: each has
code in the tree, so calling it out-of-scope-for-M7 would hide work that exists. Only rows with no code at
all were moved to the deferred table.

## Notes that matter for M7 acceptance

- The shipping analysis path is independent: `tests/m7-independent-runtime.test.mjs` runs with `yoastseo`
  blocked at module resolution and again with the package renamed on disk. The legacy engine remains reachable
  through `analyzePage`, `YOUST_LEGACY_ENGINE=1`, and `cli/scan.mjs` — so the GPL dependency is still present,
  which `docs/ASSESSMENT-OWNERSHIP.md` records.
- Eight M7 suites are not registered in `test:all`/CI: `m7-content-assessments`, `m7-keyphrase-group`,
  `m7-transport`, `m7-distribution-http`, `m7-distribution-integration`, `m7-distribution-package`,
  `m7-distribution-scoring`, `m7-wasm`. They are green locally, but a regression would not fail CI.
  `m7-keyphrase-persistence` runs only in the postgres CI job, and `m7-independent-runtime` +
  `m7-content-intel` are the only M7 suites inside `test:all`. This audit does not change `package.json` or
  `ci.yml` (outside its ownership); it records the gap.
- `tests/m7-wasm.test.mjs` exits 3 here because it looks for a `cargo build` artifact under `target/`. The
  shipped `rust/.../dist/*.wasm` is what the other M7 suites and the server load.

## Verification log (commands actually run in this worktree)

```
# Every command below was run in E:/tmp/wt-parity (branch hermes/u5-parity-audit, HEAD 4d52476).
# The final line of each run is quoted verbatim; nothing is summarised from memory.

node scripts/parity-stats.mjs            -> rewritten (statistics block regenerated from docs/PARITY.md)
node scripts/parity-stats.mjs --check    -> see the checker section above

node tests/run.mjs                       -> ALL 53 CHECKS PASSED            (legacy analyser contract: 21+7 ids, rating, titleWidth note)
node tests/ar.test.mjs                   -> ALL 8 CHECKS PASSED             (Arabic folding / counting)
node tests/measure.test.mjs              -> ALL 7 CHECKS PASSED             (visible-text measurement)
node tests/patch.test.mjs                -> ALL 29 CHECKS PASSED            (head tag writer, idempotent, .bak)
node tests/schema-validate.test.mjs      -> ALL 8 CHECKS PASSED
node tests/schema-bulk.test.mjs          -> 15 checks passed                (@graph, article+person, idempotent, HTTP plan/apply)
node tests/seo-verify.test.mjs           -> ALL 5 CHECKS PASSED
node tests/features.test.mjs             -> ALL 10 CHECKS PASSED            (map, cross, fetch-page 301, redirects, link-suggest, 404 log, rollback)
node tests/ssrf.test.mjs                 -> ALL 10 CHECKS PASSED
node tests/scan.test.mjs                 -> ALL 5 CHECKS PASSED             (parallel <= serial)
node tests/overrides.test.mjs            -> ALL 18 CHECKS PASSED
node tests/title-width.test.mjs          -> ALL 5 CHECKS PASSED
node tests/i18n.test.mjs                 -> ALL 13 CHECKS PASSED
node tests/plugin-server.test.mjs        -> ALL 28 CHECKS PASSED
node tests/gsc.test.mjs                  -> ALL 5 CHECKS PASSED             (JWT signing only; no API call)
node tests/psi.test.mjs                  -> ALL 5 CHECKS PASSED             (recorded payload + thresholds only)
node packages/youst-store/test/store.test.mjs  -> ALL 20 CHECKS PASSED      (JSON + SQLite; postgres adapter fails loudly with no server)
node packages/youst-core/test/core.test.mjs    -> ALL 5 CHECKS PASSED
node packages/youst-next/test/process.test.mjs -> ALL 8 CHECKS PASSED      (tags once, sitemap written, idempotent report)
node scripts/acceptance-m1.mjs .          -> ALL 16 ACCEPTANCE CHECKS PASSED (tarball install, rebuild, byte-identical restore, idempotent apply)

node tests/m2-auth.test.mjs              -> ALL 18 CHECKS PASSED
node tests/m2-security.test.mjs          -> ALL 26 CHECKS PASSED
node tests/m2-api-contract.test.mjs      -> ALL 3 CHECKS PASSED · routes 48 · documented 48
node tests/m4-editor-analysis.test.mjs   -> ALL 10 EDITOR ANALYSIS CHECKS PASSED
node tests/m4-editor-http.test.mjs       -> ALL 11 EDITOR HTTP CHECKS PASSED
node tests/m5-settings.test.mjs          -> ALL 12 SETTINGS/TEMPLATE CHECKS PASSED
node tests/m5-apply.test.mjs             -> ALL 6 CLI APPLY CHECKS PASSED
node tests/m6-adapters.test.mjs          -> ALL 11 ADAPTER CHECKS PASSED
node tests/m6-next.test.mjs              -> ALL 8 REAL NEXT.JS CHECKS PASSED · next 15.5.29 · react 19.3.1
node tests/m6-isr.test.mjs               -> ALL 8 ISR REGENERATION CHECKS PASSED
node tests/m6-pages-runtime.test.mjs     -> ALL 8 PAGES ROUTER RUNTIME CHECKS PASSED
node tests/m6-cache.test.mjs             -> ALL 11 CACHE MANAGEMENT CHECKS PASSED
node tests/m6-express.test.mjs           -> ALL 6 REAL EXPRESS CHECKS PASSED · express 4.22.3 · packed artifacts
node tests/m6-installer.test.mjs         -> ALL 8 INSTALLER FRAMEWORK CHECKS PASSED
node tests/m6-installer-lifecycle.test.mjs -> ALL 7 INSTALLER LIFECYCLE CHECKS PASSED
node tests/m6-row18.test.mjs             -> ALL 10 DENY-BY-DEFAULT CHECKS PASSED
node tests/m3-plugin-sdk.test.mjs        -> ALL 10 PLUGIN SDK CHECKS PASSED
node tests/m3-plugin-host.test.mjs       -> ALL 5 PLUGIN HOST CHECKS PASSED

node tests/m7-independent-runtime.test.mjs    -> ALL 9 INDEPENDENT RUNTIME CHECKS PASSED
node tests/m7-content-assessments.test.mjs    -> ALL 8 CONTENT ASSESSMENT CHECKS PASSED
node tests/m7-keyphrase-group.test.mjs        -> ALL 9 KEYPHRASE GROUP CHECKS PASSED
node tests/m7-keyphrase-persistence.test.mjs  -> ALL 18 KEYPHRASE PERSISTENCE CHECKS PASSED (JSON + SQLite here; PostgreSQL in CI)
node tests/m7-content-intel.test.mjs          -> ALL 43 CHECKS PASSED
node tests/m7-transport.test.mjs              -> ALL 10 TRANSPORT CHECKS PASSED
node tests/m7-distribution-scoring.test.mjs   -> ALL 6 SCORING CHECKS PASSED
node tests/m7-distribution-http.test.mjs      -> ALL 6 DISTRIBUTION HTTP CHECKS PASSED
node tests/m7-distribution-integration.test.mjs -> ALL 6 INTEGRATION CHECKS PASSED
node tests/m7-distribution-package.test.mjs   -> ALL 5 PACKAGED ARTIFACT CHECKS PASSED
node tests/m7-wasm.test.mjs                   -> SKIPPED — the wasm artifact is not built (looks for rust/keyphrase-distribution-rs/target/...; exit 3)

npx playwright test tests/browser/m7-distribution.spec.mjs -> 18 passed (41.6s)
# JSON-backed editor session: EN/AR distribution states, content findings, keyphrase group, save/reload/restore.

# Not run in this worktree, and therefore not used as evidence for any ✅:
#   tests/m2-postgres-http, m2-tenant-http, m2-two-server, m2-resilience, m2-audit-head, m2-mail-http,
#   m2-mfa-http, m3-plugin-pg, m3-install-pg, m3-install-e2e, m5-apply-pg, m6-row18-pg,
#   tests/browser/pg-persistence.spec.mjs  — need PostgreSQL / Mailpit (no Docker in this environment).
#   tests/m6-packaged.test.mjs — did not complete (npm install of five tarballs hung in this environment);
#   no verdict is recorded for it, and no row cites it.
```

## What this audit does not claim

- No check-for-check equivalence with Yoast: the independent engine returns its own set (9 content
  assessments + one row per keyphrase + distribution), and YOUST thresholds are not Yoast thresholds.
- No security certification: OWASP-style claims are out of scope, and the editor XSS surface is untested.
- No CI result is reproduced here except what the commands above show; PostgreSQL jobs were not run locally.

