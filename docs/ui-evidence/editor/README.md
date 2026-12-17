# Editor — rich text pass (UX-E1)

Evidence for the content editor inside the product's own `/editor` surface: the plain `<textarea>`
was replaced by a structured rich text document (H1 field + H2–H6 body, lists, links, images with
alt, tables, quotes, alignment, document direction, undo/redo, HTML source mode, paste
sanitisation) that sends **real structure** to the analysis endpoint and saves through the paths
this build actually supports.

## How these shots were produced

The editor was served by this worktree's `server/m2.mjs` over a **copy** of the demo data
(`E:/youst-demo-ux/data` → `E:/tmp/uxe1/data`, never the demo itself), signed in through the real
`POST /api/v1/auth/login`, and driven by Playwright 1.56 (Chromium) at 1440×950 and 390×844:

```bash
cp -r E:/youst-demo-ux/data E:/tmp/uxe1/data
RANKMADAR_DATA=E:/tmp/uxe1/data RANKMADAR_PORT=4391 node server/m2.mjs
# Playwright: login through the API, then /editor?lang=ar|en[&page=…]
```

| Shot | What it shows |
|---|---|
| `01-ar-richtext-toolbar.png` | The content card: H1 field (separate from the SEO title), toolbar, the article with a bold run, H2, list, quote, table, link and images |
| `02-ar-structure-in-analysis.png` | The same document scored: the `h1`, `images` and `links` rows come from the structure the editor sent (not from a text blob) |
| `03-ar-html-source-mode.png` | Safe HTML source view (the same textarea carries `data-f="content"`) |
| `04-ar-saved-metadata-only.png` | Save: metadata + heading outline are stored, and the notice says the body was **not** written |
| `05-ar-reload-draft-offer.png` | After a reload: the outline comes back from the record, the body is offered as a local draft (never applied silently) |
| `06-ar-revisions.png` | Revision history of the same page |
| `07-ar-conflict-409.png` | A stale save is refused by the API (409) and nothing is written |
| `08-ar-390.png` | Arabic at 390 px — no horizontal overflow |
| `09-en-ltr.png` | English page (`/contact/`, locale `en`): LTR document, English labels |
| `10-en-390.png` | English at 390 px |

## What the analysis request carries

Real body from `POST /api/v1/websites/:wid/pages/:pid/analysis` (trimmed):

```json
{
  "content": "مصنع النيل للبلاستيك\nمصنع النيل للبلاستيك مصنع بلاستيك في مصر ينتج العبوات والحاويات منذ 2004.\n## خطوط الإنتاج\nثلاثة خطوط حقن وضغط، وخط إعادة تدوير يستهلك 400 طن شهريًا.\nحقن العبوات\nبثق الحاويات\n…",
  "headings": ["# مصنع النيل للبلاستيك", "## خطوط الإنتاج"],
  "alts": ["خط إنتاج البلاستيك في المصنع"],
  "anchors": ["تقرير الاستدامة", "صفحة المنتجات"],
  "anchorHosts": ["https://example.org", "/products/"],
  "structure": {
    "direction": "rtl",
    "paragraphs": 9,
    "words": 49,
    "headings": [{ "level": 1, "text": "مصنع النيل للبلاستيك" }, { "level": 2, "text": "خطوط الإنتاج" }],
    "blocks": [
      { "type": "paragraph", "text": "…" },
      { "type": "heading", "level": 2, "text": "خطوط الإنتاج" },
      { "type": "item", "ordered": false, "text": "حقن العبوات" },
      { "type": "quote", "text": "نعيد تدوير كل الفواقد داخل المصنع." },
      { "type": "table", "text": "الخط · الطاقة · حقن 1 · 1200 طن" }
    ],
    "links": [{ "href": "https://example.org/report", "text": "تقرير الاستدامة", "external": true, "host": "https://example.org" }],
    "images": [{ "src": "/assets/factory-line.jpg", "alt": "خط إنتاج البلاستيك في المصنع", "hasAlt": true }]
  }
}
```

`headings`, `alts`, `anchors` and `anchorHosts` are the keys the route already reads
(`server/api-v1.mjs` → `analyzeIndependent` → Rust `content.rs`), so `h1`, `emptyHeadings`,
`images` and `links` describe this document. `content` stays the tokenizer's plain projection (one
line per block) because the Rust engine counts words/sentences on text; `structure` is additive and
ignored by the route.

## Persistence: what this build can and cannot write

| What | Path | Proof |
|---|---|---|
| SEO title, description, keyphrase(s), slug, **heading outline** | `PUT /api/v1/websites/:wid/pages/:pid` with `If-Match` | save → reload keeps the outline; 409 on a stale `If-Match`; rollback restores it (`04`,`05`,`06`,`07`) |
| Page body (markup) | **no route in this build** — the store's `WRITABLE` list has no `content` | the editor says so (`04`: “only metadata and structure were saved”), and keeps the body as a local draft (`05`) |
| Page body to a real file | plugin server `POST /__rankmadar/api/save` (`.bak`, change log), needs `x-rankmadar-token` | exercised against the real plugin server below |

Verified against `server/serve.mjs` on a copy of the demo site (`E:/youst-demo/site`):

```
POST /__rankmadar/api/save without token → 403 {"error":"bad token"}
POST /__rankmadar/api/save with token    → 200 {"written":true,"changes":["body:article"],"backup":"index.html.bak"}
disk: edit present, .bak holds the original region, /api/page returns a changed region
      → the editor's conflict guard (compare loaded region with the live region) refuses to overwrite
```

The editor only offers that write when **one** origin serves both the API and the plugin routes and
the host injects the token (`data-write-token` / `window.__RANKMADAR_WRITE_TOKEN__`). No server in
this repo does both, so on the API origin the card shows the honest capability
(`data-kind="record"`, read-only body) instead of a save button that cannot work.

## Engine limits found (not changed here — outside this session's scope)

- The wasm bridge splits `alts` / `anchors` / `headings` on `\u0001` and **drops empty entries**
  (`rust/…/lib.rs` `split_list`), so an image with a blank `alt` cannot be reported by the
  `images` row and an empty `<h2></h2>` cannot be reported by `emptyHeadings`. The editor still
  counts both in its own meters and warns (`missing alt`).
- `assessContent` reads `content` as text; sending markup would inflate word counts, which is why
  the body travels as text **plus** the structure arrays above.
