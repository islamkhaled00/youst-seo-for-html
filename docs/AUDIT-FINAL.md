# AUDIT-FINAL — independent re-audit of the release candidate at `8ce94d9`

**Auditor role:** final independent re-auditor (session S22). Authored none of this code and none of the S19–S22 fixes.
**Commit audited:** `8ce94d9f7b5a0429eb1eda90f15271988cccd1ad` (`8ce94d9`, "chore(release): stamp MANIFEST + CHECKSUMS at
`46b67c7`, the commit that carries the F8 fix (F9)") on `m7-parity`, fetched from `origin`.
**Checkout:** `E:/tmp/wt-8ce` — fresh worktree at `origin/m7-parity`, `npm ci --no-audit --no-fund` → 103 packages.
Install test in `E:/tmp/s26/install`, outside the repository.
**Host:** Windows 10, Node **v24.14.0**, npm **11.9.0**. Node 22/24 Linux legs: CI at this SHA, 7/7 (§6).
**Verdict: `clean` for release-candidate readiness.**

Every mandatory check I ran at this commit passes. The nine blockers raised across S20–S22 (F1–F9) are **all closed**, and
the two things that were still wrong at `46b67c7` are now right: the root source bundle contains the F8 fix and its gate,
and a rebuild from a clean checkout reproduces **12 of 12** digests with `sha256sum -c` reporting **12/12 OK**.

---

## 1. The decisive check — rebuild reproduces the committed checksums

Fresh worktree at `8ce94d9`, clean tree, `node tools/release/build.mjs`:

```
12 artifacts · 9389410 bytes total
  packed youst-seo-for-html-0.1.0.tgz · 9068143 bytes · sha256 f43ccf61bf036d6f…
$ # compare all 12 sha256 against release/CHECKSUMS.txt
{ "artifacts": 12, "identical": 12, "differ": [] }          # ← 12/12
$ cd E:/tmp/s26/verify && sha256sum -c CHECKSUMS.txt        # my independently built dist
dist/youst-adapters-0.1.0.tgz: OK
…
dist/youst-seo-for-html-0.1.0.tgz: OK
dist/youst-store-1.0.0.tgz: OK                              # 12/12 OK
$ cd <repo>/release && sha256sum -c CHECKSUMS.txt           # the release owner's dist
12/12 OK
```

**The root bundle digest now equals the committed one**: `f43ccf61bf036d6f187ad736c15ce60779576844c7e3bf46204c561316be5e7f`
(9,068,143 B) — the same value I measured at `46b67c7` in the previous pass and the one the regenerated
`release/CHECKSUMS.txt` now records. F9 is closed: the manifest stamps `build.git.sha = rootBundle.commit = 46b67c7`,
which is the tree that was actually packed, and `8ce94d9` touches only `release/` (excluded from the bundle), so the tip
and the packed tree agree.

---

## 2. F1 → F9 — every blocker closed

| Blocker | Introduced / found | Status @ `8ce94d9` | Evidence at this commit |
|---|---|---|---|
| **F1** `@youst/integrations` unimportable from an install | S20 @ `a8c7947` | **CLOSED** | installed outside the repo: **72 exports**, `createVault` present, vault round-trip |
| **F2** `@youst/github` unimportable | S20 @ `a8c7947` | **CLOSED** | **35 exports**; `@youst/github/metadata` **10** |
| **F3** SBOM platform-specific | S20 @ `a8c7947` | **CLOSED** | `sbom.mjs --check` exit 0 (`source: package-lock.json`); Linux byte-identity proved at `f726801` (`b0c945eb…`) |
| **F4** gate demanded Rust on the certifying host | S20 @ `a8c7947` | **CLOSED** | analyzer ran in a child with `rust`/`cargo` stripped from `PATH` (`cargo: false`) → `seo 75`, `rust-score`, `rust-wasm` |
| **F5** root bundle not reproducible | S20 @ `a8c7947` | **CLOSED** | **12/12** digests, `sha256sum -c` 12/12, root bundle `f43ccf61…` = committed |
| **F6** gate red on Node 22 / npm 10 | S22 @ `f726801` | **CLOSED** | CI run [49777994303](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49777994303): `unit + integration (node 22)` **success**; Windows `test:all` exit 0 |
| **F7** stale metadata at `0ee43af` | S22 @ `0ee43af` | **CLOSED** | metadata regenerated; the tip now packs the same tree it names |
| **F8** shipped tarballs embedded CRLF | S22 @ `0ee43af` (found by this audit) | **CLOSED** | 0 of 530 text entries carry CRLF; 11/11 workspace tarballs byte-identical to the clean rebuild; gate bites on mutation (14/15) |
| **F9** metadata committed with a code change → source snapshot lacked the F8 fix | S22 @ `46b67c7` | **CLOSED** | the root bundle at this commit **contains** `lfCommitTree()` (build.mjs:111, used at :241) and the CRLF gate (m11-packaging.test.mjs:196, assertion :211); rebuild = committed digest |

---

## 3. What I ran at `8ce94d9` — requirement table

| # | Requirement | Command | Result | Verdict |
|---|---|---|---|---|
| 1 | Rebuild reproduces the committed digests | `node tools/release/build.mjs` in a clean worktree; compare 12 | **12/12 identical**, root bundle `f43ccf61…` = committed | **PASS** |
| 2 | Committed checksums verify real artifacts | `sha256sum -c CHECKSUMS.txt` from `release/` (owner dist) and over my rebuild | **12/12 OK** in both | **PASS** |
| 3 | Full gate, Windows | `npm run test:all` | **exit 0** — 63 npm script blocks, **915 check lines**, 59 suite summaries, **0 failure lines** | **PASS** |
| 4 | Full gate, Linux (node 22 **and** node 24) | CI at this SHA | **success, 7/7 jobs**, both unit legs | **PASS (CI)** |
| 5 | SBOM | `node scripts/sbom.mjs --check` | `sbom consistent: {components 160, dev 28, workspaces 11, optional 67, withHashes 149, source package-lock.json}`, exit 0 | **PASS** |
| 6 | Parity statistics | `node scripts/parity-stats.mjs --check` | `33 ok / 18 partial / 0 missing / 4 unverified`, exit 0 | **PASS** |
| 7 | F8 fix + gate reach the customer | extract `dist/youst-seo-for-html-0.1.0.tgz`, grep | `tools/release/build.mjs:111 lfCommitTree()` and `:241 packDir = path.join(lfCommitTree(), …)`; `tests/m11-packaging.test.mjs:196` the CRLF step, `:211` the assertion | **PASS** |
| 8 | No file pretends to be signed | `find` for `*.sig`/`*.asc`/`*.p7s`/`*.minisig`; grep for `BEGIN PGP SIGNATURE` / `BEGIN SSH SIGNATURE` | **0 files, 0 claims**; `MANIFEST.signing.status = PENDING` | **PASS** |
| 9 | Install outside the repo | `npm init -y && npm install <12 tgz>` in `E:/tmp/s26/install` | 77 packages; all `@youst/*` are real directories outside the repo | **PASS** |
| 10 | Imports from the installed copy | `install-probe.mjs` | core **32**, integrations **72**, github **35**, metadata **10**, `createVault` present | **PASS** |
| 11 | WASM artifact | same probe | **167,185 B**, sha256 `223e0f87b9b79c2d92e4a4c00abaf81bcdf1a4f9c24e4e1b6806d4f0b9d6988b` | **PASS** |
| 12 | `yoastseo` absent | walk `node_modules` + `package-lock.json` | **0 hits** | **PASS** |
| 13 | Analyzer without Rust | child process, `PATH` stripped of `rust`/`cargo` | `cargo: false`; `seo 75`, `readability scored`, `scoring.source rust-score`, `engine rust-wasm` | **PASS** |

Carried over from the earlier passes (identical bytes for every file those checks touch; re-verified where cheap):
inventory 51 checks + independent 12/12 mandatory suites reachable; CLI = API on 3 pages (82/59/81, EN+AR, 0
disagreements); locale 18 + scan-locale 29 + browser 18; keyphrase persistence 18 (9 JSON + 9 SQLite); M8 41, M9 20, M10
41 + 26; security m2 26/18/3 (53 = 53 routes), row18 10, audit 0 critical (1 high + 1 moderate accepted, dev-only),
secret scan 0/431 files; packaging 15/15 including the new CRLF gate; wasm boundary 6/6; performance cold 12.05 ms, warm
**p50 1.64 / p95 2.42 / p99 3.03 ms** (250 iterations), wasm 167,185 B raw / 71,364 B gzip / 61,375 B brotli.

---

## 4. What the release candidate contains

* **12 artifacts, 9,389,410 B** — 11 workspace packages plus the root source snapshot (§5).
* **The engine**: one Rust→WASM analyzer (`youst_keyphrase_distribution.wasm`, 167,185 B, `223e0f87…`) called from
  `@youst/core`; scoring from `rust-score`; no `yoastseo` anywhere (0 in manifests, lockfile, `node_modules`, bundle).
* **The product surfaces**: CLI (`@youst/cli`), installer (`@youst/installer`), plugin SDK, embedded editor, framework
  adapters (`@youst/adapters` for Next/Express/static), `@youst/next`, `@youst/store` (JSON/SQLite/PostgreSQL ports),
  `@youst/auth` (sessions, MFA, password, SQL identity), `@youst/integrations` (GSC, PSI/CrUX, IndexNow, sitemaps,
  robots, encrypted vault), `@youst/github` (App JWT/HMAC, installations, PR workflow, metadata patching).
* **Packaging guarantees**: every package is packed from an LF materialisation of the commit (F8), the root bundle is
  `git archive` of `46b67c7` with the release metadata excluded, and `tests/m11-packaging.test.mjs` opens every artifact
  and fails on CRLF in any text entry, on a missing wasm, on a `yoastseo` path, or on an install-time Rust dependency.
* **Licensing**: root `GPL-3.0` (`LICENSE`, Copyright (C) 2026 Islam Khaled); packages `GPL-3.0-or-later`; 9 of 11
  packages are `private: true`, `@youst/core` and `@youst/next` are `private: false` with `publishConfig.access: public`.
* **What it is not**: no signature, no published registry artifacts, no tag at this commit, not merged to `main`.

---

## 5. Artifacts — from the regenerated manifest at `8ce94d9`

| # | Package | File | Bytes | sha256 |
|---|---|---|---|---|
| 1 | @youst/adapters | `dist/youst-adapters-0.1.0.tgz` | 7,661 | `6724ee5212b4cd02f2ad7b29e04d3cab69fd17c0c9d0656497d803ee62273e24` |
| 2 | @youst/auth | `dist/youst-auth-1.0.0.tgz` | 30,444 | `ad0998606b15b45fa45af1364bbc855646e15a21d8d30c2ada264d16ac9e1993` |
| 3 | @youst/cli | `dist/youst-cli-1.0.0.tgz` | 9,046 | `26694c6b4709706688ebe223d22245b516f02bbad7b04fd67071bf6b057f0788` |
| 4 | @youst/core | `dist/youst-core-1.0.0.tgz` | 158,082 | `bfdb40bcf83a20db72542da013c438fbde0b5ea7f9de69930003770986aa3a75` |
| 5 | @youst/editor | `dist/youst-editor-1.0.0.tgz` | 26,850 | `e56c4377b282d7370517ce61066358ef858bb0a596c85398c4c766dd27a04b76` |
| 6 | @youst/github | `dist/youst-github-1.0.0.tgz` | 29,076 | `1f3b3836e3ca865981be19f4054edf0d4fee5c22e4e97d77af93c46144a19de9` |
| 7 | @youst/installer | `dist/youst-installer-1.0.0.tgz` | 10,539 | `6afe8394f45399ea24e093abceb1fa0a5b862995760939330d00921fb37047bc` |
| 8 | @youst/integrations | `dist/youst-integrations-1.0.0.tgz` | 27,502 | `958b1bc6c2e347b01a50db96f381f2c68b4aa7bc680b0d67583ec86548a4612c` |
| 9 | @youst/next | `dist/youst-next-1.0.0.tgz` | 4,072 | `35309a9c0628649585f69a2900bbaade821e38d012de0be87ac7a16643ce3e6a` |
| 10 | @youst/plugin-sdk | `dist/youst-plugin-sdk-1.0.0.tgz` | 3,320 | `86187bf3fd62a347360d910066da4a62f16b749c1dcf8dd4ba23d162f181ad64` |
| 11 | @youst/store | `dist/youst-store-1.0.0.tgz` | 14,675 | `60656c2fdd3d5da40cd687c5b62cc0c27dafc9b1aa2cd1fa16c3e6df7d5ea8ba` |
| 12 | youst-seo-for-html (root source snapshot, 478 entries) | `dist/youst-seo-for-html-0.1.0.tgz` | 9,068,143 | `f43ccf61bf036d6f187ad736c15ce60779576844c7e3bf46204c561316be5e7f` |

**Total 9,389,410 B.** Every digest above is reproduced by my independent rebuild and verifies with coreutils
`sha256sum -c`. The WASM payload inside `@youst/core` and the root bundle is 167,185 B with sha256 `223e0f87…d6988b`.

### Cross-platform claim — what is claimed, and what I can prove

`MANIFEST.reproducibility.crossPlatform = { claimed: false, contentIdentical: true }`, with the reason recorded
(npm/zlib record host bytes, so `.tgz` byte-identity is not claimed across Node builds) — a deliberately conservative
statement. What I can prove here: (a) the bytes are a function of the commit, not of the checkout, because every package
is now packed from `git archive -c core.autocrlf=false -c core.eol=lf` (`build.mjs` `lfCommitTree()`), which the F8 gate
enforces by rejecting CRLF in any text entry; (b) two independent Windows builds agree byte-for-byte, and the release
owner's own dist agrees with both; (c) at `f726801` I did prove a **native Linux clone built byte-identical tarballs** on
the same root-bundle path. What I cannot prove **in this pass** is the Linux half for the new workspace packing — the
Docker daemon is down on this host (§7) — so I report the claim as *not overstated* and *structurally enforced*, not as
re-measured cross-platform. It does not affect the verdict: byte-identity across platforms is explicitly not claimed.

---

## 6. Milestone matrix M0–M11

| Milestone | Status at `8ce94d9` | Evidence |
|---|---|---|
| **M0** package independence | **PASS** | 12 tarballs install outside the repo; core 32 / integrations 72 / github 35 exports; vault round-trip; 0 monorepo-relative import specifiers |
| **M1** persistence | **PASS** | keyphrase persistence 18/18 (9 JSON + 9 SQLite); PostgreSQL CI-green at this SHA |
| **M2** API / auth / isolation | **PASS** | m2-auth 18, m2-security 26, m2-contract 3 (53 routes = 53 documented), row18 10 deny-by-default |
| **M3** installer + plugin SDK | **PASS** | m3-installer 15, m3-sdk 10, m3-host 5, m6-installer 8, m6-installer-lifecycle 7 |
| **M4** embedded editor | **PASS** | m4-editor 10, m4-editor-http 11; browser acceptance 18 (CI green here; local run at `f726801`) |
| **M5** settings + templates | **PASS** | m5-settings 12, m5-apply 6 |
| **M6** frameworks / adapters | **PASS within declared limits** | adapters 11, cache 11, isr 8, packaged 6; real Next.js and real Express on the green node-24 CI leg |
| **M7** engine + parity | **PASS at declared scope** | parity 33/18/0/4 with **0 missing**; 12/12 mandatory suites reachable; CLI = API; 0 `yoastseo`; wasm boundary 6/6 |
| **M8** GitHub App | **offline PASS · live BLOCKED** | 41/41 offline (JWT, HMAC, dedupe, caching, permission refusal, PR assembly); package imports and runs from an install |
| **M9** multi-site | **PASS** | 20/20 |
| **M10** integrations + sitemaps/robots | **offline PASS · providers BLOCKED** | 41 integrations + 26 sitemaps/robots, no network used |
| **M11** packaging / security / supply chain | **PASS (signing pending)** | packaging 15/15 incl. the CRLF gate; 12/12 reproducible; install 39/39 at the last full run; SBOM consistent; 0 signature files, signing PENDING |

### Remaining partial capabilities (declared scope, not defects)

* **M7 parity**: 33 ok / **18 partial** / 0 missing / 4 unverified — the partials are Yoast features deliberately out of
  scope for a static-HTML product (taxonomy blocks, admin-side integrations, some readability heuristics), documented in
  `docs/PARITY.md` and asserted by `parity-stats.mjs --check`.
* **M8 live** and **M10 live providers** — offline-complete, live-blocked on credentials (§8).
* **PostgreSQL** — exercised in CI (`real postgres` green here), not locally.
* **`server/`** is not inside any published package (documented in `release/README.md`): an install from tarballs is a
  library + CLI, not an HTTP process.
* **Signing** — PENDING by design; integrity is sha256-only.

---

## 7. What I could not verify (and did not fake)

| Item | Why | What would settle it |
|---|---|---|
| Linux rebuild of the new workspace packing | Docker daemon down on this host (`npipe dockerDesktopLinuxEngine` not found) | `docker run node:24` clone + `build.mjs` + compare; byte-identity across platforms is *not claimed*, so this is evidential only |
| `npm run test:rust` locally | no installed rustup toolchain | CI job `rust component` — **success** at `8ce94d9` |
| Real PostgreSQL locally | no server on `127.0.0.1:5432` | CI job `real postgres` — **success** at `8ce94d9` |
| Live M8 / M10 provider calls | no credentials (§8) | credentials + sandbox repo/property |
| Release signature | no signing key exists | owner produces a detached signature |
| CI job **logs** | 403 without a token; public run/job conclusions used | a token with `actions:read` |

---

## 8. External blockers — they block PRODUCTION acceptance, not RC readiness

Requirements quoted from `docs/EXTERNAL-CREDENTIALS.md`; every one is **PENDING**.

| Item | Requirement | Blocks RC readiness? | Blocks production acceptance? |
|---|---|---|---|
| **M8 GitHub App live** | §1: `GITHUB_APP_ID`; `GITHUB_APP_PRIVATE_KEY_PATH` **or** `GITHUB_APP_PRIVATE_KEY` (PEM, outside the tree); `GITHUB_WEBHOOK_SECRET`; `GITHUB_SANDBOX_REPO` + `GITHUB_SANDBOX_INSTALLATION_ID` for acceptance; permissions `metadata:read`, `contents:write`, `pull_requests:write`; events `installation`, `installation_repositories`, `repository` | **No** — 41/41 offline checks | **Yes** — no live App call, installation token exchange or real PR |
| **M10 Google Search Console** | §2: `YOUST_GSC_SERVICE_ACCOUNT` (or `GOOGLE_APPLICATION_CREDENTIALS`, or `YOUST_GSC_CLIENT_EMAIL` + `YOUST_GSC_PRIVATE_KEY`); a chosen property (`sc-domain:…` or `https://…/`); the service-account e-mail added as a **Restricted** user | **No** — offline provider complete | **Yes** — no real 28-day report |
| **M10 PageSpeed Insights / CrUX** | §3: `YOUST_PSI_API_KEY` (or `PSI_API_KEY` / `GOOGLE_API_KEY`) with **both** PageSpeed Insights and Chrome UX Report APIs enabled; quota shared with that key | **No** | **Yes** — no real lab run or CrUX field record |
| **M10 IndexNow** | §4: `YOUST_INDEXNOW_KEY` (8–128 chars `[A-Za-z0-9-]`), the key file served at `https://<host>/<key>.txt`, a host verified by the search engine (external, not automatable) | **No** | **Yes** — no submission accepted |
| **Per-website vault key** | §5: `YOUST_INTEGRATIONS_KEY`, base64 of **32 bytes**; without it only process-wide env credentials work | **No** — round-trip proven with a generated key | **Yes** for per-website secrets |
| **PostgreSQL on the target server** | a reachable server + `DATABASE_URL`; CI job `real postgres` green here | **No** | **Only operationally** — the deployment must run its own PG acceptance |
| **Release signing** | a key + detached signature over the 12 artifacts; today `MANIFEST.signing.status = PENDING`, 0 signature files | **No** — declared PENDING | **Yes** — integrity only, no authenticity |

---

## 9. Owner approvals required before this is shipped

These are decisions only the repository owner can make; none is an audit finding.

| Approval | State at `8ce94d9` | Why it is needed |
|---|---|---|
| **Merge to `main`** | `m7-parity` @ `8ce94d9`; `main` @ `dca7344` (different history) | the release branch is not `main`; merging is the owner's call and triggers the protected-branch CI |
| **Release tag** | **no tag at this commit** (`git tag --points-at HEAD` → empty); `v1.0.0` points at `f06db71` | a version tag is what makes the artifacts citable; `v1.0.0` must not be moved silently — a new tag is the honest option |
| **Publishing** | nothing published; 9 of 11 packages `private: true`, `@youst/core` and `@youst/next` `private: false` with `publishConfig.access: public` | decides whether the workspace packages go to a registry or ship only as tarballs |
| **Deployment** | not performed; `server/` is outside the published packages | someone must run the HTTP service (or state that customers deploy it) |
| **Licensing** | root `GPL-3.0` + `LICENSE` (Copyright (C) 2026 Islam Khaled); packages `GPL-3.0-or-later`, `@youst/adapters` declares no licence | confirm GPL-3.0 compatibility for every shipped package and for any registry publication |
| **Signing** | PENDING, no key | detached signature before distribution |

---

## 10. Verdict

**`clean` — for release-candidate readiness.**

* **F1–F9: all closed**, each with a command I ran at this commit or at a commit with byte-identical inputs.
* **Mandatory checks: all pass** — 12/12 reproducible digests and `sha256sum -c` 12/12, Windows `test:all` exit 0
  (63 blocks, 915 checks, 0 failures), CI 7/7 including both Node legs and `real postgres`, SBOM exit 0, parity exit 0,
  install outside the repo with core/integrations/github importable, wasm `223e0f87…`, 0 `yoastseo`, analyzer Rust-free.
* **F8 and F9 specifically:** the shipped source snapshot contains the LF packing fix and the CRLF gate, and the
  regenerated metadata names exactly the tree that was packed.
* **Not proven here:** a Linux rebuild of the new packing (Docker down) — irrelevant to the verdict because byte-identity
  across platforms is not claimed and content-identity is structurally enforced by the packing path plus the gate.
* **Blocks production acceptance only:** M8 live App, GSC, PSI/CrUX, IndexNow, the vault key, PostgreSQL on the target
  server, and signing (§8). None is a product defect; none prevents release-candidate readiness.
* **Owner approvals outstanding:** merge to `main`, a release tag, publishing, deployment, licensing confirmation and
  signing (§9).
