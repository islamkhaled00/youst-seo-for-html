# FINAL — youst-seo-for-html release candidate (frozen)

**Verdict: `clean_for_release_candidate`** — technical release-candidate readiness holds on this tree.
Development stops here; only a confirmed release-blocking defect may reopen it.

## Three identities — do not conflate them

| Role | Value | Meaning |
|---|---|---|
| **source SHA** | `33c24a5b07f185f71dfa32c65acbac40c5de3eb0` | the tree that was packed into the artifacts below; it carries the F8 fix and its regression gate |
| **delivery commit** | the commit storing this file and `release/MANIFEST.json` | documentation only: `release/` is excluded from the source bundle, so it does not change any digest |
| **artifact digests** | table below / `release/CHECKSUMS.txt` | what a consumer verifies — not a commit |

The manifest cannot name its own commit (a file cannot contain its own hash), so it names the tree it
packed and states the role explicitly.

## Artifacts (12 · 9,381,459 bytes)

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
| `dist/youst-seo-for-html-0.1.0.tgz` | 9,060,192 | `a82422357b87c5151d253662170d6119da17a91e3af0fedb4eb87507d8a90c1e` |

Verify: `cd release && sha256sum -c CHECKSUMS.txt` → `12/12 OK`.
Reproduced independently from a fresh worktree in this session: `CHECKSUMS.txt` came back **byte-identical**.

## Install — customer, no Rust, no Yoast

```bash
mkdir youst && cd youst && npm init -y
npm install /path/to/release/dist/youst-core-1.0.0.tgz \
            /path/to/release/dist/youst-store-1.0.0.tgz \
            /path/to/release/dist/youst-cli-1.0.0.tgz
npx youst init --locale ar        # or --locale en
npx youst analyze --html ./page.html
```

Verified with `cargo`/`rustc` stripped from `PATH`: the analyzer reports `rust-score` / `rust-wasm`, the WASM
artifact is 167,185 B (`223e0f87…d6988b`), `node_modules/yoastseo` is absent, and `@youst/core`,
`@youst/integrations`, `@youst/github` all import from the installed copy.

## Findings F1–F9 — all closed

`@youst/integrations` and `@youst/github` unimportable when installed · SBOM tied to the build platform ·
verification demanded Rust · root bundle not reproducible · SBOM gate used npm's version-dependent counts ·
metadata built at an older commit · **shipped tarballs embedded CRLF (10/12 differed from a Linux rebuild)** ·
metadata committed alongside a code change.

Each has a reproduction in `docs/AUDIT-FINAL.md`; the CRLF gate was mutation-tested (reintroduce CRLF → 14/15,
exit 1) so it cannot pass silently.

## Milestones

| | status |
|---|---|
| M0–M5 | accepted earlier (architecture, auth/RBAC, installer + SDK, editor, settings, storage incl. PostgreSQL lifecycle) |
| M6 | verified — adapters, ISR, installer, live cache (11 checks), scan/locale fixes |
| M7 | verified — independent Rust/WASM engine and scoring; parity 33 verified / 18 partial / 0 missing / 4 unverified of 55 |
| M8 | implemented + offline-verified (41 checks) · **external BLOCKED** |
| M9 | implemented + verified (20 checks, two orgs, tenant isolation) |
| M10 | integrations 41 + sitemaps/robots 26 offline-verified · **providers BLOCKED** · news/video sitemaps unsupported by the data model |
| M11 | this release candidate: packaging 15, data lifecycle 20, security artifacts 21 |

## Not verified — and therefore not claimed

GitHub App live installation · Search Console · PSI/CrUX field data · IndexNow submission · PostgreSQL on a
customer host (CI-bound, job green) · WordPress runtime · multi-instance deployment (disabled) · **signing**.

## This release is UNSIGNED

Only SHA-256 checksums exist; nothing pretends to be a signature. `signing.status = PENDING` in the manifest
and in the acceptance docs. A detached signature must be produced by the owner with an owner-controlled key
before publication.

## Accepted security exception

`postcss <=8.5.22` (high, transitive via `next@15`, build-time only) — accepted with a written reason; the fix
is `next@16.5.1`, a major that would invalidate the verified Next adapter. Revisit when the adapter is
re-verified on 16.x.

## Awaiting owner decisions (none performed)

merge `m7-parity` → `main` · create/push release tags · publish packages · external deployment · any licensing
or commercial-edition change · produce the release signature.
