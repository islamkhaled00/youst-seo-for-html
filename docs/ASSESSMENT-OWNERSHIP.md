# Assessment ownership inventory

Status of every assessment against the independent engine, corrected against the code at `4d52476`.
Nothing here is upgraded because a Rust function exists: a row is "independent" only where the product
actually shows the Rust result, and the score column only says `rust-score` where the assessment carries a
documented weight in `rust/rankmadar-keyphrase-distribution/src/score.rs`.

Columns: **API** = returned by the analysis endpoint · **Editor** = rendered · **Score** = contributes to
the aggregate · **Evidence** = the suite and the command that exercises it · **Legacy runtime** = the
third-party engine still computes it on that path.

## Independent (Rust/WASM)

| assessment | API | Editor | Score | Evidence | Legacy runtime |
|---|---|---|---|---|---|
| keyphraseDistribution | yes | yes (own row, once) | yes — weight 2.0, single contribution | `m7-distribution-scoring` 6/6, `m7-distribution-http` 6/6, browser 18/18 | no: replaced on the independent path |
| keyphrase group (`keyphrases[]`) | yes | yes | **no by design** — per-keyphrase diagnostics never enter a score | `m7-keyphrase-group` 9/9, `m7-keyphrase-persistence` 18/18, browser 18/18 | n/a (new) |
| title | yes | yes | yes — weight 2.0 | `m7-content-assessments` 8/8 | no on the shipping path |
| description | yes | yes | yes — weight 1.5 | same | no on the shipping path |
| contentLength | yes | yes | yes — weight 1.5 | same | no on the shipping path |
| h1 / emptyHeadings | yes | yes | yes — weights 1.0 / 0.5 | same | no on the shipping path |
| images | yes (when an alt inventory is supplied) | yes — `needs_site` when absent | yes — weight 1.0, excluded while `needs_site` | `m7-content-assessments`, `m7-transport` 10/10 | no on the shipping path |
| links | yes (when a link inventory is supplied) | yes — `needs_site` when absent | yes — weight 1.0, excluded while `needs_site` | same | no on the shipping path |
| readability | yes | yes | yes — readability weight 1.0, Arabic thresholds separate | `m7-content-assessments` 8/8 | no on the shipping path |
| siteWideChecks | yes | yes — informational | never (no weight, always `needs_site` here) | `m7-content-assessments` 8/8 | n/a (new) |

## Scoring

The aggregate is **`rust-score`**, not the engine's transitional `aggregate()`. Weights live in
`rust/rankmadar-keyphrase-distribution/src/score.rs` and are relative: the result is a weighted mean over the
*applicable* assessments, so it stays inside 0–100. `not_applicable`, `needs_site`, `unsupported` and
`unavailable` leave both numerator and denominator; a category with nothing applicable reports
`unavailable` instead of a perfect score. A duplicate identifier is counted once, which is how a replaced
legacy check cannot contribute twice (`tests/m7-distribution-scoring.test.mjs`).

SEO weights: keyphraseDistribution 2.0 · title 2.0 · description 1.5 · contentLength 1.5 · h1 1.0 ·
emptyHeadings 0.5 · images 1.0 · links 1.0. Readability: readability 1.0.

The previous version of this file said title/description/contentLength/h1/images/links/readability were
"not scored". That was true of the legacy engine's aggregate and is false of `rust-score`; the column is
corrected here.

## Where the legacy engine still runs

| consumer | legacy engine? | evidence |
|---|---|---|
| API analysis (`POST /websites/:wid/pages/:pid/analysis`) | no by default; `RANKMADAR_LEGACY_ENGINE=1` opt-in for comparison | `m7-independent-runtime` 9/9 (yoastseo blocked and renamed), `m7-distribution-http` 6/6 |
| Editor | no — it renders the API result | browser suite 18/18 |
| CLI `rankmadar analyze` | no — stores `engine: rust-wasm` | `m7-independent-runtime` 9/9 |
| `analyzePage` / `analyzePageAsync` exports | **yes** — documented deprecated entry point | `packages/rankmadar-core/src/index.mjs` |
| `cli/scan.mjs` (`npm run scan`) | **yes** — `require('../engine/entry.js')` | `cli/scan.mjs:23` |
| `cli/collect-strings.mjs`, `cli/premium-probe*.mjs`, `cli/profile*.mjs` | yes — developer tooling | repository source |

`yoastseo@3.7.0` is still a production dependency, so the repository keeps its GPL obligations. Nothing in
this audit removes or re-licenses it.

## What "legacy removed" would require now

1. Move `cli/scan.mjs` (and the developer probes) to `analyzeIndependent`, or delete them.
2. Remove the deprecated `analyzePage` export and the `RANKMADAR_LEGACY_ENGINE=1` branch, then run
   `tests/m7-independent-runtime.test.mjs` with the blocking hook in every consumer, including the batch scan.
3. Drop `yoastseo` from `package.json` and the bundle, and update `NOTICE`/licensing text.

Until those three exist, the third-party engine is still a runtime dependency of some code paths, even
though it is no longer the shipping analysis engine.

## Evidence

```
node tests/m7-independent-runtime.test.mjs   -> ALL 9 INDEPENDENT RUNTIME CHECKS PASSED
node tests/m7-distribution-scoring.test.mjs -> ALL 6 SCORING CHECKS PASSED
node tests/m7-content-assessments.test.mjs  -> ALL 8 CONTENT ASSESSMENT CHECKS PASSED
node tests/m7-keyphrase-group.test.mjs      -> ALL 9 KEYPHRASE GROUP CHECKS PASSED
```

Full per-row detail: `docs/M7-PARITY-AUDIT.md`.

