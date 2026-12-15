# 04_audit/audit.md — independent re-audit of the integrated M7 product after the two blocker fixes

Independent re-audit of `origin/m7-parity` at `da8baef`. The blocked audit in this same file (at
`b8c1c63`) reported two product defects; this run re-tested both with fixtures written from scratch
and then re-ran the whole requirement matrix. No statement below is taken from a commit message, from
CI being green, or from the previous audit's numbers: every number is printed by a command that ran in
a fresh checkout, and where the previous run's number differs from mine the fixture differs too.

## Environment

| item | value |
|---|---|
| OS / shell | Windows 10, `terminal` runs bash (git-bash / MSYS) |
| node / npm | v24.14.0 / 11.9.0 |
| audited commit | `da8baefccce4fae8f3dd94ff8d41a6219c613a46` (`origin/m7-parity`, fresh worktree, never a worker tree) |
| audit worktree | `E:/tmp/wt-aud2`, branch `hermes/aud2`, `git worktree add … origin/m7-parity` |
| pre-fix worktree (before/after) | `E:/tmp/wt-aud2-before`, detached at `b8c1c639c11c00a6d369b11abeceda662f0a4680` — the exact commit the blocked audit examined |
| legacy worktree (requirement 10) | `E:/tmp/wt-before`, detached at `4d524764af89b5f4c62669dc1b3e6ab0ff4fa105`, `node_modules/yoastseo` installed |
| clean install | `npm ci --no-audit --no-fund` → `added 101 packages in 34s`, exit 0 |
| audit fixtures | `E:/tmp/aud2` (own generators in `E:/tmp/aud2/probes`, listed below) |
| Docker / PostgreSQL | Docker CLI 29.4.3 installed, engine **not running**; `net start com.docker.service` → `System error 5 / Access is denied`. PostgreSQL not runnable here — see limitations |
| CI record inspected | `gh run view 49426648419` → `conclusion: success`, `headSha da8baef…`, 5 jobs (observed, not my run) |

### Fixtures (written for this audit, not reused from the fix author or the previous auditor)

| fixture | what it is |
|---|---|
| `E:/tmp/aud2/site-with/p/index.html` | 6 English paragraphs, 240 words, `<html lang="en">`, "PET bottles" once per paragraph (plus title, h1, meta description, meta keywords); 254 visible words |
| `E:/tmp/aud2/site-without/p/index.html` | the byte-identical page with **every** occurrence of "PET bottles" replaced by "clear containers" (0 occurrences anywhere, including title and meta) |
| `E:/tmp/aud2/site-ar/p/index.html` | 6 Arabic paragraphs, 191 words, `<html lang="ar">`, keyphrase "العبوات الزجاجية" once per paragraph |
| `E:/tmp/aud2/site-thr-en` / `site-thr-ar` | **identical** English text, 12 sentences of exactly 22 words each, one file declaring `lang="en"` and one declaring `lang="ar"`. 22 words is long for English (>20) and not long for Arabic (>25), so the pair isolates the threshold decision |
| `E:/tmp/aud2/site-concentrated/p/index.html` | the keyphrase concentrated in paragraph 1 (8 occurrences, 6 of them in one paragraph) |
| `E:/tmp/aud2/mixed/` | four pages declaring `en`, `ar`, nothing, and `de` |

## The two blockers, re-tested

### D1 — `cli/scan.mjs` flattened the page → **fixed, verified**

The old scan path fed `stripToText(contentRoot(html))` to the engine; that function ended with
`.replace(/\s+/g, ' ')`, so `regions()` (which splits on `'\n'`) saw a single region, the
keyphrase-distribution verdict (weight 2.0) came back `not_applicable`, and it silently left both the
numerator and the denominator.

Own reproduction, before and after (`node cli/scan.mjs <dir> --keyword "PET bottles" --locale en --workers 1`):

| fixture | scan @ `b8c1c63` | scan @ `da8baef` | `youst analyze` @ `da8baef` | analysis endpoint @ `da8baef` |
|---|---|---|---|---|
| keyphrase in all 6 paragraphs | **72** · no distribution reported | **79 · `even` · language `en`** | **79** | **79 · `even`** |
| keyphrase removed everywhere | **72** · no distribution reported | **55 · `missing` · language `en`** | **55** | **55 · `missing`** |
| keyphrase concentrated in ¶1 | not run at `b8c1c63` | **63 · `concentrated`** | — | **63 · `concentrated`** |

- At `b8c1c63` the scan reported **72 for a page that never mentions its keyphrase** while its own
  analysis path scored that page **55**: a 17-point inflation, with no distribution problem flagged.
  The two pages were indistinguishable to `npm run scan` (72 vs 72).
- At `da8baef` the scan reports 79 / `even` and 55 / `missing`; the difference between the two pages is
  back (24 points), the direction is right (keyphrase page higher), and three distribution states
  (`even`, `concentrated`, `missing`) now reach the scan report, where before every page was
  `not_applicable`.
- Scan vs the analysis **HTTP endpoint** (`POST /api/v1/websites/:wid/pages/:pid/analysis`, booted from
  `server/m2.mjs`, own probe `probe-endpoint-vs-scan.mjs`): **delta 0** on all three fixtures, same
  distribution state, same word count (254). The gate's tolerance is ±2; measured 0.
  Arabic page: scan 81 / `even`, `youst analyze` 81, endpoint 81 / `even` / `direction rtl` — delta 0.
- The new `stripToText` keeps block boundaries as newlines and only collapses whitespace *inside* a
  line; the scan path now calls `htmlToText`, the same extraction `youst analyze` and the endpoint use,
  so the three shipped paths cannot diverge on the same page. The rebuilt `dist/youst-engine.js` is
  byte-identical to the committed bundle (`npm run build` produces no diff), so the browser bundle
  carries the same extraction.
- Independent check that the new regression test is real: I copied `tests/m7-cli-scan-locale.test.mjs`
  into the `b8c1c63` worktree — it fails **17 / 29**, including `scan and analyze agree on the seo
  score`, `the page without the keyphrase is missing` and `its score is strictly lower…`. On
  `da8baef` it passes 29 / 29 (exit 0). The suite is registered in `test:all` (`test:m7-scan-locale`),
  so the gate can see this defect from now on.

### D2 — the CLI forced Arabic onto English pages → **fixed, verified**

Old behaviour: `init` accepted `--locale` and discarded it, `emptyRecord()` defaulted `locale: 'ar'`,
and `langOf` let the record outrank `<html lang="en">`, so English text was scored with the Arabic
sentence threshold (25 words instead of 20) and got Arabic advice.

Own reproduction, identical English text declaring `lang="en"`, `youst init --locale en` then
`youst analyze`:

| | @ `b8c1c63` | @ `da8baef` |
|---|---|---|
| site locale persisted | `undefined` (flag accepted and dropped) | `"en"` |
| new record locale | `"ar"` (store default) | `null` (sentinel, no guess) |
| reported language | **`ar`** | **`en`** (source `document`) |
| readability | **70** (`ok`) | **40** (`bad`) |
| recommendation text | `"عدة جمل تبدأ بالكلمة نفسها."` | `"Some sentences are long; split them."` |

The 30-point gap is the threshold switch, not cosmetics: on the same 12×22-word text declaring
`lang="ar"` the engine still returns readability **70** with the Arabic recommendation, and declaring
`lang="en"` returns **40** (`node cli/scan.mjs E:/tmp/aud2/site-thr-en|site-thr-ar --workers 1`).
Arabic page end to end: `init --locale ar` + `analyze` → language `ar`, readability 40 (its sentences
exceed 25 words), recommendation `"بعض الجمل طويلة؛ قسّمها."`, seo 81 / `even`.

Precedence now measured in both directions (`youst analyze` prints the value and its source):

```
page says <html lang="en">, site locale en          → en (document)
page says <html lang="ar">, site locale ar          → ar (document)
page says nothing, no --locale                      → ar (site/default)   [mixed/none → ar]
page says en, `youst set --page /p/ --locale ar`     → ar (record-override)
any page, `--locale fr` on init or scan              → exit 2, 'unsupported --locale "fr": the analysis engine implements ar and en'
```

The flag that was silently ignored now either persists or fails loudly; the store no longer invents a
language for a page; and the per-page override still wins when a human sets one.

## Requirement-by-requirement

| # | requirement | command actually run | result | verdict |
|---|---|---|---|---|
| 1 | clean install, no vendor SEO engine, analysis from a fresh process | `npm ci --no-audit --no-fund`; `npm ls yoastseo`; `npm ls yoastseo --all`; `ls node_modules/yoastseo`; lockfile grep; `node E:/tmp/aud2/probes/probe-core.mjs E:/tmp/wt-aud2` | exit 0, `added 101 packages`; both `npm ls` → `(empty)`, exit 1; `No such file or directory`; `0` occurrences of `yoastseo` in `package-lock.json`; probe: `scoring: "rust-score"` on all four documents, `distribution.engine: "rust-wasm"`, seo 79 / readability 40 | passed |
| 2 | no legacy execution: independent runtime suite + own probe with the vendor specifier blocked | `node tests/m7-independent-runtime.test.mjs`; own hook `node --import …/block-vendor.mjs` patching `Module._resolveFilename` (CJS) and registering an ESM `resolve` hook; probe-core and the endpoint probe under that hook; `typeof core.analyzePage` | suite exit 0, `ALL 8 INDEPENDENT RUNTIME CHECKS PASSED`; hook proven first — `cjs: BLOCKED … yoastseo`, `esm: BLOCKED … yoastseo`, `engine: BLOCKED … engine/entry.js` (control without the hook: `ERR_MODULE_NOT_FOUND`); under the hook the library still returns 79 / 40 / `even`, 81 / 40, tiny-doc `null`/`unavailable`, and the HTTP route 79 / 40 / `even` — identical to the unhooked run; `analyzePage` is `undefined` | passed |
| 3 | independent scores, seo and readability separate, honest unavailable state | `node E:/tmp/aud2/probes/probe-core.mjs` (fresh process), endpoint probe | `scoring.source: "rust-score"` on library and HTTP; separate counted sets — seo `[keyphrase:PET bottles, title, description, contentLength, h1, emptyHeadings]`, readability `[readability]`; 5-word document → `readability: null`, `state: "unavailable"` (no fake 100) with seo 48 from rows that really applied; Arabic 191-word page → distribution applicable, `even` 94, seo 81 | passed |
| 4 | keyphrase lifecycle persistence on JSON and SQLite | `node tests/m7-keyphrase-persistence.test.mjs` | exit 0, `ALL 18 KEYPHRASE PERSISTENCE CHECKS PASSED` (9 JSON + 9 SQLite: create/save synonyms, normalised read, stored-list analysis, request wins, limits, revision keeps, rollback restores, restart, single-keyphrase records) | passed (JSON + SQLite). PostgreSQL **not run locally** — see limitations |
| 5 | Arabic and English: analysis + editor in both directions | `npx playwright test` (EN editor and AR editor projects); endpoint probe with `lang=ar` | `18 passed (27.9s)` exit 0; the spec asserts `getComputedStyle(document.body).direction === rtl/ltr` per language; the analysis returns `direction: "rtl"` for AR and `"ltr"` for EN; scan, `youst analyze` and the endpoint agree on both languages (79/40 EN, 81/40 AR) | passed |
| 6 | browser suite 18 + M4 suites | `npx playwright test`; `node tests/m4-editor-analysis.test.mjs`; `node tests/m4-editor-http.test.mjs` | `18 passed (27.9s)`; `ALL 10 EDITOR ANALYSIS CHECKS PASSED`; `ALL 11 EDITOR HTTP CHECKS PASSED` | passed |
| 7 | packaged product: tarball installed outside the repo, WASM ships, no compiler | `npm pack --pack-destination E:/tmp/aud2/pack ./packages/youst-core`; `tar -tzf`; `npm install …/youst-core-1.0.0.tgz --omit=dev` in `E:/tmp/aud2/pkg-app`; `env -i PATH="/c/Program Files/nodejs" node probe.mjs` | tarball 130 536 B, contains `package/wasm/youst_keyphrase_distribution.wasm` (1 wasm entry); install adds 1 package, `npm ls yoastseo` → `(empty)`; probe prints `cargo NOT ON PATH`, `rustc NOT ON PATH`, `engine rust-wasm`, `scoring rust-score`, seo 79 / readability 40 / `even` — identical to the in-repo run | passed |
| 8 | security / isolation suites | `node tests/m2-security.test.mjs`; `node tests/m2-auth.test.mjs`; `node tests/m6-row18.test.mjs`; `node tests/m2-api-contract.test.mjs` | `ALL 26 CHECKS PASSED`; `ALL 18 CHECKS PASSED`; `ALL 10 DENY-BY-DEFAULT CHECKS PASSED`; `ALL 3 CHECKS PASSED · routes 48 · documented 48` | passed |
| 9 | full mandatory regression (42 scripts) | `npm run test:all` | exit **0**; 43 npm banners (42 scripts + `test:all` itself), every suite printed its own summary, e.g. `ALL 57`, `ALL 43`, `ALL 29`, `ALL 26`, `ALL 22`, `ALL 18`, `ALL 15 INSTALLER`, `ALL 11 EDITOR HTTP`, `ALL 8 INDEPENDENT RUNTIME`, `ALL 6 PACKAGED INSTALLATION`, `ALL 3 · routes 48 · documented 48`; no `FAIL`/`npm error`/`ELIFECYCLE` line in the log | passed |
| 10 | score comparison before/after cutover | `node E:/tmp/aud2/probes/probe-compare.mjs` against `E:/tmp/wt-before` (4d52476, legacy `analyzePage` + vendor engine) and `E:/tmp/wt-aud2` (da8baef) on the identical page | legacy: seo **67**, readability **78** (20 SEO rows / 7 readability rows). rust-score: seo **79**, readability **40** (`even` 100, 6 applicable SEO assessments / 1 readability). The independent numbers are **identical at 4d52476 and da8baef**, so the two fixes moved no engine score — see the explanation section | passed with explanation |
| + | CI record for this commit (observed, not my run) | `gh run view 49426648419 --json conclusion,headSha,jobs` | `conclusion: success`, `headSha da8baef…`, 5 jobs, all success: `browser acceptance (keyphrase distribution)`, `real postgres` (incl. the step "keyphrase persistence against real postgres"), `unit + integration (node 24)`, `unit + integration (node 22)`, `security hygiene` | observed |

## Non-blocking limitations

1. **PostgreSQL was not run locally.** Docker CLI 29.4.3 is installed but the engine is not running
   (`npipe:////./pipe/dockerDesktopLinuxEngine` missing) and `net start com.docker.service` is refused
   without elevation (`System error 5`). So `verify:pg`, `m2-postgres-http`, `m2-tenant-http`,
   `m2-two-server`, `m2-resilience`, `m2-mail-http`, `m2-mfa-http`, `m3-plugin-pg`, `m3-install-pg`,
   `m5-apply-pg`, `m6-row18-pg`, the PostgreSQL mode of `m7-keyphrase-persistence` and
   `tests/browser/pg-persistence.spec.mjs` are **not verified locally**. The `real postgres` job in run
   49426648419 is green and I read that record with `gh run view` (its step 10 is exactly the keyphrase
   persistence run), but I did not reproduce it. Requirement 4 is passed for JSON + SQLite only.
2. **`cli/scan.mjs` labels an unsupported declared language as itself while scoring it as English.**
   `langFor` returns whatever the page declared; for `mixed/de/page.html` the scan row says `de` although
   the engine only implements `ar`/`en` (`ar(lang)` is false, so English thresholds and English advice
   are applied). `youst analyze` handles the same page differently and more honestly: `language: 'en'` +
   `languageDeclared: 'de'` (the `SUPPORTED_LANGUAGES` gate in `packages/youst-cli/src/index.mjs`). No
   score differs; the two commands disagree about the label. Related: the HTTP endpoint coerces any
   non-`en` `lang` to `ar` (`server/api-v1.mjs:677`), so an API client sending `lang: "de"` gets Arabic
   thresholds. Unreachable from the shipped editor UI, which only sends `en` or `ar`.
3. **A page that declares no language is still scored with Arabic thresholds** (`mixed/none/page.html`
   → `ar`). That is the documented last resort, the value is now printed in the scan's `language`
   column, and `--locale en` fixes it — but a lang-less English site scanned without the flag is
   analysed with the wrong thresholds, and the fix deliberately did not change that.
4. **`tests/m7-wasm.test.mjs` exits 3** — it looks for a `cargo` target directory that a clean checkout
   does not have (`SKIPPED — the wasm artifact is not built`). The shipped artifact itself is exercised
   (requirement 7 and the independent-runtime suite); the suite is not runnable here.
5. **Nine M7 suites sit outside `test:all`/CI** (`m7-distribution-integration`, `m7-content-assessments`,
   `m7-keyphrase-group`, `m7-transport`, `m7-distribution-http`, `m7-distribution-scoring`,
   `m7-distribution-package`, `m7-keyphrase-persistence`, `m7-wasm`). I ran the first eight by hand —
   all exit 0 (`ALL 6 INTEGRATION`, `ALL 8 CONTENT ASSESSMENT`, `ALL 9 KEYPHRASE GROUP`,
   `ALL 10 TRANSPORT`, `ALL 6 DISTRIBUTION HTTP`, `ALL 7 SCORING`, `ALL 5 PACKAGED ARTIFACT`) — and
   `m7-wasm` exits 3 as above. A future regression in them would not fail the gate. The suite this fix
   *did* add (`m7-scan-locale`, 29 checks) is inside `test:all`.
6. **Documentation still contradicts the shipped code**, and the fix did not touch it (the blocked
   audit's item 3 is still open): `docs/ASSESSMENT-OWNERSHIP.md:47-54` still says `yoastseo@3.7.0` is a
   production dependency, `analyzePage` is exported, `cli/scan.mjs` requires `engine/entry.js` and
   `YOUST_LEGACY_ENGINE=1` still selects a legacy path — all false at `da8baef` (the engine is gone, the
   export is `undefined`, `engine/entry.js` does not exist). `docs/M7-PARITY-AUDIT.md` is still headed
   "HEAD `4d52476`" and quotes `m7-independent-runtime` 9 checks (actual 8) and
   `m7-distribution-scoring` 6 (actual 7). One code comment carries the same drift: `cli/scan.mjs:102`
   cites "the audit's D1: 77 on the scan, 43 via the analysis path", where the audit's numbers were
   77 vs 59 (and 70 vs 53 in its table).
7. **The HTTP `checks` rows still drop their provenance**: `packChecks` (`server/api-v1.mjs:690`) keeps
   only `id/score/rating/hasScore/text`, so `source`/`state` are `null` per row. `scoring.source` and
   `scores.*.source` are correct; only the per-check `source` is missing from the wire shape.
8. **`titleWidth` is `null` outside a browser** (`packages/youst-core/src/lib/independent-analysis.mjs:142`,
   documented in `docs/limits.md:139`); the assessment is not in the rust-score table at all.
9. **A 5-word document still returns a seo score of 48** (contentLength bad, title/description missing,
   emptyHeadings good). That is honest per the documented weights rather than a fake pass, but a caller
   that reads only `scores.seo` gets a number for a page with almost no content; readability is the
   category that reports `unavailable`.
10. **A tracked Python bytecode file churns the worktree**:
    `docs/snippets/__pycache__/youst_overrides.cpython-314.pyc` is committed and changes on every
    `test:py` run (5028 → 5030 bytes). Hygiene only.

## Requirement 10 — the before/after score difference, explained

Measured on one identical page (my `site-with`: English, keyphrase "PET bottles", 6 paragraphs, title +
meta description), `probe-compare.mjs` against both checkouts:

| runtime | seo | readability | note |
|---|---|---|---|
| legacy `analyzePage` @ 4d52476 | **67** | **78** | 20 SEO rows / 7 readability rows; vendor `yoastseo` installed |
| `analyzeIndependent` @ 4d52476 | 79 | 40 | distribution `even` 100, 6 applicable SEO assessments |
| `analyzeIndependent` @ da8baef | 79 | 40 | byte-identical to the row above — the two fixes changed no independent number |

- **seo 67 → 79:** the legacy figure is an unweighted mean over 20 checks, each scored 0–9 and clamped;
  the independent figure is the documented weighted mean over the *applicable* assessments
  (`keyphraseDistribution 2.0 · title 2.0 · description 1.5 · contentLength 1.5 · h1 1.0 ·
  emptyHeadings 0.5`, `rust/…/src/score.rs`). Rows that are `needs_site` (images, links, siteWideChecks)
  leave the denominator instead of scoring low in a flat mean — that is the direction of the +12.
  Documented in `docs/M7-PARITY-AUDIT.md` rows 1 and 3 and in `docs/ASSESSMENT-OWNERSHIP.md`
  ("Scoring": not per-check vendor weights, no check-for-check equivalence).
- **readability 78 → 40:** the legacy figure averages six vendor readability checks, most of them `good`
  here. The independent engine scores readability from **one** row — long-sentence ratio against YOUST's
  own thresholds — and my page's six 40-word sentences are all long under the English threshold. Both
  engines agree on the direction: the legacy `textSentenceLength` check was itself `bad`. The metric set
  is documented as deliberately different (`docs/M7-PARITY-AUDIT.md` row 2).
- **No unexplained difference remains**, and the fixes did not buy their green numbers by moving an
  engine score: the independent numbers at `4d52476` and at `da8baef` are the same 79 / 40. What changed
  is which text is fed to the engine and which language is applied.

## What this audit did not verify

- PostgreSQL, Mailpit/SMTP and MFA-over-HTTP behaviour (the Docker engine cannot be started without
  elevation here); the CI record was inspected, not reproduced.
- The `pg-persistence` Playwright project (needs `YOUST_PG_URL`).
- Live Search Console / PageSpeed integrations — no credentials exist in this environment.
- A live WordPress or CMS host.
- The workflow gate script named in `04_audit/CONTEXT.md` (`node <skill>/scripts/workflow.mjs check
  --phase 4`): no such script exists in this profile or in the repository, so `check.md` could not be
  produced here. This file is the deliverable.

## Verdict

Both blockers were re-tested on my own fixtures and both are fixed. `cli/scan.mjs` now analyses the
same extraction the rest of the product uses, so its `seoScore` and distribution state match
`youst analyze` and the HTTP endpoint exactly (delta 0 on four pages, three distribution states), and
the page without its keyphrase now sorts below the page with it (55 vs 79, where both read 72 before).
The CLI no longer imposes a language: `init --locale en` persists, `<html lang>` decides per page, an
explicit override still wins, and an unimplementable flag exits 2 instead of being discarded — measured
end to end as readability 70 + Arabic advice at `b8c1c63` against 40 + English advice at `da8baef` on
the same text. Every mandatory requirement in the matrix passes in this checkout, and the commit's CI
run 49426648419 is green with five jobs (recorded as observed, not as my own run). The remaining items
above are limitations, not defects in the two fixes: PostgreSQL is unverifiable in this environment, the
docs are stale, and scan/analyze label an unsupported declared language differently.

```
verdict: clean
- npm ci --no-audit --no-fund                     → exit 0 (101 packages, no yoastseo anywhere)
- node cli/scan.mjs site-with  --keyword "PET bottles" --locale en → 79 · even · en   (was 72 · no verdict)
- node cli/scan.mjs site-without --keyword "PET bottles" --locale en → 55 · missing · en (was 72)
- node cli/scan.mjs site-concentrated --keyword "PET bottles"      → 63 · concentrated
- youst init --locale en && youst analyze (English page)           → language en · readability 40 · English advice (was ar · 70 · Arabic advice)
- youst init --locale ar && youst analyze (Arabic page)            → language ar · readability 40 · Arabic advice
- youst init --locale fr                                           → exit 2, fails loudly (was accepted and ignored)
- analysis endpoint vs scan on the same page                       → delta 0, same distribution state
- node tests/m7-independent-runtime.test.mjs                       → exit 0 (ALL 8)
- node tests/m7-keyphrase-persistence.test.mjs                     → exit 0 (ALL 18: 9 JSON + 9 SQLite)
- node tests/m7-cli-scan-locale.test.mjs                           → exit 0 (ALL 29; 17/29 fail at b8c1c63)
- node tests/m2-security.test.mjs                                  → exit 0 (ALL 26)
- node tests/m2-auth.test.mjs                                      → exit 0 (ALL 18)
- node tests/m6-row18.test.mjs                                     → exit 0 (ALL 10 DENY-BY-DEFAULT)
- node tests/m2-api-contract.test.mjs                              → exit 0 (ALL 3 · routes 48 · documented 48)
- node tests/m4-editor-analysis.test.mjs                           → exit 0 (ALL 10)
- node tests/m4-editor-http.test.mjs                               → exit 0 (ALL 11)
- npx playwright test                                              → exit 0 (18 passed)
- npm run test:all                                                 → exit 0 (42 scripts)
- npm pack + install outside the repo + analyse with no toolchain   → exit 0 (wasm shipped, no compiler needed)
```
