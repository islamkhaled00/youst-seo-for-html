# CHANGELOG

كل إصدار يذكر: ما نُفِّذ · ما تغيّر · الاختبارات · دليل التثبيت · القيود · الأمان.

## [S19-C/D] — 2026-12-15 (فرع `hermes/s19-security-docs` فوق `m7-parity` @ `75dac9d`)

### أُضيف — سلسلة توريد قابلة للفحص (لا وصف لها بدون تنفيذ)

- **`scripts/sbom.mjs`** — يولّد CycloneDX **1.5** من الشجرة المثبَّتة فعلاً: يقرأ `package-lock.json`
  (الذي يطبّقه `npm ci` حرفياً) + `package.json` لكل حزمة مثبَّتة للترخيص. **171 مكوّناً**، منها 11 حزمة داخلية
  (workspace) بلا تجزئة سجل — تُعلن ذلك في `youst:integrity` بدل اختراع قيمة، و149 مكوّناً بتجزئة SHA-512
  من `integrity` في القفل. **حتمي**: لا `metadata.timestamp`، و`serialNumber` مشتق من هاش قائمة المكوّنات،
  فالتغيّر يحدث فقط عند تغيّر الشجرة. الملف الملتزَم: `sbom/youst-sbom.cdx.json`، و`--check` يفشل إن كان قديماً.
  بديل عن `@cyclonedx/cyclonedx-npm` الذي يحتاج تنزيلاً من الشبكة في CI.
- **`scripts/secret-scan.mjs`** — فحص الشجرة **المتعقَّبة** (`git ls-files`) بـ8 قواعد: كتلة مفتاح خاص،
  رموز GitHub (`ghp_`…`github_pat_`)، مفاتيح `sk-`، AWS AKID، Slack، Stripe، مفتاح حساب خدمة Google،
  ورموز npm، مع رفض أي ملف `.env` غير `.env.example`. القواعد تتطلب حمولة بطول اعتماد حقيقي، فذكر النمط
  في التوثيق لا يُنتج إنذاراً. النتيجة على هذا الالتزام: **413 ملفاً نصياً · 3.5MB · 0 نتيجة**.
- **`scripts/checksums.mjs`** — مانيفست SHA-256 بصيغة `sha256sum` (`<64hex>␠␠<path>`، LF، مرتَّب، شرطات مائلة)
  ليعمل `sha256sum -c` بدونه، مع `--verify` يفرّق بين **MISMATCH** (تغيّر المحتوى) و**MISSING** (حُذف بعد
  التوقيع) و**EXTRA** (أُضيف بعد التوقيع) ويخرج 1 في كل حالة.
- **`tests/m11-security-artifacts.test.mjs`** — 19 فحصاً: تدقيق `npm audit --omit=dev` حقيقي (صفر critical،
  وكل high/critical **موثَّق بسبب مكتوب** وإلا فشل، وجدول القبول لا يصبح قديماً فيُفشل عند إصلاح الثغرة)،
  فحص الأسرار على الشجرة + **إثبات أن الفاحص يكتشف** مفتاحاً ورماً مزروعين (فحص غير عبثي)، تطابق الـSBOM
  وحتميّته وبنيته وتطابق إصداراته مع المثبَّت، وصيغة المجاميع وكشف العبث/الحذف/الإضافة، ومنع أي ملف توقيع وهمي،
  وإلزام أن يكون التوقيع **PENDING** في وثيقة القبول.

### الأرقام الحقيقية (لا وعود)

```
npm audit --omit=dev   → 2 vulnerabilities (1 moderate, 1 high) · critical 0
                         prod 103 · dev 28 · optional 67 · total 171
node scripts/sbom.mjs  → 171 components · dev 28 · workspaces 11 · withHashes 149
node scripts/secret-scan.mjs → 413 files · 0 findings
node scripts/checksums.mjs   → 3-entry manifest in a temp dir · MISMATCH/MISSING/EXTRA each exit 1
```

الثغرة العالية الوحيدة `postcss <= 8.5.22` (تابعة عبر `next@15`) **مقبولة بسبب مكتوب** في
`docs/M11-ACCEPTANCE.md` §2.1: أداة بناء CSS لا يستوردها أي مسار نشِط، والإصلاح الوحيد `next@16.5.1`
قفزة major تكسر عقد محوّل Next المُتحقَّق. القبول ينتهي تلقائياً عند ترقية Next أو إذا ظهرت critical
(الفحص يفشل فوراً) أو إذا بدأ المنتج يعالج CSS من المستخدم.

### أُضيف — وثائق القبول (بدليل: أمر ← نتيجة، وتمييز صريح للحالات)

- **`docs/M7-ACCEPTANCE.md`** — المحرك المستقل والتكافؤ: `node scripts/parity-stats.mjs --check` →
  **33 ✅ / 18 🟡 / 0 ❌ / 4 ❓ من 55 صفاً** (الأربعة غير المتحقَّقة مسمّاة صراحة: GSC · PSI · CrUX · مسار
  المحرّر على PostgreSQL)، مع 13 حزمة M7 شُغِّلت فعلاً في هذه الشجرة وأرقامها كما طُبعت.
- **`docs/M8-ACCEPTANCE.md`** — GitHub App: `m8-github-app` **41 فحصاً** بلا شبكة، و**التركيب الحي BLOCKED**
  (لا تطبيق ولا مفتاح ولا مستودع تجريبي)، وخطوات فتح القفل.
- **`docs/M9-ACCEPTANCE.md`** — تعدد المواقع: `m9-multisite` **20 فحصاً** على خادم حقيقي ومؤسستين وثلاثة مواقع.
- **`docs/M10-ACCEPTANCE.md`** — التكاملات: **41 فحصاً** للعقود + **26 فحصاً** لـsitemaps/robots (بايت‑ببايت)،
  والمزوّدون **BLOCKED**، والفيديو/الأخبار **غير قابلين للتنفيذ** (لا حقول بيانات).
- **`docs/M11-ACCEPTANCE.md`** — أدوات الأمن والتغليف: ما تنجزه هذه الجلسة مقابل ما يملكه ما ليس هنا،
  **والتوقيع PENDING** بلا أي ملف توقيع.
- **`docs/EXTERNAL-CREDENTIALS.md`** — قائمة واحدة: المتغيّرات والصلاحيات والخصائص المطلوبة لـGitHub App
  وGSC وPSI/CrUX وIndexNow، وخطوات الحصول عليها. أسماء وإجراءات فقط، بلا أي قيمة سر.
- **`docs/CAPABILITIES.md`** — جرد Free/Premium-equivalent/Agency/Enterprise **للمنفَّذ فقط**، مع تصريح صريح
  أنه لا يوجد أي كود ترخيص/استحقاق/دفع (بحث في `packages/ server/ lib/ app/` لا يُرجع شيئاً).
- **`docs/M6-ACCEPTANCE.md` §9** — إعادة تشغيل حزم الأمن الأربع بأرقامها، وتصحيح عدد مسارات API: **53** لا 48.

### صُحِّح

- **`docs/PARITY.md`**: `IndexNow` كان موسوماً **M8** والصحيح **M10**؛ و`GitHub App` كان موسوماً **M9**
  والصحيح **M8**. وأدلة صفوف 3 و60 صُحِّحت (7/7 و8/8 بدل 6/6 و9/9 كما تُطبع الحزم فعلاً). والإحصاء أُعيد
  توليده بـ`--write` وبقي **33/18/0/4** و`--check` يمرّ.
- **`docs/ROADMAP.md`**: خريطة المراحل M3→M11 مصحَّحة (كانت M3 = GitHub App وM5 = التكاملات)، وبوّابة إصدار
  أمنية حقيقية (تدقيق · أسرار · SBOM · مجاميع · التوقيع PENDING).
- **`docs/REMAINING_TASKS.md`**: لقطة حالة حقيقية لأعلى الملف (كانت تقول `m3-installer` @ `c8c296b`)، والأرشيف مُعلَّم.

### الاختبارات (شُغِّلت في `E:/tmp/wt-s19cd`، Node 24.14.0، Windows)

```
npm ci --no-audit --no-fund                  added 103 packages in 44s
node tests/m11-security-artifacts.test.mjs   ALL 19 M11 SECURITY ARTIFACT CHECKS PASSED
node tests/m2-security.test.mjs              ALL 26 CHECKS PASSED
node tests/m2-auth.test.mjs                  ALL 18 CHECKS PASSED
node tests/m2-api-contract.test.mjs          ALL 3 CHECKS PASSED · routes 53 · documented 53
node tests/m6-row18.test.mjs                 ALL 10 DENY-BY-DEFAULT CHECKS PASSED
node scripts/parity-stats.mjs --check        parity statistics consistent (33/18/0/4 of 55)
```

### القيود (معلنة، لا مخفية)

- **لا توقيع إصدار**: لا مفتاح، لا خطوة توقيع، ولا وثيقة تدّعي توقيعاً.
- **لا قبول خارجي حي**: GitHub App · Search Console · PSI/CrUX · IndexNow — كلها `needs_credentials`/BLOCKED
  حتى تُوفَّر متغيّرات `docs/EXTERNAL-CREDENTIALS.md`.
- **الحزم/الإصدار ليس هنا**: لا يوجد `release/` ولا `tools/release/` على `75dac9d`؛ تلك الجلسة تملكها.
- **CI على هذا الفرع لم يُشغَّل بعد**؛ الدليل المرجعي هو تشغيل الأساس `49562102560` (7/7 jobs).


## [M7-u3] — 2026-12-15 (فرع `hermes/u3-remove-yoast`)

### تغيّر (إزالة محرّك المورّد نهائياً)
- **حزمة `yoastseo` أُزيلت** من `package.json` و`packages/youst-core/package.json` و`package-lock.json`:
  `npm ci` يثبّت 101 حزمة بلا `yoastseo`، و`npm ls yoastseo` يعيد `(empty)`.
- **مسار تحليل واحد**: `server/api-v1.mjs` لم يبقَ فيه فرع قديم ولا مفتاح `YOUST_LEGACY_ENGINE`.
  `analyzeIndependent` (Rust/WASM) هو التحليل الوحيد، و`analyzePage`/`loadLegacyEngine` حُذفا من `@youst/core`.
- **حُذف**: `engine/entry.js` · `engine/perf.js` · نسختهما داخل `packages/youst-core/src/engine/`
  · `tests/parity.mjs` (تكافؤ طبقة التسريع) · `cli/collect-strings.mjs` (يجمع رسائل المحرّك المحذوف)
  · `cli/premium-probe{,2,3}.mjs` و`cli/profile{,2,3,4,5}.mjs` و`cli/scan.mjs.old` (تحقيقات على المحرّك المحذوف).
- **`engine/browser.js`** بديل مدخل الحزمة: أدوات الوسوم والتعريب فقط (`readFields` · `patchHtml` ·
  `pickMeta` · `contentRoot` · `translateText` · `hintFor`). الحزمة 3.9MB ← **60KB**، و`analyze` يرفض
  صراحةً بنص يسمّي المسار المدعوم (`POST /api/v1/websites/:wid/pages/:pid/analysis`) بدل نتيجة فارغة.
- `packages/youst-core/src/engine/html.js` — `pickMeta`/`contentRoot`/`stripToText`/`measureTitleWidth`
  خرجت من `entry.js` إلى وحدة نقية بلا اعتماديات.
- `cli/scan.mjs` و`scripts/bench-m1.mjs` انتقلا إلى `analyzeIndependent`.
- `keyphrase-distribution-wasm.mjs`: حُذف `attachDistribution`/`rescoreWithDistribution` (طبقة لصق فوق
  نتيجة المحرّك المحذوف).

### الاختبارات (استُبدلت لا حُذفت)
- `tests/run.mjs` (57 فحصاً): عقد المحرّك المستقل — فحوص ممتلئة، تصنيفات، توصيات، حالات التوزيع الأربع،
  تعريب AR/EN، قياسات، ثبات المخرجات.
- `tests/i18n.test.mjs`: كان يغطّي ترجمة رسائل المورّد؛ الآن يغطّي أن كل نص يصل للمستخدم بلغته (متن 20 صفحة).
- `tests/m7-{distribution-integration,distribution-scoring}.test.mjs`: التقييم والتسجيل من Rust وحده،
  والتحقق من أن التوزيع يُحتسب مرة واحدة وأن `needs_site` خارج المقام.
- `tests/m7-independent-runtime.test.mjs` (8 فحوص): الحزمة غير معلنة ولا موجودة ولا مستوردة، والAPI يعطي
  قيماً حقيقية مع حجب المواصفة، و`YOUST_LEGACY_ENGINE=1` لم يعد يغيّر شيئاً.
- `tests/scan.test.mjs`: تسامح التوقيت صار 1.5× (بدل 1.05) لأن التحليل صار بالمللي ثانية فصار
  زمن إقلاع العمّال هو الغالب؛ تطابق الصفوف لم يتغيّر.

### النتائج
```
npm ci              added 101 packages (لا yoastseo)
npm ls yoastseo     (empty) — exit 1
npm test            ALL 57 CHECKS PASSED
npm run test:all    exit 0 · 42 حزمة
node tests/m7-independent-runtime.test.mjs   ALL 8 PASSED
node tests/m7-content-intel.test.mjs         ALL 43 PASSED
npx playwright test                          18 passed
```

## [M2.0-rc] — 2026-12-11 (فرع `m2-auth`)

### أُضيف
- **`@youst/auth`** — حزمة المصادقة والصلاحيات:
  - تجزئة **scrypt** (N=32768,r=8,p=1) + سياسة كلمات مرور + ترقية تلقائية للهاش.
  - جلسات: توكن مُهشَّر، HttpOnly/SameSite، خمول 60 د + حد 12 س، CSRF لكل جلسة.
  - قفل الحساب بعد 5 محاولات · دعوات · استعادة كلمة (مرة واحدة، 30 د) · تعطيل يلغي الجلسات.
  - **RBAC**: 6 أدوار، 26 صلاحية، قرار رفض افتراضي، نطاق موقعي.
  - **مفاتيح API**: `ysty_…` تُعرض مرة واحدة، تجزئة فقط، صلاحيات/نطاق/IP/انتهاء/إلغاء/تدوير.
  - **سجل تدقيق** بسلسلة هاش قابلة للتحقق.
  - `RateLimiter` ومُعقّمات HTML/URL/JSON-LD.
- **REST API v1** (`server/api-v1.mjs`): 38 مساراً، ترقيم، `X-Request-Id`، ETag، أخطاء موحّدة، CORS صريح، CSRF إلزامي للكتابة، **404 للمستأجر الغريب**.
- `server/config.mjs` — بوابة إنتاج fail-closed (HTTPS · origins · منع JSON متعدد النسخ · منع allowPrivate).
- `server/m2.mjs` — خادم M2.
- **محول PostgreSQL حقيقي** (`packages/youst-store/src/postgres-store.mjs`): Pool · استعلامات مُعاملة · معاملة واحدة للصفحة+المراجعة · فهارس · `health()`.
- `docs/openapi.yaml` + اختبار تطابق آلي (38/38).
- CI (`.github/workflows/ci.yml`): مصفوفة نُسخ Node · اختبارات · Postgres service · قبول التثبيت · فحص أسرار.
- وثائق جديدة: AUTHENTICATION · AUTHORIZATION · TENANT-ISOLATION · API · POSTGRESQL · THREAT-MODEL · DEPLOYMENT · SECURITY-TESTS · BACKUP-RECOVERY.
- `scripts/parity-stats.mjs` — إحصاء التكافؤ يُولَّد من المصفوفة (لم يعد يدوياً).

### تغيّر
- `docs/PARITY.md`: صفوف M2 جديدة (50–59) + إحصاء مولَّد.
- SSRF: استثناء التنمية صار صريحاً فقط (`allowPrivate`) ولا يُفعَّل في الإنتاج.
- `tests/features.test.mjs`: يستخدم `allowPrivate` لخادمه المحلي (موثّق).

### الاختبارات
```
test:all          exit 0  · 24 حزمة
test:m2-auth      18/18
test:m2-security  24/24   (HTTP حقيقي)
test:m2-contract   3/3    (38 مساراً مطابقاً)
test:ssrf         10/10
accept:m1         16/16
verify:pg         SKIPPED (exit 3) — لا DATABASE_URL
```

### الأمان
- أُغلق: IDOR على مستوى المسار (كان التحقق على وجود المستخدم فقط)، تسريب وجود الموقع (403→404)، CSRF كان يمنع الدخول نفسه، تجاوز صلاحيات عبر جسم الطلب.
- مفتوح: RLS · قفل موزّع · TOTP · SSO · بريد · XSS محرر M4.

### القيود
- PostgreSQL **غير مُتحقَّق** (Docker متوقف) — لا أرقام أداء.
- حدود المعدل في الذاكرة (نسخة واحدة).
- `/reports`, `/redirects`, `/sitemaps`, `/jobs` ترجع 501 صريحاً.

## [M1.0] — 2026-12-11

### أُضيف
- `packages/youst-store` (v1.0.0): مستودع SEO دائم مستقل عن التخزين.
  - محولات: **JSON** (افتراضي) · **SQLite** (`node:sqlite`, بلا اعتماديات) · **Postgres** (واجهة + DDL، غير منفّذ).
  - سجل بكل الحقول المطلوبة، `id` ثابت مستقل عن الرابط، `historicalUrls`، `contentHash`، `analysisStale`.
  - مراجعات **append-only** مع `previous`/`next`/`diff`/`actor`/`source`؛ `rollback` يُنشئ مراجعة جديدة.
  - تزامن تفاؤلي (`expectedVersion` → `ECONFLICT`).
  - `resolveMetadata` بمستويات: override → source → template → site → generated → disabled، مع مصدر لكل حقل.
  - `migrateLegacy` للترحيل من التثبيتات القديمة؛ لا يستبدل عنواناً قائماً ويُبلّغ عن التعارض.
  - `obsolete()` + `redirectSuggestions()` بلا حلقات.
  - `batch()` لتجميع الكتابة (10k صفحة: كتابة واحدة بدل 10k).
- `packages/youst-cli` (v1.0.0): `youst init · scan · set · analyze · apply [--dry-run] · verify · export · import · history · rollback · remap`.
  - `apply` يضمن **وسماً واحداً** لكل نوع، لا يلمس `<body>`، ذرّي لكل ملف، **idempotent**، وأكواد خروج 0/1/2.
- **إصلاح SSRF** في جالب الصفحات (كان مفتوحاً):
  `http(s)` فقط · حجب 127/10/172.16/192.168/169.254/::1/ULA/link-local · IPv4-mapped · بيانات السحابة ·
  تثبيت IP بعد DNS (rebinding) · إعادة فحص كل تحويلة · مهلة/حجم.
- أداة قبول حقيقية `scripts/acceptance-m1.mjs` (16 فحصاً، خارج المستودع، من tarballs).
- مقاييس `scripts/bench-m1.mjs` (100 · 1,000 · 10,000 صفحة).
- وثائق: ARCHITECTURE · STORAGE · SECURITY · INSTALLATION · MIGRATION · ROLLBACK · TEST-EVIDENCE.

### تغيّر
- `packages/youst-core` صار مستقلاً فعلياً (v1.0.0)؛ `engine/` و`lib/` في الجذر صارت **shims**.
- `packages/youst-next` يعتمد على `@youst/core` عبر npm (كان مساراً نسبياً).
- `lib/fetch-page.mjs` → `ssrf-fetch.mjs` مع نفس الواجهة + `assertSafeUrl`/`isPrivateAddress`.

### الاختبارات
```
test:all        exit 0     (19 حزمة + ssrf + store)
test:ssrf       10 checks
test:store      20 checks (JSON + SQLite parity)
test:cli        6 checks
acceptance      16/16 (تثبيت من tarballs · إعادة بناء · URL change · restart)
```

### Next.js (تحقق فعلي)
`scripts/verify-next.mjs`: **10/10** على Next 15.1.6 (App Router · `output:'export'`).
أُصلح أثناءه: `walk()` في `@youst/next` كان يرى `index.html` فقط ولا يرى `about.html`/`blog/first.html`.
`withYoust()` يبقى احتياطياً (خطاف `done` يسبق التصدير) — الطريق المدعوم: `next build && youst-next --site out`.

### القيود (معلنة)
- Postgres محول واجهة فقط.
- لا مصادقة/عزل (M2).
- لا SSR (تصدير ثابت فقط).
- تقرير Next: انظر `reports/next-verify.json`.

## [v1.0.0] — 2026-12-11 (خط الأساس)

- استقلال الحزم: `@youst/core` + `@youst/next` (13 اختباراً)، تثبيت من tarball خارج المستودع.
- `withYoust()` + `processOutput()` + CLI `youst-next`.
- توثيق: AUDIT · PARITY · ROADMAP · AGENT-BRIEF.
