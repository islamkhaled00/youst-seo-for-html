# M2.1 Security Acceptance Matrix

**Coverage:** 39 rows mapped onto the approved 35 acceptance requirements (rows 35–39 split
three requirements — isolation, concurrency and recovery — into their separately testable
parts; no new requirement was added).

**Totals after Gates 1–3:** **38 PASS · 1 PARTIAL · 0 NOT VERIFIED · 0 NOT IMPLEMENTED**.

Each row is **PASS** (a run executed it, evidence referenced), **PARTIAL** (implemented and
tested at component level only), **NOT VERIFIED** (not exercised) or **NOT IMPLEMENTED**.
No row is PASS without a run that executed it.

## Defects found and closed while closing the gates

| Defect | Evidence it was real | Fix |
|---|---|---|
| Concurrent TOTP verification deadlocked (`40P01`) and surfaced as **500** instead of 400 | run [49101654899](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49101654899): staged trace showed `deadlock detected` at the challenge-clearing step after both servers passed the TOTP check | lock ordering in `verifyMfa` (users row first, then challenge rows); replay verdict stays the atomic `totp_step` advance |
| Audit chain **forked silently** under RLS (tenant row hidden from the head read → `prev_hash='GENESIS'`) | run [49103387975](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49103387975): field-by-field report showed row 2 chained to `GENESIS` with a non-matching hash | `migrations/008_audit_head.sql` — `SECURITY DEFINER` head function returning one hash; `verifyAuditChain` now reports `partial`/`anchored` |
| A database blip **killed the server process** (no `pool.on('error')`), so an outage could never degrade to 503 and recover | run [49108700098](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49108700098): `Connection terminated unexpectedly` as an uncaught exception during 2.4a | error listeners on every pg Pool (identity, rate limiter, SEO store, legacy store); `/readyz` also stopped going through the rate-limit table (outage reported 500 by the limiter itself) |

## Why 39 rows for 35 requirements

The approved set is **35 requirements**. Rows 35–39 split three of them into separately testable
parts (isolation of real SEO rows, concurrency over HTTP, outage/recovery, backup/restore, restart);
no requirement was added, and no row is a new milestone. Consolidation: rows 35+36 belong to
requirement "cross-tenant isolation of stored SEO resources", rows 37+38+39 to requirement
"operational acceptance (degradation, backup, restart)".

## The one remaining PARTIAL — row 18 (deny by default)

Row 18 is **not** about a missing control; it is about the *scope of proof*. The database layer is
proven: RLS is enabled and forced on the tenant tables, `verify-rls` shows "no context → 0 rows",
"context does not leak when a pooled connection is reused", and a cross-tenant insert is refused by
the policy. What is missing is an exhaustive request-by-request matrix over **every** tenant-scoped
route asserting a deny for a foreign resource. Rows 14 and 35 prove this for the routes that expose
SEO data (read, list, modify, rollback, revisions, audit); the matrix does not claim it for all 44
routes. It stays PARTIAL until that matrix exists — deliberately, because marking it PASS would be
a claim without a run.

## Review of the single privileged helper — `youst_audit_head()`

The only SECURITY DEFINER function in the schema, added by migration 008 because the audit chain had
to stay globally linear under RLS (a system row written without tenant context must chain onto a
tenant row the writer cannot read). Reviewed by `tests/m2-audit-head.test.mjs`, **8/8 executed**
(CI run 49116991063):

| Property | Assertion |
|---|---|
| Trusted ownership | `prosecdef = true`; owner is the migrator, **never** `rankmadar_runtime`; the owner is superuser or `rolbypassrls` (otherwise the head would not be global) |
| Fixed `search_path` | `proconfig` pins `search_path`; body references `public.audit_logs`, schema-qualified |
| No dynamic SQL | body has no `EXECUTE`, no `format(`, and is `LANGUAGE sql` (no plpgsql escape hatch) |
| PUBLIC revoked | an unrelated role (`youst_probe`) is refused with `42501` |
| Minimum grant | `rankmadar_runtime` holds `EXECUTE` and nothing else on it |
| No record disclosure | returns **one hash**; with no tenant context the runtime role sees 1 of 2 audit rows while the function returns the true global head |
| No writes | 25 calls leave the row count and the digest of every `(seq, hash)` unchanged; the body contains no `INSERT/UPDATE/DELETE/TRUNCATE/GRANT/CREATE` |
| Chain integrity | a system write after a hidden tenant row chains onto the hidden row's hash; `verifyAuditChain` stays `ok` and `anchored` |

No additional privileged helper was introduced.

## Backup/restore fidelity (row 38)

`tests/m2-resilience.test.mjs` snapshots the live database into a **separate clean database**
(`<db>_bak`, template copy with zero attached clients) and then asserts, against the restored copy:
identical row counts · identical digest over every `(seq, prev_hash, hash)` · chain verifies and is
anchored · tenant ownership of the restored SEO rows is intact · memberships/sessions/API keys
survive · `totp_step` and the **encrypted** TOTP secret survive (they decrypt only with the same
`RANKMADAR_MFA_KEY`, so "restore + same key" is proven by a successful second-factor login on the
restored database) · RLS is still enabled **and forced**, and `rankmadar_runtime` keeps its grants.

## Matrix

| # | Requirement | Implementation | Test / evidence | Status |
|---|---|---|---|---|
| 1 | No plaintext passwords | `password.mjs` scrypt N=32768,r=8,p=1 | `m2-auth` 18/18 | PASS |
| 2 | Password policy enforced | `checkPasswordPolicy` | `m2-auth`, `verify-mfa` | PASS |
| 3 | Login rate limiting | `api-v1` limiter (PG when postgres) | `m2-security` 26/26 + `rate_limits` rows asserted | PASS |
| 4 | Account lockout after failures | `users.failed_count/locked_until` | `verify-sql-identity`; two-server "lockout created on A blocks login on B" | PASS |
| 5 | Sessions HttpOnly + SameSite | `cookie()` in `api-v1` | `m2-security` header assertions | PASS |
| 6 | Session idle/absolute expiry | `validateSession` | `verify-sql-identity` | PASS |
| 7 | Session revocation on logout | `logout` | `verify-sql-identity`, MFA-HTTP | PASS |
| 8 | Revocation across processes | shared `sessions` table | two-server 10/10: "logout on B kills the session on A" | PASS |
| 9 | API keys stored hashed | `secret_hash` only | `verify-sql-identity`, `m2-auth` | PASS |
| 10 | API key scope enforced | `permissions` + website scope | `m2-security`, two-server, tenant-http | PASS |
| 11 | API key revocation across processes | `revoked_at` | two-server: "an API key created on A works on B and dies when revoked on B" | PASS |
| 12 | CSRF on cookie mutations | `x-csrf-token` | `m2-security` (403 → 201) | PASS |
| 13 | CORS allow-list | `_cors` | `m2-security` | PASS |
| 14 | Tenant isolation returns 404 for real foreign resources | `websiteScope` + RLS | `m2-tenant-http` 8/8 on existing rows: read page/revisions 404, modify 404, rollback 404, list scoped | PASS |
| 15 | Postgres RLS under restricted role | migrations 003/004/006 | `verify-rls` 9/9 as `rankmadar_runtime` | PASS |
| 16 | Runtime role not superuser/BYPASSRLS | startup check + CI probe | `verify-rls`, `m2-postgres-http`, two-server | PASS |
| 17 | Tenant context cannot leak across pooled connections | `set_config(..., true)` | `verify-rls` reuse + rollback checks | PASS |
| 18 | Deny by default without tenant context | RLS policies | `verify-rls` "no context → 0 rows", "context does not leak on reuse" | PARTIAL — proven at the database layer; there is no exhaustive request-by-request matrix over every tenant-scoped route |
| 19 | `api_key_self` policy cannot authenticate | SELECT-by-id inside a tx | `verify-rls`: key id yields 1 key row, 0 memberships, 0 websites | PASS |
| 20 | Distributed rate limit | `pg-rate-limit.mjs` | `verify-distributed` 10-of-20; server asserts `PgRateLimiter` | PASS |
| 21 | Single-use invitation | `UPDATE … WHERE used_at IS NULL` | `verify-sql-identity`, mail-HTTP | PASS |
| 22 | Single-use password reset | same pattern | `verify-sql-identity`, mail-HTTP | PASS |
| 23 | Concurrent single-use consumption | two clients `Promise.allSettled` | `verify-distributed`, `verify-mfa` | PASS |
| 24 | TOTP enrollment + provisioning URI | `mfa.mjs` | `verify-mfa` 11/11, MFA-HTTP 10/10 | PASS |
| 25 | TOTP replay protection (single and concurrent, across servers) | `users.totp_step` atomic advance inside the verification transaction | `verify-mfa`; MFA-HTTP; **two-server: 200/400 with `EBADTOTP`, exactly one session, replay rejected on both servers, still rejected after restart** | PASS |
| 26 | Encrypted MFA secrets at rest | AES-256-GCM `v1:` | `verify-mfa` (DB asserted) | PASS |
| 27 | MFA key required to enroll | `RANKMADAR_MFA_KEY` check | `verify-mfa` | PASS |
| 28 | Recovery codes hashed + single use | `recovery_codes` | `verify-mfa` (incl. concurrency) | PASS |
| 29 | No session before second factor | login 202 + no cookie | MFA-HTTP, two-server 202/202 | PASS |
| 30 | Invitation/reset emails real | `mailer.mjs` + Mailpit | `verify-mail` 8/8, mail-HTTP 8/8 | PASS |
| 31 | Tokens never in public responses | response shaping | mail-HTTP (`!('token' in body)`) | PASS |
| 32 | No account enumeration on reset | identical response | mail-HTTP unknown-account check | PASS |
| 33 | SMTP failure handled safely | `sendMail` returns `{ok:false}` | `verify-mail` dead endpoint + disabled cases | PASS |
| 34 | Audit append-only + hash chain that cannot fork | `_audit` (advisory lock + head via `008`) | `verify-sql-identity` (20 concurrent), `verify-mfa`, `verify-distributed`, **two-server replay check asserts `ok && anchored`** | PASS |
| 35 | Cross-tenant SEO resources isolated (real rows, runtime role) | RLS on `youst_pages/youst_revisions` | `m2-tenant-http` 8/8: pages/revisions of another tenant are invisible and immutable | PASS |
| 36 | SEO concurrency over HTTP returns 409 | `postgres-store` conditional upsert | `m2-tenant-http`: "concurrent updates from both servers: exactly one 200 and one 409" + no duplicate/orphan revisions | PASS |
| 37 | Readiness 503 on database loss and automatic recovery | `/readyz` real probes; pool error listeners | `m2-resilience` 2.4a/2.4b: 503 while `/healthz` stays 200, then 200 + real traffic, **process never exits** | PASS |
| 38 | Backup + restore into a clean database | template snapshot + verification | `m2-resilience` 2.5/2.5b: identical row counts, identical digest over every `(seq, prev_hash, hash)`, chain verifies and is anchored | PASS |
| 39 | Restart persistence | shared PostgreSQL state | `m2-resilience` 2.6/2.6b: pre-restart session and API key work on the restored database, TOTP replay marker survives, a fresh step still authenticates; `accept:m1` 16/16 | PASS |

## Measurements (Gate 4) — executed at 100 / 1,000 / 10,000 pages

CI run [49116991063](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49116991063),
`scripts/bench-m2.mjs`, PostgreSQL 16 in the same job, one server process, datasets seeded with a
single bulk insert so the measurement is the read path and not the seeding path.

| path | n | p50 | p95 | p99 |
|---|---|---|---|---|
| login (scrypt + audit) | 30 | 94.6 ms | 98.8 ms | 99.4 ms |
| session validate (`/auth/state`) | 150 | 3.2 ms | 4.4 ms | 6.1 ms |
| MFA verify, rejected code (decrypt + HMAC + queries) | 30 | 3.5 ms | 4.3 ms | 4.4 ms |

Per dataset (page list and single-page read):

| dataset | path | n | p50 | p95 | p99 |
|---|---|---|---|---|---|
| 100 pages | list 50 | 100 | 1.5 ms | 2.5 ms | 3.8 ms |
| 100 pages | list 200 | 50 | 1.5 ms | 2.2 ms | 3.3 ms |
| 100 pages | get by id | 100 | 1.4 ms | 2.2 ms | 5.6 ms |
| 1,000 pages | list 50 | 100 | 1.3 ms | 2.1 ms | 4.1 ms |
| 1,000 pages | list 200 | 50 | 1.3 ms | 1.9 ms | 5.1 ms |
| 1,000 pages | get by id | 100 | 1.3 ms | 1.7 ms | 2.0 ms |
| 10,000 pages | list 50 | 100 | 1.3 ms | 1.7 ms | 2.4 ms |
| 10,000 pages | list 200 | 50 | 1.3 ms | 1.5 ms | 1.7 ms |
| 10,000 pages | get by id | 100 | 1.3 ms | 2.0 ms | 2.3 ms |

Reading is flat from 100 to 10,000 pages: the page list is an indexed range read on the primary
key with a website filter, so latency does not grow with the dataset. The benchmark fails only on
pathological ceilings (5 s login/MFA, 1 s session, 2–3 s list), so a loaded runner cannot turn a
measurement into a flaky red — the numbers above are reported, not asserted against a target.

## Evidence runs

| Gate | Run | Result |
|---|---|---|
| Gate 1 — concurrent MFA replay across two servers | [49104771773](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49104771773) | `ALL 10 TWO-SERVER CHECKS PASSED` |
| Gate 2 — real cross-tenant SEO isolation + concurrency | [49104771773](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49104771773) | tenant-http 8/8 (existing rows, runtime role) |
| Gate 3 — outage / recovery / snapshot / restart | [49109109795](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49109109795) | `ALL 7 RESILIENCE CHECKS PASSED` |
| Gate 4 — measurements | [49116991063](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49116991063) | login/session/MFA + 100/1k/10k page paths, ceilings respected |
| Audit-chain helper review | [49116991063](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49116991063) | `ALL 8 AUDIT-HEAD SECURITY CHECKS PASSED` |
| Restore fidelity (separate clean DB) | [49116991063](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49116991063) | counts/digest/chain + tenant data, security state, RLS forced, grants |
| Plugin SDK on PostgreSQL | [49116991063](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49116991063) | `ALL 6 POSTGRES PLUGIN CHECKS PASSED` |
| Installer end-to-end (packed artifacts) | [49116991063](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49116991063) | `ALL 12 END-TO-END INSTALL CHECKS PASSED` |
| Installer on a PostgreSQL host | [49116991063](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49116991063) | `ALL 3 POSTGRES INSTALL CHECKS PASSED` |

Reproduce locally (PostgreSQL required; Docker was down in the authoring environment, so every
PostgreSQL result above comes from the CI service container):

```bash
npm run test:all                          # no database
node tests/m2-two-server.test.mjs         # Gate 1
node tests/m2-tenant-http.test.mjs        # Gate 2
node tests/m2-resilience.test.mjs         # Gate 3
node scripts/bench-m2.mjs                 # Gate 4
```

## Not covered (declared, not hidden)

- **multi-instance mode** — deliberately disabled until WP-D is accepted; the contract,
  the limiter and the sessions are already shared, but no multi-instance deployment has
  been exercised.
- **SSO / OIDC** — not implemented; not part of the approved 35 requirements.
- **M4 embedded editor XSS** — belongs to M4, which starts only after M3 acceptance.
- **Row 18** stays PARTIAL: the database layer denies by default and the context cannot leak,
  but there is no exhaustive per-route matrix proving every application path is scoped.

## Notes

- The parity statistics in `docs/PARITY.md` count **functional SEO features**, not security
  infrastructure; nothing in this matrix was added to Yoast parity counting.
- `m2.1-rc` is tagged only after this matrix has no NOT VERIFIED / NOT IMPLEMENTED row.
