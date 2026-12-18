# STUDIO-4b — content publication, end to end, on the installed demo

Evidence for `POST /api/v1/pages/:pageId/content` (contract §1 in `docs/STUDIO-CONTRACTS.md`),
produced against the **installed** product, not a dev server.

| What | Value |
|---|---|
| Product | `E:/youst-demo-ux/app`, installed from the 12 release tarballs (`rankmadar` 0.1.0, `@youst/*` 1.0.0) |
| Process | `node node_modules/rankmadar/server/m2.mjs` → `http://127.0.0.1:4290` (pid 5900, started 2026-12-18 14:18:25 +02:00) |
| Data dir | `E:/youst-demo-ux/data` (json store: `seo/rankmadar-seo.json`, `identity/rankmadar-identity.json`) |
| Site | `web_iNoEzTBVYD3b` — root `E:/youst-demo/site` |
| Page | `/products/` → id `7d5e78018e3df25feab64c06`, file `products/index.html` |
| Static site served by | installed single-site plugin server, `http://127.0.0.1:4181/` (`bash E:/youst-demo/bin/start-plugin.sh`), which serves `E:/youst-demo/site` directly |
| Screenshots | `docs/ui-evidence/studio/publish/*.png` (1440×900) |
| Raw transcripts | `docs/ui-evidence/studio/publish/api/` (headers + bodies of every call, the verifier, byte snapshots) |

Server code, dashboard source and the repo's site fixtures were **not** modified. The only changes to
the demo site are listed in §7 and live outside the repo.

---

## 1. Result in one table

| # | Call | Status | Body / effect | `products/index.html` sha256 |
|---|---|---|---|---|
| 0 | baseline | — | — | `c253c4c13bd84b14687f1df00c9fd7b00f205d96f37dedf88ce3851df623ff56` |
| 1a | `GET …/content` (file as shipped) | **422** | `ENoRegionWritable` | unchanged |
| 1b | `POST …/content` (file as shipped, valid `ifMatch`) | **422** | `ENoRegionWritable` | unchanged (`c253c4…`) |
| 2 | mark the content element `data-rm-region="main"` (one attribute, customer edit) | — | 2850 → 2872 bytes | `439cbf0af5a09850f9690fc2d019fc350ef2370a8e77984ccf470fbc846db7bf` |
| 3 | `POST …/content` (H1 + p + strong + internal link + img alt) | **200** | `written:true`, `region:"main"`, `backup:".bak/439cbf…-2026-12-18T12-57-54.669Z.html"`, `unchangedOutsideRegion:true` | `2b263f7d46786af375821624885a1f37b892fb860a695e84fb12d18c2ff9be53` |
| 3b | `GET …/content` read-back | **200** | `revision` = file's sha256, `region:"main"`, `html` = the body that was sent | unchanged |
| 4 | versioned backup check | — | `.bak/439cbf…-…html` exists, 2872 bytes, sha `439cbf…` = the previous bytes | unchanged |
| 4b | `POST …/content/restore` | **200** | `restored:true`, `revision` = `sha256:439cbf…` | **`439cbf…`** — byte-identical to the pre-publish file |
| 5 | `POST …/content` with stale `ifMatch` (pre-publish revision) | **409** | `EConflict`, `currentRevision` returned | unchanged (`2b263f…`), no backup written |
| 6 | re-publish of the same body (determinism) | **200** | identical `revision` | `2b263f…` again |

Byte diff outside the region: **0 differing bytes** — see §5.

---

## 2. Two facts about the demo that differ from the brief (read this first)

**(a) `2b22af320e63a36a6905d38f` is not `products/index.html`.** In the live store that id is `/`
(`index.html`); `/products/` is `7d5e78018e3df25feab64c06`. Verified:

```bash
python - <<'EOF'
import json
d = json.load(open('E:/youst-demo-ux/data/seo/rankmadar-seo.json', encoding='utf-8'))
for pid, p in d['pages'].items():
    print(pid, p.get('websiteId'), repr(p.get('url')), repr(p.get('file')))
EOF
# 2b22af320e63a36a6905d38f web_iNoEzTBVYD3b '/'       None
# 7d5e78018e3df25feab64c06 web_iNoEzTBVYD3b '/products/' None
```

All seven page records have `file: null`, so `target.file` is always sent explicitly. Publishing into
`products/index.html` under the `/` page record would have written the right bytes but audited the
wrong page, so the `/products/` id was used.

**(b) The demo site has no `<main>` element.** Not on `/products/`, and not on any of the five pages
(`grep -rn "<main" E:/youst-demo/site` → no match). The body wrapper of `products/index.html` is
`<article>`. The customer edit in step 2 was therefore applied to that existing element:

```html
<article data-rm-region="main">      <!-- was: <article> -->
```

One attribute, nothing else; `index.html.pre-region` holds the untouched original
(sha `c253c4…`, identical to the pre-edit file).

---

## 3. Exact commands (steps 1–5)

Login (credentials from `E:/youst-demo/ADMIN-CREDENTIALS.txt`, never copied into the repo):

```bash
W="C:/Users/lenovo/AppData/Local/Temp/s4b"; mkdir -p "$W"; cd "$W"
PW=$(grep -i '^Password:' "E:/youst-demo/ADMIN-CREDENTIALS.txt" | sed 's/^Password:[[:space:]]*//' | tr -d '\r')
curl -s -c "$W/cookies.txt" -X POST http://127.0.0.1:4290/api/v1/auth/login \
  -H 'content-type: application/json' \
  --data "{\"email\":\"admin@youst-demo.local\",\"password\":\"$PW\"}" > "$W/login.json"
CSRF=$(python -c "import json;print(json.load(open(r'$W/login.json'))['csrf'])")
```

### Step 1 — the refusal, before anything is marked

```bash
sha256sum "E:/youst-demo/site/products/index.html"
# c253c4c13bd84b14687f1df00c9fd7b00f205d96f37dedf88ce3851df623ff56

curl -s -b cookies.txt -w '%{http_code}\n' \
  "http://127.0.0.1:4290/api/v1/pages/7d5e78018e3df25feab64c06/content?file=products/index.html"
# 422
# {"error":{"code":"ENoRegionWritable","message":"no writable region: the file has no
#  data-rm-region element and the site has no content-region selector configured","requestId":"8e353ce9-…"}}

curl -s -b cookies.txt -X POST \
  "http://127.0.0.1:4290/api/v1/pages/7d5e78018e3df25feab64c06/content" \
  -H 'content-type: application/json' -H "x-csrf-token: $CSRF" \
  -d '{"html":"<h1>Refusal probe</h1><p>This body is never written.</p>",
       "ifMatch":"sha256:c253c4c13bd84b14687f1df00c9fd7b00f205d96f37dedf88ce3851df623ff56",
       "target":{"file":"products/index.html"}}' -w '%{http_code}\n'
# 422 · ENoRegionWritable (same message, different requestId)

sha256sum "E:/youst-demo/site/products/index.html"
# c253c4c13bd84b14687f1df00c9fd7b00f205d96f37dedf88ce3851df623ff56   ← unchanged
```

Both verbs refuse, and the refusal happened **before** the write path: no `.bak/` directory was
created, no `index.html.rm-tmp-*` left behind.

### Step 2 — make the file writable the way a customer would

```bash
cd "E:/youst-demo/site/products" && cp -p index.html index.html.pre-region
python - <<'EOF'
p = r"E:/youst-demo/site/products/index.html"
b = open(p, 'rb').read()
assert b.count(b'<article>') == 1 and b'data-rm-region' not in b
open(p, 'wb').write(b.replace(b'<article>', b'<article data-rm-region="main">'))
EOF
sha256sum index.html          # 439cbf0af5a09850f9690fc2d019fc350ef2370a8e77984ccf470fbc846db7bf
grep -n data-rm-region index.html    # 24:<article data-rm-region="main">
```

`diff <(xxd index.html.pre-region) <(xxd index.html)` shows exactly the 22 inserted bytes.

### Step 3 — publish a body that exercises the contract

Body sent (`docs/ui-evidence/studio/publish/api/body-publish.json`): `<h1>`, `<p>`, a `<strong>`
run, an internal `<a href="/quality/">` to another page of the same site, and the existing
`/assets/gallery/plant-line.png` figure with its **alt changed**.

```bash
curl -s -b cookies.txt -X POST \
  "http://127.0.0.1:4290/api/v1/pages/7d5e78018e3df25feab64c06/content" \
  -H 'content-type: application/json' -H "x-csrf-token: $CSRF" \
  --data-binary @body-publish.json -D headers.txt -w '%{http_code}\n'
# 200, etag: "sha256:2b263f7d46786af375821624885a1f37b892fb860a695e84fb12d18c2ff9be53"
```

Response, verbatim:

```json
{"written":true,"dryRun":false,
 "revision":"sha256:2b263f7d46786af375821624885a1f37b892fb860a695e84fb12d18c2ff9be53",
 "previousRevision":"sha256:439cbf0af5a09850f9690fc2d019fc350ef2370a8e77984ccf470fbc846db7bf",
 "backup":".bak/439cbf0af5a09850f9690fc2d019fc350ef2370a8e77984ccf470fbc846db7bf-2026-12-18T12-57-54.669Z.html",
 "legacyBackup":"index.html.bak",
 "region":"main","regionTag":"article","regionSource":"data-rm-region",
 "bytesBefore":2872,"bytesAfter":1913,"regionBytesBefore":1845,"regionBytesAfter":886,
 "unchangedOutsideRegion":true,"removedBySanitiser":false,
 "file":"products/index.html","pageId":"7d5e78018e3df25feab64c06",
 "websiteId":"web_iNoEzTBVYD3b","title":null,"revisionId":"rdf949c7a0c72"}
```

Read-back:

```bash
curl -s -b cookies.txt \
  "http://127.0.0.1:4290/api/v1/pages/7d5e78018e3df25feab64c06/content?file=products/index.html"
# 200 {"file":"products/index.html","region":"main","regionTag":"article",
#      "regionSource":"data-rm-region","revision":"sha256:2b263f…","bytes":1913,"html":"<h1>…"}
```

The `html` field is byte-identical to the body that was POSTed (`VERDICT` line in §5 checks it).

### Step 4 — versioned backup, then restore

```bash
ls E:/youst-demo/site/products/.bak/
# 439cbf0af5a09850f9690fc2d019fc350ef2370a8e77984ccf470fbc846db7bf-2026-12-18T12-57-54.669Z.html
sha256sum E:/youst-demo/site/products/.bak/*.html
# 439cbf0af5a09850f9690fc2d019fc350ef2370a8e77984ccf470fbc846db7bf   ← the previous bytes, under the previous sha
```

```bash
curl -s -b cookies.txt -X POST \
  "http://127.0.0.1:4290/api/v1/pages/7d5e78018e3df25feab64c06/content/restore" \
  -H 'content-type: application/json' -H "x-csrf-token: $CSRF" \
  -d '{"backup":".bak/439cbf0af5a09850f9690fc2d019fc350ef2370a8e77984ccf470fbc846db7bf-2026-12-18T12-57-54.669Z.html",
       "target":{"file":"products/index.html"}}' -w '%{http_code}\n'
# 200 {"restored":true,"revision":"sha256:439cbf…","previousRevision":"sha256:2b263f…",
#      "versionedBackup":".bak/2b263f…-2026-12-18T13-02-37.003Z.html","region":"main",
#      "bytesBefore":1913,"bytesAfter":2872}

sha256sum E:/youst-demo/site/products/index.html
# 439cbf0af5a09850f9690fc2d019fc350ef2370a8e77984ccf470fbc846db7bf   ← exactly the pre-publish file
```

The restore versioned the state it replaced, so the published body is itself recoverable.

### Step 5 — stale `ifMatch` → 409, nothing written

```bash
# ifMatch = the PRE-publish revision while the file is at 2b263f…
curl -s -b cookies.txt -X POST \
  "http://127.0.0.1:4290/api/v1/pages/7d5e78018e3df25feab64c06/content" \
  -H 'content-type: application/json' -H "x-csrf-token: $CSRF" \
  --data-binary @body-stale.json -w '%{http_code}\n'
# 409
# {"error":{"code":"EConflict","message":"the file changed since ifMatch was issued",
#   "currentRevision":"sha256:2b263f…"},"currentRevision":"sha256:2b263f…"}

sha256sum E:/youst-demo/site/products/index.html   # unchanged: 2b263f…
ls E:/youst-demo/site/products/.bak/               # still one file, no backup for the refused write
grep -c "never be written" E:/youst-demo/site/products/index.html   # 0
```

### Step 6 — deterministic re-publish (used to leave the page in the published state for the screenshots)

```bash
# ifMatch = 439cbf… (the restored file), same body
# 200 · written:true · revision sha256:2b263f… · backup .bak/439cbf…-2026-12-18T13-35-16.060Z.html
sha256sum E:/youst-demo/site/products/index.html
# 2b263f7d46786af375821624885a1f37b892fb860a695e84fb12d18c2ff9be53   ← same body, same bytes
```

---

## 4. Audit trail (rule 7)

Three revisions were stored for the page in `E:/youst-demo-ux/data/seo/rankmadar-seo.json`, each
carrying the whole publish record:

| revision | op | file | region | revision | backup |
|---|---|---|---|---|---|
| `rdf949c7a0c72` | publish | products/index.html | main | sha256:2b263f… | .bak/439cbf…-12-57-54.669Z.html |
| `rf16fda434d9a` | restore | products/index.html | main | sha256:439cbf… | .bak/439cbf…-12-57-54.669Z.html |
| `r33cc9ca18cb8` | publish | products/index.html | main | sha256:2b263f… | .bak/439cbf…-13-35-16.060Z.html |

---

## 5. The byte diff outside the region

Method: no import of `server/publish.mjs`. The document is split on the region's **literal** markers
(`<article data-rm-region="main">` … `</article>`) in a standalone script,
`docs/ui-evidence/studio/publish/api/verify_bytes.py`, which compares

1. the prefix and suffix bytes of the published file against the pre-publish file (which still has
   the region marker),
2. the region's bytes against the `GET …/content` response and against the POSTed body,
3. the published file against the **pre-region** original, with the inserted attribute removed.

```
pre-region original        : c253c4c13bd84b14687f1df00c9fd7b00f205d96f37dedf88ce3851df623ff56  2850 bytes
pre-publish (region-marked): 439cbf0af5a09850f9690fc2d019fc350ef2370a8e77984ccf470fbc846db7bf  2872 bytes
published                  : 2b263f7d46786af375821624885a1f37b892fb860a695e84fb12d18c2ff9be53  1913 bytes
bytes outside region before: 1027   after: 1027   (identical set: True)
sha256 of outside bytes    : 14fd8b41575efae5a8c868660c902812e076642f9641ade48302965948407409  ==  14fd8b41575efae5a8c868660c902812e076642f9641ade48302965948407409  -> True
prefix outside region identical: True  (917 bytes)
suffix outside region identical: True  (110 bytes)
region bytes before -> after    : 1845 -> 886
region == GET .../content html  : True
region == body that was POSTed  : True
outside-region diff vs original : 0 byte(s) beyond the inserted data-rm-region attribute (True)
```

Run it with `python docs/ui-evidence/studio/publish/api/verify_bytes.py` (paths are absolute to this
machine; edit the two `pathlib.Path(...)` constants to re-point it).

The served page confirms the supported changes end to end (`http://127.0.0.1:4181/products/`, from the
installed site server reading the same file):

```
h1   : Custom injection molding for the 2027 packaging lines
strong: Published from the Content Studio
link : /quality/ | quality process and ISO 9001 certification
img  : alt="Injection moulding line running food containers at the Nile Plastics plant, 10th of Ramadan City, verified 2026"  (loaded, naturalWidth > 0)
```

---

## 6. Screenshots (installed product, 1440×900)

| File | What it shows |
|---|---|
| `01-studio-edited-before-publish-1440x900.png` | The Studio at `/admin/app/studio/web_iNoEzTBVYD3b/7d5e78018e3df25feab64c06` on the installed product, draft edited ("Revised in the Content Studio on 18 December 2026."), save state `Unsaved changes` |
| `02-studio-publish-dialog-1440x900.png` | The publish dialog naming the target verbatim: `Target file products/index.html` (derived), `Region main`, `Expected revision "v7"` |
| `03-studio-publish-attempt-1440x900.png` | The result of clicking Publish — **`HTTP 409 · EConflict — the file changed since ifMatch was issued`** (see §6b) |
| `04-published-page-1440x900.png` | `http://127.0.0.1:4181/products/` after the step-6 publish: the new H1, bold run, internal link and new image alt are on the real page |

### 6b. Why there is no screenshot of a **successful** publish from the Studio, and what blocks it

The installed Studio cannot publish at all. It sends the page **record's** version as `ifMatch`:

```ts
// dashboard/src/features/studio/api.ts
export function versionTag(version: number | null): string {
  return version === null ? '' : '"v' + version + '"'
}
// dashboard/src/features/studio/index.tsx (the publish call)
ifMatch: versionTag(versionRef.current),
```

The contract's `ifMatch` is the **file's own revision** — `sha256:<hex>` of its bytes
(`server/publish.mjs`, `fileRevision()`), and a request carrying `"v7"` can never match it. Observed
in the browser and reproduced with the same body, verbatim:

```
POST …/content  {"ifMatch":"\"v7\"", …}
HTTP/1.1 409 Conflict
{"error":{"code":"EConflict","message":"the file changed since ifMatch was issued",
          "currentRevision":"sha256:2b263f7d46786af375821624885a1f37b892fb860a695e84fb12d18c2ff9be53"},
 "currentRevision":"sha256:2b263f7d46786af375821624885a1f37b892fb860a695e84fb12d18c2ff9be53"}
```

The file's sha256 was identical before and after that attempt (`2b263f…`), and no backup was written:
the refusal is clean. Unblocking it needs the Studio to read `GET …/content`'s `revision` (and its
`html`) instead of the record version — a **dashboard source change**, which this task forbids. So the
"publish result showing `written`/`region`/`backup` verbatim" screenshot cannot be produced from this
installed build; the verbatim response is recorded textually in §3 and in
`docs/ui-evidence/studio/publish/api/21-post-body.json` instead.

Two smaller observations from the same session, both visible in `01`:

* The editor seeds from the page record's **extracted text** (`toEditorContent(record.content)`), not
  from `GET …/content`'s region `html` — the demo record stores text, so the draft opens as one
  paragraph. The Studio never calls `GET …/content`.
* Because of that, a Studio publish would have written a flattened body even if `ifMatch` had matched.
  The structured publish in §3 went through the API, which is the surface the contract specifies.

---

## 7. Changes made to the demo site (outside the repo) and how to revert

| Path | Change |
|---|---|
| `E:/youst-demo/site/products/index.html` | `<article>` → `<article data-rm-region="main">`, then region body replaced by the published body (final sha `2b263f…`) |
| `E:/youst-demo/site/products/index.html.pre-region` | new file: the untouched original (sha `c253c4…`) |
| `E:/youst-demo/site/products/.bak/439cbf…-2026-12-18T12-57-54.669Z.html` | versioned backup written by the product (pre-publish bytes) |
| `E:/youst-demo/site/products/.bak/439cbf…-2026-12-18T13-35-16.060Z.html` | versioned backup of the step-6 publish |
| `E:/youst-demo/site/products/.bak/2b263f…-2026-12-18T13-02-37.003Z.html` | versioned backup written by the restore (the published state) |
| `E:/youst-demo/site/products/index.html.bak` | legacy sibling, refreshed by each write |
| `E:/youst-demo-ux/data/seo/rankmadar-seo.json` | three revisions (two publishes, one restore) on page `7d5e78018e3df25feab64c06` |

Full revert to the site as it was before this run:

```bash
cp "E:/youst-demo/site/products/index.html.pre-region" "E:/youst-demo/site/products/index.html"
rm -rf "E:/youst-demo/site/products/.bak"
sha256sum "E:/youst-demo/site/products/index.html"   # c253c4c13bd84b14687f1df00c9fd7b00f205d96f37dedf88ce3851df623ff56
```

No file in the release repo outside `docs/` was touched; `E:/youst-demo/site` and `E:/youst-demo-ux`
are not the repo.
