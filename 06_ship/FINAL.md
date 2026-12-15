# FINAL — release candidate `a8c7947`, audited independently (session S20)

**Verdict: `blocked`.** Do not ship. Three reproducible defects keep it blocked; everything the engine does is verified.
Full evidence in `docs/AUDIT-FINAL.md`; machine-readable decisions in `release/AUDIT-REPORT.json`.

| | |
|---|---|
| Audited commit | **`a8c79479ece6a357b9382b41e24c418d3651614d`** (`a8c7947`) on `m7-parity` |
| Audit branch | `hermes/s20-final-audit` (created from `origin/m7-parity` in a fresh worktree, `E:/tmp/wt-s20`) |
| Audit method | fresh checkout → `npm ci` → full gate → independent re-checks → install outside the repo → Linux re-run in `node:24` |
| Local gate (Windows) | `npm run test:all` → **exit 0**, 62 suites, 878 check lines |
| CI gate on this commit | **[run 49592144296](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49592144296) → `failure`, 5/7 jobs** |
| Signed | **NO — PENDING.** No signing key; no signature-shaped file exists anywhere in the tree. |

---

## 1. Milestone matrix

| Milestone | Status at `a8c7947` | Evidence from this audit |
|---|---|---|
| **M0** — package independence | **REGRESSED** (F1, F2) | The claim was "all `../../../` removed from packages; tarball install works". `@youst/integrations` and `@youst/github` still import siblings by monorepo-relative path and throw `ERR_MODULE_NOT_FOUND` from an installed copy. |
| **M1** — persistence | **PASS** | store 20/20; keyphrase persistence 18/18 (9 JSON + 9 SQLite) incl. revision keeps its list, rollback restores, survives restart. |
| **M2** — API/auth/isolation | **PASS** | m2-auth 18, m2-security 26, m2-api-contract 3 (53 routes = 53 documented), ssrf 10, row18 10. |
| **M3** — installer + plugin SDK | **PASS** | m3-installer 15, m3-sdk 10, m3-host 5, m6-installer 8, m6-installer-lifecycle 7 (`m3-e2e` is a CI-only step). |
| **M4** — embedded editor | **PASS** | m4-editor 10, m4-editor-http 11, browser 18/18 against real Chromium. |
| **M5** — settings + templates | **PASS** | m5-settings 12, m5-apply 6. |
| **M6** — frameworks/adapters | **PASS within declared limits** | adapters 11, cache 11, isr 8, packaged 6; real Next.js and real Express are CI-only steps (`test:m6-next`, `test:m6-express`) and did not run at this commit because `test:all` failed first. |
| **M7** — independent engine + parity | **PASS at the declared scope** | parity `33 ok / 18 partial / 0 missing / 4 unverified` of 55; 12 mandatory suites reachable; CLI/API agree on 3 pages; 0 `yoastseo`. |
| **M8** — GitHub App | **offline PASS · live BLOCKED · package unusable (F2)** | 41/41 offline (JWT, HMAC, dedupe, caching, permission refusal, PR assembly); live acceptance needs credentials; the shipped package cannot be imported. |
| **M9** — multi-site | **PASS** | 20/20. |
| **M10** — integrations + sitemaps/robots | **offline PASS · providers BLOCKED** | 41 integrations + 26 sitemaps/robots, no network used; live GSC/PSI/CrUX/IndexNow acceptance needs credentials. |
| **M11** — packaging, security, supply chain | **FAIL** | Security artifacts 19/19 on Windows, but the SBOM is platform-specific so the Linux/CI gate is red (F3); the packaging gate demands a Rust toolchain on the certifying host (F4); the root bundle digest is not reproducible (F5); signing PENDING. |

---

## 2. CI — what was actually observed

Queried anonymously through the GitHub API (`/actions/runs`, `/actions/runs/:id/jobs`, `/check-runs`):

| Run | Commit | Branch | Result |
|---|---|---|---|
| [49592144296](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49592144296) | **`a8c7947` (the RC)** | `m7-parity` | **failure — 5/7 jobs.** `rust`, `browser acceptance`, `github app`, `security hygiene`, `real postgres` = success; **`unit + integration (node 22)` and `(node 24)` failed at step `npm run test:all`** (annotations: exit code 1) |
| [49557625593](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49557625593) | `8b01fdc` | `m7-parity` | success (7/7) — quoted by earlier sessions as the green baseline |
| [49562102560](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49562102560) | `75dac9d` | `m7-parity` | success (7/7) |
| [49590057254](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49590057254) | `87cdb9d` | `hermes/s19-packaging` | success (7/7) |
| [49577546594](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49577546594) | `fa2d8be` | `hermes/s19-security-docs` | success (7/7) |
| [49579464367](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49579464367) | `d98143f` | `hermes/s19-security-docs` | success (7/7) |

**Why the earlier greens were not the same gate:** no commit before `a8c7947` wires `test:m11-packaging` /
`test:m11-security` into `test:all` (`grep -c test:m11-` on `package.json` → 0 at `8b01fdc`, `87cdb9d`, `fa2d8be`;
**2** at `a8c7947`). Both S19 suites had never run on a Linux runner. The integration wired them in and the runner failed
them — reason reproduced locally in a `node:24` container on the exact tree: `tests/m11-security-artifacts.test.mjs` →
`sbom/youst-sbom.cdx.json is stale` (the committed SBOM can only be current on the OS that generated it, win32).
CI job logs are `403` without a token, so the cause was established by reproduction, not by reading the log.

---

## 3. Artifacts (rebuilt from this commit, `node tools/release/build.mjs`)

11 of 12 tarballs are **byte-identical** to the committed `release/CHECKSUMS.txt`; the root source bundle is not (F5).

| Artifact | Bytes | sha256 | Reproduces committed digest |
|---|---:|---|---|
| `dist/youst-adapters-0.1.0.tgz` | 7,661 | `6724ee5212b4cd02f2ad7b29e04d3cab69fd17c0c9d0656497d803ee62273e24` | yes |
| `dist/youst-auth-1.0.0.tgz` | 30,474 | `93a81346343f955401cce0f8cdfbbeff1e04d468128e2d0680e5983db07da249` | yes |
| `dist/youst-cli-1.0.0.tgz` | 9,046 | `26694c6b4709706688ebe223d22245b516f02bbad7b04fd67071bf6b057f0788` | yes |
| `dist/youst-core-1.0.0.tgz` | 158,082 | `bfdb40bcf83a20db72542da013c438fbde0b5ea7f9de69930003770986aa3a75` | yes |
| `dist/youst-editor-1.0.0.tgz` | 26,876 | `9c3602b20e77e4b3efc0b5a9b91792a0473f73b78dbfd20582936a00848c553c` | yes |
| `dist/youst-github-1.0.0.tgz` | 28,976 | `c01784c9f8cf179c06ab45e7d1de4503abdc6e41664ace3a0ea1b4316e521dd8` | yes |
| `dist/youst-installer-1.0.0.tgz` | 10,539 | `6afe8394f45399ea24e093abceb1fa0a5b862995760939330d00921fb37047bc` | yes |
| `dist/youst-integrations-1.0.0.tgz` | 27,354 | `b97e25647b57a2f90a361590a0ee532ead60feec6a7d913719c69a0480ff8c3b` | yes |
| `dist/youst-next-1.0.0.tgz` | 4,072 | `35309a9c0628649585f69a2900bbaade821e38d012de0be87ac7a16643ce3e6a` | yes |
| `dist/youst-plugin-sdk-1.0.0.tgz` | 3,320 | `86187bf3fd62a347360d910066da4a62f16b749c1dcf8dd4ba23d162f181ad64` | yes |
| `dist/youst-store-1.0.0.tgz` | 14,675 | `60656c2fdd3d5da40cd687c5b62cc0c27dafc9b1aa2cd1fa16c3e6df7d5ea8ba` | yes |
| `dist/youst-seo-for-html-0.1.0.tgz` | 9,040,089 | `dd56232e515e86737f2eca29c0f73f3fe28427b8f4bd2695d0f7d75934b03e49` | **no** (committed `68def739…`, MANIFEST stamped `7d09710`) |

WASM artifact (both copies, byte-identical): **167,185 B**, sha256 `223e0f87b9b79c2d92e4a4c00abaf81bcdf1a4f9c24e4e1b6806d4f0b9d6988b`,
gzip **71,364 B**, brotli **61,375 B** → **under the 300 KiB budget** (163.3 KiB raw / 69.7 KiB gzip).

Install-proof status from the fresh project outside the repo: **`@youst/core` yes · `@youst/integrations` NO · `@youst/github` NO**
(plus `@youst/adapters`, `auth`, `editor`, `installer`, `next`, `plugin-sdk`, `store`, `cli`, `integrations/sitemaps`,
`github/webhooks` = yes; `integrations/vault`, `github/metadata` = no).

---

## 4. Remaining partial capabilities (not blockers, must be sold as such)

* **M7 parity is 33/55 full.** 18 rows are partial and 4 unverified (`node scripts/parity-stats.mjs --check`). Content
  intelligence ships as a library with 43 passing checks but **no UI/API consumer** (parity row stays partial).
* **Server/HTTP API is not packaged.** A tarball-only install has no API process; the HTTP contract is covered by the
  repository's own suites only.
* **PostgreSQL** is exercised only in CI (`real postgres` job). Local/packaged runs use JSON or SQLite.
* **Real Next.js and real Express** end-to-end steps are CI-only and did not run at this commit.
* **`test:overrides` / `test:scan` / `test:server` / `test:py`** need the Windows fixture path `E:/_youst_site_out`; on a
  Linux runner they print `skip:` and exit 0 — CI green without that coverage.
* **Dependency advisories:** 2 (1 high `postcss ≤8.5.22` through the devDependency `next`, 1 moderate), 0 critical,
  accepted in `docs/M11-ACCEPTANCE.md` §2.1; the fix is `next@16.5.1` (semver-major).

---

## 5. External blockers (credentials/keys, not product defects)

| # | Blocker | Needed | Reference |
|---|---|---|---|
| 1 | M8 GitHub App live acceptance | `GITHUB_APP_ID`, private key, `GITHUB_WEBHOOK_SECRET`, sandbox installation | `docs/EXTERNAL-CREDENTIALS.md` §1 |
| 2 | M10 Google Search Console | service account + property + restricted-user grant | §2 |
| 3 | M10 PageSpeed Insights / CrUX | API key with both APIs enabled | §3 |
| 4 | M10 IndexNow | key + verified host serving `/<key>.txt` | §4 |
| 5 | Release signing | a signing key and a signing step | `release/README.md` |

---

## 6. Required owner approvals before this can ship

1. **Fix F1/F2** (sibling imports in `@youst/integrations` and `@youst/github`) and re-run the install proof — no
   customer can use those two packages as shipped.
2. **Fix F3/F4** and get a **green `npm run test:all` on Linux at a new commit** — the RC cannot be released on a red CI.
3. **Regenerate `release/MANIFEST.json` + `CHECKSUMS.txt` at the release commit** (F5), and decide whether the 9.0 MB
   root source bundle is a deliverable at all.
4. **Produce the detached signature** and a published checksum URL; signing is PENDING and must not be simulated.
5. **Decide the M7 partial rows** (18 partial / 4 unverified) and the un-packaged `server/` as accepted limitations — or
   close them before release.
6. **M8/M10 live acceptance** by providing the credentials listed above; otherwise the release notes must keep saying
   "offline-verified, provider acceptance pending".
7. **Merge to `main` and publishing remain the owner's call.** This audit does not merge, tag or publish anything.

---

## 7. Bottom line

The engine is independent and it works: no `yoastseo` anywhere, scores from `rust-score`, distribution from `rust-wasm`,
CLI and API agree to the point on three pages in two languages, Arabic and English both render in a real browser,
persistence and revisions survive restarts, the lifecycle leaves customer files untouched, and a full analysis costs
**1.85 ms at p50 / 3.25 ms at p95** with a **69.7 KiB gzip** artifact.

What makes it unshippable today is not the analysis: it is that **two of the eleven packages cannot be imported from an
install**, and that **the gate which is supposed to catch exactly that is red on CI** for a reason nobody had run before
the integration — a committed SBOM that is only valid on the machine that generated it.
