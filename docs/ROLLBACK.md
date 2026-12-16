# ROLLBACK

> مبدأ: **لا نمحو تاريخاً.** التراجع إنشاء جديد، وكل عملية قابلة للتتبع.

## 1) تراجع عن تعديل بيانات (المخزن)

```bash
rankmadar history --store rankmadar-data --page /factories/alpha/
# r1a2b3c4  2026-12-11T…  update  islam  <pageId>  title,description
rankmadar rollback --store rankmadar-data --page /factories/alpha/ --rev r1a2b3c4
rankmadar apply --site dist --store rankmadar-data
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
rankmadar rollback --store rankmadar-data --page /x/ --rev <rev-before-change>
rankmadar apply --site dist --store rankmadar-data
```

## 3) تراجع عن `import` (استبدال كامل)

```bash
rankmadar import --store rankmadar-data --file pre-migration.json --mode replace
rankmadar apply --site dist --store rankmadar-data
rankmadar verify --site dist --store rankmadar-data
```

## 4) تراجع عن ترقية حزم

```bash
npm i @rankmadar/cli@0.9.0 @rankmadar/store@0.9.0 @rankmadar/core@0.9.0
```

`schemaVersion` في المخزن يحمي: الإصدار الأقدم يرفض مخططاً أحدث ولا يفسده.

## 5) تراجع عن ترحيل (migration)

1. أوقف أي `apply` تلقائي.
2. `rankmadar import --mode replace --file pre-migration.json`.
3. `rankmadar verify` → يجب أن يخرج 0.
4. إن فشل: أعِد `rankmadar-data` من `rankmadar-data.bak-<date>` ثم `apply`.

## 6) التحقق بعد أي تراجع

```bash
rankmadar verify --site dist --store rankmadar-data     # exit 0
rankmadar history --store rankmadar-data --page /x/     # ترى مراجعة التراجع
```

**لا تُعدّل `rankmadar-seo.json` يدوياً** — استخدم الأوامر، وإلا فقدت قابلية التتبع.
