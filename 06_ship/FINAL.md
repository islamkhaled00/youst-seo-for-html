# FINAL — release candidate `f726801`, re-audited independently (session S22)

**Verdict: `blocked`.** The five blockers from `a8c7947` are **all closed** and every product requirement passes. One
gate defect remains: `npm run test:all` fails on **Node 22** (npm 10), which is the CI leg that is red at this commit.
Fix that one assertion (or pin npm in CI) and this evidence set supports `clean`.

| | |
|---|---|
| Audited commit | **`f726801199bafaec0a90c6a11c0aa8760b6f1f46`** (`f726801`) on `m7-parity` |
| Audit branch | `hermes/s22-reaudit` — fresh worktree `E:/tmp/wt-s22` from `origin/m7-parity`, `npm ci` (103 packages) |
| Method | fresh checkout → full gate → five blocker reproductions → install outside the repo → Linux (`node:24`, `node:22`) → fresh-clone rebuild → performance |
| Local gate (Windows, Node 24.14.0 / npm 11.9.0) | `npm run test:all` → **exit 0**, 63 suites, 914 check lines, 0 failures |
| Linux gate (`node:24`, v24.24.0) | `npm run test:all` → **exit 0** |
| Linux gate (`node:22`, v22.24.0 / npm **10.9.9**) | `npm run test:all` → **exit 1** at `tests/m11-security-artifacts.test.mjs:129` — **F6** |
| CI at this commit | **[run 49648348746](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49648348746) → `failure`, 6/7 jobs** (only `unit + integration (node 22)`) |
| Signed | **NO — PENDING.** No signing key; no `*.sig`/`*.asc`/`*.p7s` anywhere in the tree. |

---

## 1. The five blockers — closed, with evidence

| Blocker @ `a8c7947` | Status | Evidence |
|---|---|---|
| **F1** `@youst/integrations` unimportable from an install | **CLOSED** | installed outside the repo: 72 exports, `createVault` present; vault AES-256-GCM round-trip (`v1:` blob, 95 chars) decrypts to the plaintext; a wrong key fails |
| **F2** `@youst/github` unimportable (sibling imports) | **CLOSED** | 35 exports from the package root, 10 from `@youst/github/metadata`; the dynamic `@youst/core/lib/independent-analysis.mjs` import in `workflow.mjs` resolves and analyzes |
| **F3** SBOM stale on Linux ⇒ gate red | **CLOSED** | `sbom.mjs --check` exit 0 on Windows **and** Linux (`node:24`); Linux regeneration byte-identical to the committed file (`b0c945eb…`) |
| **F4** packaging gate needed Rust on the host | **CLOSED** | `verify-install.mjs` → **39/39, VERIFIED** with `cargo`/`rustc` stripped from `PATH` (and with no Rust installed at all — the committed manifest's evidence recorded `rustRemovedFromPath: 2`, my run had `0`); Linux `test:all` exit 0 with no Rust in the image |
| **F5** root-bundle digest not reproducible | **CLOSED** | rebuild from a **fresh clone**: 12/12 digests = `release/CHECKSUMS.txt`, root bundle included; `sha256sum -c` all OK; a native Linux clone is **byte-identical** to the Windows build |
| **F6** *(new)* gate red on Node 22 / npm 10 | **OPEN** | `node:22`: `test:all` exit 1 — `SBOM has 149 registry components, npm reports 100 prod + 71 dev` (npm 11 on the same Node 22 → pass) |

Zero monorepo-relative **import specifiers** remain in either package (`grep` finds only two prose comments that explain
why the relative form is banned).

---

## 2. Milestone matrix

| Milestone | Status at `f726801` | Evidence |
|---|---|---|
| **M0** package independence | **PASS** (was REGRESSED) | 12 tarballs install outside the repo; core 32 / integrations 72 / github 35 exports; vault round-trip |
| **M1** persistence | **PASS** | keyphrase persistence 18/18 (9 JSON + 9 SQLite); PostgreSQL CI-only (green) |
| **M2** API / auth / isolation | **PASS** | m2-auth 18 · m2-security 26 · m2-contract 3 (53 = 53 routes) · row18 10 |
| **M3** installer + plugin SDK | **PASS** | m3-installer 15 · m3-sdk 10 · m3-host 5 · m6-installer 8 · lifecycle 7 |
| **M4** embedded editor | **PASS** | m4-editor 10 · m4-editor-http 11 · browser 18 passed (local Chromium + CI) |
| **M5** settings + templates | **PASS** | m5-settings 12 · m5-apply 6 |
| **M6** frameworks / adapters | **PASS within declared limits** | adapters 11 · cache 11 · isr 8 · packaged 6; real Next/Express on the green node-24 CI leg |
| **M7** independent engine + parity | **PASS at declared scope** | parity 33 ok / 18 partial / 0 missing / 4 unverified; 12/12 mandatory suites; CLI = API (82/59/81); 0 `yoastseo`; wasm 6/6 |
| **M8** GitHub App | **offline PASS · live BLOCKED** | 41/41 offline; package imports and runs from an install; credentials absent |
| **M9** multi-site | **PASS** | 20/20 |
| **M10** integrations + sitemaps | **offline PASS · providers BLOCKED** | 41 integrations + 26 sitemaps/robots, no network |
| **M11** packaging / security / supply chain | **PARTIAL** | packaging + reproducibility VERIFIED; security 21/21 on npm 11, **fails on npm 10 (F6)**; signing PENDING |

---

## 3. Artifacts (built at `f726801`, all reproduced from a fresh clone)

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
| `dist/youst-seo-for-html-0.1.0.tgz` | 9,067,101 | `6a0997e3112aab945171550c62b4fa4a50030b7bddf0724ef9f6d9b9988c3fd5` |

**12 artifacts · 9,388,368 bytes.** WASM: 167,185 B raw / 71,364 B gzip / 61,375 B brotli — under the 300 KiB budget.
Cold analysis 12.05 ms; warm **p50 1.64 ms, p95 2.42 ms** (250 iterations, 20 warm-ups, installed copy).

---

## 4. What remains before shipping

1. **Close F6** — make the SBOM-vs-`npm audit` count assertion npm-version independent (or pin `npm@11` in CI's
   node-22 job), then re-run `npm run test:all` on Node 22. Everything else in this candidate already passes.
2. **Sign the artifacts** — `release/MANIFEST.json → signing.status = "PENDING"`; a detached signature is required for
   authenticity (the checksums give integrity only).
3. **Production acceptance only** (not release-candidate readiness): live M8 GitHub App, live M10 GSC / PSI / CrUX /
   IndexNow, and a PostgreSQL acceptance run on the target server. All are externally blocked on credentials or
   infrastructure, and none of them is a product defect.

Full evidence: `docs/AUDIT-FINAL.md`; machine-readable: `release/AUDIT-REPORT.json`.
