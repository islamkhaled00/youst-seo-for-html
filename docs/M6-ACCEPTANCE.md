# M6 ACCEPTANCE — real evidence only

> Nothing in this file is accepted without an executed run behind it. Every row names the command
> or the CI step that produced it, and every CI citation is a run whose step conclusion is
> `success`. Where a claim could not be reproduced it is listed under **§8 Not accepted** instead of
> being written as done.
>
> Branch `m7-parity` · base commit `2ada3e8` (`docs(workflow): verify and ship records for the
> delivered branch`) · evidence runs:
> [49526760404](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49526760404) — this
> branch `hermes/s13-m6-m7-closure` at `b816a80`, **six jobs, all `success`** ·
> [49433472733](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49433472733) — the
> inherited base `2ada3e8`, five jobs, all `success` ·
> [49426648419](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49426648419) — sha
> `da8baef`.

## 1. PostgreSQL browser suite — the suite exists and passed

The embedded editor runs in a real Chromium session against a **real PostgreSQL 16** service
container, not against JSON or SQLite. It logs in through the real form, opens the seeded page,
adds keyphrases with synonyms, waits for live analysis, saves, reloads, restores a revision and sees
a stale save rejected with `409`.

| What | Where | Result |
|---|---|---|
| spec | `tests/browser/pg-persistence.spec.mjs` (project `postgres` in `playwright.config.mjs`, registered only when `YOUST_PG_URL` is set) | 1 spec, 5 assertions |
| CI step | `real postgres` job → step 12 **browser acceptance on real postgres — login, keyphrases+synonyms, save, reload, revision restore, 409** | `success` |
| CI step | `real postgres` job → step 11 `npx playwright install --with-deps chromium` | `success` |
| artifacts | `postgres-browser-evidence` (`artifacts/evidence`, `artifacts/playwright-report`, `artifacts/playwright`) | uploaded (`if: always()`) |
| run | [49433472733](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49433472733) | whole job `success` |

There is no skip path: `scripts/seed-pw-postgres.mjs` exits non-zero when the database is
unreachable and `playwright.config.mjs` refuses to fall back to JSON/SQLite, so a pass is a real
pass.

## 2. Live cache — what is actually executed

| What | Command / step | Result |
|---|---|---|
| cache management suite | `node tests/m6-cache.test.mjs` (local, this worktree) | `ALL 11 CACHE MANAGEMENT CHECKS PASSED` |
| same suite in CI | `test` job → `npm run test:all` → `test:m6-cache` (step 5) | `success` |
| live browser run | `npx playwright test` (local, real server on 127.0.0.1:4319, real Chromium) | **18 passed** = 1 auth setup + **17 browser tests** in 29.0s |
| same browser run in CI | `browser acceptance (keyphrase distribution)` job → `npm run test:browser` | `success` |

The sweeps cover: invalidation on save, invalidation on revision restore, an outage serving the last
good value and then recovering, and the race in which a resolution that started *before* an
invalidation cannot repopulate the cache afterwards.

**Correction to the inherited brief:** the cache *suite* is **11/11**, not 17/17 — no `17/17`
cache figure exists anywhere in this repository (`docs/PARITY.md`, `docs/REMAINING_TASKS.md` and
`docs/M7-PARITY-AUDIT.md` all say 11/11, and the suite prints
`ALL 11 CACHE MANAGEMENT CHECKS PASSED`). The number **17** does appear in this delivery, but it is
the count of *live browser* tests that passed against a real server, above. Both numbers are accepted
here as what they actually are.

## 3. The real PostgreSQL adapter job

`real postgres` is not a mocked adapter test: it starts `postgres:16-alpine` **and** Mailpit as
service containers and runs 35 steps against them.

| Group | Steps (numbers from run 49433472733) | Result |
|---|---|---|
| real adapter + schema | 6 `verify postgres adapter`, 7 migration (13 tables), 8 idempotent second run, 9 normalized SQL identity repository | all `success` |
| keyphrase persistence | 10 `m7-keyphrase-persistence` — create, save, reload, server restart, revision, restore | `success` |
| browser | 11–13 (see §1) | `success` |
| tenancy / isolation | 14 `withTenant()` isolation, 15 cross-tenant HTTP concurrency, 16 two independent servers | `success` |
| scoped settings + apply | 17 per-website settings + CLI apply on PostgreSQL | `success` |
| authorization matrix | 18 two organizations under `youst_runtime` | `success` |
| operations | 19 outage → readiness → snapshot → restart, 20 p50/p95/p99 performance | `success` |
| security | 21 audit-chain head (`SECURITY DEFINER`), 22 plugin SDK, 27 MFA, 28 SEO concurrency, 29 distributed security, 30 RLS | `success` |
| installer + HTTP | 23 installer on a PostgreSQL host, 32 HTTP under `youst_runtime`, 33 independent package install from a tarball | `success` |
| mail | 24 SMTP over HTTP, 25 Mailpit delivery | `success` |

Everything above runs against the restricted `youst_runtime` role (`NOSUPERUSER NOBYPASSRLS`), so
"works on PostgreSQL" includes "works as a non-superuser tenant".

## 4. Framework integrations

| Integration | Suite | Executed result | Where |
|---|---|---|---|
| Next.js App Router | `tests/m6-next.test.mjs` (`test:m6-next`) | real Next.js build — App Router, Pages Router, SSG/ISR, raw HTML · `success` | CI `test` job step 18 (node 24) |
| Next.js Pages Router runtime | `tests/m6-pages-runtime.test.mjs` (`test:m6-pages-runtime`) | `ALL 8 PAGES ROUTER RUNTIME CHECKS PASSED` (local) | not in `test:all` (needs a built app) |
| ISR / static regeneration | `tests/m6-isr.test.mjs` (`test:m6-isr`) | `ALL 8 ISR REGENERATION CHECKS PASSED` (local) | added to `test:all` in this branch |
| Express | `tests/m6-express.test.mjs` (`test:m6-express`) | packed artifacts, `res.send`/`res.end`, compression, failure safety · `success` | CI `test` job step 19 (node 24) |
| Adapter contract | `tests/m6-adapters.test.mjs` (`test:m6-adapters`) | `ALL 11 ADAPTER CHECKS PASSED` | CI `test` job step 17 |
| Installer | `tests/m6-installer.test.mjs` | `ALL 8 INSTALLER FRAMEWORK CHECKS PASSED` | `test:all` |
| Installer lifecycle | `tests/m6-installer-lifecycle.test.mjs` | `ALL 7 INSTALLER LIFECYCLE CHECKS PASSED` (upgrade / rollback / uninstall) | `test:all` |
| Packaged install (five tarballs) | `tests/m6-packaged.test.mjs` | `ALL 6 PACKAGED INSTALLATION CHECKS PASSED` — installs into clean applications, installer runs from inside the installed package, generated integration files match the framework, adapters resolve from the app's own `node_modules`, and uninstall leaves the app runnable | `test:all` |
| Installed-app runtime | `tests/m6-runtime.test.mjs` | `ALL 3 INSTALLED-APP RUNTIME CHECKS PASSED` | CI `test:m3-e2e` path |
| End-to-end from packed artifacts | `npm run test:m3-e2e` | static + Next.js + upgrade/rollback/uninstall · `success` | CI `test` job step 13 |

## 5. Authorization inventory

Measured on this commit, not copied from a document:

| Number | Value | How it was measured |
|---|---|---|
| API routes | **48** | `apiRoutes()` after `startServer()` |
| guarded routes (named permission) | **23** | rows with a `permission` |
| unguarded routes | **25** = 21 pre-authentication (`auth/*`, `health`, `readyz`, `ready`) + 4 explicitly `501` stubs (`jobs`, `redirects`, `sitemaps`, `reports`) | `tests/m6-row18.test.mjs` prints the open surface |
| session-only routes (no permission, but require a session) | 4 (`auth/sessions`, `auth/change-password`, `auth/logout-all`, `auth/mfa/disable`) | same |
| permissions | **30** | `packages/youst-auth/src/permissions.mjs` → `PERMISSIONS` |
| roles | **6** | same module → `ROLES` |

> Note: `docs/AUTHORIZATION.md` says "الصلاحيات (26)". The code exports **30** permission ids. The
> document is behind the code; the count accepted here is the measured 30.

| Evidence | Result |
|---|---|
| `tests/m6-row18.test.mjs` — deny-by-default matrix over the real route inventory | `ALL 10 DENY-BY-DEFAULT CHECKS PASSED` |
| CI `postgres` job step 18 — the same matrix on PostgreSQL under `youst_runtime`, two organizations | `success` |
| `tests/m2-contract` (`test:all`) — every route names a permission, compared with `docs/openapi.yaml` | `success` (CI `test` job step 5) |
| `tests/m2-security.test.mjs` — CSRF, CORS, headers, origin rules | `success` (CI `test` job step 7) |

The matrix asserts the properties that matter, not the table: every guarded route refuses an
unauthenticated caller, a read-only key cannot write, a write key scoped to another website is
refused on ours, a revoked key is refused, and a denied call creates **no revision and no record**.

## 6. M7 closure delivered in this branch — local evidence

Executed in the worktree `E:/tmp/wt-s13` on `hermes/s13-m6-m7-closure` (base `2ada3e8`):

| Command | Result |
|---|---|
| `node tests/m7-locale-handling.test.mjs` | `ALL 18 M7 LOCALE / TITLE-WIDTH / SOURCE CHECKS PASSED` — `en`, `ar`, `fr` (unsupported, not coerced), missing lang with an English document (`language: 'en'`, `languageSource: 'document'`), missing lang with an Arabic document (`language: 'ar'`, `rtl`), regional forms, malformed lang, document-declared-but-unimplemented lang; `titleWidth` at 20 characters: English **144px**, Arabic **133px** (both equal to the Rust `title` row's own px); every check row carries `source` |
| `node tests/m7-ci-inventory.test.mjs` | `ALL 50 M7 CI INVENTORY CHECKS PASSED` — parses `package.json` and `ci.yml`; all 12 mandatory suites reachable; mutation-checked (removing `test:m7-transport` from `test:all` makes it fail) |
| `npm run test:all` | `exit 0` — **48 suites**, including the nine M7 suites that were previously unexecuted and the new guards |
| `npx playwright test` | `18 passed` (1 setup + 17 browser tests) |
| `node tests/m7-distribution-http.test.mjs` | `ALL 6 DISTRIBUTION HTTP CHECKS PASSED` (response shape changed → re-proven) |
| `node tests/m4-editor-http.test.mjs` | `ALL 11 EDITOR HTTP CHECKS PASSED` (same) |
| `npm run test:rust` (`cargo fmt --check` · `clippy -D warnings` · `cargo test` · wasm build) | fmt clean · clippy clean · **39 + 11 tests passed** · `wasm32-unknown-unknown` release build |
| artifact parity gate | the fresh build is **byte-identical** to both committed copies when rebuilt with the same toolchain on the same platform (`sha256 223e0f87…d6988b`, path-independent: rebuilt in a second target dir, same hash). Across platforms it is **not**: the Linux build of the same source differs, which is why the CI gate compares the ABI (export surface) and runs the boundary suite against both the fresh build and the shipped artifact instead of claiming a hash coincidence |
| this branch in CI | [49526760404](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49526760404) on `b816a80`: unit + integration (node 22 · node 24) · rust (the steps above) · real postgres · security hygiene · browser acceptance — **six jobs, all green** |
| the same `test:all` on Linux | reproduced outside CI in `node:24-bookworm` (`npm ci` + `npm run test:all`) → **exit 0**, every suite — the Windows-only `cmd /c npm pack` that made `m7-distribution-package` unrunnable there was found this way and fixed |

The suite inventory this branch guarantees, parsed from the two files CI actually reads:

| suite | `test:all` | CI job |
|---|---|---|
| m7-wasm | — (needs a built artifact) | `rust` |
| m7-distribution-integration | yes | `test` |
| m7-distribution-scoring | yes | `test` |
| m7-distribution-http | yes | `test` |
| m7-distribution-package | yes | `test` |
| m7-keyphrase-group | yes | `test` |
| m7-content-assessments | yes | `test` |
| m7-transport | yes | `test` |
| m7-keyphrase-persistence | — (needs PostgreSQL) | `postgres` |
| m7-independent-runtime | yes | `test` |
| m7-content-intel | yes | `test` |
| m7-cli-scan-locale | yes | `test` |

## 7. How to re-run all of this

```bash
npm ci
npm run test:all            # every suite this branch can run without a database
npx playwright test         # browser acceptance (keyphrase distribution), real server
node tests/m6-cache.test.mjs
node tests/m6-isr.test.mjs
node tests/m6-packaged.test.mjs
npm run test:rust           # cargo fmt --check · clippy -D warnings · cargo test · wasm build
```

The PostgreSQL suites need a database:

```bash
export YOUST_PG_URL=postgres://postgres:ci-postgres@127.0.0.1:5432/youst_ci_test
node tests/m7-keyphrase-persistence.test.mjs
node tests/m6-row18-pg.test.mjs
npx playwright test tests/browser/pg-persistence.spec.mjs
```

## 8. Not accepted (no executed evidence)

| Claim | Why it is not accepted |
|---|---|
| multi-instance cache invalidation across server processes | explicitly disabled (`docs/REMAINING_TASKS.md`: multi-instance **معطّل** until WP-D); the suite proves in-process invalidation only |
| WordPress runtime integration | no WordPress runtime in the environment; only fixtures + `php -l` |
| `jobs` / `redirects` / `sitemaps` / `reports` APIs | return `501`, classified as such by `tests/m6-row18.test.mjs` — unimplemented, not accepted |
| a `17/17` live-cache run | no such number exists in the repository; the cache suite reports 11/11 (see §2), and 17 is the count of live browser tests |
| byte-identical wasm reproducibility across platforms | measured false: the Linux build of the same source (same rustc 1.100.1) differs from the committed Windows build. The accepted claim is ABI parity + the boundary suite passing on both artifacts |

## 9. Added on `hermes/s19-security-docs` (S19-C/D) — supply chain + re-run security suites

Base `m7-parity` @ `75dac9d`. Executed in `E:/tmp/wt-s19cd` (Windows 10, Node v24.14.0) after `npm ci --no-audit --no-fund`
(`added 103 packages in 44s`).

| Command | Result |
|---|---|
| `node tests/m2-security.test.mjs` | `ALL 26 CHECKS PASSED` |
| `node tests/m2-auth.test.mjs` | `ALL 18 CHECKS PASSED` |
| `node tests/m2-api-contract.test.mjs` | `ALL 3 CHECKS PASSED · routes 53 · documented 53` |
| `node tests/m6-row18.test.mjs` | `ALL 10 DENY-BY-DEFAULT CHECKS PASSED` |
| `node tests/m11-security-artifacts.test.mjs` | `ALL 19 M11 SECURITY ARTIFACT CHECKS PASSED` |
| `npm audit --omit=dev` | `2 vulnerabilities (1 moderate, 1 high)` — 0 critical; the high one is `postcss` (transitive, build-time) and is **accepted with a written reason** + gate in `docs/M11-ACCEPTANCE.md` §2 |
| `node scripts/secret-scan.mjs` | `413 tracked text files … 0 finding(s)` — clean |
| `node scripts/sbom.mjs` | CycloneDX 1.5, **171 components**, deterministic (`--check` passes) → `sbom/youst-sbom.cdx.json` |
| `node scripts/checksums.mjs` (temp dir) | manifest in `sha256sum` format; `MISMATCH` / `MISSING` / `EXTRA` each detected, exit 1 |
| release signing | **PENDING** — no key, no signing step, no signature file in the tree |

**Correction to §5 of this document:** the authorization inventory recorded **48** API routes. On `75dac9d` the
contract suite measures **53** (`routes 53 · documented 53`) because M8's `/api/v1/github/*` routes were added after
that count was taken. 48 is history; 53 is current. The deny-by-default matrix is green at both counts.

Nothing else in §1–§8 of this document was re-run in this session; the readings above are new executions, and the
older CI citations still refer to the runs they name.

