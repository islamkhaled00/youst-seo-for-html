# Integrations (M10): Search Console, PageSpeed/CrUX, IndexNow, sitemaps, robots.txt

This document describes, and bounds, what `packages/rankmadar-integrations` does. It is written to be
useful to someone who has to *believe* the numbers: every provider answer is one of four typed
states, and a state that is not `ok` never carries a metric.

| Area | Status | Where |
|---|---|---|
| Google Search Console (properties, clicks/impressions/ctr/position, query + page reports, date range) | implemented, transport-injected, offline-tested | `packages/rankmadar-integrations/src/gsc.mjs` |
| PageSpeed Insights (lab) | implemented, offline-tested | `src/psi.mjs` |
| Chrome UX Report (field / Core Web Vitals) | implemented, offline-tested | `src/psi.mjs` |
| IndexNow (key generation, key-file verification, submission, retries, audit) | implemented, offline-tested | `src/indexnow.mjs` |
| OAuth/secret storage per tenant + website | implemented (AES-256-GCM, reusing the project's existing scheme) | `src/vault.mjs` |
| Sitemap index + urlset from stored pages | implemented, deterministic | `src/sitemaps.mjs` |
| Sitemap image extension | implemented **only** from stored `og.image` | `src/sitemaps.mjs` |
| Sitemap news / video extensions | **not implementable today** — see below | — |
| robots.txt generation + validation | implemented, deterministic | `src/robots.mjs` |
| Opportunity reports over stored GSC data | implemented | `packages/rankmadar-core/src/lib/opportunities.mjs` |
| HTTP routes (public + authenticated) | implemented | `server/integrations.mjs`, registered in `server/m2.mjs` |
| **Real calls to Google / IndexNow** | **BLOCKED in this environment** — no credentials exist | see "External acceptance" |

Tests:

```
node tests/m10-integrations.test.mjs      # 41 checks, no network
node tests/m10-sitemaps-robots.test.mjs   # 26 checks, writes real files through the HTTP server
```

`tests/m10-integrations.test.mjs` replaces `globalThis.fetch` with a function that throws before any
module loads, so an accidental network call fails instead of quietly succeeding on a machine that
happens to hold credentials.

---

## 1. Typed states — the contract that prevents invented numbers

Every provider entry point returns exactly one of:

| state | meaning | payload |
|---|---|---|
| `ok` | the provider answered, or a cached answer inside its TTL was served | `value` holds the data; `cached: true` when it came from cache |
| `needs_credentials` | no usable credential for this tenant+website, or the provider rejected it | `value: null`, `missing: ['…']`, `detail` |
| `rate_limited` | quota/429 | `value: null`, `retryAfterMs`, `lastKnown` (a previous real answer, labelled `stale`) |
| `unavailable` | 5xx, network failure, no field data, invalid request, missing configuration | `value: null`, `reason` (stable code), `detail` |

Rules the code enforces (and the suite asserts):

* a non-`ok` state has `value: null` and no metric fields — `fabricatedNumbers(result)` returns the
  offending keys and the tests require it to be empty;
* an empty Search Console property returns `rows: []` *inside* an `ok` state — never `needs_credentials`;
* missing CrUX data for a URL/origin is `unavailable('no_field_data')`, not a zero LCP;
* PSI answering `200` without a `lighthouseResult` is `unavailable('lighthouse_error')`, not a score;
* `lastKnown` is only ever attached to `rate_limited`, never merged into `value`.

Input mistakes (a malformed date, an unknown `strategy`, a URL that does not belong to the host) are
also returned as states (`unavailable('invalid_request')` / `invalid_property`), so a caller has one
shape to handle everywhere.

---

## 2. Configuring the providers (exact env/config)

Nothing is enabled by default. A website with no configuration answers `needs_credentials` — the UI
must show "connect Search Console", never a zero-filled report.

### 2.1 Google Search Console

What you need once:

1. Google Cloud project → enable **Google Search Console API**.
2. Create a **service account** and download its JSON key.
3. Search Console → *Settings → Users and permissions* → add the service-account e-mail
   (Restricted/Full read is enough).
4. Configure one of:

| Variable | Value |
|---|---|
| `RANKMADAR_GSC_SERVICE_ACCOUNT` | path to the JSON key **or** the JSON itself |
| `GOOGLE_APPLICATION_CREDENTIALS` | path to the JSON key (fallback) |
| `RANKMADAR_GSC_CLIENT_EMAIL` + `RANKMADAR_GSC_PRIVATE_KEY` | the two fields, PEM with `\n` escapes allowed |

Or store it per website in the vault (`kind: gsc_service_account`) through
`PUT /api/v1/integrations/…` (see §6) — the env form is a process-wide default, the vault form is
per tenant+website.

The property is **not guessed**. Either the service account's default property is selected
explicitly (`POST /api/v1/integrations/search-console/property`), or the call answers
`needs_credentials` with `missing: ['gsc_property']`. Accepted forms:

* `sc-domain:example.com` → lower-cased, no trailing slash;
* `https://example.com/` → exact URL-prefix property, trailing slash **added** when the path is empty
  (that is the only normalisation Google itself accepts). `https://example.com` is not a property.

Data lag: Search Console's last 2–3 days are incomplete, so the default range ends **3 days before
the clock** (`GSC.DATA_LAG_DAYS`) and covers 28 days.

### 2.2 PageSpeed Insights + Chrome UX Report (one key)

| Variable | Value |
|---|---|
| `RANKMADAR_PSI_API_KEY` | a Google Cloud API key with **PageSpeed Insights API** and **Chrome UX Report API** enabled |
| `PSI_API_KEY` / `GOOGLE_API_KEY` | accepted fallbacks |

The key has no per-account scope, so it may also be stored per website in the vault
(`kind: psi_api_key`). Both APIs share the quota; requests are cached (see §3), which is the real
mitigation.

### 2.3 IndexNow

| Variable | Value |
|---|---|
| `RANKMADAR_INDEXNOW_KEY` | 8–128 chars of `[A-Za-z0-9-]`; generate with `POST /api/v1/integrations/indexnow/key` |
| key file | must be served publicly at `https://<host>/<key>.txt`, containing the key as its only content |

`server/integrations.mjs` serves that file at `GET /<key>.txt` **only when the key matches** the
configured one (404 otherwise). That is what makes the loop closable without a second deployment.

Submitting is a notification, not an index: a `200` from IndexNow means the URL list was accepted.
**Submission does not guarantee indexing.** The code repeats this in the result (`note`) and in every
audit record. Google does not participate in IndexNow; it covers Bing, Yandex, Seznam and Naver.

Retries: 429/5xx/network are retried with exponential backoff (`500 ms`, `1000 ms`, capped at 8 s,
never below the provider's `Retry-After`), up to 3 attempts. Every attempt series produces one audit
record (`at`, `host`, `keyLocation`, `urlCount`, ≤50 URLs, `attempts`, `delaysMs`, `httpStatus`,
`state`). The audit record contains no key material — only its location and length.

---

## 3. Documented TTLs and caching

| Call | TTL | Why |
|---|---|---|
| PSI `runPagespeed` | **12 h** (`PSI_CACHE_TTL_MS`) | one run costs ~10–30 s of Google's capacity; the lab result does not move in minutes |
| CrUX `queryRecord` | **6 h** (`CRUX_CACHE_TTL_MS`) | the dataset is refreshed daily; 6 h bounds staleness without burning quota |
| GSC `searchAnalytics` | **no cache** | the API is cheap per call and the underlying data only changes daily; caching would hide a fresh range request |
| GSC access token | **1 h**, reused until 60 s before expiry (`expires_in` − 60 s) | Google's own token lifetime |
| IndexNow submission | **never cached** | it is a write |

The cache is TTL-based on an injected clock (`createCache({clock})`), so tests advance time instead
of sleeping. A 429 never refreshes the cache and never returns a fabricated row: if a stale entry
exists it is surfaced as `lastKnown` with its `storedAt` and `stale: true`.

---

## 4. Secrets at rest (and what is *not* implemented)

* Scheme: **AES-256-GCM, versioned `vN:` blob** — the same primitives the project already uses for
  MFA seeds (`packages/rankmadar-auth/src/mfa.mjs`, `docs/SECURITY-MATRIX.md` row 26). No second crypto
  scheme was invented.
* Key: `RANKMADAR_INTEGRATIONS_KEY` — base64, exactly 32 bytes. A wrong length is a startup
  configuration error, not a default.
* **No key ⇒ no write.** Storing a provider token unencrypted is refused with `ENOKEY` and the route
  answers `409`; there is no "plaintext for development" switch.
* Scope: every secret is keyed by `secret:<tenantId>:<websiteId>:<kind>`; another tenant cannot read
  it (asserted in the suite).
* Kinds: `gsc_service_account`, `gsc_refresh_token` (reserved, see below), `gsc_access_token`,
  `psi_api_key`, `indexnow_key`.
* Storage ports (the store the project already opened, no new database):

| Store | Where integration data lives |
|---|---|
| JSON (`JsonStore`) | `integrations.vault.json` in the data dir (atomic replace) |
| SQLite (`SqliteStore`) | the existing `meta` key/value table |
| PostgreSQL (`PostgresStore`) | the existing `youst_meta` table under the `integrations:` prefix |
| In-memory | `memoryPort()` — used only when a store exposes none of the above; secrets then do not survive a restart, and that is logged |

Non-secret per-website settings (robots rules, sitemap options, selected GSC property) live on the
same port under `settings:<tenant>:<site|websiteId>:<name>`. They are *not* encrypted and never mixed
with secrets.

**Not implemented, deliberately:**

* no refresh-token (user OAuth consent) flow — service-account JWT only; the `gsc_refresh_token` kind
  is reserved and unused;
* no key rotation UI or scheduled re-encryption (the version prefix makes rotation possible later);
* no HSM/KMS integration; the key is process configuration;
* secrets are never returned by an API response — only a 12-hex fingerprint and timestamps.

---

## 5. Sitemaps and robots.txt

### 5.1 Generation rules (`src/sitemaps.mjs`)

Input: stored page records + the website's `baseUrl`. Output: a `<urlset>` or a `<sitemapindex>` plus
parts. Deterministic: entries are sorted by URL, and `lastmod` comes from each record's own
`modifiedAt` (a record without a parseable `modifiedAt` simply omits `<lastmod>`).

Excluded, each with a reported reason:

| reason | rule |
|---|---|
| `noindex` | `record.robots` contains `noindex` (string, comma/space list, or array) |
| `status_<x>` | `record.status` is set and is not `published` |
| `canonicalised_elsewhere` | `record.canonical` is absolute and belongs to another host |
| `duplicate` | the same absolute URL appears twice |
| `no_url` / `no_base_url` | the record has no URL, or the website has no `baseUrl` |

`buildSitemaps({ maxUrls })` defaults to the protocol limit 50 000 URLs per file; above it a
`<sitemapindex>` is emitted with parts named `sitemap-1.xml`, `sitemap-2.xml`, … (`index: 'auto'`).
`index: 'always' | 'never'` forces the choice. An empty store produces a valid, empty `<urlset>`.

**Image extension — implemented, but only from data that exists.** It is emitted when
`images: true` and the record already stores `og.image` (a string or array; that field is part of the
record model — see `packages/rankmadar-adapters/src/next.mjs`). Records without `og.image` get no
`<image:image>` block; nothing is guessed from the body HTML.

**News and video extensions — not implementable today.** The record has no publication date and no
video metadata (thumbnail, duration, content URL). Emitting either would mean inventing values, so no
builder exists and the suite pins that absence. Adding them requires a data-model change first
(publication date on the record, video object in `schema`).

### 5.2 robots.txt

Settings shape (canonical, also accepted in a shorthand `{userAgent, disallow[], allow[], sitemap}`):

```json
{
  "groups": [
    { "userAgent": ["*"], "rules": [{ "type": "disallow", "path": "/admin/" },
                                    { "type": "allow", "path": "/admin/public/" }], "crawlDelay": 10 },
    { "userAgent": ["Googlebot", "Bingbot"], "rules": [{ "type": "disallow", "path": "/search" }] }
  ],
  "sitemaps": ["https://example.com/sitemap.xml"],
  "host": null
}
```

Validation (errors, not silent drops): unknown keys, empty group list, empty/multi-token user-agent,
path not starting with `/`, whitespace/control characters/`#` in a path, an absolute URL as a path,
unknown rule type, negative crawl delay, a relative or duplicated sitemap URL. A `Disallow: /` group
is valid but produces the `BLOCKS_ALL` **warning** the UI must show.

`buildRobotsTxt` **throws** on invalid settings, and the HTTP route answers `500 ROBOTS_INVALID`
rather than serving a file derived from bad rules. A website with no settings gets a safe default
(allow all + `Sitemap: <baseUrl>/sitemap.xml`). Output has no timestamp, so it is byte-stable.

---

## 6. HTTP surface

Public (anonymous, like any crawler-facing file):

| Route | Content |
|---|---|
| `GET /robots.txt` (`?site=<websiteId>`) | `text/plain`, `public, max-age=300` |
| `GET /sitemap.xml` (`?site=<websiteId>`) | `application/xml`, urlset or index, `public, max-age=3600` |
| `GET /sitemap-<n>.xml` | one part of that index |
| `GET /<key>.txt` | the IndexNow key file, only when it matches the configured key |

`/sitemap.xml` answers `503 NOT_CONFIGURED` when the website has no `baseUrl` — a sitemap of relative
URLs would be worse than no sitemap.

Authenticated (deny by default; a session needs the CSRF token for mutations, API keys need the
permission and their website scope):

| Route | Permission |
|---|---|
| `GET /api/v1/integrations/status` | `report.read` |
| `GET /api/v1/integrations/search-console/sites` | `report.read` |
| `GET /api/v1/integrations/search-console/report?dimension=query\|page\|totals\|date` | `report.read` |
| `POST /api/v1/integrations/search-console/property` | `website.manage` |
| `GET /api/v1/integrations/vitals?url=&strategy=mobile\|desktop&scope=page\|origin` | `report.read` |
| `GET /api/v1/integrations/opportunities?dimension=query\|page` | `report.read` |
| `GET /api/v1/integrations/indexnow/verify` | `sitemap.read` |
| `POST /api/v1/integrations/indexnow/submit` | `sitemap.manage` |
| `POST /api/v1/integrations/indexnow/key` | `sitemap.manage` |
| `GET /api/v1/integrations/robots` | `sitemap.read` |
| `PUT /api/v1/integrations/robots` | `sitemap.manage` |
| `GET /api/v1/integrations/sitemap` | `sitemap.read` |

Status codes: `200` when the answer is `ok`, `409` for `needs_credentials` (the caller must connect
something), `503` for `unavailable`/`rate_limited`, `400` for a rejected input, `401`/`403` for auth,
`404` for an unknown website (never `403`, so ids of other tenants do not leak).

These routes are registered in `server/m2.mjs` **before** the JSON API owns the path, so
`/api/v1/integrations/*` never falls through to a generic 404 and `/robots.txt` is not swallowed by
the static site handler.

---

## 7. External acceptance — what is blocked, and exactly what unblocks it

No Google Cloud project, service-account key, API key or IndexNow key exists in this environment, so
**no real provider call was made**. That is by design, not an omission: fabricating a provider
response would have made the whole module useless.

What is verified instead:

* the request contracts (URL, method, encoded property, JSON body, headers, token exchange,
  `Retry-After`, key file shape) — asserted against recorded payloads in `tests/fixtures/m10/`;
* the failure paths (401/403/404/422/429/5xx/network/timeout) — each maps to a typed state;
* caching and backoff — with an injected clock and an injected sleep, so the assertions are exact
  (`[500, 1000]` ms) rather than "roughly".

To run the same code against the real providers, set:

```bash
# Search Console
export RANKMADAR_GSC_SERVICE_ACCOUNT=/path/to/service-account.json   # key added as a Search Console user
# PageSpeed + CrUX (one free API key)
export RANKMADAR_PSI_API_KEY=…
# IndexNow
export RANKMADAR_INDEXNOW_KEY=$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")
# Encrypted storage for the per-website secrets
export RANKMADAR_INTEGRATIONS_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")
```

and then, from a signed-in session or an API key with the right permissions:

```bash
curl -s localhost:4757/api/v1/integrations/status
curl -s "localhost:4757/api/v1/integrations/search-console/report?dimension=query&websiteId=…"
curl -s "localhost:4757/api/v1/integrations/vitals?websiteId=…&url=https://example.com/&strategy=mobile"
curl -s -X POST localhost:4757/api/v1/integrations/indexnow/verify -H 'authorization: Bearer …'
```

Expected result *without* credentials, and what CI asserts: `state: "needs_credentials"`,
`value: null`, `missing: [...]`. With credentials, the same endpoints return the provider's real
numbers — this document makes no claim about what those numbers are.

Known limits that remain after configuration:

* IndexNow acceptance is not indexing, and Google is not an IndexNow participant;
* CrUX has no data for low-traffic pages — `no_field_data` is the normal answer there, not a defect;
* Search Console quotas are per project (2 000 queries/minute/user); the module surfaces 429 with
  `retryAfterMs` rather than retrying quota failures itself;
* the JSON store is single-site, so per-website filtering of sitemap records only applies to stores
  that actually hold several websites (`store.state.sites`);
* the new package is registered in the workspace (`package-lock.json` gained a 12-line link entry);
  `npm ci` was re-checked after the change.
