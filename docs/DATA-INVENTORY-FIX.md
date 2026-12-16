# Installation & inventory fixes (Session U3)

Three defects were confirmed on the live demonstration at `E:/rankmadar-demo`
(server `127.0.0.1:4180`, JSON store `E:/rankmadar-demo/data`). This document records the root cause,
the fix, the migration path for data that was already stored wrongly, the new API surface, and the
one thing that is still CI-bound.

Everything here is exercised by `node tests/m11-scan-inventory.test.mjs` (24 checks) plus the
existing store/API/CLI suites. No test in this document is aspirational.

---

## 1. Scanned pages never reached a website inventory

### What was observed

`rankmadar scan` stored every page with `websiteId: "site"`, while the admin and the embedded editor
read pages through `GET /api/v1/websites/:wid/pages`, where `:wid` is a real identity id
(`web_…`). The demo therefore showed an empty inventory for a site it had just scanned, and the
demonstration needed an undocumented `rankmadar import` of a hand-built dump to make the pages appear.

### Root cause

`scan()` (`packages/rankmadar-cli/src/index.mjs`) never resolved a website. It called
`store.put({url, slug, …})` with no `websiteId`, and `BaseStore.put()` filled the gap with the
store's own single-site literal:

```js
// packages/rankmadar-store/src/base-store.mjs (before)
const websiteId = input.websiteId || this.state.site.id;   // state.site.id === 'site'
```

`'site'` is not a website id. Every identity (`IdentityStore.bootstrap`, `createWebsite`) mints
`shortId('web_')`, and `server/api-v1.mjs` compared `(r.websiteId || 'site') === p.wid`, which can
only be true for a website whose id is literally `site`. The page id itself is derived from the
website id (`pageIdFor(websiteId, sourceId)` = `sha1(websiteId|sourceId)[0..24]`), so the wrong
website id also produced page ids that could never match an id the admin had ever seen.

### What changed

1. **`BaseStore.put()` no longer guesses.** `_websiteIdForWrite()`:
   * an explicit `websiteId` wins;
   * otherwise exactly one registered website is used;
   * several registered websites → `EWEBSITEREQUIRED` (never a coin flip);
   * no registry at all → legacy single-site mode (`site`), which the CLI announces on stderr.
2. **A website registry lives in the page store** (`listWebsites`, `getWebsite`, `registerWebsite`,
   `resolveWebsite`). It is filled from the installation's own identity document, from `--website`,
   or by `--create-website` — nothing is invented.
3. **`scan` resolves a website before writing**, in this order:
   1. `--website <id|url|name|slug|root>` (the operator said so);
   2. the folder being scanned, matched against the `root` the identity records;
   3. exactly one registered website;
   4. `--create-website` (creates one from `--name`/`--base`);
   5. nothing → legacy single-site mode on stderr, or a hard error with `--require-website`.
   The identity document is discovered next to the store
   (`<data>/seo` + `<data>/identity/rankmadar-identity.json`, the layout the server creates), or named
   with `--identity`, or suppressed with `--no-identity`.
4. **URL lookups are website-scoped.** `byUrl(url, websiteId)` uses a per-website index
   (`state.siteUrls`) instead of the global one, because `/about/` exists on every site; a global
   lookup let a scan of website B read website A's `canonical`/`sourceId`. `obsolete()` and
   `redirectSuggestions()` take the same optional scope, so a scan of B no longer reports A's pages
   as obsolete.
5. **Canonical base falls back to the registered website** (`settings → registry.baseUrl →
   store.site.baseUrl → --base`). Previously a freshly registered website scanned to
   `canonical: null` on every page, because the JSON store's `site` record was still empty.

### Before / after, with the real ids

Reproduced on a copy of the demo installation (`site` + identity copied from `E:/rankmadar-demo`,
website roots rewritten to the copy). Same HTML files, same commands.

```
$ rankmadar scan --site …/demo-copy/site --store …/demo-copy/data/seo --no-identity
[rankmadar] single-site mode: no website is registered for this store, so pages are stored under the
        legacy id "site" — they will not appear in any website inventory.
website   : site (legacy-single-site)
pages 5 · created 5 · updated 0 · obsolete 0 · redirect suggestions 0

stored websiteIds: ["site"]
pages under web_iNoEzTBVYD3b: 0
```

```
$ rankmadar scan --site …/demo-copy/site --store …/demo-copy/data/seo
website   : web_iNoEzTBVYD3b (root) · identity …\data\identity\rankmadar-identity.json
pages 5 · created 5 · updated 0 · obsolete 0 · redirect suggestions 0
legacy    : 5 page(s) still carry a website id no inventory knows — adopt with:
            rankmadar scan --site "…" --store "…" --website web_iNoEzTBVYD3b --adopt-legacy
```

```
$ rankmadar scan --site …/demo-copy/site --store …/demo-copy/data/seo --adopt-legacy
website   : web_iNoEzTBVYD3b (root) · identity …\rankmadar-identity.json
pages 5 · created 0 · updated 0 · obsolete 0 · redirect suggestions 0
legacy    : 5 page(s) adopted → web_iNoEzTBVYD3b · merged 5 · remaining 0
  f4eb97e873f51847ef9cfe21 → 1fc60a8113afdd1f05dbf617  /about/  (merged)
  ed0ee58380abd41c55619205 → 4f403eadcc8ce1dcf94804f5  /contact/  (merged)
  a0b3d7137702b8c37baf44a4 → 2b22af320e63a36a6905d38f  /  (merged)
  9427fd3ca491f4cf5b8dfc57 → 7d5e78018e3df25feab64c06  /products/  (merged)
  b83a6c5a7e9de7e486fbba25 → 1abd5a10408f50a2804cb3df  /quality/  (merged)

$ node -e "…rankmadar-seo.json…"
after adoption — pages: 5 by websiteId: {"web_iNoEzTBVYD3b":5}
registry: [ 'web_iNoEzTBVYD3b', 'web_eWWLhjFZjoij' ]
/about/ id: 1fc60a8113afdd1f05dbf617   ← the same id the demo's import had produced
```

That last line is the proof that the fix lands on the *canonical* id: the demo's manual import had
`1fc60a8113afdd1f05dbf617` for `/about/`, and `pageIdFor('web_iNoEzTBVYD3b','/about/')` produces
exactly that id — the `rankmadar import` workaround is no longer needed to reach it.

### Migration / adoption path (data already stored under the wrong id)

`store.adoptOrphanPages({ websiteId, from?, dryRun?, orgIds? })`, exposed as
`rankmadar scan --adopt-legacy` and `rankmadar import --adopt-legacy`:

* **Candidates** are pages whose `websiteId` is not claimed by any registered website (the legacy
  `site` id and anything else unknown), or the ids named in `--from site,web_…`.
* **Re-keying** uses `pageIdFor(targetWebsiteId, sourceId||url)` — the id the page would have had if
  it had been scanned correctly.
* **No data loss**: the record moves, its revision history is re-pointed to the new page id
  (`history(newId)` returns the old revisions), and an `adopt` revision records the move.
* **Merge, not duplicate**: if the URL already exists under the target website (the normal case
  after a re-scan), the two records are merged — the target keeps its fields, missing values are
  filled from the legacy row, the version never goes backwards, and both revision sets survive.
  `tests/m11-scan-inventory.test.mjs` asserts the merged page keeps the scanned `contentHash` and
  `canonical` *and* gains the legacy title the scan never writes.
* **Dry run first**: `--dry-run` (or `dryRun: true`) prints the exact `from → to` plan and writes
  nothing.
* **Visibility**: `GET /websites/:wid/pages` reports `legacy: N`, the number of stored pages no
  inventory can show, so an un-adopted store is visible instead of silently wrong.

### Commands

```bash
# first scan of an installation (identity is discovered next to the store)
rankmadar scan --site /srv/site --store /data/seo

# explicit identity / explicit website / create one
rankmadar scan --site /srv/site --store /data/seo --identity /data/identity/rankmadar-identity.json
rankmadar scan --site /srv/site --store /data/seo --website web_iNoEzTBVYD3b
rankmadar scan --site /srv/site --store /data/seo --create-website --name "Nile Plastics" --base https://nile.test

# adopt pages the old build stored under "site"
rankmadar scan --site /srv/site --store /data/seo --adopt-legacy --dry-run
rankmadar scan --site /srv/site --store /data/seo --adopt-legacy

# an importer that used to need a hand-built dump
rankmadar import --file dump.json --store /data/seo --adopt-legacy

# PostgreSQL: adoption must name the organization (row-level security)
rankmadar scan --site /srv/site --store postgres://… --adopt-legacy --org org_-8qPf6L9ZByD

# CI: fail instead of falling back to single-site
rankmadar scan --site /srv/site --store /data/seo --require-website
```

`--no-identity` keeps a genuinely single-site store in legacy mode on purpose; without any of these
flags, a store whose installation has an identity is bound to it automatically.

---

## 2. Page selection at the API level

`GET /api/v1/websites/:wid/pages` — permission `metadata.read`, the query the editor shell uses.

| Param | Meaning |
|---|---|
| `q=` / `search=` | case-insensitive substring over `url`, `title`, `description`, `keyphrase`, `slug` |
| `limit=` | window size; default **50**, ceiling **500**, `0`/missing/garbage → the default (never `LIMIT 0`) |
| `offset=` | window start; past the end is an empty page with the real `total`, not an error |
| `sort=` | `url` (default) · `-url` · `title` · `-title` · `modified` · `-modified` · `version` · `-version` |
| `status=` | exact status (`published`, `draft`, …); `all` or empty disables the filter |
| `stale=` | `true`/`false` — analysis staleness |
| `contentType=` | `page`, `product`, `factory`, … |

Response:

```json
{
  "rows": [{
    "id": "1fc60a8113afdd1f05dbf617", "url": "/about/", "title": "من نحن", "description": "…",
    "keyphrase": "مصنع البلاستيك", "contentType": "page", "status": "published",
    "version": 3, "stale": false, "websiteId": "web_iNoEzTBVYD3b",
    "createdAt": "2026-12-16T12:13:20.616Z", "modifiedAt": "2026-12-16T14:31:32.159Z",
    "analyzedAt": null
  }],
  "total": 340, "limit": 50, "offset": 0, "hasMore": true,
  "q": "بلاستيك", "sort": "url", "websiteId": "web_iNoEzTBVYD3b",
  "legacy": 0,
  "time": { "standard": "ISO-8601", "zone": "UTC" }
}
```

`total` is the match count **before** the window (so a UI can render “1–50 of 340” in one call);
`hasMore` says whether another page exists; `legacy` counts stored pages no inventory can show;
`sort` is echoed back because an unsupported value silently falls back to `url`.

Implementation: `store.selectPages(websiteId, query)` (JSON/SQLite, in-memory) and
`store.selectPagesTenant(orgIds, websiteId, query)` (PostgreSQL, one `count(*)` + one paged
`SELECT` inside the tenant transaction). The route prefers the tenant form when the adapter has it.
`docs/openapi.yaml` already documents this path and its `limit`/`offset`; the additional query
parameters are documented above and in the route's own comment block (that file is owned
elsewhere, so it was not edited).

---

## 3. Dates: locale-neutral ISO-8601 UTC

The Arabic UI rendered Hijri dates. No server-side date formatting exists in this repository
(grep for `toLocaleDateString`/`Intl`/`islamic` finds nothing under `server/`, `packages/`): the
calendar came from a UI formatting a date without an explicit calendar. What the API owes the UI is
a value that carries no calendar at all, and that is now guaranteed:

* every timestamp the API returns is ISO-8601 in UTC with a `Z` suffix —
  `createdAt`, `modifiedAt`, `analyzedAt` on each inventory row, `record.createdAt`/
  `record.modifiedAt`/`record.analysis.at` on the page detail, and `at` on every revision;
* values are **normalised**: an imported `2026-12-16T12:00:00.000+02:00` is returned as
  `2026-12-16T10:00:00.000Z` (same instant, no offset to misinterpret);
* the inventory response names its own standard (`time: { standard: 'ISO-8601', zone: 'UTC' }`) so a
  client never has to guess;
* the same rows never contain localised date text (asserted in the test).

A UI renders Gregorian by formatting the ISO value with an explicit calendar, e.g.
`new Intl.DateTimeFormat('ar-EG', { calendar: 'gregory', dateStyle: 'medium', timeZone: 'UTC' })`.
Display is the editor's half of this work; the API no longer hands out anything calendar-specific.

---

## 4. Credential files: real NTFS ACLs

`chmod 600` is a no-op on NTFS — Node maps it to the readonly attribute at best — so
`ADMIN-CREDENTIALS.txt` and `cookies.txt` stayed readable by `BUILTIN\Users` and
`NT AUTHORITY\Authenticated Users`. The effective permission on Windows is the file's DACL.

`tools/security/win-acl.mjs`:

```bash
node tools/security/win-acl.mjs --file E:/rankmadar-demo/ADMIN-CREDENTIALS.txt            # restrict
node tools/security/win-acl.mjs --verify --file E:/rankmadar-demo/ADMIN-CREDENTIALS.txt   # exit 0 = restricted
node tools/security/win-acl.mjs --json --file …                                       # machine-readable
```

What it does, in this order (order matters — `/inheritance:r` on a file with no explicit ACE leaves
an empty DACL, i.e. a file nobody can read):

```text
icacls <file> /grant:r "<DOMAIN\user>:(F)"     # 1. an explicit ACE for the current user
icacls <file> /inheritance:r                   # 2. stop inheriting from the folder
icacls <file> /remove:g Everyone "BUILTIN\Users" "NT AUTHORITY\Authenticated Users" …
```

and then it **reads the DACL back** and fails if any of these is true: an inherited ACE survives, a
broad principal (Everyone, Users, Authenticated Users, INTERACTIVE, Guests) survives, an unexpected
principal appears, or the current user is not on the ACL. `SYSTEM` and `Administrators` may stay
(they can take ownership of any file anyway; removing them would be theatre).

Real output from this machine (user `DESKTOP-TNN79L8\lenovo`):

```
before: BUILTIN\Administrators(inherited) · NT AUTHORITY\SYSTEM(inherited) ·
        NT AUTHORITY\Authenticated Users(inherited) · BUILTIN\Users(inherited)   → NOT RESTRICTED
after : DESKTOP-TNN79L8\lenovo:F                                                  → RESTRICTED
```

```text
$ icacls 'E:/HermesWorkspace/Temp/acl-test1.txt'
E:/HermesWorkspace/Temp/acl-test1.txt DESKTOP-TNN79L8\lenovo:(F)

Successfully processed 1 files; Failed processing 0 files
```

The test also proves the defect directly: `fs.chmodSync(file, 0o600)` leaves the same four ACEs in
place and verification still fails — the mode bits are not the ACL.

**Limitations, stated rather than hidden**

* Filesystems without ACLs (FAT32/exFAT, some network shares) make `icacls` fail. The module then
  reports `supported: false` and the reason; it never claims a restriction it did not make.
  Credential files belong on NTFS (or on a share where the ACL is enforced by the file server).
* On POSIX the real mechanism is the mode, so `secureFile` applies `0600` there and verification
  checks that group/world bits are clear; NTFS-only concepts do not apply.
* The tool is not yet wired into the installer/server startup: whatever creates the credential file
  must call it (`secureFile(path)` / `node tools/security/win-acl.mjs --file …`). The installer
  package is outside this session's file ownership.

---

## 5. Store parity

| Capability | JSON | SQLite | PostgreSQL |
|---|---|---|---|
| website registry (`listWebsites`, `registerWebsite`, `resolveWebsite`) | `websites` key | `meta.websites` row | `youst_meta` key `websites` |
| `selectPages` (search/sort/paginate) | in-memory index | in-memory index | SQL (`count(*)` + paged `SELECT`, `ILIKE`) |
| `selectPagesTenant` | delegates | delegates | `withTenant` (RLS) |
| `adoptOrphanPages` (re-key + history) | in-memory | in-memory, revisions re-pointed in `_persist` | one tenant transaction |
| `byUrl(url, websiteId)` scoped URL index | yes | yes | yes |
| heading outline `headings: [{level, text}]` | record JSON | record JSON | record JSONB |

Proven in this session: JSON and SQLite, by `node tests/m11-scan-inventory.test.mjs` (including a
SQLite reopen that must still show the adopted page and its `adopt` revision) and by
`packages/rankmadar-store/test/store.test.mjs`.

**PostgreSQL is CI-bound.** No server is reachable in this environment, so the adapter is
implemented but not executed here. Two things to know when a CI job with `RANKMADAR_PG_URL` runs it:

* the registry is stored in the existing `youst_meta` table, deliberately: `youst_pages`,
  `youst_revisions` and `youst_sites` are under RLS with policies derived from `websites.org_id`,
  and `scripts/sql/seo-rls.sql` (not owned by this session) grants privileges table by table. A new
  table would have needed grants and a policy there; a meta row needs neither.
* adoption **requires** an organization (`--org <orgId>`). An unscoped `UPDATE` under RLS matches
  nothing and would look like success, so the adapter throws `ENOTENANT` instead — the test asserts
  exactly that when `RANKMADAR_PG_URL` is set.

---

## 6. Heading outline: the false `h1: bad` finding

### What was observed

The demo reported `{"id":"h1","bad":5,"total":5}` for five pages that each contain exactly one
`<h1>` (`E:/rankmadar-demo/site/index.html:29`, line 25 on the other four). The finding was produced by
our own import path, not by the site.

### Root cause

`scan` stored `url`/`slug`/`contentHash` and nothing else; `import` stored `content` as flattened
text (`htmlToText`). The analyzed text has no way to say "this line is an H1" — `htmlToText` turns
`<h1>Title</h1>` into a line like any other — and no heading list was ever sent to the engine. The
structure assessment therefore counted zero headings (`detail: "0 h1 · 0 headings"`) and reported
`h1: missing` on every page. The engine was right; the input was wrong.

### What changed

* `packages/rankmadar-core/src/lib/headings.mjs` — one place that owns the outline:
  `headingOutline(html)` parses `<h1>…<h6>` from the same region the text comes from (hidden nodes
  and header/nav/footer chrome dropped, tags stripped, entities decoded, document order kept),
  `normaliseHeadings`, `headingLines` (the engine's `'# Title' / '## Sub'` form) and `headingText`.
* The record carries `headings: [{level, text}]` in document order — `emptyRecord`, `WRITABLE`, the
  revision snapshot, and every adapter (JSON, SQLite, PostgreSQL) persist the same shape. An empty
  heading is kept as `{level: n, text: ''}`: it is a defect of the page and `emptyHeadings` counts
  it.
* `rankmadar scan` stores `content` (the visible text) **and** `headings`, so the record is analysable
  without the HTML files — the undocumented `rankmadar import` is no longer needed for that either.
* `rankmadar analyze` extracts the outline from the HTML it is already reading and passes
  `headings`/`headingsText` to `analyzeIndependent`; it also refreshes the record's outline.
* `rankmadar import` derives the outline when the dump kept markup in `content`; a dump of flattened
  text cannot be recovered that way — re-scan the site (`rankmadar scan`).
* `runBulkAnalysis` (the admin dashboard's path) passes the stored outline, and the analysis
  endpoint (`POST /websites/:wid/pages/:pid/analysis`) falls back to it when the editor sends no
  headings — the request still wins, because the editor analyses what is being typed now.
* `headings` joined `ANALYSIS_INPUTS`: refreshing the outline marks the stored analysis stale, so the
  next bulk run re-scores the page. A write that brings its own analysis is never second-guessed.

No scoring rule, threshold or weight was touched, and no raw HTML is injected into `content` — the
outline is stored beside the text and converted to the engine's string form at analysis time.

### Before / after on a copy of the demo site

Same five pages, same page ids (`2b22af320e63a36a6905d38f`, `1fc60a8113afdd1f05dbf617`,
`7d5e78018e3df25feab64c06`, `1abd5a10408f50a2804cb3df`, `4f403eadcc8ce1dcf94804f5`), same files.

```
BEFORE — the demo store as imported (text only, no outline)
  /            id 2b22af320e63a36a6905d38f | headings: [] | h1: missing "0 h1 · 0 headings"
  /about/      id 1fc60a8113afdd1f05dbf617 | headings: [] | h1: missing "0 h1 · 0 headings"
  /products/   id 7d5e78018e3df25feab64c06 | headings: [] | h1: missing "0 h1 · 0 headings"
  /quality/    id 1abd5a10408f50a2804cb3df | headings: [] | h1: missing "0 h1 · 0 headings"
  /contact/    id 4f403eadcc8ce1dcf94804f5 | headings: [] | h1: missing "0 h1 · 0 headings"
  site-wide h1 aggregate: {"id":"h1","bad":5,"ok":0,"good":0,"total":5}

$ rankmadar scan --site …/site --store …/data/seo
SCAN — website web_iNoEzTBVYD3b (root · identity rankmadar-identity.json) · created 5 · updated 0
  /about/      id 1fc60a8113afdd1f05dbf617 | headings: [{"level":1,"text":"من نحن"},{"level":2,"text":"فريق العمل"},…]

BULK — analysed 5 · skipped [] · errors [] · site-wide h1 aggregate: {"id":"h1","bad":0,"ok":0,"good":5,"total":5}

AFTER — the same five pages
  /            id 2b22af320e63a36a6905d38f | h1: good "1 h1 · 3 headings"
  /about/      id 1fc60a8113afdd1f05dbf617 | h1: good "1 h1 · 3 headings"
  /products/   id 7d5e78018e3df25feab64c06 | h1: good "1 h1 · 4 headings"
  /quality/    id 1abd5a10408f50a2804cb3df | h1: good "1 h1 · 4 headings"
  /contact/    id 4f403eadcc8ce1dcf94804f5 | h1: good "1 h1 · 3 headings"
```

`rankmadar analyze` (reading the same HTML) produces the same rows, and a bulk run over the same records
reproduces them from the stored outline.

### Legacy records

A record without an outline is **not** given one by guesswork: it analyses with an empty heading
list, which the engine reports as `h1: missing` — the truth about what is stored — and the fixture
in `tests/m11-scan-inventory.test.mjs` pins that (`0 h1 · 0 headings`, never `# Title` invented from
the record title). Re-scanning the site writes the outline for every page whose markup it can read,
keeps the page id, and marks the now-invalid analysis stale so the next bulk run re-scores it.

## 7. Tests

```bash
node tests/m11-scan-inventory.test.mjs   # 29 checks: inventory, adoption, page selection, ACL, dates,
                                          #            heading outline → analyzer row, SQLite
node packages/rankmadar-store/test/store.test.mjs
node packages/rankmadar-cli/test/cli.test.mjs
npm run test:all
```

The new suite is not yet listed in `package.json` (`test:m11-scan-inventory`) — that file is outside
this session's ownership. Until it is wired in, run it explicitly (the CI inventory test
`tests/m7-ci-inventory.test.mjs` enumerates the documented suites, not every file in `tests/`).
