# STUDIO-5 — page preview evidence

Screenshots below were taken from the **installed product** at `http://127.0.0.1:4290`
(`E:/youst-demo-ux/app`, dashboard dist replaced with this branch's build), signed in through the
real form, on the `/products/` page (`7d5e78018e3df25feab64c06`, site `web_iNoEzTBVYD3b`).
A unique sentence `جملة المعاينة 2026` was typed into the draft before opening the preview; the
draft was **not** published.

| file | viewport | state |
|---|---|---|
| `preview-ar-1440.png` | 1440×900 | «معاينة الصفحة» open, Arabic UI, page direction LTR (the page is English) |
| `preview-en-1440.png` | 1440×900 | `Page preview` open, English UI |
| `editor-after-ar-1440.png` | 1440×900 | editor after closing the preview, same caret, sentence still present |
| `editor-after-en-1440.png` | 1440×900 | same, English UI |
| `preview-ar-390.png` | 390×844 | «معاينة الصفحة» open, Arabic UI |
| `preview-en-390.png` | 390×844 | `Page preview` open, English UI |
| `editor-after-ar-390.png` | 390×844 | editor after closing the preview |
| `editor-after-en-390.png` | 390×844 | same, English UI |

The preview's iframe is sandboxed with no tokens (`sandbox=""`); the site's own image is fetched
through `GET /api/v1/images/file` in the parent and inlined as a data URL, so the frame paints the
real 600×600 plant-line image without holding credentials of its own.

## The file did not change

`GET /api/v1/pages/7d5e78018e3df25feab64c06/content?file=products/index.html&region=main`
reported, immediately after the screenshots:

```
sha256:2b263f7d46786af375821624885a1f37b892fb860a695e84fb12d18c2ff9be53
```

and the file on disk hashed to the same hex:

```
2b263f7d46786af375821624885a1f37b892fb860a695e84fb12d18c2ff9be53  E:/youst-demo/site/products/index.html
```

`dashboard/tests/acceptance/11-studio-preview.spec.ts` asserts this equality before/after the
preview (API revision and disk sha256), the caret offset before/after, and zero POSTs to the
publish route while the preview is open.

## What was broken before this branch

1. The studio had **no** «معاينة الصفحة» control at all; its only preview was the per-finding
   «معاينة الإصلاح» and the search-snippet card.
2. The editor's file read was sent without the query the route requires. Observed on 4290:

   ```
   GET /api/v1/pages/2b22af320e63a36a6905d38f/content
   422 {"error":{"code":"EVALID","message":"pass ?file=<path inside the website root>"}}
   ```

   With no file body, the editor was seeded from the record's extracted text (headings/images/
   formatting flattened) and `fileRevision` stayed `null`, so every publish failed with
   `ENOREVISION`.
3. The publish callback omitted `fileRevision` from its dependency list, so even after the read
   succeeded the click still ran the first render's closure (`fileRevision === null`).

## The implementation, and its one honest limitation

There is **no page-preview route** on this server and no route that returns the file's surrounding
template: `GET …/content` returns only the marked region's inner HTML and the sha256 revision. The
preview is therefore assembled in the browser from that read plus the draft, and the page frame
(title, site name, path, typography, language/direction) is rebuilt in the preview document. The
dialog says so in both languages. Nothing is written to the file, and the publish route is not
called.
