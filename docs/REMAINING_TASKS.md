# REMAINING TASKS — نقطة استئناف M2.1

> حدّث هذا الملف بعد كل زيادة meaningful. أي جلسة جديدة تبدأ من هنا، لا من إعادة الفحص.

## الحالة الآن

| البند | القيمة |
|---|---|
| المرحلة | **M2.1** (M1 مكتمل · M2.0-rc مكتمل) |
| الحزمة الحالية | **WP-A — تطبيع هوية PostgreSQL** (لم تبدأ) |
| الفرع | `m2-auth` |
| آخر commit مُتحقَّق | `1ec1640` |
| PR | #1 · https://github.com/islamkhaled00/youst-seo-for-html/pull/1 |
| CI الأخير | **success · 4/4** → https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/48821769430 |
| Tag | لا `m2.1-rc` — البوابات غير مكتملة |
| multi-instance | **معطّل** في `server/config.mjs` حتى نجاح سويت العمليتين |

## ما أُنجز ومُتحقَّق (لا تُعده)

- **M1:** تخزين دائم (`@youst/store`) · `@youst/cli` · مراجعات/تراجع · SSRF (10 فحوص) · قبول rebuild 16/16 · مقاييس 100/1k/10k.
- **M2:** `@youst/auth` (scrypt · جلسات · RBAC · مفاتيح API · تدقيق) · API v1 (39 مساراً) · عزل مستأجرين (404) · CSRF/CORS/حدود · `accept:m2` 13/13 · `m2-security` 26/26.
- **M2.1 المُنجز:** lockfile + CI مثبَّت بـSHAs + PG job حقيقي + SBOM + gitleaks · `/healthz` `/readyz` بفحص فعلي (503) · توجيه داخلي لكل نسخة · بوابة setup (loopback أو توكن) · `PostgresIdentityStore` (blob بإصدار متفائل + `refresh()` لكل طلب + `mergeIdentity`) · **BUG-01/02/03 مُغلقة** مع رگرسيون في CI · 8 فحوص هوية PG ناجحة.

## المتبقي بالترتيب (WP-A → WP-F)

### WP-A — تطبيع الهوية (الأولى)
1. `packages/youst-auth/migrations/001_identity.sql`: جداول `orgs, websites, users, memberships, sessions, api_keys, invites, resets, audit_logs, security_settings, schema_migrations` + FKs + فهارس على `token_hash`, `expires_at`, `org_id/website_id`.
2. `postgres-identity-store.mjs` → عمليات SQL ذرّية (لا تحميل كامل لكل طلب): `validateSession`, `verifyApiKey`, `login`, `logout`, `revokeAll`, `consumeInvite/Reset`.
3. ترحيل: `youst migrate identity --from-json|--from-pg-blob [--dry-run]` (نسخة + تحقق + معاملة + إبقاء المصدر).
4. اختبارات `scripts/verify-identity-pg.mjs` تُوسَّع للجداول المطبيعية.

### WP-B — أمان القاعدة
أدوار `youst_migrator` / `youst_runtime` (لا SUPERUSER/BYPASSRLS) · RLS + `SET LOCAL app.tenant` · حدود/أقفال موزّعة · إلغاء جلسات/مفاتيح عبر النسخ · تزامن SEO ثنائي العملية.

### WP-C — إكمال المصادقة
TOTP (مكتبة معتمدة) · رموز استرداد مُهشَّرة · تحدّي MFA · SMTP (Mailpit في CI) · بريد دعوة/استعادة.

### WP-D — قبول النشر
`npm run accept:m2.1`: عمليتان HTTP مستقلتان على نفس القاعدة + barriers + كل مصفوفة البند 7 (revocation · rate limits · RLS · انقطاع القاعدة → 503 → تعافٍ · نسخ/استعادة · restart).

### WP-E — تحقق نهائي
مصفوفة 35 بنداً فردية (VERIFIED/PARTIAL/NOT IMPLEMENTED/NOT VERIFIED/N/A) · قياسات p50/p95/p99 · تحديث الوثائق · `m2.1-rc` عند النجاح.

### WP-F — الانتقال إلى M3
فرع `m3-installer` من commit M2.1 المُتحقَّق · Universal Installer + SDK.

## القيود الحقيقية

- Docker daemon **متوقف محلياً** → كل تحقق PostgreSQL يجري في GitHub Actions (service `pg`).
- الدفع إلى GitHub قد يتباطأ/ينتهي بمهلة ثم ينجح في الخلفية — تحقق من `git ls-remote` قبل إعادة المحاولة.
- لا أسرار في المستودع؛ كلمة مرور CI هي `ci-postgres` للاختبار فقط.

## أوامر التحقق الناجحة الآن

```bash
npm run test:all            # exit 0 · 24 حزمة
npm run test:m2-auth        # 18/18
npm run test:m2-security    # 26/26
npm run test:m2-contract    # 3/3 (39/39 مساراً)
npm run accept:m1           # 16/16
npm run accept:m2           # 13/13
node scripts/verify-postgres.mjs   # في CI فقط
node scripts/verify-identity-pg.mjs # في CI فقط (8 فحوص)
```

## الخطوة التالية الفورية

كتابة `packages/youst-auth/migrations/001_identity.sql` ثم `PostgresIdentityStore` المطبيعي، وربطه في `server/m2.mjs`، ثم توسيع `verify-identity-pg.mjs` ليُشغَّل على الجداول الجديدة.
