# Assessment ownership inventory

Status of every assessment against the independent engine. Nothing here is upgraded because a Rust
function exists: a row is only "independent" where the product actually shows the Rust result, and
"legacy removed" only where the legacy computation no longer executes.

Columns: **API** = returned by the analysis endpoint · **Editor** = rendered · **Score** = contributes
to the aggregate · **Legacy runtime** = the third-party engine still computes it.

## Independent (Rust/WASM)

| assessment | API | Editor | Score | Evidence | Legacy runtime |
|---|---|---|---|---|---|
| keyphraseDistribution | yes | yes | yes (single contribution) | `m7-distribution-*` 6/6+6/6+5/5, browser matrix 12/12, CI 49326376916 | still runs (result discarded) |
| keyphrase group (`keyphrases[]`) | yes | yes | **no by design** | `m7-keyphrase-group` 9/9, browser group test | n/a (new) |
| title | yes | yes | no | `m7-content-assessments` 8/8, browser content test (EN+AR) | legacy title check still runs |
| description | yes | yes | no | same | legacy description check still runs |
| contentLength | yes | yes | no | same | legacy content-length check still runs |
| h1 / emptyHeadings | yes | yes | no | same | legacy heading checks still run |
| images | yes (when inventory supplied) | yes — `needs_site` in the editor | no | `m7-transport` 10/10 proves absence ≠ defect | legacy image checks still run |
| links | yes (when inventory supplied) | yes — `needs_site` in the editor | no | same | legacy link checks still run |
| readability | yes | yes | no | `m7-content-assessments` 8/8 (AR thresholds separate) | legacy readability still runs |
| siteWideChecks | yes | yes — informational | never | declared `needs_site`, never counted | n/a (new) |

## Scoring

The aggregate is still the engine's transitional `aggregate()` (`packages/youst-core/src/engine/entry.js`).
The independent scoring engine is **not implemented**; `scores.seo` therefore still reflects legacy
weights for every check except keyphrase distribution, whose legacy contribution is removed on
replacement (`tests/m7-distribution-scoring.test.mjs`).

## What "legacy removed" would require

1. An independent scoring engine that owns the weights (blocking).
2. Editor rendering for every remaining legacy check (partially done for the nine rows above).
3. Runtime instrumentation proving the legacy assessment no longer executes — not just that its
   output is hidden.

Until those exist, the third-party engine remains a runtime dependency of the analysis path, and the
repository keeps its existing GPL obligations.
