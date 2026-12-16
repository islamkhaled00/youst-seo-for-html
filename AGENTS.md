# AGENTS.md — تعليمات الوكلاء العاملين على هذا المستودع

أنت تعمل على **RankMadar SEO for HTML**: أداة سيو تعمل على مواقع مبنية مسبقاً.
اقرأ [`PROJECT.md`](PROJECT.md) أولاً — فيه الحالة الحقيقية والخطة.

## 1. بيئة التشغيل

- Node ≥ 20 (تم التطوير على 24). Windows + git-bash، لكن الكود يجب أن يبقى متعدد الأنظمة.
- لا تثبيت تلقائي لمكتبات ثقيلة. الاعتماديات: `esbuild` للبناء و`@playwright/test` للاختبارات فقط.
  محرّك التحليل مكوّن Rust/WASM داخل المستودع (`rust/rankmadar-keyphrase-distribution`)، ولا حزمة تحليل خارجية.
- كل شيء يعمل محلياً على `127.0.0.1`؛ لا مفاتيح ولا خدمات خارجية في الاختبارات.

## 2. قبل أي تعديل

```bash
npm install
npm run test:all        # يجب أن يبقى أخضر بعد تعديلك
```

## 2.5 أين يوجد التنفيذ الآن (مهم)

`engine/` و`lib/` في الجذر صارت **shims** تعيد التصدير من `packages/rankmadar-core/src/`.
عدّل **دائماً** في `packages/rankmadar-core/src/...`. أي تعديل في الجذر سيُمحى أو ينفصل.
`packages/rankmadar-store` (السجلات) و`packages/rankmadar-cli` (الأوامر) مستقلتان بنفس المنطق.

## 3. قواعد إلزامية

1. **لا تكتب على صفحة إلا مع `.bak`** وقراءة كاملة أولاً. أي أداة تعديل جديدة تتبع نفس النمط (`writeWithBackup`).
2. **لا تحذف حكماً لأنه «مزعج»**: كل حكم له معرّف (`ar/...`, `head/...`) ومصدره مذكور.
3. **الصدق في القياس**: إن لم يكن هناك قياس، قل `غير مقاس` أو `غير متصل` — لا تقدير يُقدَّم كحقيقة.
   (`verdict(null) → unmeasured`).
4. **الأرقام تُحسب من الملفات** عبر نفس المسار (`lib/page-row.mjs`) لا بمسارات موازية.
5. **الواجهة عربية RTL**، التصميم الحالي بنمط ووردبريس؛ لا تغيّر الهوية.
6. **لا تثبيت محدّدات قالب في الكود**: أضفها إلى `rankmadar.map.json` (`content.region`, `type.table`, …).
7. **الأداء**: أي مسح للموقع يمر عبر `listSitePages` + الكاش (`lib/index-cache.mjs`)؛ ولا تعيد قراءة ملفات ثابتة.
8. **الأمان**: لا أسرار في المستودع. أي جالب لروابط خارجية يجب أن يحجب الشبكات الخاصة (SSRF) قبل النشر العام.

## 4. أين تضيف ماذا

| تريد | المكان |
|---|---|
| حكم تحليل جديد | مكوّن Rust/WASM: `rust/rankmadar-keyphrase-distribution/src/*.rs` ثم `packages/rankmadar-core/src/lib/independent-analysis.mjs` |
| قياس نص/كلمة/محتوى | `lib/render-text.mjs` · `lib/content-region.mjs` |
| فحص عابر للصفحات | `lib/cross.mjs` (ثم أضف المؤشر في `admin/admin.js` → `renderCross`) |
| تحقق بيانات مهيكلة | `lib/schema-validate.mjs` |
| قياس بالبكسل/المتصفح | `lib/cdp.mjs` (WebSocket مدمج، بلا مكتبات) |
| جوجل (فهرسة/أداء) | `lib/gsc.mjs` · `lib/psi.mjs` |
| إصلاح آلي | `cli/fix-issues.mjs` (قاعدة + معاينة + `--apply`) |
| سجلات/مراجعات | `packages/rankmadar-store/src/base-store.mjs` |
| أمر بناء جديد | `packages/rankmadar-cli/src/index.mjs` |
| API جديد | `server/serve.mjs` (أضف توكن للكتابة، وكاش للقراءة الثقيلة) |

## 5. نمط الاختبارات

- ملف لكل وحدة: `tests/<name>.test.mjs`، يطبع `✓ …` ثم `ALL n CHECKS PASSED`.
- أضف سكربت `test:<name>` وأضِفه في نهاية `test:all` — لا تكسر الترتيب.
- الاختبارات لا تحتاج شبكة؛ سيرفر وهمي على منفذ حر (لا منافذ ثابتة — هذا كان عيباً سابقاً).

## 6. تعريف «تمّ»

- `npm run test:all` يخرج بـ0.
- الرقم أو السلوك الجديد مذكور في `README-AR.md` **و**`docs/evidence/*.md` بدليل تشغيل.
- إن كان هناك حدّ أو اعتماد على مفتاح: مكتوب في `docs/limits.md` والواجهة تقول ذلك صراحةً.
