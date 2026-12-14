# 04_audit/audit.md — independent audit of the integrated M7 product

Independent audit of `origin/m7-parity` at `b8c1c63`. The auditor did not write this code. Every
statement below comes from a command that was executed in a fresh checkout; nothing is inferred from
CI being green, and nothing is taken from a commit message.

## Environment

| item | value |
|---|---|
| OS / shell | Windows 10, `terminal` runs bash (git-bash / MSYS) |
| node / npm | v24.14.0 / 11.9.0 |
| audited commit | `b8c1c639c11c00a6d369b11abeceda662f0a4680` (`origin/m7-parity`, not a worker tree) |
| audit worktree | `E:/tmp/wt-aud`, branch `hermes/aud`, created with `git worktree add … origin/m7-parity` |
| baseline worktree (req. 10) | `E:/tmp/wt-before`, detached at `4d524764af89b5f4c62669dc1b3e6ab0ff4fa105` (the commit immediately before the vendor engine was removed) |
| clean install | `npm ci --no-audit --no-fund` → `added 101 packages in 42s`, exit 0 |
| CI record inspected | `gh run view 49416883094` → `conclusion: success`, `headSha b8c1c63…`, 5 jobs, incl. `real postgres` |

## Requirement-by-requirement

| # | requirement | command actually run | result | verdict |
|---|---|---|---|---|
| 1 | clean install, no vendor SEO engine, analysis from a fresh process | `npm ci --no-audit --no-fund`; `npm ls yoastseo`; `npm ls yoastseo --all`; `ls node_modules/yoastseo`; `grep -c yoastseo package-lock.json`; `node E:/tmp/aud/probe-core.mjs` (own probe, fresh process) | exit 0, 101 packages; `(empty)`, exit 1; no such path; `0`; probe returned `engine rust-wasm`, `source rust-score`, seo 71 / readability 40 | passed |
| 2 | no legacy execution: independent runtime suite + own probe with the vendor specifier blocked | `node tests/m7-independent-runtime.test.mjs`; own hook `node --import file:///E:/tmp/aud/block-vendor.mjs …` (CJS+ESM refusal proved first); own API probe under the same hook | suite exit 0, all 8 checks; my hook: `{"cjs":"BLOCKED ERR_MODULE_NOT_FOUND","esm":"BLOCKED …"}`; library analysis still returned seo 71 / readability 40 and the HTTP route 62/40 (EN) and 62/90 (AR), identical to the unhooked run; `analyzePage` export is `undefined` | passed |
| 3 | independent scores, seo/readability separate, honest unavailable state | `node E:/tmp/aud/probe-core.mjs`, `node E:/tmp/aud/probe-api.mjs`, `node E:/tmp/aud/probe-ar-long.mjs` | `scoring.source === 'rust-score'` on library and HTTP; separate `counted` sets (seo: keyphraseDistribution/title/description/contentLength/h1/emptyHeadings; readability: readability); 5-word document → readability `score: null`, `state: 'unavailable'` (no fake 100), seo 20 from assessments that really applied; 226-word Arabic document → distribution applicable, `even`, 100 | passed |
| 4 | keyphrase lifecycle persistence on JSON and SQLite | `node tests/m7-keyphrase-persistence.test.mjs` | exit 0, `ALL 18 CHECKS PASSED` (9 JSON + 9 SQLite: create/save synonyms, normalised read, stored-list analysis, request wins, limits, revision keeps, rollback restores, restart, single-keyphrase records) | passed (JSON + SQLite). PostgreSQL **not run locally** — see limitations |
| 5 | Arabic and English: analysis + editor in both directions | `npx playwright test` (EN editor and AR editor projects); `node E:/tmp/aud/probe-ar-long.mjs` | 18 passed; spec asserts `getComputedStyle(document.body).direction === rtl/ltr` per language; AR distribution `even` with RTL recommendation text; the analysis reports `direction: rtl` for AR and `ltr` for EN | passed |
| 6 | browser suite 18 + M4 suites | `npx playwright test`; `node tests/m4-editor-analysis.test.mjs`; `node tests/m4-editor-http.test.mjs` | `18 passed (28.3s)` exit 0; M4 analysis `ALL 10`, M4 HTTP `ALL 11` | passed |
| 7 | packaged product: tarball installed outside the repo, WASM ships, no compiler | `npm pack --pack-destination E:/tmp/aud/pack ./packages/youst-core`; `tar -tzf`; `npm install …/youst-core-1.0.0.tgz --omit=dev` in `E:/tmp/pkg-app`; `env -i PATH="/c/Program Files/nodejs" node probe.mjs` | tarball 130 040 B contains `package/wasm/youst_keyphrase_distribution.wasm`; install adds 1 package, `npm ls yoastseo` empty; probe prints `rustc NOT ON PATH`, `cargo NOT ON PATH`, still `engine rust-wasm`, seo 72 / readability 40, byte-identical to the run with the toolchain on PATH | passed |
| 8 | security / isolation suites | `node tests/m2-security.test.mjs`; `node tests/m2-auth.test.mjs`; `node tests/m6-row18.test.mjs`; `node tests/m2-api-contract.test.mjs` | `ALL 26`; `ALL 18`; `ALL 10 DENY-BY-DEFAULT`; `ALL 3 · routes 48 · documented 48` | passed |
| 9 | full mandatory regression (42 scripts) | `npm run test:all` | exit **0**; 42 npm invocations (build + 41 suites), every suite printed its own summary, e.g. `ALL 57`, `ALL 29`, `ALL 22`, `ALL 18`, `ALL 5`, `ALL 26`, `ALL 3 · routes 48 · documented 48`, `ALL 15 INSTALLER`, `ALL 6 PACKAGED INSTALLATION`, `ALL 8 INDEPENDENT RUNTIME`, `ALL 43` | passed |
| 10 | score comparison before/after cutover | same probe (`E:/tmp/aud/probe-compare.mjs`) run against `E:/tmp/wt-before` (4d52476, legacy `analyzePage` + vendor engine installed) and `E:/tmp/wt-aud` (b8c1c63) on the identical page | legacy: seo **65**, readability **78** (`seoEngine 49`, `readabilityEngine 60`, 20 SEO rows / 7 readability rows). rust-score: seo **72**, readability **40** (6 applicable assessments, distribution `even` 78). The independent numbers are identical at 4d52476 and b8c1c63, so the cutover itself moved nothing — see the explanation section | passed with explanation |

## Blocking findings

### D1 — `npm run scan` never applies the keyphrase-distribution assessment, and therefore reports wrong SEO scores

`cli/scan.mjs:78` feeds the analyser `stripToText(contentRoot(html))`. `stripToText`
(`packages/youst-core/src/engine/html.js:12`) ends with `.replace(/\s+/g, ' ')`, which destroys every
newline. `regions()` in `rust/keyphrase-distribution-rs/src/lib.rs:193` splits the document on `'\n'`,
so a flattened page is **one** region and `assess()` returns `not_applicable` because `total < 2`
(`lib.rs:221`). `keyphraseDistribution` carries weight 2.0 in `rust/…/src/score.rs`, and it is silently
dropped from both numerator and denominator. `youst analyze` (`packages/youst-cli/src/index.mjs:141`)
uses `htmlToText`, which keeps one `\n` per block element, so the same page is scored differently by
two shipped commands.

Reproduction (own fixture, `E:/tmp/aud/site/p/index.html`, keyphrase in `<meta name="keywords">`):

```
cd E:/tmp/wt-aud
node E:/tmp/aud/probe-extraction.mjs     # same page, both extractions
node E:/tmp/aud/probe-scan-delta.mjs     # three fixtures, scan text vs analyze text
node E:/tmp/aud/probe-scan-vs-cli.mjs    # cli/scan.mjs vs youst analyze, same page
```

End to end through the real CLIs on a page that never mentions its keyphrase
(`E:/tmp/aud/site2/p/index.html`, 8 English paragraphs, `--keyword "PET bottles"`):

```
node cli/scan.mjs E:/tmp/aud/site2 --out E:/tmp/aud/scan-out2 --keyword "PET bottles" --locale en --workers 1
  → row: { "seoScore": 77, "readabilityScore": 40, "words": 258, "problems": ["keyphrase:PET bottles","h1","readability"] }
same page, same keyphrase, through the analysis path (htmlToText):
  → seo 59, readability 40, distribution "missing"/0, 9 regions
```

`npm run scan` reports **77** where the product's own analysis says **59** (18 points high) and never
reports the `missing` distribution verdict at all.

Same-page comparison of the two extractions (`node E:/tmp/aud/probe-extraction.mjs`):

```
consumer = stripToText(contentRoot(html)) [cli/scan.mjs]: newlines 0, seo 77, distribution not_applicable, regions 1
consumer = htmlToText(html)              [youst analyze]: newlines 8, seo 77, distribution even/78, regions 9
```

Fixtures where the verdict is not `even` (the score gap becomes real, `probe-scan-delta.mjs`):

| fixture | scan path (stripToText) | analyze path (htmlToText) | delta |
|---|---|---|---|
| keyphrase spread over 8 paragraphs | seo 70, `not_applicable`, 1 region | seo 77, `even` 100, 8 regions | −7 |
| keyphrase concentrated in paragraph 1 | seo 70, `not_applicable` | seo 61, `concentrated` 35 | +9 |
| **keyphrase absent from the page** | **seo 70, `not_applicable`** | **seo 53, `missing` 0** | **+17** |

The last row is the material one: a page that never mentions its keyphrase is reported as a 70 with no
distribution problem at all. No suite covers this — `tests/scan.test.mjs` (5 checks) only asserts
serial/parallel agreement, so the defect passes the gate.

### D2 — the CLI analyses English pages with Arabic thresholds; `init --locale` is accepted and ignored

`packages/youst-cli/src/index.mjs:94` (`langOf`) lets the **record** locale win over the document:
`init` writes no locale, `packages/youst-store/src/schema.mjs:69` defaults every record to
`locale: 'ar'`, so `langOf` returns `'ar'` for a page whose markup says `<html lang="en">`. `init`
never reads a `--locale` flag (`index.mjs:271-282`), so the flag is a silent no-op. The engine then
uses the Arabic readability thresholds (`max_sentence = 25` for `ar`, 20 for `en`,
`rust/…/src/content.rs:421`) and returns Arabic recommendation text on an English site.

Reproduction:

```
cd E:/tmp/wt-aud
node -e "import('file:///E:/tmp/wt-aud/packages/youst-cli/src/index.mjs').then(async m=>{
  const fs=require('fs'); fs.rmSync('E:/tmp/aud/store-x',{recursive:true,force:true});
  await m.main(['init','--site','E:/tmp/aud/site','--store','E:/tmp/aud/store-x','--base','https://cli.test','--locale','en']);
  const d=JSON.parse(fs.readFileSync('E:/tmp/aud/store-x/youst-seo.json','utf8'));
  console.log(JSON.stringify(Object.values(d.pages)[0].locale)); })"
→ "ar"                       # --locale en accepted, silently ignored
```

End to end on the English fixture page (`<html lang="en">`, 8 English paragraphs):

```
youst init && youst analyze      → language 'ar', scores { "seo": 77, "readability": 70 }
                                   readability detail: 9 sentences · avg 21.7 words · 1 long
                                   recommendation: "بعض الجمل طويلة؛ قسّمها."
youst set --page /p/ --locale en && youst analyze
                                 → language 'en', scores { "seo": 77, "readability": 40 }
                                   readability detail: 9 sentences · avg 21.7 words · 8 long
                                   recommendation: "Some sentences are long; split them."
```

Same page, same engine, 30 readability points of difference, and the per-page workaround
(`set --locale en`) is undocumented as a required step. Bulk CLI analysis of an English site is
therefore wrong by default, and the Arabic recommendation text leaks into an English report.

## Non-blocking limitations

1. **PostgreSQL was not run locally** (no Docker/server in this environment). The CI job `real postgres`
   in run 49416883094 is green and I inspected that record with `gh run view`, but I did not reproduce
   it: `verify:pg`, `m2-postgres-http`, `m2-tenant-http`, `m2-two-server`, `m2-resilience`,
   `m2-mail-http`, `m2-mfa-http`, `m3-plugin-pg`, `m3-install-pg`, `m5-apply-pg`, `m6-row18-pg`,
   `m7-keyphrase-persistence` (PG mode) and `tests/browser/pg-persistence.spec.mjs` are **not verified
   locally**. Requirement 4 is passed for JSON + SQLite only.
2. **`tests/m7-wasm.test.mjs` exits 3** — it looks for a `cargo` target directory that does not exist in
   a clean checkout (`SKIPPED — the wasm artifact is not built`). The shipped artifact is still exercised
   (requirement 7 and the independent runtime suite); the suite itself is not runnable here. A toolchain
   happens to exist on this machine (`cargo 1.100.1`), so the artifact question was settled by installing
   the tarball into a temp dir and stripping the toolchain from `PATH`.
3. **Eight M7 suites are outside `test:all`/CI** (`m7-content-assessments`, `m7-keyphrase-group`,
   `m7-transport`, `m7-distribution-http`, `m7-distribution-integration`, `m7-distribution-package`,
   `m7-distribution-scoring`, `m7-wasm`). I ran seven of them by hand (all exit 0); a future regression in
   them would not fail the gate.
4. **Documentation contradicts the shipped code** (docs only, no runtime effect):
   `docs/ASSESSMENT-OWNERSHIP.md` still states that `yoastseo@3.7.0` is a production dependency, that
   `analyzePage` is exported and that `YOUST_LEGACY_ENGINE=1` still selects the legacy engine, and that
   `cli/scan.mjs` requires `engine/entry.js` — all false at `b8c1c63` (the engine is gone and the exports
   list has no `analyzePage`). `docs/M7-PARITY-AUDIT.md` is headed "HEAD `4d52476`" and quotes
   `m7-independent-runtime` 9 checks (actual 8) and `m7-distribution-scoring` 6 (actual 7).
5. **The HTTP `checks` rows drop their provenance**: `packChecks` in `server/api-v1.mjs:690` keeps only
   `id/score/rating/hasScore/text`, so `source`/`state` are `null` per row. `scoring.source` and
   `scores.*.source` are correct; only the per-check `source` is missing from the wire shape.
6. **`titleWidth` is `null` outside a browser** (documented in `docs/limits.md`); the assessment is
   removed from the legacy set and is not in the rust-score table at all.
7. **A 5-word document still produces a seo score of 20** (`contentLength` bad, `title`/`description`
   missing, `emptyHeadings` good). That is honest per the documented weights rather than a fake pass, but
   a caller that only looks at `scores.seo` can read a number for a page that has almost no content; the
   readability category is the one that reports `unavailable`.
8. Requirement 2's suite has drifted from its documentation, not from its behaviour: the file runs
   **8** checks, the docs say 9. No assertion is weakened — I read the assertions and re-ran the
   blocked/unblocked comparison independently.

## Requirement 10 — the before/after score difference, explained

Measured on one identical page (English, keyphrase "PET bottles", 8 paragraphs, title + meta
description), `E:/tmp/aud/probe-compare.mjs` against both checkouts:

| runtime | seo | readability | note |
|---|---|---|---|
| legacy `analyzePage` @ 4d52476 | **65** | **78** | `seoEngine 49`, `readabilityEngine 60`; 20 SEO rows (14 scored) / 7 readability rows (6 scored) |
| `analyzeIndependent` @ 4d52476 | 72 | 40 | distribution `even` 78, 6 applicable assessments |
| `analyzeIndependent` @ b8c1c63 | 72 | 40 | byte-identical to the row above — the cutover changed no independent number |

- **seo 65 → 72 (+7):** the legacy figure is an unweighted mean over 14 scored checks, each scored 0–9
  and clamped; the independent figure is the documented weighted mean over the *applicable* assessments
  (`keyphraseDistribution 2.0 · title 2.0 · description 1.5 · contentLength 1.5 · h1 1.0 ·
  emptyHeadings 0.5`, `rust/…/src/score.rs`). Rows that are `needs_site` (images, links, siteWideChecks)
  leave the denominator instead of scoring 0–3/9 as they did under the legacy mean, which is exactly the
  direction of the +7. Documented in `docs/M7-PARITY-AUDIT.md` rows 1 and 3 and in
  `docs/ASSESSMENT-OWNERSHIP.md` ("Scoring": not per-check vendor weights, no check-for-check equivalence).
- **readability 78 → 40 (−38):** the legacy figure averages six different vendor readability checks, four
  of which were `good` here (subheading distribution, paragraph length, transition words, sentence
  beginnings). The independent engine scores readability from **one** row — long-sentence ratio against
  YOUST's own thresholds — and it flags 8 of 9 sentences. Both engines agree on the direction: the legacy
  `textSentenceLength` check was itself `bad` ("88.9% of the sentences contain more than 20 words"). The
  metric set is documented as deliberately different in `docs/M7-PARITY-AUDIT.md` row 2 ("YOUST's own
  sentence/paragraph thresholds; not Yoast's Flesch, transition-word or passive-voice set").
- **No unexplained difference remains.** The magnitude is documented, but it is a visible drop for existing
  users: a page whose readability shown as 78 before the cutover now reads 40. Recorded here so the
  decision is made with the number in view, not as a blocker in itself.

## What this audit did not verify

- PostgreSQL, Mailpit/SMTP and MFA-over-HTTP behaviour (no Docker here); the CI record was inspected, not
  reproduced.
- The `pg-persistence` Playwright project (needs `YOUST_PG_URL`).
- Live Search Console / PageSpeed integrations — no credentials exist anywhere in this environment.
- A live WordPress or CMS host.

## Verdict

Two product defects were reproduced in shipping CLI paths. Both are user-visible wrong scores, neither is
covered by `npm run test:all`, Playwright or the security suites, and both pass in the green CI run — so
the gate as configured cannot see them.

```
verdict: blocked
- npm ci --no-audit --no-fund                     → exit 0 (101 packages, no yoastseo)
- npm ls yoastseo                                 → exit 1, "(empty)"
- node tests/m7-independent-runtime.test.mjs      → exit 0 (ALL 8)
- node tests/m7-keyphrase-persistence.test.mjs    → exit 0 (ALL 18: 9 JSON + 9 SQLite)
- node tests/m2-security.test.mjs                 → exit 0 (ALL 26)
- node tests/m2-auth.test.mjs                     → exit 0 (ALL 18)
- node tests/m6-row18.test.mjs                    → exit 0 (ALL 10 DENY-BY-DEFAULT)
- node tests/m2-api-contract.test.mjs             → exit 0 (ALL 3 · routes 48 · documented 48)
- node tests/m4-editor-analysis.test.mjs          → exit 0 (ALL 10)
- node tests/m4-editor-http.test.mjs              → exit 0 (ALL 11)
- npx playwright test                             → exit 0 (18 passed)
- npm run test:all                                → exit 0 (42 scripts)
- npm pack + install outside the repo + analyse   → exit 0 (wasm shipped, no compiler needed)
```

Must be fixed before merge:

1. **`cli/scan.mjs` must stop flattening the page.** `stripToText` removes every newline, so
   `keyphraseDistribution` is permanently `not_applicable` on the scan path and the reported `seoScore`
   is wrong (measured against the analysis path on the same pages: 77 vs 59 on a page with no keyphrase
   at all, and −7 / +9 / +17 on the three fixtures in the table above). Feed a paragraph-preserving extraction (`htmlToText`, as `youst analyze`
   does) or make `regions()` insensitive to whitespace, and add a regression test that asserts
   `cli/scan.mjs` and `youst analyze` return the same `seoScore` and the same distribution state for the
   same page. The test must be inside `test:all`, otherwise the same defect returns unnoticed.
2. **The CLI must not force `ar` onto English pages.** `init` ignores `--locale` and the store default
   `locale: 'ar'` (`packages/youst-store/src/schema.mjs:69`) outranks `<html lang="en">` in `langOf`
   (`packages/youst-cli/src/index.mjs:94`), so an English page is analysed with Arabic readability
   thresholds (readability 70 instead of 40) and receives Arabic recommendation text. Either honour
   `--locale` on `init`/`scan` and record it, or make `langOf` prefer the document's `lang` attribute when
   the record holds only the default; a flag that is parsed and discarded must fail loudly instead. Cover
   it with a test on an English fixture asserted end to end through `youst analyze`.
3. **Refresh the documents the fix units will cite** (`docs/ASSESSMENT-OWNERSHIP.md`,
   `docs/M7-PARITY-AUDIT.md`): they still describe `yoastseo` as a production dependency, an exported
   `analyzePage`, a `YOUST_LEGACY_ENGINE=1` branch and `cli/scan.mjs` requiring `engine/entry.js`, none of
   which exist at `b8c1c63`, and they quote suite sizes (9 and 6) that no longer match the files (8 and 7).
   Not a gate blocker on its own, but it is the evidence trail the workflow reads.
