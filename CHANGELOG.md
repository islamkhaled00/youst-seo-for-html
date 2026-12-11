# CHANGELOG

كل إصدار يذكر: ما نُفِّذ · ما تغيّر · الاختبارات · دليل التثبيت · القيود · الأمان.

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
