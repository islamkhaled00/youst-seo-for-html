# UX-A — the RankMadar dashboard on a vendored shadcn-admin

Branch `hermes/uxa-shadcn` (off the frozen RC `d02af6a`), worktree `E:/tmp/wt-uxa`.
Scope of this session: `dashboard/**` (new), the additive SPA route in `server/admin.mjs`, and this
document. Nothing under `packages/rankmadar-core`, `rust/**`, scoring, storage,
`packages/rankmadar-editor/assets/editor.js` or `m7-parity` was touched.

## 1. What was vendored

| | |
|---|---|
| Upstream | https://github.com/satnaing/shadcn-admin |
| Clone URL | `https://github.com/satnaing/shadcn-admin.git` |
| Pinned commit | `de00d9aecf83d50a2aba9770fdf25c4811b39281` |
| Licence | MIT © 2024 Sat Naing — `dashboard/LICENSE` unchanged, byte for byte |
| Location | `dashboard/` (top level), built to `dashboard/dist` (committed) |
| Provenance and every deviation | `dashboard/VENDOR.md` |

The template's demo product was removed rather than hidden: the fake sign-in (`sleep(2000)`, mock
user, `mock-access-token` in a readable cookie), the demo users/tasks/chats/apps/changelog surfaces,
the fake "teams" switcher, the settings drawer with fake billing, the sponsor block, the demo
dashboard charts and every test that asserted them. `dashboard/VENDOR.md` lists each removed path
with its reason. No mock login path survives anywhere in the build.

## 2. How it is served — no second dev server

`server/admin.mjs` gained one additive branch: `/admin/app` and everything under it is served from
`dashboard/dist` with an SPA history fallback.

```
GET /admin/app              → 200 text/html (index.html, no-store, own CSP)
GET /admin/app/pages        → 200 text/html (history fallback)
GET /admin/app/assets/*.js  → 200 application/javascript (immutable, fingerprinted)
GET /admin/app/assets/no.js → 404 application/json  (a missing module must not answer with HTML)
GET /admin/app/brand/*.png  → 200 image/png
```

The path is `/admin/app` rather than `/app` because `server/m2.mjs` — which owns top-level routing
and is outside this session's write scope — only delegates `/admin*`, `/__rankmadar/*` and `/api/*` to
the admin/api handlers. Moving the mount to `/app` is a one-line addition to `m2.mjs`
(`url.pathname === '/app' || url.pathname.startsWith('/app/')`) plus `base`/`basepath` in
`dashboard/vite.config.ts` and `src/main.tsx`; nothing else depends on the prefix. The legacy vanilla
`/admin` page is untouched and still answers.

The SPA's data calls are always same-origin: `/api/v1/*` (REST) and `/api/admin/*` (multi-site
inventory). No client-side environment variable, no second origin, no proxy.

## 3. Authentication is the product's, not the template's

| Step | Call | Notes |
|---|---|---|
| Session check | `GET /api/v1/auth/me` | returns `{user, permissions, websites, csrf}` or `{user:null}`; the route guard calls it before rendering the shell |
| Sign in | `POST /api/v1/auth/login` `{email,password}` | sets `rm_sid`, `HttpOnly`, `SameSite=Lax`, 12 h |
| Sign out | `POST /api/v1/auth/logout` | revokes the session server-side, then clears the cookie |
| Mutations | any non-GET | sends `x-csrf-token` from the session the server returned |

- The browser never holds a token: the cookie is HttpOnly, so `src/stores/auth-store.ts` only mirrors
  what the server reports. No secrets, no `VITE_*` credentials, no Clerk, no external auth.
- A rejected sign-in is shown with the server's own code (`EBADCREDENTIALS` → 401) — see
  `docs/ui-evidence/uxa/02-signin-rejected-1440-ar-light.png`.
- An unauthenticated visitor to any deep link is redirected to the sign-in screen and returned
  afterwards (`post-login honours the requested redirect` in `checks.json`).
- `GET /api/admin/sites` without a session answers `401 UNAUTHENTICATED`
  (`docs/ui-evidence/uxa/api/11-anonymous-sites.json`).

## 4. What is wired to real data, and what is deliberately absent

| Section | State | Data source |
|---|---|---|
| Dashboard | available | `GET /api/admin/sites` — site counts, page/analysis counts, findings, status, arrival time |
| Websites | available | `GET /api/admin/sites` |
| Website detail | available | `GET /api/admin/sites/:id` — health by assessment, latest pages, revision window, settings, capabilities |
| Pages | available | `GET /api/v1/websites/:id/pages` (500-row page, filtered in the browser) |
| Page detail | available | `GET /api/v1/websites/:id/pages/:pid` — record + server-resolved metadata with provenance |
| SEO Editor | entry point | the product's own `/editor` surface, opened with the selected language; not re-implemented |
| Revisions | available | `GET /api/admin/sites/:id` window summary + `GET /api/v1/websites/:id/pages/:pid/revisions` rows |
| Settings | available (site settings read-only) | `GET /api/v1/websites/:id/settings`; interface theme/language/layout are local preferences |
| Integrations | available | `GET /api/v1/github/installations`, plus links to the product's `/robots.txt` and `/sitemap.xml` |
| About | available | static identity + `GET /api/v1/health` |
| Content Intelligence, Links, Redirects, Schema, Sitemaps, Reports | **not available** | no endpoint in this build — rendered as disabled controls with an explicit "not available" badge and listed in the About availability table; never a dead link |

Empty, loading and failed are three separate states (`src/components/states.tsx`). A failed request
shows the HTTP status, the server's error code and its request id — it never renders as "no data".
One deliberate mapping: `GET /api/v1/websites/:id/pages` reports a tenant-wide `total`, so the page
list counts the rows it actually received and labels the API total separately instead of presenting it
as the site's page count.

## 5. Brand

- Tokens from the brief are the theme variables: midnight `#070F23`, deep navy `#111D35`, emerald
  `#10B981` (darkened to `#047857` on the primary button in the light theme so white text clears
  4.5:1), orbital teal `#00C9B7`, cosmic cyan `#06B6D4`, starlight `#F8FAFC`, canvas `#F5F7FA`,
  ink `#102033`. The sidebar is a midnight surface in both themes, and the active section is emerald.
  Semantic good/warning/bad colours are separate from the decorative accents.
- The approved logo is used unmodified: `dashboard/public/brand/rankmadar-logo.png` is the master,
  SHA-256 `306b67114ad411749187df0c71ed93f8418686614664e46339d72c8954ea2832` (verified on disk and
  again over HTTP by the browser check). It is presented as what it is — raster artwork on a dark
  background, not transparent, not vector. `rankmadar-logo-720.png` is a pure downscale for display
  (no crop, no stretch, no recolour); `favicon-{64,192}.png` letterbox the whole artwork on midnight.
  No treatment crops the emblem or the wordmark.
- Attribution: `RankMadar — Developed by Eng. Islam Khaled` in the administration footer, the Arabic
  `تطوير المهندس إسلام خالد` in the Arabic interface, `Founder & Lead Developer: Eng. Islam Khaled` and
  `رانك مدار` on About, and the founder line is not duplicated beside the lockup that already
  contains it.
- Not renamed, on purpose: `@rankmadar/*` packages, the `rankmadar` CLI, routes, cookie names (`rm_sid`,
  `dir`, `lang`, `rankmadar.site`, `sidebar_state`), env vars, storage ids. `RankMadar` is a display
  identity only.

## 6. Arabic and English, RTL and LTR

- Upstream `DirectionProvider` remains the single direction source (Radix direction + `dir` on
  `<html>` + `dir` cookie). Its one change: with no `dir` cookie it follows the persisted `lang`
  cookie, so a first Arabic visit is RTL immediately instead of flipping after mount.
- `LocaleProvider` owns `lang`, derives `t()`, persists the language in a cookie, and asks
  `DirectionProvider` for the matching direction.
- Verified in the browser: `html[lang]`/`html[dir]` switch to `en`/`ltr`, the heading and footer
  re-translate in place, the choice survives a reload.
- Assessment labels are translated (`good`/`ok`/`bad`/`not_applicable`/`needs_site`/`unsupported`);
  raw rating keys never reach the screen. Dates are Gregorian with Latin digits in both languages
  (`Intl.DateTimeFormat(..., {calendar:'gregory', numberingSystem:'latn'})`), so a URL, an id and a
  timestamp in one row stay readable. URLs, ids and endpoints render inside `<bdi dir="ltr">`.
- 390 px to 1440 px+: no horizontal page scroll at 390 (checked), tables scroll inside their own
  container, the sidebar becomes a sheet, and the shell is verified at 1440.

## 7. Build output (real, from this branch)

```
$ cd dashboard && npm ci && npm run build      # vite build && tsc -b
dist/index.html                             0.86 kB │ gzip:   0.51 kB
dist/assets/index-DuOX3TD6.css             83.34 kB │ gzip:  13.80 kB
dist/assets/index-ChcEITOj.js             576.16 kB │ gzip: 181.84 kB   entry
dist/assets/check-D8dfTEtQ.js              68.32 kB │ gzip:  23.93 kB   form + zod + radix primitives
dist/assets/route-Ck3LtcF4.js              60.96 kB │ gzip:  17.95 kB   authenticated shell
dist/assets/sign-in-CyTFQJxb.js            52.56 kB │ gzip:  18.38 kB   sign-in route
dist/assets/settings-BRo-tNYa.js           28.03 kB │ gzip:   9.11 kB   settings route
dist/assets/theme-switch-DvLTdoD2.js       21.35 kB │ gzip:   7.13 kB   theme menu
dist/assets/_siteId-DEDQpuA-.js             9.12 kB │ gzip:   2.18 kB   website detail
dist/assets/_pageId-DlXMdHOO.js             5.16 kB │ gzip:   1.68 kB   page detail
dist/assets/about-CzCIt7bl.js               3.95 kB │ gzip:   1.27 kB
dist/assets/pages-IWVW3UaZ.js               3.75 kB │ gzip:   1.49 kB
dist/assets/revisions-oBIET4Qa.js           3.68 kB │ gzip:   1.26 kB
dist/assets/integrations-COf8gXwx.js        3.41 kB │ gzip:   1.37 kB
dist/assets/websites-DV_TGbg1.js            3.31 kB │ gzip:   1.11 kB
dist/assets/editor-BrvHMgA7.js              3.17 kB │ gzip:   1.05 kB
✓ built in ~1.1s   ·   39 assets   ·   dist/ 2.9 MB (incl. the 1.6 MB logo master)
```

This output is from a **clean `npm ci`** (177 top-level packages, no extraneous modules), then `npm run
build`, then the browser run below. `tsc -b` is clean; `eslint .` reports 0 errors (8
`react-refresh/only-export-components` warnings on route files that export `Route`, the normal TanStack
Router shape).

## 8. Evidence

Everything below is committed under `docs/ui-evidence/uxa/` and was produced against a copy of
`E:/rankmadar-demo/data` on port 4391, from this worktree, with the demo administrator's real account
(read from `E:/rankmadar-demo/ADMIN-CREDENTIALS.txt` at run time — the file was never copied into the
repository).

| Screenshot | Proves |
|---|---|
| `01-signin-anonymous-1440-ar-light.png` | a deep link without a session lands on the real sign-in screen, RTL, branded lockup, no demo mode copy |
| `02-signin-rejected-1440-ar-light.png` | a wrong password is refused by the server and reported as `HTTP 401 · EBADCREDENTIALS` |
| `03-dashboard-1440-ar-light.png`, `03b-…-full.png` | Arabic RTL shell: midnight sidebar, emerald active item, breadcrumbs, site switcher, real inventory table, footer attribution |
| `04-dashboard-1440-en-light.png` | the same screen in English with `dir=ltr` |
| `05-dashboard-1440-en-dark.png`, `06-dashboard-1440-ar-dark.png` | both themes in both languages |
| `07-sidebar-collapsed-1440-ar-dark.png` | sidebar collapse (Ctrl+B) keeps icons only |
| `08-site-switcher-1440-en-light.png` | the website dropdown, fed by `/api/admin/sites`, with status and page count per site |
| `09-page-search-1440-en-light.png` | the ⌘K page palette filtered over the real page list |
| `10-page-detail-1440-en-light.png` | a stored page record with server-resolved metadata and provenance |
| `11-pages-1440-en-light.png` | the page list, client-side filter, honest row count |
| `19-websites-1440-en-light.png`, `20-website-detail-1440-en-light.png` | inventory table and per-site health (16 assessments), revision window, capabilities |
| `12-settings-1440-en-light.png` | interface preferences separated from read-only website settings |
| `13-about-1440-en-light.png`, `14-about-1440-ar-dark.png` | approved lockup, founder attribution, `رانك مدار`, live `/api/v1/health`, per-section availability table |
| `15-dashboard-390-ar-light.png`, `16-sidebar-mobile-390-ar-light.png`, `17-pages-390-ar-light.png` | 390 px: no horizontal page scroll, sidebar as a sheet, tables scroll inside their card |
| `18-pages-1440-ar-dark.png` | the page list at 1440 in Arabic dark |
| `checks.json` | 37 assertions with expected/actual, plus the console and page-error log |

API responses the shell consumes, captured by `dashboard/scripts/capture-api-evidence.mjs`
(CSRF token redacted): `01-login`, `02-me`, `03-admin-sites` (2 sites), `04-admin-site-detail`
(5 pages, 16 assessment rows, 3 revisions), `05-pages`, `06-page`, `07-page-revisions`,
`08-site-settings`, `09-github-installations`, `10-health`, and `11-anonymous-sites` → `401`.

Every screenshot came from the built `dist/` served by `server/admin.mjs`, not from a dev server.

## 9. Limits of this session (stated, not hidden)

- Mounted at `/admin/app`, not `/app` (see §2) — `server/m2.mjs` is outside this session's ownership.
- Website settings are read-only here: `PUT /api/v1/websites/:id/settings` is a permissioned write
  with its own validation contract, and this shell does not perform it yet.
- Bulk analysis (`POST /api/admin/sites/:id/bulk-analysis`) and page analysis
  (`POST /api/v1/websites/:id/pages/:pid/analysis`) are not exposed in this shell; they belong to the
  editor/analysis workstream and were deliberately left out rather than half-wired.
- The page palette filters client-side because `GET …/pages` takes no text query; it reads up to 500
  rows and says so in the footer.
- Six navigation sections have no endpoint in this build and are labelled unavailable.
- `dashboard/scripts/*` need Playwright with Chromium from the checkout (already a root devDependency);
  they are evidence tooling, not part of the served bundle.

## 10. Reproduce

```bash
cd "E:/rankmadar seo plugin/rankmadar plugin for html"
git worktree add E:/tmp/wt-uxa -b hermes/uxa-shadcn origin/youst-product-ux
cd E:/tmp/wt-uxa/dashboard && npm ci && npm run build

cd .. && RANKMADAR_PORT=4391 RANKMADAR_DATA=<copy-of-E:/rankmadar-demo/data> node server/m2.mjs
cd dashboard
node scripts/capture-api-evidence.mjs http://127.0.0.1:4391 <credsFile> ../docs/ui-evidence/uxa/api
node scripts/ui-evidence.mjs        http://127.0.0.1:4391 <credsFile> ../docs/ui-evidence/uxa
```
