# MIGRATION

> الانتقال من الأداة القديمة (حفظ داخل HTML + `youst-data/*.json` غير مُدار) إلى مستودع SEO دائم.

## 1) قبل الترحيل — نسخة

```bash
cp -r youst-data youst-data.bak-$(date +%Y%m%d)
cp -r dist dist.bak-$(date +%Y%m%d)
youst export --store youst-data --file pre-migration.json     # إن كان لديك مخزن
```

## 2) مصادر البيانات القديمة

| المصدر | ما فيه | كيف يُستورد |
|---|---|---|
| `youst-data/seo-overrides.json` | تجاوزات عنوان/وصف | حوّله إلى `{pages:[{url,title,description}]}` واستخدم `--from` |
| `youst-data/title-width.json` | عرض العناوين | لا يُستورد (يُعاد حسابه) |
| `*.bak` بجانب الصفحات | نسخ الحفظ القديمة | لا تُستورد — تُقرأ يدوياً عند الحاجة |
| HTML نفسه | القيم الحالية | `youst scan` يقرأها كـ`source` |

تحويل سريع لملف التجاوزات:

```bash
node -e "
const fs=require('fs');
const o=JSON.parse(fs.readFileSync('youst-data/seo-overrides.json','utf8'));
const pages=Object.entries(o).map(([p,v])=>({url:p,title:v.title||null,description:v.description||null}));
fs.writeFileSync('legacy-pages.json',JSON.stringify({pages},null,2));
"
```

## 3) التنفيذ

```bash
youst init --site dist --store youst-data --base https://site.example --name "الموقع" --from legacy-pages.json
```

ما يفعله `init --from`:
1. `migrateLegacy` — يستورد كل صفحة، ويضع حالتها `source`.
2. **لا يستبدل** عنواناً موجوداً في المخزن: التعارض يُسجَّل في `ambiguous` ويُترك القديم.
3. ثم `scan` لكل صفحات البناء.

## 4) معاينة وتراجع

```bash
youst apply --site dist --store youst-data --dry-run   # لا كتابة
youst apply --site dist --store youst-data
youst verify --site dist --store youst-data
```

للتراجع الكامل: `youst import --store youst-data --file pre-migration.json --mode replace`
(يستبدل السجلات، ثم `apply` يعيد كتابة الوسوم).

## 5) ما لا يُرحَّل تلقائياً

- تعديلات نصية داخل HTML (المحرر القديم كان يكتب في الملف): تُقرأ كـ`source` فقط،
  ولا تُنقل إلى سجل المحتوى الذي سيُبنى في M4/M5.
- صور/وسائط: لا تُدار في M1.
- إعدادات الموقع القديمة (`site.json`): تُنقل يدوياً إلى `youst set`/`setDefaults`.

## 6) إصدار المخطط

كل مخزن يحفظ `schemaVersion`. عند ترقية المخطط لاحقاً:
`youst export` → ترقية → `youst import --mode replace` → `verify`.
