# AUDIT-FINAL — independent re-audit of the release candidate at `f726801`

**Auditor role:** final independent re-auditor (session S22). Authored none of this code and none of the S21 fixes.
**Commit audited:** `f726801199bafaec0a90c6a11c0aa8760b6f1f46` (`f726801`) on `m7-parity`, fetched from `origin`.
**Checkout:** `E:/tmp/wt-s22` — `git worktree add E:/tmp/wt-s22 -b hermes/s22-reaudit origin/m7-parity` (fresh worktree, never a worker tree), then `npm ci --no-audit --no-fund` → `added 103 packages in 50s`.
**Host:** Windows 10, Node **v24.14.0**, npm **11.9.0**, Docker 29.4.3. Linux re-runs: `node:24` (**v24.24.0**, npm 11.x) and `node:22` (**v22.24.0**, npm **10.9.9** — the bundled one CI's `22` leg gets).
**Verdict: `blocked`.**

All five blockers from `docs/AUDIT-FINAL.md` @ `a8c7947` are **closed** — proved by fresh commands in a fresh checkout,
not by reading S21's claims. The candidate is blocked on one thing only: `npm run test:all` **still fails on the Node 22
leg of the CI matrix**, at `tests/m11-security-artifacts.test.mjs:129`, because an assertion that predates S21 compares
an SBOM component count to `npm audit`'s prod+dev counts, and npm 10 (bundled with Node 22) classifies dependencies
differently from npm 11. CI run [49648348746](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49648348746)
@ `f726801` is **6/7 jobs, `unit + integration (node 22)` red**. That failure was masked at `a8c7947` because the SBOM
check died earlier in the same suite; fixing F3 lifted the mask.

---

## 0. The one-sentence version

The packaging, the imports, the Linux SBOM and the Rust-free install gate are genuinely fixed and reproduce from a clean
checkout — but the release gate is still red on one of the two Node versions the project supports and CI runs, so the
candidate is not shippable yet. The remaining fix is one assertion or a pinned npm, not a product change.

---

## 1. The five S21 blockers — status with fresh evidence

| Blocker @ `a8c7947` | Status @ `f726801` | The command that proves it |
|---|---|---|
| **F1** `@youst/integrations` unimportable from an installed copy | **CLOSED** | install all 12 tarballs into a project outside the repo: `import('@youst/integrations')` → 72 exports incl. `createVault`; vault encrypt/decrypt round-trip passes |
| **F2** `@youst/github` unimportable (two sibling imports) | **CLOSED** | `import('@youst/github')` → 35 exports; `@youst/github/metadata` → 10; the dynamic `@youst/core/lib/independent-analysis.mjs` import in `workflow.mjs` resolves and analyzes |
| **F3** SBOM platform-specific ⇒ Linux/CI gate red | **CLOSED** | `node scripts/sbom.mjs --check` exit 0 on Windows **and** in `node:24` (Linux); regeneration on Linux is **byte-identical** to the committed file (`b0c945eb…`) |
| **F4** packaging gate demanded a Rust toolchain | **CLOSED** | `tools/release/verify-install.mjs --manifest release/MANIFEST.json` → **39/39 checks, status VERIFIED** with every `rust`/`cargo` entry stripped from `PATH` |
| **F5** root-bundle digest not reproducible from the commit | **CLOSED** | rebuild from a **fresh `git clone`** at `f726801`: **12/12 digests identical** to `release/CHECKSUMS.txt`, root bundle included; `sha256sum -c` all OK |
| **F6** *(new, found here)* `test:all` red on Node 22 / npm 10 | **OPEN** | `node:22` container at `f726801`: `npm run test:all` → **exit 1** at the SBOM-vs-audit count assertion |

### F1 / F2 — closed

```
$ cd E:/tmp/s22/install && npm init -y && npm install E:/tmp/s22/dist/*.tgz
added 77 packages in 12s
$ node probe.mjs
  import @youst/core              ok  exports 32
  import @youst/integrations      ok  exports 72  (hasCreateVault: true)
  import @youst/github            ok  exports 35
  import @youst/github/metadata   ok  exports 10
  @youst/github workflow defaultAnalyzer (dynamic @youst/core import)  ok
  vault assertions                ok  {encrypted: true, roundTripEqual: true,
                                       ciphertextDistinctFromPlaintext: true, blobPrefix: "v1:",
                                       blobLength: 95, wrongKeyFails: true, hasFingerprint: true}
  installed @youst/*              ok  {checked: 11, links: 0}      # real dirs, no symlinks into the repo
  no yoastseo                     ok  {hits: 0}
  wasm in @youst/core/wasm        ok  167185 B  sha256 223e0f87…988b
```

The specifier grep the task requires, and what it actually matches:

```
$ grep -rn "\.\./\.\./" packages/youst-integrations/src packages/youst-github/src
packages/youst-integrations/src/vault.mjs:24:// file: inside node_modules a relative `../../youst-auth/src/…` resolves to `@youst/youst-auth`,
packages/youst-github/src/metadata.mjs:23:// Bare package specifier, not `../../youst-core/src/…`: from node_modules the relative form
$ grep -rn "\.\./\.\./" packages/youst-integrations/src packages/youst-github/src | grep -v ':[0-9]*: *[/#]'
(no output)
$ grep -rnE "(from|import)[[:space:]]*[('\"][^'\"]*\.\.[/]" packages/youst-integrations/src packages/youst-github/src
(no output)
```

Two hits exist and both are **prose comments explaining why the relative form must not be used**; the count of
*import specifiers* is **0**, which is what the requirement is about. Recorded rather than reported as a bare "0",
because a literal `grep -c` returns 2.

The cross-package imports are now bare specifiers — `@youst/auth/mfa`, `@youst/core/engine/patch.js`,
`@youst/core/lib/independent-analysis.mjs` — and both consumers declare the sibling in `dependencies`
(`@youst/integrations → @youst/auth`, `@youst/github → @youst/core`), with the subpaths present in the siblings'
`exports` maps. No crypto and no code were duplicated: `vault.mjs` still calls `@youst/auth/mfa`'s AES-256-GCM
primitives, and the round-trip above proves the ciphertext format (`v1:` prefix, 95-char blob) is unchanged.

### F3 — closed

```
# Windows, this worktree
$ node scripts/sbom.mjs --check
sbom consistent: {"specVersion":"1.5","components":160,"dev":28,"workspaces":11,"optional":67,
                  "withHashes":149,"withoutLicense":1,"source":"package-lock.json",
                  "serialNumber":"urn:uuid:9e9cbf5c-733c-5304-ab7a-7d2567918aa4"}          # exit 0

# Linux, node:24, tree = git archive f726801
$ node scripts/sbom.mjs --check
sbom consistent: {… same counts, same serialNumber …}                                     # exit 0
$ node scripts/sbom.mjs && sha256sum sbom/youst-sbom.cdx.json
b0c945ebe55f89fd30455815a6bcba6b3ed6f1a3ea034a85736fbae9c1de0963   # == committed file
```

The generator now reads `package-lock.json` only (`source: package-lock.json`), so the per-platform `licenses` blocks
that made the old file stale cannot reappear; the suite's new checks assert exactly that ("the SBOM generator reads no
node_modules", "platform-optional components carry their licence from the lockfile") and both pass on Windows and Linux.
The serial is deterministic and identical on both platforms.

### F4 — closed

```
$ export PATH=$(echo "$PATH" | tr ':' '\n' | grep -iv 'rust\|cargo' | paste -sd: -)
$ command -v cargo || echo NO      → NO
$ command -v rustc || echo NO      → NO
$ node tools/release/verify-install.mjs --tarballs E:/tmp/s22/dist --work E:/tmp/s22/vi \
       --manifest release/MANIFEST.json
  ok   no cargo/rustc is resolvable in the environment the analyzer runs in
  ok   the packaged analyzer runs with cargo/rustc removed from PATH
  ok   the analysis comes from the Rust/WASM engine
  ok   every package the RC supports answers a real call from the installed copy (store/auth/next/adapters/cli/editor/sdk/integrations/github)
  ok   no shipped package fails to load from the installed copy (no monorepo-relative imports)
  ok   the integrations vault encrypts and decrypts a secret from the installed copy
  ok   the GitHub PR metadata proposal rewrites a page from the installed copy (patch.js through @youst/core)
39/39 checks · work dir E:/tmp/s22/vi
status: VERIFIED                                                                          # exit 0
```

The gate no longer requires a toolchain to exist before stripping it; it asserts that the *environment the analyzer
runs in* has no resolver — true whether a Rust install was removed or never existed. The Linux gate agrees:
`npm run test:all` in `node:24` with no Rust in the image → **exit 0**.

Worth recording: the committed `release/MANIFEST.json` carries the install evidence S21 produced on a host that *did*
have Rust (`verification.install.rustOnPathBefore.cargo/rustc = true`, `rustRemovedFromPath = 2`). My run is the
stronger case — `cargo/rustc` were **not resolvable at all** (`false`, `rustRemovedFromPath = 0`) and it still passed
39/39, so F4 is closed for both shapes of a Rust-free host (stripped and never-installed).

### F5 — closed

Three independent builds, all compared against the committed `release/CHECKSUMS.txt`:

| Build | Where | Result |
|---|---|---|
| worktree build | `E:/tmp/wt-s22` (this audit's checkout) | 12/12 digest-equal, root bundle `6a0997e3…` |
| **fresh clone** | `git clone … → s22-clone`, `git checkout f726801`, `npm ci`, `build.mjs` | **12/12 digest-equal**, root bundle `6a0997e3…` |
| **native Linux clone** | `git clone /repo` inside `node:24`, `git checkout f726801` | **12/12 digest-equal to the Windows build — byte-identical `.tgz`** |

```
$ sha256sum -c release/CHECKSUMS.txt        # run from a directory holding the rebuilt dist/
dist/youst-adapters-0.1.0.tgz: OK
…
dist/youst-seo-for-html-0.1.0.tgz: OK
dist/youst-store-1.0.0.tgz: OK
```

Three things stated precisely, because the manifest's wording matters:

1. `build.git.sha` is `2a31cb9` (the tip of `hermes/s21-blocker-fixes`), not `f726801`. That is correct, not a defect:
   `git diff 2a31cb9 f726801` touches **only** `release/CHECKSUMS.txt`, `release/MANIFEST.json` and
   `release/verify-report.json` — exactly the three files the root bundle excludes from itself — so the bundle content of
   `2a31cb9`, `3ef7f1d` and `f726801` is identical and rebuilds to the same digest from any of them.
2. `reproducibility.crossPlatform.claimed = false`, and the manifest says why (npm/zlib record host bytes). **Reality is
   stronger than the claim**: a native Linux clone produced byte-identical tarballs for all 12 artifacts with the same
   Node major. The conservative `false` hides nothing.
3. `contentIdentical: true` holds — every path, size and content hash inside all 12 artifacts matches across platforms.
   **Mode** bits matched in the native-clone run but *not* when the Linux tree was materialised from a Windows-mounted
   directory (`cp -a` off an NTFS mount yields `0777` inputs → `0755` in the tar). That is precisely the case the
   manifest's `caveat` carves out ("a checkout that presents different mode bits … is outside the claim"), and the
   difference disappears when the Linux side clones the repository itself.

### F6 — OPEN (new; blocks a clean verdict)

`npm run test:all` fails on **Node 22**. Not a product defect, but it is the mandatory release gate, and it is red on a
supported runtime (`engines.node >= 22.5.0`) that CI runs as one of its two matrix legs.

```
# node:22 (v22.24.0, npm 10.9.9), fresh clone of f726801, npm ci exit 0
$ npm run test:all
> youst-seo-for-html@0.1.0 test:m11-security
> node tests/m11-security-artifacts.test.mjs
  npm audit --omit=dev → prod 100 · dev 71 · total 171 | critical 0 · high 1 · moderate 1 · low 0 · total 2
✓ npm audit --omit=dev was actually executed and reports zero critical production advisories
✓ every high/critical production advisory is documented as accepted, with a reason
✓ the accepted-advisory table is not stale (a fixed advisory must be removed from it)
AssertionError [ERR_ASSERTION]: SBOM has 149 registry components, npm reports 100 prod + 71 dev
    at file:///work/tests/m11-security-artifacts.test.mjs:134:10
TESTALL_EXIT=1
```

The assertion (`tests/m11-security-artifacts.test.mjs:129-139`) is

```js
const prodDeps = audit.metadata.dependencies;          // from `npm audit --omit=dev --json`
assert.ok(registry.length >= prodDeps.prod + prodDeps.dev - 20, …);
assert.ok(registry.length <= prodDeps.total, …);
```

with `registry.length = 149`. The counts are **npm-version dependent**, not platform- or tree-dependent:

| Environment | `npm audit` prod / dev / total | arithmetic | result |
|---|---|---|---|
| Windows, npm 11.9.0, Node 24.14.0 | 103 / 28 / 171 | 111 ≤ 149 | PASS |
| Linux `node:24`, npm 11.x | 103 / 28 / 171 | 111 ≤ 149 | PASS |
| Linux `node:22`, **npm 10.9.9** (bundled) | **100 / 71** / 171 | **151 > 149** | **FAIL** |
| Linux `node:22`, **npm 11.21.3** installed over it | 103 / 28 / 171 | 111 ≤ 149 | **PASS** |

The last row is the isolation: same Node 22, same tree, only npm changes — the suite goes green. npm 10 classifies 71
packages as `dev` that npm 11 classifies as `prod`/bundled (platform-optional builds), so the `-20` slack is too small.

Why it was not seen before: at `a8c7947` the same suite died **earlier**, at the SBOM-staleness check (F3), before this
line executed — the assertion is present at `a8c7947` too (`git show a8c7947:tests/m11-security-artifacts.test.mjs`,
line 128-135). S21 fixed F3 and this once-masked check became reachable. S21's evidence ("test:all exit 0 on Windows and
in node:24") is accurate and incomplete: Node 22 is in the matrix.

**Impact:** CI at the audited commit is red on one leg, the local gate fails on a supported runtime, and
`npm run test:all` is requirement 1. Fix direction (not applied — product/test code is out of scope for this audit):
pin npm in CI (`npm i -g npm@11`) or derive the expected count from the lockfile instead of `npm audit`'s
version-dependent classification. One line either way.

---

## 2. Requirement table — command, real result, verdict

Executed in `E:/tmp/wt-s22` unless the row says otherwise; exit codes are the shell's.

| # | Requirement | Command actually run | Real result | Verdict |
|---|---|---|---|---|
| 1 | Clean install + full gate | `npm ci` → `npm run test:all` | Windows: **exit 0** — 63 npm script blocks, **914 check lines**, 59 suite summary lines, 0 failure lines. Linux `node:24`: **exit 0**. **Node 22 (npm 10): exit 1** — F6. | **FAIL (node 22)** |
| 2 | Mandatory inventory | `node tests/m7-ci-inventory.test.mjs`; independent re-check `inventory-independent.mjs` | `ALL 51 M7 CI INVENTORY CHECKS PASSED`; my own containment checker: **12/12 mandatory suites reachable** (`m7-wasm` → CI job `rust`, `m7-keyphrase-persistence` → CI job `postgres`, 10 via `test:all`). | **PASS** |
| 3 | Runtime independence | `grep` over manifests / lockfile / node_modules / bundle + fresh-process analysis | `yoastseo` in **0** manifests, **0** lockfile entries, **0** node_modules paths, **0** occurrences in `dist/youst-engine.js`. Child process: `engine: rust-wasm`, `scoring.source: rust-score`. | **PASS** |
| 4 | CLI vs API on the same page | S20's independent `cli-api-consistency.mjs`, re-pointed at this worktree | seo **82 = 82**, **59 = 59**, **81 = 81**; readability **40 = 40** ×3; distribution **even = even**, **missing = missing**, **even = even**; `failures: 0`. | **PASS** |
| 5 | Arabic and English | `npm run test:m7-locale`; `test:m7-scan-locale` (inside `test:all`); `npx playwright test tests/browser/m7-distribution.spec.mjs` | locale **`ALL 18 … PASSED`**; scan-locale 29 (in the gate); browser **18 passed (45.1 s)** locally against real Chromium, and CI job `browser acceptance` = success @ `f726801`. | **PASS** |
| 6 | Persistence and revisions | `node tests/m7-keyphrase-persistence.test.mjs` | **`ALL 18 KEYPHRASE PERSISTENCE CHECKS PASSED`** (9 JSON + 9 SQLite). PostgreSQL: `SKIPPED — no server on 127.0.0.1:5432`; CI job `real postgres` = **success** @ `f726801`. | **PASS (JSON/SQLite) · PG CI-only** |
| 7 | M9 / M8 / M10 | `test:m9-multisite`, `test:m8-github-app`, `test:m10-integrations`, `test:m10-sitemaps` | M9 **`ALL 20 … PASSED`**; M8 **`ALL 41 … PASSED`**; M10 integrations **41 checks passed (no network used)**; M10 sitemaps/robots **26 checks passed**. Live provider acceptance **BLOCKED** (§6). | **PASS offline · external BLOCKED** |
| 8 | Packaging from an installed copy | `build.mjs` → install outside the repo → `verify-install.mjs` | 12 tarballs, exit 0; install of 77 packages in 12 s outside the repo; real dirs, no links; imports and vault round-trip OK; **39/39 checks, VERIFIED**, analyzer runs with **no cargo/rustc**. | **PASS** |
| 9 | Data lifecycle | `node tests/m11-data-lifecycle.test.mjs` | **`20/20 lifecycle steps passed`**; its PostgreSQL line is `CI-BOUND` (job green). | **PASS** |
| 10 | Security | `test:m2-security` / `:m2-auth` / `:m2-contract` / `:m6-row18`; `npm audit --omit=dev`; `secret-scan.mjs`; `test:m11-security`; `scripts/checksums.mjs`; `sha256sum -c` | m2-security **26**, m2-auth **18**, m2-contract **3** (`routes 53 · documented 53`), row18 **10**; audit `prod 103 · dev 28 · total 171`, **0 critical**, 1 high + 1 moderate (`next`/`postcss`, dev-only, documented); secret scan `431 tracked text files … 0 finding(s)`; SBOM consistent on Windows **and** Linux; checksums verify with coreutils; **0** `*.sig`/`*.asc`/`*.p7s`, `signing.status = PENDING`. | **PASS · signing PENDING** |
| 11 | Performance and size | `perf2.mjs` on the **installed** copy, 250 iterations, 20 warm-ups, ~1,790-word page | cold **12.05 ms**; warm **p50 1.64 ms · p95 2.42 ms · p99 3.03 ms** (min 1.35, max 3.14, mean 1.74); seo **75**, readability **70**, `rust-score`. wasm **167,185 B = 163.3 KiB**, **gzip 71,364 B = 69.7 KiB**, brotli 61,375 B → under the 300 KiB budget raw and gzipped. | **PASS** |

Supporting runs: `node tests/m7-wasm.test.mjs` (shipped artifact placed where the CI rust job builds it) →
`ALL 6 WASM INTEGRATION CHECKS PASSED · artifact 167185 bytes`; `node scripts/parity-stats.mjs --check` →
`{"ok":33,"partial":18,"missing":0,"unverified":4}`.

---

## 3. Milestone matrix M0–M11

| Milestone | Status at `f726801` | Evidence from this audit |
|---|---|---|
| **M0** — package independence | **PASS (was REGRESSED)** | All 12 tarballs install outside the repo; `@youst/core` (32 exports), `@youst/integrations` (72), `@youst/github` (35) all import; 0 monorepo-relative import specifiers in either package; siblings declared as dependencies; vault round-trip through the installed copy. |
| **M1** — persistence | **PASS** | keyphrase persistence 18/18 (9 JSON + 9 SQLite); store suites in the gate; PostgreSQL CI-only (job green). |
| **M2** — API/auth/isolation | **PASS** | m2-auth 18, m2-security 26, m2-contract 3 (53 routes = 53 documented), m6-row18 10 deny-by-default. |
| **M3** — installer + plugin SDK | **PASS** | m3-installer 15, m3-sdk 10, m3-host 5, m6-installer 8, m6-installer-lifecycle 7; `verify-install` exercises installer plan→apply and SDK hooks from the installed copy. |
| **M4** — embedded editor | **PASS** | m4-editor 10, m4-editor-http 11; the editor serves its page from the installed copy; browser acceptance 18 passed locally and in CI. |
| **M5** — settings + templates | **PASS** | m5-settings 12, m5-apply 6 (in the gate, exit 0). |
| **M6** — frameworks/adapters | **PASS within declared limits** | adapters 11, cache 11, isr 8, packaged 6, installer 8, lifecycle 7; real Next.js + real Express run on the node-24 CI leg only, and that leg is green @ `f726801`. |
| **M7** — independent engine + parity | **PASS at the declared scope** | parity `33 ok / 18 partial / 0 missing / 4 unverified`; 12/12 mandatory suites reachable; CLI = API on 3 pages (82/59/81, EN+AR); 0 `yoastseo`; wasm boundary 6/6; wasm artifact unchanged `223e0f87…`. |
| **M8** — GitHub App | **offline PASS · live BLOCKED** | 41/41 offline (JWT, HMAC, dedupe, caching, permission refusal, PR assembly); the package now imports and its dynamic analyzer path runs from an installed copy; live acceptance needs credentials. |
| **M9** — multi-site | **PASS** | 20/20. |
| **M10** — integrations + sitemaps/robots | **offline PASS · providers BLOCKED** | 41 integrations + 26 sitemaps/robots, no network used; live GSC/PSI/CrUX/IndexNow needs credentials. |
| **M11** — packaging, security, supply chain | **PARTIAL — gate fails on Node 22** | Packaging: 12 artifacts, install VERIFIED 39/39, Rust-free, reproducible from a fresh clone (F1–F5 closed). Security: 21/21 on Windows/npm 11 and on Linux/npm 11, but the same suite **fails under npm 10** (F6), so the CI matrix is red. Signing PENDING. |

---

## 4. Artifacts — sizes and digests at `f726801`

Built at this commit; **byte-identical** to the committed `release/CHECKSUMS.txt`, to a rebuild from a fresh clone, and
(with the same Node major) to a native Linux build.

| File | Package | Bytes | sha256 |
|---|---|---|---|
| `dist/youst-adapters-0.1.0.tgz` | @youst/adapters | 7,661 | `6724ee5212b4cd02f2ad7b29e04d3cab69fd17c0c9d0656497d803ee62273e24` |
| `dist/youst-auth-1.0.0.tgz` | @youst/auth | 30,444 | `ad0998606b15b45fa45af1364bbc855646e15a21d8d30c2ada264d16ac9e1993` |
| `dist/youst-cli-1.0.0.tgz` | @youst/cli | 9,046 | `26694c6b4709706688ebe223d22245b516f02bbad7b04fd67071bf6b057f0788` |
| `dist/youst-core-1.0.0.tgz` | @youst/core | 158,082 | `bfdb40bcf83a20db72542da013c438fbde0b5ea7f9de69930003770986aa3a75` |
| `dist/youst-editor-1.0.0.tgz` | @youst/editor | 26,850 | `e56c4377b282d7370517ce61066358ef858bb0a596c85398c4c766dd27a04b76` |
| `dist/youst-github-1.0.0.tgz` | @youst/github | 29,076 | `1f3b3836e3ca865981be19f4054edf0d4fee5c22e4e97d77af93c46144a19de9` |
| `dist/youst-installer-1.0.0.tgz` | @youst/installer | 10,539 | `6afe8394f45399ea24e093abceb1fa0a5b862995760939330d00921fb37047bc` |
| `dist/youst-integrations-1.0.0.tgz` | @youst/integrations | 27,502 | `958b1bc6c2e347b01a50db96f381f2c68b4aa7bc680b0d67583ec86548a4612c` |
| `dist/youst-next-1.0.0.tgz` | @youst/next | 4,072 | `35309a9c0628649585f69a2900bbaade821e38d012de0be87ac7a16643ce3e6a` |
| `dist/youst-plugin-sdk-1.0.0.tgz` | @youst/plugin-sdk | 3,320 | `86187bf3fd62a347360d910066da4a62f16b749c1dcf8dd4ba23d162f181ad64` |
| `dist/youst-store-1.0.0.tgz` | @youst/store | 14,675 | `60656c2fdd3d5da40cd687c5b62cc0c27dafc9b1aa2cd1fa16c3e6df7d5ea8ba` |
| `dist/youst-seo-for-html-0.1.0.tgz` | root source bundle (483 files) | 9,067,101 | `6a0997e3112aab945171550c62b4fa4a50030b7bddf0724ef9f6d9b9988c3fd5` |

**12 artifacts · 9,388,368 bytes.** WASM payload inside `@youst/core` and the root bundle: `167,185 B`, sha256
`223e0f87b9b79c2d92e4a4c00abaf81bcdf1a4f9c24e4e1b6806d4f0b9d6988b` — unchanged from `a8c7947`. No artifact contains a
`yoastseo` path; no install-time script needs cargo/rustc (the build fails if one does).

---

## 5. CI — what was observed

Anonymous GitHub API queries (`/actions/runs?head_sha=…`, `/actions/runs/:id/jobs`, `/check-runs/:id/annotations`):

| Run | Commit | Result |
|---|---|---|
| [49648348746](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49648348746) | **`f726801` (the RC)** | **failure — 6/7 jobs.** `rust component` ✅ · `browser acceptance` ✅ · `github app` ✅ · `real postgres` ✅ · `security hygiene` ✅ · **`unit + integration (node 24)` ✅** · **`unit + integration (node 22)` ❌** at step `npm run test:all` (annotation: "Process completed with exit code 1") |
| [49592144296](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49592144296) | `a8c7947` (previous RC) | failure — 5/7; **both** unit legs red at `test:all` |

Measurable progress: the node-24 leg and the Linux SBOM are fixed; the remaining red is the node-22 leg. The node-24
leg ran `test:all` in 70 s and the node-22 leg died at 96 s — after the node-24 leg had already finished the whole
suite, which matches a failure in the last suite (`m11-security`). `GET …/actions/jobs/<id>/logs` still returns **403**
without a token, so the failing assertion is established by reproduction on the same Node/npm pair, not from the log.

---

## 6. What I could not verify (and did not fake)

| Item | Why | What would settle it |
|---|---|---|
| CI job **logs** for the node-22 failure | `…/actions/jobs/<id>/logs` → **403** without a token; the job carries only `exit code 1` | a `GITHUB_TOKEN` with `actions:read`, or the owner's `gh run view --log` |
| `npm run test:rust` (fmt · clippy · cargo test · wasm build) locally | `rustup` has **no installed toolchain** on this host (`rustup could not choose a version of cargo`) | CI job `rust component` — **success** @ `f726801`; locally I ran the boundary suite against the shipped artifact (6/6) |
| Real PostgreSQL (adapter, migrations, pg_dump backup/restore, RLS, tenant isolation) | no server on `127.0.0.1:5432` | CI job `real postgres` — **success** @ `f726801`; locally the suites print `SKIPPED — no DATABASE_URL` / `CI-BOUND` |
| Live M8 GitHub App / M10 GSC / PSI / CrUX / IndexNow acceptance | no provider credentials (`docs/EXTERNAL-CREDENTIALS.md` lists all as PENDING) | provider credentials + a sandbox repo/property |
| Release signature | no signing key exists | owner produces a detached signature before distribution |
| Next.js / Express end-to-end adapter suites locally | CI-only steps (`if: matrix.node == '24'`) | CI node-24 leg — **success** @ `f726801` |
| The rest of `test:all` on Node 22 *after* the failing suite | the gate aborts at the first failure; I ran the failing suite alone under npm 10 and npm 11 | done for that suite (npm 11 → pass, npm 10 → fail); a full Node-22/`npm@11` run was not performed |

---

## 7. External blockers — and whether they block release

None of these is a product defect, and none is fixable in this repository. Listed with their effect:

| External dependency | Status | Blocks release-candidate readiness? | Blocks production acceptance? |
|---|---|---|---|
| M8 GitHub App live (app id, private key, webhook secret, sandbox installation) | **EXTERNALLY BLOCKED** | **No** — 41/41 offline checks cover JWT, HMAC, dedupe, caching, permission refusal, PR assembly | **Yes** — the App cannot be called live until credentials and a sandbox install exist |
| M10 Google Search Console (service account + property + restricted-user grant) | **EXTERNALLY BLOCKED** | **No** — 41/41 offline integration checks, network never opened | **Yes** — no real property can be audited |
| M10 PageSpeed Insights / CrUX (API key, both APIs enabled) | **EXTERNALLY BLOCKED** | **No** — parsers and graders covered offline | **Yes** — no live field or lab data |
| M10 IndexNow (key + verified host serving `/<key>.txt`) | **EXTERNALLY BLOCKED** | **No** — key generation/validation/record covered offline | **Yes** — submissions cannot be accepted |
| PostgreSQL (adapter, migrations, backup/restore, RLS) | **CI-BOUND** — job `real postgres` green @ `f726801` | **No** — JSON/SQLite lifecycles prove the contract | **No**, *if* the green CI job is accepted as the evidence; a production install must still run its own PG acceptance |
| Release signing | **PENDING** — no key, no signature file anywhere | **No** — the candidate is explicitly unsigned and says so (`CHECKSUMS.txt` only) | **Yes** — artifacts have integrity, not authenticity |

---

## 8. Verdict

**`blocked`.**

* **Five prior blockers: all closed** — F1/F2 (installed-copy imports), F3 (SBOM portability), F4 (Rust-free gate),
  F5 (reproducible root bundle), each proved by a fresh command in a fresh checkout, including a native Linux run.
* **One open blocker, new in this audit:** **F6** — `npm run test:all` fails on Node 22 with npm 10
  (`tests/m11-security-artifacts.test.mjs:129`), which is exactly the CI matrix leg that is red at `f726801`.
  Requirement 1 therefore fails, and `clean` requires every mandatory requirement to pass.
* **Requirements passed:** 2, 3, 4, 5, 6 (JSON/SQLite, PG CI-verified), 7 (offline), 8, 9, 10 (signing excepted), 11.
  **Failed:** 1, on one of two supported Node versions.
* **External-only:** M8/M10 live provider acceptance, PostgreSQL local evidence, release signing — none of which
  prevents release-candidate readiness; all of which prevent production acceptance.

Nothing in the engine, the scores, the locales, the lifecycle, the packaging or the performance numbers is against this
candidate. Fix F6 (one assertion or a pinned npm in CI), re-run `test:all` on Node 22, and this same evidence set
supports `clean`.
