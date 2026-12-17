# UX-E6 — the editor as one three-region workspace

The screen the owner rejected was a long page: fields first, every analysis panel appended below it.
This build is a workspace, not a page. One grid, three regions, nothing stacked under anything else.

## The grid

| Region | Width / height | What lives there |
| --- | --- | --- |
| Header | full width · 56px · sticky | approved RankMadar logo, `RankMadar`, `by Eng. Islam Khaled`, website + page picker (popover), save-state pill, last-saved time, Preview, Save, revision history, theme, AR/EN |
| Content workspace | `2fr` of a `2fr 1fr` grid (66.6%) | the page title field (with its char/px meters), the H1 line, the rich-text toolbar pinned above an always-editable body, Visual/HTML toggle, body meters, content actions, body-source state |
| Inspector | `1fr` (33.4%) | SEO and readability score rings (each with its own 9.5px score-source line) + keyphrase field + additional keyphrases in a disclosure (open by default, collapsible), then the segmented tab strip `SEO · Readability · Images · Schema · Social · Advanced` |

At ≥981px `html, body` do not scroll: each region owns its own overflow, so branding, title, toolbar,
content, both scores, the tab strip and Save are all inside the first 1440×900 screen. Below 981px the
two columns stack and the page scrolls.

- **SEO tab** — meta description, then the mounted analysis layer (`analysis/integrate.js` →
  `window.RankMadarAnalysis.render.mount`) with its problems / improvements / good (collapsed) groups,
  each finding expandable to its suggested fix. The layer was reused, not rewritten.
- **Readability tab** — the readability score and the readability checks the API returned.
- **Images tab** — every image on *this page* from the product's own audit (`GET /api/v1/images`), with
  thumbnail (`/images/file?w=96`), filename, alt and title fields, caption, findings, byte size,
  intrinsic and attribute dimensions, and a two-step optimisation preview/write that is disabled with the
  server's own reason when `sharp` is unavailable. Clicking an image inside the document opens this tab
  and selects that image's row.
- **Schema / Social** — stored structured data, the search-appearance previews (desktop + mobile) and the
  stored OG/Twitter values.
- **Advanced** — slug, canonical, robots, hreflang, a collapsed **technical details** block (engine
  version, analysis language, the full score-provenance table), discard, and the site-settings card.

## One visual language with the dashboard

`editor.css` carries the dashboard's tokens verbatim from `dashboard/src/styles/theme.css` — the same
`--background / --card / --border / --primary / --muted / --radius / --shadow` values, the same
`'Segoe UI', system-ui, 'Noto Sans Arabic', Tahoma` type stack, the same component shapes (button
`h-9 rounded-md`, inputs on `--input` with a 3px `--ring` focus ring, cards `rounded-xl border
shadow-sm`, the segmented control `rounded-lg border bg-muted/40 p-1` with `h-7 text-xs` items, badges as
`rounded-md text-xs`). No legacy beige/green palette remains, and nothing reads as a bolted-on panel.

Dark mode is the dashboard's mechanism, not a second palette: `html.light` / `html.dark`, resolved from
the same `vite-ui-theme` cookie and `prefers-color-scheme`, toggled by the header's ◐ button. The analysis
layer's `--ye-*` variables are bound to the same tokens so the mounted panel cannot drift.

## Screenshots (installed product, `http://127.0.0.1:4290`)

Route `…/editor?site=web_iNoEzTBVYD3b&page=…`, scroll position 0, every image captured from the installed
copy of `@rankmadar/editor` (the assets were refreshed in the demo install the way the installer copies
`EDITOR_ASSETS`, then the demo server was restarted).

| File | What it shows |
| --- | --- |
| `uxe6-00-ar-before-1440.png` | the **before**, from the pre-change build at the same route, page, language, viewport (1440×900) and scroll 0 |
| `uxe6-01-ar-1440.png` | the acceptance screen, AR/RTL, 1440×900, scroll 0 |
| `uxe6-02-en-1440.png` | the same screen, EN/LTR |
| `uxe6-03-ar-390.png` | AR at 390px (no horizontal overflow) |
| `uxe6-04-ar-dark-1440.png` | dark, resolved from `prefers-color-scheme` → `html.dark` |
| `uxe6-05-ar-images-tab.png` | the Images tab with this page's images, thumbnails and findings |
| `uxe6-06-ar-image-selected.png` | an image clicked in the document, its Images row selected and scrolled to |
| `uxe6-acceptance.json` | the 44 machine checks behind those images (element geometry inside the first screen, scroll height, overflow, hooks, page errors) |

`live-01-ar-toolbar.png` remains as the historical artifact the owner was shown.

## Removed from the primary viewport

The old single fields card (keyphrase, all additional keyphrases, title, slug, description, H1, content)
is gone. Slug now lives in Advanced, description in SEO, additional keyphrases behind a disclosure that
opens by default. Also off the first screen: the desktop/mobile previews (Social), the measurement table,
the engine version and the full provenance table (Advanced → technical details), and the site-settings card.
The keyphrase-result list and both score sources stay in the inspector, because they are what the analysis
is for.

## Hooks kept

The workspace `<main>` carries `#ye-fields` (one id over both regions, as the acceptance suite and the
old fields card established) and an `#ye-fields-title` heading inside it. `data-f` (title, h1, keyphrase,
slug, description, content) · `data-kp-field`, `data-kpi`, `data-kp-syn` ·
`data-action=pick-page|toggle-picker|add-syn|del-syn|remove-kp|open-revs|save|discard|reload-server` ·
`data-el=picker-list|save-state|saved-at|analysis-state|title-meters|desc-meters|content-meters|pv-*` ·
`.ye-kpresult[data-kp][data-state]` · `[data-assessment]` rows (the legacy grouped list stays in the DOM,
hidden, as `analysis/integrate.js` expects) · `#ye-content` textarea (present in both modes) · `#ye-scores`,
`.ye-n` and `.ye-score-src` inside each `[data-score]` ring, `#ye-keyphrase`, `#ye-title`, `#ye-slug`,
`#ye-description`, `#ye-h1`, `#ye-kpresults`, `#ye-assessments`, `#ye-actionable`.

## Honest notes

- The analysis list and the editor body scroll **inside** their cards; that is the point of the layout,
  not a hidden requirement to scroll the page.
- At 390px the toolbar wraps to three rows and the page scrolls vertically; nothing overflows horizontally.
- The Images evidence needs images, and the demo site had none: three small copies of the brand art were
  added to `E:/youst-demo/site/products/index.html` (backup: `index.html.e6bak`) and `assets/gallery/`.
  No page record, score or analysis input was touched — the images are read by the product's own audit.
  That page also still had an `index.html.bak` from an earlier edit, older than the file it sat next to;
  the plugin server now refreshes `.bak` on every write (it holds the bytes that write replaced) instead
  of keeping the first one forever, so a leftover backup can no longer make "restore" revert to a version
  the save never touched.
- `tests/browser/m7-distribution.spec.mjs` drives `#ye-keyphrases`, an id this editor has never had (it is
  missing from the pre-change build too); it is not a regression of this change and was not edited.
