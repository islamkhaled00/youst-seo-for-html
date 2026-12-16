# CAPABILITIES — what is implemented, tier by tier

> **What this file is:** a factual inventory of *implemented* capabilities, grouped the way a buyer would group them.
> **What this file is not:** a price list, a licence, an entitlement system, or a promise. There is **no** licence key,
> no plan check, no feature flag and no payment path anywhere in this codebase (verified: `grep` for
> `licenseKey|licence|entitlement|tier` over `packages/`, `server/`, `lib/`, `app/` returns nothing). Nothing here is
> gated at runtime — every capability listed is reachable on every installation. The code is **GPL-3.0**; tiering is a
> packaging decision that has not been made and is not made here.
>
> **Status vocabulary:** ✅ verified (a suite executed for it, cited) · 🟡 partial (implemented with a known gap) ·
> ⛔ externally blocked (code exists, no credential) · ❌ unsupported (not implemented at all).
> Tier names are descriptive labels, not entitlements.

## 0. How to read the tiers

| Tier label | Meaning in this document |
|---|---|
| **Free-equivalent** | the part of the parity surface a Yoast *Free* user would recognise: on-page analysis, fields, schema, sitemap, redirects, editor |
| **Premium-equivalent** | the part of the Yoast *Premium* surface that is actually implemented here: multiple keyphrases + synonyms, keyphrase distribution, content intelligence |
| **Agency** | multi-site operation: one dashboard over many sites, revisions, audit, scoped API keys, per-site sitemaps/integrations |
| **Enterprise** | the platform properties that make it safe for several organizations on one deployment: tenant isolation, RLS, real PostgreSQL, distributed sessions, MFA, hardening |

## 1. Free-equivalent

| Capability | Status | Evidence |
|---|---|---|
| On-page SEO analysis (title, description, intro, subheadings, links, keyphrase density) | ✅ | `node tests/m7-content-assessments.test.mjs` — `ALL 8 CONTENT ASSESSMENT CHECKS PASSED` (parity row 1) |
| Readability analysis with Arabic-aware boundaries | ✅ | same suite; parity row 2 |
| Overall score + good/ok/bad verdict per assessment | ✅ | `node tests/m7-distribution-scoring.test.mjs` — 7 checks; parity row 3 |
| Arabic analysis (hamza/taa/yaa/diacritics/prefixes) | ✅ | `node tests/ar.test.mjs` 8/8 · `node tests/m7-content-intel.test.mjs` 43/43; parity row 6 |
| Word count on rendered text, not raw HTML | ✅ | `node tests/measure.test.mjs` 7/7; parity row 7 |
| Title / description / canonical / robots editing | ✅ | `node tests/patch.test.mjs` 29/29 · `node tests/m4-editor-http.test.mjs` 11/11; parity row 8 |
| Open Graph + Twitter Card generation | ✅ | `node tests/m6-adapters.test.mjs` 11/11 · `node tests/m6-next.test.mjs` 8/8; parity row 9 |
| Title/description templates (`%%title%%`, separator, defaults) | ✅ | `node tests/m5-settings.test.mjs` 12/12 · `node tests/m5-apply.test.mjs` 6/6; parity row 12 |
| JSON-LD `@graph` generation | 🟡 | `node tests/schema-bulk.test.mjs` 15 checks — no Product/Event builders; parity row 15 |
| Rich-result required-field validation | ✅ | `node tests/schema-validate.test.mjs` 8/8; parity row 16 |
| Sitemap generation (deterministic, index mode, image extension from stored data) | ✅ | `node tests/m10-sitemaps-robots.test.mjs` — 26 checks, byte-identical fixtures; parity row 19 |
| robots.txt per website | ✅ | same suite (`docs/INTEGRATIONS.md` §5.2) |
| 301 redirect rules (plain + regex) | ✅ | `node tests/features.test.mjs` 10/10; parity row 25 |
| Orphaned-content detection | ✅ | `node tests/features.test.mjs`; parity row 29 |
| Works on static HTML / SSG / SSR / ISR | ✅ | `node tests/m6-next.test.mjs` 8/8 · `m6-express` 6/6 · `accept:m1` 16/16 · `m6-isr` 8/8; rows 37/38 |
| Embedded editor (live analysis, SERP/social preview, AR/EN, RTL, save, revisions, restore, 409) | ✅ / 🟡 | `m4-editor-http` 11/11 + `npx playwright test` 18 passed; the *preview* screens themselves are 🟡 (rows 10/11 — implemented, no automated test) |
| Persistent storage that survives a rebuild (JSON/SQLite/PostgreSQL) | ✅ | `packages/rankmadar-store/test/store.test.mjs` 20/20; row 41 |
| One-command installer + plugin SDK (hooks, veto) | ✅ | `m6-installer` 8/8 · `m6-installer-lifecycle` 7/7 · `m3-plugin-sdk` 10/10; row 62 |
| REST API v1 (documented, versioned, ETag, request id, unified errors) | ✅ | `node tests/m2-api-contract.test.mjs` — `3 CHECKS PASSED · routes 53 · documented 53`; row 46 |

## 2. Premium-equivalent

| Capability | Status | Evidence |
|---|---|---|
| Multiple keyphrases per page, with synonyms and related keyphrases | ✅ | `m7-keyphrase-group` 9/9 · `m7-keyphrase-persistence` 18/18 (CI `real postgres`) · browser 18/18; row 4 |
| Keyphrase **distribution** across the text (the feature the API reports under `feature`/`premium`) | ✅ | Rust→wasm `score.rs`; `m7-distribution-scoring` 7/7 · `m7-distribution-http` 6/6 · `m7-distribution-integration` 6/6 |
| Content intelligence: sentence/term/n-gram/topic extraction (AR + EN) | 🟡 | `m7-content-intel` 43/43 — **library only, no UI or API consumer**; row 61 |
| Internal-link suggestions | 🟡 | `link-suggest` + `features` suite; no automated ranking test; row 27 |
| Social preview / SERP preview panels | 🟡 | rendered in `app/rankmadar.html`; no automated assertion; rows 10/11 |
| Breadcrumbs + hreflang | 🟡 | `schema.js` BreadcrumbList and adapter `alternates`; no dedicated suite; rows 14/13 |
| Cornerstone content, AI internal linking, competitor content comparison, visual schema-block editor | ❌ | not implemented (rows M11-30/31/5/17 in `docs/PARITY.md`) |

## 3. Agency

| Capability | Status | Evidence |
|---|---|---|
| One dashboard over multiple websites (inventory, search, status filter, pagination, per-site health) | ✅ | `node tests/m9-multisite.test.mjs` — `ALL 20 MULTISITE CHECKS PASSED` |
| Bounded, resumable bulk analysis with per-site cursors | ✅ | same suite (`2 → 2 → 1 → done`, cursor refused across sites) |
| Revisions + one-click rollback + hash-chained audit log | ✅ | `m4-editor-http` 11/11 · `m2-auth` 18/18 (chain verified) · `m2-security` (row 20) |
| Scoped API keys (permission, website scope, IP allow-list, expiry, revoke, rotate) | ✅ | `m2-auth` 18/18 · `m2-security` (key rows); row 54 |
| Per-website settings and content-type templates | ✅ | `m5-settings` 12/12 · `m5-apply-pg` (two sites, independent) |
| Per-site sitemap settings (index mode, maxUrls, images) | ✅ | `m10-sitemaps-robots` 26 checks |
| Google Search Console / PSI / CrUX / IndexNow per website | ⛔ | contracts verified offline (`m10-integrations` 41 checks); **no credential exists**, so no live number was ever fetched (`docs/EXTERNAL-CREDENTIALS.md`) |
| Report export | 🟡 | JSON files under `reports/`; no styled PDF/CSV export; row 36 |
| GitHub App → analysed PR on a client repository | ⛔ | offline-verified `m8-github-app` 41 checks; live installation **BLOCKED** (`docs/M8-ACCEPTANCE.md` §4) |
| White-label / client-facing portal | ❌ | not implemented |

## 4. Enterprise

| Capability | Status | Evidence |
|---|---|---|
| Tenant isolation (foreign resource = `404`, indistinguishable from unknown) | ✅ | `m2-security` 26/26 · `m9-multisite` cross-org 404 · `m6-row18` 10/10 |
| RBAC: 6 roles, 30 permission ids, deny-by-default over 53 routes | ✅ | `m6-row18` 10/10 · `m2-api-contract` (`routes 53 · documented 53`) |
| Real PostgreSQL adapter + row-level security under a restricted runtime role | ✅ in CI / 🟡 here | CI `real postgres` job (39 steps, `success` in run 49562102560); not runnable in this worktree (no local server) — row 56 stays 🟡 |
| Distributed sessions, API keys, lockout and single-use tokens across two servers | ✅ in CI | `m2-two-server` 10/10 · `m2-resilience` 7/7 · CI job `real postgres` steps 20/21 `success` |
| MFA (TOTP + recovery codes), encrypted secrets, replay protection | ✅ | `m2-mfa-http` 10/10 · `verify-mfa` 11/11 (CI) |
| Rate limiting, CSRF, CORS, security headers, production fail-closed config | ✅ | `m2-security` 26/26 (rows 5/6/16/17/19/23) |
| SSRF-safe fetch (blocks loopback/private/link-local, re-checks after DNS) | ✅ | `tests/ssrf.test.mjs` 10/10 |
| Readiness/health separation (503 when the DB is gone, 200 while healthy) | ✅ in CI | `m2-resilience` 2.4a/2.4b · CI `real postgres` step 20 `success` |
| Audit chain with anchored head (`SECURITY DEFINER`), tamper detection | ✅ | `m2-auth` (chain) · CI step *audit chain head* `success` |
| Supply chain artifacts (audit gate, secret scan, CycloneDX SBOM, SHA-256 manifests) | ✅ | `node tests/m11-security-artifacts.test.mjs` — 19 checks; `docs/M11-ACCEPTANCE.md` |
| Signed releases | ❌ | **PENDING** — no key, no signing step (`docs/M11-ACCEPTANCE.md` §6) |
| SSO / SAML / SCIM, audit-log export to a SIEM, per-tenant billing | ❌ | not implemented |
| Multi-region / multi-instance cache coherence | ❌ | multi-instance is disabled by configuration until WP-D acceptance |

## 5. Everything not claimed

| Not implemented or not verified | Consequence |
|---|---|
| Live provider calls (GSC, PSI, CrUX, IndexNow) | the products of those integrations are marketed only as "needs credentials" until the acceptance in `docs/EXTERNAL-CREDENTIALS.md` is executed |
| WordPress runtime | fixtures + `php -l` only — no WP runtime in any environment used here |
| `jobs`, `redirects`, `sitemaps`, `reports` API stubs | four routes still answer `501` and are classified as unimplemented by `tests/m6-row18.test.mjs` |
| Full Yoast parity | 18 of 55 in-scope rows are 🟡 partial, 4 unverified (`docs/M7-ACCEPTANCE.md` §2) |
| Licensing / entitlement / payment | **nothing exists**; this document must not be read as a price or a promise |
