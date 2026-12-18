# STUDIO-3 — Image Optimization Studio and the SEO Assistant component

What this workstream added to the dashboard, which routes it calls, what the server refuses and why,
and the two things it does **not** do because the product has no endpoint for them.

Scope of the change (branch `hermes/studio-3-assets`, on top of `studio` @ `90ff47f`,
contracts in `docs/STUDIO-CONTRACTS.md` §3 and §4):

| Area | Where | State |
|---|---|---|
| Image Optimization Studio (`/images`) | `dashboard/src/features/images/**` | implemented |
| SEO Assistant component (standalone) | `dashboard/src/features/seo-assistant/**` | implemented |
| Assistant harness screen (`/seo-assistant`) | `dashboard/src/routes/_authenticated/seo-assistant.tsx` | implemented |
| Acceptance spec | `dashboard/tests/acceptance/09-studio3.spec.ts` | implemented |

Nothing outside `dashboard/` was changed: no server route, no `packages/rankmadar-editor`, no Rust.

---

## 1. Image Optimization Studio — `/images`

A workspace over the existing audit, not a second one. One request feeds the whole screen:

`GET /api/v1/images?websiteId=…&severity&check&format&alt&page&q&sort&limit`, with the served bytes
from `GET /api/v1/images/file?…&src=…&w=…`. The row shape (`key`, `src`, `file{bytes,format,width,
height}`, `assessments[]`, `references[]`, `severity`) is the server's; the screen formats it and
adds no verdict.

### 1.1 Components

| File | Responsibility |
|---|---|
| `index.tsx` | Studio shell: toolbar, filters, stats, selection, view switch, scan/refresh/backups, states |
| `grid.tsx` | Windowed card grid (default) and windowed list; both render the same rows |
| `use-windowed.ts` | `useScrollMeasure` + pure `windowRange` fixed-height window; `columnsFor` |
| `details-sheet.tsx` | Contextual sheet: file, metadata, findings, compression/resize, per-file backups |
| `bulk-queue.tsx` | Per-file queue with progress, per-item outcome and the server's refusal reason |
| `backups-dialog.tsx` | Whole-server backup list (kept from M12, still the toolbar's "backups") |
| `api.ts` | The only HTTP surface; types mirror the server's payloads |
| `format.ts`, `messages.ts` | Byte/label formatting and the feature's AR/EN dictionary |

The old `optimise-dialog.tsx` was removed: measuring and writing now live in the details sheet (one
file) and the queue (many files), so there is one code path per action instead of two.

### 1.2 Filters are the server's query parameters

| Control | Request parameter | Notes |
|---|---|---|
| Text search | `q` | debounced 300 ms; server-side substring over src/alt/page/keyphrase |
| Website | `websiteId` | the dashboard's site context (the sidebar selector stays the single source) |
| Page | `page` | the exact `pageUrl` of a row; the list of pages comes from the audit's `pages[]` |
| Severity | `severity` | `problem` / `unknown` / `ok` / `not-applicable` / `all` |
| Check | `check` + `state=any` | "show me this check", any state of it |
| Alt | `alt` | `missing` / `empty` / `duplicate` / `generic` |
| Format | `format` | `png`, `jpeg`, `webp`, `avif`, `gif`, `svg`, `none` |
| Sort | `sort` | `severity` (worst first), `size`, `src`, `page` |

The acceptance spec proves this by re-reading the same URL through the API and asserting the grid
holds exactly that many rows (`data-rows`), not that "something changed".

### 1.3 Virtualised library

`columnsFor(width)` picks 1–4 columns from the measured container width, `windowRange` renders only
the rows inside the viewport (+2 overscan) and positions them with a translate, and `totalHeight`
keeps the scrollbar honest. `data-rows` (server count) and `data-mounted` (DOM count) are separate
attributes, so a test can prove the list is windowed rather than truncated.

### 1.4 Details sheet

Opened from a card: preview (640 px thumbnail via the byte route), src, format/mime/bytes/intrinsic
size/declared size/kind, the pages that reference the file, then four blocks:

1. **Metadata** — `alt`, `title`, `caption`. See §3 for what this build can actually write.
2. **Findings** — every assessment with its id, state and expandable evidence (the server's own
   `evidence` object, verbatim).
3. **Compression and resize** — format (only what `capability.formats` lists), quality, max width.
   *Measure* calls `POST /api/v1/images/optimise` and shows the **real** `beforeBytes`,
   `afterBytes`, `savedPercent`, dimension change and target path. *Apply* calls
   `POST /api/v1/images/optimise/apply` with `confirm: true` and shows the returned `backupId`.
   `htmlUpdateRequired` is stated, because a conversion writes a new file and the markup still
   points at the old one.
4. **Backups of this file** — `GET /api/v1/images/backups` filtered to this `src`, with
   `POST /api/v1/images/restore` per row.

### 1.5 Bulk queue

Selection → `BulkQueue`. The queue holds **one item per file** (the library lists occurrences, so a
file used on three pages is three rows and one item — writing it three times would be three
backups for one result). Per item:

```
queued → measuring (POST …/optimise) → measured → writing (POST …/optimise/apply) → written
                                                                              ↘ refused | failed
```

- progress is `finished / total` from the items' own states, plus `role="progressbar"` with
  `aria-valuenow`;
- a refusal shows the server's `refused.code` **and** `refused.message`, and, for `ESHARED`, the
  pages that share the file (from `plan.references.otherPages`);
- the only way past an `ESHARED` refusal is a per-file "write the shared file anyway", which re-runs
  *that* item with `confirmShared: true`. There is no global "ignore shared files" switch;
- a "Stop after this file" flag ends the loop between items — never mid-write.

### 1.6 States that say what happened

| Situation | What the screen shows |
|---|---|
| No website readable | `EmptyPanel` + the audit's own explanation |
| Audit request failed | `ErrorPanel` with HTTP status, server code, request id, retry |
| Loading | `LoadingPanel` labelled "Reading the library from the server…" |
| Site declares no images | `img.empty` / `img.emptyBody` (what the audit read, and what it could not) |
| Filters match nothing | "No image matches these filters" + the site total is unchanged |
| `sharp` missing | capability banner: the reason and the recommendations; optimise controls stay disabled |
| Scan refused / no root | the server's answer, in words, next to the button |

---

## 2. SEO Assistant — the component

`dashboard/src/features/seo-assistant/seo-assistant.tsx` exports `SeoAssistant`, a props-only
component (no route, no fetch, no store) that STUDIO-1's studio route mounts in its SEO inspector.

```tsx
<SeoAssistant
  analysis={response}                 // the POST …/analysis body, verbatim
  status='ready'                      // idle | loading | ready | unavailable | forbidden | error
  draft={{ title, description, slug, content, keyphrase, images, url }}
  measuredTitleWidth={response.measurements.titleWidth}
  baseUrl={site.baseUrl}
  failure={{ status, code, message }}
  reanalysing={busy}
  onReanalyze={() => …}               // run the analysis again
  onApplyChange={(change) => …}       // { field, value, op, find?, at, checkId, kind } → the DRAFT
  onHighlightField={(location, finding) => …}
  onJumpField={(location, finding) => …}
/>
```

### 2.1 What it reuses, and what it does not

`analysis-layer.ts` loads the product's own analysis layer —
`packages/rankmadar-editor/assets/analysis/{copy,recommend,render}.js` — in its documented order and
hands this component its typed surface:

- `render.model(analysis, ctx)` → scopes `seo` and `readability`, scores, groups
  `problems → improvements → good → not_applicable → needs_info` with **counts computed from the
  findings**, catalogue names, `why` sentences, evidence, per-finding location, and the
  deterministic fix (`recommend.fixFor` with `recommend.LIMITS`);
- `copy.copy(lang, key, vars)` → every label in Arabic and English (group names, state names, fix
  captions, "nothing to change", …);
- `recommend.widthPx` → the engine's own per-character width model, used by the search-appearance
  preview to cut a title exactly where the engine measures the 600 px limit.

Deliberately **not** reused: `render.html()`/`render.mount()` and `render.STYLES` — the editor's DOM
view and its stylesheet. The Studio renders with the dashboard's components and tokens
(contract §2: no parallel stylesheet) while every decision still comes from the layer. No scoring,
no grouping and no fix logic is re-implemented here; `draftChangeFor()` only maps a fix's
`target` (`field`/`content` + `op` + `value`) into the host's draft-change vocabulary.

The layer registers on `globalThis.YoustAnalysis`; the product keeps `RankMadarAnalysis` as its
compatibility alias (the editor's `integrate.js` creates it). `analysisLayer()` accepts either name
and makes the alias on read, so both conventions work.

### 2.2 Behaviour

| Requirement | Implementation |
|---|---|
| Search appearance | `appearance-preview.tsx`: title/URL/description as the result would show them; title cut at `LIMITS.titlePx` with `recommend.widthPx`; character counts and `descMinChars…descMaxChars` from the engine's limits; when the response has no `measurements.titleWidth` the card says the preview is not cut instead of pretending |
| SEO and readability separated | two scope panels, each with its own score, rating, state and source |
| problems → improvements → good with counts | groups rendered in `copy.GROUPS` order; the count badge is the group's own finding count; the header repeats cross-scope totals |
| each finding expandable | check id (`code`), current value (`result`), explanation (`why`), detected evidence, location, suggested fix |
| suggested fix | `fix.available` → proposed value + *Preview* + *Apply to draft*; otherwise the deterministic instruction (`fix.reason`, `fix.steps`, `fix.links`, `fix.facts`) rendered from the layer's copy |
| highlight / jump | `onHighlightField` / `onJumpField` receive the finding's `location` (field, line, paragraph, image index) |
| preview then apply | *Preview* reveals the proposal; *Apply to draft* calls `onApplyChange` and then `onReanalyze` — never a write to a page |
| re-analysis after apply | the host re-runs the analysis; the note says "applied to the draft" while it is in flight and "the findings below are from before that change" until a new response arrives |
| unavailable state | `status='unavailable'` (no response / 502 / 503 / 504) renders a panel with the failure line — never an empty list of problems; `403` is its own `forbidden` state |

### 2.3 The harness screen

`/seo-assistant` (route file + `harness.tsx`) is where the component is exercised on its own, in the
same spirit as `/content`, `/links` and `/sitemaps` (real screens that are not in the sidebar). It
loads a stored page, keeps an editable draft in local state, calls
`POST /api/v1/websites/:wid/pages/:pid/analysis`, and wires the four callbacks to that draft:
highlight rings the field, jump scrolls and focuses it, apply edits the draft (splicing `find` for
a content replacement), and every apply triggers a real re-analysis. Nothing is published, and the
store is not written.

---

## 3. What the server refused, and why (observed, not simulated)

All of these were produced by the real server during acceptance.

| Call | Answer | Why |
|---|---|---|
| `POST /api/v1/images/optimise/apply` for `/assets/gallery/certified.png` | `409` `{ refused: { code: 'ESHARED', message: 'this file is referenced by 1 other page(s); pass confirmShared: true to change it anyway', detail: { otherPages: [...] } } }` | the file is used by `/products/` **and** `/no-heading/`; the server refuses to rewrite a shared file without an explicit `confirmShared` |
| same call with `confirmShared: true` | `200` with `backupId` | the operator confirmed *that file*, in the UI, after seeing the page list |
| `PUT /api/v1/images/metadata` (metadata probe) | `404` `{ code: 'NOT_FOUND' }` | this build has **no** image-metadata endpoint — see §4 |
| `POST /api/v1/images/optimise` on a file that does not get smaller | `409` `ENOGAIN` | the server refuses to write a "optimisation" that is not smaller; the sheet and the queue state it |
| `POST /api/v1/images/optimise/apply` when a *shared* file is refused | no file written, no backup | the refusal happens before any write |

The UI never converts a refusal into a skip: in the queue the item becomes `refused` with a visible
reason and the summary counts it (`1 refused`), and the details sheet shows the same code and message.

---

## 4. Reported gaps (no second backend was invented)

1. **No image-metadata write endpoint.** `packages/rankmadar-images` carries `alt` and `title` per
   image (`src/extract.mjs`) and `docs/IMAGE-SEO.md` states the limitation: *"Editing `alt` text
   from this screen — not implemented — alt is edited in the editor or the site's markup."*
   `server/images.mjs` exposes `GET /api/v1/images`, `/file`, `/capability`, `/backups` and the
   scan/optimise/apply/restore POSTs — nothing writes metadata. `PUT /api/v1/websites/:wid/pages/:pid`
   picks only `title, description, canonical, robots, keyphrase, keyphrases, slug, headings`, so
   sending `images` there is accepted-and-ignored, which would be a silent lie.
   **What the Studio does instead:** the sheet offers editable `alt`/`title` fields and a probe that
   asks the server (`PUT /api/v1/images/metadata`), then prints the answer verbatim
   (`404 NOT_FOUND`) and keeps *Save* disabled; it offers "Re-scan pages into the records"
   (`POST /api/v1/images/scan`) as the real mechanism after the markup is edited.
   **Needed to close it:** either `PUT /api/v1/images/metadata` writing the page record's `images[]`
   (with the editor's HTML kept in sync by STUDIO-2's region write), or a documented statement that
   alt is edited in the editor only. The component needs no change if the route appears — the probe
   flips to `present` and the fields become writable.
2. **`caption` is not in the data model.** The extractor reports `src`, `alt`, `title`, `role`,
   `lazy`, `decorative` — no `<figure>/<figcaption>` text. The field is rendered read-only with that
   explanation rather than being faked.
3. **HTML is not rewritten after a conversion.** The server reports `htmlUpdateRequired`; the Studio
   surfaces it and does not claim the page now uses the new file.

---

## 5. Verification

```
cd dashboard
npx tsc -b            # 0 errors
npm run build         # clean (vite + tailwind)
npx playwright test   # 45 existing + 7 STUDIO-3 specs
```

The STUDIO-3 spec (`tests/acceptance/09-studio3.spec.ts`) covers:

- **filters change the list** — the alt and page filters are applied through the UI and the grid's
  `data-rows` equals the row count the same query returns from the API;
- **details sheet with real metadata** — src, format, bytes and intrinsic size match the audit row;
  the finding list holds one entry per assessment; the metadata block reports the server's `404`
  verdict and *Save* is disabled;
- **a bulk item the server refuses** — one item, `data-state="refused"`, the reason block holds
  `ESHARED`, the server's sentence and the sharing pages, no backup exists, the summary says
  `1 refused`; the explicit per-file confirmation then proceeds;
- **no sideways scroll** at 1440 px and 390 px;
- **assistant groups** — `problems → improvements → good` in DOM order, each group's declared count
  equals the number of findings it renders, and the header totals equal the sum across both scopes;
- **assistant apply** — a deterministic fix on `/no-heading/` (missing H1) changes the draft and
  triggers a re-analysis;
- **assistant unavailable** — the analysis route aborted → `data-status="unavailable"`, an
  explanatory panel, and zero finding elements.

Screenshots: `docs/ui-evidence/acceptance/studio3-images-grid.jpg`,
`studio3-images-details.jpg`, `studio3-images-bulk.jpg`, `studio3-assistant.jpg`,
`studio3-assistant-applied.jpg`, `studio3-assistant-unavailable.jpg`.
