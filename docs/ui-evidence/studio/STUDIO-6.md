# STUDIO-6 — the defects the owner photographed

Branch `hermes/studio-6-shell` (from `hermes/studio-4-entry`). Every number below was measured on a
running instance, not read off the source. Two instances were used:

* **installed demo** — `E:/youst-demo-ux/app`, `http://127.0.0.1:4290`, data `E:/youst-demo-ux/data`,
  site root `E:/youst-demo/site`;
* **isolated instance** — this worktree, `http://127.0.0.1:4391`, data `E:/tmp/studio6-data`,
  site root `E:/tmp/studio6-site` (a copy; nothing in the demo was edited to prove a point).

The acceptance suite provisions a third one on `4491` per run.

---

## 1 · Branding, signed out and signed in

**Causes (two, both real)**

1. *The missing mark on internal routes.* The only brand artwork in the authenticated shell was
   inside the sidebar header (`AppSidebar` → `BrandEmblem` + `BrandLabel`). Below `md` the sidebar is
   a **closed sheet**; when the owner had collapsed it, it is a 3 rem rail. In both states an
   internal route — typed directly or reloaded — painted **no mark at all**: `document.images` on
   `/images` at 390 px contained only the site's own pictures, and the header had nothing.
2. *The mark that "looked broken".* The sign-in surface rendered a bare `<img>` with no failure
   state: if the file did not decode, the page showed a broken-image glyph and no product name. The
   two-panel layout also pulled the lockup and the form to opposite corners.

**Fixes**

* `AppHeader` now carries the mark: the approved emblem (`rankmadar-emblem-96.png`, a full-emblem
  crop of the master) plus the wordmark as text, inside a link to `/`, rendered by
  `AuthenticatedLayout` for **every** route — no cookie, breakpoint or lazy chunk can remove it.
* `BrandLockup` / `BrandEmblem` have an `onError` state that renders the approved attribution as
  text (`auth.brandMissing`) instead of a broken glyph.
* `app.engine` was `'RankMadar Engine'` in **both** dictionaries → `'RankMadar'`, and
  `brand.attribution` (`RankMadar — by Eng. Islam Khaled` / `RankMadar — تطوير المهندس إسلام خالد`)
  is printed as text under the lockup, not only as an `alt`.

**Evidence**

| measurement | value |
| --- | --- |
| sign-in lockup | `src=/admin/app/brand/rankmadar-logo-720.png`, natural **720×405**, painted 320×180 |
| shell mark, `/images`, `/settings`, `/revisions` · direct **and** reload · 1440 **and** 390 | `src=…/rankmadar-emblem-96.png`, natural **96×96**, painted **28×28**, `complete=true` |
| `RankMadar Engine` in the rendered document | 0 occurrences (was 1 per screen) |
| logo request | `200 image/png` |

Spec: `tests/acceptance/11-brand.spec.ts` (6 tests, incl. a check that `dist/brand/` ships both
files, and one that the mark survives `sidebar_state=false`).

---

## 2 · Sign-in layout, and the reveal control

**Cause.** Physical padding next to a logical control. The input reserved `padding: 12px` on *both*
sides while the reveal control was placed 4 px from the field's **inline-end** edge. The field is
`dir=ltr`; the wrapper inherited `rtl`, so the input's `inline-end` was its right edge while the
wrapper's was its left. Measured before: control at `x=213` width 24 inside an input at `x=209`, text
box starting at `x=221` → **overlap 15 px, gap −9 px**, in Arabic *and* English, at 1440 *and* 390.
The control's accessible name was a hardcoded English `'Show password'` in an Arabic page.

**Fix.** One shared token set in `styles/theme.css`:

```
--field-control-size: 24px  --field-control-inset: 4px  --field-control-gap: 8px
--field-gutter: calc(size + inset + gap) = 36px
```

`PasswordInput` applies `padding-inline-end: var(--field-gutter)` to the input, `inset-inline-end:
var(--field-control-inset)` to the control, and states `dir='ltr'` on the wrapper so both resolve to
the same physical side. The label is `auth.showPassword` / `auth.hidePassword`, and is also the
`title` and the `sr-only` text.

**Evidence (geometry, from `getBoundingClientRect` of both boxes)**

| case | gap | overlap |
| --- | --- | --- |
| AR · 1440 | **9 px** | **0** |
| EN · 1440 | **9 px** | **0** |
| AR · 390 | **9 px** | **0** |
| EN · 390 | **9 px** | **0** |

`padding-inline-end` computed = `36px` in all four. Spec asserts `gap ≥ 8` and `overlap = 0` in
`tests/acceptance/12-sign-in.spec.ts`.

Duplicated helper text: `auth.realEndpoint` appeared **3×** (panel footnote, card description, form
footnote) → **1×** (form footnote). The card lost its description; the panel is gone; the lockup and
the form are now one column, 5 px apart, sharing a left edge (asserted).

---

## 3 · Sign-in, functional

No cookie is injected in the spec: the password is typed into the real input and the server's own
answer decides.

| step | result |
| --- | --- |
| reveal click | `type` `password` → `text`, `aria-label` `Show password` → `Hide password`, `aria-pressed` true |
| wrong password | `sign-in-error` shows *Wrong email or password* + `HTTP 401 · EBADCREDENTIALS`, URL stays `/sign-in`, **no `rm_sid` cookie** |
| correct password | lands on `/admin/app/`, `rm_sid` present and `HttpOnly`, `GET /api/v1/auth/me` returns that user |
| sign-out | cookie cleared, `auth/me` no longer returns a user, and a direct `GET /admin/app/revisions` bounces to `/sign-in?redirect=%2Frevisions` |
| deep link | signing in from `/sign-in?redirect=…` returns to `/revisions`; the password field is gone from the DOM |

Screenshots: `docs/ui-evidence/acceptance/studio6-signin-*.jpg` (AR/EN × 1440/390, refused, signed
in, after sign-out, shell 390, collapsed sidebar).

---

## 4 · Image studio cards showing the logo

**Cause — the file, not the grid.** Both cards were rendering the file they name:

```
E:/youst-demo/site/assets/gallery/plant-line.png  600×600  304 454 B  sha256 4f1e6c91…1604d
  = dashboard/public/brand/rankmadar-emblem-600.png            (same sha256)
E:/youst-demo/site/assets/gallery/packaging.png   720×405  273 014 B  sha256 9eeb6e01…beef1c
  = dashboard/public/brand/rankmadar-logo-720.png              (same sha256)
```

The demo's gallery pictures were byte-identical copies of the product artwork (they were added as
"three small copies of the brand art" for an earlier evidence run — `docs/ui-evidence/editor/UXE6.md`).
The studio asked `GET /api/v1/images/file?…&w=320` and got `200 image/png` at `320×320` and
`320×180` — the emblem and the lockup, resized. **The dashboard was faithful; the content was wrong.**

**Fix**

* `tests/acceptance/lib/fixture-images.mjs` draws three real pictures (deterministic PNG encoder:
  an injection-moulding line, stacked cartons, a certification badge — 4 186 B / 5 060 B / 1 239 B).
  `provision.mjs` writes them into its disposable copy, so the suite owns the pixels instead of
  trusting the demo (`[uif3] gallery fixture plant-line.png 600×600 4186B · …`).
* The demo's three files were replaced in place, with `*.studiobak` backups left beside them. The
  card's file weight on the installed demo is now **4 186 B** (was 304 454 B).
* `grid.tsx` gained a labelled placeholder for both failure modes — a thumbnail that 404s mid-flight
  (`img.thumb.missing`) and a file the audit could not read (`img.thumb.noFile`) — and never draws a
  brand asset. A missing reference now looks like a missing reference, not like a grey hole.

**Proof** (`tests/acceptance/13-image-cards.spec.ts`): for every card with a file, the thumbnail URL
answers `200`, `content-type: image/*`, width `min(320, fileWidth)`, keeps the file's aspect ratio
(≤3 %), and its **mean colour is within 18 of the original file's** mean colour (both decoded by the
browser) while being **more than 30 away from the approved lockup's** mean colour. Distinct files
must differ by more than 20 from each other. The fixture's declared-but-absent
`/assets/gallery/missing-shot.png` renders the labelled placeholder with **no `<img>`**, and no
element in the grid sources `/brand/`.

---

## 5 · Sitemap vs robots: which setting produces which host

Traced to three different sources, all visible on the isolated instance:

| value | where it comes from | demo value |
| --- | --- | --- |
| `sitemap.xml` `<loc>` host and the `Sitemap:` line in `robots.txt` | **the website record** — `baseUrlFor()` reads `siteRecord.baseUrl` *before* settings (`server/integrations.mjs`) | `http://127.0.0.1:4180` |
| "Base URL" the screen printed | **`GET /api/v1/websites/:id/settings`**, the SEO settings row, which *overrides* nothing because the record wins | `https://madeinegyptgate.com/` |
| the 5 excluded pages | **each page's own `<link rel="canonical">`** — `entriesFor()` drops a record whose canonical host ≠ the document host (`reason: canonicalised_elsewhere`) | canonical host `nileplast.example` |

So the screen and the document beside it could never agree: the screen showed the settings row while
both documents were built from the record, and the exclusions came from a third value that appeared
nowhere.

**Fix (screen).** The config card is now "where each URL comes from": the document host with its
source, the settings host with its source and a *"not used: the website record wins"* badge when the
two differ, the `Sitemap:` line verbatim, and a verdict line. `canonicalised_elsewhere` gets a
sentence that names the page's canonical tag as the cause. `api.ts`/messages carry the new copy in
both languages.

**Proof** (`tests/acceptance/14-sitemaps.spec.ts`, 3 tests)

* site A: screen contains the document host **and** the settings host separately, the robots line
  equals `sitemap.baseUrl + /sitemap.xml`, the override badge is visible, the verdict says the hosts
  differ, every exclusion reason on screen is the API's;
* site B (`Delta Packaging`, hosts agree): no badge, verdict "agree", sitemap `count = 2`, 0 excluded
  — the machinery was never the problem;
* correction through `PUT /api/v1/websites/:id/settings` (with CSRF) sets the stored override to the
  document host: the badge disappears, the verdict flips, and **the documents and robots line do not
  move** — proof that the value that was wrong was the stored override, and that the documents'
  host comes from the record. The remaining exclusions are still explained on screen.

**Still open, and out of this scope:** the settings screen still writes a `baseUrl` that
`baseUrlFor()` ignores, so an owner cannot change the sitemap host from the UI at all. The screen now
says so instead of hiding it. Fixing it means changing the precedence in `server/integrations.mjs`
(server code, not a dashboard change).

---

## 6 · Revisions: one empty message, diagnostics folded

**Cause.** The section heading printed `rev.none` when no page was selected, and the panel inside the
same section printed the same sentence again with its body underneath — two identical lines, and
neither offered a way forward.

**Fix.** The heading only exists when a page's revisions are being listed. The empty state is one
`EmptyPanel` with one action (`revisions-empty-action` → the pages list). Endpoint paths and raw ids
moved into a native `<details data-testid="revisions-diagnostics">` — closed by default, so the
reading surface has no `/api/` in it, and one click opens it.

**Proof** (`tests/acceptance/15-revisions.spec.ts`, 3 tests): leaf-node count of the empty sentence
**= 1** in EN and AR; exactly one action; the disclosure has no `open` attribute and the visible text
contains no `/api/` and no `GET`; opening it reveals `/api/v1/websites/…` and `/api/admin/sites/…`;
with a page selected the list heading appears once and the summary stays a summary.

---

## Verification

```
cd dashboard && npx tsc -b          → 0
cd dashboard && npm run build       → 0   (vite build, 1.2 s)
cd dashboard && npm run test:acceptance
  → 82 passed, 1 failed (83 tests)
```

The single failure is **pre-existing on this branch and not in this scope**:
`09-studio.spec.ts › publish posts the contract body …` — reproduced with every STUDIO-6 change
stashed and `dist` rebuilt from `824613b`; it belongs to the Content Studio publish flow
(`features/studio/*`, another workstream). STUDIO-6 touches none of those files.

## Files

* `src/components/brand-mark.tsx`, `layout/app-header.tsx`, `password-input.tsx`, `states.tsx`
* `src/features/auth/auth-layout.tsx`, `auth/sign-in/index.tsx`
* `src/features/images/grid.tsx`, `images/messages.ts`
* `src/features/revisions/index.tsx`, `src/features/sitemaps/index.tsx`
* `src/features/technical/messages.ts`, `src/i18n/messages.ts`, `src/styles/theme.css`
* `tests/acceptance/lib/fixture-images.mjs` (new), `lib/provision.mjs`
* `tests/acceptance/11-brand.spec.ts`, `12-sign-in.spec.ts`, `13-image-cards.spec.ts`,
  `14-sitemaps.spec.ts`, `15-revisions.spec.ts` (new)
* evidence: `docs/ui-evidence/acceptance/studio6-*.jpg`
