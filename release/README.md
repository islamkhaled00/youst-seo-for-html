# release — the customer-installable artifacts

This directory is the release candidate: **built artifacts, a manifest of their sizes and sha256
digests, and the scripts that prove the artifacts work.** Nothing here is published, and nothing
here is signed.

```
release/
├── MANIFEST.json      # every artifact: name, version, bytes, sha256, wasm digest, verification result
├── CHECKSUMS.txt      # `sha256  dist/<file>` lines — `cd release && sha256sum -c CHECKSUMS.txt`
├── README.md          # this file
└── dist/              # the tarballs (built, NOT tracked: *.tgz is in .gitignore)
```

## Build it

```bash
node tools/release/build.mjs
```

The builder runs `npm pack` for all 11 workspace packages plus the root, then **opens every tarball
with its own reader** (`tools/release/tar.mjs`) and refuses to write a manifest when:

* a tarball contains the wasm loader but not `youst_keyphrase_distribution.wasm`;
* any path in a tarball is `yoastseo` (the vendor engine is not a dependency of this product);
* an install-time script (`preinstall`/`install`/`postinstall`/`prepare`) runs `cargo`/`rustc`/`rustup`;
* a declared `bin` file is missing from the artifact;
* `@youst/core` or the root ships a wasm artifact whose sha256 differs from the committed one.

Reproducibility is claimed per commit and per platform, and the manifest says exactly that
(`build.reproducibility`):

* the 11 workspace tarballs are byte-identical on rebuild — `npm pack` normalises entry mtimes;
* the **root source bundle** is packed from a materialised copy of the files *tracked at HEAD*
  (`git archive HEAD`, via `tools/release/tar.mjs`), never from the working tree, so an untracked
  `dist/`, `target/`, `reports/` or scratch file cannot change its digest. `release/MANIFEST.json`,
  `release/CHECKSUMS.txt`, `release/verify-report.json` and `release/dist` are excluded from the
  bundle, because a manifest that sits inside the tarball it describes chases its own tail;
* across platforms the **content** is identical, because the line endings are pinned in two places:
  `.gitattributes` marks every extension that ships (`*.mjs`, `*.js`, `*.json`, `*.md`, `*.xml`,
  `*.txt`, plus `*.sql` and `*.css`) as `text eol=lf`, and the source bundle is taken with
  `git archive -c core.autocrlf=false -c core.eol=lf`. Without the first, `@youst/auth`'s migrations
  and `@youst/editor`'s assets were CRLF on Windows and LF on Linux; without the second, the archive
  carried CRLF for `LICENSE`, `*.html` and friends. Byte-identity of the `.tgz` across platforms is
  **not** claimed: npm gzips with the runtime's zlib, so identical payloads can compress to different
  bytes on a different Node build. Reproduce with the Node/npm recorded in `MANIFEST.json → build`.

`tests/m11-packaging.test.mjs` asserts all of it, including the negative case (a rebuild with a stray
untracked file in the tree must produce the same 12 digests).

## Prove an install

```bash
node tools/release/verify-install.mjs --manifest release/MANIFEST.json
```

Creates a **fresh npm project outside this repository**, installs the tarballs there, and then proves
from that installed copy: the analyser runs (twice, identically) with every cargo/rustup entry
removed from `PATH`, the wasm artifact is on disk with the committed digest, no `yoastseo` exists in
the tree or the lockfile, the CLI seeds/analyses/exports, the installer applies, and the plugin SDK
and editor answer. It also builds a wasm-less tarball and requires the analyser to reject it with
`ENOWASM`. The result is written back into `MANIFEST.json` → `verification.install`.

## Verify the RC as a whole

```bash
node tests/m11-packaging.test.mjs        # build + install + negative cases + reproducibility
node tests/m11-data-lifecycle.test.mjs   # init, upgrade, backup, restore, rollback, uninstall, readiness
npm run test:all                         # the repository's own suite
```

## Signing: PENDING

There is no signing key in this environment, so **nothing is signed**. `CHECKSUMS.txt` is the only
integrity record, and `MANIFEST.json` says so:

```json
"signing": { "status": "PENDING", "mechanism": "SHA-256 checksums only (CHECKSUMS.txt)", "reason": "no signing key is available…" }
```

A detached signature (and a published checksum URL) must be produced by the release owner before any
distribution. Do not invent one.

## Known defects recorded in this candidate

`MANIFEST.json` → `verification.install.defects` is **empty**, and `verification.install.status` is
expected to read `VERIFIED`. Two defects that an independent audit reproduced on the previous
candidate (`docs/AUDIT-FINAL.md` F1/F2) are fixed here and are now *required* checks instead of
excused ones:

1. `@youst/integrations` imported `../../youst-auth/src/mfa.mjs` and `@youst/github` imported
   `../../youst-core/src/engine/patch.js` (and a lazy `../../youst-core/src/lib/…` in `workflow`).
   Inside `node_modules` those resolve to `@youst/youst-auth/…` → `ERR_MODULE_NOT_FOUND`. Both now
   import the bare package specifier (`@youst/auth/mfa`, `@youst/core/engine/patch.js`,
   `@youst/core/lib/independent-analysis.mjs`), the subpaths are declared in the sibling packages'
   `exports` maps, and the sibling is declared as a dependency. `verify-install.mjs` treats
   `integrations` and `github` as **required** packages, so a regression fails the gate.
2. The root tarball is a source bundle (~9 MB). It carries `rust/`, `tests/` and the screenshots
   under `app/`. It installs cleanly and ships the same wasm artifact, but the runtime install path
   is the eleven package tarballs.

## Limitations

* PostgreSQL was not exercised here (no server on `127.0.0.1:5432`); it is CI-bound.
* `server/` is not part of any published package, so an install made only from tarballs has no HTTP
  API process. The HTTP contract is covered by the repository's own suites.
* `release/dist/*.tgz` is git-ignored: the artifacts are reproducible from the commit recorded in
  `MANIFEST.json` (`build.git.sha`, and `build.rootBundle.commit` for the source bundle), they are not
  stored in git. Rebuilding the same commit reproduced all 12 digests — on Windows, and across
  win32↔linux from a clean checkout.
