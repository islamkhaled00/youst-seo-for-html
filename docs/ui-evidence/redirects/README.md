# Redirects — what the product implements, and what this screen refuses to invent

Session UI-F2 · branch `hermes/uif2-redirects-brand` · screen at `/admin/app/redirects`
(`dashboard/src/features/redirects/**`, `dashboard/src/routes/_authenticated/redirects.tsx`).

Every number and string below was read from the running product on `127.0.0.1:4291`, started from
this branch against a copy of the demo data (`E:/tmp/wt-f2-data`):

```
cd E:/tmp/wt-f2
YOUST_PORT=4291 YOUST_HOST=127.0.0.1 YOUST_DATA='E:/tmp/wt-f2-data' \
YOUST_STORAGE=json YOUST_IDENTITY=json node server/m2.mjs
```

## 1. The capability as it actually exists

| Where | What it does | Reachable from this dashboard? |
|---|---|---|
| `server/serve.mjs:357–400, 511, 649–663` | The **single-site plugin server** has a working redirect manager over the site's `_redirects` file: `GET /__youst/api/redirects` returns `{file, rules[], problems[], notFound[]}` (404 log from `youst-data/404.json`); `POST` appends a rule, refusing a source that does not start with `/` (422), a duplicate source (409), a self-redirect, a loop and a chain longer than three (422), and copies `_redirects.bak` before writing. | **No.** That server belongs to the single-site install surface. It is not mounted on the multi-site API. |
| `packages/youst-store/src/base-store.mjs:591 redirectSuggestions()` (+ `obsolete()` at 578) | Derives suggested redirects (`from`, `to`, `pageId`, reason `page-moved` / `slug-similarity`) from the stored URLs a fresh build no longer contains. | **No.** Only `youst pages` (`packages/youst-cli/src/index.mjs:319–320`) calls it; no HTTP route exposes it. |
| `packages/youst-cli/src/index.mjs:790 remap` | `youst remap --from /old/ --to /new/` moves a page record and records the old URL in `historicalUrls` (the write that this screen reads). | **No.** CLI only. |
| `cli/crawl.mjs:53–79` | `reports/crawl.json` records status codes, redirect chains and broken responses for a crawl of a live origin. | **No.** A crawl artefact, not an editable rule store. |
| `packages/youst-auth/src/permissions.mjs:15` | Permissions `redirect.read` and `redirect.manage` are defined in the identity model. | Partly — the names exist; **no api-v1 route gates on them** (grep finds only the permission table). |

## 2. What the API answers for `/redirects`

`server/api-v1.mjs:1406–1411` registers `GET` and `POST /redirects` as an explicit stub:

```js
for (const [method, p] of [['GET','redirects'],['POST','redirects'], ...]) {
  add(method, p, null, () => ({ status: 501, body: { error: {
    code: 'NOT_IMPLEMENTED', message: 'not available in M2 — tracked for M3+' } } }));
}
```

Live answer on the branch server, with a real session cookie:

```
GET /api/v1/redirects → 501
{"error":{"code":"NOT_IMPLEMENTED","message":"not available in M2 — tracked for M3+"}}
```

It is documented as unsupported in `docs/API.md:39` and classified as unimplemented by
`tests/m6-row18.test.mjs`; `docs/CAPABILITIES.md:98` and `docs/M6-ACCEPTANCE.md:180` say the same.
The stub takes no website id — there is no tenant to authorize against and no store behind it.

## 3. The screen: three cards, no fourth source of truth

| Card | Data | Rule |
|---|---|---|
| **Redirect rules** | The *live* answer of `GET /api/v1/redirects`, verbatim: status, `code`, the server's own message, its `requestId`. | A 501 is returned as a value, not painted as an error, because it is the product's declared answer. If a future server answers 200, the card says so and still renders no rule table — a rule list has to be verified against a store and a write path first. |
| **What the product does implement** | The table in §1, with file and line references. | States where the logic lives and why it is not this API. No endpoint is invented. |
| **What this dashboard would need** | The four capabilities a rule store requires: a tenant-scoped `GET/POST /api/v1/websites/:id/redirects`, a per-website collection (the JSON and SQL stores have none), an apply path plus a change-log entry, and rule validation scoped to a website. | Written as requirements, not as a roadmap promise. |
| **Prior URLs recorded on page records** | `GET /api/v1/websites/:id/links` → `pages[].previousUrls` (the count), then `GET /api/v1/websites/:id/pages/:pid` → `record.historicalUrls` (the values), for at most 24 records. | Real stored values, labelled as *prior URLs, not redirects*: no destination, no status code, no match pattern is shown because the record holds none. Zero rows is a valid, honest answer. |

Reproduction of the real row in the screenshots: the demo pages carry `historicalUrls: []`. To make
the state the product actually produces when a page moves, the **product's own CLI** was used on the
data copy:

```
node -e "import('./packages/youst-cli/src/index.mjs').then(m => m.main(
  ['remap','--from','/about/','--to','/about-us/','--store','E:/tmp/wt-f2-data/seo']))"
→ remapped /about/ → /about-us/ (id kept: 1fc60a8113afdd1f05dbf617)
```

The API then answers what the screen shows (both read live):

```
GET /api/v1/websites/web_iNoEzTBVYD3b/links
→ pages: / =0, /about-us/ =1, /contact/ =0, /products/ =0, /quality/ =0
GET /api/v1/websites/web_iNoEzTBVYD3b/pages/1fc60a8113afdd1f05dbf617
→ url "/about-us/", historicalUrls ["/about/"]
```

## 4. What was deliberately not built

- No redirect endpoint, no `_redirects` writer, no second rule engine in the dashboard.
- No fabricated rows: an empty `historicalUrls` prints an empty state, not a placeholder rule.
- No write control: the screen has no "add redirect" form, because nothing could accept one.
- No client-side destination guessing — `redirectSuggestions()` stays where the product puts it
  (the CLI), and is named as such rather than reimplemented in the browser.

## 5. Evidence (1440 × 900 and 390 × 844, AR/EN, light/dark)

| File | What it shows |
|---|---|
| `redirects-1440-{ar,en}-{light,dark}.png` | The 501 card with the server's code and message, the two capability cards, and the prior-URL inventory with the real `/about-us/ ← /about/` row. |
| `redirects-390-{ar,en}-{light,dark}.png` | The same screen at 390 px: no horizontal overflow (`scrollWidth === clientWidth === 390`), the inventory table scrolls inside its card. |

Measured in the browser, not asserted from CSS: `document.documentElement.scrollWidth/clientWidth`
= `390/390` at 390 px and `1430/1430` at 1440 px (scrollbar), in both languages, on this screen and
on the dashboard and About pages.
