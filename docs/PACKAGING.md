# PACKAGING — how the release candidate is built, verified and reproduced

This document is the operator's view of `tools/release/`, `scripts/sbom.mjs` and the two suites that
gate them (`tests/m11-packaging.test.mjs`, `tests/m11-security-artifacts.test.mjs`). It exists because
the packaging gate itself was audited and found wanting (`docs/AUDIT-FINAL.md`, §2 F1–F5): everything
below states what is *proved by a command*, and the commands are listed with it.

## 1. Build

```bash
node tools/release/build.mjs                    # → release/dist/*.tgz, release/MANIFEST.json, release/CHECKSUMS.txt
node tools/release/build.mjs --out <dir> --manifest <file> --checksums <file>
```

Twelve artifacts: the 11 workspace packages (`packages/*`) and the root source bundle.

* Each **workspace tarball** is `npm pack` of `packages/<name>` — the directory that ships.
* The **root source bundle** is packed from a materialised copy of the files **tracked at HEAD**
  (`git archive HEAD`, decoded with `tools/release/tar.mjs`, written to a directory outside the
  working tree). It is never packed from the working tree.

Every tarball is then opened with this repository's own reader and refused if it ships `yoastseo`, a
wasm loader without `rankmadar_keyphrase_distribution.wasm`, a `bin` that is not in the artifact, or an
install-time script that names `cargo`/`rustc`/`rustup`/`wasm-pack`.

## 2. What is reproducible, precisely

`MANIFEST.json → build.reproducibility` carries this, and `tests/m11-packaging.test.mjs` asserts it:

| Artifact | Claim | Why it holds |
|---|---|---|
| 11 workspace tarballs | byte-identical on rebuild | `npm pack` normalises entry mtimes and modes |
| root source bundle | byte-identical on rebuild of the same commit | content is a function of the commit (`git archive`), not of the working tree |
| any artifact, across operating systems | **content** identical; `.tgz` bytes not claimed | line endings are pinned in `.gitattributes` and in `git archive`, and modes/mtimes are normalised — but npm gzips with the runtime's zlib, so the compressed bytes also depend on the Node build |

Line endings were the content-level story, and there were two of them:

1. **Packages.** `core.autocrlf` rewrites text files on a Windows checkout, so `@rankmadar/auth`'s
   migrations (`.sql`) and `@rankmadar/editor`'s assets (`.css`) — the only shipped extensions that were
   not pinned — went into the tarball as CRLF on Windows and LF on Linux. `.gitattributes` now pins
   `eol=lf` for them, and `tests/m11-packaging` asserts that every extension which appears inside a
   package is pinned, so the claim cannot rot when a new file type is added.
2. **The source bundle.** `git archive` performs checkout conversions too, so with
   `core.autocrlf=true` a Windows machine wrote CRLF into the archive for every text file whose
   extension has no `eol` attribute (`LICENSE`, `*.html`, `.gitattributes` itself, …). The archive is
   now taken with `-c core.autocrlf=false -c core.eol=lf`, which makes its payload a function of the
   commit alone.

Measured this session, win32-x64 (node v24.14.0) against a clean linux-x64 clone (node v24.24.0):

```
before either pin : 9 / 12 byte-equal (auth, editor, source bundle differed by CRLF bytes)
after the .sql/.css pin : 11 / 12 (the source bundle still carried CRLF from git archive)
after the archive pin   : 12 / 12 byte-equal  — and 8 / 12 on a re-run minutes later,
                          with every path, size, mode and inner-tar payload still identical
```

That last line is why byte-identity is not claimed across runtimes: the *content* is platform-neutral,
the gzip stream is a function of the zlib that ships with Node. Reproduce the committed digests with
the toolchain recorded in `MANIFEST.json → build.node` / `build.npm`, from a clean checkout. A
mode-modified checkout (a Windows drive mounted into a container, a hand-set executable bit on a
`bin`) is a different input and is outside the claim entirely.

The root bundle excludes `release/MANIFEST.json`, `release/CHECKSUMS.txt`,
`release/verify-report.json` and `release/dist`. A manifest cannot sit inside the tarball whose digest
it contains: the digest would depend on itself and no build could ever be reproduced.

The negative test is deliberate: the suite drops an untracked stray file (and a 64 KiB `.tgz`) into
the repository, rebuilds, and requires **all 12 digests to match** the first build. Before this rule,
those leftovers were packed into the source bundle and changed its digest.

### Reproducing the committed digests

```bash
node tools/release/build.mjs --out /tmp/rc/dist --manifest /tmp/rc/MANIFEST.json --checksums /tmp/rc/CHECKSUMS.txt
cd /tmp/rc && sha256sum -c CHECKSUMS.txt          # (paths inside are relative to the manifest dir)
```

`build.git.sha` and `build.rootBundle.commit` name the commit the artifacts were built from. A
rebuild **on the same platform** at that commit reproduces every digest. `release/dist/*.tgz` is
git-ignored and is not shipped in git; the digests are the contract.

## 3. Verify an install

```bash
node tools/release/verify-install.mjs --manifest release/MANIFEST.json
```

Creates a fresh npm project **outside the repository**, installs the tarballs there, and proves from
the installed copy only:

* no `yoastseo` in the tree, the lockfile or any manifest;
* the wasm artifact is present with the committed sha256;
* the analyzer runs twice, identically, with **no cargo/rustc resolver on `PATH`**;
* the CLI (`init` → `analyze` → `export`), the installer, the SDK, the editor and every shipped module
  surface answers a real call (nine modules are imported directly; `@rankmadar/core` is proven by the
  analyzer and `@rankmadar/installer` by the install step) — including `@rankmadar/integrations` (vault
  encrypt/decrypt round-trip) and `@rankmadar/github` (a real PR metadata proposal, which exercises
  `@rankmadar/core/engine/patch.js`);
* a wasm-less tarball is refused by the analyzer with `ENOWASM`.

`integrations` and `github` are **required** packages in this gate. They were previously excused as a
recorded defect, which is how two packages that could not be imported from `node_modules` reached a
release candidate.

### Rust is never required

The gate asserts that the analyzer's environment has **no `cargo`/`rustc` resolver**, which is true
both when the host had a toolchain to strip and when the host never had one. It does **not** require
Rust to be installed: an earlier version did, so the gate failed on exactly the clean Linux host it
was supposed to certify. `tests/m11-packaging.test.mjs` runs the entire install verification a second
time against a `PATH` with no Rust in it (`verifyInstall({ env })`) and requires it to be green.

## 4. SBOM

```bash
node scripts/sbom.mjs          # writes sbom/rankmadar-sbom.cdx.json
node scripts/sbom.mjs --check  # exit 1 if the committed file is stale
```

CycloneDX 1.5, byte-stable, generated from `package-lock.json` — **never from the installed tree**.
`node_modules` only contains the platform-optional packages that resolved for the running OS
(`@esbuild/linux-x64` exists on Linux and not on Windows; `@next/swc-win32-x64-msvc` the other way
round), so a generator that read licences from `node_modules` produced a file that was only current on
the machine that made it. That is what turned CI red on Linux. Licences now come from the lockfile
entry, or from the first-party package's tracked `package.json`; every component records which, in
`youst:license-source`.

The suite proves the property directly: it copies only `scripts/sbom.mjs`, `package.json`,
`package-lock.json` and the first-party manifests into an empty directory (no `node_modules`) and
requires **byte-identical** output.

## 5. Gates, in the order CI runs them

```bash
node scripts/sbom.mjs --check           # platform-independent
node scripts/parity-stats.mjs --check
npm run test:all                        # includes m11-packaging, m11-data-lifecycle, m11-security
node tools/release/verify-install.mjs --manifest release/MANIFEST.json
```

`npm run test:all` is green on Windows and on a Linux container with **no Rust toolchain installed**;
see the S21 session report for the executed evidence.

## 6. What this does not prove

* **No signature.** `signing.status = "PENDING"` everywhere; there is no key and no signing step. The
  checksums prove integrity relative to the manifest, not authenticity.
* **Cross-platform byte-identity** of tarballs holds only from a clean checkout of the same commit,
  with the line endings `.gitattributes` pins — see §2.
* **PostgreSQL** lifecycle evidence, which is CI-bound (`real postgres` job).
* That a *published* artifact came from this tree: the checksums are not signed, so provenance needs
  a signature and a published checksum URL (see `release/README.md` § Signing: PENDING).
