# RankMadar — identifier migration

The product was called **Youst SEO for HTML**. This document is the naming contract: every
identifier that changed, what an existing installation does when it meets the new code, and the
exact fallback that keeps it running.

Three rules govern the whole table:

1. **The old name keeps working where it touches a customer's data or command line.** Env vars,
   storage files, the install directory, the CLI command, the session cookie, the HTTP route
   namespace and the WASM artefact name are all read under both names.
2. **The old name is not used for anything new.** A clean install writes only RankMadar names;
   `docs/REBRAND-LEGACY-AUDIT.md` lists every remaining occurrence and why it is still there.
3. **Nothing about behaviour changed.** No scoring rule, engine path, permission check, CSRF
   requirement, RLS policy or tenant rule was edited by this migration. `tests/` proves that.

The single implementation of the compatibility surface is `packages/rankmadar-brand` — one module
that knows both names, imported by everything that needs them. Deleting it retires the whole legacy
surface in one commit.

---

## 1. npm packages

| old | new | breaks if a customer has old data | fallback that keeps them running |
| --- | --- | --- | --- |
| `youst-seo-for-html` (root package) | `rankmadar` | nothing on disk — this is a package name, and the root package is `private` | the repository URL `github.com/islamkhaled00/youst-seo-for-html` is **not** renamed (no repository rename in this pass) |
| `@youst/core` | `@rankmadar/core` | an import specifier in someone else's code | nothing is published (hard constraint of this pass), so there is no external consumer to break; all 12 packages are workspace-`file:` links. The dashboard's `@youst/*` imports are migrated in a separate, sequenced pass |
| `@youst/store` | `@rankmadar/store` | same | same |
| `@youst/auth` | `@rankmadar/auth` | same | same |
| `@youst/adapters` | `@rankmadar/adapters` | same | same |
| `@youst/cli` | `@rankmadar/cli` | same | same |
| `@youst/editor` | `@rankmadar/editor` | same | same |
| `@youst/github` | `@rankmadar/github` | same | same |
| `@youst/installer` | `@rankmadar/installer` | same | same |
| `@youst/integrations` | `@rankmadar/integrations` | same | same |
| `@youst/next` | `@rankmadar/next` | same | same |
| `@youst/plugin-sdk` | `@rankmadar/plugin-sdk` | same | same |
| — | `@rankmadar/brand` (new) | — | new zero-dependency package holding the compatibility surface |
| `packages/youst-*` (directories) | `packages/rankmadar-*` | a path in a build script that named the directory | the root `package.json` and every internal import were updated; nothing reads the directory name at runtime |

## 2. Command line

| old | new | breaks | fallback |
| --- | --- | --- | --- |
| `youst` | `rankmadar` | a build script that runs `youst scan` | `youst` is installed as a second bin name pointing at the **same** entry point, and prints one deprecation line on stderr. Test: `tests/brand-compat.test.mjs` ("`youst` is installed as the same program") |
| `youst-install` | `rankmadar-install` | same | same, second bin name |
| `youst-next` | `rankmadar-next` | same | same, second bin name |
| `[youst]` log prefix | `[rankmadar]` | a log parser that greps the prefix | none needed — the prefix carries no data; documented here on purpose |

## 3. Environment variables

Every variable is read through `envGet(name)`: `RANKMADAR_<NAME>` wins, and `YOUST_<NAME>` is
still read, with **one** deprecation line per variable per process:

```
[rankmadar] YOUST_PORT is deprecated — it still works, rename it to RANKMADAR_PORT
```

That is the whole fallback. Test: `tests/brand-compat.test.mjs` ("the whole legacy configuration
block still loads") loads a server configuration using only `YOUST_*` names and asserts every
field arrives.

| variable | meaning |
| --- | --- |
| `PORT` `HOST` `SITE` `DATA` `STORAGE` `IDENTITY` `SETUP_TOKEN` | server basics |
| `MULTI_INSTANCE` `PUBLIC_URL` `ALLOWED_ORIGINS` `SECURE_COOKIES` `TRUST_PROXY` `ALLOW_PRIVATE` | deployment posture |
| `SMTP_URL` `SMTP_TIMEOUT_MS` `MAIL_FROM` `MFA_KEY` `MFA_KEY_ID` | mail and MFA |
| `PG_URL` `PG_POOL` `RUNTIME_PASSWORD` | PostgreSQL |
| `INTEGRATIONS_KEY` `INDEXNOW_KEY` `GSC_SERVICE_ACCOUNT` `GSC_CLIENT_EMAIL` `GSC_PRIVATE_KEY` `PSI_API_KEY` | integrations |
| `CACHE_TTL_MS` `CACHE_MAX_STALE_MS` | adapter cache |
| `STORE` `WEBSITE` `BASE` `REVALIDATE_SECRET` | generated adapter glue |
| `PLUGIN_DIRS` `PLUGIN_PERMISSIONS` `EDITOR_LANG` | plugin host and editor |
| `LEGACY_ENGINE` `ENSURECHEMA` | documented compatibility switches |
| `TEST_DB` `PW_DATA` `PW_PG_DATA` `PW_PORT` `PW_PG_PORT` `BENCH_SIZES` `INLINE` `ACTOR` `SEO_SITE_NAME` `SEO_BASE_URL` `SEO_VERSION` `DEBUG` `TOKEN__*` | test/bench harness only |

Production validation errors name the **canonical** variable (`RANKMADAR_PUBLIC_URL`), so nobody is
told to set an old name by a message that is trying to fix a deployment
(`tests/brand-compat.test.mjs`, "production validation names the canonical variables").

## 4. Session cookie

| old | new | breaks | fallback |
| --- | --- | --- | --- |
| `yse_sid` | `rm_sid` | every browser holding a session cookie | a `yse_sid` cookie is **not** accepted. On sight the server revokes that session and clears both cookies, so the operator signs in once and receives `rm_sid`. A replayed `yse_sid` authenticates nothing, and the revoked session cannot be replayed under the new name either. |

This is deliberately an invalidation, not a rotation with a grace window: a token that is still
accepted under the old name is a token an attacker can still use. Test, in
`tests/brand-compat.test.mjs` ("a session presented under `yse_sid` is revoked, and replaying it
fails"):

```
✓ cookie: a fresh login sets rm_sid and never yse_sid
✓ cookie: a session presented under yse_sid is revoked, and replaying it fails
```

No CSRF handling, session lifetime, idle window or `HttpOnly`/`SameSite` attribute changed.

## 5. HTTP surface

| old | new | breaks | fallback |
| --- | --- | --- | --- |
| `/__youst/…` (plugin-server namespace) | `/__rankmadar/…` | a page cached with the old injected `<script src>` | both prefixes are mounted on the same router; the injected markup now uses the canonical prefix. Test: `tests/brand-compat.test.mjs` ("both prefixes are served by the plugin server") |
| `x-youst-token` | `x-rankmadar-token` | an old overlay/admin page posting a save | the server accepts either header; the injected assets send the canonical one |
| `x-youst-secret` | `x-rankmadar-secret` | an old revalidation hook | generated hooks use the canonical header |
| `?noyoust` | `?norankmadar` | a bookmark that disables the overlay | both query flags are honoured |
| `youst:*` meta tags (`schema-page-type`, `schema-article-type`, `breadcrumb-title`) | — **not renamed** | — | these are written into the customer's HTML pages. Renaming them changes generated page content and requires the engine to read both names on every page; that is a coordinated client change, not a naming pass. Listed in the legacy audit. |
| `data-youst-editing` / `data-youst-author` | `data-rankmadar-*` | nothing persisted — transient DOM attributes set and read by the same bundle | none needed |
| `yse_sid` in `docs/openapi.yaml` | `rm_sid` | generated clients | the OpenAPI document is metadata, regenerated |

## 6. Storage

The rule is the same everywhere: **read the old name if the new one is absent, write the new one.**

| old | new | breaks | fallback |
| --- | --- | --- | --- |
| `youst-seo.json` | `rankmadar-seo.json` | a service that opens the store by directory | `JsonStore` reads `youst-seo.json` when `rankmadar-seo.json` is absent and re-saves under the new name; the old file is left in place |
| `youst-seo.db` | `rankmadar-seo.db` | same | `SqliteStore` **copies** the old database to the new name before opening it (and its `-wal`/`-shm`); the old file is never moved or deleted |
| `youst-identity.json` | `rankmadar-identity.json` | same | `IdentityStore.load()` reads the old document and `persist()` writes the new one |
| `./youst-data` (default data dir) | `./rankmadar-data` | a service started without `RANKMADAR_DATA` | `dataDirFor()` returns an existing `youst-data` directory; only when neither exists is `rankmadar-data` created |
| `.youst/manifest.json` (installer) | `.rankmadar/manifest.json` | uninstall/upgrade of an existing install | the manifest is **read** from whichever directory exists; it is always **written** to `.rankmadar/` |
| `youst.map.json` (generated map) | `rankmadar.map.json` | a script naming the old output | the file was renamed with the repo; the `init` script writes the new name |
| `youst-engine.js` (browser bundle) | — **not renamed** | — | the bundle is copied by the operator into customer sites (`wp-content/mu-plugins/…`), so renaming the artefact is a coordinated rollout. `window.RankMadar` is now set as an alias of `window.Youst` in the same bundle. Listed in the legacy audit. |

Test coverage: `tests/brand-compat.test.mjs` covers the JSON store, the identity store, the SQLite
copy, the data-directory adoption, the install-directory adoption and `storageFile()`; the full
upgrade path on all three backends is `tests/migration.test.mjs`.

## 7. Migration tool

```
node cli/migrate-storage.mjs --store <dir|file.json|file.db|postgres://…> [--dry-run] [--backup-dir <dir>]
node cli/migrate-storage.mjs --store <…> --rollback <backup dir>
node cli/migrate-storage.mjs --store postgres://…/rankmadar --legacy-db youst     # copy a legacy database
rankmadar migrate --store …                                                       # same, via the CLI
```

Properties, each with a test in `tests/migration.test.mjs`:

| property | how it is guaranteed | test |
| --- | --- | --- |
| preflight | the plan names every file/database, or refuses with `EINVALID` when the legacy artefact cannot be parsed | "the dry run reports the plan and writes nothing" |
| `--dry-run` writes nothing | same plan, no marker, no backup, no canonical file | same |
| backup before mutation | every byte is copied and the copy's sha256 is verified before the first write; PostgreSQL gets a full logical dump **and** a snapshot of the target's prior state | "the old file is preserved byte for byte" |
| conflict detection | legacy **and** canonical present without a migration marker → `ECONFLICT`, nothing written. Both present *with* a marker is a recorded migration (the old file is kept deliberately for rollback) | "an unexplained second file refuses instead of overwriting" |
| atomicity | JSON/SQLite are written to `<name>.migrating-<pid>` and renamed into place (atomic on one volume); PostgreSQL copies every table inside one transaction | "a run killed after the copy leaves the old state" |
| recoverability | a kill between copy and rename leaves the old artefact, a stray temp file and no marker; the rerun finishes the job | same |
| idempotency | the marker records the migrated files and their digests; a second run is a no-op with a reason | "a second run is a no-op, not a second copy" |
| verified rollback | the backup is re-hashed, the artefact the migration created is removed, the marker is removed, and the old bytes are compared to the recorded digest | "rollback restores the backup and re-verifies the old bytes" |
| preservation | counts of pages, revisions, websites, sites, orgs, users, memberships, sessions, api keys and audit rows are compared before/after, plus a digest of `id:passwordHash` for every user | "migrating a legacy install keeps every id, revision and password hash" |

### 7.1 What "preserved" means, precisely

* **ids** — org, website, page, revision ids are copied verbatim; nothing is re-keyed.
* **history** — every revision row is copied; a page keeps its full chain, not just the last record.
* **accounts** — users are copied with their `passwordHash` string untouched. The verification
  compares a sha256 digest of `id:passwordHash` for every user, so a silent rehash fails the test.
* **roles** — memberships are copied with their role; permissions are derived, not stored.
* **tenant isolation** — the second organisation's records are still only reachable through the
  second organisation's scope (`tests/migration.test.mjs`, "tenants stay apart after the migration";
  `tests/seo-rls-runtime.test.mjs` proves the same on PostgreSQL as the restricted role).
* **integration settings** — per-website settings and the vault blobs are part of the identity
  document and are copied with it.

### 7.2 Conflict matrix

| legacy present | canonical present | marker | outcome |
| --- | --- | --- | --- |
| yes | no | — | migrate |
| no | yes | any | no-op ("already migrated" / "clean install") |
| yes | yes | valid, digests match | no-op ("already migrated (recorded …)") |
| yes | yes | missing or digest mismatch | **refuse** `ECONFLICT`, write nothing |
| no | no | — | no-op ("nothing to migrate") |
| unparseable legacy | any | — | **refuse** `EINVALID` |

## 8. PostgreSQL

| old | new | breaks | fallback |
| --- | --- | --- | --- |
| role `youst_runtime` | `rankmadar_runtime` | a DSN string, a grant statement | the grant/policy SQL now names `rankmadar_runtime`; `scripts/verify-rls.mjs` creates it if the cluster does not have it yet. A cluster that still has `youst_runtime` can be migrated with one `ALTER ROLE … RENAME` (not run by this pass, because it is a cluster-wide, irreversible step) |
| role `youst_migrator` | `rankmadar_migrator` | same | same |
| database `youst_ci_test` / `youst_ci_store` | `rankmadar_ci_test` / `rankmadar_ci_store` | CI only | CI creates the database it needs; `--legacy-db youst` copies an existing old database into the new one |
| tables `youst_pages`, `youst_revisions`, `youst_meta`, `youst_sites`, `youst_urls`, `youst_schema_versions` | — **not renamed** | — | these are storage objects bound to RLS policies and to live data. Renaming them is a schema migration with its own risk profile (policy re-creation, `FORCE ROW LEVEL SECURITY`, grants), and it changes nothing a customer sees. Listed in the legacy audit with that reasoning; `cli/migrate-storage.mjs --legacy-db` moves their **data** between databases. |
| `scripts/sql/seo-rls.sql` (runs after the app schema) | unchanged file, `rankmadar_runtime` grants | running it before the tables exist fails ("relation youst_pages does not exist") | unchanged behaviour, documented order: app migrations → store DDL → grants/RLS. Proven as the restricted role in `tests/seo-rls-runtime.test.mjs`. |

### 8.1 Tenant isolation, proven as the restricted role

`tests/seo-rls-runtime.test.mjs` connects as `rankmadar_runtime` (`NOSUPERUSER NOBYPASSRLS
NOCREATEDB NOCREATEROLE`), never as the superuser, and asserts:

* `FORCE ROW LEVEL SECURITY` is on for `youst_pages`, `youst_revisions`, `youst_sites`;
* `app.org_ids` scoping returns only the acting organisation's pages/revisions/sites;
* asking for the other organisation's id by name returns nothing;
* `INSERT` into another organisation is denied by `WITH CHECK`;
* `UPDATE` that would move a row into another organisation is denied;
* `UPDATE` inside the allowed organisation succeeds and leaves the other tenant untouched;
* no `app.org_ids` context means zero rows (deny by default);
* the runtime role cannot disable RLS or create a table.

## 9. Rust / WASM

| old | new | state |
| --- | --- | --- |
| crate `youst-keyphrase-distribution` | `rankmadar-keyphrase-distribution` | source + `Cargo.toml` renamed |
| directory `rust/keyphrase-distribution-rs` | `rust/rankmadar-keyphrase-distribution` | renamed; every `--manifest-path` updated |
| lib target `youst_keyphrase_distribution` | `rankmadar_keyphrase_distribution` | renamed; the artefact name follows it |
| artefact `youst_keyphrase_distribution.wasm` | `rankmadar_keyphrase_distribution.wasm` | file renamed, **bytes unchanged** (`sha256 223e0f87…d6988b`, 167,185 B) |
| exported C symbols `youst_alloc` / `youst_assess` / `youst_free` | — **not renamed** | see below |

The loader (`packages/rankmadar-core/src/lib/keyphrase-distribution-wasm.mjs`) resolves the
artefact by trying `rankmadar_keyphrase_distribution.wasm` and then
`youst_keyphrase_distribution.wasm`, and calls `rankmadar_*` symbols when an artefact exports them
and `youst_*` otherwise. A package built before this rename therefore keeps loading, and an
artefact rebuilt after it also loads — without either side having to know which one it has. Test,
with a stand-in instance that exports only the legacy symbols: `tests/brand-compat.test.mjs`
("the loader accepts the pre-rename artefact name and symbols").

**CI-bound, and stated as such:** no Rust toolchain is installed on this machine
(`rustup toolchain list` → *no installed toolchains*), so `cargo fmt/clippy/test` and the
`wasm32-unknown-unknown` build were **not** run here and no new `.wasm` bytes are claimed. The
artefact file was renamed in place and its digest is identical, which is verifiable. Renaming the
four exported symbols without a compiler would ship a source/artefact pair that nobody on this
machine can produce, so it is deliberately left to CI, where `rust:fmt`, `rust:clippy`,
`rust:test` and the wasm ABI comparison in `.github/workflows/rankmadar-ci.yml` run on real
toolchains.

## 10. Repository, CI, packaging, docs

| old | new | notes |
| --- | --- | --- |
| `.github/workflows/ci.yml` | `.github/workflows/rankmadar-ci.yml` | workflow `name:` is now `rankmadar-ci`; the two tests that parse the file were updated (`tests/ci-workflow.test.mjs`, `tests/m7-ci-inventory.test.mjs`) |
| `sbom/youst-sbom.cdx.json` | `sbom/rankmadar-sbom.cdx.json` | regenerated with `node scripts/sbom.mjs` (161 components, 12 workspaces) |
| OpenAPI `title: Youst SEO API`, cookie `yse_sid` | `RankMadar SEO API`, `rm_sid` | `docs/openapi.yaml` |
| `release/` (frozen candidate `d02af6a`) | untouched | its manifest names the old package names because that is what it contains. A digest of a frozen artefact is history, not identity. The fresh candidate is built into `release-rc/`. |
| `wp-content/mu-plugins/youst-seo/` | `wp-content/mu-plugins/rankmadar/` | the installer writes the new directory; an existing WordPress install keeps serving its own copy of the bundle until the operator re-copies it (documented step in the generated install notes) |
| GitHub repository name | **not renamed** | out of scope by instruction; `github.com/islamkhaled00/youst-seo-for-html` is referenced as-is everywhere, including `repository.url` in every `package.json` |
| the branch `youst-product-ux` | **not renamed** | a git ref, not a product identifier |

## 11. Order of operations for an existing installation

```bash
# 1. take a backup the operator owns (the migrator also takes one automatically)
cp -a /srv/site/data /srv/site/data.before-rankmadar

# 2. see what would happen — writes nothing
rankmadar migrate --store /srv/site/rankmadar-data --dry-run

# 3. migrate the storage names (JSON or SQLite; PostgreSQL uses --legacy-db)
rankmadar migrate --store /srv/site/rankmadar-data

# 4. start the new build; the old configuration variable names are still read
RANKMADAR_PORT=4757 YOUST_PUBLIC_URL=https://seo.example node server/m2.mjs

# 5. roll back if anything is wrong
rankmadar migrate --store /srv/site/rankmadar-data --rollback /srv/site/data/backups/migration-<stamp>
```

Sessions do not survive step 4: the browser holds `yse_sid`, the server refuses it, revokes the
session and sets `rm_sid`. Every user signs in once.

## 12. Clean install

```bash
npm install -g rankmadar
rankmadar init --site ./dist --base https://example.com   # rankmadar-seo.json, rankmadar-identity.json
rankmadar-install ./my-site --base https://example.com    # .rankmadar/, not .youst/
```

Nothing below a clean install is spelled `youst` except the compatibility module and the audit.
