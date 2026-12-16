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

## Artifacts (12 packages)

The authoritative artifact table — file name, size and sha256 for all twelve — is
`release/MANIFEST.json`. The digests are mirrored in `release/CHECKSUMS.txt`, which is the file a
consumer verifies:

```bash
cd release && sha256sum -c CHECKSUMS.txt   # → 12/12 OK
```

This document deliberately does not repeat the digests: they are regenerated whenever a file that
lives inside the source bundle changes, and a stale copy in prose is worse than no copy.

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
