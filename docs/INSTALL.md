# INSTALL

> **ملخص عربي:** هذه الصفحة تشرح تركيب حزمة RankMadar من ملفات `.tgz` المُنتَجة في `release/dist`.
> لا تحتاج Rust ولا `cargo` أثناء التركيب أو التشغيل: محرّك التحليل يأتي كملف WASM جاهز
> (`@rankmadar/core/wasm/rankmadar_keyphrase_distribution.wasm`). الحد الأدنى Node.js ≥ 22.5، والمُختبر فعلياً
> Node 24.14 على Windows (bash/MSYS) ومسار Linux القياسي موثّق أدناه.

This page describes installing the **release candidate** produced by `tools/release/build.mjs`.
Everything stated here was executed on a real machine; the paths and commands are the ones the
acceptance suite (`tests/m11-packaging.test.mjs`, `tests/m11-data-lifecycle.test.mjs`) runs.

## 1. What you are installing

`node tools/release/build.mjs` writes one tarball per package plus a root source bundle into
`release/dist/`, and records every artifact's size and sha256 in `release/MANIFEST.json`
(checksums also in `release/CHECKSUMS.txt`; see §9 for signatures).

| Tarball | Installs | Needed for |
|---|---|---|
| `rankmadar-core-1.0.0.tgz` | `@rankmadar/core` | the analyser (Rust/WASM), text measurement, head parsing |
| `rankmadar-store-1.0.0.tgz` | `@rankmadar/store` | JSON / SQLite / PostgreSQL metadata store |
| `rankmadar-cli-1.0.0.tgz` | `@rankmadar/cli` | `rankmadar init \| scan \| analyze \| apply \| verify \| export \| import \| history \| rollback \| remap` |
| `rankmadar-editor-1.0.0.tgz` | `@rankmadar/editor` | the embedded editor (page + assets) |
| `rankmadar-installer-1.0.0.tgz` | `@rankmadar/installer` | `rankmadar-install` — detect, plan, apply, upgrade, rollback, uninstall |
| `rankmadar-plugin-sdk-1.0.0.tgz` | `@rankmadar/plugin-sdk` | the plugin contract and registry |
| `rankmadar-auth-1.0.0.tgz` | `@rankmadar/auth` | identity, RBAC, API keys |
| `rankmadar-next-1.0.0.tgz` | `@rankmadar/next` | post-build metadata fill for Next.js / static exports |
| `rankmadar-adapters-0.1.0.tgz` | `@rankmadar/adapters` | Next/Express metadata adapters |
| `rankmadar-integrations-1.0.0.tgz` | `@rankmadar/integrations` | Search Console, PageSpeed, IndexNow, sitemaps, robots — **see §8** |
| `rankmadar-github-1.0.0.tgz` | `@rankmadar/github` | GitHub App — **see §8** |
| `rankmadar-0.1.0.tgz` | source bundle | reading the source; not an install target |

## 2. Requirements

* **Node.js ≥ 22.5** (`node:sqlite` for the SQLite adapter, `WebAssembly` for the analyser).
  Tested on Node **24.14.0**, npm 11.9.0.
* **No Rust.** `rustc`, `cargo` and `wasm-pack` are **not** needed to install, to run the analyser,
  or to run the CLI. The prebuilt artifact ships inside `@rankmadar/core/wasm`. The release suite
  proves this by running the analyser and the CLI in a child process whose `PATH` has every
  cargo/rustup entry removed, after showing that `cargo`/`rustc` *were* resolvable before the strip.
* **No build step** for a customer install: the packages are plain ESM with no bundling.

## 3. Install (Linux — supported path)

```bash
# 1. verify the artifacts you received
cd release && sha256sum -c CHECKSUMS.txt && cd ..

# 2. a normal npm project
mkdir -p /srv/rankmadar && cd /srv/rankmadar
npm init -y
npm install --no-audit --no-fund /path/to/release/dist/rankmadar-*.tgz
```

Install all workspace tarballs **in one `npm install`**: the packages depend on each other by
semver (`@rankmadar/cli` → `@rankmadar/core@^1.0.0`), and npm resolves those edges from the tarballs you
pass. A second, separate install of one tarball would try the public registry.

The root bundle is optional and independent:

```bash
npm install /path/to/release/dist/rankmadar-0.1.0.tgz
```

## 4. Install (Windows — the path actually tested)

The release was built and verified on Windows 10 with **bash/MSYS (Git Bash)** and native Node:

```bash
cd /c/rankmadar/rc/release && sha256sum -c CHECKSUMS.txt && cd ..
mkdir -p C:/rankmadar/app && cd C:/rankmadar/app
npm init -y
npm install --no-audit --no-fund C:/rankmadar/rc/release/dist/rankmadar-*.tgz
```

Notes that cost time if you skip them:

* Pass **native, forward-slash absolute paths** (`C:/...`) to `npm`, not MSYS paths (`/c/...`).
  npm is a native program and does not translate them.
* Invoke the CLI as `node node_modules/@rankmadar/cli/bin/rankmadar.mjs …` (or `npx rankmadar …`); the
  `.cmd` shims in `node_modules/.bin` work, but a direct `node` call cannot be broken by shell quoting.
* `PowerShell` is not required anywhere in this document.

## 5. Verify the install before you trust it

```bash
# the analyser, from the installed copy, with no Rust on PATH
node -e "import('@rankmadar/core').then(async m => console.log(JSON.stringify((await m.analyzeIndependent({content:'PET bottles shipped weekly from Alexandria. '.repeat(20),title:'PET bottles',description:'x',keyphrase:'PET bottles',slug:'pet-bottles',lang:'en',permalink:'https://x.test/'})).scores)))"
# → {"seo":…,"readability":…}

ls node_modules/@rankmadar/core/wasm/rankmadar_keyphrase_distribution.wasm   # must exist
ls node_modules/yoastseo 2>/dev/null                               # must NOT exist
```

The full proof (36 checks: wasm digest, no `yoastseo` in the tree or lockfile, CLI/installer/SDK/editor
from the installed copy, PATH stripped of cargo/rustc) is one command:

```bash
node tools/release/verify-install.mjs --manifest release/MANIFEST.json
```

## 6. Point the installer at a site

```bash
# dry run first: nothing is written
npx rankmadar-install --root . --base https://example.com

# apply: writes .rankmadar/ only, never over a file you edited
npx rankmadar-install --root . --base https://example.com --apply

npx rankmadar init --site out --store .rankmadar/data --base https://example.com --locale en
npx rankmadar analyze --site out --store .rankmadar/data
npx rankmadar apply  --site out --store .rankmadar/data      # writes resolved metadata into out/
npx rankmadar verify --site out --store .rankmadar/data      # exits 0 only when store and HTML agree
```

`--site` must point at **build output**, not at your sources: `apply` rewrites the files it is given.
The installer itself never writes outside `.rankmadar/`, and `uninstall` removes exactly the files it
recorded in `.rankmadar/manifest.json` (see §11).

## 7. Readiness and health

| Probe | What it answers |
|---|---|
| `GET /healthz` | process is up |
| `GET /api/v1/ready`, `GET /readyz` | identity + store probes, plus the storage kind |
| `node tools/release/ready.mjs --store <target> [--url http://127.0.0.1:4757]` | store kind, schema version on disk vs expected, pending migrations, page count, and the live server's answer |

```bash
node tools/release/ready.mjs --store .rankmadar/data
# { "ready": true, "store": { "kind": "json", … }, "schema": { "onDisk": 1, "expected": 1, "state": "current", "migrations": 0 } }

node tools/release/ready.mjs --store .rankmadar/data --url http://127.0.0.1:4757
```

Exit code `0` = ready, `1` = not ready (missing store, needs migration, unreachable server), so it
works as a container/systemd healthcheck. `schema.state` is one of `current`, `needs-upgrade`,
`legacy-shape`, `empty`, `corrupted`, `unreachable`.

## 8. Known defects in this release candidate

Recorded in `release/MANIFEST.json` → `verification.install.defects`, not hidden:

* **`@rankmadar/integrations` and `@rankmadar/github` are not usable from an installed copy.** They import
  sibling packages with monorepo-relative paths
  (`packages/rankmadar-integrations/src/vault.mjs` → `../../rankmadar-auth/src/mfa.mjs`,
  `packages/rankmadar-github/src/metadata.mjs` → `../../rankmadar-core/src/engine/patch.js`), which resolve
  to `node_modules/@rankmadar/rankmadar-auth/…` and fail with `ERR_MODULE_NOT_FOUND`. They install, and
  their files are intact, but `import('@rankmadar/integrations')` / `import('@rankmadar/github')` fails.
  Every other shipped package loads and answers (proved from the installed tree).
* The root bundle is a **source** tarball (≈8.9 MB): it carries `rust/`, `tests/`, and the
  screenshots under `app/`. It installs cleanly and carries the same wasm artifact, but it is not
  the runtime install path.

## 9. Integrity and signatures

* `release/MANIFEST.json` — name, version, byte size, sha256, wasm digest and entry count for every
  tarball.
* `release/CHECKSUMS.txt` — `sha256  dist/<file>` lines, verifiable with `sha256sum -c`.
* **Signing: PENDING.** No signing key exists in this environment, so nothing is signed and no
  signature file was invented. A detached signature must be produced by the release owner before
  publishing.

## 10. Upgrade

```bash
# from the new release directory
sha256sum -c CHECKSUMS.txt
cd /srv/rankmadar && npm install --no-audit --no-fund /new/release/dist/rankmadar-*.tgz
npx rankmadar-install --root . --base https://example.com --upgrade   # rewrites only files you did not edit, backs up first
node tools/release/ready.mjs --store .rankmadar/data                 # schema state must be "current"
```

`--upgrade` copies each replaced file into `.rankmadar/backup/<timestamp>/` and refuses to overwrite a
file whose digest no longer matches the manifest. `npx rankmadar-install --root . --rollback` restores
the newest backup (and refuses over operator edits).

Store upgrades are separate from file upgrades: a store that records an older schema version is
migrated the first time the new release writes to it (`ready.mjs` reports `needs-upgrade` until
then), and pre-versioned exports are migrated with `rankmadar init --from <legacy.json>`.

## 11. Uninstall

```bash
npx rankmadar-install --root . --uninstall            # removes installer files, keeps .rankmadar/data
npx rankmadar-install --root . --uninstall --purge    # also removes .rankmadar entirely (data included)
```

Customer files are never touched: the acceptance suite hashes `src/**`, `package.json`, `README.md`
and the build output before uninstall and re-checks them after (byte-for-byte, sha256), for both the
plain and the `--purge` uninstall. Take a backup first if you intend to purge
(see [BACKUP-RESTORE.md](BACKUP-RESTORE.md)).

## 12. Configuration and secrets

Every setting is an environment variable (`RANKMADAR_PORT`, `RANKMADAR_DATA`, `RANKMADAR_STORAGE`,
`RANKMADAR_PUBLIC_URL`, `RANKMADAR_ALLOWED_ORIGINS`, `RANKMADAR_TRUST_PROXY`, `RANKMADAR_SETUP_TOKEN`,
`RANKMADAR_SMTP_URL`, …). The full table is in [DEPLOYMENT.md](DEPLOYMENT.md).

**No secret is ever stored in the repository.** The installer writes `.rankmadar/env.example`, which
names variables and never carries values.

```bash
# /etc/rankmadar/rankmadar.env — root-owned, mode 0600, never committed
sudo install -m 600 -o root -g root /dev/null /etc/rankmadar/rankmadar.env
sudo tee /etc/rankmadar/rankmadar.env >/dev/null <<'ENV'
NODE_ENV=production
RANKMADAR_PORT=4757
RANKMADAR_HOST=127.0.0.1
RANKMADAR_DATA=/var/lib/rankmadar
RANKMADAR_STORAGE=postgres://rankmadar_runtime:__from_your_vault__@127.0.0.1:5432/rankmadar
RANKMADAR_IDENTITY=postgres
RANKMADAR_MULTI_INSTANCE=1
RANKMADAR_PUBLIC_URL=https://seo.example.com
RANKMADAR_ALLOWED_ORIGINS=https://seo.example.com
RANKMADAR_TRUST_PROXY=1
RANKMADAR_SETUP_TOKEN=__generated_once__
ENV
```

Repository hygiene: `.gitignore` excludes `*.pem`, `*.p8`, `github-app.private-key`, `*.bak` and the
runtime data directory. The GitHub App private key lives outside the checkout and is referenced by
path only. A `.env` file must never be added; only `env.example` is tracked.

## 13. Limitations of this release candidate

* PostgreSQL was **not** exercised locally: no server was reachable on `127.0.0.1:5432`. The
  adapter, `pg_dump` backups and the restore drill are CI-bound (the `real postgres` CI job).
* The HTTP API is exercised by the repository's own suites (`test:m2-*`, `test:m4-editor-http`), not
  from the tarballs: `server/` is not part of any published package, so a tarball-only install has
  no API process. The installed packages prove the analyser, CLI, installer, SDK and editor.
* Signing is pending (see §9).
* No artifact was published anywhere by this release build.
