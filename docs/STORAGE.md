# STORAGE

## 1. الشكل

`rankmadar-seo.json` (أو جدولا `pages`/`revisions` في SQLite) — يعيش **خارج** مخرجات البناء:

```
project/
├─ out/                 ← مخرجات البناء (تُحذف وتُعاد)
└─ rankmadar-data/
   ├─ rankmadar-seo.json    ← المصدر الموثوق (لا يُنشر)
   └─ rankmadar-seo.db      ← بديل SQLite
```

`.gitignore` يجب أن يضيف `out/` وألا يضيف `rankmadar-data/` (هو الأصل الذي تريد حفظه في Git).

## 2. السجل

| الحقل | الغرض |
|---|---|
| `id` | معرّف ثابت لا يتغير بتغير الرابط |
| `websiteId` · `sourceId` | عزل المواقع + ربط بالمصدر |
| `contentType` · `slug` · `locale` | القوالب والتصنيف |
| `url` · `historicalUrls` | الرابط الحالي + كل ما سبق |
| `title` · `description` · `canonical` · `robots` | القيم المعتمدة |
| `keyphrase` · `relatedKeyphrases` · `synonyms` | التحليل |
| `og` · `twitter` · `schema` · `hreflang` | الوسوم المهيكلة |
| `cornerstone` · `status` · `origin` | الحالة |
| `contentHash` · `analysis` · `analysisStale` | كشف التقادم |
| `version` | تزامن تفاؤلي |
| `states` | override / source / template / site / generated / disabled |

## 3. المراجعات (append-only)

كل كتابة تنشئ سجلاً في `revisions` يحتوي `previous` و`next` و`diff` والممثل والتاريخ.
**لا حذف ولا تعديل**: `rollback` يُنشئ مراجعة جديدة تعيد القيم السابقة.

```bash
rankmadar history --store rankmadar-data --page /factories/alpha/
rankmadar rollback --store rankmadar-data --page /factories/alpha/ --rev r1a2b3c4
```

## 4. التقادم (Staleness)

`isStale(record)` ترجع `true` إذا:
- `analysis.engineVersion !== ENGINE_VERSION`، أو
- `analysis.contentHash !== record.contentHash`، أو
- `analysisStale === true` (بعد تغيير المحتوى).

لذلك ترقية المحرك تُبطل كل التحليلات السابقة بأمانة — بدل تقديم درجات قديمة كأنها صحيحة.

## 5. الأداء المقيس (Windows · Node 24 · JSON)

| الصفحات | scan | analyze | apply | verify | reopen | حجم المخزن | RSS |
|---|---|---|---|---|---|---|---|
| 100 | 197ms | 853ms/100 | 91ms | 186ms | 16ms | 0.7 MB | 121 MB |
| 1,000 | 2.1s | 75.4s/1000 | 1.7s | 1.3s | 60ms | 6.6 MB | 160 MB |
| 10,000 | انظر `reports/bench-m1.json` | | | | | | |

**ملاحظة صادقة:** تحليل yoastseo ≈75ms/صفحة — العنق الحقيقي. لذلك `analyze --stale` والدفعات
هي الطريق، لا إعادة تحليل كل شيء.

## 6. الأمان

- الكتابة الذرّية: ملف مؤقت + `rename` (نفس الحجم).
- لا يُقرأ من المخزن إلا ما كُتب عبر الواجهة (لا تنفيذ تعبيرات).
- المخزن لا يُخدَم ضمن الموقع: `apply` يكتب في `out/` فقط، والمخزن في مجلد آخر.
- `rankmadar export` يُنتج نسخة JSON كاملة للنسخ الاحتياطي.

## 7. القيود الحالية

- JSON يكتب الملف كاملاً (مع `batch()` مرة واحدة لكل أمر).
- لا أقفال بين عمليتين متوازيتين (يكشفها `ECONFLICT` لا يمنعها).
- SQLite تجريبي في Node (`node:sqlite`) — يظهر تحذير، ويعمل.
