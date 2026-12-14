# Youst SEO — finish M6/M7 delivery

## Objective
Close the accepted plan's remaining blockers without rebuilding accepted work: independent runtime
across every consumer, content intelligence, the two outstanding M6 gates (PostgreSQL browser, live
cache), then parity audit, acceptance documentation and an independent audit.

## Baseline
- Branch `m7-parity`, HEAD `c56d61e`, all five CI jobs green (run 49383689738).
- Accepted: authentication, tenancy, JSON/SQLite/PostgreSQL stores with revisions, installer and
  plugin SDK, editor, settings/templates, adapters, Rust/WASM engine, keyphrase distribution, the
  keyphrase group, content/metadata/readability assessments, `rust-score` scoring, transport
  hardening, 27/27 keyphrase persistence, 18/18 browser, 25 integration suites.

## Out of scope
New milestones, platform rewrite, second engine, licensing changes, publishing packages, merging to
`main`, moving release tags, multi-instance enablement, M8–M11 implementation.

## Units
| unit | goal | accept |
|---|---|---|
| u2-runtime | independent engine used by public analyzer, API, CLI and SDK; explain the legacy fallback | `node tests/m7-independent-runtime.test.mjs` |
| u4-content-intel | deterministic Arabic/English content intelligence with honest `needs_site` states | `node tests/m7-content-intel.test.mjs` |
| m6-pg-browser | real PostgreSQL-backed browser workflow in CI | `npx playwright test tests/browser/pg-*.spec.mjs` |
| m6-cache | live cache invalidation on save, settings, restore, tenant isolation | `node tests/m6-cache-live.test.mjs` |
| aud | independent audit of the merged result | `audit.md` |

## Rules
Nothing is accepted on a claim: each unit ships the command it ran and its output. No weakened
assertions, no environment switches that hide a failure, no fabricated external evidence.
