# FINAL — youst-seo-for-html release candidate

**Verdict: `clean_for_release_candidate`** — frozen. No development continues past this file unless a
confirmed release-blocking defect appears.

## The three identities you must not conflate

| Role | Value | Meaning |
|---|---|---|
| **source SHA** | `46b67c75f834767f5b328a11005fbff316796359` | the tree that was packed: it contains the F8 fix and its regression gate |
| **delivery SHA** | `8ce94d9f7b5a0429eb1eda90f15271988cccd1ad` | the commit carrying this release metadata; CI run 49777994303 = **7/7 jobs success** |
| **artifact digests** | see the table below / `release/CHECKSUMS.txt` | what a third party verifies. A consumer checks artifacts, not commits |

Why the manifest names the source SHA and not itself: a file cannot contain the hash of the commit that
contains it. `release/` is excluded from the source bundle, so a later documentation-only commit does not
change any artifact digest — proven, not assumed: rebuilding at `8ce94d9` produced a **byte-identical**
`CHECKSUMS.txt`.

## Artifacts (12 · 9,389,410 bytes)

| path | bytes | sha256 |
|---|---:|---|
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
| `dist/youst-seo-for-html-0.1.0.tgz` | 9,068,143 | `f43ccf61bf036d6f187ad736c15ce60779576844c7e3bf46204c561316be5e7f` |

Verify: `cd release && sha256sum -c CHECKSUMS.txt` → `12/12 OK`.

## Install (customer, no Rust, no yoastseo)

```bash
mkdir youst && cd youst && npm init -y
npm install /path/to/release/dist/youst-core-1.0.0.tgz \
            /path/to/release/dist/youst-store-1.0.0.tgz \
            /path/to/release/dist/youst-cli-1.0.0.tgz
npx youst init --locale ar          # or --locale en
npx youst analyze --html ./page.html
```

Independently reproduced on a machine with `cargo`/`rustc` **stripped from PATH**: the analyzer reports
`rust-score` / `rust-wasm`, the WASM artifact is 167,185 B (`223e0f87…d6988b`), and `node_modules/yoastseo`
is absent. `@youst/core`, `@youst/integrations` and `@youst/github` all import from the installed copy.

## Audit findings F1–F9 — all closed

F1 installed packages could not import siblings · F2 github→core relative import · F3 SBOM depended on the
build platform · F4 verification demanded Rust · F5 root bundle not reproducible · F6 SBOM gate used npm's
version-dependent counts · F7 metadata built at an older commit · **F8 shipped tarballs embedded CRLF
(10/12 differed from a Linux rebuild)** · F9 metadata committed together with a code change.

Each has a reproduction in `docs/AUDIT-FINAL.md` and a regression gate where one was missing — the CRLF
gate opens every artifact and fails on any text entry containing CRLF, and was mutation-tested
(reintroducing CRLF → 14/15, exit 1).

## Milestones

| | status |
|---|---|
| M0–M5 | accepted earlier (architecture, auth/RBAC, installer + SDK, editor, settings, storage incl. PostgreSQL lifecycle) |
| M6 | verified — adapters, ISR, installer, live cache (11 checks), scan/locale fixes |
| M7 | verified — independent Rust/WASM engine, independent scoring, 55-row parity: 33 verified / 18 partial / 0 missing / 4 unverified |
| M8 | implemented + offline-verified (41 checks) · **external BLOCKED** |
| M9 | implemented + verified (20 checks, two orgs, isolation) |
| M10 | integrations 41 + sitemaps/robots 26 offline-verified (byte-identical) · **providers BLOCKED** · news/video sitemaps unsupported by the data model |
| M11 | this release candidate: packaging 15 checks, data lifecycle 20 steps, security artifacts 21 checks |

## Not verified, and not claimed

GitHub App live installation · Search Console · PSI/CrUX field data · IndexNow submission · PostgreSQL on a
customer host (CI-bound) · WordPress runtime · multi-instance deployment (disabled) · **signing**.

## This release is UNSIGNED

Only SHA-256 checksums exist. No file pretends to be a signature. A detached signature must be produced by
the owner with an owner-controlled key before publication: `signing.status = PENDING` in `release/MANIFEST.json`.

## Awaiting owner decisions

merge `m7-parity` → `main` · create/push release tags · publish packages · external deployment · any
licensing or commercial-edition change · produce the release signature. **None of these were performed.**
