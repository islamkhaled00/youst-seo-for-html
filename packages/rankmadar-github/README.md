# @rankmadar/github

The RankMadar GitHub App: tenant-scoped installations, short-lived installation tokens, verified and
replay-safe webhooks, and a **pull-request-only** SEO workflow.

```
createGithubIntegration({ store })  →  { configured, repository, client, handleWebhook, runSeo }
```

| File | Responsibility |
| --- | --- |
| `src/config.mjs` | environment-only credentials, least-privilege permission set, redaction |
| `src/app-auth.mjs` | RS256 App JWT (iat −60s, exp +540s) |
| `src/client.mjs` | the only network boundary: tokens, cache, one 401 refresh, bounded rate-limit retry |
| `src/installations.mjs` | tenant-scoped installation records over JSON / SQLite / Postgres |
| `src/migrations.mjs` | additive PostgreSQL schema + RLS + the narrow `SECURITY DEFINER` webhook boundary |
| `src/webhooks.mjs` | HMAC-SHA256 over the raw body, delivery-id dedupe, idempotent handlers |
| `src/discovery.mjs` | Next app/pages, Express, static — with the evidence for the verdict |
| `src/metadata.mjs` | proposed title/description using the EXISTING head writer |
| `src/workflow.mjs` | branch → commit (only the proposed files) → pull request with before/after evidence |

## Why no piece of this is allowed to be approximate

* A webhook is authenticated over **raw bytes**, never re-serialised JSON.
* A delivery id is claimed **before** any work, in a bounded TTL store — a replay does nothing.
* Installation tokens live in memory only, are never returned by an API route and never logged.
* Access is asked of GitHub on every run; the local record is a tenant claim, not a cache of grants.
* The default branch is read-only by construction: the workflow refuses a branch name that could
  resolve to it and only ever creates `refs/heads/rankmadar/seo-*`.

Full operating notes, the permission set and the (currently blocked) external acceptance are in
`docs/GITHUB-APP.md`.
