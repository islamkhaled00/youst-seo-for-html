# API v1

> Base: `/api/v1` · كل الاستجابات JSON · كل خطأ يحمل `requestId`.

## المصادقة

| الطريقة | الاستخدام | الرأس |
|---|---|---|
| جلسة متصفح | الواجهة/المستخدم | `Cookie: yse_sid=…` + `x-csrf-token` للكتابة |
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
| غير مدعوم | `GET/POST /redirects · /sitemaps · /reports · /jobs` | **501 NOT_IMPLEMENTED** |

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
