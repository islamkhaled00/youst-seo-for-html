# Image SEO (M12): discovery, assessments, local optimisation

This document describes, and bounds, what `packages/rankmadar-images` does, what the page record
actually stores, and what the product refuses to do. It is written for someone who has to *believe*
the numbers on the screen: every byte count on it was read from a file on this server, and every
state comes from one deterministic function.

| Area | Status | Where |
|---|---|---|
| Image discovery from stored records + page files | implemented | `packages/rankmadar-images/src/{extract,discover}.mjs` |
| `images` field on the page record (writable, revisioned) | implemented | `packages/rankmadar-store/src/schema.mjs` |
| Alt quality, duplicates, stuffing, file names, dimensions, weight | implemented, deterministic | `src/assess.mjs` |
| Website-wide audit (totals, filters, sort, per-page references) | implemented | `src/audit.mjs` |
| Local re-encode / convert / resize with measured bytes | implemented **when `sharp` installs** | `src/optimise.mjs` |
| Backup + restore of every optimised file | implemented | `src/optimise.mjs` |
| HTTP routes (audit, bytes, scan, preview, apply, restore) | implemented | `server/images.mjs`, one line in `server/m2.mjs` |
| Dashboard screen + bulk optimisation behind a preview | implemented | `dashboard/src/features/images/**` |
| Editing `alt` text from this screen | **not implemented** — alt is edited in the editor or the site's markup | — |
| Rewriting HTML to point at a converted file | **not implemented** — see §5.4 | — |
| Byte sizes for remote images | **not implementable without fetching them, which this module refuses** | — |

Tests:

```
node tests/m12-images.test.mjs        # 56 checks, none skipped
```

The suite starts the real server (`server/m2.mjs`) on a random port with a throwaway data directory,
encodes its own PNG fixtures (zlib + CRC, so the byte counts are real and stable), registers a
throwaway site directory as the website root, and provisions a second organization to prove the
tenant boundary.

---

## 1. What the data model actually supports

This is the part that decides how much of the module can be true, so it is stated first.

* A page record stores **metadata**, not markup: `url`, `title`, `description`, `canonical`,
  `robots`, `og`, `twitter`, `schema`, `hreflang`, `headings`, `keyphrase`, `states`, … and
  `content`, which the CLI writes as **plain text** (`htmlToText(html)`, see
  `packages/rankmadar-cli/src/index.mjs`).
* Therefore a record written by an older build **does not contain `<img>` markup** and cannot
  yield image attributes on its own. Reporting "0 images" from a record that simply never stored
  them would be the exact class of invented number this product avoids.

Two changes make discovery real, and both are visible in the code:

1. **`images` is now a writable field of the record** (`schema.mjs`: `WRITABLE`, `emptyRecord().images: []`,
   `base-store.mjs → pick()`), so a scan can store the list, a revision records the change, and a
   rollback restores it. `[]` means *not scanned yet*, never "a page without images".
2. **Discovery falls back to the page's own HTML file** under the website's registered `root`
   (`GET /api/v1/websites` keeps `root`; the identity store stores it). A record with `images: []`
   is read from `<root>/<url>/index.html` at audit time, and `POST /api/v1/images/scan` writes the
   same list onto the record so it survives a rebuild.

What the audit reports per page is therefore one of three honest states (`sources`):

| `source` | meaning |
|---|---|
| `record` | the page record stores its `images` list |
| `html` | the page file under the website root was parsed on read |
| `none` | neither exists — with `reason` (`ENOFILE`, `ENOROOT`, …) and no invented zero |

The record shape is deliberately small, JSON-safe and re-assessable:

```json
{ "src": "/img/team-photo.png", "alt": "…", "title": null,
  "width": 640, "height": 480, "role": "img", "decorative": false }
```

`alt` keeps the difference between **absent** (`null`) and **empty** (`""`) — that difference is two
different findings, so the extractor must not collapse it.

---

## 2. Discovery rules

`extract.mjs` reads `<img>`, `<picture><source>`, `og:image`/`og:image:alt` and
`twitter:image`/`twitter:image:alt`, in document order, ignoring `<script>`, `<style>`, `<noscript>`,
`<template>` and comments (a lazy-load fallback inside `<noscript>` is not a second image).

* `alt` absent → `null`; `alt=""` → `''`.
* `role="presentation"` / `role="none"` / `aria-hidden="true"` → `decorative: true`. This is the only
  evidence in markup that an empty alt is correct, and it is the only thing that makes the empty-alt
  check `not-applicable` instead of a problem.
* `data-src` / `data-lazy-src` → reported with `lazy: true` instead of silently dropped.
* A quoted `>` inside an attribute (`alt="a > b"`) does not break the tag walk.

### 2.1 Where an `src` points (`discover.mjs → resolveImageSrc`)

| src | resolution |
|---|---|
| `/img/a.png` | local, `img/a.png` |
| `img/a.png` on `/blog/post/` | local, `blog/post/img/a.png` — relative to the **page**, not the site root |
| `https://<own host>/img/a.png` | local (same origin) |
| `https://cdn.example/a.png` | **remote** — reported, never fetched |
| `data:image/png;base64,…` | inline — `not-applicable` for reference/size |
| `../../../etc/passwd` | **invalid** (`traversal`) — refused, not normalised |
| `javascript:` / `file:` / `blob:` | **invalid** (`refused_scheme:…`) |

Byte size, MIME and intrinsic dimensions come from the local file only: `fs.stat`, a magic-byte
sniff, and a header reader for PNG/JPEG/GIF (`IHDR`, SOF markers, logical screen descriptor).
WebP/AVIF intrinsic sizes are read by sharp during optimisation; the audit reports `null` for them
rather than guessing.

---

## 3. The eleven assessments

Every check returns `{ id, state, message, evidence }`, states are
`ok · problem · unknown · not-applicable`, and an image's severity is the worst rank it carries
(`problem > unknown > ok > not-applicable`). Ten of the ids are per image and one — `decorative` —
is the classification itself.

| id | what it decides | problem when |
|---|---|---|
| `alt_missing` | is there an `alt` attribute | the attribute is absent |
| `alt_empty` | empty alt allowed? | `alt=""` and nothing marks the image decorative |
| `alt_length` | alt usefulness | informative alt `< 10` or `> 160` characters |
| `alt_duplicate` | unique alt across the site | the same normalised alt is used by ≥ 2 images |
| `alt_generic` | placeholder alt | word in the generic list (`image`, `photo`, `صورة`, …), or the alt equals the file name |
| `alt_stuffing` | keyphrase use | the page keyphrase appears ≥ 2× in one alt, or one word ≥ 4× |
| `filename` | descriptive file name | `IMG_2043`, `DSC0001`, all-digits, a hex hash, `100x200`, spaces, < 3 chars |
| `reference` | does the src resolve to a file | traversal, refused scheme, file missing inside the root |
| `dimensions` | layout-shift guard | `width`/`height` absent, or present but not a pixel number |
| `size` | real weight | local bytes > 300 KB (configurable) |
| `decorative` | decorative vs informative | never: `not-applicable` for decorative, `ok` for informative, `unknown` when nothing says which |

Rules that matter for honesty:

* A **decorative** image's empty alt is `not-applicable`, and it is **never counted** as a problem.
  The suite asserts exactly that (`alt_empty` and `decorative` both `not-applicable`, `problems`
  does not contain `alt_empty`).
* A **remote** image is `unknown` for `reference` and `size` with `reason: 'remote_not_fetched'`.
  Its `file` is `null` — it never carries a byte count.
* A page with **no stored keyphrase** gets `unknown` for `alt_stuffing`, not `ok`.
* `not-applicable` is displayed as its own state; it is not a silent pass.

Evidence is structured, so the screen can show it and a test can assert on it:

```json
{ "id": "alt_stuffing", "state": "problem",
  "evidence": { "keyphrase": "مصنع البلاستيك", "count": 3 } }
```

---

## 4. The audit

`buildAudit({ pages, root, baseUrl, filters, sort, limit, offset })` returns rows (one per image
**occurrence**), totals computed over the **whole** set, and `byAssessment` counts per id.

* a row carries its page (`pageId`, `pageUrl`, `pageTitle`), its own alt/dimensions, the real file
  (`bytes`, `format`, intrinsic `width`/`height`) and `references` — the **other pages** that
  reference the same file, which is what the `confirmShared` refusal and the "also referenced by"
  panel are built from;
* totals never shrink with a filter (`totals.images` is the site; `totals.filtered` is the window);
* sort is `severity | size | src | page | alt`, deterministic, with a tie-break so two calls agree;
* filters: `severity`, `check` + `state`, `format`, `alt` (`missing|empty|duplicate|generic`),
  `oversized=1`, `page`, `q`.

---

## 5. Local optimisation

### 5.1 sharp is optional, and the numbers depend on it

`sharp` is an **optionalDependency** of `@rankmadar/images`. It installed cleanly here
(Windows, Node 24): `sharp 0.35.6`, `libvips 8.18.8`, prebuilt binaries, ~3 s.

* installed → `capability.canOptimise: true`, and every plan is a real encode;
* missing → `capability` answers `canOptimise: false` with the reason **and four recommendations**
  (re-encode JPEG at 78–82, serve WebP/AVIF with a fallback, resize to the rendered size, upload at
  2× the rendered width at most), every plan is refused with `ESHARP_MISSING`, and the screen shows
  recommendations instead of numbers.

Measured in `tests/m12-images.test.mjs` on real PNG fixtures (the test prints these):

| case | before | after | saved |
|---|---|---|---|
| PNG 640×480 → WebP q80 | 922 428 B | 207 728 B | 77.5 % |
| same, resized to 320 wide | 922 428 B | 36 232 B | 96.1 % |
| uncompressed PNG (in place, PNG q70) | 360 413 B | 205 616 B | 42.9 % |
| PNG that would grow (120 303 → 120 492) | refused `ENOGAIN` | — | — |
| thumbnail 64 px (served by `/images/file?w=64`) | 922 428 B | 278 B | 99.9 % |

### 5.2 The refusals

| code | when |
|---|---|
| `ECONFIRM` | `apply` (or `scan`, `restore`) without `confirm: true` |
| `ESHARED` | the file is referenced by another page, without `confirmShared: true` |
| `ENOGAIN` | the re-encoded bytes are **not smaller** — nothing is written |
| `ETARGETEXISTS` | a different file already exists at the target, without `overwrite: true` |
| `ETOOLARGE` / `EPIXELS` | source over the byte limit / decoded pixels over the limit (checked from the header **before** decoding) |
| `EMIME` / `ESVGRECODE` | the signature is not a raster image / an SVG is never re-encoded |
| `ETRAVERSAL` / `EABS` / `ENULL` / `ESYMLINK` | the path leaves the root, is absolute, has a NUL byte, or is a symlink out |
| `EFORMAT` | output format outside `webp|avif|jpeg|png` |
| `ECONFLICT` | the source changed between plan and apply (sha256) |
| `EVERIFY` | the written bytes do not match the plan — the original is restored |

### 5.3 Backup and restore

`apply` writes the original to `<dataDir>/backups/images/<id>/original.bin` plus a `manifest.json`
(relative src, root, sizes, sha256) **before** writing, then writes atomically (temp file + fsync +
`rename` in the same directory), then reads the target back and compares size and sha256.

`restore` re-resolves the manifest's `src` **inside the current root** (never trusting the stored
absolute path), refuses if the website root changed (`EROOTCHANGED`), verifies the backup against
its own sha256 (`EBACKUPCORRUPT`), writes atomically, and verifies the restored bytes. The suite
asserts the restored file is **byte-identical** to the original.

Backups live under the data directory, never inside the website root — a backup next to a served
asset would be published with the site.

### 5.4 A conversion does not rewrite your markup

A same-format re-encode replaces the file in place (`htmlUpdateRequired: false`). A **conversion**
(PNG → WebP/AVIF) writes a **new** file and reports `htmlUpdateRequired: true` with the sentence
"the HTML still references the old src". This module has no HTML writer, so it says so instead of
implying a change nobody made. The screen repeats that note above the confirm button.

---

## 6. Security

| guarantee | implementation |
|---|---|
| Path containment | `resolveInsideRoot`: decode → reject `..`/`.`/absolute/drive/UNC/NUL/control chars → lexical containment → `realpath` containment (a symlink or a Windows directory junction that leaves the root is `ESYMLINK`; the suite creates a real junction and proves the file is readable outside while the route refuses it) |
| Type is the signature, not the extension | `sniffImage` (JPEG/PNG/GIF/WebP/AVIF/BMP/TIFF/SVG) decides the content type and refuses anything else with `EMIME` |
| Size and pixel caps | 8 MB source, 40 MP decoded (header check first, then `sharp({ limitInputPixels })`) |
| SSRF | **no HTTP client exists in the package.** The suite greps every source file for `fetch(`, `node:http(s)`, `axios`, `undici` and requires none. A remote `<img src>` is a reported state, and `/images/file` answers `ESSRF` for a foreign origin |
| Traversal on every route | `src=../../etc/passwd`, `%2e%2e%2f…`, drive letters, UNC and symlinks are refused with typed codes — the suite asserts the HTTP status too |
| Safe file names | `isSafeFileName` refuses dot-files, reserved Windows names, control and shell characters, trailing dot/space |
| Controlled concurrency | `createLimiter(4)` bounds decodes and thumbnail generation; the suite proves peak concurrency ≤ 2 for a limiter of size 2 and that a thrown task still settles |
| CSRF | cookie-authenticated mutations require `x-csrf-token` (same contract as the JSON API) |
| Tenant isolation | every route resolves the website through the identity store and requires a membership in that website's organization; an API key is pinned to its own website/org; a foreign website answers **404**, never 403 (no existence probe). Proven over HTTP with a second organization and its own user |
| Permissions | reads `metadata.read` (+ `metadata.edit` for scan/apply/restore); a `viewer` can read the audit and is refused the scan (403) |
| SVG | served with `content-security-policy: default-src 'none'; …; sandbox` and refused by the optimiser |

---

## 7. HTTP API

Registered in `server/m2.mjs` with one dispatch line, ahead of the JSON API (like M10):

```js
if (images.owns(url.pathname)) return images.handle(req, res);
```

| method | path | permission |
|---|---|---|
| GET | `/api/v1/images?websiteId=…` | `metadata.read` |
| GET | `/api/v1/images/file?websiteId=…&src=…&w=…` | `metadata.read` |
| GET | `/api/v1/images/capability` | authenticated |
| GET | `/api/v1/images/backups?websiteId=…` | `metadata.read` |
| POST | `/api/v1/images/scan?websiteId=…` (`confirm: true`) | `metadata.edit` |
| POST | `/api/v1/images/optimise?websiteId=…` (preview) | `metadata.read` |
| POST | `/api/v1/images/optimise/apply?websiteId=…` (`confirm: true`) | `metadata.edit` |
| POST | `/api/v1/images/restore?websiteId=…` (`confirm: true`) | `metadata.edit` |

`GET /api/v1/images` answers the audit: `totals`, `rows`, `byAssessment`, `assessmentIds`,
`pages` (with `source`/`reason`), `sources`, `root`, `capability`, `limitations`, `generatedAt`.
The preview deliberately drops the encoded buffer: it returns numbers, not a download.

---

## 8. The screen

`dashboard/src/features/images` (route `/images`, AR/EN, feature-local copy):

* six stat cards (images, files, total weight, images with problems, over budget, decorative);
* the sharp banner: version when present, reason + recommendations when absent;
* a scan banner when no page stores an image list yet;
* filters (search, severity, check, alt, format) and a deterministic sort (worst/largest/name/page);
* a table with a **real thumbnail** served by `/api/v1/images/file?w=48`, the page link, the alt
  state, declared vs intrinsic dimensions, real weight, and the check badges;
* an expanded row with every check (id, state, evidence), the other pages referencing the file, and
  an "optimise this image" action;
* bulk selection → **preview dialog** (format/quality/max width, measured before/after per file,
  typed refusals, a `confirmShared` checkbox when the file is shared) → explicit **Apply** which
  writes with a backup; the restored/served bytes are re-read afterwards;
* a backups dialog listing what the server holds, with a two-step restore.

Screenshots: `docs/ui-evidence/images/`.

---

## 9. What this does not do

* **It does not edit `alt` text.** The alt is fixed in the editor or the site's markup, then
  re-scanned. There is no alt editor here, and no invented "suggested alt".
* **It does not rewrite HTML after a conversion.** See §5.4.
* **It does not fetch remote images.** Byte sizes for images on another host stay `unknown`.
* **It does not optimise SVG** (a document, not a bitmap) and does not convert GIF (animation loss
  would be silent).
* **It is not a CDN or a `<picture>` generator.** It measures and re-encodes files on this server.
* **PostgreSQL stores the same `images` JSON on the record**; there is no separate image table, so
  an audit reads page records (tenant-scoped) rather than joining one.
* **The sitemap image extension still reads `og.image` only** (`packages/rankmadar-integrations/src/sitemaps.mjs`).
  A stored `record.images` list would make that extension richer, but that builder belongs to M10 and
  is not edited here.
