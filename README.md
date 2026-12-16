# RankMadar SEO for HTML

أداة سيو تعمل على **مواقع HTML المبنية مسبقاً** (SSG / مخرجات Build) — ليست إضافة ووردبريس.
تحلّل كل صفحة بمنطق مكافئ لـ Yoast SEO (محرّك Rust/WASM داخل المستودع — لا حزمة تحليل خارجية)، وتسمح بتحرير الوسوم والمحتوى
والحفظ بأمان (`.bak` لكل صفحة)، وتقيس ما لا يُقاس من الملفات وحدها (متصفح حقيقي، CrUX، Search Console).

- **19 حزمة اختبار** — كلها ناجحة (`npm run test:all`)
- **8,378 صفحة** جرى عليها التحليل والقياس فعلياً (موقع Made in Egypt Gate)
- تقرير الحالة الكامل: [`PROJECT.md`](PROJECT.md) · تعليمات الوكلاء: [`AGENTS.md`](AGENTS.md) · التركيب: [`docs/PLUGIN.md`](docs/PLUGIN.md)
- الفحص والتكافؤ والخطة: [`docs/AUDIT.md`](docs/AUDIT.md) · [`docs/PARITY.md`](docs/PARITY.md) · [`docs/ROADMAP.md`](docs/ROADMAP.md)

## الاسم: من Youst إلى RankMadar

المنتج كان يُسمى **Youst SEO for HTML**. هذه النسخة تحمل الاسم **RankMadar**، والترحيل آمن:
كل معرّف يلمس بيانات العميل أو سطر أوامره يُقرأ بالاسمين.

| قديم | جديد | ما يحدث لنسخة قديمة |
| --- | --- | --- |
| `youst` | `rankmadar` | أمر `youst` مثبَّت كاسم بديل لنفس البرنامج، ويطبع سطر إهدار |
| `YOUST_*` | `RANKMADAR_*` | المتغيّر القديم ما زال يُقرأ مع تحذير مرة واحدة |
| `yse_sid` | `rm_sid` | الجلسة القديمة تُلغى ويُطلب تسجيل دخول مرة واحدة (لا تُقبل مرة أخرى) |
| `youst-seo.json` / `.db` / `youst-identity.json` | `rankmadar-seo.json` / `.db` / `rankmadar-identity.json` | يُقرأ الملف القديم إن لم يوجد الجديد، ويُكتب الجديد |
| `./youst-data` · `.youst/` | `./rankmadar-data` · `.rankmadar/` | مجلد قديم موجود يُستخدم كما هو |
| `@youst/*` | `@rankmadar/*` | ترحيل الحزم — لم يُنشر شيء، فلا مستهلك خارجي |

```bash
rankmadar migrate --store ./rankmadar-data --dry-run   # يطبع الخطة، لا يكتب شيئاً
rankmadar migrate --store ./rankmadar-data             # نسخة احتياطية ثم ترحيل ثم تحقّق
```

الجدول الكامل (كل معرّف، وما ينكسر، والبديل الدقيق): [`docs/REBRAND-MIGRATION.md`](docs/REBRAND-MIGRATION.md)
· كل اسم قديم متبقٍّ ومبرّره: [`docs/REBRAND-LEGACY-AUDIT.md`](docs/REBRAND-LEGACY-AUDIT.md)

## M1 — تعديلات تبقى بعد إعادة البناء

```bash
npx rankmadar init  --site dist --store rankmadar-data --base https://client.example
npx rankmadar apply --site dist --store rankmadar-data          # أو --dry-run
npx rankmadar verify --site dist --store rankmadar-data         # exit 0 = لا انحراف
```

التعديلات تُخزَّن في `rankmadar-data/` (JSON أو SQLite) مع **مراجعات وتراجع**،
فلا يمحوها `rebuild` — مُثبت على موقع مستقل: 16/16 فحص قبول.

## M2 — خادم آمن (مصادقة · صلاحيات · عزل)

```bash
node server/m2.mjs                       # API v1 على http://127.0.0.1:4757/api/v1
curl -s localhost:4757/api/v1/health
curl -s -X POST localhost:4757/api/v1/auth/setup -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"…","orgName":"Org","website":{"name":"Site"}}'
npm run test:m2-auth && npm run test:m2-security && npm run accept:m2
```

التفاصيل: [`docs/API.md`](docs/API.md) · [`docs/AUTHENTICATION.md`](docs/AUTHENTICATION.md) · [`docs/TENANT-ISOLATION.md`](docs/TENANT-ISOLATION.md)

## التركيب على موقع عميل (بدل التشغيل المحلي)

```bash
# أي مولّد ثابت: يولّد الوسوم الناقصة + sitemap، ولا يلمس الموجود
npx rankmadar-next --site dist --base https://client.example

# Next.js
import { withRankMadar } from '@rankmadar/next';
export default withRankMadar({ output: 'export' }, { base: 'https://client.example' });
```

مقيس: 60 صفحة مجرَّدة الوسوم → 60 تغييراً في 4.0s · تشغيل ثانٍ 0 تغييرات.

## البدء السريع

```bash
npm install
npm run build            # يبني dist/youst-engine.js
node server/serve.mjs --site "E:/path/to/built-site" --port 4757
# ثم افتح http://127.0.0.1:4757/__rankmadar/admin
```

أوامر مساعدة:

```bash
npm run init            # يفحص موقعاً مبنياً ويكتب rankmadar.map.json
npm run cross           # فحص شامل (تكرار · يتيمة · hreflang · noindex · محتوى رقيق)
npm run schema          # مدقق JSON-LD بالحقول المطلوبة
npm run title-width     # عرض العنوان بالبكسل في متصفح حقيقي
npm run profile         # قبل/بعد لقياس النص المرئي
npm run fix             # معاينة الإصلاحات الميكانيكية (بلا كتابة)
npm run fix:apply       # تطبيقها مع .bak
```

## الرخصة

GPL-3.0-or-later. الأداة لم تعد تعتمد على حزمة `yoastseo` (أُزيلت مع المحرّك المستقل)؛ الرخصة كما هي. انظر [`LICENSE`](LICENSE).
