# M11 ACCEPTANCE — packaging, security artifacts, supply chain

> Branch `hermes/s21-blocker-fixes` (base `m7-parity` @ `e25e433`, the commit the independent audit `docs/AUDIT-FINAL.md`
> examined) · worktree `E:/tmp/wt-s21`, Node **v24.14.0**, npm **11.9.0**, lockfile v3 · re-verified in `node:24`
> containers on the same commit.
>
> **Status: the five audit blockers (F1–F5) are closed, with before/after evidence in §10.** §1–§6 record the security
> and supply-chain artifacts; §7 records packaging (delivered in S19, hardened here); §10 is the acceptance record of
> this session. Anything not executed is written as not executed.

## 1. Acceptance status

| Item | Status | Evidence |
|---|---|---|
| CI on this branch | **not verified from here** | the `m7-parity` run at `a8c7947` was red (§10, F3/F4); the fixes are proven on Windows and in a `node:24` container **with no Rust installed**, but a green CI run on the pushed commit is the maintainer's to confirm — this session cannot read job logs without a token |
| Dependency audit recorded, with a gate | **implemented + verified** | `npm audit --omit=dev` executed; `tests/m11-security-artifacts.test.mjs` fails on any undocumented high/critical |
| Secret scanning of the tracked tree | **implemented + verified** | `scripts/secret-scan.mjs` → 0 findings over the tracked text files; the scanner is mutation-tested against a planted key and token |
| CycloneDX 1.5 SBOM from `package-lock.json` (never the installed tree) | **implemented + verified on win32 and linux** | `node scripts/sbom.mjs` → 160 components; `--check` exits 0 on Windows **and** in a `node:24` container, same sha256; the suite regenerates it in a directory with no `node_modules` and demands identical bytes |
| SHA-256 artifact checksums + tamper detection | **implemented + verified** | `scripts/checksums.mjs`; the suite tampers, deletes and adds files and expects `MISMATCH`/`MISSING`/`EXTRA` |
| Release signing | **PENDING** | no key, no signing step, no signature file — stated, not simulated |
| Installer/upgrade/rollback correctness | **verified** | `m6-installer-lifecycle` 7/7, `m11-data-lifecycle` 20/20 in this session's `test:all` |
| Release archive / versioned distribution | **delivered (S19), hardened here** | `tools/release/build.mjs` → 12 artifacts + `MANIFEST.json` + `CHECKSUMS.txt`; see §7 and `docs/PACKAGING.md` |
| Publish to a registry / marketplace | **unsupported** | out of scope by policy (never publish) |
| **F1/F2** — installed packages importable | **closed, verified from an installed copy** | §10 |
| **F3** — SBOM platform-independent | **closed, verified on Windows + Linux** | §10 |
| **F4** — release gate no longer requires Rust | **closed, verified with no Rust on `PATH`** | §10 |
| **F5** — root bundle digest reproducible from the commit | **closed, verified by rebuild (12/12 digests)** | §10 |

## 2. Dependency audit — real counts

```
$ npm audit --omit=dev
2 vulnerabilities (1 moderate, 1 high)
$ npm audit --omit=dev --json | metadata
prod 103 · dev 28 · optional 67 · peer 0 · total 171
critical 0 · high 1 · moderate 1 · low 0
```

| Advisory | Package | Severity | Fixed by | Disposition |
|---|---|---|---|---|
| GHSA-qx2v-qp2m-jg93 · GHSA-6g55-p6wh-862q · GHSA-fxqj-rqcc-2cmp · GHSA-r28c-9q8g-f849 | `postcss` `<=8.5.22` (installed 8.4.31, transitive through `next@15.5.29`) | **high** | `next@16.5.1` (semver-major) | **accepted with reason** — see §2.1 |
| (next's own moderate advisory, same dependency chain) | `next` `9.3.4-canary.0 – 16.3.0-preview.10` | moderate | `next@16.5.1` | not gated (moderate); wait for the Next 16 migration |

### 2.1 Why the postcss advisory is accepted (and when it stops being acceptable)

`postcss` is pulled in by `next` only for its **build-time CSS pipeline**. Nothing this product ships imports it: the
engine is Rust→wasm, the adapters are plain JS, and the server is Node. The advisories require an attacker-controlled
CSS string or `sourceMappingURL` comment to be *processed by the build*, which our pipeline never does —
`npm run build` is `esbuild` over `engine/browser.js`, and Next is used only to build the M6 framework fixture.

`npm audit fix` (non-forcing) changes nothing; the only fix is `next@16.5.1`, a semver-major jump that would break the
Next adapter contract already verified in M6 (`m6-next` 8/8, `m6-isr` 8/8, `m6-pages-runtime` 8/8). That upgrade is a
milestone of its own, not a security patch.

**The acceptance expires when any of these becomes true:** (a) the product starts accepting end-user CSS or serving
`postcss`-processed output, (b) a Next 16 migration lands (then the entry must be deleted — the suite fails if an
accepted advisory is no longer vulnerable), (c) a critical-severity advisory appears in that chain (never acceptable,
the suite fails immediately).

Owner: the person who merges the Next 16 upgrade. The gate is `tests/m11-security-artifacts.test.mjs`; the table above
and the `ACCEPTED_ADVISORIES` array must stay in sync, and the suite checks that every GHSA id named in the array is
named in this document.

## 3. Secret scanning

```
$ node scripts/secret-scan.mjs
secret scan: 413 tracked text files, 3.5 MB, 8 rules — 0 finding(s), 0 allow-listed
secret scan: clean
```

Rules (each requires a credential-shaped payload, so prose that *mentions* a token prefix or a PEM header does not
trip them): PEM/PGP private-key block, GitHub tokens (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`),
`sk-` provider keys, AWS access key ids, Slack tokens, Stripe live keys, Google service-account JSON private keys, npm
tokens, plus any `.env`-shaped file that is not `.env.example`/`.sample`/`.template`/`.schema` (and `id_rsa`,
`id_ed25519`, `.npmrc.local`).

Scope, stated plainly: it scans **tracked files in the working tree**. It cannot see deleted history — that is what the
`security hygiene` CI job's gitleaks step (full history, run 49562102560 step 3 `secret scan`, `success`) is for. Neither
tool replaces rotating a credential that was ever pushed.

The suite proves the scanner is not vacuous: it writes a fake PEM, a `ghp_…` token and a `.env` into a temp directory
and requires `private-key-block`, `github-token` and `env-or-key-file` findings and exit code 1.

## 4. SBOM

```
$ node scripts/sbom.mjs
sbom written: sbom/youst-sbom.cdx.json
sbom summary: {"specVersion":"1.5","components":160,"dev":28,"workspaces":11,"optional":67,"withHashes":149,
               "withoutLicense":1,"source":"package-lock.json","serialNumber":"urn:uuid:9e9cbf5c-733c-5304-ab7a-7d2567918aa4"}
$ node scripts/sbom.mjs --check          # Windows and node:24 container: exit 0, same sha256 b0c945eb…e0963
```

* **Format:** CycloneDX **1.5** JSON, `bomFormat: CycloneDX`, one component per `name@version` with `type: library`,
  a `purl`, and a SHA-512 hash decoded from the lockfile's `integrity` field (149 of 160 — the 11 first-party
  workspaces have no registry hash, and say so in a `youst:integrity` property instead of inventing one).
* **Source of truth: `package-lock.json` only.** Not the installed tree: `node_modules` holds the
  platform-optional packages that resolved for *this* OS, so licences read from it existed on one platform and were
  missing on the next (`@esbuild/linux-x64` vs `@esbuild/win32-x64`, `@img/sharp-*`, `@next/swc-*`). That made the
  committed file valid only on the machine that generated it — the defect that turned CI red on Linux. First-party
  licences come from each workspace's tracked `package.json`; every component records which source was used in
  `youst:license-source`. The one component without a licence is `@youst/adapters`, whose manifest genuinely declares
  none — recorded, not guessed.
* **Deterministic and platform-independent:** `metadata.timestamp` is intentionally absent, `serialNumber` is a hash of
  the component list, and the suite copies only the lockfile + the first-party manifests into an empty directory (no
  `node_modules`) and requires **byte-identical** output.
* **Regenerate after any dependency change:** `node scripts/sbom.mjs` (then commit `sbom/youst-sbom.cdx.json`).
  Runtime-only view: `node scripts/sbom.mjs --omit-dev --out /tmp/sbom-runtime.cdx.json`.
* **What it is not:** an attestation. It is not signed and it does not prove a published artifact was built from it.

## 5. Checksums

```
$ node scripts/checksums.mjs <dir> --out SHA256SUMS
5891b5b5…be03  a.txt
2d711642…a4881  sub/b.bin
$ node scripts/checksums.mjs <dir> --verify SHA256SUMS
checksums: OK — 2 files match SHA256SUMS
```

* Manifest format is coreutils `sha256sum`: `<64 hex>␠␠<relative path>`, LF, sorted, forward slashes — so
  `sha256sum -c SHA256SUMS` works on Linux/macOS without this script, and the manifest is reviewable in a diff.
* `--verify` recomputes every digest; it never trusts the digest stored beside the file. Three distinct verdicts:
  `MISMATCH` (content changed), `MISSING` (file removed after signing), `EXTRA` (file added after signing). Any of them
  exits 1.
* The suite runs all three against a temporary directory, and independently recomputes each SHA-256 with `crypto`.
* **What it is not:** a signature. A checksum manifest proves integrity *relative to the manifest*; without signing it
  does not prove who produced it — see §6.

## 6. Release signing — PENDING

**There is no release signature.** No GPG key, no cosign identity, no certificate exists in this repository or this
environment, and no signing step exists in CI. Accordingly:

* no `.sig`, `.asc`, `.p7s` or `.gpg` file is committed (the suite asserts the tree contains none — a signature-shaped
  file without a signing step would be a fabricated artifact);
* `SHA256SUMS` proves the artifacts match what was hashed, nothing more;
* the `security hygiene` CI job uploads `sbom.json` as a build artifact; it signs nothing.

What signing would require (not done here, and not claimed): a key or OIDC identity held outside the repo, a
`cosign sign-blob`/`gpg --detach-sign` step in the release job, the public key or certificate published next to the
artifacts, and a documented verification command in the install docs. Until then the honest wording everywhere is
**signing PENDING**.

## 7. Packaging (delivered in S19, hardened in S21)

`release/`, `tools/release/` and `tests/m11-*` exist at this commit. The operator's guide is
`docs/PACKAGING.md`; the short form:

| Packaging capability | Status at this commit |
|---|---|
| versioned release archive + `CHECKSUMS.txt` | **delivered** — `node tools/release/build.mjs` → 12 tarballs, `MANIFEST.json`, `CHECKSUMS.txt` (`sha256sum -c` compatible) |
| installer from a downloaded archive | **verified** — `m3-install-e2e` 12/12, `m6-packaged` 6/6, and the install proof inside `verify-install.mjs` |
| upgrade / rollback / uninstall on a real app | **verified** — `m6-installer-lifecycle` 7/7, `m11-data-lifecycle` 20/20 |
| every shipped package importable from an installed copy | **verified** — 9 modules + the analyzer + the installer, from a project outside the repository (F1/F2) |
| signature + verification instructions | **PENDING** (§6) — no key exists |
| SBOM shipped inside the release | **present** in the root source bundle (`sbom/youst-sbom.cdx.json` is tracked) and regenerable offline with `node scripts/sbom.mjs` |

## 8. Re-run security suites — actual counts

| Suite | Command | Result |
|---|---|---|
| security | `node tests/m2-security.test.mjs` | `ALL 26 CHECKS PASSED` |
| auth | `node tests/m2-auth.test.mjs` | `ALL 18 CHECKS PASSED` |
| API contract | `node tests/m2-api-contract.test.mjs` | `ALL 3 CHECKS PASSED · routes 53 · documented 53` |
| deny-by-default matrix | `node tests/m6-row18.test.mjs` | `ALL 10 DENY-BY-DEFAULT CHECKS PASSED` |
| this milestone's gate | `node tests/m11-security-artifacts.test.mjs` | `ALL 21 M11 SECURITY ARTIFACT CHECKS PASSED` |
| packaging gate | `node tests/m11-packaging.test.mjs` | `13/13 packaging checks passed` |
| data lifecycle | `node tests/m11-data-lifecycle.test.mjs` | `20/20 lifecycle steps passed` |
| parity statistics | `node scripts/parity-stats.mjs --check` | `parity statistics consistent` |

Note on the route count: the contract suite reports **53** routes on this commit, while `docs/M6-ACCEPTANCE.md` §5
records 48. The number moved because M8's `/api/v1/github/*` routes were added; the 48 figure is history, 53 is current,
and both suites are green.

## 9. The gate itself

```bash
node tests/m11-security-artifacts.test.mjs
```

Asserts, in order: the audit ran and has zero critical advisories; every high/critical is accepted-and-documented; the
acceptance table is not stale; the SBOM component count is consistent with npm's; the tracked tree is secret-free; the
scanner detects planted secrets; the committed SBOM is byte-identical to a fresh generation from `package-lock.json`
**and** regenerates identically in a directory with no `node_modules`; platform-optional components carry licences from
the lockfile; the SBOM is structurally valid with unique `bom-ref`s; its versions equal the installed ones; the checksum
manifest format, digests, `MISMATCH`, `MISSING` and `EXTRA` behaviour; no fake signature exists; and this document says
signing is PENDING.

It **is** wired into `npm run test:all` (`test:m11-security`, `test:m11-packaging`, `test:m11-data-lifecycle`), which is
how the previous candidate's Linux run went red: the suites finally ran on a non-Windows host. Their platform
dependence is the thing that was fixed in S21 (§10 F3/F4), not something hidden by leaving them out of the gate.

## 10. Audit blockers F1–F5 — closed, with before/after evidence

An independent audit (`docs/AUDIT-FINAL.md`, `release/AUDIT-REPORT.json`) reproduced five blockers on `a8c7947` and
returned `blocked`. This section is the acceptance record of the fixes. Every "after" line is a command that was run on
this branch; nothing here is a description of an intention.

### F1 / F2 — the packed packages could not be imported from an installed copy

**Before** (fresh project outside the repository, `npm install` of the packed tarballs, audit's reproduction):

```
$ node --input-type=module -e "await import('@youst/integrations')"
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '…\node_modules\@youst\youst-auth\src\mfa.mjs'
  imported from …\node_modules\@youst\integrations\src\vault.mjs
$ node --input-type=module -e "await import('@youst/github')"
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '…\node_modules\@youst\youst-core\src\engine\patch.js'
  imported from …\node_modules\@youst\github\src\metadata.mjs
```

**Fix.** Every cross-package import in `@youst/integrations` and `@youst/github` uses a bare package specifier
(`@youst/auth/mfa`, `@youst/core/engine/patch.js`, `@youst/core/lib/independent-analysis.mjs`), the subpaths are
declared in the sibling packages' `exports` maps, and the sibling is declared under `dependencies`. The files stay where
they are: no crypto or code is duplicated, and `grep -rn "\.\./\.\./" packages/youst-integrations packages/youst-github`
now returns nothing.

**After** (same fresh project, installing the twelve tarballs from `release/dist`):

```
$ node gate.mjs
{ "@youst/core": {"ok": true, "exports": 32},
  "@youst/integrations": {"ok": true, "exports": 72},
  "@youst/github": {"ok": true, "exports": 35},
  "vaultRoundTrip": true,                       # @youst/integrations vault ⇄ @youst/auth/mfa crypto
  "githubProposalChanges": ["title", "description"],   # @youst/github → @youst/core/engine/patch.js
  "analyzer": "function" }
```

and `verify-install.mjs` now treats both packages as **required** (39/39 checks, `status: VERIFIED`), including
`the integrations vault encrypts and decrypts a secret from the installed copy` and `the GitHub PR metadata proposal
rewrites a page from the installed copy (patch.js through @youst/core)`. A regression is a failing check, not a
recorded "defect" as it was before.

### F3 — the SBOM was platform-dependent, which is what turned CI red

**Before** (Linux container, `node:24`, tree at `e25e433`, `npm ci` inside the container, the generator from that
commit):

```
$ node scripts/sbom.mjs --check
sbom: sbom/youst-sbom.cdx.json is stale — run: node scripts/sbom.mjs
BEFORE_SBOM_EXIT=1
```

**Fix.** `scripts/sbom.mjs` reads `package-lock.json` only — name, version and `integrity` from the lock entry, licence
from the lock entry (or, for a first-party workspace, its tracked `package.json`) — and never `node_modules`. The header
of the script states why the installed tree is the wrong source: it holds only the platform-optional packages that
resolved for the running OS (`@esbuild/linux-x64` vs `@esbuild/win32-x64`, `@img/sharp-*`, `@next/swc-*`), so a licence
read from there exists on one platform and is missing on the next. Each component now records its licence source in
`youst:license-source`.

**After** (same Linux tree, same Linux `node_modules`, same command):

```
$ node scripts/sbom.mjs --check
sbom consistent: {"specVersion":"1.5","components":160,"dev":28,"workspaces":11,"optional":67,
                  "withHashes":149,"withoutLicense":1,"source":"package-lock.json",
                  "serialNumber":"urn:uuid:9e9cbf5c-733c-5304-ab7a-7d2567918aa4"}
AFTER_SBOM_EXIT=0
```

`node scripts/sbom.mjs --check` is exit 0 on Windows and on the Linux container, on the **same bytes**
(`sha256 b0c945eb…e0963`). `tests/m11-security-artifacts.test.mjs` also regenerates the SBOM in a directory that
contains no `node_modules` at all and requires byte-identical output — the platform dependence cannot come back.

### F4 — the release gate demanded a Rust toolchain

**Before** (`tools/release/verify-install.mjs` at `e25e433`, on a host with no Rust, which is the host the product is
for):

```
add('cargo/rustc exist on the normal PATH (so the strip is meaningful)', rustBefore.cargo.found && rustBefore.rustc.found, rustBefore);
=> on THIS host the old check would fail, because cargo/rustc do not exist
```

**Fix.** The gate now asserts the thing the product claims — *no `cargo`/`rustc` resolver in the analyzer's
environment* — which is true both when a toolchain was stripped and when the host never had one, and it records which
case applied in `env.rustOnHost`. `verifyInstall({ env })` accepts an environment, so the suite can model a Rust-free
host on a machine that has Rust.

**After**:

```
# Windows, full install verification with a PATH that never saw Rust
await step('the packaging gate is green on a host that has no Rust toolchain at all')
  ✓ 13/13 packaging checks passed

# Linux container (node:24), no cargo, no rustc:
$ npm run test:all
TESTALL_EXIT=0
```

### F5 — the root source bundle's digest was not reproducible

**Before** (audit): rebuilding from a fresh `a8c7947` checkout reproduced **11 of 12** digests; the root bundle's bytes
depended on the tree that packed it (`dist/youst-seo-for-html-0.1.0.tgz dd56232e51… != committed 68def739ee…`), and
`MANIFEST.json` was stamped `7d09710` — a different branch. The bundle also contained `release/MANIFEST.json`, whose
digest was inside the file it was hashing.

**Fix.** The root bundle is packed from a materialised copy of the files **tracked at HEAD** (`git archive HEAD` via
`tools/release/tar.mjs`) in a directory outside the working tree, with `release/MANIFEST.json`, `release/CHECKSUMS.txt`,
`release/verify-report.json` and `release/dist` excluded so the digest cannot depend on itself. Three further causes
were found and fixed on the way, all of them line endings:

1. `.gitattributes` now pins `eol=lf` for `*.sql` and `*.css` — the only extensions that ship inside a package and
   were **not** normalised, so `@youst/auth`'s migrations and `@youst/editor`'s assets shipped CRLF on Windows.
2. `git archive` performs checkout conversions, so with `core.autocrlf=true` a Windows machine wrote CRLF into the
   archive for every text file without an `eol` attribute (`LICENSE`, `*.html`, `.gitattributes`). The archive is now
   taken with `-c core.autocrlf=false -c core.eol=lf`.
3. The manifest states the scope in machine-readable form (`build.reproducibility`), and the committed
   manifest/checksums are regenerated at the release commit instead of another branch's commit.

**After**:

```
$ node tools/release/build.mjs --out …Δ1 ; node tools/release/build.mjs --out …Δ2
12/12 digests identical across two builds of the same tree
(and with a stray untracked file + a 64 KiB junk .tgz dropped into the repository: still 12/12)

# independent Windows clone of the same commit
independent Windows clone rebuild vs committed CHECKSUMS: 12 / 12

# clean linux-x64 clone of the same commit (node:24 container)
linux rebuild vs committed (windows-built) CHECKSUMS: 8-12 / 12, with every path,
size, mode and inner-tar payload identical
#   intermediate content-level measurements: 9/12 (both line-ending causes present),
#   11/12 after the .sql/.css pin, 12/12 after the archive-conversion pin
```

The platform-independent part is the **content**: the two CRLF causes are fixed and checked by the
suite. The `.tgz` bytes are not claimed identical across operating systems, because npm compresses
with the zlib that ships with Node and a different Node build can deflate the same payload to
different bytes — measured win32 node v24.14.0 against node:24 v24.24.0: 12/12 in one run, 8/12 in a
re-run minutes later, entries and payloads unchanged. Same-platform, same-toolchain, same-checkout
reproducibility is what the committed digests promise, and that is asserted by `m11-packaging`.

`tests/m11-packaging.test.mjs` asserts that every path inside the root bundle is a path tracked at
`build.rootBundle.commit`, that the describing files are excluded, that a rebuild with untracked junk yields the same
12 digests, and that every shipped extension is pinned to LF in `.gitattributes` — so the claim fails loudly if a new
file type is added without pinning it.

### Still not done (stated, not implied)

* **No signature.** `signing.status = "PENDING"`; the checksums prove integrity, not authenticity (§6).
* **A green CI run on the pushed commit.** This session cannot read Actions logs without a token. What is proven here
  is `npm run test:all` exit 0 on Windows (63 script blocks, 880 check lines) and exit 0 in a `node:24` container with
  no Rust installed, plus `sbom --check`, `parity-stats --check` and `verify-install --manifest` exit 0.
* **PostgreSQL evidence** stays CI-bound (`real postgres` job).
