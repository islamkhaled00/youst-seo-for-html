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

## Result of the committed run

```
Running 45 tests using 1 worker
…
  4 skipped
  41 passed (51.4s)
```

* **45 tests** — 41 passed, 4 `test.fixme` (sections not implemented in this integration), **0 failed**.
* Two of the "passed" tests are `test.fail()` markers: they execute, prove a **known defect**, and
  are reported as `x` in the list output (they are not counted as passes). See *Known defects*.
* 45 screenshots in this directory, one per operational screen/state (JPEG q=62).

## The disposable environment (and how it is provisioned)

`dashboard/tests/acceptance/lib/provision.mjs` runs in Playwright's `globalSetup`:

| Path | What it is |
|---|---|
| `E:/tmp/uif3-data` | the product's `YOUST_DATA` (identity + seo store), wiped every run |
| `E:/tmp/uif3-site-a` | copy of `E:/youst-demo/site` (6 pages, AR + EN) — website 1 |
| `E:/tmp/uif3-site-b` | copy of `E:/youst-demo/site-2` (2 pages, EN) — website 2, same organization |
| `E:/tmp/uif3-site-x` | copy of the demo site + a page only this tenant has — **another organization** |
| `E:/tmp/uif3-site-empty` | an empty folder — a website with no pages (honest empty state) |
| `E:/tmp/uif3-site-w` | copy of the demo site — the single-site plugin server that writes HTML |

Everything is created through **the product's own surfaces**:

1. `POST /api/v1/auth/setup` (first-run claim on localhost) → organization, website, administrator.
2. `POST /api/v1/auth/login` → the session cookie the specs reuse (`storageState`), so no test ever
   types a password into the form and the login rate limit is not tripped.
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
| `02-shell.spec.ts` | 8 | computed `dir` is `rtl` for Arabic and `ltr` for English (and the sidebar really moves); light/dark are measured as computed background luminance; no horizontal overflow at 1440px and at 390px (with a separate known-defect marker for `/about`); the header theme/language switches change the document; the website selector lists every website and switching changes the rows; page selection by filter and by the ⌘K palette |
| `03-editor.spec.ts` | 5 | SEO + readability scores from `rust-wasm`; adding a second keyphrase adds its own result card; synonym chips add and remove; title/description counters carry the 65/600px and 160 limits; **H1 = good** on `/about/` (real `<h1>`) and **H1 = missing/bad** on `/no-heading/` (the same page with its `<h1>` removed); save → API + `youst-seo.json` on disk + reload shows the saved values; revision restoration through the editor's own dialog restores the earlier values; the editor is LTR in English |
| `04-html-write.spec.ts` | 1 | saving through the **single-site plugin server** rewrites `products/index.html` (sha256 before ≠ after), reports the field, keeps `index.html.bak` with the original bytes, and the served page carries the new title |
| `05-sections.spec.ts` | 15 | dashboard, websites, pages, page detail, revisions, editor entry, settings, about: every count compared with the API's own response; `/content`, `/links`, `/sitemaps` render real data; empty website shows the empty panel; slow inventory shows the loading state; aborted inventory shows an error panel (never an empty table); another tenant gets a refusal panel; unimplemented sections are disabled with a badge and carry no link |
| `06-isolation.spec.ts` | 4 | the other tenant's inventory holds exactly one website; 4 direct reads of this tenant's website/pages are 403/404 and leak no title or page id; a write attempt is refused; the `viewer` role sees only its website, its analysis and save answer **403 in the editor UI**, the score stays `—`, and the stored record is unchanged |
| `07-integrations.spec.ts` | 4 | GitHub shows "No installation is recorded" with **no digit** left in the card after removing the endpoint label; `/api/v1/integrations/status` reports `needs_credentials` + `value: null` + `missing[…]` for gsc/psi/indexnow while sitemap/robots are `ok`; every credentialed read answers **409 needs_credentials with no rows**; `sitemap.xml` has one `<loc>` per stored page and `robots.txt` points at it |
| `08-parked.spec.ts` | 4 | `test.fixme` — see below |

## Not implemented yet — `test.fixme`, with owners

Written, marked `test.fixme`, listed in every run as **skipped** (never as a pass):

| Section | Owner | Why |
|---|---|---|
| `/reports` | session **UI-3** (`hermes/ui-reports`) | commit `e260a06` parked the reports/integrations feature set; `lib/nav.ts` marks `reports` as `available: false` and there is no `/reports` route |
| Google Search Console screen | session **UI-3** | same parked set; the API is real (`needs_credentials`) but no screen consumes it |
| IndexNow verify/submit screen | session **UI-3** | same parked set |
| `/redirects` | **unassigned** | no redirects route/feature exists; the `redirect.manage` permission and `lib/nav.ts` entry exist, the screen does not, and no branch publishes one |

## Known defects found by this suite (reported, not fixed here)

Both run on every execution and are marked `test.fail(true, reason)` — they are visible in the
output as `x … (blocked: …)` and do not inflate the pass count.

1. **`GET /api/v1/websites/:id/technical` answers 500 `technicalRow is not defined`**
   for every website that has pages (`server/api-v1.mjs`, the `technical` route). `/technical` and
   `/schema` can therefore only show the error panel. Owner: session **UI-1** (`hermes/ui-technical`).
   Evidence: `30-technical`/`30-schema` are not captured because the screen cannot render; the
   server log line is reproduced by `05-sections.spec.ts` → *technical and schema render stored page
   data (blocked: API 500)*.
2. **`/about` overflows horizontally by 232px at 390px** — the content column is 610px wide at a
   390px viewport. The trigger is the availability table (`min-w-[560px]`) inside
   `CardContent.overflow-x-auto`: the scroll container does not constrain the card, so the min-width
   propagates to the page. Owner: session **UX-A** (`hermes/uxa-shadcn`, commit `181f810`).
   Evidence: `09-390-about-overflow.jpg`.

## Screenshots (`docs/ui-evidence/acceptance/`)

`01`–`04` sign-in / dashboard after API login / sign-out / user menu · `05`–`08` Arabic RTL 1440,
English LTR 1440, light, dark · `09`–`13` 1440 shell, 390 shell, About overflow, site switcher,
switched pages, filtered pages, search palette · `14`–`20` editor with two keyphrases and a synonym
chip, H1 good, H1 missing, saved+reloaded, revisions dialog, restored by rollback, English LTR ·
`21` plugin admin (the HTML writer) · `22`–`29` dashboard, websites, pages, page detail, revisions,
editor entry, settings, about · `30-content/links/sitemaps` sections · `31` empty website · `32`
loading · `33` error · `34` foreign website refused · `35` sidebar with disabled sections · `36`–`37`
other tenant inventory / refused page · `38`–`39` viewer 403 on analysis and save · `40` integrations
setup state.

## What this suite does not cover

* **Log in by typing into the form.** Deliberate: the session is obtained through the API as the
  task requires, so the password field and the bad-credentials branch of the form are not exercised.
* **MFA, invitations, password reset, API keys, audit log** — no screen exists for them in this
  dashboard build.
* **PostgreSQL storage.** The suite runs against the JSON store (the local, no-database deployment).
* **The parked sections** (reports, redirects, IndexNow/GSC screens) — `test.fixme` above.
* **Real third-party credentials** (Search Console, PageSpeed, IndexNow). The suite asserts the
  honest `needs_credentials` answers instead; it never fabricates a metric.
* **`/technical` and `/schema` data rendering** — blocked by the 500 above.
