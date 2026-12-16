# FINAL — release candidate `46b67c7`, re-audited independently (session S22)

**Verdict: `blocked` — on one packaging-order item (F9), not on the product.**

**F8 is closed and gated:** no shipped tarball carries CRLF any more, the eleven workspace tarballs reproduce
byte-for-byte from a clean rebuild, and the new gate fails when the defect is reintroduced. What remains is that
`46b67c7` changed code (`tools/release/build.mjs`, `tests/m11-packaging.test.mjs`) **and** regenerated the release
metadata in the same commit, so a rebuild at this tip reproduces **11 of 12** digests and the published source snapshot
does not contain the F8 fix. One metadata-only commit closes it.

| | |
|---|---|
| Audited commit | **`46b67c75f834767f5b328a11005fbff316796359`** (`46b67c7`) on `m7-parity` |
| Audit branch | `hermes/s22-reaudit` — fresh worktree `E:/tmp/wt-46b`, `npm ci` (103 packages) |
| Change since `0ee43af` | `tools/release/build.mjs` +34, `tests/m11-packaging.test.mjs` +18, `release/*` regenerated |
| Rebuild at the tip | **11/12 digests match** `CHECKSUMS.txt`; root bundle `f43ccf61…` (9,068,143 B) vs committed `b5d5f331…` (9,067,320 B) |
| CRLF in shipped artifacts | **0 of 530 text entries** (56 binary entries exempt by content) |
| Gate — Windows (Node 24.14.0 / npm 11.9.0) | `npm run test:all` → **exit 0** (63 blocks, 915 check lines, 0 failures); packaging **15/15** |
| Gate — Node 22 (npm 10) | **CI green** — [run 49771240836](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49771240836), **7/7 jobs** (local container unavailable this pass: Docker daemon stopped) |
| SBOM / parity | `sbom.mjs --check` exit 0 · `parity-stats.mjs --check` exit 0 (33 ok / 18 partial / 0 missing / 4 unverified) |
| Signed | **NO — PENDING.** No signing key; no `*.sig`/`*.asc`/`*.p7s` anywhere. |

---

## 1. F8 — CLOSED

At `0ee43af` the artifacts were packed from the working tree, so `npm pack` embedded CRLF: **10 of 12 artifacts differed
from a clean rebuild, 47 entries, every byte explained by CRLF** (`@youst/adapters` `src/contract.mjs` 10,727 B shipped
vs 10,510 B rebuilt; Δ217 = 217 lines). The fix packs workspace packages from the same `git archive` LF materialisation
the root bundle used, and adds a byte-level gate (binary detected by content, not extension).

| Check | Result |
|---|---|
| Rebuild at `46b67c7` → all workspace tarballs | **11/11 byte-identical** to the committed digests |
| CRLF scan, all 12 artifacts (rebuild **and** owner's `release/dist`) | **530 text entries, 0 with CRLF** |
| `node tests/m11-packaging.test.mjs` | **15/15**, exit 0 |
| `cd release && sha256sum -c CHECKSUMS.txt` (owner's artifacts) | **12/12 OK** |
| **Mutation** — pre-F8 packing restored + one CRLF file | **14/15, exit 1**: `✗ … CRLF inside text entries: dist/youst-adapters-0.1.0.tgz!package/src/jsonld.mjs`; restored → 15/15 |

---

## 2. F9 — OPEN: one commit mixes a code change with the metadata regeneration

`MANIFEST.json` at `46b67c7` says `build.git.sha = 0ee43af` / `rootBundle.commit = 0ee43af`, but the tip changed two
tracked files **inside** the root bundle. Extracting both bundles and diffing shows exactly:

```
package/tools/release/build.mjs
package/tests/m11-packaging.test.mjs
```

i.e. the F8 fix and its gate are missing from the published source snapshot, and a rebuild at the tip gives:

| | Bytes | sha256 |
|---|---|---|
| committed root bundle (packed at `0ee43af`) | 9,067,320 | `b5d5f331939d80e9bbbfda48191e5f268d1c01659c1e9362c2e9ff6607683de9` |
| rebuilt at `46b67c7` | 9,068,143 | `f43ccf61bf036d6f187ad736c15ce60779576844c7e3bf46204c561316be5e7f` |

All eleven installable packages are unaffected and byte-identical; the owner's `release/dist` verifies 12/12. The metadata
is consistent with the artifacts it was generated alongside — it is simply one commit behind the code it releases.

**Fix — no code, one command + one metadata-only commit:**

```
node tools/release/build.mjs                 # regenerate MANIFEST + CHECKSUMS from 46b67c7's tree
git commit -m "chore(release): regenerate MANIFEST + CHECKSUMS at the tip" -- release/
```

The manifest, checksums and verify report are excluded from the root bundle, so the follow-up commit packs to the same
`f43ccf61…` and a rebuild at the new tip is **12/12**. Rule to keep: never pair a code change with a metadata
regeneration in one commit — it held at `f726801`, broke at `0ee43af` and again here.

---

## 3. Blocker status — F1 → F9

| Blocker | Status |
|---|---|
| **F1** `@youst/integrations` unimportable from an install | **CLOSED** — 72 exports, vault round-trip, from a project outside the repo |
| **F2** `@youst/github` unimportable | **CLOSED** — 35 exports; `@youst/github/metadata` 10 |
| **F3** SBOM platform-specific | **CLOSED** — `sbom.mjs --check` exit 0 (`source: package-lock.json`) |
| **F4** gate demanded Rust on the host | **CLOSED** — analyzer runs with `cargo`/`rustc` removed from `PATH` |
| **F5** root bundle not reproducible | **CLOSED for the commit the manifest names**; the tip does not reproduce → **F9** |
| **F6** gate red on Node 22 / npm 10 | **CLOSED** — CI node-22 leg **success** at this SHA (7/7) |
| **F7** stale metadata at `0ee43af` | **CLOSED** — metadata regenerated there |
| **F8** shipped tarballs embedded CRLF | **CLOSED** — 0/530 text entries, packages byte-identical to a clean rebuild, gate bites |
| **F9** metadata one commit behind the shipped code | **OPEN** — rebuild at the tip 11/12; source snapshot lacks `build.mjs` + the gate |

---

## 4. Milestone matrix M0–M11

| Milestone | Status at `46b67c7` |
|---|---|
| **M0** package independence | **PASS** — 12 tarballs install outside the repo; core 32 / integrations 72 / github 35 exports; vault round-trip; 0 relative cross-package imports |
| **M1** persistence | **PASS** — 18/18 JSON+SQLite; PostgreSQL CI-green at this SHA |
| **M2** API / auth / isolation | **PASS** — 26 / 18 / 3 (53 = 53 routes) / 10 |
| **M3** installer + plugin SDK | **PASS** — 15 / 10 / 5 / 8 / 7 |
| **M4** embedded editor | **PASS** — 10 / 11; browser 18 (CI green here) |
| **M5** settings + templates | **PASS** — 12 / 6 |
| **M6** frameworks / adapters | **PASS within declared limits** — real Next/Express on the green node-24 CI leg |
| **M7** engine + parity | **PASS at declared scope** — parity 33/18/0/4; 12/12 mandatory suites; CLI = API 82/59/81; 0 `yoastseo`; wasm 6/6 |
| **M8** GitHub App | **offline PASS · live BLOCKED** — 41/41 offline |
| **M9** multi-site | **PASS** — 20/20 |
| **M10** integrations + sitemaps | **offline PASS · providers BLOCKED** — 41 + 26 |
| **M11** packaging / security / supply chain | **PARTIAL** — CRLF defect closed and gated (F8); gate green on Windows and CI node 22; **metadata one commit behind (F9)**; signing PENDING |

---

## 5. Artifacts — committed at `46b67c7` (12 · 9,388,587 B)

| File | Bytes | sha256 | Reproduces at `46b67c7`? |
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
| `dist/youst-seo-for-html-0.1.0.tgz` | 9,067,320 | `b5d5f331939d80e9bbbfda48191e5f268d1c01659c1e9362c2e9ff6607683de9` | **no — rebuilds at this tip to `f43ccf61…`, 9,068,143 B** |

WASM inside `@youst/core` and the root bundle: **167,185 B**, sha256
`223e0f87b9b79c2d92e4a4c00abaf81bcdf1a4f9c24e4e1b6806d4f0b9d6988b`. Performance (installed copy, 250 iterations):
cold 12.05 ms, warm **p50 1.64 ms / p95 2.42 ms**. Analyzer runs with `cargo`/`rustc` stripped from `PATH`.

---

## 6. Production-acceptance blockers (external, not RC blockers)

Each requires the variables in `docs/EXTERNAL-CREDENTIALS.md`; all are **PENDING** and none is a product defect:

| Item | Requirement | Blocks |
|---|---|---|
| **M8 GitHub App live** | §1 — `GITHUB_APP_ID`, private key (`GITHUB_APP_PRIVATE_KEY_PATH` or `…_PRIVATE_KEY`), `GITHUB_WEBHOOK_SECRET`, sandbox repo + installation id; permissions `metadata:read` / `contents:write` / `pull_requests:write` | **production acceptance** |
| **M10 Google Search Console** | §2 — service-account JSON (`YOUST_GSC_SERVICE_ACCOUNT` etc.), a property, the service account added as **Restricted** user | **production acceptance** |
| **M10 PSI / CrUX** | §3 — `YOUST_PSI_API_KEY` with both PageSpeed Insights and Chrome UX Report APIs enabled | **production acceptance** |
| **M10 IndexNow** | §4 — `YOUST_INDEXNOW_KEY` + key file at `https://<host>/<key>.txt` + an externally verified host | **production acceptance** |
| **Per-website vault** | §5 — `YOUST_INTEGRATIONS_KEY` (base64, 32 bytes) | **production acceptance** |
| **PostgreSQL** | server + `DATABASE_URL`; CI job `real postgres` green here | **production only** (CI-BOUND) |
| **Release signing** | a signing key; detached signature over the artifacts | **production acceptance** (integrity only today) |

---

## 7. Before shipping

1. **Regenerate the metadata once more at `46b67c7`** and commit `release/` alone → rebuild at the new tip gives 12/12
   (closes F9; no code change).
2. **Sign the artifacts** (PENDING).
3. Production acceptance: the provider credentials above, PostgreSQL on the target server, signing.

Full evidence: `docs/AUDIT-FINAL.md`; machine-readable: `release/AUDIT-REPORT.json`.
