# CHANGELOG

كل إصدار يذكر: ما نُفِّذ · ما تغيّر · الاختبارات · دليل التثبيت · القيود · الأمان.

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
