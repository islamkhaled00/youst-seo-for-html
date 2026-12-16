# RankMadar brand — verification, tokens, and evidence

Session UI-F2 · branch `hermes/uif2-redirects-brand`. Everything here was measured on the running
product, not asserted from a stylesheet.

## 1. The approved artwork is byte-identical

| Check | Result |
|---|---|
| Approved file in `RankMadar-Final-Hermes.zip` → `assets/rankmadar-logo.png` | `306b67114ad411749187df0c71ed93f8418686614664e46339d72c8954ea2832` |
| Master in the repo: `dashboard/public/brand/rankmadar-logo.png` | `306b67114ad411749187df0c71ed93f8418686614664e46339d72c8954ea2832` |
| The same file served over HTTP: `GET /admin/app/brand/rankmadar-logo.png` | `306b67114ad411749187df0c71ed93f8418686614664e46339d72c8954ea2832`, HTTP 200, 1,605,296 bytes on disk and over the wire |
| Geometry | 1672 × 941, RGB (dark plate, not transparent, not vector) — unmodified in the repo |

The master is copied, never edited: the artwork carries the emblem, the wordmark and
`by Eng. Islam Khaled` in one raster, so no second founder line is drawn beside it.

## 2. Derived variants, and what each one is

| File | Derivation | Why it is not a distortion |
|---|---|---|
| `rankmadar-logo-720.png` (720 × 405) | one Lanczos downscale of the whole master | 720/405 = 1.7778 against the master's 1672/941 = 1.7768 — the same picture, no crop, no stretch, no recolour; used instead of shipping 1.6 MB into a card |
| `rankmadar-emblem-600.png` (600 × 600) | a **lossless crop** of the master: `crop(0, 145, 600, 745)` | the crop contains the whole galaxy/radar emblem — measured bright-content bbox inside it is x 87…572, y 2…583, i.e. every ring, tick, star and orbit dot is inside the frame — and it stops at x = 600 while the wordmark starts at x = 610 in the master, so no letter is cut or included |
| `rankmadar-emblem-96.png` (96 × 96) | one Lanczos downscale of that crop | sidebar glyph; the wordmark is supplied as text next to it (`BrandLabel`), never as a squeezed image |
| `favicon-32.png`, `favicon-64.png`, `favicon-192.png` | the same emblem crop, downscaled to each size | a 16–32 px slot cannot carry a 1672 × 941 lockup legibly: a square letterboxed version of the whole lockup renders the wordmark as mush. The emblem is the identifying mark, so the icon keeps the emblem at full fidelity and the wordmark is carried by the browser title `RankMadar` and the lockup elsewhere. **Flagged for owner review** — see §7 |

Bump: the sidebar no longer draws a letter tile (`R`); it renders `BrandEmblem` (32 px, emblem from
the master) beside `BrandLockup`'s text-only sibling `BrandLabel` ("RankMadar" / "رانك مدار" /
descriptor). The About page and any brand presentation use the full lockup.

## 3. Tokens — exact values used

`dashboard/src/styles/theme.css` (source of truth, unchanged by this session):

| Token | Value | Where |
|---|---|---|
| Midnight | `#070F23` | dark background, sidebar surface, `theme-color` |
| Deep navy | `#111D35` | dark cards, sidebar hover |
| Emerald | `#10B981` | dark primary action, active nav, decorative accent |
| Orbital teal | `#00C9B7` | brand highlights on midnight |
| Cosmic cyan | `#06B6D4` | secondary accent on midnight |
| Starlight | `#F8FAFC` | text on midnight |

Verified live in the browser: `body` background in dark theme computes to `rgb(7, 15, 35)` and in
light theme to `rgb(245, 247, 250)` with text `rgb(16, 32, 51)`; the sidebar is midnight in both
themes.

## 4. Contrast — the ratios this work relies on

Measured with the WCAG 2.1 relative-luminance formula (`docs/ui-evidence/brand/contrast.py` logic,
recomputed here):

| Surface pair | Ratio | Verdict |
|---|---|---|
| Light: ink `#102033` on canvas `#F5F7FA` | **15.33 : 1** | AA/AAA body text |
| Light: muted `#4B5B70` on card `#FFFFFF` | **6.93 : 1** | AA body text (footer attribution uses this) |
| Light: white on primary `#047857` (the light-theme emerald, darkened for this reason) | **5.48 : 1** | AA |
| Light: `#15803D` / `#B45309` / `#B91C1C` on white | **5.02 / 5.02 / 6.47 : 1** | AA status text |
| Dark: starlight `#F8FAFC` on midnight `#070F23` | **18.22 : 1** | AAA |
| Dark: muted `#B6C4D6` on card `#111D35` | **9.48 : 1** | AAA |
| Dark: midnight `#070F23` on emerald `#10B981` | **7.51 : 1** | AA/AAA |
| Dark: teal `#00C9B7` on midnight | **9.11 : 1** | AA/AAA — this is the `رانك مدار` line in the sidebar |
| Dark: cyan `#06B6D4` on midnight | **7.85 : 1** | AA |
| Dark: `#4ADE80` / `#FBBF24` / `#F87171` on `#111D35` | **9.63 / 10.06 / 6.07 : 1** | AA status text |
| Light: teal `#00C9B7` on canvas `#F5F7FA` | **1.95 : 1** | **fails** — decorative only, and one live component uses it as text (see §6) |
| Light: emerald `#10B981` / cyan `#06B6D4` on canvas | **2.36 / 2.26 : 1** | fails — decorative only |

Consequence adopted here: in light theme the brand accents are never used as text; every
informational line is `--foreground` or `--muted-foreground`, and emerald appears as the darkened
`--primary` (#047857) when it must carry words.

## 5. Where the brand is applied

| Surface | What it shows | Verified |
|---|---|---|
| Browser title | `RankMadar` | `<title>RankMadar</title>` in `dashboard/index.html` and in the served document; `<meta name="title">` and the AR/EN description match |
| Favicon | emblem `favicon-32.png` + `favicon-192.png` + apple-touch-icon | `document.querySelectorAll('link[rel=icon]')` → the two files; both 200 |
| Sidebar | emblem + `RankMadar` + `رانك مدار` + descriptor | rendered innerText: `RankMadar رانك مدار SEO & Search Performance Platform` |
| Footer | `RankMadar — Developed by Eng. Islam Khaled` / `RankMadar — تطوير المهندس إسلام خالد` | footer innerText in both languages, both themes, both widths |
| About | lockup, `Founder & Lead Developer` `Eng. Islam Khaled`, `تطوير المهندس إسلام خالد` | About screen text and `about-*.png` |
| Login screen | lockup on the midnight brand panel | unchanged from the approved shell; not modified here |

The document title as reported by this browser session is `🐴 RankMadar`: the tab glyph is injected
by the browser harness that captured the screenshots, not by the product — the served
`/admin/app/` document contains `<title>RankMadar</title>` and nothing else.

## 6. User-facing `YOUST` strings

Removed (each file listed):

| File | String before | After |
|---|---|---|
| `dashboard/index.html` | (already `RankMadar`) | unchanged title; favicon links now point at the emblem variants |
| `admin/index.html` | `<title>Youst SEO</title>`, logo `<b>Y</b> Youst SEO` | `<title>RankMadar</title>`, `<b>R</b> RankMadar` — verified over HTTP on the plugin server: `GET /__youst/admin` → `<title>RankMadar</title>` |
| `admin/admin.js` | metabox header `<b>Youst SEO</b>` (AR/EN share it) | `<b>RankMadar</b>` |
| `packages/youst-editor/src/index.mjs` | `editorHtml({ title = 'Youst SEO' })` | `title = 'RankMadar'` — the standalone editor tab; verified by importing the module from this branch (`<title>RankMadar</title>`) |
| `packages/youst-editor/assets/editor.js` | `brand: 'Youst SEO'` in the AR and the EN dictionary | `brand: 'RankMadar'` (the visible header label of `/editor`) |

The dashboard source was already clean: the only `youst` occurrences in `dashboard/src` are package
paths (`packages/youst-*/…`) and the `youst.invalid` placeholder host the server uses to parse a
relative URL — technical references, not brand strings.

Deliberately left, with the reason:

| Where | String | Why |
|---|---|---|
| `server/admin.mjs:200` | `إدارة المواقع — Youst SEO` / `Multi-site dashboard — Youst SEO` | server-rendered page title of the legacy `/admin`; `server/**` is another session's file. **Needs the same one-line change** |
| `server/serve.mjs:3,808` | header comment and the start-up log line `Youst SEO plugin → …` | developer-facing console output, not a page |
| `packages/youst-auth/src/mfa.mjs:66` | `issuer = 'Youst SEO'` | appears as the issuer label in an authenticator app; renaming it changes what already-enrolled users see, so it is an identity-migration decision, not a UI string |
| `packages/youst-auth/src/mailer.mjs:5`, `server/api-v1.mjs:516` | `YOUST_MAIL_FROM` example and the mail `app` fallback | mail template variables and an env-var name — compatibility identifiers |
| `packages/youst-integrations/src/robots.mjs:15` | `# Generated by Youst SEO. …` | emitted into a served `robots.txt` on customer sites: a published-document change, outside the dashboard/editor/admin page scope |
| `packages/youst-github/src/workflow.mjs:180,211` | `Youst SEO: metadata proposal…` | title of a GitHub pull request the product opens; a separate integration surface |
| `packages/youst-installer/src/index.mjs:84–85` | `Plugin Name: Youst SEO` | generated plugin file header — canonical identifier of the installed plugin |
| `packages/youst-editor/assets/admin.js:1,27,61` | `brand: 'Youst SEO'` | this asset is **not** in `EDITOR_ASSETS` (`editor.css`, `editor.js` only), so the server never serves it; editing an unserved file would be noise |
| anywhere | package names `@youst/*`, CLI `youst`, routes `/__youst/*`, cookies `yse_sid`, headers `X-Youst-Token`, storage keys, env vars | compatibility identifiers: renaming them breaks existing installs |

## 7. Open items and defects found (not fixed here)

1. **Footer tagline contrast in light theme.** `app-footer.tsx` renders `Optimize. Rank. Grow.` in
   `text-brand-teal` (#00C9B7) on the light canvas — measured **1.95 : 1**, a WCAG failure. Exact
   fix (file not owned by this session): `className='text-primary dark:text-brand-teal'` →
   5.48 : 1 in light, 7.51 : 1 in dark.
2. **`server/admin.mjs:200`** still titles the legacy admin `… — Youst SEO`.
3. **Favicon treatment flagged for review.** The square icon is the emblem crop rather than the full
   lockup, because a 32 px square of a 1672 × 941 lockup is illegible. If the owner prefers the
   whole lockup letterboxed, `rankmadar-logo-720.png` letterboxed at 64 px is the previous
   behaviour and can be restored without touching the master.
4. **Theme/language persistence** uses the app's own cookies (`vite-ui-theme`, `lang`); nothing was
   added.

## 8. Layout checks run in the browser (measured, not assumed)

| Page | 1440 px | 390 px |
|---|---|---|
| Dashboard | `scrollWidth/clientWidth` 1440/1440 | 390/390 |
| Redirects | 1430/1430 | 390/390 |
| About | 1430/1430 | 390/390 (**was 623/390** before this session) |

The About overflow was real: the availability table's 560 px minimum propagated through a card that
had no `min-w-0`, so the whole page was 623 px wide at a 390 px viewport, and the brand card's
`items-start` + fit-content paragraph took its max-content width (456 px). Fixed with `min-w-0` on
the card at `features/about/index.tsx:76` and by letting the lockup card's children stretch. Both
are class-only changes to the About screen, listed here because the file is outside this session's
stated ownership and the fix was required for the 390 px acceptance pass.

## 9. Evidence

`docs/ui-evidence/brand/`: `dashboard-{1440,390}-{ar,en}-{light,dark}.png`,
`about-{1440,390}-{ar,en}-{light,dark}.png` (16 files, 1440 × 900 and 390 × 844, real session,
`E:/tmp/wt-f2-data` copy of the demo data). Redirects evidence lives in
`docs/ui-evidence/redirects/`.
