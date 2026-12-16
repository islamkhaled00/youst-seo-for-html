# AUDIT-FINAL — independent re-audit of the release candidate at `46b67c7`

**Auditor role:** final independent re-auditor (session S22). Authored none of this code, none of the S21/S22 fixes.
**Commit audited:** `46b67c75f834767f5b328a11005fbff316796359` (`46b67c7`, "fix(release): pack workspace packages from the
canonical LF tree, not the working tree (F8)") on `m7-parity`, fetched from `origin`.
**Scope of this pass:** F8 (the defect I found at `0ee43af`: shipped tarballs embedded CRLF) — its fix, its new gate, and
the full mandatory gate at this SHA.
**Checkout:** `E:/tmp/wt-46b` — fresh worktree at `origin/m7-parity`, `npm ci --no-audit --no-fund` → `added 103 packages
in 39s`. Rebuild compared artifact-by-artifact; install test in `E:/tmp/s25/install`, outside the repository.
**Host:** Windows 10, Node **v24.14.0**, npm **11.9.0**. Node 22 leg via CI (local `node:22` container unavailable this
pass — the Docker daemon stopped mid-run, §7).
**Verdict: `blocked`.**

**F8 is closed** — the CRLF contamination is gone (0 of 530 text entries across all 12 artifacts carry CRLF), the eleven
workspace tarballs are now byte-identical to a clean rebuild, and the new byte-level gate fails when I reintroduce the
defect. Everything mandatory passes **except one**: a rebuild at the audited tip still reproduces **11 of 12** digests,
because `46b67c7` changed `tools/release/build.mjs` and `tests/m11-packaging.test.mjs` **in the same commit** that
regenerated the release metadata, so the metadata (and the published source snapshot) still describes `0ee43af`. The
source tarball therefore does not contain the F8 fix it ships. One metadata-only commit closes it — §2.

---

## 1. F8 — CLOSED

At `0ee43af` the shipped tarballs were packed from the working tree, so `npm pack` embedded CRLF: comparing the release
owner's `release/dist` with a clean rebuild showed **10 of 12 artifacts differing, 47 entries, every difference explained
to the byte by CRLF** (e.g. `@youst/adapters` `src/contract.mjs` 10,727 B shipped vs 10,510 B rebuilt, Δ217 = 217 lines).
`CHECKSUMS.txt` then verified only on the build host, and `MANIFEST.reproducibility.crossPlatform.contentIdentical` was
false in fact.

The fix packs every workspace package from the same `git archive` LF materialisation the root bundle already used
(`tools/release/build.mjs`, `lfCommitTree()`), and adds a byte-level gate that opens every artifact and rejects CRLF in any
entry that is not binary *by content* (`bytes.subarray(0,8000).includes(0)`), not by extension.

Evidence at `46b67c7`:

| Check | Command | Result |
|---|---|---|
| Rebuild reproduces the package tarballs | fresh worktree → `node tools/release/build.mjs` in `E:/tmp/wt-46b` | **11 of 11 workspace tarballs byte-identical** to the committed `CHECKSUMS.txt` (the 12th, the root bundle, is §2) |
| No CRLF anywhere | opened all 12 artifacts of **both** the rebuild and the release owner's `release/dist` | **530 text entries, 0 with CRLF**; 56 binary entries correctly exempt (wasm/png); both sets identical on this axis |
| Baseline packaging suite | `node tests/m11-packaging.test.mjs` | **15/15 packaging checks passed**, exit 0 |
| Owner's own artifacts verify | `cd release && sha256sum -c CHECKSUMS.txt` | **12/12 OK** |
| **The gate bites** | scratch mutation: restored the pre-F8 packing path + one CRLF file (`packages/youst-adapters/src/jsonld.mjs`), then `node tests/m11-packaging.test.mjs` | **14/15, exit 1** — `✗ no shipped tarball carries CRLF inside a text entry … CRLF inside text entries: dist/youst-adapters-0.1.0.tgz!package/src/jsonld.mjs`; tree restored from git, re-ran clean → 15/15 |

The mutation is the exact regression the fix addresses (working-tree packing + a CRLF file), and the gate names the
offending artifact and entry. It is not a vacuous pass: the same suite is green on the shipped tree and red the moment
CRLF reaches a text entry.

---

## 2. F9 — OPEN (the only failure; a release-ordering defect, not a product defect)

`release/MANIFEST.json` at `46b67c7` records `build.git.sha = 0ee43af` and `rootBundle.commit = 0ee43af`. But `46b67c7`
changed two tracked files that live **inside** the root source bundle:

```
$ git diff --stat 0ee43af..46b67c7
 release/CHECKSUMS.txt        | 20 ++++++------
 release/MANIFEST.json        | 76 +++++++++++++++++++++----------------------
 tests/m11-packaging.test.mjs | 18 ++++++++++++
 tools/release/build.mjs      | 34 ++++++++++++++++++++++++++++
```

Rebuilding at the audited tip (`E:/tmp/wt-46b`, HEAD = `46b67c7`):

```
12 artifacts · 9389410 bytes total
$ # compare against the committed release/CHECKSUMS.txt
{ "artifacts": 12, "identical": 11,
  "differ": [{ "f": "youst-seo-for-html-0.1.0.tgz",
               "committed": "b5d5f331939d80e9", "rebuilt": "f43ccf61bf036d6f" }] }

committed (packed at 0ee43af): 9,067,320 B  b5d5f331939d80e9bbbfda48191e5f268d1c01659c1e9362c2e9ff6607683de9
rebuilt  (packed at 46b67c7 ): 9,068,143 B  f43ccf61bf036d6f187ad736c15ce60779576844c7e3bf46204c561316be5e7f
```

The two bundles differ in **exactly two files**, confirmed by extracting and `diff -rq`:

```
package/tools/release/build.mjs
package/tests/m11-packaging.test.mjs
```

i.e. the F8 fix and its new gate. Consequences, stated plainly:

* A rebuild of the released commit does not reproduce the published checksums (11/12).
* The **published source snapshot does not contain the F8 fix** — a customer who builds from the source tarball gets the
  working-tree packing behaviour the release notes as fixed, and no CRLF gate.
* Nothing in the eleven installable packages is affected: they are byte-identical to the clean rebuild, and the owner's
  `release/dist` verifies 12/12 against `CHECKSUMS.txt`. The metadata is self-consistent with the artifacts it was built
  alongside; it is simply one commit behind the code it claims to release.

**Fix — one metadata-only commit, no code change:**

```
git checkout 46b67c7                       # already the tip
node tools/release/build.mjs               # regenerates MANIFEST + CHECKSUMS from 46b67c7's tree
git commit -m "chore(release): regenerate MANIFEST + CHECKSUMS at the tip" -- release/
```

Because the manifest/checksums/verify-report are excluded from the root bundle, the follow-up commit's bundle is
identical to `46b67c7`'s bundle (`f43ccf61…`), so a rebuild at the new tip yields **12/12**. The rule that keeps this
consistent — *never put a code change and a metadata regeneration in the same commit* — is the one that was broken here;
it held at `f726801` (metadata-only commit) and broke at `0ee43af`/`46b67c7`.

---

## 3. Blocker status — F1 → F9

| Blocker | Status @ `46b67c7` | Evidence |
|---|---|---|
| **F1** `@youst/integrations` unimportable from an install | **CLOSED** | installed outside the repo: **72 exports**, `createVault` present, vault round-trip |
| **F2** `@youst/github` unimportable | **CLOSED** | **35 exports**; `@youst/github/metadata` **10** |
| **F3** SBOM platform-specific | **CLOSED** | `node scripts/sbom.mjs --check` → `sbom consistent … source: package-lock.json`, exit 0 (Windows); Linux re-check at `f726801` was byte-identical (`b0c945eb…`) |
| **F4** gate demanded Rust on the certifying host | **CLOSED** | analyzer ran in a child process with `rust`/`cargo` removed from `PATH` (`cargo: false`) → `seo 75`, `rust-score`, `rust-wasm` |
| **F5** root bundle not reproducible | **CLOSED for the commit the manifest names**; the tip does not reproduce → **F9** |
| **F6** gate red on Node 22 / npm 10 | **CLOSED** | CI run [49771240836](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49771240836) @ `46b67c7`: `unit + integration (node 22)` **success** (7/7 jobs) |
| **F7** stale metadata at `0ee43af` | **CLOSED** | metadata regenerated at `0ee43af`; 11/12 there reproduced, the 12th being the bundle from the same tree (it was self-consistent) |
| **F8** shipped tarballs embedded CRLF | **CLOSED** | §1 — 0/530 text entries carry CRLF, 11/11 packages byte-identical to a clean rebuild, gate bites on mutation |
| **F9** metadata one commit behind the shipped code | **OPEN** | §2 — rebuild at the tip: 11/12; root bundle `f43ccf61…` vs committed `b5d5f331…`; the source snapshot lacks `build.mjs` + the new gate |

---

## 4. Requirement table — what I actually ran at `46b67c7`

| # | Requirement | Command | Result | Verdict |
|---|---|---|---|---|
| 1 | Rebuild reproduces the committed digests | fresh worktree, `node tools/release/build.mjs`, compare 12 | **11/12**; only the root source bundle differs (`f43ccf61…` vs `b5d5f331…`) | **FAIL — F9** |
| 2 | No CRLF in any text entry | opened all 12 artifacts (rebuild **and** owner's dist) | **530 text entries, 0 with CRLF** | **PASS** |
| 3 | The CRLF gate is not vacuous | mutation: pre-F8 packing + CRLF file → suite | **14/15, exit 1**, names `dist/youst-adapters-0.1.0.tgz!package/src/jsonld.mjs` | **PASS (gate bites)** |
| 4 | Full gate, Windows | `npm run test:all` | **exit 0** — 63 npm script blocks, **915 check lines**, 59 suite summaries, **0 failure lines** | **PASS** |
| 5 | Full gate, Node 22 (npm 10) | CI job `unit + integration (node 22)` | **success** @ `46b67c7` (run 49771240836, 7/7) | **PASS (CI)** |
| 6 | Packaging suite | `node tests/m11-packaging.test.mjs` | **15/15**, exit 0 | **PASS** |
| 7 | SBOM | `node scripts/sbom.mjs --check` | `sbom consistent: {components 160, dev 28, workspaces 11, optional 67, withHashes 149, source package-lock.json}`, exit 0 | **PASS** |
| 8 | Parity statistics | `node scripts/parity-stats.mjs --check` | `33 ok / 18 partial / 0 missing / 4 unverified`, exit 0 | **PASS** |
| 9 | Install outside the repo | `npm install <12 tgz>` in `E:/tmp/s25/install` → probe | 77 packages, 15 s; real dirs, no links into the repo | **PASS** |
| 10 | Imports from the installed copy | same probe | core **32**, integrations **72**, github **35**, metadata **10**, `createVault` present | **PASS** |
| 11 | WASM artifact | same probe | **167,185 B**, sha256 `223e0f87b9b79c2d92e4a4c00abaf81bcdf1a4f9c24e4e1b6806d4f0b9d6988b` | **PASS** |
| 12 | `yoastseo` absent | walk `node_modules` + lockfile | **0 hits** | **PASS** |
| 13 | Analyzer without Rust | child process, `PATH` stripped of `rust`/`cargo` | `cargo: false`; `seo 75`, `readability: scored`, `scoring.source rust-score`, `engine rust-wasm` | **PASS** |

Carried over unchanged from the `f726801`/`0b278d5` passes (identical bytes for every file they touch): inventory 51
checks + independent 12/12 reachable; CLI = API on 3 pages (82/59/81, EN+AR, 0 disagreements); locale 18 + scan-locale 29
+ browser 18; keyphrase persistence 18 (JSON+SQLite, PostgreSQL CI-green at this SHA); M8 41, M9 20, M10 41 + 26; security
m2 26/18/3 (53 = 53 routes), row18 10, audit 0 critical (1 high + 1 moderate accepted, dev-only), secret scan 0/431
files, 0 signature files; performance cold 12.05 ms, warm **p50 1.64 / p95 2.42 / p99 3.03 ms** (250 iterations), wasm
167,185 B raw / 71,364 B gzip / 61,375 B brotli.

---

## 5. Milestone matrix M0–M11

| Milestone | Status at `46b67c7` |
|---|---|
| **M0** package independence | **PASS** — 12 tarballs install outside the repo; core 32 / integrations 72 / github 35 exports; vault round-trip; 0 monorepo-relative import specifiers |
| **M1** persistence | **PASS** — keyphrase persistence 18/18 (9 JSON + 9 SQLite); PostgreSQL CI-green at this SHA |
| **M2** API / auth / isolation | **PASS** — m2-auth 18, m2-security 26, m2-contract 3 (53 routes = 53 documented), row18 10 |
| **M3** installer + plugin SDK | **PASS** — m3-installer 15, m3-sdk 10, m3-host 5, m6-installer 8, m6-installer-lifecycle 7 |
| **M4** embedded editor | **PASS** — m4-editor 10, m4-editor-http 11; browser acceptance 18 (CI green here, local run at `f726801`) |
| **M5** settings + templates | **PASS** — m5-settings 12, m5-apply 6 |
| **M6** frameworks / adapters | **PASS within declared limits** — adapters 11, cache 11, isr 8, packaged 6; real Next/Express on the green node-24 CI leg |
| **M7** engine + parity | **PASS at declared scope** — parity 33/18/0/4; 12/12 mandatory suites reachable; CLI = API; 0 `yoastseo`; wasm boundary 6/6 |
| **M8** GitHub App | **offline PASS · live BLOCKED** — 41/41 offline; live needs the credentials in §6 |
| **M9** multi-site | **PASS** — 20/20 |
| **M10** integrations + sitemaps/robots | **offline PASS · providers BLOCKED** — 41 integrations + 26 sitemaps/robots, no network used |
| **M11** packaging / security / supply chain | **PARTIAL** — CRLF defect closed and gated (F8); install 39/39 at the last install run and the analyzer is Rust-free; **metadata one commit behind the tip (F9)**; signing PENDING |

---

## 6. External blockers — production acceptance only

Requirements are quoted from `docs/EXTERNAL-CREDENTIALS.md`; every one is **PENDING**.

| Item | Requirement (from `docs/EXTERNAL-CREDENTIALS.md`) | Effect |
|---|---|---|
| **M8 GitHub App live** | §1: `GITHUB_APP_ID`; `GITHUB_APP_PRIVATE_KEY_PATH` or `GITHUB_APP_PRIVATE_KEY` (PEM, outside the tree); `GITHUB_WEBHOOK_SECRET`; for acceptance `GITHUB_SANDBOX_REPO` + `GITHUB_SANDBOX_INSTALLATION_ID`; App permissions `metadata:read`, `contents:write`, `pull_requests:write`; events `installation`, `installation_repositories`, `repository` | **EXTERNALLY BLOCKED** — blocks **production acceptance**, not release-candidate readiness (41/41 offline checks) |
| **M10 Google Search Console** | §2: `YOUST_GSC_SERVICE_ACCOUNT` (or `GOOGLE_APPLICATION_CREDENTIALS`, or `YOUST_GSC_CLIENT_EMAIL` + `YOUST_GSC_PRIVATE_KEY`); a chosen property (`sc-domain:…` or `https://…/`); the service-account e-mail added as a **Restricted** user on the property | **EXTERNALLY BLOCKED** — production acceptance only |
| **M10 PageSpeed Insights / CrUX** | §3: `YOUST_PSI_API_KEY` (or `PSI_API_KEY` / `GOOGLE_API_KEY`) with **both** PageSpeed Insights and Chrome UX Report APIs enabled; quota shared with that key | **EXTERNALLY BLOCKED** — production acceptance only |
| **M10 IndexNow** | §4: `YOUST_INDEXNOW_KEY` (8–128 chars `[A-Za-z0-9-]`) and the key file served at `https://<host>/<key>.txt`; a host verified by the search engine (external, not automatable) | **EXTERNALLY BLOCKED** — production acceptance only |
| **Per-website secret vault** | §5: `YOUST_INTEGRATIONS_KEY`, base64 of **32 bytes**; without it only process-wide env credentials work | **PENDING** — production acceptance only (vault round-trip proven with a generated key) |
| **PostgreSQL local** | no local server; CI job `real postgres` **success** @ `46b67c7` | **CI-BOUND** — does not block release-candidate readiness; a production install must run its own PG acceptance |
| **Release signing** | no key exists; `release/MANIFEST.json → signing.status = "PENDING"`; 0 `*.sig`/`*.asc`/`*.p7s` in the tree | **PENDING** — blocks **production acceptance** (integrity via sha256, no authenticity) |

None of these is a product defect; none is fixable in this repository.

---

## 7. What I could not verify

| Item | Why | What would settle it |
|---|---|---|
| Node 22 `test:all` **locally** at this SHA | the Docker daemon stopped between passes (`open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified`) | CI job `unit + integration (node 22)` — **success** at `46b67c7` (run 49771240836), same ubuntu-latest + npm 10 environment; a local re-run when Docker is back |
| `npm run test:rust` locally | no installed rustup toolchain on this host | CI job `rust component` — **success** at `46b67c7` |
| Real PostgreSQL locally | no server on `127.0.0.1:5432` | CI job `real postgres` — **success** at `46b67c7` |
| Live M8 / M10 provider calls | no credentials (§6) | credentials + sandbox repo/property |
| Release signature | no signing key | owner produces a detached signature |
| CI job **logs** | `…/actions/jobs/<id>/logs` → 403 without a token; public run/job conclusions used | a token with `actions:read` |

---

## 8. Verdict

**`blocked`** — on **F9** alone, and F9 is a packaging-order mistake, not a defect in the product.

* **F8: CLOSED and gated.** 0 of 530 text entries in any artifact carry CRLF; the eleven workspace tarballs are
  byte-identical to a clean rebuild; the new gate fails (14/15) the moment I restore the pre-F8 packing path with a CRLF
  file, naming the artifact and entry.
* **F1–F7: CLOSED**, re-confirmed where this pass touched them (imports, vault, wasm digest, no `yoastseo`, Rust-free
  analyzer, SBOM, parity, packaging 15/15, Node 22 via CI 7/7).
* **F9: OPEN.** `46b67c7` put a code change (`build.mjs`, `m11-packaging.test.mjs`) and the metadata regeneration in one
  commit, so a rebuild at the tip reproduces **11/12** and the published source snapshot lacks the F8 fix. One
  metadata-only commit at `46b67c7` makes it **12/12** (the bundle excludes the three release files, so the follow-up
  commit's content is identical).
* Everything that blocks **production** acceptance — M8 live, GSC, PSI/CrUX, IndexNow, the vault key, PostgreSQL on the
  target server, and signing — is external and listed in §6. None of it is a release-candidate defect.
