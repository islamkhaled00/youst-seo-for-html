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
| `test:all` | **exit 0** · 24 حزمة | `reports/test-all.log` |
| `test:m2-auth` | **18/18** | أدناه |
| `test:m2-security` | **24/24** (خادم HTTP حقيقي) | أدناه |
| `test:m2-contract` | **3/3** · 38 مساراً مطابقاً لـOpenAPI | أدناه |
| `accept:m2` | **13/13** (نشر مستقل: مؤسستان، إعادة تشغيل، نسخ/استعادة) | `reports/accept-m2.json` |
| `verify:pg` | **SKIPPED (exit 3)** — لا DATABASE_URL | أدناه |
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

### التخزين — `packages/rankmadar-store/test/store.test.mjs`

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
✓ 12. rankmadar verify reports no drift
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
npx rankmadar init/scan/set/apply/verify → 16/16 (أعلاه)
```

### Next.js — `scripts/verify-next.mjs` (Next 15.1.6 · App Router · static export)

```
✓ packages installed with a real Next app
✓ next build (output: export) succeeded
✓ out/ directory exists
✓ rankmadar-next post-build ran — pages : 5
✓ about.html and blog/first rendered        (Next emits .html, not dir/index.html)
✓ home got a title + description + canonical — الصفحة الرئيسية
✓ metadata written in the project is preserved   (about kept its own title/description)
✓ dynamic route (blog/first) generated and filled — مقال first
✓ sitemap written
✓ second post-build pass does not duplicate tags — titles before/after: 3/3
ALL 10 NEXT CHECKS PASSED
```

**اكتشاف حقيقي من هذا الاختبار:** `walk()` في `@rankmadar/next` كان يلتقط `index.html` فقط،
فلم يعالج `about.html` ولا `blog/first.html` (تصدير Next الافتراضي). أُصلح، والآن 5 صفحات.

**وتأكيد القيد الموثّق:** خطاف Webpack `done` يعمل قبل كتابة `out/` — لذلك `withRankMadar` احتياطي،
والطريق المدعوم `next build && rankmadar-next --site out` (كما في الاختبار).

## 4.5 أدلة M2 (المصادقة والأمان والنشر)

### وحدات المصادقة — 18/18

```
✓ passwords are scrypt-hashed, never stored in clear
✓ password policy rejects weak secrets
✓ roles are deny-by-default and scoped to the website
✓ first-run bootstrap creates owner + org + website, and refuses a second run
✓ no plaintext password is persisted
✓ login issues a session; wrong password fails and is audited
✓ session validation returns the user and slides the idle window
✓ expired, revoked and disabled-user sessions are rejected
✓ logout-all revokes every session for the user
✓ lockout after repeated failures, and it clears on success
✓ invites are single-use and expire
✓ password reset tokens are single-use and expire
✓ changing a password requires the current one
✓ API keys: create shows plaintext once, verify, revoke, rotate
✓ API keys respect expiry and IP allow-lists
✓ audit log is hash-chained and tampering is detectable
✓ rate limiter blocks above the limit and reports retry-after
✓ dangerous URLs are rejected, JSON-LD cannot close its script tag
ALL 18 CHECKS PASSED
```

### أمان HTTP — 24/24 (خادم حقيقي، جلسات حقيقية)

```
✓ 1. anonymous access refused (401)          ✓ 13. tenant B cannot see/read/edit tenant A (404)
✓ 2. setup once, 409 afterwards              ✓ 14. tenant A cannot read tenant B page (404)
✓ 3. login ok / wrong password 401           ✓ 15. API key scoped + revocation kills it
✓ 4. HttpOnly + SameSite + sec headers       ✓ 16. CORS: unknown origin refused
✓ 5. mutation without CSRF → 403             ✓ 17. errors carry requestId, no stack/paths
✓ 6. with CSRF token → 201                   ✓ 18. oversized payload 400 · traversal 404
✓ 7. metadata write + revision + ETag        ✓ 19. login rate limit 429
✓ 8. stale If-Match handled                  ✓ 20. audit uses the session actor
✓ 9. javascript: canonical → 400             ✓ 21. logout revokes immediately
✓ 10. viewer cannot edit / list users        ✓ 22. unsupported → 501 (not fake success)
✓ 11. analyst cannot publish                 ✓ 23. production refuses insecure config
✓ 12. tenant B org + website + user          ✓ 24. health leaks no infrastructure
ALL 24 CHECKS PASSED
```

### عقد API — 3/3 · 38 مساراً

```
✓ every real route is documented
✓ the spec documents nothing that does not exist
✓ every protected route names a permission
ALL 3 CHECKS PASSED · routes 38 · documented 38
```

### نشر مستقل — 13/13 (`reports/accept-m2.json`)

```
✓ owner bootstrap creates org + website
✓ users with distinct roles exist in two orgs
✓ content editor can edit metadata
✓ seo manager can publish the approved title
✓ org A cannot read org B page (404)
✓ org A cannot write org B page (404)
✓ org B lists only its own websites
✓ API key reads its website and is refused elsewhere
✓ rollback restores an earlier revision as a new one
✓ audit chain verifies and attributes the session user
✓ data and sessions survive a restart
✓ backup → restore returns the approved values
✓ anonymous access stays refused
ALL 13 DEPLOYMENT CHECKS PASSED
```

### PostgreSQL

```
node scripts/verify-postgres.mjs
SKIPPED — PostgreSQL not configured.   (exit 3)
```
**لم يُشغَّل** — Docker daemon متوقف. لا أرقام أداء ولا ادعاء نجاح.

## 5. ما لم يُثبت بعد (يجب ألا يُقرأ كـ«تمّ»)

0. **M2:** PostgreSQL لم يُشغَّل (Docker daemon متوقف) · TOTP/SSO/بريد غير منفّذ · RLS وقفل موزّع غير موجودين · واجهة إدارة المصادقة (M4) غير موجودة.

1. **SSR** — غير منفّذ؛ التصدير الثابت فقط.
2. **تزامن متعدد العمليات** — يُكشف (`ECONFLICT`) لا يُمنع (لا قفل موزّع).
3. **Postgres** — واجهة + DDL فقط.
4. **XSS في المحرر** — لم يُفحص (M4).
5. **Next.js** — نتيجة `verify:next` في `reports/next-verify.json`؛ إن كانت سلبية فهي معلنة هنا.
