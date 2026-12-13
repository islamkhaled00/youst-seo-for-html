# BACKUP & RECOVERY

## ما يجب نسخه

| المورد | المسار | الحرجية |
|---|---|---|
| مخزن SEO | `youst-data/seo/` (JSON أو `*.db`) | عالية — يحمل المعتمد |
| الهوية | `youst-data/identity/youst-identity.json` | عالية — مستخدمون/جلسات/مفاتيح |
| الموقع المبني | `out/` | منخفضة — يُعاد بناؤه |
| الأسرار | متغيّرات البيئة/مدير أسرار | خارج النسخ — أعد إنشاءها |

## النسخ الاحتياطي

### JSON/SQLite

```bash
youst export --store youst-data/seo --file backups/seo-$(date +%F).json
cp youst-data/identity/youst-identity.json backups/identity-$(date +%F).json
```

> ملف الهوية يحوي **تجزئات** كلمات المرور وتجزئات الجلسات/المفاتيح — ليس أسراراً صريحة، لكنه حساس: شفّره عند النقل.

### PostgreSQL

```bash
pg_dump "$DATABASE_URL" --format=custom --file backups/youst-$(date +%F).dump
pg_restore --clean --if-exists --dbname "$DATABASE_URL" backups/youst-$(date +%F).dump
```

## الاستعادة (مُختبرة على JSON/SQLite فقط)

```bash
# 1) أوقف الخادم (لا كتابة أثناء الاستعادة)
# 2) استعد
youst import --store youst-data/seo --file backups/seo-YYYY-MM-DD.json --mode replace
cp backups/identity-YYYY-MM-DD.json youst-data/identity/youst-identity.json
# 3) تحقق
youst verify --site out --store youst-data/seo     # exit 0
# 4) أعد تشغيل الخادم وسجّل دخولاً
```

PostgreSQL: `pg_restore` ثم `youst verify`.

## ما لم يُثبت

- **لم تُنفَّذ استعادة PostgreSQL على خادم حقيقي** (Docker متوقف) — لذلك لا تُعدّ موثوقة بعد.
- لا نسخ مجدول تلقائياً بعد (cron/مهمة) — M3.
- لا اختبار «استعادة جزئية لصف واحد» — الاستعادة الآن كاملة.

## سياسة مقترحة

- نسخة يومية + احتفاظ 30 يوماً · نسخة قبل كل ترقية.
- اختبار استعادة شهري على بيئة معزولة (لا إنتاج).
- تدقيق: تسجيل أي استعادة في سجل التدقيق (غير منفّذ بعد).
