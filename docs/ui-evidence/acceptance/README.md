# UI-F3 — automated acceptance suite (Playwright) and its evidence

A real-browser acceptance suite for the RankMadar dashboard and the product's editor, run against a
**disposable organization** on a **disposable copy of the demo site**. Nothing here talks to
`E:/youst-demo`, `E:/youst-demo-ux` or the owner's account.

```bash
cd dashboard
npm ci                                   # once
npx playwright install chromium          # once per machine (the version npm resolves)
npx playwright test                      # or: npm run test:acceptance
```

The run provisions itself: it wipes and rebuilds the disposable environment, starts the product's
server from this worktree, runs the specs, and stops the servers at the end. No manual step.

## Result of the committed run (integrated branch)

```
Running 52 tests using 1 worker
…
  52 passed (2.9m)
```

* **52 tests** — 52 passed, **0 failed, 0 skipped**: the 45 UI-F3 specs plus the 7 STUDIO-3 specs in
  `09-studio3.spec.ts` (image studio and SEO assistant).
* One of them is a `test.fail()` marker: it executes, proves a **known defect** (`/technical` 500),
  and shows as `x` in the list output. It does not claim the section works. See *Known defect*.
* 58 screenshots in this directory, one per operational screen/state (JPEG q=62).
  Re-running the suite rewrites them (timestamps inside some screens change a few pixels), so a
  re-run shows them as modified in `git status` — that is expected, not drift.

## The disposable environment (and how it is provisioned)

`dashboard/tests/acceptance/lib/provision.mjs` runs in Playwright's `globalSetup`:

| Path | What it is |
|---|---|
| `E:/tmp/uif3-data` | the product's `YOUST_DATA` (identity + seo store), wiped every run |
| `E:/tmp/uif3-site-a` | copy of `E:/youst-demo/site` (6 pages, AR + EN) — website 1; the no-H1 fixture page also references `/assets/gallery/certified.png`, so that file is shared by two pages (the image studio's `ESHARED` proof) |
| `E:/tmp/uif3-site-b` | copy of `E:/youst-demo/site-2` (2 pages, EN) — website 2, same organization |
| `E:/tmp/uif3-site-x` | copy of the demo site + a page only this tenant has — **another organization** |
| `E:/tmp/uif3-site-empty` | an empty folder — a website with no pages (honest empty state) |
| `E:/tmp/uif3-site-w` | copy of the demo site — the single-site plugin server that writes HTML |

Everything is created through **the product's own surfaces**:

1. `POST /api/v1/auth/setup` (first-run claim on localhost) → organization, website, administrator.
2. `POST /api/v1/auth/login` → the session cookie the specs reuse (`storageState`), so no test ever
   types a password into the form and the login rate limit is not tripped. CSRF is never disabled:
   the specs send the session's own `x-csrf-token` on every mutating call.
3. `POST /api/v1/websites` ×3 → website 2, the empty website, and the other tenant's website.
4. `POST /api/v1/organizations` → the second tenant.
5. `POST /api/v1/users` ×2 → a `viewer` scoped to website 1 and a `website_admin` scoped to the
   other tenant. Passwords are generated for this suite only.
6. `youst import` (the documented CLI) → one record per page from the copied HTML, with the title,
   meta description, `lang`, canonical, the article text and the real heading outline.
7. `POST /api/admin/sites/:id/bulk-analysis` → every page scored by the engine, per website
   (the CLI's folder walk resolves URLs store-wide, so three copies of the same paths would collide).
8. `server/serve.mjs --site E:/tmp/uif3-site-w --port 4492` → the HTML-file writer used by
   `04-html-write.spec.ts`.

Ports: **4491** (dashboard + API, `/admin/app`) and **4492** (single-site plugin server).
Accounts (disposable, never the owner's):

| Role | Email | Scope |
|---|---|---|
| administrator | `owner@uif3.local` | `platform_owner` — organization 1 |
| read-only | `viewer@uif3.local` | `viewer`, website 1 only |
| other tenant | `outsider@uif3.local` | `website_admin`, the other organization |

## What is asserted (45 tests)

| File | Tests | What it proves |
|---|---|---|
| `01-auth.spec.ts` | 4 | anonymous visit is redirected to `/sign-in` with a `redirect` target; the session comes from `POST /api/v1/auth/login` and lives in the HttpOnly `yse_sid` cookie (nothing in web storage); sign-out revokes it server-side (`/auth/me` → `user: null`) and the UI sign-out dialog does the same |
| `02-shell.spec.ts` | 7 | computed `dir` is `rtl` for Arabic and `ltr` for English (and the sidebar really moves); light/dark measured as computed background luminance; **no horizontal overflow at 1440px and at 390px on every connected route**; the header theme/language switches change the document; the website selector lists every website and switching changes the rows; page selection by filter and by the ⌘K palette |
| `03-editor.spec.ts` | 5 | SEO + readability scores from `rust-wasm`; adding a second keyphrase adds its own result card; synonym chips add and remove; title/description counters carry the 65/600px and 160 limits; **H1 = good** on `/about/` (real `<h1>`) and **H1 = missing/bad** on `/no-heading/` (the same page with its `<h1>` removed); save → API + `youst-seo.json` on disk + reload shows the saved values; revision restoration through the editor's own dialog restores the earlier values; the editor is LTR in English |
| `04-html-write.spec.ts` | 1 | saving through the **single-site plugin server** rewrites `products/index.html` (sha256 before ≠ after), reports the field, keeps `index.html.bak` with the original bytes, and the served page carries the new title |
| `05-sections.spec.ts` | 15 | dashboard, websites, pages, page detail, revisions, editor entry, settings, about: every count compared with the API's own response; `/content`, `/links`, `/sitemaps` render real data; the empty website shows the empty panel; a slow inventory shows the loading state; an aborted inventory shows an error panel (never an empty table); another tenant gets a refusal panel; the sections `lib/nav.ts` marks unavailable are disabled with a badge and carry no link |
| `06-isolation.spec.ts` | 4 | the other tenant's inventory holds exactly one website; 4 direct reads of this tenant's website/pages are 403/404 and leak no title or page id; a write attempt is refused; the `viewer` role sees only its website, its analysis and save answer **403 in the editor UI**, the score stays `—`, and the stored record is unchanged |
| `07-integrations.spec.ts` | 4 | GitHub shows "No installation is recorded" with **no digit** left in the card after removing the endpoint label; `/api/v1/integrations/status` reports `needs_credentials` + `value: null` + `missing[…]` for gsc/psi/indexnow while sitemap/robots are `ok`; every credentialed read answers **409 needs_credentials with no rows**; `sitemap.xml` has one `<loc>` per stored page and `robots.txt` points at it |
| `08-integration-sections.spec.ts` | 5 | `/reports`, `/google`, `/indexnow`: "needs credentials" + the named missing item (`gsc_service_account`, `indexnow_key`) and the product's own sentence "No provider number is rendered while the state is not ok"; `/redirects` shows the **501 NOT_IMPLEMENTED** stub as an unimplemented API while still showing the parts that do work; `/github` shows "Not configured on this server", zero installations, and no token/key/JWT anywhere (screen or API payload); none of them answers with a 5xx |

## Sections that landed on the integrated branch, and the sidebar mismatch

`hermes/ui-reports` (UI-3) and `hermes/uif1-integrations` landed `/reports`, `/redirects`, `/google`,
`/indexnow` and `/github` after this suite's first run; all five are now covered by
`08-integration-sections.spec.ts` (no `test.fixme` remains).

**Open inconsistency for the owner:** `dashboard/src/lib/nav.ts` still lists `redirects`, `reports`,
`content-intelligence`, `links`, `schema` and `sitemaps` as `available: false`, and `google`,
`indexnow` and `github` are not in the registry at all. The routes exist and render honestly, but the
sidebar shows them (or hides them) as unavailable — `05-sections.spec.ts` asserts the sidebar as it
is, so the day `nav.ts` is updated that test needs the same update.

`GET /api/v1/redirects` is an explicit `501 NOT_IMPLEMENTED` stub in this build. The redirects screen
says so in its own words and shows only the read endpoints that do work — that is the honest state,
so no acceptance test fails on it.

## Known defect found by this suite (reported, not fixed here)

**`GET /api/v1/websites/:id/technical` answers 500 `technicalRow is not defined`** for every website
that has pages (`server/api-v1.mjs`, the `technical` route — the server log line is
`[api] <request-id> technicalRow is not defined`). `/technical` and `/schema` therefore only ever
reach their error panel. Owner: session **UI-1** (`hermes/ui-technical`).

`05-sections.spec.ts` → *technical and schema render stored page data (blocked: API 500)* runs on
every execution and is marked `test.fail(true, reason)`, so the suite proves the defect without
claiming the section works. Remove the marker once the route returns 200.

A second defect found on the pre-merge build — `/about` overflowing by 232px at 390px — was fixed by
the UI-F2 merge; the 390px overflow test now measures every route cleanly (see `10-390-shell.jpg`).

## Screenshots (`docs/ui-evidence/acceptance/`)

`01`–`04` sign-in / dashboard after API login / sign-out / user menu · `05`–`08` Arabic RTL 1440,
English LTR 1440, light, dark · `09`–`13` 1440 shell, 390 shell, header switches, site selector,
switched pages, filtered pages, search palette · `14`–`20` editor with two keyphrases and a synonym
chip, H1 good, H1 missing, saved+reloaded, revisions dialog, restored by rollback, English LTR ·
`21` plugin admin (the HTML writer) · `22`–`29` dashboard, websites, pages, page detail, revisions,
editor entry, settings, about · `30-content/links/sitemaps` sections · `31` empty website · `32`
loading · `33` error · `34` foreign website refused · `35` sidebar with disabled sections · `36`–`37`
other tenant inventory / refused page · `38`–`39` viewer 403 on analysis and save · `40` integrations
setup state · `41`–`45` reports, redirects (501), Google Search Console, IndexNow, GitHub App ·
`studio3` (6) image studio grid, image details sheet, bulk queue refusal, the SEO assistant, a
suggestion applied to the draft, and the assistant's unavailable state.

## What this suite does not cover

* **Log in by typing into the form.** Deliberate: the session is obtained through the API as the
  task requires, so the password field and the bad-credentials branch of the form are not exercised.
* **MFA, invitations, password reset, API keys, audit log** — no screen exists for them in this
  dashboard build.
* **PostgreSQL storage.** The suite runs against the JSON store (the local, no-database deployment).
* **Real third-party credentials** (Search Console, PageSpeed, IndexNow) and a real GitHub App
  installation. The suite asserts the honest `needs_credentials` / "not configured" answers instead;
  it never fabricates a metric.
* **Writing a redirect rule** — the multi-site API is a 501 stub, so only the screen's honest state is
  asserted.
* **`/technical` and `/schema` data rendering** — blocked by the 500 above.
