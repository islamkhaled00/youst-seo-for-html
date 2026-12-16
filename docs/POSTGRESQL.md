# POSTGRESQL

> الحالة: **الكود والـDDL والمعاملات مكتوبة · التشغيل الحقيقي غير مُتحقَّق** لأن Docker daemon غير شغّال على جهاز التطوير.
> لا يُعلَن نجاحه حتى يُشغَّل `scripts/verify-postgres.mjs` على خادم حقيقي.

## 1. التشغيل

```bash
docker run -d --name rankmadar-pg -e POSTGRES_PASSWORD=<strong> -p 5432:5432 postgres:16-alpine
npm i pg
DATABASE_URL=postgres://postgres:<strong>@127.0.0.1:5432/postgres node scripts/verify-postgres.mjs
```

أو للتطبيق:

```bash
RANKMADAR_STORAGE=postgres://… NODE_ENV=production RANKMADAR_PUBLIC_URL=https://seo.example \
RANKMADAR_ALLOWED_ORIGINS=https://seo.example node server/m2.mjs
```

## 2. المخطط

```
youst_pages(id PK, website_id, content_type, url, version, analysis_stale, content_hash, record JSONB, modified_at)
youst_revisions(id PK, page_id, website_id, seq, op, actor, source, at, record JSONB)
youst_meta(key PK, value JSONB)
youst_schema_versions(version PK, applied_at, note)
+ فهارس على pages(url), pages(website_id), revisions(page_id, seq)
```

## 3. ضمانات المعاملة

`_persist()` يفتح `BEGIN` → upserts للصفحات → إدراج المراجعات الجديدة → تحديث `meta` → `COMMIT`،
و`ROLLBACK` عند أي خطأ. لذلك **لا توجد مراجعة بلا تحديث** ولا تحديث بلا مراجعة في نفس الدفعة.

`version` يُستخدم للتزامن التفاؤلي (`expectedVersion` → `ECONFLICT`). الصفوف تُحدَّث فقط إذا تغيّر JSON،
تُوفّر كتابات.

## 4. ما يجب إضافته قبل الإنتاج متعدد المستأجرين

| المطلوب | الحالة |
|---|---|
| RLS على `youst_pages`/`youst_revisions` مع `SET LOCAL app.tenant` | ❌ |
| قفل موزّع/تسلسل للكتابة (advisory lock) | ❌ |
| ترحيلات مُرقّمة (`youst_schema_versions` موجود لكن لا runner) | 🟡 |
| نسخ احتياطي/استعادة موثَّق ومُختبر | 🟡 (انظر BACKUP-RECOVERY.md) |
| فحص صحة في `/ready` يعرض حالة الاتصال | 🟡 (health() موجودة، غير موصولة) |

## 5. القياس

لا توجد أرقام PostgreSQL — لم يُشغَّل. أي رقم هنا سيكون مختلقاً.
