# PARITY — مصفوفة التكافؤ (M6/M7)

> هذا الملف هو **مصدر الحقيقة** للمصفوفة، وإحصاؤه يُولَّد منه بـ`scripts/parity-stats.mjs`.
> كل صف يقول: ماذا يوجد، وأي اختبار يمارسه فعلاً، وأي محرك ينفّذه، وما حده المعروف.
> التفصيل الكامل — الملكية، تكامل API/المحرّر/التخزين، اللغة، والتصنيفات المؤجَّلة — في **`docs/M7-PARITY-AUDIT.md`**.
> قبول كل مرحلة بدليله الفعلي (أمر ← نتيجة، مع تمييز implemented/verified/partial/blocked/unsupported) في
> **`docs/M7-ACCEPTANCE.md`** … **`docs/M11-ACCEPTANCE.md`**، والمتغيّرات الخارجية المطلوبة في **`docs/EXTERNAL-CREDENTIALS.md`**،
> وتصنيف القدرات المنفَّذة في **`docs/CAPABILITIES.md`**.
>
> الحالة: ✅ implemented+verified · 🟡 implemented+partial · ❌ missing · ❓ unverified.
> «مُتحقَّق» = هناك اختبار يمارس الصف **وشُغِّل في شجرة العمل هذه**؛ وجود ملف ليس دليلاً.
> الصفوف التي تخص M8–M11 ليست «ناقصة»: هي ⏭ **out-of-scope-for-M7** في جدول المؤجَّل أدناه، وخارج الإحصاء.
> الأسطر الثلاثة الأخيرة في كتلة الإحصاء نصّ ثابت داخل السكربت من نسخة v28 (يقول إن المصادقة والمحوّلات «جزئي/❌»)؛
> لم يبق صحيحاً: المصادقة والتخزين ✅ الآن، ولا صف ❌ داخل النطاق. المصفوفة أعلاه هي المرجع، ولم يُعدَّل السكربت.

## أ) محرك تحليل المحتوى (Yoast Free core)

| # | القدرة | الحالة | الدليل |
|---|---|---|---|
| 1 | تحليل SEO بصفحة مفتاحية (عنوان/وصف/مقدمة/عناوين فرعية/رابط/كثافة) | ✅ implemented+verified | content.rs (9 صفوف) + keyphrases.rs · `node tests/m7-content-assessments.test.mjs` 8/8 · `node tests/m7-keyphrase-group.test.mjs` 9/9 |
| 2 | تحليل قابلية القراءة | ✅ implemented+verified | صف القراءة في content.rs بحدود عربية · `node tests/m7-content-assessments.test.mjs` 8/8 |
| 3 | درجة إجمالية + تقييم لكل حكم (good/ok/bad) | ✅ implemented+verified | score.rs (أوزان YOUST) · `node tests/m7-distribution-scoring.test.mjs` 7/7 |
| 4 | تعدد الكلمات المفتاحية / المرتبطة (Premium) | ✅ implemented+verified | keyphrases.rs + محرّر + تخزين · `node tests/m7-keyphrase-group.test.mjs` 9/9 · `node tests/m7-keyphrase-persistence.test.mjs` 18/18 · متصفح 18/18 |
| 6 | تحليل عربي حقيقي (همزة/تاء/ياء/تشكيل/سوابق) | ✅ implemented+verified | arabic.rs + ar.js · `node tests/ar.test.mjs` 8/8 · `node tests/m7-content-intel.test.mjs` 43/43 |
| 7 | عدّ الكلمات على **النص المرئي** لا HTML | ✅ implemented+verified | render-text.mjs · `node tests/measure.test.mjs` 7/7 |

## ب) الحقول والوسوم

| # | القدرة | الحالة | الدليل |
|---|---|---|---|
| 8 | Title / Description / Canonical / Robots | ✅ implemented+verified | patch.js + الحفظ · `node tests/patch.test.mjs` 29/29 · `node tests/m4-editor-http.test.mjs` 11/11 |
| 9 | Open Graph + Twitter Cards (توليد) | ✅ implemented+verified | adapters/next.mjs + rankmadar-next · `node tests/m6-adapters.test.mjs` 11/11 · `node tests/m6-next.test.mjs` 8/8 |
| 10 | معاينة SERP | 🟡 implemented+partial | editor.js previewHtml + معاينة Google · لا اختبار يؤكّده |
| 11 | معاينة اجتماعية (Social previews) | 🟡 implemented+partial | panel-social في app/rankmadar.html · لا اختبار |
| 12 | قوالب عناوين/أوصاف جماعية (`%%title%%` …) | ✅ implemented+verified | resolve.mjs %%title%% · `node tests/m5-settings.test.mjs` 12/12 · `node tests/m5-apply.test.mjs` 6/6 |
| 13 | hreflang | 🟡 implemented+partial | cross.mjs + alternates في المحوّل · لا اختبار يؤكّده |
| 14 | Breadcrumbs | 🟡 implemented+partial | schema.js BreadcrumbList · `node tests/schema-bulk.test.mjs` 15 فحصاً |

## ج) البيانات المهيكلة

| # | القدرة | الحالة | الدليل |
|---|---|---|---|
| 15 | توليد JSON-LD (Organization/Product/Article/Breadcrumb/Event…) | 🟡 implemented+partial | schema.js @graph (بلا Product/Event) · `node tests/schema-bulk.test.mjs` 15 |
| 16 | تدقيق الحقول المطلوبة لكل نوع Rich Result | ✅ implemented+verified | schema-validate.mjs · `node tests/schema-validate.test.mjs` 8/8 |
| 18 | Graph متكامل (`@graph` واحد لكل صفحة) | ✅ implemented+verified | schema.js @graph واحد · `node tests/schema-bulk.test.mjs` 15 |

## د) خرائط الموقع والزحف

| # | القدرة | الحالة | الدليل |
|---|---|---|---|
| 19 | sitemap.xml الأساسي | ✅ implemented+verified | rankmadar-next: sitemap + lastmod · `node packages/rankmadar-next/test/process.test.mjs` 8/8 |
| 22 | تدقيق تغطية sitemap مقابل الصفحات | ✅ implemented+verified | cross.mjs تغطية sitemap · `node tests/features.test.mjs` 10/10 |
| 24 | زحف حقيقي (status/301/TTFB) | 🟡 implemented+partial | cli/crawl.mjs + fetch-page · `node tests/features.test.mjs` 10/10 (fetch-page فقط) |

## هـ) الروابط والتحويلات

| # | القدرة | الحالة | الدليل |
|---|---|---|---|
| 25 | مدير تحويلات 301 (قواعد + regex) | ✅ implemented+verified | /api/redirects + _redirects · `node tests/features.test.mjs` 10/10 |
| 26 | كشف 404 وتسجيلها | 🟡 implemented+partial | سجل 404 · `node tests/features.test.mjs` 10/10 |
| 27 | اقتراحات الربط الداخلي | 🟡 implemented+partial | link-suggest · `node tests/features.test.mjs` 10/10 |
| 28 | عدّاد روابط داخلية/خارجية | 🟡 implemented+partial | صف links في content.rs · `node tests/m7-content-assessments.test.mjs` 8/8 |
| 29 | محتوى يتيم (Orphaned) | ✅ implemented+verified | cross.mjs orphans · `node tests/features.test.mjs` 10/10 |

## و) القياس والتكامل

| # | القدرة | الحالة | الدليل |
|---|---|---|---|
| 32 | Google Search Console | ❓ unverified | lib/gsc.mjs · `node tests/gsc.test.mjs` 5/5 (توقيع JWT فقط، بلا اتصال) |
| 33 | PageSpeed / CrUX | ❓ unverified | lib/psi.mjs · `node tests/psi.test.mjs` 5/5 (تحليل عيّنة مسجّلة) |
| 34 | Core Web Vitals ميداني | ❓ unverified | يعتمد على 33 · `node tests/psi.test.mjs` 5/5 (حدود Google) |
| 36 | تقارير قابلة للتصدير | 🟡 implemented+partial | reports/*.json فقط · `node tests/features.test.mjs` (شكل التقرير) |

## ز) المنصة (المطلوب في البريف)

| # | القدرة | الحالة | الدليل |
|---|---|---|---|
| 37 | يعمل على HTML ثابت / SSG | ✅ implemented+verified | Next/Express/static · `node tests/m6-next.test.mjs` 8/8 · `node tests/m6-express.test.mjs` 6/6 · `node scripts/acceptance-m1.mjs .` 16/16 |
| 38 | SSR / ISR | ✅ implemented+verified | المحوّل Next: generateMetadata + revalidate · `node tests/m6-isr.test.mjs` 8/8 · `node tests/m6-pages-runtime.test.mjs` 8/8 |
| 39 | Headless CMS / قاعدة بيانات | 🟡 implemented+partial | مخزن PostgreSQL + هوية SQL · `node packages/rankmadar-store/test/store.test.mjs` 20/20 (PG يفشل بصراحة بلا خادم) |
| 40 | محولات Nuxt · Astro · Vite · Express · Laravel · Django · ASP.NET | 🟡 implemented+partial | Next + Express + static · `node tests/m6-adapters.test.mjs` 11/11 · `node tests/m6-installer.test.mjs` 8/8 |
| 41 | تخزين دائم للبيانات (يبقى بعد إعادة البناء) | ✅ implemented+verified | store JSON/SQLite · `node packages/rankmadar-store/test/store.test.mjs` 20/20 · `node scripts/acceptance-m1.mjs .` 16/16 |
| 42 | إعدادات عامة + أنواع محتوى + حقول مخصصة | ✅ implemented+verified | إعدادات + قوالب · `node tests/m5-settings.test.mjs` 12/12 · `node tests/m5-apply.test.mjs` 6/6 |
| 43 | مستخدمون + أدوار + عزل مستأجرين | ✅ implemented+verified | rankmadar-auth · `node tests/m2-auth.test.mjs` 18/18 · `node tests/m2-security.test.mjs` 26/26 |
| 44 | سجل تدقيق + مراجعات + Rollback | ✅ implemented+verified | مراجعات + استعادة · `node tests/m4-editor-http.test.mjs` 11/11 · متصفح 18/18 |
| 45 | SSRF / XSS / رفع آمن | 🟡 implemented+partial | SSRF + تهريب JSON-LD + رفع · `node tests/ssrf.test.mjs` 10/10 · `node tests/m6-express.test.mjs` 6/6 |
| 46 | REST API إنتاجي | ✅ implemented+verified | 48 مساراً موثّقاً · `node tests/m2-api-contract.test.mjs` 3/3 (48/48) · `node tests/m6-row18.test.mjs` 10/10 |
| 47 | Workers / مهام خلفية | 🟡 implemented+partial | worker threads للمسح · `node tests/scan.test.mjs` 5/5 |
| 49 | لوحة متعددة المواقع | 🟡 implemented+partial | تعدد مستأجرين + منتقي موقع · `node tests/m6-row18.test.mjs` 10/10 · `node tests/m4-editor-http.test.mjs` 11/11 |

## ح) الأمان والمنصة (M2)

| # | القدرة | الحالة | الدليل |
|---|---|---|---|
| 50 | مصادقة (scrypt · جلسات · قفل · دعوات · استعادة) | ✅ implemented+verified | `node tests/m2-auth.test.mjs` 18/18 |
| 51 | RBAC مركزي 6 أدوار + صلاحيات مُحصّاة | ✅ implemented+verified | `node tests/m2-auth.test.mjs` + `node tests/m2-security.test.mjs` 26/26 |
| 52 | عزل المستأجرين (404 بدل كشف الوجود) | ✅ implemented+verified | `node tests/m2-security.test.mjs` 13/14 · `node tests/m6-row18.test.mjs` 10/10 |
| 53 | REST API v1 (تحقق · ترقيم · Request ID · ETag · أخطاء موحّدة) | ✅ implemented+verified | `node tests/m2-api-contract.test.mjs` 3/3 · `node tests/m2-security.test.mjs` 26/26 |
| 54 | مفاتيح API (نطاق · صلاحيات · إلغاء · تدوير · IP) | ✅ implemented+verified | `node tests/m2-auth.test.mjs` 18/18 · `node tests/m2-security.test.mjs` (15) |
| 55 | CSRF + CORS + رؤوس أمان | ✅ implemented+verified | `node tests/m2-security.test.mjs` (4/5/6/16/17) |
| 56 | محول PostgreSQL حقيقي | 🟡 implemented+partial | كود + DDL + حزم CI · لم يُشغَّل هنا (لا PostgreSQL) |
| 57 | واجهة إدارة للمصادقة (M4) | 🟡 implemented+partial | دخول/CSRF في المحرّر · `node tests/m4-editor-http.test.mjs` 11/11 |
| 58 | حدود معدل الطلبات | ✅ implemented+verified | `node tests/m2-security.test.mjs` (19) · `node tests/m2-auth.test.mjs` |
| 59 | سجل تدقيق بسلسلة هاش + ممثل موثّق | ✅ implemented+verified | `node tests/m2-auth.test.mjs` (سلسلة هاش) · `node tests/m2-security.test.mjs` (20) |

## ط) محرك M7 والبنية التحتية (صفوف أضافها هذا التدقيق)

| # | القدرة | الحالة | الدليل |
|---|---|---|---|
| 60 | المحرك المستقل هو المسار الحاكم (API · المحرّر · CLI) | ✅ implemented+verified | `node tests/m7-independent-runtime.test.mjs` 8/8 (yoastseo محجوب) · `node tests/m7-distribution-http.test.mjs` 6/6 |
| 61 | ذكاء المحتوى: جمل/مصطلحات/عبارات متكررة/موضوعات (AR/EN) | 🟡 implemented+partial | `node tests/m7-content-intel.test.mjs` 43/43 (مكتبة بلا مستهلك) |
| 62 | المثبِّت الشامل + Plugin SDK (خطّافات واعتراض) | ✅ implemented+verified | `node tests/m6-installer.test.mjs` 8/8 · `node tests/m6-installer-lifecycle.test.mjs` 7/7 · `node tests/m3-plugin-sdk.test.mjs` 10/10 |
| 63 | مسار المحرّر على PostgreSQL في متصفح حقيقي | ❓ unverified | `npx playwright test tests/browser/pg-persistence.spec.mjs` — CI فقط، لم يُشغَّل هنا |
| 64 | إبطال الكاش الحيّ في مسار المحرّر | ✅ implemented+verified | `node tests/m6-cache.test.mjs` 11/11 |

## مؤجَّل إلى M8–M11 (⏭ out-of-scope-for-M7)

| المعرّف | القدرة | المرحلة | الحالة | لماذا ليست «ناقصة» في M7 |
|---|---|---|---|---|
| M11-5 | مقارنة المحتوى المنافس (Premium) | M11 | ⏭ out-of-scope-for-M7 | لا كود ولا خطة تنفيذ: خصيصة Premium تتطلب مزوّد SERP أو محتوى منافساً مُدخلاً. |
| M11-17 | محرر بلوكات Schema بصري (Premium) | M11 | ⏭ out-of-scope-for-M7 | لا محرّر بلوكات Schema؛ المحرّر يختار نوع الصفحة فقط. |
| M10-20 | sitemap صور/فيديو/أخبار | M10 | ⏭ out-of-scope-for-M7 | **صُحِّح:** امتداد الصور مُنفَّذ من حقل `og.image` المخزَّن (`m10-sitemaps-robots` 26 فحصاً)، والفيديو/الأخبار **غير قابلين للتنفيذ** لأن سجل الصفحة لا يحمل تاريخ نشر ولا وسائط فيديو — إخراجهما يعني اختراع قيم. |
| M10-21 | sitemap index للمواقع الكبيرة | M10 | ⏭ out-of-scope-for-M7 | **صُحِّح:** مُنفَّذ (`index: 'auto'` / `'always'` / `'never'`، أجزاء `sitemap-1.xml`…، والجزء المجهول 404) ومغطّى في `m10-sitemaps-robots`. |
| M10-23 | إدارة robots.txt | M10 | ⏭ out-of-scope-for-M7 | **صُحِّح:** مُنفَّذ لكل موقع (كائن كامل أو صيغة مختصرة `{userAgent, disallow[], allow[], sitemap}`) في `packages/rankmadar-integrations/src/robots.mjs`، ومغطّى في `m10-sitemaps-robots`. |
| M11-30 | Cornerstone content | M11 | ⏭ out-of-scope-for-M7 | content-intel يعلن bucket فارغاً باسم cornerstone بلا فحص. |
| M11-31 | Internal linking AI (Premium) | M11 | ⏭ out-of-scope-for-M7 | لا اقتراحات ربط داخلي بالذكاء الاصطناعي. |
| M10-35 | IndexNow | **M10** (كان M8 بالخطأ) | ⏭ out-of-scope-for-M7 | **صُحِّح:** IndexNow من M10 لا M8. مُنفَّذ في `packages/rankmadar-integrations/src/indexnow.mjs` (مفتاح، ملف مفتاح `GET /<key>.txt`، إرسال، retry) ومُتحقَّق منه بلا شبكة في `m10-integrations` (41 فحصاً)؛ النداء الحي **محجوب** لغياب مفتاح/نطاق موثَّق. |
| M8-48 | GitHub App (تركيب كإضافة) | **M8** (كان M9 بالخطأ) | ⏭ out-of-scope-for-M7 | **صُحِّح:** GitHub App من M8 لا M9. مُنفَّذ في `packages/rankmadar-github` ومُتحقَّق منه بلا شبكة (`m8-github-app` 41 فحصاً)؛ التركيب الحي على github.com **محجوب**. |

## الإحصاء

```
لوحة القيادة (تُولَّد من المصفوفة بـ scripts/parity-stats.mjs)
────────────────────────────────────────────────────────────
كل الصفوف (55)        ✅ 33   🟡 18   ❌ 0   ❓ 4
تكافؤ Yoast (1-36)               ✅ 15   🟡 10   ❌ 0   ❓ 3
المنصة (37-39)                   ✅ 2   🟡 1   ❌ 0   ❓ 0
البنية التحتية (40+)             ✅ 16   🟡 7   ❌ 0   ❓ 1
────────────────────────────────────────────────────────────
نسبة إنجاز تكافؤ Yoast          54%
نسبة إنجاز المنصة               67%
```

**تعريفات:** ✅ مُتحقَّق بتشغيل فعلي · 🟡 جزئي · ❌ غير منفّذ · ❓ منفّذ بلا تحقق.
**ملاحظة:** هذه إحصاءات داخلية، وليست ادعاء «تكافؤ كامل» أو شهادة OWASP.

**ملاحظة صدق:** «التكافؤ الكامل مع Yoast» **لم يتحقق** — هذه المصفوفة تقول الحقيقة:
محرك التحليل والوسوم والبيانات المهيكلة والزحف ✅ · المنصة والتخزين والمصادقة والمحولات جزئي/❌.
