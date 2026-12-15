# FINAL — release candidate `0b278d5`, re-audited independently (session S22)

**Verdict: `blocked` — on one narrow, one-command item (F7).**

**F6 is closed.** The gate is now green on both Node versions CI runs, locally and in CI (7/7 jobs). What remains is
release hygiene: `release/MANIFEST.json` / `release/CHECKSUMS.txt` were not regenerated at this SHA, so a rebuild at
`0b278d5` reproduces 11 of 12 digests (the root source bundle still describes `2a31cb9`, the tree before the fix).

| | |
|---|---|
| Audited commit | **`0b278d5216f412af4c5163d659bf8e91413cca1a`** (`0b278d5`) on `m7-parity` |
| Audit branch | `hermes/s22-reaudit` — fresh worktree `E:/tmp/wt-s23` merged with `origin/m7-parity`, `npm ci` (103 packages) |
| Change since `f726801` | **one file**: `tests/m11-security-artifacts.test.mjs` (+20/−7) |
| Gate — Windows (Node 24.14.0 / npm 11.9.0) | `npm run test:all` → **exit 0** — 63 blocks, 914 check lines, 0 failures |
| Gate — **Node 22** (v22.24.0 / **npm 10.9.9**, the leg that was red) | `npm run test:all` → **exit 0** — 63 blocks, 863 check lines, 0 failures |
| CI at this commit | **[run 49660939762](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49660939762) → `success`, 7/7 jobs** (node 22 ✅, node 24 ✅, rust ✅, real postgres ✅, browser ✅, github app ✅, security ✅) |
| Signed | **NO — PENDING.** No signing key; no `*.sig`/`*.asc`/`*.p7s` anywhere in the tree. |

---

## 1. F6 — CLOSED

`tests/m11-security-artifacts.test.mjs` no longer compares the SBOM to `npm audit`'s version-dependent prod/dev counts.
It now requires the SBOM's registry component set to equal the unique `name@version` set in `package-lock.json` — exact
equality plus set containment, computed from the same file the SBOM is generated from.

| Evidence | Result |
|---|---|
| Suite, Windows (npm 11) | `ALL 21 M11 SECURITY ARTIFACT CHECKS PASSED`, exit 0 |
| Suite, **Node 22 / npm 10.9.9** | `ALL 21 … PASSED`, **exit 0** |
| Full gate, **Node 22** | **exit 0** (63 blocks, 863 checks, 0 failures) |
| Full gate, Windows | **exit 0** (63 blocks, 914 checks, 0 failures) |
| CI @ `0b278d5` | **7/7 success** — the node-22 leg that failed at `f726801` is green |

**The gate was not weakened.** Two corruptions of `sbom/youst-sbom.cdx.json`, suite run after each, file restored from git:

| Mutation | Result |
|---|---|
| drop one registry component (`@emnapi/runtime@1.11.3`) | **exit 1** — `SBOM has 148 registry components, the lockfile installs 149 unique name@version packages` |
| bump one version (`@emnapi/runtime@1.11.3` → `99.99.99`) | **exit 1** — `SBOM is missing lockfile packages: @emnapi/runtime@1.11.3` |
| restore | sha256 `b0c945eb…0963`, `git status` clean |

The two mutations trip two different assertions, so both halves bite. `npm audit` is still run and still gated.

---

## 2. F7 — OPEN: release metadata not regenerated at this SHA

`tests/` is tracked, so changing the test changes the root source bundle. The metadata was last generated at `2a31cb9`:

| Build | Artifacts | Total |
|---|---|---|
| committed `CHECKSUMS.txt` (packed at `2a31cb9`) | 12 | 9,388,368 B |
| rebuild at **`0b278d5`** (clean detached checkout) | **11/12 identical** | 9,388,587 B |
| rebuild at `2a31cb9` (the commit the manifest names) | **12/12 identical** | 9,388,368 B |

Only the root source bundle differs:

```
0b278d5 rebuild : 9,067,320 B  b5d5f331939d80e9bbbfda48191e5f268d1c01659c1e9362c2e9ff6607683de9
committed       : 9,067,101 B  6a0997e3112aab945171550c62b4fa4a50030b7bddf0724ef9f6d9b9988c3fd5
```

All eleven installable packages are byte-identical and verify. The consequence is that a source bundle published from
this commit would not verify against `CHECKSUMS.txt` and would still contain the npm-10-failing test.

**Fix (one command, no code):**

```
node tools/release/build.mjs        # regenerate MANIFEST.json + CHECKSUMS.txt at 0b278d5
sha256sum -c release/CHECKSUMS.txt  # expect 12/12
```

---

## 3. Blocker status — all six

| Blocker | Status |
|---|---|
| **F1** `@youst/integrations` unimportable from an install | **CLOSED** — 72 exports; vault round-trip through the installed copy |
| **F2** `@youst/github` unimportable | **CLOSED** — 35 exports; `/metadata` 10; dynamic `@youst/core` import runs |
| **F3** SBOM platform-specific | **CLOSED** — `--check` exit 0 on Windows and Linux; byte-identical regeneration |
| **F4** gate needed Rust on the host | **CLOSED** — `verify-install` 39/39 with no cargo/rustc resolvable |
| **F5** root-bundle digest not reproducible | **CLOSED for the commit it names** (12/12 at `2a31cb9`); **11/12 at the tip** → F7 |
| **F6** gate red on Node 22 / npm 10 | **CLOSED** — Node 22 suite + full gate green; CI 7/7; mutations still fail |

F1–F4 were not re-executed at this SHA because the tree is byte-identical to `f726801` for every file they touch.

---

## 4. Milestone matrix

| Milestone | Status at `0b278d5` |
|---|---|
| **M0** package independence | **PASS** — 12 tarballs install outside the repo; core 32 / integrations 72 / github 35 exports; 0 relative cross-package imports |
| **M1** persistence | **PASS** — 18/18 JSON+SQLite; PostgreSQL CI-green |
| **M2** API / auth / isolation | **PASS** — 26 / 18 / 3 (53 = 53 routes) / 10 |
| **M3** installer + plugin SDK | **PASS** — 15 / 10 / 5 / 8 / 7 |
| **M4** embedded editor | **PASS** — 10 / 11; browser 18 passed |
| **M5** settings + templates | **PASS** — 12 / 6 |
| **M6** frameworks / adapters | **PASS within declared limits** |
| **M7** engine + parity | **PASS at declared scope** — parity 33/18/0/4; 12/12 suites; CLI = API 82/59/81; 0 `yoastseo`; wasm 6/6 |
| **M8** GitHub App | **offline PASS · live BLOCKED** — 41/41 offline |
| **M9** multi-site | **PASS** — 20/20 |
| **M10** integrations + sitemaps | **offline PASS · providers BLOCKED** — 41 + 26 |
| **M11** packaging / security / supply chain | **PARTIAL** — gate green everywhere (F6 closed); install 39/39; metadata stale (F7); signing PENDING |

---

## 5. Artifacts (committed digests; 11/12 reproduce at this SHA)

| File | Bytes | sha256 |
|---|---|---|
| `dist/youst-adapters-0.1.0.tgz` | 7,661 | `6724ee5212b4cd02f2ad7b29e04d3cab69fd17c0c9d0656497d803ee62273e24` |
| `dist/youst-auth-1.0.0.tgz` | 30,444 | `ad0998606b15b45fa45af1364bbc855646e15a21d8d30c2ada264d16ac9e1993` |
| `dist/youst-cli-1.0.0.tgz` | 9,046 | `26694c6b4709706688ebe223d22245b516f02bbad7b04fd67071bf6b057f0788` |
| `dist/youst-core-1.0.0.tgz` | 158,082 | `bfdb40bcf83a20db72542da013c438fbde0b5ea7f9de69930003770986aa3a75` |
| `dist/youst-editor-1.0.0.tgz` | 26,850 | `e56c4377b282d7370517ce61066358ef858bb0a596c85398c4c766dd27a04b76` |
| `dist/youst-github-1.0.0.tgz` | 29,076 | `1f3b3836e3ca865981be19f4054edf0d4fee5c22e4e97d77af93c46144a19de9` |
| `dist/youst-installer-1.0.0.tgz` | 10,539 | `6afe8394f45399ea24e093abceb1fa0a5b862995760939330d00921fb37047bc` |
| `dist/youst-integrations-1.0.0.tgz` | 27,502 | `958b1bc6c2e347b01a50db96f381f2c68b4aa7bc680b0d67583ec86548a4612c` |
| `dist/youst-next-1.0.0.tgz` | 4,072 | `35309a9c0628649585f69a2900bbaade821e38d012de0be87ac7a16643ce3e6a` |
| `dist/youst-plugin-sdk-1.0.0.tgz` | 3,320 | `86187bf3fd62a347360d910066da4a62f16b749c1dcf8dd4ba23d162f181ad64` |
| `dist/youst-store-1.0.0.tgz` | 14,675 | `60656c2fdd3d5da40cd687c5b62cc0c27dafc9b1aa2cd1fa16c3e6df7d5ea8ba` |
| `dist/youst-seo-for-html-0.1.0.tgz` | 9,067,101 | `6a0997e3112aab945171550c62b4fa4a50030b7bddf0724ef9f6d9b9988c3fd5` — **rebuilds to `b5d5f331…07683de9` at this SHA** |

WASM: 167,185 B raw / 71,364 B gzip. Cold analysis 12.05 ms; warm **p50 1.64 ms, p95 2.42 ms**.

---

## 6. Before shipping

1. **Regenerate the release metadata at `0b278d5`** (`node tools/release/build.mjs`), confirm 12/12 — closes F7, the only
   open item.
2. **Sign the artifacts** — `signing.status = "PENDING"`; checksums give integrity, not authenticity.
3. **Production acceptance only** (not release-candidate readiness): live M8 GitHub App, live M10 GSC / PSI / CrUX /
   IndexNow, and a PostgreSQL acceptance run on the target server. All externally blocked; none is a product defect.

Full evidence: `docs/AUDIT-FINAL.md`; machine-readable: `release/AUDIT-REPORT.json`.
