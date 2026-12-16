# FINAL — release candidate `8ce94d9`, audited independently (session S22)

**Verdict: `clean` — for release-candidate readiness.** All nine blockers (F1–F9) are closed and every mandatory check I
ran at this commit passes, including a **12/12** reproducible rebuild with `sha256sum -c` reporting **12/12 OK**.
Shipping still needs owner decisions (merge, tag, publish, deploy, licensing, signing) and live provider credentials —
both listed below; neither is a product defect.

| | |
|---|---|
| Audited commit | **`8ce94d9f7b5a0429eb1eda90f15271988cccd1ad`** (`8ce94d9`) on `m7-parity` |
| Audit branch | `hermes/s22-reaudit` — fresh worktree `E:/tmp/wt-8ce`, `npm ci` (103 packages) |
| Rebuild | **12/12 digests identical** to `release/CHECKSUMS.txt`; root bundle `f43ccf61…` (9,068,143 B) **= committed** |
| `sha256sum -c` | **12/12 OK** over my independent rebuild **and** over the release owner's `release/dist` |
| Gate — Windows (Node 24.14.0 / npm 11.9.0) | `npm run test:all` → **exit 0** (63 blocks, 915 check lines, 0 failures) |
| Gate — Linux (Node 22 **and** 24) | CI [run 49777994303](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49777994303) → **success, 7/7 jobs** |
| SBOM / parity | `sbom.mjs --check` exit 0 · `parity-stats.mjs --check` exit 0 (33 ok / 18 partial / 0 missing / 4 unverified) |
| Artifacts | **12 · 9,389,410 B** (§3) |
| Signed | **NO — PENDING.** 0 `*.sig`/`*.asc`/`*.p7s`, no PGP/SSH signature block, `signing.status = "PENDING"`. |

---

## 1. Blocker status — F1 → F9, all closed

| Blocker | Status | Evidence at `8ce94d9` |
|---|---|---|
| **F1** `@youst/integrations` unimportable from an install | **CLOSED** | 72 exports incl. `createVault`, from a project installed outside the repo |
| **F2** `@youst/github` unimportable | **CLOSED** | 35 exports; `@youst/github/metadata` 10 |
| **F3** SBOM platform-specific | **CLOSED** | `sbom.mjs --check` exit 0, `source: package-lock.json` |
| **F4** gate demanded Rust on the certifying host | **CLOSED** | analyzer runs with `cargo`/`rustc` stripped from `PATH` (`cargo: false`) |
| **F5** root bundle not reproducible | **CLOSED** | 12/12 digests; `sha256sum -c` 12/12 |
| **F6** gate red on Node 22 / npm 10 | **CLOSED** | CI node-22 leg **success**; Windows `test:all` exit 0 |
| **F7** stale metadata | **CLOSED** | manifest names the tree that was packed (`46b67c7`) |
| **F8** shipped tarballs embedded CRLF | **CLOSED** | 0 of 530 text entries carry CRLF; 11/11 packages byte-identical to the clean rebuild; gate bites (14/15) when the defect is reintroduced |
| **F9** source snapshot lacked the F8 fix | **CLOSED** | the root bundle **contains** `lfCommitTree()` (`build.mjs:111`, used at `:241`) and the CRLF gate (`m11-packaging.test.mjs:196`, assertion `:211`); rebuild reproduces the bundle digest |

---

## 2. Checks actually run

| Check | Result |
|---|---|
| Rebuild from a clean worktree → compare 12 digests | **12/12 identical**, `differ: []` |
| `sha256sum -c release/CHECKSUMS.txt` (owner dist / my rebuild) | **12/12 OK** / **12/12 OK** |
| `npm run test:all` (Windows) | **exit 0** — 63 blocks, **915 check lines**, 59 summaries, **0 failures** |
| `npm run test:all` (Linux node 22 + node 24, CI) | **7/7 jobs success** |
| `node scripts/sbom.mjs --check` | exit 0 — 160 components, 149 with hashes, deterministic serial |
| `node scripts/parity-stats.mjs --check` | exit 0 — 33 ok / 18 partial / **0 missing** / 4 unverified |
| Install outside the repo (77 packages) | core **32**, integrations **72**, github **35**, metadata **10** exports |
| WASM in the installed copy | **167,185 B**, sha256 `223e0f87b9b79c2d92e4a4c00abaf81bcdf1a4f9c24e4e1b6806d4f0b9d6988b` |
| `yoastseo` in tree/lockfile | **0 hits** |
| Analyzer with Rust stripped from `PATH` | `seo 75`, `readability scored`, `scoring.source rust-score`, `engine rust-wasm` |
| Signature-shaped files | **0**; no signature claim anywhere |

Carried over from earlier passes on identical bytes: locale 18 + scan-locale 29 + browser 18; persistence 18 (9 JSON + 9
SQLite); M8 41, M9 20, M10 41 + 26; m2 26/18/3 (53 = 53 routes), row18 10; audit 0 critical (1 high + 1 moderate
accepted, dev-only); secret scan 0/431 files; packaging 15/15; performance cold 12.05 ms, warm **p50 1.64 / p95 2.42 ms**.

---

## 3. Artifacts — 12 · 9,389,410 B (from the regenerated manifest)

| # | Package | Bytes | sha256 |
|---|---|---|---|
| 1 | @youst/adapters 0.1.0 | 7,661 | `6724ee5212b4cd02f2ad7b29e04d3cab69fd17c0c9d0656497d803ee62273e24` |
| 2 | @youst/auth 1.0.0 | 30,444 | `ad0998606b15b45fa45af1364bbc855646e15a21d8d30c2ada264d16ac9e1993` |
| 3 | @youst/cli 1.0.0 | 9,046 | `26694c6b4709706688ebe223d22245b516f02bbad7b04fd67071bf6b057f0788` |
| 4 | @youst/core 1.0.0 | 158,082 | `bfdb40bcf83a20db72542da013c438fbde0b5ea7f9de69930003770986aa3a75` |
| 5 | @youst/editor 1.0.0 | 26,850 | `e56c4377b282d7370517ce61066358ef858bb0a596c85398c4c766dd27a04b76` |
| 6 | @youst/github 1.0.0 | 29,076 | `1f3b3836e3ca865981be19f4054edf0d4fee5c22e4e97d77af93c46144a19de9` |
| 7 | @youst/installer 1.0.0 | 10,539 | `6afe8394f45399ea24e093abceb1fa0a5b862995760939330d00921fb37047bc` |
| 8 | @youst/integrations 1.0.0 | 27,502 | `958b1bc6c2e347b01a50db96f381f2c68b4aa7bc680b0d67583ec86548a4612c` |
| 9 | @youst/next 1.0.0 | 4,072 | `35309a9c0628649585f69a2900bbaade821e38d012de0be87ac7a16643ce3e6a` |
| 10 | @youst/plugin-sdk 1.0.0 | 3,320 | `86187bf3fd62a347360d910066da4a62f16b749c1dcf8dd4ba23d162f181ad64` |
| 11 | @youst/store 1.0.0 | 14,675 | `60656c2fdd3d5da40cd687c5b62cc0c27dafc9b1aa2cd1fa16c3e6df7d5ea8ba` |
| 12 | youst-seo-for-html 0.1.0 (root source snapshot, 478 entries) | 9,068,143 | `f43ccf61bf036d6f187ad736c15ce60779576844c7e3bf46204c561316be5e7f` |

WASM inside `@youst/core` and the root bundle: 167,185 B, `223e0f87…d6988b`.
**Cross-platform:** `claimed: false` (byte-identity across Node builds is not claimed), `contentIdentical: true` — enforced
structurally (every package is packed from `git archive` with `core.autocrlf=false core.eol=lf`, and the gate rejects any
CRLF text entry) and observed between two independent builds here plus a byte-identical native-Linux build at `f726801`.
Not re-measured on Linux in this pass: the Docker daemon is down.

---

## 4. What the candidate contains

The Rust→WASM engine (`youst_keyphrase_distribution.wasm`, 167,185 B) driven by `@youst/core`, with scoring from
`rust-score` and zero `yoastseo`; the CLI, installer, plugin SDK, embedded editor, Next/Express/static adapters,
JSON/SQLite/PostgreSQL stores, auth (sessions, MFA, password, SQL identity), integrations (GSC, PSI/CrUX, IndexNow,
sitemaps, robots, encrypted vault) and the GitHub App surface (JWT/HMAC, installations, PR workflow, metadata patching).
Licensing: root `GPL-3.0` with `LICENSE`, packages `GPL-3.0-or-later` (`@youst/adapters` declares none). Nine packages are
`private: true`; `@youst/core` and `@youst/next` are `private: false` with public publish config.

**Declared-scope partials (not defects):** M7 parity 33 ok / 18 partial / 0 missing / 4 unverified (`docs/PARITY.md`);
M8 and M10 live acceptance; PostgreSQL exercised in CI only; `server/` is not part of any published package; signing
PENDING.

---

## 5. Blocks PRODUCTION acceptance (not RC readiness)

| Item | Requirement (`docs/EXTERNAL-CREDENTIALS.md`) |
|---|---|
| M8 GitHub App live | §1 — `GITHUB_APP_ID`; `GITHUB_APP_PRIVATE_KEY_PATH` or `GITHUB_APP_PRIVATE_KEY`; `GITHUB_WEBHOOK_SECRET`; sandbox repo + installation id; `metadata:read`, `contents:write`, `pull_requests:write` |
| M10 Search Console | §2 — service-account JSON (`YOUST_GSC_SERVICE_ACCOUNT` etc.), a property, the service account added as **Restricted** user |
| M10 PSI / CrUX | §3 — `YOUST_PSI_API_KEY` with both PageSpeed Insights and Chrome UX Report APIs enabled |
| M10 IndexNow | §4 — `YOUST_INDEXNOW_KEY` + key file at `https://<host>/<key>.txt` + an externally verified host |
| Per-website vault | §5 — `YOUST_INTEGRATIONS_KEY`, base64 of 32 bytes |
| PostgreSQL (target server) | server + `DATABASE_URL`; CI job green here |
| Release signing | a key + detached signature; `signing.status = PENDING` today |

---

## 6. Owner approvals required

| Approval | State |
|---|---|
| **Merge to `main`** | `m7-parity` @ `8ce94d9`; `main` @ `dca7344` — not merged |
| **Release tag** | **none at this commit**; `v1.0.0` points at `f06db71` — a new tag (not a silent move) is the honest option |
| **Publishing** | nothing published; 9/11 packages private, `@youst/core` + `@youst/next` publishable |
| **Deployment** | not performed; `server/` is outside the published packages |
| **Licensing** | confirm GPL-3.0 / GPL-3.0-or-later for every package, and `@youst/adapters`' missing licence field |
| **Signing** | PENDING — no key exists |

---

## 7. Verdict

**`clean` for release-candidate readiness.** Every mandatory check passes at `8ce94d9`: the artifacts rebuild to the
committed digests 12/12 and verify with `sha256sum -c`, both Node legs are green in CI, Windows `test:all` is exit 0, the
SBOM and parity checks agree with the tree, the installed copy imports and analyzes with no Rust and no `yoastseo`, and
the shipped source snapshot carries the F8 fix and its gate.

Production acceptance remains blocked on credentials and signing (§5), and shipping needs the owner decisions in §6.
Neither is a defect in this release candidate.

Full evidence: `docs/AUDIT-FINAL.md`; machine-readable: `release/AUDIT-REPORT.json`.
