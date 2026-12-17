# UX-E2 evidence — the analysis layer on the live editor

Produced by `node scripts/uxe2-browser-evidence.mjs` (24 assertions, real server, real Chromium,
real Rust/WASM analysis). The server is started in-process on a random port with a temporary data
directory; the account, the website and three pages are created by the script, then a real editor
session signs in through the login form.

The module is attached to the editor's DOM by the harness (`YoustAnalysis.render.mount(...)`), not
by `editor.js`: that file belongs to a sibling session and was not modified. The wiring it needs is
two lines — see `docs/UXE2-ANALYSIS-LAYER.md` §1.

The analysis the module renders is **the editor's own response**: `window.fetch` is wrapped by an
init script before any page script runs, so every `/analysis` reply is kept. Before and after
therefore describe the same numbers.

| Shot | What it shows |
|---|---|
| `01-before-en.png` | The analysis column of the editor as shipped: score cards, keyphrase results, the current flat `ye-finding` list. Captured after the editor's own analysis completed. |
| `02-after-en.png` | The same column with the module mounted below it: one panel, five groups with live counts, problems open, good results folded away, the readability scope in its own block with its own score. |
| `03-panel-en.png` | The panel on its own: header chips (Problems 3 · Improvements 1 · Good results 3 · Not applicable 1 · Needs more information 3), the two scopes, and each finding's engine sentence, why-it-matters, detected value, page location and suggested fix. |
| `04-detail-preview-en.png` | One finding in full — `description` (missing): the engine's sentence, why it matters, `characters 0` as the detected value, the meta-description field as the location, and a draft assembled from the page's first paragraph with `after: 102 characters · 734 px`. The preview panel is open; nothing has been applied. |
| `05-jump-title-en.png` | After `Jump to location` on the `title` finding: the real `#ye-title` input is focused and ringed (`.ya-hit`), because the engine's sentence is about that field. |
| `06-applied-en.png` | After `Apply to draft`: the meta-description textarea now holds the draft and the panel's status line says the change is in the draft, nothing is published, re-analyse then save. |
| `07-reanalyzed-en.png` | After the editor re-ran the analysis and the module ingested it with a new token: the counts move (`description` is no longer a problem). |
| `08-panel-ar-rtl.png` | Arabic: `dir="rtl"`, Arabic group labels, Arabic why-it-matters, and the suggested value still in the page's own language (a fix is page text, not a translation). |
| `09-panel-en-390.png` | 390 px wide: the panel reflows, the group hint drops, and `scrollWidth ≤ clientWidth` is asserted so nothing overflows sideways. |
| `10-full-page-en.png` | The whole editor with the panel in context — the module adds a card; the editor's own cards are still in place. |

## What the run asserts (printed as ✓ lines)

`the editor ran its own analysis and rendered findings` · `a real analysis response was captured
from the editor` · `the three module files load in the live editor page` · `two scopes render — SEO
and readability, SEO first` · `the <scope> scope groups in the canonical order` (both scopes) ·
`every <scope> group shows a live count that matches its findings` (both scopes) · `every finding in
the live DOM is an assessment id the API returned` · `the header chips count the same findings the
groups hold` · `good results are collapsed while problems are open` · `the first group on screen is
problems` · `no score is invented: a scope the engine did not score shows "—"` · `every finding
carries evidence and a location line` · `a finding with a fix shows either a value or a stated
reason — never an empty control` · `the description draft is assembled only from text already on the
page` · `jump-to-location highlights the real field` · `apply writes the draft field the fix
targets` · `the status line says re-analyze then save, and nothing is published` · `a late response
with an older token is dropped, not rendered` · `the drop is stated in the UI instead of silently
replacing the numbers` · `the Arabic render is RTL and its copy is Arabic` · `the panel does not
overflow a 390px viewport` · `the editor was never modified by the module: its own cards are still in
place`.
