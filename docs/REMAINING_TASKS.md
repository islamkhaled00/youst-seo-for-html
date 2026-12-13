# REMAINING TASKS — نقطة استئناف M2.1

> حدّث هذا الملف بعد كل زيادة meaningful. أي جلسة جديدة تبدأ من هنا، لا من إعادة الفحص.

## الحالة الآن

| البند | القيمة |
|---|---|
| المرحلة | **Gate 1 مُغلق ✅** · التالي: Gate 2 (WP-D 2.2) |
| الفرع | `m2-auth` |
| آخر commit | `406ec40` |
| آخر CI | **success · 4/4** → https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/49104771773 |
| Tag | لا `m2.1-rc` (Gates 2–5 متبقية) |
| multi-instance | **معطّل** حتى WP-D |
| `main` | لم يُمس |

## Gate 1 — مُغلق بأدلة مُنفَّذة (10/10)

`tests/m2-two-server.test.mjs` على PostgreSQL حقيقي بعمليتين مستقلتين ودور `youst_runtime`:

1. عمليتان بمعرّفين مختلفين على قاعدة واحدة.
2. دخول على A صالح على B (جلسة مشتركة).
3. `logout` على B يُبطل جلسة A.
4. مفتاح API يعمل عبر الخادمين ويُقتل بإلغاء من B.
5. **تحدّيان MFA مستقلان: 202/202، بلا كوكي، برمزان مختلفان، صفّان معلّقان.**
6. **تزامن التحقق: 200/400 بالضبط، والخاسر `EBADTOTP` (لا 500) وبلا كوكي.**
7. **رفض إعادة الرمز على الخادمين مع صفر طفرة جزئية:** لا جلسة، لا صف تدقيق، `totp_step` لا يتغيّر، سلسلة التدقيق سليمة ومُرساة (`anchored:true`).
8. **منع الإعادة يبقى بعد إعادة تشغيل التطبيق** (والجلسة السابقة تظل صالحة على الخادم المُعاد تشغيله).
9. قفل الحساب من A يمنع B.
10. تعطيل الحساب يمنع المصادقة على A.

### عيبان حقيقيان أُغلقا في هذه الجولة (لا قناع)

**1) `40P01 deadlock` كان يُترجم إلى 500 بدل 400.**
الأدلة (تشغيل `49101654899`): الخادمان يمرّان فحص TOTP ويصلان `UPDATE users … totp_step`؛ الفائز كان يحجب على صف `mfa_challenges` ما زال يملكه الخاسر، والخاسر يحجب على صف `users` الذي يملكه الفائز ⇒ دورة ⇒ `deadlock detected` ⇒ `40P01` غير موجود في خريطة HTTP ⇒ 500.
**الإصلاح:** ترتيب أقفال ثابت في `verifyMfa` — قراءة المالك بـ`SELECT` عادي، ثم `SELECT … FROM users FOR UPDATE` أولاً، ثم صفوف `mfa_challenges`. الحكم على الإعادة يبقى `UPDATE … WHERE totp_step IS NULL OR totp_step < $1` (خاسر ⇒ `EBADTOTP` ⇒ 400) والاستهلاك في نفس المعاملة بعده.

**2) سلسلة التدقيق كانت تتفرّع بصمت تحت RLS.**
`bootstrap` يكتب صف تدقيق بـ`org_id`، ثم أول `login` يكتب صفاً نظامياً بلا سياق مستأجر؛ قراءة الرأس `SELECT hash … ORDER BY seq DESC LIMIT 1` لا ترى الصف المستأجري ⇒ `prev_hash='GENESIS'` ⇒ سلسلة متفرّعة يراها المدقّق المتميّز فقط.
**الإصلاح:** `migrations/008_audit_head.sql` — دالة `youst_audit_head()` بـ`SECURITY DEFINER` تُرجع الرأس (هاش واحد فقط، لا صفوف) وممنوحة لـ`youst_runtime`؛ `_audit` يقرأ الرأس عبرها. `verifyAuditChain` صار يُرجع `firstSeq/lastSeq/partial/anchored` حتى لا يدّعي نطاقٌ مقيَّد تحققاً كاملاً.

### ما لم يُمَس

RLS · `withTenant` · الـfixtures · الصلاحيات · منع الإعادة · `main` · multi-instance.

## المتبقي: Gates 2–5 ثم M2.1

### Gate 2 — WP-D (عزل وتزامن فعلي بموارد SEO)
- ⬜ **2.2** مؤسستان بمواقع/صفحات/مراجعات حقيقية على قاعدة واحدة بدور `youst_runtime`: قراءة/كتابة معزولة، 404 لا 403، مراجعات بلا أيتام.
- ⬜ **2.3** تزامن SEO عبر HTTP بين عمليتين: 409 عند `ECONFLICT`، فائز واحد، لا lost update.

### Gate 3 — WP-D (تشغيل/تعافٍ)
- ⬜ **2.4** إيقاف القاعدة ⇒ `/readyz` 503 ⇒ تعافٍ تلقائي عند العودة (بلا إعادة تشغيل).
- ⬜ **2.5** نسخ/استعادة: `pg_dump`/`restore` ثم تحقق أعداد + هاشات + دخول.
- ⬜ **2.6** إعادة تشغيل التطبيق: الجلسات ومفاتيح API ومنع الإعادة تبقى.

### Gate 4 — WP-E (تحقق نهائي)
- ⬜ مصفوفة 35 بنداً فردية (VERIFIED / PARTIAL / NOT IMPLEMENTED / NOT VERIFIED / N/A) بأدلة وروابط تشغيل.
- ⬜ قياسات p50/p95/p99 (دخول، تحقق جلسة، تحقق MFA، قائمة صفحات).
- ⬜ تحديث الوثائق + `docs/SECURITY-MATRIX.md`.

### Gate 5 — الوسم والانتقال
- ⬜ `m2.1-rc` **فقط بعد** نجاح Gates 1–4.
- ⬜ تحديث PR #1 ثم فرع `m3-installer` من commit M2.1 المُتحقَّق: Universal Installer + Plugin SDK، ثم M4 Embedded SEO Editor بعد قبول M3.
- ⬜ multi-instance يبقى معطّلاً حتى قبول WP-D.

## ما أُنجز ومُتحقَّق (لا تُعده)

- **M1:** تخزين دائم (`@youst/store`) · `@youst/cli` · مراجعات/تراجع · SSRF (10 فحوص) · قبول rebuild 16/16 · مقاييس 100/1k/10k.
- **M2:** `@youst/auth` (scrypt · جلسات · RBAC · مفاتيح API · تدقيق) · API v1 (39 مساراً) · عزل مستأجرين (404) · CSRF/CORS/حدود · `accept:m2` 13/13 · `m2-security` 26/26.
- **M2.1 — WP-A:** مخطط مطبَّع `001`/`002` (6 اختبارات سلبية) · `SqlIdentityRepository` المطبَّع (12 فحصاً) · ترحيل `--from-json`/`--from-pg-blob` (11 فحصاً) · `verify-package.mjs` (تثبيت الحزمة في مجلد نظيف).
- **M2.1 — WP-B:** RLS 9/9 تحت الدور المقيَّد · `seo-rls.sql` + `apply-seo-rls.mjs` · HTTP تحت `youst_runtime` 11/11 · ضوابط موزّعة 7/7 · تزامن SEO بعمليتين 6/6 · `withTenant` مربوط.
- **M2.1 — WP-C:** TOTP + أسرار مشفَّرة + رموز استرداد (11/11) · MFA HTTP 10/10 · SMTP/Mailpit 8/8 · بريد E2E 8/8 · عقد API 44/44.
- **M2.1 — WP-D 2.1 / Gate 1:** أعلاه (10/10) + عيبا 40P01 وتفرّع سلسلة التدقيق مُغلقان.

## القيود الحقيقية

- Docker daemon **متوقف محلياً** → كل تحقق PostgreSQL يجري في GitHub Actions (service `pg`، ~3–4 دقائق للدورة الكاملة).
- لا أسرار في المستودع؛ كلمة مرور CI هي `ci-postgres` للاختبار فقط.
- حدّ الدخول لكل IP = 10/دقيقة (مشترك بين الخادمين عبر `rate_limits`) — الاختبارات تُفرّغ دلو `login:%` فقط عند قياس قفل الحساب.

## أوامر التحقق

```bash
npm run test:all            # 24 حزمة
npm run test:m2-auth        # 18/18
npm run test:m2-security    # 26/26
npm run test:m2-contract    # 3/3 (44/44 مساراً)
npm run accept:m1           # 16/16
npm run accept:m2           # 13/13
# في CI فقط (PostgreSQL حقيقي):
node tests/m2-two-server.test.mjs        # Gate 1 — 10/10
node scripts/verify-sql-identity.mjs     # 12 فحصاً
node scripts/verify-mfa.mjs              # 11/11
node tests/m2-mfa-http.test.mjs          # 10/10
```

## الخطوة التالية الفورية

**Gate 2.2:** مؤسستان بموارد SEO حقيقية على قاعدة واحدة بدور `youst_runtime` (عزل قراءة/كتابة + 404)، ثم 2.3 تزامن SEO عبر HTTP (409 عند `ECONFLICT`).
