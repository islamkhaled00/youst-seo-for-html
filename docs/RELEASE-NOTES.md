# Release notes

## M5 — Global Settings + SEO Templates (مكتمل)

- `GET/PUT /websites/:wid/settings`: الاسم، الرابط الأساسي، الافتراضيات، وقوالب حسب نوع المحتوى — بتخزين لكل موقع
  (`youst_sites` + RLS) و`website.manage` للتعديل.
- القوالب تُتحقَّق (عناصر نائبة معروفة فقط) وتُطبَّق بالترتيب الصحيح؛ قالب يُنتج فراغاً يسقط للافتراضي بدل أن يهزمه.
- واجهة إعدادات كاملة داخل المحرّر (عربي/إنجليزي، RTL/LTR، معاينة حيّة، منتقي متغيرات، قراءة فقط بلا `website.manage`).
- `POST /websites/:wid/settings/preview` للمعاينة الحيّة بنفس المحلّل (لا يكتب)، و`sep` إعداد مخزَّن.
- `rankmadar apply` يقرأ إعدادات كل موقع على حدة ويطبّقها في HTML الفعلي (JSON + PostgreSQL بموقعين).
- `test:m5-settings` 12/12 · `test:m5-apply` 6/6 · العقد 48/48.

## M4 — المحرّر المدمج (`@rankmadar/editor`)

- حزمة محرّر مستقلة (HTML/CSS/JS بلا إطار عمل ولا CDN) تُقدَّم من المضيف على `/editor`، ويكتبها المثبِّت في `.rankmadar/editor*`.
- تحليل مباشر من المحرك عبر `POST /analysis` (تأخير 400ms، إلغاء الطلبات القديمة، لا تُكتب بيانات).
- درجات SEO/قابلية القراءة، فحوص مفصّلة بمؤشرات أخضر/برتقالي/أحمر/معلوماتي، توصيات، طبقة عربية.
- معاينة مقتطف سطح مكتب/جوال، عدّادات طول، حفظ مع مؤشر تغييرات، تاريخ مراجعات، استعادة بتأكيد.
- عربي/إنجليزي مع RTL/LTR وتبديل لا يفقد التغييرات غير المحفوظة.
- 409 على الكتابة القديمة مع الحفاظ على نص المستخدم، و403 واضح لمفاتيح API بلا صلاحية (كانت 500 — عيب مُغلق).
- أدلة: `test:m4-editor` 10/10 · `test:m4-editor-http` 11/11 · جولة متصفح حقيقية (لقطات في `docs/evidence/m4/`).

## M3 — Universal Installer + Plugin SDK (branch `m3-installer`)

**المثبِّت (`@rankmadar/installer`)**
- كشف المشروع بدليل: WordPress · Next.js · موقع ثابت · عام.
- خطة معلنة قبل أي كتابة (`--dry-run` افتراضي)، وتطبيق **إضافي فقط** داخل المشروع.
- `--apply` · `--upgrade` (يعيد كتابة غير المعدَّل فقط، بنسخة احتياطية) · `--rollback` · `--uninstall` / `--purge`.
- `.rankmadar/manifest.json` ببصمات SHA-256 لكل ملف كتبه المثبِّت — أساس الترقية والتراجع والإزالة الآمنة.
- `--lang ar|en` · فشل واضح عند غياب `--base` في وضع غير تفاعلي.
- لا شبكة، لا قاعدة بيانات، لا لمس لملف قائم، ولا كتابة خارج جذر المشروع.

**SDK (`@rankmadar/plugin-sdk`)**
- `rankmadar-plugin.json` صارم: اسم/إصدار semver/`main`/خطافات من كتالوج مغلق/صلاحيات من كتالوج محدود.
- حِمل مجمَّد لكل معالج · ترتيب حتمي (`order`, ثم الاسم) · عزل كامل (رمي/تعليق ⇒ نتيجة، لا استثناء).
- `metadata:validate` مربوط بالمضيف: رفض ⇒ **400 قبل أي كتابة** (لا نسخة، لا إصدار).
- `RANKMADAR_PLUGIN_DIRS` / `RANKMADAR_PLUGIN_PERMISSIONS` اختيارية؛ إضافة معطوبة أو تطلب صلاحية غير ممنوحة ⇒ **لا يبدأ الخادم**.
- الإضافة لا تستلم اتصال قاعدة بيانات ولا مستودعاً — بيانات فقط، والمضيف يكتب.

**الأدلة (CI)**
- `test:m3-installer` 15/15 · `test:m3-sdk` 10/10 · `test:m3-host` 5/5 (JSON host) · `test:m3-plugin-pg` 5/5 (PostgreSQL + `rankmadar_runtime`) · `test:m3-e2e` 12/12 (حزم محزومة مثبَّتة في مشاريع نظيفة) · `test:m3-install-pg` 3/3.

## M2.1 — Release candidates

**`m2.1-rc` (`0fa1684`)** — Gates 1–4: MFA replay عبر خادمين (10/10) · عزل SEO حقيقي + 409 (8/8) · عطل/تعافٍ/لقطة/إعادة تشغيل (7/7) · مصفوفة 38 PASS.

**`m2.1-rc2`** — نفس الكود مع **أدلة القبول المكتملة** التي كانت ناقصة عند rc:
- قياسات 100 / 1,000 / 10,000 صفحة (لم يكن إلا 200).
- مراجعة أمنية مُنفَّذة لدالة `youst_audit_head()` (ملكية، `search_path`، تأهيل المخطط، إلغاء PUBLIC، صلاحية دنيا، لا SQL ديناميكي، لا إفشاء صفوف، لا كتابة).
- تأكيد أن الاستعادة إلى قاعدة **منفصلة نظيفة** تحفظ بيانات المستأجرين وحالة الأمان وصلاحيات الدور المقيَّد.
- لا يُحرَّك الوسم `m2.1-rc`، ولا يُعاد كتابة تاريخه.

## ما لا يُحتسب في تعادل Yoast

البنية الأمنية (RLS · تدقيق · MFA · تزامن) والمثبِّت وSDK الإضافات **ليست ميزات SEO** ولا تُضاف إلى عدّ التعادل
في `docs/PARITY.md` (الذي يُولَّد آلياً بـ`scripts/parity-stats.mjs`). المحرّر المدمج (M4) سيُسجَّل بقائمة وظائف
مقابلة صريحة: العبارة المفتاحية · عنوان SEO · الرابط · الوصف · معاينة المقتطف · تحليل مباشر · قابلية القراءة ·
توصيات · تاريخ مراجعات · تراجع.

## Keyphrase Distribution — VERIFIED (independent Rust/WASM)

The verdict shown in the editor is produced by `rust/rankmadar-keyphrase-distribution` through WebAssembly,
not by the legacy analyzer. Evidence, all executed:

| gate | result |
|---|---|
| browser matrix (EN + AR x even/uneven/concentrated/missing/not-applicable) | 12/12 |
| session re-analysis (content and keyphrase changed live) | 2/2 |
| API contract (`tests/m7-distribution-http.test.mjs`) | 6/6 |
| aggregate scoring (`tests/m7-distribution-scoring.test.mjs`) | 6/6 |
| packaged artifact (`tests/m7-distribution-package.test.mjs`) | 5/5 |
| benchmark (`scripts/bench-distribution.mjs`) | p50 0.007-0.291 ms, 9,954 docs/s |

CI: run 49326376916, job `browser acceptance (keyphrase distribution)` — `13 passed (17.9s)`;
artifact `browser-evidence` (ID 16774673947, 1.75 MB: per-case PNG + JSON, HTML report, traces).

Scoring: one authoritative contribution. The legacy check is removed on replacement and the Rust
score joins the engine's own aggregate only when applicable, so a not-applicable assessment leaves
the denominator instead of counting as zero.

Known limits: recommendations are produced for English and Arabic content only; the aggregate still
uses the engine's transitional `aggregate()`, scheduled for an independent replacement.
