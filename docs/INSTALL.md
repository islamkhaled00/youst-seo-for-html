# INSTALL

> **ملخص عربي:** هذه الصفحة تشرح تركيب حزمة Youst من ملفات `.tgz` المُنتَجة في `release/dist`.
> لا تحتاج Rust ولا `cargo` أثناء التركيب أو التشغيل: محرّك التحليل يأتي كملف WASM جاهز
> (`@youst/core/wasm/youst_keyphrase_distribution.wasm`). الحد الأدنى Node.js ≥ 22.5، والمُختبر فعلياً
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
| `youst-core-1.0.0.tgz` | `@youst/core` | the analyser (Rust/WASM), text measurement, head parsing |
| `youst-store-1.0.0.tgz` | `@youst/store` | JSON / SQLite / PostgreSQL metadata store |
| `youst-cli-1.0.0.tgz` | `@youst/cli` | `youst init \| scan \| analyze \| apply \| verify \| export \| import \| history \| rollback \| remap` |
| `youst-editor-1.0.0.tgz` | `@youst/editor` | the embedded editor (page + assets) |
| `youst-installer-1.0.0.tgz` | `@youst/installer` | `youst-install` — detect, plan, apply, upgrade, rollback, uninstall |
| `youst-plugin-sdk-1.0.0.tgz` | `@youst/plugin-sdk` | the plugin contract and registry |
| `youst-auth-1.0.0.tgz` | `@youst/auth` | identity, RBAC, API keys |
| `youst-next-1.0.0.tgz` | `@youst/next` | post-build metadata fill for Next.js / static exports |
| `youst-adapters-0.1.0.tgz` | `@youst/adapters` | Next/Express metadata adapters |
| `youst-integrations-1.0.0.tgz` | `@youst/integrations` | Search Console, PageSpeed, IndexNow, sitemaps, robots — **see §8** |
| `youst-github-1.0.0.tgz` | `@youst/github` | GitHub App — **see §8** |
| `youst-seo-for-html-0.1.0.tgz` | source bundle | reading the source; not an install target |

## 2. Requirements

* **Node.js ≥ 22.5** (`node:sqlite` for the SQLite adapter, `WebAssembly` for the analyser).
  Tested on Node **24.14.0**, npm 11.9.0.
* **No Rust.** `rustc`, `cargo` and `wasm-pack` are **not** needed to install, to run the analyser,
  or to run the CLI. The prebuilt artifact ships inside `@youst/core/wasm`. The release suite
  proves this by running the analyser and the CLI in a child process whose `PATH` has every
  cargo/rustup entry removed, after showing that `cargo`/`rustc` *were* resolvable before the strip.
* **No build step** for a customer install: the packages are plain ESM with no bundling.

## 3. Install (Linux — supported path)

```bash
# 1. verify the artifacts you received
cd release && sha256sum -c CHECKSUMS.txt && cd ..

# 2. a normal npm project
mkdir -p /srv/youst && cd /srv/youst
npm init -y
npm install --no-audit --no-fund /path/to/release/dist/youst-*.tgz
```

Install all workspace tarballs **in one `npm install`**: the packages depend on each other by
semver (`@youst/cli` → `@youst/core@^1.0.0`), and npm resolves those edges from the tarballs you
pass. A second, separate install of one tarball would try the public registry.

The root bundle is optional and independent:

```bash
npm install /path/to/release/dist/youst-seo-for-html-0.1.0.tgz
```

## 4. Install (Windows — the path actually tested)

The release was built and verified on Windows 10 with **bash/MSYS (Git Bash)** and native Node:

```bash
cd /c/youst/rc/release && sha256sum -c CHECKSUMS.txt && cd ..
mkdir -p C:/youst/app && cd C:/youst/app
npm init -y
npm install --no-audit --no-fund C:/youst/rc/release/dist/youst-*.tgz
```

Notes that cost time if you skip them:

* Pass **native, forward-slash absolute paths** (`C:/...`) to `npm`, not MSYS paths (`/c/...`).
  npm is a native program and does not translate them.
* Invoke the CLI as `node node_modules/@youst/cli/bin/youst.mjs …` (or `npx youst …`); the
  `.cmd` shims in `node_modules/.bin` work, but a direct `node` call cannot be broken by shell quoting.
* `PowerShell` is not required anywhere in this document.

## 5. Verify the install before you trust it

```bash
# the analyser, from the installed copy, with no Rust on PATH
node -e "import('@youst/core').then(async m => console.log(JSON.stringify((await m.analyzeIndependent({content:'PET bottles shipped weekly from Alexandria. '.repeat(20),title:'PET bottles',description:'x',keyphrase:'PET bottles',slug:'pet-bottles',lang:'en',permalink:'https://x.test/'})).scores)))"
# → {"seo":…,"readability":…}

ls node_modules/@youst/core/wasm/youst_keyphrase_distribution.wasm   # must exist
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
npx youst-install --root . --base https://example.com

# apply: writes .youst/ only, never over a file you edited
npx youst-install --root . --base https://example.com --apply

npx youst init --site out --store .youst/data --base https://example.com --locale en
npx youst analyze --site out --store .youst/data
npx youst apply  --site out --store .youst/data      # writes resolved metadata into out/
npx youst verify --site out --store .youst/data      # exits 0 only when store and HTML agree
```

`--site` must point at **build output**, not at your sources: `apply` rewrites the files it is given.
The installer itself never writes outside `.youst/`, and `uninstall` removes exactly the files it
recorded in `.youst/manifest.json` (see §11).

## 7. Readiness and health

| Probe | What it answers |
|---|---|
| `GET /healthz` | process is up |
| `GET /api/v1/ready`, `GET /readyz` | identity + store probes, plus the storage kind |
| `node tools/release/ready.mjs --store <target> [--url http://127.0.0.1:4757]` | store kind, schema version on disk vs expected, pending migrations, page count, and the live server's answer |

```bash
node tools/release/ready.mjs --store .youst/data
# { "ready": true, "store": { "kind": "json", … }, "schema": { "onDisk": 1, "expected": 1, "state": "current", "migrations": 0 } }

node tools/release/ready.mjs --store .youst/data --url http://127.0.0.1:4757
```

Exit code `0` = ready, `1` = not ready (missing store, needs migration, unreachable server), so it
works as a container/systemd healthcheck. `schema.state` is one of `current`, `needs-upgrade`,
`legacy-shape`, `empty`, `corrupted`, `unreachable`.

## 8. Known defects in this release candidate

Recorded in `release/MANIFEST.json` → `verification.install.defects`, not hidden:

* **`@youst/integrations` and `@youst/github` are not usable from an installed copy.** They import
  sibling packages with monorepo-relative paths
  (`packages/youst-integrations/src/vault.mjs` → `../../youst-auth/src/mfa.mjs`,
  `packages/youst-github/src/metadata.mjs` → `../../youst-core/src/engine/patch.js`), which resolve
  to `node_modules/@youst/youst-auth/…` and fail with `ERR_MODULE_NOT_FOUND`. They install, and
  their files are intact, but `import('@youst/integrations')` / `import('@youst/github')` fails.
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
cd /srv/youst && npm install --no-audit --no-fund /new/release/dist/youst-*.tgz
npx youst-install --root . --base https://example.com --upgrade   # rewrites only files you did not edit, backs up first
node tools/release/ready.mjs --store .youst/data                 # schema state must be "current"
```

`--upgrade` copies each replaced file into `.youst/backup/<timestamp>/` and refuses to overwrite a
file whose digest no longer matches the manifest. `npx youst-install --root . --rollback` restores
the newest backup (and refuses over operator edits).

Store upgrades are separate from file upgrades: a store that records an older schema version is
migrated the first time the new release writes to it (`ready.mjs` reports `needs-upgrade` until
then), and pre-versioned exports are migrated with `youst init --from <legacy.json>`.

## 11. Uninstall

```bash
npx youst-install --root . --uninstall            # removes installer files, keeps .youst/data
npx youst-install --root . --uninstall --purge    # also removes .youst entirely (data included)
```

Customer files are never touched: the acceptance suite hashes `src/**`, `package.json`, `README.md`
and the build output before uninstall and re-checks them after (byte-for-byte, sha256), for both the
plain and the `--purge` uninstall. Take a backup first if you intend to purge
(see [BACKUP-RESTORE.md](BACKUP-RESTORE.md)).

## 12. Configuration and secrets

Every setting is an environment variable (`YOUST_PORT`, `YOUST_DATA`, `YOUST_STORAGE`,
`YOUST_PUBLIC_URL`, `YOUST_ALLOWED_ORIGINS`, `YOUST_TRUST_PROXY`, `YOUST_SETUP_TOKEN`,
`YOUST_SMTP_URL`, …). The full table is in [DEPLOYMENT.md](DEPLOYMENT.md).

**No secret is ever stored in the repository.** The installer writes `.youst/env.example`, which
names variables and never carries values.

```bash
# /etc/youst/youst.env — root-owned, mode 0600, never committed
sudo install -m 600 -o root -g root /dev/null /etc/youst/youst.env
sudo tee /etc/youst/youst.env >/dev/null <<'ENV'
NODE_ENV=production
YOUST_PORT=4757
YOUST_HOST=127.0.0.1
YOUST_DATA=/var/lib/youst
YOUST_STORAGE=postgres://youst_runtime:__from_your_vault__@127.0.0.1:5432/youst
YOUST_IDENTITY=postgres
YOUST_MULTI_INSTANCE=1
YOUST_PUBLIC_URL=https://seo.example.com
YOUST_ALLOWED_ORIGINS=https://seo.example.com
YOUST_TRUST_PROXY=1
YOUST_SETUP_TOKEN=__generated_once__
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
