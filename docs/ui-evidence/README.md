# Editor / dashboard UI evidence (branch `hermes/ux-editor`)

Everything in this folder was captured from a server started **from this branch**, on
`127.0.0.1:4190`, against a **copy** of the demo data (`E:/tmp/wt-ux2-demo/data`, copied from
`E:/youst-demo/data`) and a copy of the demo site. The "before" shots come from the released demo
server on `127.0.0.1:4180` (`m7-parity` @ `d02af6a`), so before/after are the same data, same
account, same pages.

```
cd E:/tmp/wt-ux2
YOUST_PORT=4190 YOUST_HOST=127.0.0.1 YOUST_DATA='E:/tmp/wt-ux2-demo/data' \
YOUST_STORAGE=json YOUST_IDENTITY=json node server/m2.mjs
```

## What changed, and where it is visible

| Requirement | Where to look | Screenshot |
|---|---|---|
| Real score indicators + explicit unavailable state | `#ye-scores` on every page | `editor-after-ar-desktop.png`, `editor-after-ar-unavailable.png` |
| Primary keyphrase, additional keyphrases, synonym chips | `#ye-fields` → `#ye-kp-block` | `editor-after-ar-desktop.png` |
| Per-keyphrase result rows | `#ye-kpresults` | `editor-after-ar-desktop.png` |
| Title characters **and** pixel width, description counter | meters under the title/description fields | `editor-after-ar-desktop.png` |
| Desktop + mobile search previews, live | `#ye-preview` | `editor-after-ar-desktop.png`, `editor-after-en-desktop.png` |
| Saved / unsaved indicator, revision number after save | top bar pill `[data-el="save-state"]` | `editor-after-ar-dirty.png`, `editor-after-ar-saved.png` |
| Revision history panel, keyboard reachable, restore explains a new revision | `[data-action="open-revs"]` → dialog | `editor-after-ar-revisions.png`, `editor-after-rollback-confirm.png` |
| In-editor searchable page/site picker | top bar page button → `#ye-picker` | `editor-after-ar-picker.png`, `editor-after-ar-picker-search.png`, `editor-after-ar-other-page.png` |
| Problems / Improvements / Good results / Not applicable, with ids | `#ye-assessments` | `editor-after-ar-desktop.png`, `editor-after-ar-h1-fixed.png` |
| Warning before losing changes | switch page while dirty | `editor-after-ar-dirty-guard.png` |
| Gregorian dates in Arabic | top bar "آخر حفظ", revision rows ("التواريخ بالتقويم الميلادي") | `editor-after-ar-desktop.png`, `editor-after-ar-revisions.png` |
| Dashboard: real scores, states breakdown, assessment names, editor links | `/admin` list + site detail | `admin-after-ar-list.png`, `admin-after-ar-detail.png` |
| Site settings stay editable inside the editor, without stealing focus | bottom of the left column | `editor-after-ar-settings.png` |
| 390 px, both languages | — | `editor-after-ar-390.png`, `editor-after-en-390.png`, `admin-after-ar-390.png`, `admin-after-ar-detail-390.png` |

Machine-checked at 390 px: `document.documentElement.scrollWidth === clientWidth` (390) in AR and
EN for both surfaces; 0 rendered elements with a `style` attribute; 0 overlapping cards and no text
below 11 px at 1440 px.

## The H1 warning: a confirmed defect, with the exact lines

**Finding: the demo pages do contain `<h1>`. The warning came from the editor never sending the
page's headings to the analysis, which the API then defaults to an empty list — and an empty list is
scored as "no H1 on the page".**

1. The demo site really has one `<h1>` per page:
   - `E:/youst-demo/site/index.html:29` → `<h1>`
   - `E:/youst-demo/site/about/index.html:25`, `contact/index.html:25`, `products/index.html:25`,
     `quality/index.html:25` → `<h1>`
2. The analysis route accepts headings and defaults them to empty when the body has none:
   - `server/api-v1.mjs:759` → `headings: Array.isArray(b.headings) ? b.headings : [],`
   - `server/api-v1.mjs:760` → `headingsText: b.headings != null ? String(b.headings) : '',`
3. The structure assessment counts an H1 only as an entry starting with `"# "` (or `"h1:"`), and an
   empty list becomes state `missing`, score 40 — the "لا يوجد عنوان H1 في الصفحة." row:
   - `rust/keyphrase-distribution-rs/src/content.rs:182-183` → `.filter(|h| h.trim_start().starts_with("# ") || h.trim_start().starts_with("h1:"))`
   - `rust/keyphrase-distribution-rs/src/content.rs:225-236` → `state ... "missing"`, `score: if h1s.len() == 1 { 90 } else { 40 }`
4. The editor (before this branch) never put `headings` in its analysis body:
   - `packages/youst-editor/assets/editor.js:535-539` on `origin/youst-product-ux` — the body has
     `content, keyphrase, title, description, slug, lang, keyphrases` and **no `headings`**.

So every editor analysis ran the structure checks against `[]`. The stored site-wide analyses show
the same thing: `/api/admin/sites/web_iNoEzTBVYD3b` reports `h1` as `bad` for **5 of 5** pages
(`"id":"h1","bad":5,"total":5`), while all five pages have exactly one `<h1>`.

**Fix (inside the files this session owns):** `editor.js` now derives headings from the analysed
text (markdown `# …`/`## …` lines and literal `<hN>` tags) and sends them:

```js
headings: headingsFrom(state.content)   // editor.js runAnalysis()
```

Verified against the live API on the same page — request body and response rows:

```json
// POST /api/v1/websites/web_iNoEzTBVYD3b/pages/2b22af320e63a36a6905d38f/analysis  (sent by the editor)
{ "content": "# مصنع بلاستيك في مصر\n## المنتجات\n…", "keyphrase": "مصنع بلاستيك في مصر",
  "title": "مصنع بلاستيك في مصر | مصنع النيل للبلاستيك", "lang": "ar",
  "keyphrases": [{"phrase":"حاويات صناعية","synonyms":["حاويات","containers"]}, …],
  "headings": ["# مصنع بلاستيك في مصر", "## المنتجات"] }

// before (no headings sent)                       // after (headings sent)
{ "id": "h1", "state": "missing", "score": 40,      { "id": "h1", "state": "good", "score": 90,
  "detail": "0 h1 · 0 headings",                     "detail": "1 h1 · 2 headings",
  "recommendation": "لا يوجد عنوان H1 في الصفحة." }  "recommendation": "عنوان H1 واحد." }
"scores": { "seo": { "score": 67, … } }             "scores": { "seo": { "score": 76, … } }
```

The score moved because the assessment finally received its input — **no threshold was touched**:
`content.rs` still scores `h1 == 1` at 90 and `h1 == 0` at 40, and the editor still shows whatever
the API returns. Nothing was relaxed to make a number look better.

**Still open (outside this session's files):** the demo records' `content` is plain text produced by
the import path (`htmlToText`), so the page's own `<h1>` is not in the stored content at all. Fixing
that belongs to the importer/scan path (`tools/build-import.mjs` in `E:/youst-demo`, or the CLI
scanner), not to the editor. The editor now sends headings whenever the analysed text has any; for
records imported as bare text the H1 row honestly reports `0 h1 · 0 headings` for the *analysed
text*, and the editor shows a live "H1/H2" counter under the content field so the author can see the
input the structure checks receive.

## Real API values the UI renders (not invented)

```json
// POST …/analysis → scores
"scores": {
  "seo": { "score": 67, "rating": "ok", "state": "scored", "source": "rust-score" },
  "readability": { "score": 70, "rating": "ok", "state": "scored", "source": "rust-score" }
},
"measurements": { "words": 163, "characters": 995, "titleWidth": 282,
                  "titleWidthEstimate": true, "titleWidthMethod": "nominal-unigram-per-char-class" },
"scoring": { "seo": { "counted": ["keyphraseDistribution","title","description","contentLength","h1","emptyHeadings"],
                      "excluded": ["images:needs_site","links:needs_site","siteWideChecks:needs_site"] },
             "readability": { "counted": ["readability"], "excluded": [] } }
```

```json
// the same route with 2 words of content (page /contact/) — the explicit unavailable state
"scores": { "seo": { "score": 64, "rating": "ok", "state": "scored" },
            "readability": { "score": null, "rating": "unavailable", "state": "unavailable" } }
```
→ `editor-after-ar-unavailable.png` shows `— / قابلية القراءة / غير متاح / لا توجد فحوص قابلة
للتقييم في هذه الفئة. / rust-score · unavailable`. A missing score is never rendered as 100 or 0.

Title width: the API's `measurements.titleWidth` (282 px for the 42-character Arabic title) is shown
with the label "عرض من الـAPI" while the analysed title equals the field; while the author types, the
same nominal model is applied locally (`6.6 px` per Arabic-block char, `7.2 px` otherwise — the
constants in `content.rs:44-54` / `engine/html.js:61-68`) and the label says "عرض تقديري". The
counters use the engine's own limits (65 chars / 600 px for the title, 70–160 chars / 960 px for the
description, from `content.rs:80` and `content.rs:137-139`) — display only.

```json
// per-keyphrase rows
{ "phrase": "مصنع بلاستيك في مصر", "state": "even", "score": 72, "hits": 1, "density": 0.6,
  "inTitle": true, "inDescription": true, "inIntroduction": true, "inHeadings": false,
  "inSlug": false, "inAlt": false, "length": "good",
  "recommendation": "العبارة موزّعة توزيعًا جيدًا؛ حافظ على التوازن دون إفراط." }
```

```json
// save → revision number + revision id shown in the top bar and the confirmation
{ "record": { "version": 8, … }, "revision": "rd68e8e061ace" }
→ pill: "محفوظ · المراجعة v8"   notice: "محفوظ · المراجعة v8 · rd68e8e061ace"
```

```json
// revisions list (Gregorian dates in the dialog)
{ "id": "rd68e8e061ace", "seq": 4, "fromVersion": 7, "toVersion": 8, "source": "api",
  "at": "2026-12-16T15:24:xx.xxxZ" } → "16/12/2026، 5:24 م · مراجعة v7 → v8 · api"
```

## Interactions exercised in the browser

- Typing in the title/description updates the counters, both previews and the truncation warnings
  live; the analysis is debounced and cells are patched in place (no focus loss).
- Adding/removing a synonym chip, adding/removing a keyphrase row, and pasting `phrase | syn1, syn2`
  (compatibility only) all keep the structured `keyphrases[]` payload the API accepts — the user
  never types the pipe syntax.
- `Ctrl+Enter` saves. Save shows the bumped revision; `409` shows the conflict notice with "load the
  saved version"; `400` shows the plugin-veto message.
- Switching page while dirty raises the guard dialog (`متابعة التحرير` / `تجاهل والمتابعة`);
  `beforeunload` warns on a real navigation.
- Revision dialog: opened from the top bar (Tab + Enter), `role="dialog" aria-modal="true"`,
  focus moves to its first control, `Esc` closes and focus returns to the opener; `Restore` opens a
  confirmation that states the restore creates a new revision, and the restored record came back as
  `v9` with a new history entry.
- Page picker: site `<select>`, search box (title or URL), list with the current page flagged;
  `ArrowDown` walks the list, `Enter`/click opens the page, `Esc` closes. The editor URL keeps
  `?site=&page=&lang=` so a page can be linked to from the dashboard ("افتح في المحرّر").
