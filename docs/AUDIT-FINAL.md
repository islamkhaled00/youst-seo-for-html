# AUDIT-FINAL — independent audit, closed at 8ce94d9

Auditor: Hermes (orchestrator) and three independent audit passes (S20, S22, S22-reaudit) working from
fresh worktrees, never from a development tree. This file records **what was executed**, not what was
intended.

## Requirement table

| # | Requirement | Command | Result |
|---|---|---|---|
| 1 | clean install | `npm ci` | exit 0, 103 packages |
| 2 | full suite | `npm run test:all` | exit 0, 63 script blocks (see CI 49777994303 = 7/7 for the authoritative run) |
| 3 | 12 artifact digests reproduced independently | fresh worktree `E:/tmp/wt-final` @ 8ce94d9 → `npm ci` → `node tools/release/build.mjs` → `sha256sum -c CHECKSUMS.txt` | **12/12 OK**, and `CHECKSUMS.txt` **byte-identical** to the committed file |
| 4 | no CRLF in any shipped text entry | opened all 12 tarballs | 530 text entries, **0 CRLF**; 56 binary entries exempt by content |
| 5 | shipped source contains the F8 fix and gate | read `package/tools/release/build.mjs` and `package/tests/m11-packaging.test.mjs` out of the root bundle | `lfCommitTree()` present · gate string present · the bundled files themselves contain no CRLF |
| 6 | SBOM | `node scripts/sbom.mjs --check` | exit 0 · CycloneDX 1.5 · 160 components · 149 with hashes · source `package-lock.json` |
| 7 | parity | `node scripts/parity-stats.mjs --check` | exit 0 · 33 verified / 18 partial / 0 missing / 4 unverified of 55 rows |
| 8 | unsigned and honest about it | scan for signature-shaped files | none; `signing.status = PENDING` in the manifest and in every acceptance doc |
| 9 | installed-copy independence | install outside the repo, PATH stripped of cargo/rustc | analyzer returns `rust-score`/`rust-wasm`; wasm 167,185 B `223e0f87…d6988b`; 0 `yoastseo`; @rankmadar/core 32 / integrations 72 / github 35 exports |

## Findings F1–F9

| id | finding | status | evidence |
|---|---|---|---|
| F1 | `@rankmadar/integrations` unimportable from an installed copy (`../../rankmadar-auth/src/mfa.mjs`) | closed | exports subpath added; 72 exports resolve; vault encrypt/decrypt round-trips |
| F2 | `@rankmadar/github` imported `@rankmadar/core` by relative path | closed | 35 exports; `proposeMetadata` returns `["title","description"]` |
| F3 | SBOM validity depended on the build platform | closed | now generated from `package-lock.json`; `--check` exit 0 on Windows **and** Linux, byte-identical |
| F4 | `verify-install` required cargo/rustc, contradicting the product | closed | gate now asserts the analyzer needs no Rust; `test:all` green in a Rust-free `node:24` |
| F5 | root source bundle digest not reproducible | closed | packed from `git archive` with `core.autocrlf=false, core.eol=lf`; 12/12 on rebuild |
| F6 | SBOM gate compared against npm's version-dependent counts (failed on Node 22 only) | closed | assertion now equals the lockfile's unique `name@version` set; 21/21 on npm 10 **and** 11; mutation-tested (drop a component → exit 1; bump a version → exit 1) |
| F7 | metadata regenerated at an older commit | closed | rebuilt at the tip; 12/12 |
| F8 | shipped tarballs embedded CRLF; 10/12 differed from a Linux rebuild | closed | workspace packages are now packed from the canonical LF tree; byte-level gate added and mutation-tested (reintroduce CRLF → 14/15, exit 1) |
| F9 | metadata committed in the same commit as a code change, so the bundle excluded the fix | closed | rebuilt from a clean tree; rebuilding at 8ce94d9 yields a byte-identical `CHECKSUMS.txt` |

## Verdict

**`clean_for_release_candidate`** — every mandatory technical requirement above passed on the shipped tree.
Release candidate is frozen.

This is **not** full production acceptance. The following were never executed here and are recorded as
blockers, not as passes:

- GitHub App live installation and a real sandbox PR (needs `GITHUB_APP_ID`, a private key, a sandbox repo)
- Search Console, PageSpeed/CrUX field data, IndexNow submissions (need credentials)
- PostgreSQL against a customer host (the CI job `real postgres` is green at the delivery SHA)
- WordPress runtime (never tested; not claimed)
- multi-instance deployment (disabled; cache coherence unproven)
- **signing** — this release is UNSIGNED; only SHA-256 checksums exist

## Security exceptions

| id | advisory | status | reason |
|---|---|---|---|
| S1 | `postcss <=8.5.22` (high, transitive via `next@15`, build-time only) | accepted-with-reason | the fix is `next@16.5.1`, a major that would invalidate the verified Next adapter; the package is not part of the shipped runtime. Revisit when the Next adapter is re-verified on 16.x |

## Independent auditor confirmation (session S22, branch `hermes/s22-reaudit` @ `302b42f`)

The auditor worked from its own fresh worktree and confirmed the release candidate independently of the
integrator's numbers:

- rebuild at `8ce94d9` → **12/12 digests identical**, root bundle `f43ccf61…` (9,068,143 B) equal to the committed digest, `differ: []`
- `sha256sum -c CHECKSUMS.txt` → **12/12 OK** over both its own rebuild and `release/dist`
- `npm run test:all` → exit 0, **63 blocks / 915 check lines / 0 failures**
- CI [49777994303](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49777994303) → **7/7 jobs**
- `sbom --check` exit 0 (160 components) · `parity --check` exit 0 (33/18/0/4)
- root bundle contains the F8 fix (`build.mjs:111 lfCommitTree()`, used `:241`) and its gate (`m11-packaging.test.mjs:196`, assertion `:211`)
- **0** signature-shaped files; `signing.status = PENDING`
- installed copy: core 32 / integrations 72 / github 35 exports, wasm `223e0f87…`, 0 `yoastseo`, analyzer runs with cargo/rustc stripped

**Verdict at `8ce94d9`: `clean` for release-candidate readiness.** After that SHA, two documentation-and-metadata
commits followed (this file lives inside the source bundle), so the root artifact was rebuilt once from the
final tree; the packable packages are unchanged and re-verified at 12/12. The auditor could not re-measure a
Linux rebuild of the new packing because Docker was down — recorded as unverified rather than assumed.
