# M2.1 Security Acceptance Matrix

**Coverage:** 38 rows, mapped onto the approved 35 acceptance requirements (rows 35–39
split three of them — isolation, concurrency and recovery — into their separately testable
parts; no new requirement was added). Totals: 30 PASS · 4 PARTIAL · 3 NOT VERIFIED · 1 NOT IMPLEMENTED.

Each row is either **PASS** (CI evidence exists, referenced), **PARTIAL** (implemented and
tested at component level only), **NOT VERIFIED** (not exercised) or **NOT IMPLEMENTED**.
No row is marked PASS without a run that executed it.

| # | Requirement | Implementation | Test / evidence | Status |
|---|---|---|---|---|
| 1 | No plaintext passwords | `password.mjs` scrypt N=32768,r=8,p=1 | `m2-auth` (18/18) | PASS |
| 2 | Password policy enforced | `checkPasswordPolicy` | `m2-auth`, `mfa` suites | PASS |
| 3 | Login rate limiting | `api-v1` limiter (PG when postgres) | `m2-security` 26/26, `rate_limits` rows asserted | PASS |
| 4 | Account lockout after failures | `users.failed_count/locked_until` | `verify-sql-identity` BUG-07 checks; two-server lockout | PASS |
| 5 | Sessions HttpOnly + SameSite | `cookie()` in `api-v1` | `m2-security` header assertions | PASS |
| 6 | Session idle/absolute expiry | `validateSession` | `verify-sql-identity` | PASS |
| 7 | Session revocation on logout | `logout` | `verify-sql-identity`, MFA-HTTP | PASS |
| 8 | Revocation across processes | shared `sessions` table | two-server 6/6 | PASS |
| 9 | API keys stored hashed | `secret_hash` only | `verify-sql-identity`, `m2-auth` | PASS |
| 10 | API key scope enforced | `permissions` + website scope | `m2-security`, two-server | PASS |
| 11 | API key revocation across processes | `revoked_at` | two-server 6/6 | PASS |
| 12 | CSRF on cookie mutations | `x-csrf-token` | `m2-security` (403 → 201) | PASS |
| 13 | CORS allow-list | `_cors` | `m2-security` | PASS |
| 14 | Tenant isolation returns 404 | `websiteScope` | `m2-security`, postgres-http | PARTIAL — only nonexistent-id and list scoping; real foreign existing SEO resources not yet tested |
| 15 | Postgres RLS under restricted role | migrations 003/004/006 | `verify-rls` 9/9 as `youst_runtime` | PASS |
| 16 | Runtime role not superuser/BYPASSRLS | startup check + CI probe | `verify-rls`, postgres-http | PASS |
| 17 | Tenant context cannot leak across pooled connections | `set_config(..., true)` | `verify-rls` reuse + rollback checks | PASS |
| 18 | Deny by default without tenant context | RLS policies | `verify-rls` "no context → 0 rows" | PARTIAL — RLS proven; application paths audited but a full request matrix is missing |
| 19 | `api_key_self` policy cannot authenticate | policy is SELECT-by-id inside a tx | `verify-rls` — key id yields 1 key row, 0 memberships, 0 websites | PASS |
| 20 | Distributed rate limit | `pg-rate-limit.mjs` | `verify-distributed` 10-of-20; server uses `PgRateLimiter` | PASS |
| 21 | Single-use invitation | `UPDATE … WHERE used_at IS NULL` | `verify-sql-identity`, mail-HTTP | PASS |
| 22 | Single-use password reset | same pattern | `verify-sql-identity`, mail-HTTP | PASS |
| 23 | Concurrent single-use consumption | 2 clients `Promise.allSettled` | `verify-distributed`, `verify-mfa` | PASS |
| 24 | TOTP enrollment + provisioning URI | `mfa.mjs` | `verify-mfa` 11/11, MFA-HTTP 10/10 | PASS |
| 25 | TOTP replay protection | `users.totp_step` inside tx | `verify-mfa`, MFA-HTTP | PASS |
| 26 | Encrypted MFA secrets at rest | AES-256-GCM `v1:` | `verify-mfa` (DB asserted) | PASS |
| 27 | MFA key required to enroll | `YOUST_MFA_KEY` check | `verify-mfa` | PASS |
| 28 | Recovery codes hashed + single use | `recovery_codes` | `verify-mfa` (incl. concurrency) | PASS |
| 29 | No session before second factor | login 202 + no cookie | MFA-HTTP | PASS |
| 30 | Invitation/reset emails real | `mailer.mjs` + Mailpit | `verify-mail` 8/8, mail-HTTP 8/8 | PASS |
| 31 | Tokens never in public responses | response shaping | mail-HTTP (`!('token' in body)`) | PASS |
| 32 | No account enumeration on reset | identical response | mail-HTTP unknown-account check | PASS |
| 33 | SMTP failure handled safely | `sendMail` returns `{ok:false}` | `verify-mail` dead-endpoint + disabled cases | PASS |
| 34 | Audit append-only + hash chain | `_audit` + advisory lock | `verify-sql-identity` (20 concurrent), `verify-mfa`, `verify-distributed` | PASS |
| 35 | **Cross-tenant SEO resources isolated (real rows)** | RLS on `youst_pages/revisions` | **not executed** | NOT VERIFIED |
| 36 | SEO concurrency over HTTP returns 409 | `postgres-store` conditional upsert | repo-level 6/6 only | PARTIAL |
| 37 | Readiness 503 on database loss / recovery | `/readyz` | not executed | NOT VERIFIED |
| 38 | Backup + restore into clean database | — | not executed | NOT IMPLEMENTED |
| 39 | Restart persistence | M1 acceptance only | `accept:m1` 16/16 (JSON mode) | PARTIAL |

## Notes

- Rows 14, 18, 35 are the gap the reviewer identified: the current HTTP test uses a
  **nonexistent** website id, which proves 404 handling, not isolation of real foreign rows.
- Rows 36–39 are the remaining WP-D gates (row 19 is now covered by `verify-rls`). They are open, not "skipped as passed".
- The parity statistics in `docs/PARITY.md` count **functional SEO features**, not security
  infrastructure; nothing in this matrix was added to Yoast parity counting.
