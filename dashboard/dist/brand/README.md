# Brand assets — RankMadar

`rankmadar-logo.png` is the owner-approved master. **Do not edit, re-save, crop or re-encode it.**
It is checked into the product byte for byte:

```
306b67114ad411749187df0c71ed93f8418686614664e46339d72c8954ea2832  rankmadar-logo.png
```

1672 × 941, RGB, dark plate. It carries the emblem, the wordmark `RankMadar` and
`by Eng. Islam Khaled` in one raster — so no second founder line is ever drawn beside it, and no
"transparent" or vector variant may be claimed for it.

| File | What it is | Rule |
|---|---|---|
| `rankmadar-logo.png` | the master | never modified |
| `rankmadar-logo-720.png` | one 720 × 405 Lanczos downscale of the whole master | same aspect ratio (1.7778 vs 1.7768); used in cards so a page does not ship 1.6 MB |
| `rankmadar-emblem-600.png` | lossless crop `(0, 145, 600, 745)` of the master — the whole galaxy/radar emblem, no wordmark pixel | the measured bright-content bbox inside the crop is x 87…572, y 2…583; the wordmark starts at x = 610 in the master, so nothing is cut and nothing extra is included |
| `rankmadar-emblem-96.png` | one Lanczos downscale of that crop | sidebar glyph, always with the wordmark as text beside it |
| `favicon-32.png` / `favicon-64.png` / `favicon-192.png` | the emblem crop at icon sizes | an icon slot cannot carry the full lockup legibly; the wordmark is carried by the browser title and the lockup elsewhere. Flagged for owner review |

Consumers: `dashboard/src/components/brand-mark.tsx` (`BrandLockup`, `BrandEmblem`, `BrandLabel`),
`dashboard/index.html` (favicon links, `<title>RankMadar</title>`). Palette and contrast ratios:
`docs/ui-evidence/brand/README.md`.

Regenerating a derivative (the only sanctioned operation) — crops the master, never edits it:

```python
from PIL import Image
master = Image.open('rankmadar-logo.png').convert('RGB')
emblem = master.crop((0, 145, 600, 745))          # 600×600, emblem only
emblem.resize((96, 96), Image.LANCZOS).save('rankmadar-emblem-96.png', optimize=True)
master.resize((720, 405), Image.LANCZOS).save('rankmadar-logo-720.png', optimize=True)
```
