# Image SEO — UI evidence

Produced by `node packages/rankmadar-images/tools/screenshots.mjs`, which provisions a throwaway
website (real PNG fixtures: `img/team-photo.png` 922 428 B, `img/shared.png` 225 KB shared by two
pages, `IMG_2043.png`, a decorative border, a gradient hero, an SVG, a missing file and a remote
URL), starts the product's own server (`server/m2.mjs`) on a random port, writes the page records
through the store, runs `POST /api/v1/images/scan`, and drives the **built** dashboard in Chromium.

| file | what it shows |
|---|---|
| `01-images-ar-desktop.png` | the Arabic (RTL) audit at 1440 px: stat cards, filters, the image table with real thumbnails and check badges |
| `02-images-ar-details.png` | one row expanded: all eleven checks with state and evidence, the other page referencing the same file, and the optimise action |
| `03-images-ar-optimise-preview.png` | the optimise dialog after "measure": real before/after bytes per file, as measured on the server — nothing written |
| `04-images-ar-sorted-by-size.png` | the same audit sorted by real file size, largest first |
| `05-images-ar-390.png` | the 390 px viewport |
| `06-images-en-desktop.png` | the English (LTR) rendering of the same data |

What the DOM rendered in the same run (printed by the tool, pasted here because a screenshot cannot
carry it):

```
dir: rtl · htmlLang: ar · title: صور SEO
stat cards: الصور 9 · الملفات 6 · الحجم الكلي 1.26 MB · فيها مشكلات 6 · فوق الحد 1 · تزيينية 1
table rows: 9 · thumbnails: 7 · thumbnails broken: 0
thumbnails loaded: 48x36 · 48x36 · 48x36 · 48x48 · 48x48 · 48x36 · 8x8
sources: record 3 · html 0 · none 0        (after POST /images/scan)
badges: معلوماتية · png · نص بديل مكرر · وزن الملف · وسم alt · الأبعاد · نص بديل عام · حشو الكلمة المفتاحية · المرجع
```

Note on `05`: at 390 px the page itself scrolls horizontally (985 px) — the off-canvas sidebar of
the shared app shell does that on every screen (`/admin/app/technical` measures 901 px at the same
width), so it is not introduced by this screen. The image table's own container is 364 px wide and
scrolls internally, as measured on the same DOM walk.
