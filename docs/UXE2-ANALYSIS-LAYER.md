# UX-E2 — the actionable analysis layer

A separate module for the editor's analysis panel: findings grouped by what the author has to *do*,
each one carrying the engine's own value, its location on the page, and — where it can be computed
locally — a suggested fix that is previewed, applied to the draft, re-analysed and saved.

It owns **three new files** and nothing else:

| File | What it is |
|---|---|
| `packages/rankmadar-editor/assets/analysis/copy.js` | AR + EN strings, the assessment catalogue (name, why it matters, which fix), the state vocabulary, group order, severity order, units. |
| `packages/rankmadar-editor/assets/analysis/recommend.js` | Deterministic fixes. Language-free: returns copy keys and parameters, never prose. |
| `packages/rankmadar-editor/assets/analysis/render.js` | Model, view, controller: grouping, counts, evidence, location, jump/highlight, preview/apply, stale-response guard. |

`editor.js` and `editor.css` are untouched (a sibling session owns them), and **no API route was
added**: the existing `POST /websites/:wid/pages/:pid/analysis` response already carries everything
this layer renders — `checks.seo`/`checks.readability` (`id`, `rating`, `hasScore`, `score`, `text`,
`source`), `contentAssessments[]` (`state`, `detail`, `recommendation`, `engine`), `distribution`
(`state`, `applicable`, `score`, `regionsWithHit`, `regionsTotal`, `hits`, `words`), `keyphrases[]`
(`state`, `hits`, `density`, `inTitle`…`inAlt`) and `scores`/`scoring`. The one thing the response
does *not* carry is page inventory (image list, anchor text, page list); that is supplied by the
caller and, when absent, the finding says so instead of guessing (§3 and §6 below).

## 1. Loading

Classic scripts, in this order — no bundler, no import map, matching how the editor ships today:

```html
<script src="/__rankmadar/editor/analysis/copy.js?v=1.0.0"></script>
<script src="/__rankmadar/editor/analysis/recommend.js?v=1.0.0"></script>
<script src="/__rankmadar/editor/analysis/render.js?v=1.0.0"></script>
```

Each registers on `globalThis.YoustAnalysis` (`copy`, `recommend`, `render`); each also exports
through `module.exports` when wrapped, which is how the Node test runs them without a build step.

### Wiring this into the shell (for whoever owns `packages/rankmadar-editor/src/index.mjs`)

```diff
-export const EDITOR_ASSETS = Object.freeze(['editor.css', 'editor.js']);
+export const EDITOR_ASSETS = Object.freeze([
+  'editor.css', 'editor.js',
+  'analysis/copy.js', 'analysis/recommend.js', 'analysis/render.js',
+]);
```
```diff
 <script src="${assetBase}/editor.js?v=${EDITOR_VERSION}"></script>
+<script src="${assetBase}/analysis/copy.js?v=${EDITOR_VERSION}"></script>
+<script src="${assetBase}/analysis/recommend.js?v=${EDITOR_VERSION}"></script>
+<script src="${assetBase}/analysis/render.js?v=${EDITOR_VERSION}"></script>
```

`editorAsset()` already accepts a nested name (`path.join(assetsDir, name)`) and the route in
`server/m2.mjs` already serves any name in that list, so the two edits above are the whole change.

### Wiring this into `editor.js` (for the sibling session)

The module never reads or writes the editor's state. One container and five callbacks:

```js
var host = document.createElement('div');
host.id = 'ye-actionable';
root.querySelector('#ye-assessments').after(host);

var analysis = window.YoustAnalysis.render.mount(host, {
  lang: state.lang,
  analysis: state.analysis,                    // the API response as-is
  context: {
    title: state.fields.title, description: state.fields.description,
    content: state.content, keyphrase: state.fields.keyphrase, slug: state.fields.slug,
    headings: headingsFrom(state.content),
    sitePages: state.pages.map(function (p) { return { id: p.id, url: p.url, title: p.title }; }),
    images: null, anchors: null,               // supplied only when the caller parsed the page HTML
  },
  documentRoot: document,
  applyChange: function (patch) {              // write the draft, mark dirty, schedule analysis
    if (patch.target.field === 'content') {
      state.content = patch.target.op === 'replace'
        ? state.content.replace(patch.target.find, patch.value)
        : patch.value;
      root.querySelector('#ye-content').value = state.content;
    } else {
      state.fields[patch.target.field] = patch.value;
      root.querySelector('#ye-' + patch.target.field).value = patch.value;
    }
    setDirty(true); scheduleAnalysis();
  },
  reanalyze: runAnalysis,
  save: save,
});
```

and in `runAnalysis`, replace `if (seq !== state.analysisSeq) return;` with the module's guard, or
keep both and hand the module the token:

```js
var token = ctrl.begin();                      // monotonically increasing
// … on success:
if (!ctrl.ingest(r.json, token).accepted) return;   // a late answer is dropped, and says so
```

The module also emits `ya:preview`, `ya:apply`, `ya:reanalyze`, `ya:save`, `ya:jump`, `ya:render`
as bubbling `CustomEvent`s on its container, so the editor can wire it without callbacks.

## 2. The module API

### `YoustAnalysis.render`

| Signature | Returns |
|---|---|
| `model(analysis, ctx)` | `Model` — pure; same analysis + same `ctx` + same language → same model. |
| `html(model, opts)` | `string` — the whole subtree as markup. `opts = { expanded, previewId, pending, status }`. |
| `mount(el, opts)` | `Controller` — renders into `el` and returns the controller below. |
| `groupOf(row)` | `'problems' \| 'improvements' \| 'good' \| 'not_applicable' \| 'needs_info'` |
| `rowsOf(analysis)` | the response flattened to one row per assessment id (state and detail joined in). |
| `parseDetail(text)` | `[{ kind: 'unit', labelKey, value } \| { kind: 'raw', text }]` |
| `locate(content, needle)` | `{ start, end, line, paragraph } \| null` |
| `STYLES`, `VERSION` | the injected stylesheet and `'1.0.0'`. |

`Model`:

```js
{
  lang, direction, available,
  counts: { problems, improvements, good, not_applicable, needs_info, total },
  scopes: [                       // SEO first, readability second — never merged
    { key: 'seo'|'readability', label, hint,
      score: { scope, label, value|null, available, state, rating, source },
      counts: { … same five keys … },
      groups: [ { key, tone, label, hint, count, collapsed, defaultExpanded,
                  findings: [Finding] } ] },        // canonical order, always all five
  ],
  findings: [Finding],
  scores: { seo, readability },
  analysis
}
```

`Finding`:

```js
{
  id,                 // the engine's own id: 'title', 'keyphrase:PET bottles', 'keyphraseDistribution', 'readability', …
  baseId, scope, state, rating, score, hasScore, notCounted, source,
  group, tone,
  name, why,          // localized; `why` is the catalogue's reason, not the engine's sentence
  result,             // the engine's own sentence, verbatim
  evidence: [{ label, value }],   // parsed from `detail` + the keyphrase/distribution fields
  location: { kind: 'field'|'content'|'image', field, selector, line, paragraph,
              index, altSelector, label } | null,
  fix: Fix | null
}
```

`Fix`:

```js
{
  kind,                        // 'shorterTitle' | 'descriptionDraft' | … (copy key: 'fix' + Capitalised)
  available,                   // true → value is applyable
  target: { type: 'field', field } | { type: 'content', op: 'replace'|'insert', find, at }
        | { type: 'image', index, selector, field }
        | { type: 'none' },
  value,                       // the exact string to write, when available
  reason: { key, params },     // why it cannot be computed, when not
  steps: [{ key, params }],    // named findings (sections, sentences, lines) to act on
  facts: [{ key, params }],    // before/after measurements
  proposals: [{ value, op, find }],  // optional concrete edits (paragraph break points)
  links: [{ url, title, id }]  // real inventory pages, never synthesised
}
```

### `YoustAnalysis.render.mount(el, opts)` → `Controller`

`opts`: `{ lang, analysis, context, documentRoot, applyChange, reanalyze, save, onEvent }`.

| Method | Contract |
|---|---|
| `begin()` → `number` | next token; strictly increasing. |
| `ingest(analysis, token)` → `{ accepted, token }` / `{ accepted: false, reason: 'stale', kept }` | accepts only a token greater than every token accepted before **and** not older than the current one; otherwise drops it, counts the drop and re-renders the analysis already on screen with the drop stated. |
| `reject(token)` | a stale request's failure is ignored rather than overwriting a newer view. |
| `staleLog()` → `{ accepted, dropped, latest }` | |
| `setAnalysis(a)` / `analysis()` | |
| `setContext(patch)` / `context()` | the draft the fixes are computed from. |
| `setLang('ar'\|'en')` | same model, other language. |
| `model()` / `findings()` / `counts()` / `html()` | current state, for the editor's own bindings. |
| `preview(id)` → `{ previewed, value, target }` | renders the preview panel; changes nothing. |
| `apply(id)` → `{ applied, patch }` / `{ applied: false, reason }` | calls `opts.applyChange(patch)` and emits `ya:apply`. Never publishes, never touches the analysis. |
| `reanalyze()` / `save()` | call the caller's handlers and emit `ya:reanalyze` / `ya:save`. |
| `jump(id)` → `{ jumped, selector, line, paragraph, image, altSelector, altFocused }` / `{ jumped: false, reason: 'no-location' \| 'not-in-dom' }` | scrolls to the target, focuses it, selects the line range in a content textarea, adds `.ya-hit` for 2.4 s. For an image finding it selects the image and, when the host supplies `context.images[i].altSelector`, focuses that alt field. |
| `fix(id)` | the computed fix, without rendering. |
| `destroy()` | removes the listener and the subtree. |

### `YoustAnalysis.recommend`

`widthPx(text)`, `normalise(text)`, `countPhrase(text, phrase)`, `blocks(content)`, `sections(content)`,
`sentences(text)`, `stripTags(html)`, `trimTo(text, maxPx, maxChars)`, `tokens(text)`,
`fixFor(finding, ctx)`, `fixes` (the table), `LIMITS`.

### `YoustAnalysis.copy`

`copy(lang, key, vars)`, `plural(lang, n, oneKey, manyKey)`, `stateLabel(lang, state)`,
`catalog(baseId)`, plus `STRINGS`, `GROUPS`, `CATALOG`, `UNITS`, `STATE_SEVERITY`, `ID_ORDER`.

## 3. What is deterministic, and what says it cannot be computed

| Finding | Fix | Deterministic because |
|---|---|---|
| `title` (long) | `shorterTitle` — cut at a word boundary to ≤600 px and ≤65 characters, keeping the keyphrase | every word is the original's; a cut that would drop the keyphrase is refused |
| `title` (missing) | `titleDraft` — the page's own H1, else its first sentence | no word that is not already on the page |
| `description` (missing/short) | `descriptionDraft` — the first paragraph's opening sentences, ≥70 and ≤160 characters | only words already on the page; a cut inside a sentence stops at its last clause boundary |
| `keyphraseDistribution` (uneven, concentrated) | `distributionSections` — names the sections with no occurrence, and the busiest one | the phrase is counted in the page's own text; the engine's `regionsWithHit/regionsTotal` are quoted next to it |
| `keyphrase:<phrase>` | `keyphraseCoverage` — which of the six placements (title, description, intro, headings, slug, alt) lack it | the engine's own `inTitle…inAlt` booleans |
| `readability` | `sentenceSplits` — the three longest sentences, each with the words to split after | quoted verbatim from the page |
| long paragraphs | `paragraphBreaks` — a break point after the sentence crossing the paragraph's midpoint, offered as a concrete substring edit | the replacement is the sentence plus `\n\n`; only when that sentence occurs exactly once in the draft |
| `h1` (missing) | `h1Draft` — `# ` + the existing title, inserted at the top of the content | the title is already on the page |
| `h1` (several) | `demoteH1` — names the extra H1s | |
| `contentLength` | `expandSections` — how many words are missing, and the sections that could carry them | |
| `emptyHeadings` | `emptyHeadingLines` — the line offsets | |
| `images` | `altInventory` — the exact image index/selector with an empty alt, and "focus its alt field" | **no alt text is invented** |
| `links` | `internalLinks` — up to three pages from the supplied inventory, ranked by token overlap with the keyphrase/title | **only URLs that exist in the inventory**; `linkNone`/`noSitePages` when it cannot |
| `links` (vague anchors) | `vagueAnchors` — the anchors that say nothing | needs the anchor text; without it the reason names what the response lacked |
| `siteWideChecks` | `siteWide` — states that the check needs the site inventory | no guess |

Deliberately **not** computed: any score (the engine's is shown as-is, `—` when null), any alt text,
any description sentence that is not on the page, any URL that is not in the inventory, and any
suggestion for a `needs_site` row whose inventory is missing.

## 4. Grouping rules

* Five groups per scope, always in this order: **problems → improvements → good → not applicable →
  needs more information**.
* The group comes from the engine's `state`, never from `rating`. This matters: the API rates a
  `needs_site` row as `"ok"`, so a rating-first grouping would file "we did not measure this" under
  *improvements*.
* Counts are computed from the findings (a group's count is its `findings.length`; the header chips
  are the sum of the scopes), never declared.
* `good`, `not_applicable` and `needs_info` are collapsed while anything is left to fix, and open
  when nothing is.
* Readability is its own scope with its own score. SEO findings never appear in the readability
  scope or the reverse.
* Within a group the order is severity, then the fixed catalogue order, then the id — not the score,
  so two runs over the same page cannot reshuffle the list.

## 5. Acceptance

```
node tests/uxe2-analysis-layer.test.mjs      # 20 checks, real API responses, no DOM
node scripts/uxe2-browser-evidence.mjs       # 24 checks, live editor + Chromium, screenshots
```

The first boots a server in-process, captures four real analysis responses, writes them to
`tests/fixtures/uxe2/`, and asserts grouping, counts, ordering, id integrity, evidence, fixes,
Arabic, the stale guard and the action lifecycle. The second drives a real Chromium against a real
editor, attaches the module to the live DOM, and writes `docs/ui-evidence/analysis/*.png`.

## 6. Limits — stated, not hidden

* The editor's request does not send `alts`/`anchors`, so on the editor path `images` and `links`
  arrive as `needs_site`. The layer groups them under *needs more information* and says the
  inventory is missing. When the host supplies `context.images` / `context.anchors` (the dashboard's
  HTML analysis does), the same findings become actionable.
* `keyphraseDistribution` needs the engine's own region model (one region per non-empty line and
  ≥150 words); a body typed as one long line is `not_applicable`, and the layer reports that state
  rather than a distribution it computed itself.
* The stored `checks` rows drop `detail`; the layer joins `contentAssessments[]` back in by id to
  show the measured value. If a future response stops carrying `contentAssessments`, the finding
  says the engine gave no value instead of showing a blank.
