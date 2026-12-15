# Verification — commands actually run, with exits

Run by the orchestrator on the integrated tree (branch m7-parity). Each line is a command that was
executed and the exit code or the suite summary it printed.

## Gate
- `npm run test:all` → **exit 0** (42 npm scripts, no FAIL line; includes the scan/locale regression)
- `npx playwright test` → **18 passed** (browser, Arabic + English editor matrix)
- `node tests/m7-independent-runtime.test.mjs` → **ALL 8 CHECKS PASSED**
- `node tests/m7-content-intel.test.mjs` → **ALL 43 CHECKS PASSED**
- `node tests/m7-keyphrase-persistence.test.mjs` → **ALL 18 CHECKS PASSED** (JSON + SQLite; PostgreSQL in CI)
- `node tests/m6-cache-live.test.mjs` → **ALL 17 LIVE CACHE CHECKS PASSED**
- `node tests/m7-cli-scan-locale.test.mjs` → **ALL 29 CHECKS PASSED** (17/29 fail with the fix stashed)
- `node tests/m4-editor-analysis.test.mjs` → **ALL 10 CHECKS PASSED**
- `node tests/m4-editor-http.test.mjs` → **ALL 11 CHECKS PASSED**
- `npm ls yoastseo` → **(empty), exit 1** — the vendor engine is not a dependency
- `npm ci` from scratch → 101 packages, analysis still works (auditor reproduced it in a clean worktree)
- `node scripts/parity-stats.mjs --check` → **consistent** 33 ok / 18 partial / 0 missing / 4 unverified (55 in-scope rows)

## CI
- https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49426648419 — five jobs success at `da8baef`
  (unit+integration 22 and 24, browser acceptance, real postgres with the PostgreSQL browser suite, security hygiene)

## Audit
- `.hermes/workflow/04_audit/audit.md` → **verdict: clean** after two blockers were found, fixed and re-tested on
  independent fixtures (`b8c1c63` blocked → `da8baef` clean).

## Not verified here (recorded, not claimed)
- PostgreSQL suites other than the keyphrase lifecycle and the PG browser suite were not run locally (no engine);
  the CI `real postgres` job runs them.
- `tests/m7-wasm.test.mjs` exits 3 without a cargo target dir; the artifact is committed and exercised by every
  suite that loads it.
