# AUDIT-FINAL — independent audit of the release candidate at `a8c7947`

**Auditor role:** final independent auditor (session S20). Did not author any of this code.
**Commit audited:** `a8c7947` (`chore: integrate S19 …`) on `m7-parity`, fetched from `origin`.
**Checkout:** `E:/tmp/wt-s20` — `git worktree add E:/tmp/wt-s20 -b hermes/s20-final-audit origin/m7-parity` (never a worker tree).
**Host:** Windows 10, Node **v24.14.0**, npm **11.9.0**; Linux re-runs in `node:24` (v24.24.0) containers on the same commit.
**Verdict: `blocked`.** Three reproducible defects, one of them the product's packaging (two shipped packages cannot be
imported from an installed copy) and two of them the release gate itself (`npm run test:all` fails on Linux/CI, and the
committed SBOM is stale on any platform except the one that generated it). No signature exists — signing is PENDING, as stated.

---

## 0. The one-sentence version

The engine, the scores, the locales, the CLI/API agreement, the data lifecycle and the performance numbers all verify
on this commit — but the candidate is not shippable: `@youst/integrations` and `@youst/github` throw
`ERR_MODULE_NOT_FOUND` from an installed copy, and CI on `a8c7947` is **red** (5/7 jobs) because the integration wired two
S19 suites into `test:all` that had never run on a Linux runner before.

---

## 1. Requirement table — command, real result, verdict

Every row below was executed in `E:/tmp/wt-s20` unless the row says otherwise. Exit codes are the shell's.

| # | Requirement | Command actually run | Real result | Verdict |
|---|---|---|---|---|
| 1 | Clean install + full suite | `npm ci --no-audit --no-fund` → `npm run test:all` | `added 103 packages in 26s`; **`test:all` exit 0** on Windows — 63 npm script blocks (`build` + **62 suites**), **878 check lines**, 57 suite summary lines (`ALL n … PASSED` / `n/n … passed`). **On Linux (node:24 container, same commit): exit 1** — see F3. | **FAIL (platform)** |
| 2 | Mandatory inventory | `node tests/m7-ci-inventory.test.mjs`; independent re-check `inventory-independent.mjs` | `ALL 51 M7 CI INVENTORY CHECKS PASSED`; my own string-containment checker: **12/12** mandatory suites reachable (`m7-wasm` → CI job `rust`, `m7-keyphrase-persistence` → CI job `postgres`, the other 10 → `test:all`). Independently confirmed. | **PASS** |
| 3 | Runtime independence | `git grep yoastseo`; `ls node_modules \| grep -i yoast`; `grep -c yoastseo package-lock.json`; fresh-process analysis | `yoastseo` in **0** manifests, **0** lockfile entries, **0** node_modules paths, **0** occurrences in `dist/youst-engine.js` (61,942 B); it survives only as prose in 34 docs and as negative assertions in tests. Child process: `engine:'rust-wasm'`, `scoring.source:'rust-score'`, `distribution.engine:'rust-wasm'`, seo 66 / readability 40 / `even`. | **PASS** |
| 4 | CLI vs API on the same page | `node cli/scan.mjs <site> --workers 1` + `POST /api/v1/websites/:wid/pages/:pid/analysis` for the same three pages (`cli-api-consistency.mjs`, written for this audit) | seo **82 = 82**, **59 = 59**, **81 = 81**; readability **40 = 40** ×3; distribution **even = even**, **missing = missing**, **even = even**; `failures 0`. The old D1 inversion is gone (page *with* the keyphrase 82 > page without 59). | **PASS** |
| 5 | Arabic and English | `node tests/m7-locale-handling.test.mjs`; `npm run test:m7-scan-locale`; `npx playwright test tests/browser/m7-distribution.spec.mjs` | locale `ALL 18 … PASSED`; scan-locale `ALL 29 … PASSED`; browser **18 passed (30.3 s)** — 8 EN cases, 8 AR cases, keyphrase-group render, re-analysis in one session, multi-keyphrase save/reload/restore, against a real Chromium and the server the config starts. | **PASS** |
| 6 | Persistence and revisions | `node tests/m7-keyphrase-persistence.test.mjs` | `ALL 18 KEYPHRASE PERSISTENCE CHECKS PASSED` — 9 JSON + 9 SQLite (save, normalise, analysis uses stored list, revision keeps its list, rollback restores, survives restart). PostgreSQL line: `SKIPPED: postgres lifecycle — set YOUST_PG_URL`. **PostgreSQL is CI-verified only**: job `real postgres` in run [49592144296](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49592144296) = `success` (including the Playwright pg-persistence spec). Not run locally; nothing faked. | **PASS (JSON/SQLite) · PG CI-only** |
| 7 | M9 / M8 / M10 suites | `npm run test:m9-multisite`; `test:m8-github-app`; `test:m10-integrations`; `test:m10-sitemaps` | M9 **`ALL 20 MULTISITE CHECKS PASSED`**; M8 **`ALL 41 M8 GITHUB APP CHECKS PASSED`**; M10 integrations **`41 checks passed (no network used)`**; M10 sitemaps/robots **`26 checks passed`**. External provider acceptance is **BLOCKED** — see §4. | **PASS offline · external BLOCKED** |
| 8 | Packaging from an installed copy | `node tools/release/build.mjs --out E:/tmp/audit/dist --manifest … --checksums …`; then a **fresh project outside the repo**: `npm init -y && npm install <11 tarballs>`; then `install-verify.mjs` | 12 tarballs built, exit 0; **11 of 12 are byte-identical to the committed `release/CHECKSUMS.txt`** (only the 9.0 MB root source bundle differs). Install outside the repo: real directories (no symlinks into the repo), wasm present **167,185 B, sha256 `223e0f87…988b` = committed**, no `yoastseo` in tree or lockfile, analyzer runs with cargo/rustc stripped from PATH (seo 66 / 40 / `even`, twice identical, `cargo:"absent"`). **`@youst/core` imports (32 exports) · `@youst/integrations` FAILS · `@youst/github` FAILS** — F1/F2. | **FAIL** |
| 9 | Data lifecycle | `node tests/m11-data-lifecycle.test.mjs` | **`20/20 lifecycle steps passed`** — init, upgrade, backup, restore, rollback, uninstall (`--purge` leaves customer files byte-identical), readiness. Its own note: PostgreSQL backup/restore is `CI-BOUND` (job `real postgres`). | **PASS** |
| 10 | Security | `npm run test:m2-security / :m2-auth / :m2-contract / :m6-row18`; `npm audit --omit=dev`; `node scripts/secret-scan.mjs`; `node tests/m11-security-artifacts.test.mjs`; `node scripts/checksums.mjs … --verify`; `sha256sum -c` | m2-security **26**, m2-auth **18**, m2-api-contract **3** (`routes 53 · documented 53`), m6-row18 **10** deny-by-default; audit `2 vulnerabilities (1 moderate, 1 high)` — postcss ≤8.5.22 through the **dev**Dependency `next`, **0 critical**; secret scan `427 tracked text files … 0 finding(s)`; SBOM parses (CycloneDX 1.5, 171 components, no `yoastseo`) but **`--check` says stale on Linux** (F3); rebuilt checksums verify `12 files match` with both my script and coreutils `sha256sum -c`; **no `*.sig`/`*.asc`/`*.p7s` anywhere** and `signing.status = PENDING`. | **FAIL (SBOM portability) · rest PASS** |
| 11 | Performance and size | `perf.mjs` on the **installed** copy, 250 iterations, 20 warm-ups, 1,790-word page | cold **13.04 ms**; warm **p50 1.85 ms · p95 3.25 ms · p99 4.64 ms** (min 1.56, max 5.42, mean 2.10); scores 86 / 40 / `even` from `rust-score`. wasm **167,185 B = 163.3 KiB**, **gzip 71,364 B = 69.7 KiB**, brotli 61,375 B → **under the 300 KiB budget** on both raw and gzip. | **PASS** |

Supporting runs quoted above but not in the table: `node tests/m7-wasm.test.mjs` (shipped artifact copied into
`target/…/release/` the way the CI rust job does) → `ALL 6 WASM INTEGRATION CHECKS PASSED · artifact 167185 bytes`;
`node scripts/parity-stats.mjs --check` → `{"ok":33,"partial":18,"missing":0,"unverified":4}`.

---

## 2. Findings — all reproducible, none repaired here

### F1 — BLOCKING · `@youst/integrations` cannot be imported from an installed copy

`packages/youst-integrations/src/vault.mjs:23` imports `'../../youst-auth/src/mfa.mjs'`. Inside the monorepo that resolves
to `packages/youst-auth/src/mfa.mjs`; inside `node_modules/@youst/integrations/src/` the same specifier resolves to
`node_modules/@youst/youst-auth/src/mfa.mjs`, which does not exist. `src/index.mjs` re-exports the vault, so even the
package root fails.

```
$ npm init -y && npm install ../dist/youst-*.tgz        # fresh project, outside the repo
$ node --input-type=module -e "await import('@youst/integrations')"
Error [ERR_MODULE_NOT_FOUND]: Cannot find module
  'E:\tmp\audit\install\node_modules\@youst\youst-auth\src\mfa.mjs'
  imported from E:\tmp\audit\install\node_modules\@youst\integrations\src\vault.mjs
```
`@youst/integrations/sitemaps` (13 exports) **does** load — the breakage is the vault/index surface, which is the part a
customer is told to use.

### F2 — BLOCKING · `@youst/github` cannot be imported from an installed copy (two sibling imports)

`packages/youst-github/src/metadata.mjs:23` → `'../../youst-core/src/engine/patch.js'`;
`packages/youst-github/src/workflow.mjs:26` → `'../../youst-core/src/lib/independent-analysis.mjs'` (dynamic import — it
would fail at PR time even after `metadata.mjs` is fixed).

```
$ node --input-type=module -e "await import('@youst/github')"
Error [ERR_MODULE_NOT_FOUND]: Cannot find module
  'E:\tmp\audit\install\node_modules\@youst\youst-core\src\engine\patch.js'
  imported from E:\tmp\audit\install\node_modules\@youst\github\src\metadata.mjs
$ node --input-type=module -e "await import('@youst/github/metadata')"   # same error
```
`@youst/github/webhooks` (6 exports) loads. Fix direction (not applied — product code is out of scope for this audit):
import through the package specifier (`@youst/auth/mfa`, `@youst/core/lib/*`) instead of a path relative to the file, and
declare the dependency in `package.json` (both packages have **no `dependencies` entry** for the sibling they import).

### F3 — BLOCKING · `npm run test:all` fails on Linux, and CI on `a8c7947` is red because of it

Observed on GitHub (public API, no token needed for run/job metadata):
run **[49592144296](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49592144296)** @ `a8c7947` —
`conclusion: failure`, **5 of 7 jobs success**:

| job | conclusion |
|---|---|
| rust component (fmt, clippy, cargo test, wasm build) | success |
| browser acceptance (keyphrase distribution) | success |
| github app (offline suite) | success |
| real postgres | success |
| security hygiene | success |
| **unit + integration (node 22)** | **failure — step `npm run test:all`** (annotations: `Process completed with exit code 1`) |
| **unit + integration (node 24)** | **failure — step `npm run test:all`** |

Every earlier run was green — `49557625593` @ `8b01fdc`, `49562102560` @ `75dac9d`, `49590057254` @ `87cdb9d`
(`s19-packaging`), `49577546594` @ `fa2d8be` and `49579464367` @ `d98143f` (`s19-security-docs`). The reason is visible in
`package.json`:

```
$ for c in 8b01fdc 87cdb9d fa2d8be a8c7947; do git show $c:package.json | grep -c 'test:m11-'; done
0  0  0  2      # only a8c7947 wires test:m11-packaging and test:m11-security into test:all
```

So both S19 branches were green **because their new suites never ran in CI**; the integration wired them in, and the
Linux runner then failed them. Reproduced here on the exact tree:

```
# docker run node:24 (v24.24.0), tree extracted with `git archive a8c7947`, python3 + rust 1.100.1 present
$ npm run test:all
…
> youst-seo-for-html@0.1.0 test:m11-packaging
M11 / S19-A packaging acceptance
11/11 packaging checks passed
> youst-seo-for-html@0.1.0 test:m11-data-lifecycle
20/20 lifecycle steps passed
> youst-seo-for-html@0.1.0 test:m11-security
AssertionError [ERR_ASSERTION]: sbom: sbom/youst-sbom.cdx.json is stale — run: node scripts/sbom.mjs
    at tests/m11-security-artifacts.test.mjs:187   (ok('the committed SBOM is byte-identical to a fresh generation …'))
TESTALL_EXIT=1
```

So on Linux the two new suites behave as follows: `m11-packaging` **passes** (11/11 — because that image has cargo),
`m11-data-lifecycle` **passes** (20/20), and `m11-security` **fails at the SBOM check**, which is the last thing `test:all`
runs. That is consistent with the CI timing: the failing unit jobs die at ~80-95 s, i.e. at the end of a suite that takes
~120 s to pass in full.

**Root cause (verified, not guessed)** — the SBOM is generated from the *installed* tree, and optional packages only exist
on their own platform, so the committed file can only be "current" on the machine that produced it:

```
$ node scripts/sbom.mjs --check                       # Linux container
sbom: sbom/youst-sbom.cdx.json is stale — run: node scripts/sbom.mjs        # exit 1
$ node scripts/sbom.mjs --check                       # Windows, this worktree
sbom consistent
$ # component-by-component licence diff (committed ↔ Linux regeneration)
@emnapi/runtime                    committed: MIT  | linux: none
@esbuild/linux-x64                 committed: none | linux: MIT
@esbuild/win32-x64                 committed: MIT  | linux: none
@img/sharp-libvips-linux-x64       committed: none | linux: LGPL-3.0-or-later
@img/sharp-libvips-linuxmusl-x64   committed: none | linux: LGPL-3.0-or-later
@img/sharp-linux-x64               committed: none | linux: Apache-2.0
@img/sharp-linuxmusl-x64           committed: none | linux: Apache-2.0
@next/swc-linux-x64-gnu            committed: none | linux: MIT
@next/swc-linux-x64-musl           committed: none | linux: MIT
@next/swc-win32-x64-msvc           committed: MIT  | linux: none
```
Names, versions and the `serialNumber` are identical on both platforms; only the per-component `licenses` blocks move,
because they are read from packages that exist in `node_modules` on one platform only. `scripts/sbom.mjs` therefore cannot
be byte-stable across platforms, and `tests/m11-security-artifacts.test.mjs` (line 185-188) turns that into a red gate on
every non-Windows runner. Fix direction: derive the licence from the lockfile/registry metadata for platform-optional
components (or restrict the SBOM to the resolved set without per-platform presence), or make the check platform-aware.
Either way the candidate as committed can never have a green Linux CI.

### F4 — BLOCKING for a clean verdict · the packaging gate requires a Rust toolchain on the machine that runs it

Second, independent Linux failure — with the same tree but a container that has no cargo/rustc:

```
$ npm run test:all        # node:24, no rustup
  - a clean install outside the repository passes every proof (analyzer, wasm, no yoastseo, no Rust)
      — failed checks: cargo/rustc exist on the normal PATH (so the strip is meaningful)
TESTALL_EXIT=1
```
`tools/release/verify-install.mjs:300` asserts `cargo` **and** `rustc` are present before it strips them
(`add('cargo/rustc exist on the normal PATH (so the strip is meaningful)', …)`), and `tests/m11-packaging.test.mjs:200`
requires that check to be `true`. The product's whole point is that no Rust is needed at runtime, so the release gate now
fails on exactly the clean Linux host it is supposed to certify. It passes on GitHub runners only because
`ubuntu-24.04`/`22.04` images ship Cargo **1.100.1** (verified in `actions/runner-images` readme) and on this Windows
host only because rustup's shim is on PATH. This is why CI's failure had to be diagnosed by reproduction rather than by
reading logs: **`GET …/actions/jobs/<id>/logs` returns 403 without a token**, and the job produces no annotation beyond
`exit code 1`.

### F5 — BLOCKING for a clean verdict · the root source bundle's committed digest is not reproducible from the commit

`release/CHECKSUMS.txt` / `release/MANIFEST.json` are stamped with `build.git.sha = 7d09710` (`hermes/s19-packaging`), not
`a8c7947`, and the `release/dist/*.tgz` they describe are git-ignored. Rebuilding from a fresh `a8c7947` checkout:

```
$ node -e "…compare sha256 of E:/tmp/audit/dist/*.tgz to release/CHECKSUMS.txt…"
identical to committed CHECKSUMS: 11 / 12
differences:
  - dist/youst-seo-for-html-0.1.0.tgz  dd56232e515e != committed 68def739ee04
```
The eleven package tarballs are byte-reproducible (good). The root bundle is a 9.0 MB source snapshot whose bytes depend on
the tree that packed it — `release/MANIFEST.json` explains this as "reproducible from the commit", which is not true for
that artifact. Consequence: the published checksum file cannot verify anything the customer actually receives for the root
bundle until it is rebuilt and re-committed at the release commit.

### Observations (not blocking, recorded because they are real)

* **`npm audit --omit=dev` → 2 vulnerabilities (1 moderate, 1 high), 0 critical.** Both are `postcss ≤ 8.5.22` reached
  through the **dev**Dependency `next@15.5.29` (GHSA-qx2v-qp2m-jg93 and the path-traversal advisory). CI's gate is
  `--audit-level=critical`, so it passes; `docs/M11-ACCEPTANCE.md` §2.1 documents the acceptance and the fix
  (`next@16.5.1`, semver-major). My counts match that document exactly.
* **`test:overrides`, `test:scan`, `test:server`, `test:py` depend on the Windows fixture path `E:/_youst_site_out`.**
  On this host it exists (they run); on any Linux runner it does not, and `tests/overrides.test.mjs` prints
  `skip: E:/_youst_site_out missing` and exits 0 — a green tick with no coverage on CI. `test:py` additionally needs a
  `python` binary, not `python3`.
* **`server/` is not part of any published package**, so an install made only from tarballs has no HTTP API process
  (stated in `release/README.md`; the HTTP contract is covered by the repository's own suites).
* **`m6-installer` prints `NOT VERIFIED: rollback — no backup was created by this install path`** and still exits 0; the
  installer lifecycle suite covers rollback separately (7/7).
* **The release candidate contains no signature and says so**: `MANIFEST.json → signing.status = "PENDING"`, no
  `*.sig`, `*.asc`, `*.p7s`, no PGP block anywhere in the tree. That is correct behaviour and is not a defect — but it
  means the artifacts have integrity (sha256) and no authenticity.

---

## 3. What I could not verify (and did not fake)

| Item | Why | What would settle it |
|---|---|---|
| CI job logs for the two red unit jobs | `…/actions/jobs/<id>/logs` → **403** without a token; the job carries no annotation except `exit code 1` | a `GITHUB_TOKEN` with `actions:read`, or `/gh run view --log` by the owner |
| Root cause of CI red *from the log* | same | above; my Linux reproduction (F3) names a failing assertion and a mechanism that matches the timing (the job dies at ~80 s ≈ the last suite) |
| Real PostgreSQL (adapter, migrations, pg_dump backup/restore, RLS, tenant isolation) | no server on `127.0.0.1:5432` | CI job `real postgres` — green on `a8c7947`, cited above; locally the suites print `SKIPPED — no DATABASE_URL` / `CI-BOUND` |
| `npm run test:rust` (fmt · clippy · cargo test · wasm build) | `rustup` has **no installed toolchain** on this host (`error: rustup could not choose a version of cargo`) | CI job `rust` — green on `a8c7947`; locally I ran the boundary suite against the shipped artifact instead (6/6) |
| Live M8 GitHub App / M10 GSC / PSI / IndexNow acceptance | no credentials (`docs/EXTERNAL-CREDENTIALS.md` lists all of them as PENDING) | provider credentials + a sandbox repo/property |
| Release signature | no signing key exists | owner produces a detached signature before distribution |
| Next.js / Express end-to-end adapter suites (`test:m6-next`, `test:m6-express`) | they are CI-only steps (`if: matrix.node == '24'`) | CI job `test` (green in that run for the earlier commit; the step never ran at `a8c7947` because `test:all` failed first) |

---

## 4. External-only blockers (not product defects)

1. **M8 GitHub App live acceptance** — needs `GITHUB_APP_ID`, private key, `GITHUB_WEBHOOK_SECRET`, a sandbox
   installation (`docs/EXTERNAL-CREDENTIALS.md` §1). The offline suite proves JWT signing, HMAC verification, dedupe,
   caching, permission refusal and PR assembly.
2. **M10 Google Search Console** — service account + property, restricted-user grant (§2).
3. **M10 PageSpeed Insights / CrUX** — API key with both APIs enabled (§3).
4. **M10 IndexNow** — key + a verified host serving `/<key>.txt` (§4).
5. **Release signing** — a key and a signing step that does not exist yet (§5 of `release/README.md`).
6. **PostgreSQL evidence in this audit** — CI-only by design; the job is green at the audited commit.

---

## 5. Reproduction kit

Everything in this audit is reproducible with these three files, which live outside the repository and are therefore not
committed (they are quoted verbatim in the findings above):

| script | what it proves |
|---|---|
| `E:/tmp/audit/inventory-independent.mjs` | the 12 mandatory suites are reachable, without reusing the repository's own parser |
| `E:/tmp/audit/cli-api-consistency.mjs` | `cli/scan.mjs` and the analysis endpoint agree on three pages in two languages |
| `E:/tmp/audit/install-verify.mjs` + `perf.mjs` | what an installed copy can and cannot do, and the measured latency/size |

Linux reproductions: `docker run --rm -v E:/tmp/audit/linux-src:/src -w /src node:24 bash -lc "…npm run test:all"`
against a tree produced by `git archive a8c7947 | tar -x`.

---

## 6. Verdict

**`blocked`.**

* Product defects: **F1**, **F2** (two shipped packages are unusable from an install), **F3** (the release gate is red on
  Linux and the candidate cannot have a green CI as committed), **F4**, **F5**.
* Requirements passed outright: 2, 3, 4, 5, 6 (JSON/SQLite), 7 (offline), 9, 11.
* Requirements passed with a caveat: 10 (everything except SBOM portability).
* Requirements failed: 1 (Linux), 8 (two of three packages).
* External-only: M8/M10 live provider acceptance, signing, PostgreSQL evidence (CI-green at this commit).

A candidate with F1/F2 fixed, `test:all` green on Linux (F3/F4), a reproducible root-bundle digest (F5) and a signature
would be `clean` at this scope — nothing in the engine, the scores, the locales, the lifecycle or the performance numbers is
against it.
