# AGENT BRIEF — من أداة إلى إضافة تُركَّب على أي موقع

> **One-line in English:** RankMadar is a Yoast-equivalent SEO analyzer + editor for *pre-built* HTML sites.
> The task is to turn it into (1) an npm-installable build plugin and (2) a repo-level GitHub App,
> so it can be "installed like Yoast" on any custom-code site.

---

## 1. ما هو موجود اليوم (لا تعِد بناءه)

مستودع عامل بإصدار v28 يعمل على 8,378 صفحة حقيقية:

- `engine/` — واجهات مساعدة بلا محرّك: وسوم الرأس (`patch.js`)، التعريب (`i18n.js`)، النص العربي (`ar.js`)،
  قراءة الحقول (`html.js`)، ومدخل حزمة المتصفح (`browser.js`). التحليل نفسه في `@rankmadar/core` — مكوّن Rust/WASM
  (`packages/rankmadar-core/src/lib/independent-analysis.mjs`).
- `lib/` — قياس النص **المرئي**، منطقة المحتوى من خريطة الموقع، فحص شامل، مدقق Schema، CDP للقياس بالبكسل، GSC/PSI.
- `cli/` — `init` · `cross-audit` · `fix-issues` · `dedupe-titles` · `title-width` · `crawl` · `gsc` · `psi`.
- `server/` + `admin/` — لوحة إدارة عربية RTL بنمط ووردبريس، تحرير وحفظ آمن (`.bak`).
- `tests/` — **19 حزمة**، كلها تعمل عبر `npm run test:all`.

## 2. المهمة الجديدة

مواقع «البرمجة الخاصة» (Next.js / Astro / Hugo / HTML مبني) **لا تمنح hooks كووردبريس**.
لذلك «الإضافة» تُنفَّذ بثلاثة أشكال، بهذا الترتيب:

### (أ) حزمة بناء — `packages/rankmadar-next`
`npm i -D @rankmadar/next` في مشروع العميل، تعمل وقت البناء:
- توليد `<title>` / description / canonical / OG / hreflang لكل صفحة من بياناتها.
- توليد JSON-LD (Product · Organization · BreadcrumbList · Article) مع الحقول المطلوبة.
- توليد/تحديث `sitemap.xml` مع `lastmod`.
- تعطيل توليد وسم إذا وُجد يدوياً (`onlyMissing` افتراضياً).

### (ب) خطوة CI عامة — `packages/rankmadar-cli`
`npx rankmadar build --site dist` — نفس العمل لأي مولّد (Hugo/11ty/Jekyll/HTML يدوي)،
تعمل داخل GitHub Actions، وتُنشر تقاريرها كـartifact.

### (ج) تطبيق GitHub — `apps/github-app` ⭐
العميل يضغط **Install**، يختار المستودع، فتصبح الأداة قادرة على:
- قراءة الموقع من المستودع، تحليله، واقتراح تعديلات.
- فتح **Pull Request** بالتعديلات (لا دفع مباشر على main).
- Webhook بعد النشر لإعادة الفحص (تحقق ما بعد النشر).

## 3. معمار الهدف

```
packages/
  rankmadar-core/     المحرك + القياس + الفحص (مصدر واحد؛ بلا كتابة ملفات)
  rankmadar-next/     إضافة بناء Next.js (App/Pages Router)
  rankmadar-cli/      rankmadar build | audit | fix --site <dir>
apps/
  api/            Fastify: مصادقة · أدوار · مواقع · فحوص · سجل
  worker/         Docker + Chrome headless (قياس مخبري · لا serverless)
  web/            Next.js (اختياري للوحة SaaS)
db/               Postgres (مواقع · مستخدمون · فحوص · تغييرات)
```

**قاعدة ذهبية:** لا تنسخ منطق التحليل في أي حزمة — كلها تنادي `rankmadar-core`.

## 4. حدود إلزامية (أمان + صدق)

1. **SSRF**: أي جلب رابط خارجي يحجب `127/8`, `10/8`, `172.16/12`, `192.168/16`, `169.254`, `::1`,
   ويتحقق من IP بعد حلّ DNS (منع rebinding).
2. **GitHub App**: أقل صلاحية ممكنة (مستودع واحد · `contents:write` على فرع PR · `pull_requests:write`).
   لا دفع على الفرع الافتراضي أبداً.
3. **لا كتابة بلا نسخة**: نفس نمط `writeWithBackup`.
4. **لا رقم بلا دليل**: إن لم يكن هناك قياس → `غير مقاس`. ممنوع تقدير يُقدَّم كحقيقة.
5. **لا مفاتيح في المستودع** ولا في مواقع العملاء؛ المفاتيح بيئية (`PSI_API_KEY`, `GSC_KEY_PATH`).

## 5. نطاق MVP (ما يُسلَّم في المرحلة الأولى)

- [x] `packages/rankmadar-core` مع واجهة: `analyzePage(html, opts)` · `measure(page)` · `auditSite(dir)` — 5 اختبارات.
- [x] `packages/rankmadar-next`: `withRankMadar(nextConfig, options)` + `processOutput(dir)` + CLI `rankmadar-next` — 8 اختبارات.
      مقيس: 60 صفحة مجرَّدة → 60 تغييراً في 4.0s · تشغيل ثانٍ 0 · 300 صفحة محسَّنة → 0.
- [ ] `packages/rankmadar-cli`: `rankmadar build --site dist --only-missing` + خروج بكود ≠0 عند وجود أخطاء حرجة.
- [ ] `apps/github-app`: تثبيت + قراءة مستودع + فتح PR بتعديل وسوم صفحة واحدة كإثبات.
- [ ] اختبارات: كل حزمة `tests/*.test.mjs` بأسلوب `ALL n CHECKS PASSED`، و`test:all` أخضر.
- [ ] `docs/PLUGIN.md`: كيف يثبّت العميل كل شكل من الثلاثة، بأوامر تعمل فعلاً.

## 6. خارج النطاق (لا تبنِه الآن)

- ترتيب الكلمات المفتاحية / بيانات SERP (مدفوعة).
- الباك لينك وتحليل السلطة.
- ترجمة آلية أو إعادة كتابة محتوى بالذكاء الاصطناعي.
- دفع مباشر إلى `main` أو تعديل مواقع لا يملكها المستخدم.

## 7. كيف تتحقق أنك نجحت

```bash
npm install && npm run test:all          # يبقى أخضر
node server/serve.mjs --site <built> --port 4757   # السلوك الحالي لم ينكسر
npx rankmadar build --site <dist> --only-missing       # يولّد وسوماً ناقصة فقط
```
+ PR حقيقي من تطبيق GitHub يحتوي فرقاً واضحاً على صفحة واحدة، مع `.bak` غير متضمن في الـPR.

## 8. ابدأ من هنا

1. اقرأ `PROJECT.md` (الحالة والأرقام) ثم `AGENTS.md` (قواعد التنفيذ).
2. `npm install && npm run test:all` — لا تعدّل قبل أن ترى الأخضر.
3. ابدأ بـ`packages/rankmadar-core` (نقل بلا تغيير سلوك) ثم `rankmadar-next` ثم GitHub App.
