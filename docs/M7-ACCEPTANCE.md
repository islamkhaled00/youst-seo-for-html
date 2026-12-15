# M7 ACCEPTANCE — independent engine, scoring, parity

> Branch `m7-parity` · base commit `75dac9d` · worktree `E:/tmp/wt-s19cd` (Windows 10, Node **v24.14.0**).
> Every number below comes from a command executed in that worktree or from the CI run cited next to it.
> Where something is implemented but not verified here, it says so — M7 is **not** a full-Yoast-parity claim.

**Base-state CI evidence:** [run 49562102560](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49562102560)
— `m7-parity` @ `75dac9d`, **7 of 7 jobs `success`** (`rust component`, `security hygiene`, `unit + integration (node 22)`,
`unit + integration (node 24)`, `real postgres`, `github app`, `browser acceptance`).

**This branch's CI evidence:** [run 49577546594](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49577546594)
— `hermes/s19-security-docs` @ `fa2d8be` (the commit that introduced this document), **7 of 7 jobs `success`**, including
`npm run test:all` on node 22 and 24, `real postgres` (39 steps) and `node scripts/parity-stats.mjs --check`.

## 1. Acceptance status — what M7 actually delivers

| Area | Status | Evidence |
|---|---|---|
| One analysis path, no vendor engine | **implemented + verified** | `yoastseo` absent from `package.json`, `package-lock.json` and `node_modules`; `node tests/m7-independent-runtime.test.mjs` → `ALL 8 INDEPENDENT RUNTIME CHECKS PASSED` |
| Content/SEO/readability assessments (AR + EN) | **implemented + verified** | `node tests/m7-content-assessments.test.mjs` → `ALL 8 CONTENT ASSESSMENT CHECKS PASSED` |
| Overall score + per-assessment verdicts | **implemented + verified** | `node tests/m7-distribution-scoring.test.mjs` → `ALL 7 SCORING CHECKS PASSED` |
| Keyphrase groups / synonyms / related | **implemented + verified** | `node tests/m7-keyphrase-group.test.mjs` → `ALL 9 KEYPHRASE GROUP CHECKS PASSED` |
| Content intelligence (sentences, n-grams, topics) | **implemented + partial** | library verified (`ALL 43 CHECKS PASSED`), but no UI/API consumer — parity row 61 stays 🟡 |
| Technical SEO checks (28) | **implemented + verified** | `node tests/m7-seo-technical.test.mjs` → `ALL 28 CHECKS PASSED` |
| Locale/RTL + title width | **implemented + verified** | `node tests/m7-locale-handling.test.mjs` → `ALL 18 M7 LOCALE / TITLE-WIDTH / SOURCE CHECKS PASSED` |
| Transport (HTTP surface of the engine) | **implemented + verified** | `node tests/m7-transport.test.mjs` → `ALL 10 TRANSPORT CHECKS PASSED` |
| CLI scan honours locale | **implemented + verified** | `node tests/m7-cli-scan-locale.test.mjs` → `ALL 29 CHECKS PASSED` |
| Distribution in HTTP responses | **implemented + verified** | `node tests/m7-distribution-http.test.mjs` → `ALL 6 DISTRIBUTION HTTP CHECKS PASSED` |
| Distribution integration | **implemented + verified** | `node tests/m7-distribution-integration.test.mjs` → `ALL 6 INTEGRATION CHECKS PASSED` |
| Packaged (tarball) distribution | **implemented + verified** | `node tests/m7-distribution-package.test.mjs` → `ALL 5 PACKAGED ARTIFACT CHECKS PASSED` |
| CI inventory of M7 suites | **implemented + verified** | `node tests/m7-ci-inventory.test.mjs` → `ALL 51 M7 CI INVENTORY CHECKS PASSED` (parses `package.json` + `ci.yml`, mutation-checked) |
| Keyphrase persistence on PostgreSQL | **implemented, CI-verified** | `real postgres` job step *keyphrase persistence against real postgres* `success` in run 49562102560; not runnable here (no local PostgreSQL) |
| Editor path on PostgreSQL in a real browser | **unverified here** | parity row 63 ❓ — CI `real postgres` step *browser acceptance on real postgres* is `success`, but this session did not execute it |
| Google Search Console / PSI / CrUX rows | **externally blocked** | rows 32/33/34 ❓ — no credentials exist (see `docs/EXTERNAL-CREDENTIALS.md`) |
| Full Yoast parity | **not claimed** | 18 of 55 in-scope rows are 🟡 partial; see §2 |

## 2. Parity — verified with the checker, not by reading the table

```
$ node scripts/parity-stats.mjs --check
parity statistics consistent: {"total":{"ok":33,"partial":18,"missing":0,"unverified":4},
 "yoast":{"ok":15,"partial":10,"missing":0,"unverified":3},
 "platform":{"ok":2,"partial":1,"missing":0,"unverified":0},
 "infra":{"ok":16,"partial":7,"missing":0,"unverified":1}}
```

The checker parses `docs/PARITY.md` (numeric rows only, so the deferred M8–M11 table is excluded by construction)
and is also a CI step (`unit + integration (node 24)` step 21, `success` in run 49562102560).

**55 in-scope rows · 33 ✅ implemented+verified · 18 🟡 implemented+partial · 0 ❌ missing · 4 ❓ unverified.**

The four ❓ rows, named so they cannot hide in an aggregate:

| Row | Capability | Why unverified |
|---|---|---|
| 32 | Google Search Console | no service-account credential in this environment |
| 33 | PageSpeed / CrUX | no API key |
| 34 | Core Web Vitals field data | depends on row 33 |
| 63 | editor path on PostgreSQL in a real browser | needs a database + Chromium run (CI has it; this worktree does not) |

The eighteen 🟡 rows are: 10 SERP preview, 11 social previews, 13 hreflang, 14 breadcrumbs, 15 JSON-LD type
coverage (no Product/Event), 24 real crawl (status/301/TTFB), 26 404 detection, 27 internal-link suggestions,
28 link counting, 36 exportable reports, 39 headless CMS/DB, 40 adapter breadth, 45 SSRF/XSS/upload hardening,
47 background workers, 49 multi-site dashboard, 56 PostgreSQL adapter, 57 auth UI, 61 content intelligence.

### 2.1 Two corrections made to the matrix in this session

1. **Milestone assignment.** The deferred table assigned *IndexNow* to M8 (row `M8-35`) and the *GitHub App* to M9
   (row `M9-48`). That is inverted relative to the actual milestones: the GitHub App is **M8** (`packages/youst-github`,
   `tests/m8-github-app.test.mjs`, CI job `github app`) and IndexNow is **M10** (`packages/youst-integrations/src/indexnow.mjs`,
   `tests/m10-integrations.test.mjs`). Corrected in `docs/PARITY.md`; the counts are unchanged by the fix.
2. **Evidence strings that had drifted from the suites.** Rows 60, 51/52/53 and 3 quoted check counts that no longer
   match the executed suites (`m7-independent-runtime` is 8, not 9; `m7-distribution-scoring` is 7, not 6). The
   changed numbers are in the matrix now; the statuses were not affected.

## 3. The independent engine — what "independent" means here

* `npm ls yoastseo` → `(empty)`, exit 1. The vendor engine is **not** a dependency, not in the lockfile, not on disk.
* `server/api-v1.mjs` has one analysis path (`analyzeIndependent`, Rust → wasm32), with no legacy branch and no
  `YOUST_LEGACY_ENGINE` switch. `analyzePage`/`loadLegacyEngine` were deleted from `@youst/core`.
* `tests/m7-independent-runtime.test.mjs` asserts the package is unlisted, uninstalled and unimported, that the API
  returns real values when the spec is blocked, and that setting the old env var changes nothing.
* The Rust component is built and checked separately (`cargo fmt --check`, `clippy -D warnings`, `cargo test`,
  `wasm32-unknown-unknown` release) — CI job `rust component`, `success`.
* **Not accepted:** byte-identical wasm output across platforms. The committed artifact is reproducible on the same
  toolchain/platform; the Linux build of the same source differs. The accepted claim is ABI parity plus the boundary
  suite passing against both the fresh build and the shipped artifact.

## 4. Scoring — traceable, not a black box

The score is a weighted mean of the executed assessment rows (`engine/rust/.../score.rs`), with the same
good/ok/bad verdicts the editor renders. `node tests/m7-distribution-scoring.test.mjs` (7 checks) asserts the weights,
that a distribution penalty is applied exactly once, and that a `needs_site` row is excluded from the denominator
instead of being counted as a failure. `node tests/m7-content-intel-integration.test.mjs` (23 checks) asserts the
join between the analyser and the stored page record.

## 5. How to reproduce this section

```bash
npm ci
node scripts/parity-stats.mjs --check
node tests/m7-independent-runtime.test.mjs
node tests/m7-content-assessments.test.mjs
node tests/m7-distribution-scoring.test.mjs
node tests/m7-keyphrase-group.test.mjs
node tests/m7-seo-technical.test.mjs
node tests/m7-locale-handling.test.mjs
node tests/m7-transport.test.mjs
node tests/m7-cli-scan-locale.test.mjs
node tests/m7-ci-inventory.test.mjs
# needs PostgreSQL (CI: `real postgres` job):
node tests/m7-keyphrase-persistence.test.mjs
```

## 6. Not accepted (no executed evidence in this session)

| Claim | Why not |
|---|---|
| "full Yoast parity" | 18/55 rows are partial (list in §2), and 4 have no verification at all |
| live GSC / PSI / CrUX rows | no credentials; `needs_credentials` is the only demonstrated state |
| editor-on-PostgreSQL browser run | not executed here; CI proves it, this session did not re-run it |
| cross-platform reproducible wasm bytes | measured false — see §3 |
| content intelligence reaching the user | the library is verified, no consumer exists (row 61 stays 🟡) |
