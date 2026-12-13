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
| 15 | Postgres RLS under restricted role | migrations 003/004/006 | `verify-rls` 9/9 as `youst_runtime` | PASS |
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
| 27 | MFA key required to enroll | `YOUST_MFA_KEY` check | `verify-mfa` | PASS |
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

## Measurements (Gate 4)

CI run [49109716960](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49109716960),
`scripts/bench-m2.mjs`, real PostgreSQL 16 in the same job, 200 pages seeded, one server process:

| Path | n | p50 | p95 | p99 |
|---|---|---|---|---|
| login (scrypt + audit) | 30 | 63.7 ms | 70.2 ms | 75.2 ms |
| session validate (`/auth/state`) | 150 | 2.2 ms | 2.7 ms | 3.1 ms |
| page list (50 of 200) | 150 | 4.8 ms | 5.8 ms | 8.0 ms |
| MFA verify, rejected code (decrypt + HMAC + queries) | 30 | 3.0 ms | 3.4 ms | 3.9 ms |

The benchmark fails only on pathological ceilings (5 s for login/MFA, 1 s for session
validation, 2 s for the page list) so a loaded runner cannot turn a measurement into a
flaky red; the numbers above are reported, not asserted against a target.

## Evidence runs

| Gate | Run | Result |
|---|---|---|
| Gate 1 — concurrent MFA replay across two servers | [49104771773](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49104771773) | `ALL 10 TWO-SERVER CHECKS PASSED` |
| Gate 2 — real cross-tenant SEO isolation + concurrency | [49104771773](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49104771773) | tenant-http 8/8 (existing rows, runtime role) |
| Gate 3 — outage / recovery / snapshot / restart | [49109109795](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49109109795) | `ALL 7 RESILIENCE CHECKS PASSED` |
| Gate 4 — measurements | [49109716960](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49109716960) | 4 paths measured, ceilings respected |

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
