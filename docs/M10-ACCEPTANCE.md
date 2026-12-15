# M10 ACCEPTANCE — integrations, sitemaps, robots.txt

> Branch `m7-parity` · base commit `75dac9d` · worktree `E:/tmp/wt-s19cd`, Node **v24.14.0**.
> Code: `packages/youst-integrations` + `server/integrations.mjs` · suites `tests/m10-integrations.test.mjs`
> (41 checks) and `tests/m10-sitemaps-robots.test.mjs` (26 checks) · docs `docs/INTEGRATIONS.md`.
>
> **Status:** request contracts, failure mapping, caching, backoff, sitemaps and robots are **verified offline**.
> Every live provider call is **BLOCKED** — no Google service-account key, no API key and no IndexNow key exist here.

## 1. Executed evidence

```
$ node tests/m10-integrations.test.mjs
M10 integrations: 41 checks passed (no network used)

$ node tests/m10-sitemaps-robots.test.mjs
M10 sitemaps + robots: 26 checks passed
```

CI: both suites run inside `npm run test:all` (`test:m10-integrations`, `test:m10-sitemaps`) in the
`unit + integration (node 22|24)` jobs of
[run 49562102560](https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49562102560) — both `success`.

## 2. What is verified, and how

| Property | Verification |
|---|---|
| One network path | `global fetch` is never used; the transport module is the only egress and it is injected in tests |
| No invented numbers | an unconfigured provider answers `needs_credentials`, `value: null`, `missing: [...]` — never `0`, never an empty success |
| Typed failure states | `401/403/404/422/429/5xx/network/timeout` each map to `needs_credentials` / `rate_limited` / `unavailable` / `ok` |
| Search Console credential | `invalid_grant` → `needs_credentials` (not `unavailable`); a three-part RS256 JWT that verifies, with scope/audience/expiry |
| Search Console query | exact URL/body contract, exact row mapping, access token reused across calls and across client instances (per tenant + website) |
| Search Console property | not guessed: `sc-domain:example.com` and `https://example.com/` accepted/normalised, anything else refused |
| Data lag | the default range ends **3 days before the clock** (Google's lag), 28-day window |
| PSI lab vs field | kept distinct; a `200` without `lighthouseResult` → `unavailable(lighthouse_error)`; a 404 on CrUX → `unavailable(no_field_data)`; no zero-filled report |
| PSI caching / limits | 12 h TTL on the injected clock, then a real refetch; a `429` after the TTL is `rate_limited` with the stale value marked `lastKnown` |
| IndexNow key | generated in the protocol alphabet, 8–128 chars `[A-Za-z0-9-]`, validated before use |
| IndexNow submit | documented body, one audit record per attempt series, ≤50 URLs, no key material in the record |
| IndexNow retries | `429`/`5xx`/network retried with backoff on an injected sleep (`500`, `1000` ms, capped 8 s, never below `Retry-After`), then `rate_limited` |
| IndexNow local validation | wrong host, too many URLs, non-absolute URLs never reach the provider |
| IndexNow key file | `GET /<key>.txt` is served **only** when it matches the configured key (404 otherwise) |
| Secrets at rest | the vault refuses to store a provider secret with no `YOUST_INTEGRATIONS_KEY`; with one, AES-256-GCM at rest, decryptable per tenant+website, isolated |
| Route surface | every integration endpoint is deny-by-default with a named permission; anonymous calls are refused **before** any provider is touched; read-only key → 403 on a `sitemap.manage` route; foreign website → 404 |
| HTTP states | unconfigured providers are `409 needs_credentials` over HTTP, not an empty report; unknown paths 404 and are not swallowed by the JSON API |
| Opportunities | low CTR / striking distance / zero-click computed from the provider's own rows; stored-vs-reported contradictions flagged; cannibalisation needs query+page rows and volume |

## 3. Sitemaps and robots — deterministic, no clock

* `buildSitemaps()` sorts entries by URL and takes `lastmod` from each record's own `modifiedAt`, so the same store
  always emits the same bytes. `tests/m10-sitemaps-robots.test.mjs` compares the output **byte-for-byte** with
  `tests/fixtures/m10/sitemap-urlset.xml`, including whitespace and element order.
* Exclusions are reported with a reason, never silently dropped: `noindex`, `status_<x>`, `canonicalised_elsewhere`,
  `duplicate`, `no_url`, `no_base_url`.
* Above `maxUrls` (protocol limit 50 000) a `<sitemapindex>` is emitted with `sitemap-1.xml`, `sitemap-2.xml`, …;
  `index: 'always' | 'never'` forces the choice; an unknown part answers **404**, not an empty sitemap.
* An empty store produces a valid, empty `<urlset>`.
* **Image extension:** emitted only from data that exists (`og.image` on the record). Records without it get no
  `<image:image>` block — nothing is guessed from body HTML.
* **News and video extensions: unsupported.** The record model has no publication date and no video metadata, so
  emitting either would mean inventing values. The suite pins that absence.
* **robots.txt:** per-website settings (canonical object or the shorthand `{userAgent, disallow[], allow[], sitemap}`),
  served with the right content type and cache behaviour.

## 4. External acceptance — BLOCKED

No Google Cloud project, service-account key, API key or IndexNow key exists in this environment, so **no real provider
call was made**. The blocked states are the ones the code returns, and they are asserted: `needs_credentials` with the
exact `missing` list.

Unblocking requires exactly the variables listed in `docs/EXTERNAL-CREDENTIALS.md` §2–§4:

```
YOUST_GSC_SERVICE_ACCOUNT      (+ the property selected, + the service account added as a GSC user)
YOUST_PSI_API_KEY              (PageSpeed Insights API + Chrome UX Report API enabled)
YOUST_INDEXNOW_KEY             (+ key file publicly served at /<key>.txt, + host verified by the engine)
YOUST_INTEGRATIONS_KEY         (to store per-website secrets encrypted at rest)
```

Then the four endpoints in `docs/INTEGRATIONS.md` §7 return the provider's real numbers. This document makes **no
claim** about what those numbers are.

## 5. Not accepted

| Claim | Why |
|---|---|
| "Search Console is connected" | no credential; only `needs_credentials` was ever returned |
| "Core Web Vitals field data is available" | depends on the CrUX call, which never ran |
| "IndexNow submissions are accepted by Bing" | no key, no verified host, no submission |
| news/video sitemaps, sitemap-index beyond the fixture | news/video unsupported by the record model; index mode is fixture-tested (26 checks), not load-tested |
| per-website secret storage in production | encrypted-at-rest is verified; no production key management exists (`YOUST_INTEGRATIONS_KEY` is a process env var) |
