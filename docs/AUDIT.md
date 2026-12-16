# AUDIT — فحص المستودع قبل أي تعديل (2026-12-11)

> كل رقم هنا من أمر شُغِّل فعلاً. لا شيء «مُقدَّر». ما لم يُقَس مكتوب `unverified`.

## 1. الجرد

| المجلد | ملفات | أسطر (JS/MJS) |
|---|---|---|
| `engine/` | 7 | 1,219 |
| `lib/` | 14 | 1,163 |
| `cli/` | 28 | 2,139 |
| `server/` | 2 | 963 |
| `admin/` | 3 | 1,415 |
| `tests/` | 17 | 1,467 |
| `packages/` | 7 | 394 |
| **الإجمالي** | — | **~8,760** |

- **41 مساراً** في `server/serve.mjs`، منها **33 نقطة API**:
  `page · pages · pages-info · save · restore · rollback · changes · bulk-plan · bulk-apply · cross · schema · schema-preview · seo-meta-all · title-width · redirects · link-suggest · fetch · crawl · psi · gsc · media · media-meta · media-del · upload · product-save · product-del · products · factories · projects · authors · site · page-scan`.
- **19 حزمة اختبار** — `npm run test:all` → **exit=0** (قياس: 18 سطر «PASSED» + parity + bundle smoke).
- الاعتماديات: `esbuild` للبناء فقط. محرّك التحليل مكوّن Rust/WASM داخل المستودع؛ حزمة `yoastseo` أُزيلت
  من الشجرة ومن وقت التشغيل (u3)، ولم يبقَ سوى ذكر تاريخي في ملفات القياس المؤرَّخة.

## 2. ما تغيّر في هذه الجولة (إثبات الاستقلال)

كان `packages/rankmadar-core` مُغلِّفاً يشير إلى `../../../engine` — أي **لا يُثبَّت خارج المستودع**.
الآن:

| قبل | بعد |
|---|---|
| `packages/rankmadar-core/src/index.mjs` → `require('../../../engine/entry.js')` | `require('./engine/entry.js')` — النسخة داخل الحزمة |
| `engine/*.js` و`lib/*.mjs` هي التنفيذ | **shims** بسطرين تعيد التصدير من الحزمة (مصدر واحد) |
| `packages/rankmadar-next` يستورد `../../rankmadar-core/src/index.mjs` | يستورد `@rankmadar/core` (اعتمادية حقيقية) |

**دليل التثبيت المستقل (خارج المستودع بالكامل):**

```
npm pack                       → rankmadar-core-1.0.0.tgz · 38.2 kB · 23 ملفاً · 118.4 kB مفكوك
npm i <tgz> في مجلد فارغ      → added 46 packages in 10s
node probe.mjs (صفحة حقيقية)  → seoChecks 18 · readability 7 · words 554 · descLen 140 · patched true
npm pack rankmadar-next             → 3 ملفات
npx rankmadar-next --site site      → pages 1 · changed 1 · sitemap written
                                  /blog/ · title, description, canonical, og:title, og:description, og:type, og:url, twitter:card
```

## 3. الفجوات الحقيقية (مرتبة بالخطر) — محدَّثة بعد M1

| # | الفجوة | الأثر | دليل |
|---|---|---|---|
| 1 | ~~لا تخزين دائم للبيانات~~ **أُغلقت في M1** | `rankmadar-data/` مصدر الحقيقة؛ `rankmadar apply` يعيد القيم بعد كل بناء | 16/16 فحص قبول: إعادة بناء كاملة ثم استعادة متطابقة بايت-ببايت |
| 2 | **لا مصادقة ولا عزل مستأجرين** | لا يمكن تشغيله لعملاء | السيرفر على `127.0.0.1` + توكن واحد لكل تشغيل |
| 3 | ~~SSRF غير محجوب~~ **أُغلقت في M1** | جالب آمن: بروتوكولات · شبكات خاصة · IPv4-mapped · تثبيت IP بعد DNS · تحويلات | `tests/ssrf.test.mjs` — 10 فحوص ناجحة |
| 4 | **`withRankMadar()` يعتمد على `done` في Webpack** | قد يسبق اكتمال كتابة `out/` | موثَّق في `docs/PLUGIN.md`؛ البديل CLI |
| 5 | **لا سجل تدقيق ولا مراجعات** — فقط `.bak` | لا «من عدّل ماذا ومتى» | لا جدول أحداث |
| 6 | **محولات ناقصة**: Nuxt/Astro/Vite/Express/Laravel/Django/ASP.NET | المطلوب في البريف | الموجود: Next + CLI فقط |
| 7 | **GSC/PSI/CrUX غير متصل** (كود جاهز) | لا فهرسة/أداء حقيقي | الشارة تقول «غير متصل» |
| 8 | **IndexNow غير منفّذ** | لا إبلاغ فوري | لا أثر في الكود |
| 9 | **651 عنواناً > 60 حرفاً · 597 وصفاً > 160** | تحسين يدوي | تقرير الإصلاح بعد الحد الآمن |
| 10 | **317 يتيماً · 794 زوجاً متشابهاً** | قرار محتوى | `reports/cross-audit.json` |

## 4. مخاطر تقنية داخلية (ليست عيوباً وظيفية)

- `admin/admin.js` ملف واحد ~105 KB — يعمل، لكن التوسّع فيه يزيد خطر الانحدار.
- `lib/` و`engine/` نُسخت إلى الحزمة **بشكل مادي الآن**؛ أي تعديل مستقبلي يجب أن يحدث في `packages/rankmadar-core/src/` وإلا ستنفصل النسختان (الشيم يمنع الاختلاف اليوم لأنه يعيد التصدير).
- `reports/` مستثنى من Git — لا سجل تاريخي للأرقام داخل المستودع (التوثيق في `docs/evidence/`).

## 5. ما لم يُتَحقَّق منه (unverified)

- أن `withRankMadar()` يعمل فعلياً داخل مشروع Next حقيقي (لم يُجرَّب إلا `processOutput` + CLI).
- أن CrUX يرجّع بيانات لأصل `madeinegyptgate.com` (يحتاج مفتاحاً، وقد يرجع «لا بيانات»).
- أن التعديلات تبقى بعد إعادة بناء الموقع الأصلي — **متوقع أن تُمحى** (فجوة #1) ولم يُختبر على مولّد حقيقي.
- أن 317 صفحة يتيمة غير قابلة للوصول فعلاً (قد تصل عبر مراكز محافظات غير مرصودة في عدّ الروابط).
