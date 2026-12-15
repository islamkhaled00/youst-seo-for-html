# M8 ACCEPTANCE — GitHub App (repo → analysed PR)

> Branch `m7-parity` · base commit `75dac9d` · worktree `E:/tmp/wt-s19cd`, Node **v24.14.0**.
> Code: `packages/youst-github` · routes `/api/v1/github/*` · suite `tests/m8-github-app.test.mjs`.
>
> **Status in one line:** implemented and **offline-verified** (41 executed checks, plus 2 CI steps that re-assert
> routes and the deny-by-default matrix). Live installation against github.com is **BLOCKED** — no App, no private key,
> no sandbox repository exists in this environment (see §4 and `docs/EXTERNAL-CREDENTIALS.md` §1).

## 1. Executed evidence

```
$ node tests/m8-github-app.test.mjs
…
ALL 41 M8 GITHUB APP CHECKS PASSED
```

CI, `github app` job of [run 49562102560](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49562102560)
(`m7-parity` @ `75dac9d`, job conclusion `success`):

| Step | Result |
|---|---|
| `npm ci --no-audit --no-fund` | success |
| installation model, JWT→token exchange, webhook verification, dedupe, PR-only workflow (`npm run test:m8-github-app`) | success |
| the new routes are documented and the deny-by-default matrix still holds | success |

## 2. What the 41 checks actually prove

| Property | How it is proven (assertion, not description) |
|---|---|
| App JWT shape | `iss` = App id, `iat` backdated 60 s, `exp` = `iat + 600`, `alg` = RS256, signed with a **real generated RSA keypair** |
| JWT integrity | verifies with the public key; flipping one payload byte makes verification fail |
| Webhook HMAC | SHA-256 over the **raw** body, timing-safe compare; a re-serialised (pretty-printed) body is rejected |
| Header hygiene | malformed and legacy `X-Hub-Signature` forms are rejected before any comparison |
| Invalid signature over HTTP | `401`, no side effect |
| Unconfigured App | webhook answers `401` and names the missing variable, never accepts traffic |
| Installation lifecycle | `installation` creates an unclaimed, tenant-neutral record that survives a repository restart; `claim` binds exactly one organization and a second organization gets a conflict |
| Repository add/remove | idempotent, never lose the claim |
| `installation.deleted` | record removed **and** cached token invalidated; `suspended` is recorded as suspended, not deleted |
| Replay | a replayed delivery id is acknowledged (`202 duplicate`) and does **no work**; the dedupe window is bounded by count and by age |
| Unknown events | acknowledged 202 and ignored (`ping` is 200) |
| Token handling | installation tokens are cached in memory, refreshed once near expiry, one refresh on `401`, then `EAUTH` — never a loop; never returned to a browser; `describeInstallation()` has no token field |
| Redaction | every logger path redacts tokens, JWTs and PEM blocks |
| Permission refusal | without `contents:write` or `pull_requests:write` the workflow refuses **before reading a file** |
| Scope refusal | a repository outside the grant → `ERepo`; no eligible files → `ENoEligibleFiles`; computed branch == default branch → `EProtected` |
| Repository list freshness | the grant list is fetched from the API per call; a repository removed between calls is refused immediately |
| Analysis | the workflow calls the **existing independent analyser** and asserts a numeric score |
| Change shape | a Next.js App-Router page is edited through its literal `metadata` object; a value that is an expression is refused rather than rewritten; the head writer touches only the fields it was given |
| PR content | exact branch name, one tree entry, PR body carries the before/after table |
| Persistence | JSON, SQLite and an additive, idempotent, tenant-scoped PostgreSQL migration |
| Rate limits | `429`/exhausted `403` retried with bounded backoff (3 attempts), then `ERateLimit`; `403 x-ratelimit-remaining: 0` is treated as rate limiting, not as a permission error |

## 3. Security posture (as implemented, not as advertised)

* Permissions requested: `metadata:read`, `contents:write`, `pull_requests:write`. Events: `installation`,
  `installation_repositories`, `repository`. Nothing else.
* `contents:write` is the one scope GitHub cannot narrow, so the workflow refuses the default branch and protected
  branches, and writes only the files it computed a change for.
* The private key is read from the environment (`GITHUB_APP_PRIVATE_KEY` / `_PATH`) and never stored in the repo;
  `.gitignore` already refuses `*.pem`, `*.p8`, `github-app.private-key`, and `scripts/secret-scan.mjs`
  (run by `tests/m11-security-artifacts.test.mjs`) fails on a PEM block anywhere in the tracked tree.
* A half-configured App is an explicit error, not a partially working feature.

## 4. External acceptance — BLOCKED (nothing fabricated)

Missing from this environment: a GitHub App id, its private key, a webhook secret and one sandbox repository.
Therefore **no installation, no token exchange against api.github.com, and no real PR has happened.**

To unblock, set exactly these and follow the six steps in `docs/GITHUB-APP.md` §10 /
`docs/EXTERNAL-CREDENTIALS.md` §1.3:

```
GITHUB_APP_ID
GITHUB_APP_PRIVATE_KEY_PATH   (or GITHUB_APP_PRIVATE_KEY)
GITHUB_WEBHOOK_SECRET
GITHUB_SANDBOX_REPO=owner/name
GITHUB_SANDBOX_INSTALLATION_ID
```

When those exist, `tests/m8-github-app.test.mjs` swaps its BLOCKED banner for the live sandbox check and fails if the
live run is not implemented — the gap cannot silently become "green".

## 5. Not accepted

| Claim | Why |
|---|---|
| "the App is installed and opens PRs on GitHub" | no live run; BLOCKED |
| "installation tokens work against the real API" | only recorded-payload fixtures were used |
| "webhooks are received from GitHub" | HMAC verified against locally computed signatures only |
| multi-repository/org-wide rollout | the design is one installation per organization; not exercised anywhere |

Partial-by-design: the milestone row `49` (multi-site dashboard) and `M8`'s UI surfacing of installation state are
🟡 in `docs/PARITY.md` — the API and the store are verified, the operator screens are not.
