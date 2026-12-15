# M9 ACCEPTANCE — multi-site central management

> Branch `m7-parity` · base commit `75dac9d` · worktree `E:/tmp/wt-s19cd`, Node **v24.14.0**.
> Code: `packages/youst-core/src/lib/multisite.mjs` (limits, inventory, bulk) + `server/admin.mjs`
> (the `/admin` surface) · suite `tests/m9-multisite.test.mjs` · doc `docs/MULTISITE.md`.
>
> **Status:** implemented and **verified in this worktree** against a real server, two organizations and three
> websites. Not blocked by anything external — it needs no provider, no credential and no paid account.

## 1. Executed evidence

```
$ node tests/m9-multisite.test.mjs
…
ALL 20 MULTISITE CHECKS PASSED
```

The suite boots the real server (`server/m2.mjs`) on a temporary data directory, seeds two organizations with three
websites and pages that carry stored analyses, then recomputes every expected average and issue count **from the seed it
wrote** — a wrong aggregate cannot pass by being internally consistent.

## 2. What the 20 checks cover

| Area | Assertion |
|---|---|
| Admin shell | served with local assets only; no third-party reference (no CDN, no external font, no analytics) |
| Dashboard API | refuses an anonymous caller; requires the session CSRF token for writes |
| Inventory | lists only the caller's organization; search matches name and URL without leaking another tenant |
| Status filter | selects on the **derived** status; an unknown status matches nothing (not "everything") |
| Pagination | clamps the limit and reports the window it actually served |
| Per-site detail | settings + health by assessment + revision count, computed from stored records |
| Cross-tenant | a website of another organization answers `404`, byte-indistinguishable from an unknown id, no name leak |
| Path independence | the same `/about/` path on two websites resolves to different metadata |
| Bulk analysis | bounded, **resumable** (`2 → 2 → 1`, then `done`), runs the existing independent engine |
| Cursor scope | a cursor minted for one website is refused on another |
| Tenant safety of bulk | a bulk run never touches another tenant's pages |
| Missing content | a page with no stored content is **skipped with a reason**, never scored |
| Staleness | a stale analysis is counted as stale and the site status follows it |
| Empty site | reports zeros rather than invented numbers |
| Unknown route/method | `404` without internals |

## 3. Boundaries that are real (and stay 🟡)

* **No cross-tenant "compare" screen**; the dashboard is per-organization, which is the isolation boundary.
* **Bulk runs are bounded per request.** There is no queue, no scheduler and no background worker for a site-wide
  rebuild — row 47 (workers) and row 49 (multi-site dashboard) are 🟡 in `docs/PARITY.md` for exactly this reason.
* **A second real org at HTTP level** exists in this suite (two organizations, `youst_runtime`); the older
  `tests/m6-row18.test.mjs` still records "cross-tenant with a second real org" as NOT VERIFIED **for its own JSON
  store**, because that suite has no second-tenant provisioning path. Both statements are kept as measured.
* **Limits catalogue** (`docs/MULTISITE.md` §6) is documentation of enforced limits; it is not an entitlement system.

## 4. Not accepted

| Claim | Why |
|---|---|
| "one dashboard for N hundred sites" | no scale run was executed here; the suite uses 3 websites |
| "scheduled re-analysis" | no scheduler exists |
| "cross-site content comparison" | not implemented |
| multi-instance dashboard consistency | multi-instance is **disabled** by configuration (`docs/REMAINING_TASKS.md`) |
