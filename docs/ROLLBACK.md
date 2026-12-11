# ROLLBACK

> مبدأ: **لا نمحو تاريخاً.** التراجع إنشاء جديد، وكل عملية قابلة للتتبع.

## 1) تراجع عن تعديل بيانات (المخزن)

```bash
youst history --store youst-data --page /factories/alpha/
# r1a2b3c4  2026-12-11T…  update  islam  <pageId>  title,description
youst rollback --store youst-data --page /factories/alpha/ --rev r1a2b3c4
youst apply --site dist --store youst-data
```

- `rollback` ينسخ حالة المراجعة المطلوبة إلى **مراجعة جديدة** (`source: rollback:<rev>`).
- يمكن التراجع عن التراجع (كل شيء مراجعات).

## 2) تراجع عن `apply` (الملفات)

`apply` لا يعدّل المصدر، فإعادة البناء تكفي:

```bash
rm -rf dist && npm run build          # يعود للقيم التي يولّدها كود الموقع
```

أو أعِد تطبيق حالة أقدم:

```bash
youst rollback --store youst-data --page /x/ --rev <rev-before-change>
youst apply --site dist --store youst-data
```

## 3) تراجع عن `import` (استبدال كامل)

```bash
youst import --store youst-data --file pre-migration.json --mode replace
youst apply --site dist --store youst-data
youst verify --site dist --store youst-data
```

## 4) تراجع عن ترقية حزم

```bash
npm i @youst/cli@0.9.0 @youst/store@0.9.0 @youst/core@0.9.0
```

`schemaVersion` في المخزن يحمي: الإصدار الأقدم يرفض مخططاً أحدث ولا يفسده.

## 5) تراجع عن ترحيل (migration)

1. أوقف أي `apply` تلقائي.
2. `youst import --mode replace --file pre-migration.json`.
3. `youst verify` → يجب أن يخرج 0.
4. إن فشل: أعِد `youst-data` من `youst-data.bak-<date>` ثم `apply`.

## 6) التحقق بعد أي تراجع

```bash
youst verify --site dist --store youst-data     # exit 0
youst history --store youst-data --page /x/     # ترى مراجعة التراجع
```

**لا تُعدّل `youst-seo.json` يدوياً** — استخدم الأوامر، وإلا فقدت قابلية التتبع.
