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

Packing is reproducible: `npm pack` normalises entry mtimes, so packing the same working tree twice
produces identical bytes (asserted in `tests/m11-packaging.test.mjs`).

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

`MANIFEST.json` → `verification.install.defects`:

1. **`@youst/integrations` and `@youst/github` do not import from an installed copy.**
   `packages/youst-integrations/src/vault.mjs` imports `../../youst-auth/src/mfa.mjs` and
   `packages/youst-github/src/metadata.mjs` imports `../../youst-core/src/engine/patch.js`. Those
   paths only resolve inside the monorepo layout; from `node_modules` they become
   `node_modules/@youst/youst-auth/…` → `ERR_MODULE_NOT_FOUND`. Both tarballs install; the modules
   fail to load. Fixing this is a change in `packages/**` (out of scope for the packaging session)
   and must land before either package is offered to a customer.
2. **The root tarball is a source bundle** (~8.9 MB). It carries `rust/`, `tests/` and the
   screenshots under `app/`. It installs cleanly and ships the same wasm artifact, but the runtime
   install path is the eleven package tarballs.

## Limitations

* PostgreSQL was not exercised here (no server on `127.0.0.1:5432`); it is CI-bound.
* `server/` is not part of any published package, so an install made only from tarballs has no HTTP
  API process. The HTTP contract is covered by the repository's own suites.
* `release/dist/*.tgz` is git-ignored: the artifacts are reproducible from the commit recorded in
  `MANIFEST.json` (`build.git.sha`), they are not stored in git.
