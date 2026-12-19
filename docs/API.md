# API v1

> Base: `/api/v1` · كل الاستجابات JSON · كل خطأ يحمل `requestId`.

## المصادقة

| الطريقة | الاستخدام | الرأس |
|---|---|---|
| جلسة متصفح | الواجهة/المستخدم | `Cookie: rm_sid=…` + `x-csrf-token` للكتابة |
| مفتاح API | CI/تكاملات | `Authorization: Bearer ysty_…` |

## المسارات المنفّذة

| المجال | المسار | الصلاحية |
|---|---|---|
| health | `GET /health` · `GET /ready` | عام |
| auth | `GET /auth/state` | عام |
| | `POST /auth/setup` (مرة واحدة) | عام |
| | `POST /auth/login` (10/دقيقة/IP) | عام |
| | `POST /auth/logout` · `/logout-all` | جلسة |
| | `GET /auth/me` · `/auth/sessions` | جلسة |
| | `POST /auth/change-password` | جلسة |
| | `POST /auth/reset-request` · `/reset-consume` | عام |
| | `POST /auth/invite` · `/accept-invite` | `user.invite` / عام |
| orgs | `GET /organizations` | `org.read` |
| | `POST /organizations` | `org.manage` |
| websites | `GET /websites` | `website.read` |
| | `POST /websites` | `website.create` |
| pages | `GET /websites/:wid/pages` (limit/offset) | `metadata.read` |
| | `GET /websites/:wid/pages/:pid` (ETag) | `metadata.read` |
| | `PUT /websites/:wid/pages/:pid` (If-Match اختياري) | `metadata.edit` |
| revisions | `GET /websites/:wid/pages/:pid/revisions` | `revision.read` |
| | `POST …/rollback` | `revision.rollback` |
| users | `GET /users` · `POST /users` | `user.read` / `user.manage` |
| | `POST /users/:id/status` | `user.manage` |
| memberships | `POST /memberships` | `role.manage` |
| api keys | `GET/POST /api-keys` · `DELETE /api-keys/:id` · `POST /api-keys/:id/rotate` | `apikey.read/manage` |
| audit | `GET /audit` | `audit.read` |
| redirects | `GET/POST /websites/:wid/redirects` · `DELETE /websites/:wid/redirects/:line` | `redirect.read` / `redirect.manage` |
| schema preview | `POST /websites/:wid/pages/:pid/schema/preview` (writes nothing) | `schema.read` |
| redirect resolver | `GET /__redirects?site=:wid&path=/x` (public, no session) | — |
| غير مدعوم | `GET /sitemaps · /reports · /jobs` | **501 NOT_IMPLEMENTED** |

## الأخطاء

```json
{ "error": { "code": "FORBIDDEN", "message": "permission required: metadata.edit", "requestId": "…" } }
```

`UNAUTHENTICATED 401` · `FORBIDDEN 403` · `CSRF_FAILED 403` · `CORS_DENIED 403` · `NOT_FOUND 404` ·
`EVALID 400` · `EEXPIRED 401` · `EALREADY/EDUPLICATE/ECONFLICT 409` · `RATE_LIMITED 429` · `NOT_IMPLEMENTED 501`.

لا تُعاد آثار stack أبداً (فحص 17).

## الأمان

- `Cache-Control: no-store` · `X-Content-Type-Options: nosniff` · `Content-Security-Policy: default-src 'none'` · `Referrer-Policy: no-referrer`.
- CORS: قائمة صريحة؛ غير المطابق → 403 (فحص 16).
- حجم الطلب ≤ 256KB (فحص 18).
- حدود: 600/دقيقة/هوية · 10/دقيقة/IP للدخول · 5/5 دقائق للاستعادة.

## OpenAPI

`docs/openapi.yaml` — يغطي المسارات المنفّذة فقط (لا كتالوج وهمي).
تحقق آلي: `npm run test:api-contract` يطابق كل مسار في المواصفة مع المسار الحقيقي.

## ما ينقص

- ترقيم/فرز على `/audit` و`/users` (الآن limit فقط).
- ETag إلزامي (If-Match اختياري).
- Idempotency-Key لم تُنفَّذ.

## M4 — تحليل مباشر للمحرّر

`POST /api/v1/websites/:wid/pages/:pid/analysis` — صلاحية `analysis.run` ونطاق الموقع.

```json
{ "content": "<html أو نص الصفحة>", "keyphrase": "…", "title": "…", "description": "…", "slug": "…", "lang": "ar" }
```

يعيد: `scores.seo/readability` (0–100 + `good/ok/bad`) · `checks.seo/readability` (كل فحص: `id`, `score`, `rating`,
`hasScore`, `text` بلا روابط خارجية) · `checks.arabic` للعربية فقط · `recommendations` (لكل فحص مُقيَّم غير أخضر) ·
`measurements` (كلمات/حروف/عرض العنوان) · `direction` (`rtl`/`ltr`).

- التحليل **لا يكتب شيئاً**: لا إصدار جديد ولا مراجعة (مُثبت في الاختبار).
- `content` إلزامي (أو جسم محفوظ في السجل) — لا تحليل فارغ.
- الحفظ يبقى عبر `PUT` (ينشئ مراجعة) والتراجع عبر `POST …/rollback`.

### Website settings (M5)

| Method | Path | Permission |
|---|---|---|
| GET | `/websites/:wid/settings` | `website.read` |
| PUT | `/websites/:wid/settings` | `website.manage` |
| POST | `/websites/:wid/settings/preview` | `website.read` (resolves a draft, writes nothing) |

Templates are validated against `%%title%% %%sitename%% %%sep%% %%slug%% %%keyphrase%% %%excerpt%%`; unknown placeholders and
invalid content-type keys are refused with `EVALID` (400). The separator is a stored setting (max 5 characters).

### Page content publishing (STUDIO-2)

`docs/STUDIO-CONTRACTS.md` §1 is the specification; `server/publish.mjs` implements it and
`tests/studio-publish.test.mjs` proves it against a real temp site.

| Method | Path | Permission |
|---|---|---|
| GET | `/pages/:pageId/content?file=&region=` | `metadata.read` |
| POST | `/pages/:pageId/content` | `metadata.edit` (+ CSRF for a cookie session) |
| POST | `/pages/:pageId/content/restore` | `metadata.edit` (+ CSRF for a cookie session) |

```json
{
  "html": "<h1>…</h1><p>…</p>",
  "title": "visible page title",
  "ifMatch": "sha256:<current file revision>",
  "target": { "kind": "static-html", "file": "products/index.html", "region": "main" },
  "publish": true
}
```

`POST` returns `{written, revision, backup, region, bytesBefore, bytesAfter, unchangedOutsideRegion}`.

- **Region only.** The write replaces one element marked `data-rm-region="<name>"`; with no marker the
  site's configured selector (`settings.defaults.region`, e.g. `#content`) is used; with neither the
  answer is `422 ENoRegionWritable` and nothing is written. `<html>/<head>/<body>` are never a region.
- **Sanitised allowlist**, applied in and out: `h1…h6 p ul ol li strong em u s a[href,rel,target,title]
  img[src,alt,title,width,height] figure figcaption blockquote table thead tbody tr th td br hr code pre`.
  No `<script>`, `<style>`, `on*`, `javascript:`, `object/iframe/svg/form`; `data:` only
  `data:image/(png|jpeg|webp|avif)`. Idempotence is checked before the write.
- **Validated before writing**: the produced document is re-parsed, the region must exist exactly once,
  and the prefix/suffix bytes outside it must be identical to the original.
- **Atomic**: `<file>.rm-tmp-<pid>` → `fsync` → `rename`; a crash leaves the old file or the new one.
- **Versioned backups**: `.bak/<sha256-of-previous-content>-<iso>.html` beside the file (the timestamp
  uses `-` for `:` because Windows cannot name a file with a colon) plus the legacy `<file>.bak`.
- **`ifMatch` is required** (`428 EPreconditionRequired` when absent); a mismatch answers
  `409 EConflict` with `currentRevision` and writes nothing.
- **Non-writable integrations** (`nextjs`, `ssr`, `ssg`, `cms`) answer `501 ENotWritable` with a
  `mechanism` (e.g. `nextjs-build-and-revalidate`) and never claim publication.
- **Audited**: the publish is a store revision (`op: "publish"`) carrying actor, site, page, file,
  region, bytes before/after, backup, revision and timestamp; `GET …/revisions` lists it and
  `POST …/content/restore {revision|backup}` puts those exact bytes back, atomically and audited.
- `title` updates the page RECORD; the `<head>` bytes are outside the region and are not touched here.
- `publish: false` validates and reports without writing (`{written:false, dryRun:true}`).

