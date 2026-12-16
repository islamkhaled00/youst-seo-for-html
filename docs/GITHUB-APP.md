# GitHub App (M8)

A repo-level GitHub App that analyses a repository with the **existing independent analyser** and
proposes SEO metadata changes as a **pull request**. It never writes to a default or protected
branch, never stores a credential, and refuses cleanly when it has not been granted what it needs.

Package: `packages/rankmadar-github` · API surface: `/api/v1/github/*` · Tests:
`tests/m8-github-app.test.mjs` · CI job: `github-app`

---

## 1. What is implemented

| Requirement | Where | How it is proven |
| --- | --- | --- |
| Tenant-scoped installation records | `src/installations.mjs` | JSON + SQLite suite; claim/conflict; `listForOrgs` scope |
| Stored through the **existing** store abstraction | `src/installations.mjs`, `src/migrations.mjs` | JSON document in the store dir; SQLite tables in the store file; PostgreSQL tables + RLS |
| App JWT from a private key in env | `src/app-auth.mjs`, `src/config.mjs` | real RSA keypair; `iss`/`iat`/`exp` asserted |
| JWT → short-lived installation token, cached with expiry | `src/client.mjs` | cache hit, refresh near expiry, 401 → one refresh |
| Tokens never logged, never returned to a browser | `src/config.mjs` (`redact`, `safeLogger`), route projection | `describeInstallation()` has no token; logger redaction asserted |
| Webhook HMAC-SHA256 over the raw body, timing-safe | `src/webhooks.mjs` | real HMAC; re-serialised body rejected; malformed headers rejected |
| Replay protection (delivery id, bounded store) | `src/installations.mjs` (`noteDelivery`) | replay changes nothing; count and TTL bounds asserted |
| Idempotent handlers, unknown events safe | `src/webhooks.mjs` | added/removed twice; `star` event → 202 ignored |
| Installation created/deleted, repositories added/removed | `src/webhooks.mjs` | records created/removed; suspended ≠ deleted |
| Repository access through the API, never a cached list | `src/client.mjs` | the grant list changes between two calls and is seen immediately |
| Structure discovery (Next app/pages, Express, static) | `src/discovery.mjs` | four shapes + evidence strings + eligibility |
| Analyse with the existing analyzer | `src/workflow.mjs` | real `analyzeIndependent`, numeric SEO score asserted |
| Proposed metadata change | `src/metadata.mjs` | the existing head writer; before/after asserted; idempotent |
| Branch + commit of only authorised files + PR with evidence | `src/workflow.mjs` | exact branch name, one tree entry, PR body table |
| Refuse when permissions/access missing | `src/workflow.mjs`, routes | `EPermission`, `ERepo`, `ENoEligibleFiles`, `EProtected` |
| Invalid signature → 401 | route + `verifySignature` | HTTP suite |
| Replayed delivery → accepted, no double work | `handleWebhook` | HTTP suite + package suite |
| Expired/revoked token | `src/client.mjs` | one refresh then `EAUTH`; `ERevoked` |
| Revoked installation → 403 on use | routes | suspended/removed installation refuses |
| Rate limit → bounded retry with backoff | `src/client.mjs` | 3 attempts, capped wait, `ERateLimit` |

---

## 2. Security decisions (and why)

**JWT lifetime — 9 minutes with a 60-second backdate.**
`iat = now − 60s`, `exp = iat + 600s` (`now + 540s`). GitHub's ceiling is 10 minutes; a JWT that
outlives the request it was minted for is only added risk. The backdate absorbs a small clock skew
between us and GitHub. A new JWT is minted per App-level request rather than cached — signing is
cheap, and a cached JWT is a credential sitting in memory for minutes with no benefit.

**Installation tokens — memory only, 60-second safety margin.**
`POST /app/installations/:id/access_tokens` returns a ~1-hour token. It is cached in process memory
keyed by installation id and considered stale 60 seconds before GitHub's `expires_at`, so a token is
never used on a request that could outlive it. It is never persisted, never returned by an API route,
never put in an error message (the `EAUTH` error is asserted not to contain it) and never logged
(`safeLogger` rewrites `ghs_…`, `ghp_…`, `github_pat_…`, PEM blocks and JWT-shaped strings).

**Permission set — three scopes, nothing else.**
`metadata: read`, `contents: write`, `pull_requests: write`. No `administration`, `secrets`,
`actions`, `members`, `emails`, `workflows`. `contents:write` cannot be narrowed further on GitHub's
side, which is exactly why the workflow is pull-request-only: the only branch it ever creates is
`refs/heads/rankmadar/seo-<UTC stamp>`, and a computed branch equal to the default branch is refused
(`EProtected`) before any write.

**Webhook authentication — raw bytes, constant time.**
The HMAC is computed over the bytes received, not over `JSON.stringify(parsed)`. The signature header
must match `^sha256=[0-9a-f]{64}$` before any comparison, then `crypto.timingSafeEqual` is used on
equal-length buffers. No `sha1` fallback. With no `GITHUB_WEBHOOK_SECRET` configured the endpoint
answers **401** for every delivery: an unverifiable webhook must not appear to work.

**Replay window — 24 hours, at most 1000 delivery ids.**
`x-github-delivery` is claimed *before* any handler runs. Duplicates answer `202 {"status":"duplicate"}`
and do nothing (asserted with a replay carrying a different body: the record does not change). The
store is bounded by TTL and by count, oldest first — a webhook endpoint cannot be allowed to grow
memory or a table without limit. A delivery without an id is refused (400): it could not be deduped.

**Tenant binding is explicit, never inferred.**
An installation webhook creates a record with `orgId: null`. A tenant claims it with
`POST /github/installations/:id/claim` and an `orgId` the caller is a member of. A second tenant gets
`409`; a webhook never moves a claimed installation. Cross-tenant reads are scoped by the caller's
memberships (and by PostgreSQL RLS where that adapter is used).

**Least data in the browser.**
`GET /github/installations` returns the account login, the selection mode, the repository grant and
timestamps. No token, no JWT, no installation token material, no private key.

---

## 3. Storage (no new database)

The collection rides the adapter the SEO store already uses:

| Store | Where the records live | Migration |
| --- | --- | --- |
| `JsonStore` | `rankmadar-github.json` in the store's data directory (atomic tmp+rename, like `rankmadar-seo.json`) | none |
| `SqliteStore` | `youst_github_installations` + `youst_github_deliveries` tables in the store's own `.db`, on the same open handle | created on first use |
| `PostgresStore` | same two tables, read/written through `store.withTenant()` so RLS applies | `src/migrations.mjs` |

```bash
node packages/rankmadar-github/bin/migrate.mjs --url "$DATABASE_URL"           # apply (idempotent)
node packages/rankmadar-github/bin/migrate.mjs --url "$DATABASE_URL" --dry-run # print the SQL
```

The PostgreSQL migration is additive and idempotent: `CREATE TABLE IF NOT EXISTS`, `GRANT`s, a
`tenant_isolation` policy mirroring `rankmadar-auth/migrations/003_rls.sql`, and — because a webhook has
no tenant context — a narrow `SECURITY DEFINER` boundary of six functions (read one by installation
id, pending list, upsert, delete, claim, note-delivery). `claim()` refuses to move a claimed row.
No statement touches an existing table.

> **Status of the PostgreSQL path:** the SQL is implemented and its properties are asserted, but it
> was **not executed against a live server in this session** (no Docker daemon locally). The JSON and
> SQLite paths are executed by the suite. Treat the PG path as *written, not yet exercised* until the
> `postgres` CI job runs the migration.

---

## 4. Webhook behaviour

Events subscribed: `installation`, `installation_repositories`, `repository`.

| Event | Action | Effect |
| --- | --- | --- |
| `installation` `created` / `new_permissions_accepted` | save (upsert) | unclaimed record refreshed |
| `installation` `deleted` | remove + invalidate token | 403 on any later use |
| `installation` `suspend` / `unsuspend` | update | `suspendedAt` set/cleared; token dropped on suspend |
| `installation_repositories` `added` / `removed` | add/remove repositories | idempotent by full name; claim preserved |
| `repository` `renamed` / `transferred` | replace the old full name | grants stay addressable |
| `ping` | 200 | — |
| anything else | 202 `ignored` | acknowledged, never an error, delivery id still claimed |

Non-2xx makes GitHub retry, so an unrecognised event must look like success.

---

## 5. Routes

| Route | Permission | Notes |
| --- | --- | --- |
| `POST /api/v1/github/webhook` | none (HMAC) | raw body; 401 bad signature or unconfigured; 202 accepted/duplicate |
| `GET /api/v1/github/installations` | `website.read` | claimed installations of the caller's orgs |
| `POST /api/v1/github/installations/:id/claim` | `website.manage` | binds an unclaimed installation; 409 if taken |
| `GET /api/v1/github/installations/:id/repositories` | `website.read` | live grant list; 403 revoked/suspended; 503 not configured |
| `POST /api/v1/github/repositories/:owner/:repo/seo-pr` | `apply.run` | the workflow; 201 opened, 200 no-change, 403 refused, 429 rate limited |

`github/webhook` is the only permission-free route in the API, and it is listed as such in
`docs/openapi.yaml` and in the API-contract test.

---

## 6. The workflow

1. Exchange the App JWT for an installation token and read the **granted permissions** from it.
   Without `contents:write` and `pull_requests:write` → `EPermission`, before a single file is read.
2. `GET /repos/{owner}/{repo}` — access is asked of GitHub every run; `404` → `ERepo`.
3. `GET /repos/{owner}/{repo}/git/trees/{default_branch}?recursive=1` — structure discovery
   (`next-app`, `next-pages`, `express`, `static`) with the evidence that produced the verdict.
4. Read each eligible file (cap `maxFiles`, default 10) through the contents API, run
   `analyzeIndependent` on the extracted text, then compute the proposal.
5. Metadata rules: a missing title comes from `<h1>`/keyphrase/body; a title over 60 characters is
   trimmed at a word boundary; a missing description comes from the first paragraph (≤158) and an
   over-long one is trimmed. A file whose written result does not re-read as the intended value is
   **skipped**, not committed.
6. No proposal anywhere → `status: "no-change"`, no branch, no commit.
7. Otherwise: blobs → one tree whose `base_tree` is the default branch head and which contains
   **only** the proposed paths → one commit (parent = head) → `refs/heads/rankmadar/seo-<stamp>` →
   pull request against the default branch, with a before/after table and the analyser's scores in
   the body.
8. Every path is re-checked with `isEligiblePath()` immediately before a blob is created.

Branch name: `rankmadar/seo-YYYYMMDD-HHMMSS` (UTC, from the injected clock) — asserted exactly in tests.

---

## 7. Failure paths

| Situation | Behaviour |
| --- | --- |
| Invalid/missing signature | `401` (EBADSIGNATURE); nothing parsed, nothing stored |
| Replayed delivery id | `202 {"status":"duplicate"}`, no handler run |
| Delivery id missing | `400` (cannot dedupe) |
| Expired/revoked installation token | one refresh + one retry; a second `401` → `EAUTH` (loud, no loop) |
| Installation deleted/suspended | `403` on repository listing and on the workflow |
| Permission missing | `403 EPermission`, no file read |
| Repository not granted | `403 ERepo` |
| Default branch == target branch | `403 EProtected`, no ref created |
| Branch already exists | `409 EBranchExists` |
| Rate limited | up to 3 attempts, `Retry-After` honoured and capped at 60s, then `429 ERateLimit` |
| App not configured | webhook `401`; other routes `503 NOT_CONFIGURED` |

---

## 8. Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `GITHUB_APP_ID` | yes | numeric App id → JWT `iss` |
| `GITHUB_APP_PRIVATE_KEY` **or** `GITHUB_APP_PRIVATE_KEY_PATH` | yes | RS256 signing key (never committed; keep the `.pem` outside the repo) |
| `GITHUB_WEBHOOK_SECRET` | yes (≥16 chars) | HMAC key for `x-hub-signature-256` |
| `GITHUB_API_BASE` | no | defaults to `https://api.github.com` (GitHub Enterprise) |
| `GITHUB_APP_SLUG` | no | enables the install URL `https://github.com/apps/<slug>/installations/new?state=<orgId>` |
| `GITHUB_OAUTH_CLIENT_ID` / `_SECRET` | no | reserved for the user-authorisation flow (not implemented) |

The server starts without any of these: the App is a disabled feature that answers honestly.

---

## 9. Tests

```bash
node tests/m8-github-app.test.mjs     # 41 checks, fully offline
npm run test:all                      # whole suite, includes the above
```

The suite generates an RSA keypair, signs its own App JWTs, computes real HMACs, starts a real HTTP
server for the webhook route and injects a fixture transport for the GitHub API. No credential, no
network. It asserts values, not just statuses: the JWT's `iss`/`iat`/`exp`, the exact branch name
`rankmadar/seo-20261215-101500`, the single path in the commit tree, the decoded blob content, and the
pull request's before/after table.

---

## 10. external acceptance: BLOCKED

The one thing this milestone cannot prove here is a **live installation against github.com**, because
there is no GitHub App and no sandbox repository available in this environment.

**Required environment**

```
GITHUB_APP_ID=<numeric app id>
GITHUB_APP_PRIVATE_KEY_PATH=/outside/the/repo/app.pem     # or GITHUB_APP_PRIVATE_KEY (inline PEM)
GITHUB_WEBHOOK_SECRET=<32+ random characters>
GITHUB_SANDBOX_REPO=<owner>/<name>                        # ONE sandbox repository
GITHUB_SANDBOX_INSTALLATION_ID=<installation id>
```

**Sandbox steps**

1. Create a GitHub App (Settings → Developer settings → GitHub Apps) with permissions
   `metadata:read`, `contents:write`, `pull_requests:write` and events `installation`,
   `installation_repositories`, `repository`.
2. Download the private key **outside** the repository; set `GITHUB_APP_PRIVATE_KEY_PATH` and
   `GITHUB_WEBHOOK_SECRET`.
3. Expose `POST /api/v1/github/webhook` over https (a tunnel is acceptable) and install the App on
   the single sandbox repository.
4. Receive the `installation` webhook, then claim it:
   `POST /api/v1/github/installations/<id>/claim {"orgId":"<your org>"}`.
5. Run `POST /api/v1/github/repositories/<owner>/<repo>/seo-pr {"installationId":"<id>","keyphrase":"<phrase>"}`
   and confirm the PR body carries the before/after table and that only the authorised files changed.
6. Negative acceptance: revoke the installation (expect 403), rotate the key (expect exactly one
   silent refresh, then success), re-deliver a webhook id (expect `202 duplicate`, no second PR).

**Never fake this.** The offline suite proves the mechanics; only the sandbox proves the wiring to
github.com. Until the above has been run and recorded here, M8 is *implemented and offline-verified*,
with external acceptance **BLOCKED**.
