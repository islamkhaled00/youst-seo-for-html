# TEST-EVIDENCE — M1

> كل سطر هنا من تشغيل فعلي. الأرقام المنسوخة موجودة في `reports/` أو مطبوعة في الأمر نفسه.

## 1. ما يُشغَّل

```bash
npm run test:all          # 21 حزمة
npm run test:ssrf         # 10 فحوص أمنية
npm run test:store        # 20 فحصاً (JSON + SQLite)
npm run test:cli          # 6 فحوص
npm run accept:m1         # 16 فحص قبول من tarballs
npm run bench:m1          # 100 · 1,000 · 10,000 صفحة
npm run verify:next       # Next.js حقيقي (تصدير ثابت)
```

## 2. نتائج التشغيل

| الأمر | النتيجة | الدليل |
|---|---|---|
| `test:all` | **exit 0** · 19 حزمة + ssrf + store | `reports/test-all.log` |
| `test:ssrf` | **10/10** | أدناه |
| `test:store` | **20/20** | أدناه |
| `test:cli` | **6/6** | أدناه |
| `accept:m1` | **16/16** | `reports/acceptance-m1.json` |
| `bench:m1` | 3 أحجام | `reports/bench-m1.json` |
| `verify:next` | **10/10** على Next 15 حقيقي (`output:'export'`) | `reports/next-verify.json` · `reports/next-verify.log` |

### SSRF — `tests/ssrf.test.mjs`

```
✓ loopback / private / link-local / metadata are classified as private
✓ http(s) only — file://, gopher:// and data: are refused
✓ literal private targets are blocked
✓ cloud metadata endpoints are blocked, even with allowPrivate
✓ a hostname that resolves to loopback is blocked (DNS rebinding)
✓ the same local URL is refused by default and allowed only with allowPrivate
✓ redirects are re-validated on every hop (IMDS via 302 is blocked)
✓ redirect to a non-http protocol is blocked
✓ response size limit aborts the body
✓ request timeout is enforced
ALL 10 CHECKS PASSED
```

### التخزين — `packages/youst-store/test/store.test.mjs`

```
✓ json: create → version 1 + one revision
✓ json: update bumps version and appends an immutable revision
✓ json: optimistic concurrency rejects a stale writer
✓ json: rollback restores the previous values as a NEW revision
✓ json: a URL change keeps the stable id and the old URL history
✓ json: obsolete URLs are detected and redirect suggestions never loop
✓ json: export → import round-trips records
✓ analysis goes stale when the content hash or engine changes
✓ resolution honours override → source → template → site → generated
✓ migration imports legacy pages, keeps titles and flags conflicts
  (ونفس الثمانية على SQLite)
✓ sqlite data survives a reopen
✓ json data survives a reopen
✓ postgres adapter refuses loudly instead of pretending
ALL 20 CHECKS PASSED
```

### القبول — `scripts/acceptance-m1.mjs` (خارج المستودع، من tarballs)

```
✓ 1. packaged CLI installed from tarballs
✓ 2. all pages scanned into the store — pages=4
✓ 3. analysis results stored with engine version — analyzed=4
✓ 4. title/description/keyphrase saved as an explicit override — state=override
✓ 5. every save created an immutable revision — revisions=6
✓ 6. apply wrote the approved metadata — APPLIED · changed 4 · writes 4
✓ 7. exactly one of each tag (no duplicates)
✓ 8. rebuild produced a bare page again (metadata gone)
✓ 9. metadata restored after a full rebuild
✓ 10. restored output is byte-identical to the first apply
✓ 11. second apply changes nothing (idempotent) — changed 0
✓ 12. youst verify reports no drift
✓ 13. stable id survived the URL change (record retained)
✓ 14. obsolete URL detected
✓ 15. redirect suggestion generated without a loop
✓ 16. data survives a process restart — {"title":"…","version":5,"revisions":3}
ALL 16 ACCEPTANCE CHECKS PASSED
```

## 3. الأداء (`reports/bench-m1.json`)

| الصفحات | scan | analyze | apply | verify | reopen | مخزن | RSS | تزايدي (10) |
|---|---|---|---|---|---|---|---|---|
| 100 | 141ms | 723ms (100) | 85ms | 135ms | 14ms | 0.7 MB | 119 MB | 42ms |
| 1,000 | 1.96s | 33.3s (1000) | 846ms | 1.72s | 66ms | 6.6 MB | 197 MB | 313ms |
| 10,000 | 14.2s | 67.7s (عيّنة 500) | 13.1s | 16.4s | 213ms | 17.2 MB | 362 MB | 2.2s |

**قراءة صادقة:** العنق هو `yoastseo` (~67–75ms/صفحة). لذلك:
- `analyze` يُشغَّل على العيّنات/المتقادم فقط.
- `apply` خطّي (~1.3ms/صفحة) — مقبول لـ10k.
- `scan` كل 10k = 14s؛ التزايدي لـ10 صفحات = 2.2s.

## 4. أدلة التثبيت المستقل

```
npm pack (core/store/cli) → install في مجلد فارغ → 46+ حزمة
npx youst init/scan/set/apply/verify → 16/16 (أعلاه)
```

### Next.js — `scripts/verify-next.mjs` (Next 15.1.6 · App Router · static export)

```
✓ packages installed with a real Next app
✓ next build (output: export) succeeded
✓ out/ directory exists
✓ youst-next post-build ran — pages : 5
✓ about.html and blog/first rendered        (Next emits .html, not dir/index.html)
✓ home got a title + description + canonical — الصفحة الرئيسية
✓ metadata written in the project is preserved   (about kept its own title/description)
✓ dynamic route (blog/first) generated and filled — مقال first
✓ sitemap written
✓ second post-build pass does not duplicate tags — titles before/after: 3/3
ALL 10 NEXT CHECKS PASSED
```

**اكتشاف حقيقي من هذا الاختبار:** `walk()` في `@youst/next` كان يلتقط `index.html` فقط،
فلم يعالج `about.html` ولا `blog/first.html` (تصدير Next الافتراضي). أُصلح، والآن 5 صفحات.

**وتأكيد القيد الموثّق:** خطاف Webpack `done` يعمل قبل كتابة `out/` — لذلك `withYoust` احتياطي،
والطريق المدعوم `next build && youst-next --site out` (كما في الاختبار).

## 5. ما لم يُثبت بعد (يجب ألا يُقرأ كـ«تمّ»)

1. **SSR** — غير منفّذ؛ التصدير الثابت فقط.
2. **تزامن متعدد العمليات** — يُكشف (`ECONFLICT`) لا يُمنع (لا قفل موزّع).
3. **Postgres** — واجهة + DDL فقط.
4. **XSS في المحرر** — لم يُفحص (M4).
5. **Next.js** — نتيجة `verify:next` في `reports/next-verify.json`؛ إن كانت سلبية فهي معلنة هنا.
