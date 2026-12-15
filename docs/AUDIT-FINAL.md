# AUDIT-FINAL — independent re-audit of the release candidate at `0b278d5`

**Auditor role:** final independent re-auditor (session S22). Authored none of this code, none of the S21 fixes, and none
of the F6 fix.
**Commit audited:** `0b278d5216f412af4c5163d659bf8e91413cca1a` (`0b278d5`, "fix(ci): derive the SBOM expectation from the
lockfile") on `m7-parity`, fetched from `origin`.
**Scope of this pass:** F6 — its closure, its strictness, and the gates it affected. The rest of the candidate is
unchanged from `f726801` by construction: `git diff --stat f726801..0b278d5` is **one file**,
`tests/m11-security-artifacts.test.mjs` (+20/−7).
**Checkout:** `E:/tmp/wt-s23` — worktree on `hermes/s22-reaudit` merged with `origin/m7-parity` (`0b278d5`), `npm ci` →
`added 103 packages in 31s`. Clean-checkout rebuilds in `E:/tmp/wt-0b27` (detached at `0b278d5`) and `E:/tmp/wt-2a31`
(detached at `2a31cb9`).
**Host:** Windows 10, Node **v24.14.0**, npm **11.9.0**, Docker 29.4.3. Node 22 re-run: `node:22` → **v22.24.0, npm
10.9.9** — the bundled npm that CI's `22` leg uses, i.e. the exact configuration that failed at `f726801`.
**Verdict: `blocked`.**

F6 is **closed**, proved four ways (Node 22 suite, Node 22 full gate, CI 7/7, mutation strictness). One finding remains,
new and narrow: the committed release metadata was **not regenerated at `0b278d5`**, so a rebuild at this exact commit
reproduces **11 of 12** digests — the root source bundle still describes the tree at `2a31cb9`, which is the tree *before*
the F6 fix. One command at the tip regenerates it; nothing about the product is in question.

---

## 1. F6 — CLOSED

The old assertion compared the SBOM's registry component count to `npm audit`'s `prod + dev` counts, which npm 10 and
npm 11 compute differently (149 ≥ 100+71−20 was false; 149 ≥ 103+28−20 was true). The new assertion derives the
expectation from the same file the SBOM is generated from:

```js
const expected = new Set();                        // unique name@version from package-lock.json
for (const [key, meta] of Object.entries(lock.packages || {})) {
  if (!key || meta.link || !key.startsWith('node_modules/')) continue;
  if (!meta.version) continue;
  expected.add(`${meta.name || key.slice(key.lastIndexOf('node_modules/') + 14)}@${meta.version}`);
}
assert.equal(registry.length, expected.size, …);    // exact, no threshold
const missing = [...expected].filter((id) => !registry.some((c) => `${c.name}@${c.version}` === id));
assert.deepEqual(missing.slice(0, 5), [], …);       // every lockfile package present by name@version
```

Evidence, all fresh:

| Check | Command | Result |
|---|---|---|
| Windows, npm 11.9.0 | `node tests/m11-security-artifacts.test.mjs` | **`ALL 21 M11 SECURITY ARTIFACT CHECKS PASSED`**, exit 0 |
| **Node 22, npm 10.9.9** (the leg that was red) | `node:22` container, clean clone at `0b278d5`, `npm ci`, then the suite | **`ALL 21 … PASSED`**, **exit 0** |
| **Node 22, full gate** | same container, `npm run test:all` | **exit 0** — 63 npm script blocks, 863 check lines, 56 suite summaries, **0 failure lines** |
| Windows, full gate | `npm run test:all` in `E:/tmp/wt-s23` | **exit 0** — 63 blocks, 914 check lines, 59 summaries, **0 failure lines** |
| **CI at `0b278d5`** | [run 49660939762](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49660939762) | **`success`, 7/7 jobs** — `unit + integration (node 22)` ✅, `(node 24)` ✅, `rust` ✅, `real postgres` ✅, `browser acceptance` ✅, `github app` ✅, `security hygiene` ✅ |

That is the difference between "proved closed" and "hoped closed": the previously failing environment now passes both the
suite and the whole gate, and the project's own CI — red at `f726801` on exactly that leg (6/7) — is green here.

### The gate was not weakened — mutation test

Two deliberate corruptions of `sbom/youst-sbom.cdx.json`, each followed by the suite, then restored from git:

| Mutation | Suite result | Message |
|---|---|---|
| none (baseline) | **exit 0**, 21/21 | — |
| drop one registry component (`@emnapi/runtime@1.11.3`) | **exit 1** | `AssertionError: SBOM has 148 registry components, the lockfile installs 149 unique name@version packages` |
| bump one component's version (`@emnapi/runtime@1.11.3` → `99.99.99`) | **exit 1** | `AssertionError: SBOM is missing lockfile packages: @emnapi/runtime@1.11.3` |

The two mutations fail on the two different assertions (exact count, then set containment), so both halves bite. The file
was restored byte-identically: sha256 `b0c945eb…0963`, `git status` clean. `npm audit` is still executed and still gated
separately (0 critical; the accepted `next`/`postcss` pair documented) — the fix removed only the version-dependent
*count comparison*, not the audit.

---

## 2. F7 — OPEN (new, narrow; the only thing keeping this at `blocked`)

The release metadata describes a tree one commit older than the audited tip.

```
$ git diff --stat f726801..0b278d5
 tests/m11-security-artifacts.test.mjs | 27 ++++++++++++++++++++-------
```

`tests/` is tracked and the root source bundle is a `git archive` of the tracked tree, so changing that test changes the
bundle. `release/MANIFEST.json` / `release/CHECKSUMS.txt` were last generated at `2a31cb9` (`build.git.sha = 2a31cb9`,
`rootBundle.commit = 2a31cb9`) and were not regenerated at `0b278d5`.

Rebuild from a **clean detached checkout of `0b278d5`** (`E:/tmp/wt-0b27`, no audit files in that tree):

```
12 artifacts · 9388587 bytes total
# compare against the committed release/CHECKSUMS.txt
{ "committedDigests": 12, "identical": 11, "differ": ["youst-seo-for-html-0.1.0.tgz"] }

  rebuilt at 0b278d5 : 9,067,320 B  sha256 b5d5f331939d80e9bbbfda48191e5f268d1c01659c1e9362c2e9ff6607683de9
  committed          : 9,067,101 B  sha256 6a0997e3112aab945171550c62b4fa4a50030b7bddf0724ef9f6d9b9988c3fd5
```

The eleven installable package tarballs are **byte-identical**; only the root source bundle differs. And it is staleness,
not nondeterminism — rebuilding at the commit the manifest names reproduces everything:

```
$ cd E:/tmp/wt-2a31 (detached at 2a31cb9) && node tools/release/build.mjs …
12 artifacts · 9388368 bytes total
{ "rebuildCommit": "2a31cb9", "committed": 12, "identical": 12, "differ": [] }
```

So the committed digests are internally consistent and reproducible, but they certify the pre-fix source tree: a source
bundle published from `0b278d5` would (a) not verify against the committed `CHECKSUMS.txt`, and (b) contain the test file
that fails on npm 10. This is the same class as the original F5 — "the published checksum file cannot verify what the
customer receives" — now limited to the root bundle, caused purely by not re-running the generator.

**Fix:** one command at the tip, then re-check 12/12 —

```
node tools/release/build.mjs        # regenerates release/MANIFEST.json + release/CHECKSUMS.txt at 0b278d5
sha256sum -c release/CHECKSUMS.txt  # from a directory holding the rebuilt dist/
```

No product code, no packages, no gate changes.

---

## 3. The five blockers from `a8c7947`, and F6 — final status

| Blocker | Status @ `0b278d5` | Evidence |
|---|---|---|
| **F1** `@youst/integrations` unimportable from an install | **CLOSED** (unchanged since `f726801`) | 12 tarballs installed outside the repo → 72 exports incl. `createVault`; vault AES-256-GCM round-trip (`v1:`, 95-char blob) decrypts, wrong key fails |
| **F2** `@youst/github` unimportable | **CLOSED** (unchanged) | 35 exports; `/metadata` 10; the dynamic `@youst/core/lib/independent-analysis.mjs` import resolves and analyzes |
| **F3** SBOM platform-specific | **CLOSED** (unchanged) | `sbom.mjs --check` exit 0 on Windows **and** Linux; Linux regeneration byte-identical (`b0c945eb…`) |
| **F4** packaging gate needed Rust | **CLOSED** (unchanged) | `verify-install.mjs` 39/39 VERIFIED with no cargo/rustc resolvable at all |
| **F5** root-bundle digest not reproducible | **CLOSED as specified, but see F7** | 12/12 at the commit the manifest names (`2a31cb9`); **11/12 at the audited tip** because the metadata was not regenerated |
| **F6** gate red on Node 22 / npm 10 | **CLOSED** | §1 — Node 22 suite 21/21 and `test:all` exit 0; CI 7/7 at `0b278d5`; mutations still fail the suite |

F1–F4 were not re-executed at this SHA: the tree is byte-identical to `f726801` for every file those checks touch
(`git diff --stat` shows one test file). I state that plainly rather than presenting inherited results as fresh ones.

---

## 4. Requirement table

| # | Requirement | Real result at `0b278d5` | Verdict |
|---|---|---|---|
| 1 | Clean install + full gate | Windows **exit 0** (63 blocks / 914 checks); **Node 22 exit 0** (63 blocks / 863 checks); Linux `node:24` exit 0 (from the `f726801` pass, identical tree) | **PASS** |
| 2 | Mandatory inventory | `ALL 51 M7 CI INVENTORY CHECKS PASSED`; independent checker 12/12 reachable (unchanged tree) | **PASS** |
| 3 | Runtime independence | 0 `yoastseo` in manifests, lockfile, node_modules, bundle; `rust-wasm` / `rust-score` | **PASS** |
| 4 | CLI vs API | 82 = 82, 59 = 59, 81 = 81; readability 40 ×3; even/missing/even; 0 failures | **PASS** |
| 5 | Arabic and English | locale 18; scan-locale 29; browser 18 passed locally; CI `browser acceptance` ✅ | **PASS** |
| 6 | Persistence and revisions | 18/18 JSON + SQLite; PostgreSQL CI-only — `real postgres` ✅ at `0b278d5` | **PASS** |
| 7 | M9 / M8 / M10 | 20 / 41 / 41 + 26 offline; live providers blocked | **PASS offline** |
| 8 | Packaging from an installed copy | 11 workspace tarballs byte-identical to the committed digests and installable; `verify-install` 39/39 | **PASS for the packages · F7 for the source bundle** |
| 9 | Data lifecycle | 20/20; PostgreSQL CI-bound | **PASS** |
| 10 | Security | m2 26/18/3 (53 = 53 routes), row18 10, audit 0 critical (1 high + 1 moderate accepted, dev-only), secret scan 0/431 files, SBOM consistent on both platforms, 0 signature files | **PASS · signing PENDING** |
| 11 | Performance and size | cold 12.05 ms, warm **p50 1.64 / p95 2.42 / p99 3.03 ms** (250 iterations); wasm 167,185 B raw / 71,364 B gzip | **PASS** |
| 12 | Artifacts reproducible from the audited commit | **11/12** at `0b278d5`; 12/12 at `2a31cb9` | **FAIL — F7** |

---

## 5. Milestone matrix

| Milestone | Status at `0b278d5` |
|---|---|
| **M0** package independence | **PASS** — 12 tarballs install outside the repo; core 32 / integrations 72 / github 35 exports; vault round-trip; 0 relative cross-package import specifiers |
| **M1** persistence | **PASS** — 18/18 JSON+SQLite; PostgreSQL CI-green at this commit |
| **M2** API / auth / isolation | **PASS** — 26 / 18 / 3 (53 = 53 routes) / 10 deny-by-default |
| **M3** installer + plugin SDK | **PASS** — 15 / 10 / 5 / 8 / 7 |
| **M4** embedded editor | **PASS** — 10 / 11; browser 18 passed |
| **M5** settings + templates | **PASS** — 12 / 6 |
| **M6** frameworks / adapters | **PASS within declared limits** — real Next/Express on the green node-24 CI leg |
| **M7** engine + parity | **PASS at declared scope** — parity 33/18/0/4; 12/12 mandatory suites; CLI = API; 0 `yoastseo`; wasm 6/6 |
| **M8** GitHub App | **offline PASS · live BLOCKED** — 41/41 offline |
| **M9** multi-site | **PASS** — 20/20 |
| **M10** integrations + sitemaps | **offline PASS · providers BLOCKED** — 41 + 26, no network |
| **M11** packaging / security / supply chain | **PARTIAL** — gate green on every supported Node (F6 closed), install 39/39; **release metadata stale at the tip (F7)**; signing PENDING |

---

## 6. Artifacts at `0b278d5`

| File | Bytes | sha256 (committed) | Reproduces at `0b278d5`? |
|---|---|---|---|
| `dist/youst-adapters-0.1.0.tgz` | 7,661 | `6724ee5212b4cd02f2ad7b29e04d3cab69fd17c0c9d0656497d803ee62273e24` | yes |
| `dist/youst-auth-1.0.0.tgz` | 30,444 | `ad0998606b15b45fa45af1364bbc855646e15a21d8d30c2ada264d16ac9e1993` | yes |
| `dist/youst-cli-1.0.0.tgz` | 9,046 | `26694c6b4709706688ebe223d22245b516f02bbad7b04fd67071bf6b057f0788` | yes |
| `dist/youst-core-1.0.0.tgz` | 158,082 | `bfdb40bcf83a20db72542da013c438fbde0b5ea7f9de69930003770986aa3a75` | yes |
| `dist/youst-editor-1.0.0.tgz` | 26,850 | `e56c4377b282d7370517ce61066358ef858bb0a596c85398c4c766dd27a04b76` | yes |
| `dist/youst-github-1.0.0.tgz` | 29,076 | `1f3b3836e3ca865981be19f4054edf0d4fee5c22e4e97d77af93c46144a19de9` | yes |
| `dist/youst-installer-1.0.0.tgz` | 10,539 | `6afe8394f45399ea24e093abceb1fa0a5b862995760939330d00921fb37047bc` | yes |
| `dist/youst-integrations-1.0.0.tgz` | 27,502 | `958b1bc6c2e347b01a50db96f381f2c68b4aa7bc680b0d67583ec86548a4612c` | yes |
| `dist/youst-next-1.0.0.tgz` | 4,072 | `35309a9c0628649585f69a2900bbaade821e38d012de0be87ac7a16643ce3e6a` | yes |
| `dist/youst-plugin-sdk-1.0.0.tgz` | 3,320 | `86187bf3fd62a347360d910066da4a62f16b749c1dcf8dd4ba23d162f181ad64` | yes |
| `dist/youst-store-1.0.0.tgz` | 14,675 | `60656c2fdd3d5da40cd687c5b62cc0c27dafc9b1aa2cd1fa16c3e6df7d5ea8ba` | yes |
| `dist/youst-seo-for-html-0.1.0.tgz` | 9,067,101 | `6a0997e3112aab945171550c62b4fa4a50030b7bddf0724ef9f6d9b9988c3fd5` | **no — rebuilds to `b5d5f331939d80e9bbbfda48191e5f268d1c01659c1e9362c2e9ff6607683de9`, 9,067,320 B** |

Committed total **9,388,368 B**; rebuild at the tip **9,388,587 B**. WASM inside `@youst/core` and the root bundle:
167,185 B, sha256 `223e0f87b9b79c2d92e4a4c00abaf81bcdf1a4f9c24e4e1b6806d4f0b9d6988b`, unchanged.

---

## 7. What I could not verify

| Item | Why | What would settle it |
|---|---|---|
| CI job **logs** | `…/actions/jobs/<id>/logs` → 403 without a token; the public run/job *conclusions* were used instead | a token with `actions:read` |
| `npm run test:rust` locally | no installed rustup toolchain on this host | CI job `rust component` — ✅ at `0b278d5` |
| Real PostgreSQL locally | no server on `127.0.0.1:5432` | CI job `real postgres` — ✅ at `0b278d5` |
| Live M8 GitHub App / M10 GSC / PSI / CrUX / IndexNow | no credentials (`docs/EXTERNAL-CREDENTIALS.md` lists all PENDING) | provider credentials + sandbox |
| Release signature | no signing key exists | owner produces a detached signature |
| F1–F4 re-execution at this SHA | tree byte-identical to `f726801` for every file those checks touch | re-run at the next SHA that changes product code |

---

## 8. External blockers — unchanged

M8 live GitHub App, M10 GSC, M10 PSI/CrUX, M10 IndexNow: **EXTERNALLY BLOCKED** (no credentials). PostgreSQL local:
**CI-BOUND** (green at this commit). Release signing: **PENDING** (no key; `CHECKSUMS.txt` gives integrity, not
authenticity). None prevents **release-candidate readiness**; all except PostgreSQL **prevent production acceptance**.

---

## 9. Verdict

**`blocked`** — on F7 alone.

* **F6: CLOSED.** Node 22 (npm 10.9.9) passes the suite 21/21 and the full `test:all`; Windows and Linux node-24 pass;
  CI at `0b278d5` is **7/7 green**, including the leg that was red at `f726801`. The new assertion is exact and still
  bites: dropping a component and bumping a version both fail the suite.
* **F1–F4: CLOSED**, unchanged from `f726801` (identical bytes).
* **F5: closed for the commit it names**, but the metadata was not regenerated at `0b278d5`, so a rebuild at the audited
  tip reproduces **11/12** — the published source bundle would predate the fix and fail its own checksum file. **That is
  F7**, one `node tools/release/build.mjs` run away.
* Regenerate the release metadata at `0b278d5`, confirm 12/12, and this evidence set — green 7/7 CI and a Node 22 gate
  included — supports `clean`.
