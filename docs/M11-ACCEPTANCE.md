# M11 ACCEPTANCE — packaging, security artifacts, supply chain

> Branch `hermes/s19-security-docs` (base `m7-parity` @ `75dac9d`) · worktree `E:/tmp/wt-s19cd`, Node **v24.14.0**,
> npm lockfile v3.
>
> **This document is deliberately split in two halves:** what *this* branch delivers and proves (the security and
> supply-chain artifacts in §1–§6), and what another session's packaging work must deliver (§7). Nothing in §7 is
> claimed as done because no `release/` directory exists at this commit.

## 1. Acceptance status

| Item | Status | Evidence |
|---|---|---|
| CI on this branch | **verified** | [run 49577546594](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49577546594) @ `fa2d8be` — **7/7 jobs `success`**, including `security hygiene` (gitleaks, `npm audit --omit=dev --audit-level=critical`, CycloneDX step) and `npm run test:all` on node 22/24 |
| Dependency audit recorded, with a gate | **implemented + verified** | `npm audit --omit=dev` executed; `tests/m11-security-artifacts.test.mjs` fails on any undocumented high/critical |
| Secret scanning of the tracked tree | **implemented + verified** | `scripts/secret-scan.mjs` → 0 findings over 413 tracked text files; the scanner is mutation-tested against a planted key and token |
| CycloneDX 1.5 SBOM from the real installed tree | **implemented + verified** | `node scripts/sbom.mjs` → 171 components; `--check` proves the committed file is current |
| SHA-256 artifact checksums + tamper detection | **implemented + verified** | `scripts/checksums.mjs`; the suite tampers, deletes and adds files and expects `MISMATCH`/`MISSING`/`EXTRA` |
| Release signing | **PENDING** | no key, no signing step, no signature file — stated, not simulated |
| Installer/upgrade/rollback correctness | **verified (inherited)** | `m6-installer-lifecycle` 7/7, `m3-e2e` 12/12 in the inherited CI run |
| Release archive / versioned distribution | **not delivered here** | owned by the packaging session; no `release/`, no `tools/release/` at this commit |
| Publish to a registry / marketplace | **unsupported** | out of scope by policy (never publish) |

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
sbom summary: {"specVersion":"1.5","components":171,"dev":28,"workspaces":11,"withHashes":149,
               "installedPackageJsonFilesRead":103,"serialNumber":"urn:uuid:c76ec4bd-e954-5710-ab7a-88dea0415673"}
```

* **Format:** CycloneDX **1.5** JSON, `bomFormat: CycloneDX`, one component per `name@version` with `type: library`,
  a `purl`, and a SHA-512 hash decoded from the lockfile's `integrity` field (149 of 171 — the 11 first-party
  workspaces and the `file:` links have no registry hash, and say so in a `youst:integrity` property instead of
  inventing one).
* **Source of truth:** `package-lock.json` (which `npm ci` materialises exactly) plus each installed
  `package.json` for the license. No network, no `@cyclonedx/cyclonedx-npm` download — CI's SBOM step currently needs
  `npm i --no-save @cyclonedx/cyclonedx-npm`; this script does not.
* **Deterministic:** `metadata.timestamp` is intentionally absent, and `serialNumber` is derived from a hash of the
  component list, so the file changes only when the dependency tree changes. `node scripts/sbom.mjs --check` is the
  gate the suite runs.
* **Regenerate after any dependency change:** `node scripts/sbom.mjs` (then commit `sbom/youst-sbom.cdx.json`).
  Runtime-only view: `node scripts/sbom.mjs --omit-dev --out /tmp/sbom-runtime.cdx.json`.
* **What it is not:** an attestation. It describes the tree that `npm ci` produced on this platform; it is not signed,
  and it does not prove the published artifact was built from it.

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

## 7. Packaging (owned by another session — not delivered here)

At base commit `75dac9d` there is **no** `release/` directory and **no** `tools/release/`. `docs/INSTALL.md`,
`docs/DEPLOYMENT.md`, `docs/BACKUP-RESTORE.md` and `tests/m11-*` (other than this session's security-artifacts suite)
belong to that session. This branch therefore does not claim any of it:

| Packaging capability | Status here |
|---|---|
| versioned release archive + `SHA256SUMS` | **absent** (`scripts/checksums.mjs` is ready to produce the manifest; nothing produces the archive) |
| installer from a downloaded archive | inherited only (`m3-install-e2e` 12/12, `m6-packaged` 6/6 in the base CI run) |
| upgrade / rollback / uninstall on a real app | inherited only (`m6-installer-lifecycle` 7/7) |
| signature + verification instructions | **PENDING** (§6) |
| SBOM shipped inside the release | **not wired** — the file exists at `sbom/youst-sbom.cdx.json`, the release job must copy it |

When that work merges, the merge resolves this section by reading `release/`; whoever merges must replace the rows
above with the packaging session's executed evidence, not with prose.

## 8. Re-run security suites — actual counts

| Suite | Command | Result |
|---|---|---|
| security | `node tests/m2-security.test.mjs` | `ALL 26 CHECKS PASSED` |
| auth | `node tests/m2-auth.test.mjs` | `ALL 18 CHECKS PASSED` |
| API contract | `node tests/m2-api-contract.test.mjs` | `ALL 3 CHECKS PASSED · routes 53 · documented 53` |
| deny-by-default matrix | `node tests/m6-row18.test.mjs` | `ALL 10 DENY-BY-DEFAULT CHECKS PASSED` |
| this milestone's gate | `node tests/m11-security-artifacts.test.mjs` | `ALL 19 M11 SECURITY ARTIFACT CHECKS PASSED` |
| parity statistics | `node scripts/parity-stats.mjs --check` | `parity statistics consistent` (33 ✅ / 18 🟡 / 0 ❌ / 4 ❓ of 55) |

Note on the route count: the contract suite reports **53** routes on this commit, while `docs/M6-ACCEPTANCE.md` §5
records 48. The number moved because M8's `/api/v1/github/*` routes were added; the 48 figure is history, 53 is current,
and both suites are green.

## 9. The gate itself

```bash
node tests/m11-security-artifacts.test.mjs
```

Asserts, in order: the audit ran and has zero critical advisories; every high/critical is accepted-and-documented; the
acceptance table is not stale; the SBOM component count is consistent with npm's; the tracked tree is secret-free; the
scanner detects planted secrets; the committed SBOM is byte-identical to a fresh one; the SBOM is structurally valid
with unique `bom-ref`s; its versions equal the installed ones; the checksum manifest format, digests, `MISMATCH`,
`MISSING` and `EXTRA` behaviour; no fake signature exists; and this document says signing is PENDING.

It is **not** wired into `npm run test:all` in this branch (that file is shared with the packaging session); CI wiring is
the release session's decision. Until then it is run directly, and its result is quoted in §8.
