# REMAINING TASKS — نقطة استئناف M2.1

> حدّث هذا الملف بعد كل زيادة meaningful. أي جلسة جديدة تبدأ من هنا، لا من إعادة الفحص.

## الحالة الآن

| البند | القيمة |
|---|---|
| المرحلة | **M2.1 — WP-A مكتمل** · WP-B التالية |
| الفرع | `m2-auth` |
| آخر commit | `6bd7237` |
| آخر CI | **success · 4/4** → https://github.com/islamkhaled00/youst-seo-for-html/actions/runs/48898952244 |
| Tag | لا `m2.1-rc` (WP-B…E متبقية) |
| multi-instance | **معطّل** حتى WP-D |

### WP-A — ✅ مكتمل (5 أغسطس… أدلة)
1. مخطط مطبَّع `001` + `002` (قيود مركّبة، `NULLS NOT DISTINCT`) — 6 اختبارات سلبية.
2. `SqlIdentityRepository` — لا `state`، لا merge، معاملات، استهلاك ذرّي، تدقيق مُسلسل بـadvisory lock — 12 فحصاً.
3. BUG-07…10 مُصلحة (التزام الفشل، السلسلة، LIMIT، بوابة قاعدة الاختبار).
4. HTTP: `openSqlIdentity` في `server/m2.mjs`، `api-v1` async بالكامل، صفر `identity.state` — 9 فحوص HTTP على PG.
5. ترحيل `--from-json` و`--from-pg-blob` — **11 فحصاً**: dry-run بلا أثر، أعداد، هاشات بايت-ببايت، جلسات لا تُنقل، تعطيل يبقى، إعادة الترحيل لا تُكرِّر، المصدر سليم + نسخة `.bak`، **دخول عبر HTTP بعد الترحيل**، مفتاح ساري يعمل والمُلغى 401، صفوف التدقيق التاريخية بهاشاتها الأصلية.

## ما أُنجز ومُتحقَّق (لا تُعده)

- **M1:** تخزين دائم (`@youst/store`) · `@youst/cli` · مراجعات/تراجع · SSRF (10 فحوص) · قبول rebuild 16/16 · مقاييس 100/1k/10k.
- **M2:** `@youst/auth` (scrypt · جلسات · RBAC · مفاتيح API · تدقيق) · API v1 (39 مساراً) · عزل مستأجرين (404) · CSRF/CORS/حدود · `accept:m2` 13/13 · `m2-security` 26/26.
- **M2.1 المُنجز:** lockfile + CI مثبَّت بـSHAs + PG job حقيقي + SBOM + gitleaks · `/healthz` `/readyz` بفحص فعلي (503) · توجيه داخلي لكل نسخة · بوابة setup (loopback أو توكن) · `PostgresIdentityStore` (blob بإصدار متفائل + `refresh()` لكل طلب + `mergeIdentity`) · **BUG-01/02/03 مُغلقة** مع رگرسيون في CI · 8 فحوص هوية PG ناجحة.

## المتبقي بالترتيب (WP-A → WP-F)

### WP-A — تطبيع الهوية (جارية)
1. ✅ `migrations/001_identity.sql` (13 جدولاً) + `migrate.mjs` (معاملات + idempotent) — CI يطبّقها ويعيد التشغيل (0).
2. ✅ `migrations/002_identity_constraints.sql`: مفاتيح أجنبية مركّبة `(website_id, org_id) → websites(id, org_id)` لـ memberships/api_keys/invitations، و`UNIQUE NULLS NOT DISTINCT` للعضويات المؤسسية. **6 اختبارات سلبية** تُثبت أن القاعدة ترفض التعارض — ناجحة في CI.
3. ✅ **`SqlIdentityRepository`** — `packages/youst-auth/src/sql-identity-repository.mjs` (25KB): لا `state`، لا `mergeIdentity`، كل طفرة في معاملة واحدة، استهلاك ذرّي لمرة واحدة (`UPDATE … WHERE used_at IS NULL … RETURNING`)، سلسلة تدقيق مُهشَّرة **بتسلسل قانوني (canonical JSON)** لأن `jsonb` يعيد ترتيب المفاتيح. **12 فحصاً تكاملياً ناجحاً في CI** (`scripts/verify-sql-identity.mjs`): bootstrap مرة واحدة، كلمة خطأ، جلسة تُتحقَّق من عميل ثانٍ، إلغاء، دعوة/استعادة لمرة واحدة، إبطال جلسات عند تغيير كلمة/تعطيل، مفتاح API يُلغى، عزل مؤسسات، سلسلة تدقيق.
4. ⬜ **ربط الخادم**: `server/m2.mjs` يختار `openSqlIdentity()` عندما `YOUST_IDENTITY=postgres`، وتعديل `GET organizations|users|api-keys|audit` لتقرأ من `listOrgs/listUsers/listApiKeys/listAudit` بدل `identity.state.*` (الافتراضي JSON يبقى كما هو حتى لا تتعطل الاختبارات).
5. ⬜ **`scripts/migrate-identity.mjs`**: `--from-json` و`--from-pg-blob` مع `--dry-run`، إبقاء المصدر، وإبطال كل الجلسات (سياسة معلنة).
6. ✅ **`verify-package.mjs`** — `npm pack @youst/auth` → تثبيت في مجلد نظيف خارج المستودع → تشغيل `migrations` على PostgreSQL حقيقي → `bootstrap`+`login`+`validateSession` من **الحزمة المثبَّتة**. CI أخضر (الحزمة كانت ستفشل لو غاب أي ملف).
7. ✅ **ربط HTTP** — `api-v1.mjs` صار async (`_authenticate`, `websiteScope`, `permissionsFor`), و`organizations/users/api-keys/audit` تقرأ `listOrgs/listUsers/listApiKeys/listAudit` (صفر `identity.state.`). `server/m2.mjs` يفتح `openSqlIdentity()` عند `YOUST_IDENTITY=postgres`. **`tests/m2-postgres-http.test.mjs`** يثبت ذلك على خادم HTTP حقيقي: setup/login/cookie `yse_sid` · `/organizations` · `/users` مع عضويات · `/audit` بسلسلة سليمة · 404 لموقع غريب · 3 محاولات فاشلة مسجَّلة في PG · logout يُبطل الجلسة. CI أخضر.
8. ⬜ **`scripts/migrate-identity.mjs`** (المتبقي الوحيد): `--from-json` (شكل `identity-store` في `youst-identity.json`) و`--from-pg-blob` (`youst_identity.doc`)، `--dry-run`، نسخة، تحقق أعداد، تعارضات، معاملة، **إبطال الجلسات (لا تُنقل)**، إبقاء المصدر، دخول تجريبي بعد الترحيل.
8. ⬜ **`scripts/migrate-identity.mjs`**: `--from-json` (يقرأ `youst-identity.json`) و`--from-pg-blob` (يقرأ `youst_identity.doc`)، `--dry-run`، تحقق أعداد/تعارضات، معاملة واحدة، إبطال الجلسات (لا تُنقل)، إبقاء المصدر، ثم دخول تجريبي للتأكيد.

   التوقيعات المطلوبة (async كلها) واستعلاماتها:
   ```
   health()                 → SELECT 1
   bootstrap({email,password,orgName,website})   → BEGIN; INSERT org; INSERT website; INSERT user; INSERT membership; COMMIT  (صلاحية التهيئة تُفحص بصفّ security_settings واحد عبر INSERT ... ON CONFLICT DO NOTHING RETURNING للقفل الذرّي)
   userByEmail(email)       → SELECT * FROM users WHERE lower(email)=lower($1)
   userById(id)
   login({email,password,ip,ua}) → SELECT ... FOR UPDATE; تحقق scrypt; UPDATE failed_count/locked_until; INSERT session; INSERT audit; COMMIT
   validateSession(token)    → UPDATE sessions SET last_seen_at=now(), idle_expires_at=now()+interval WHERE token_hash=$1 AND revoked_at IS NULL AND absolute_expires_at>now() AND idle_expires_at>now() RETURNING *
   logout(token)             → UPDATE sessions SET revoked_at=now() WHERE token_hash=$1
   revokeAllSessions(userId) → UPDATE ... WHERE user_id=$1 AND revoked_at IS NULL
   listSessions(userId)      → SELECT ... revoked_at IS NULL
   membershipsOf(userId)     → SELECT * FROM memberships WHERE user_id=$1
   permissionsFor(userId, websiteId) → from memberships
   websitesFor(userId)       → JOIN memberships/websites
   setStatus({userId,status}) → UPDATE users; revoke sessions في نفس المعاملة
   setPassword/changePassword → UPDATE password_hash داخل معاملة + إبطال الجلسات
   invite / acceptInvite     → INSERT invitations; accept: UPDATE invitations SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() RETURNING  (ذرّي لمرة واحدة)
   requestPasswordReset/consumeReset → نفس النمط على password_resets
   createApiKey/verifyApiKey/revokeApiKey/rotateApiKey → INSERT/SELECT/UPDATE على api_keys (تجزئة فقط)
   audit(entry)              → INSERT audit_logs (seq = BIGSERIAL)؛ hash = sha256(prev_hash||row) عبر SELECT ... FOR UPDATE على آخر صف أو تسلسل جدولي
   verifyAuditChain()        → اجتياز مرتّب والتحقق
   refresh()                 → no-op (لا شيء محلي)
   ```
4. ⬜ **تعديل API**: `GET organizations|users|api-keys|audit` تقرأ عبر دوال المستودع (`listOrgs`, `listUsers`, `listApiKeys`, `listAudit`) بدل `identity.state.*`.
5. ⬜ **الترحيل**: `scripts/migrate-identity.mjs --from-json|--from-pg-blob [--dry-run]` — نسخة، تحقق أعداد، تعارضات، معاملات، إبطال كل الجلسات القديمة (سياسة معلنة)، إبقاء المصدر للقراءة.
6. ⬜ **الاختبارات**: توسيع `verify-identity-pg.mjs` ليضرب `SqlIdentityRepository` (تسجيل دخول/جلسة/إلغاء عبر عميلين)، + فحص أن حزمة `@youst-auth` تتضمن `migrations/*.sql` (`npm pack` ثم فحص المحتوى).

### WP-B — ✅ مكتمل (CI أخضر)
- ✅ **migration 003** + `verify-rls.mjs` — **9/9 تحت الدور المقيَّد نفسه**: لا SUPERUSER/BYPASSRLS · لا DDL · عزل قراءة/تعديل/حذف · رفض إدراج عبر-مؤسسي · بلا سياق = صفر صفوف · السياق لا يتسرّب بعد COMMIT/ROLLBACK.
- ✅ **migration 004** (auth) — `self_memberships`: المستخدم يقرأ **عضوياته فقط** قبل معرفة المستأجر (عبر `app.user_id` في المعاملة)، وإلا فشل الدخول تحت RLS.
- ✅ **`seo-rls.sql` + `apply-seo-rls.mjs`** — GRANT + `FORCE RLS` على `youst_pages`/`youst_revisions` بملكية مشتقة من `websites.org_id`؛ `YOUST_ENSURECHEMA=0` يمنع الدور المقيَّد من DDL.
- ✅ **HTTP تحت `youst_runtime`** — **11/11**: الدور ليس superuser · الخادم يستخدم المستودع المطبَّع والمحدِّد الموزّع · setup/login/`/organizations`/`/users`/`/audit` · 404 لموقع غريب · محاولات فاشلة مسجَّلة · `rate_limits` في القاعدة · logout.
- ✅ تزامن SEO بعمليتين (6/6) · ضوابط موزّعة (7/7).
- ⬜ multi-instance (يُفتح فقط بعد WP-D).
- ✅ **migration 003** + `verify-rls.mjs` — **9/9 ناجحة تحت الدور المقيَّد نفسه** (`youst_runtime`, ليس superuser): ليست SUPERUSER ولا BYPASSRLS · لا تستطيع `CREATE TABLE` ولا تعطيل RLS · عزل قراءة/تعديل/حذف عبر المؤسسات · رفض إدراج صف عبر-مؤسسي · **بلا سياق = صفر صفوف** · **السياق لا يتسرّب** عند إعادة استخدام اتصال المجمّع · rollback ينظّف السياق.
- ✅ **`pg-rate-limit.mjs`** + `verify-distributed.mjs` — **7/7**: قفل مشترك بين عميلين · إلغاء جلسات عبر العملاء · إلغاء مفتاح API عبر العملاء · **دعوة/استعادة: فائز واحد فقط** تحت `Promise.allSettled` · حدّ معدل موزّع (10 من 20 تمرّ بالضبط) · سلسلة تدقيق تبقى سليمة تحت 20 كاتباً متزامناً.
- ✅ **تزامن SEO بعمليتين مستقلتين** — `postgres-store` يفرض الشرط في القاعدة (`WHERE version = EXCLUDED.version - 1`) ويرمي `ECONFLICT` عند 0 صفوف؛ **6/6** في CI: فائز واحد، لا lost update، كاتب قديم يُرفض بلا تغيير النسخة، `refresh()` يقرأ commit خارجياً، مراجعات فريدة بلا أيتام.
- ✅ **حدّ المعدل مربوط بالخادم**: `createApi({limiter})`، `server/m2.mjs` يفتح `PgRateLimiter` عند postgres، واختبار HTTP يؤكد `srv.limiter.constructor.name === 'PgRateLimiter'` ووجود صفوف في `rate_limits`.
- ✅ **سياق المستأجر مربوط**: `withTenant(orgIds, fn)` يضبط `set_config('app.org_ids', …, true)` في **نفس المعاملة**، ويُستخدم في `listOrgs/listApiKeys/listAudit/getWebsite`، والمؤسسات تأتي من **العضوية الموثَّقة** فقط (`ctx.memberships`) لا من العميل. `server/m2.mjs` يرفض دوراً `superuser/BYPASSRLS` في الإنتاج ويلوّغ تحذيراً محلياً.
- ⬜ **تشغيل التطبيق نفسه بدور `youst_runtime`** (آخر بند لـWP-B): لا يزال الخادم يتصل بصلاحية المالك في CI، لذا حماية RLS للتطبيق غير مُثبتة بعد؛ المطلوب: تشغيل `tests/m2-postgres-http.test.mjs` بعنوان `youst_runtime` + منح GRANT على جداول SEO (`youst_pages/youst_revisions`) + RLS عليها.
- ⬜ multi-instance (يُفتح فقط بعد WP-D).

### WP-C — إكمال المصادقة (جزئي · TOTP مُتحقَّق)
- ✅ **TOTP (RFC 6238) + أسرار مشفَّرة + رموز استرداد** — `mfa.mjs` + migration 005 + `verify-mfa.mjs` (**11/11 على PostgreSQL**): URI متوافق مع Google/Microsoft Authenticator · سر مشفَّر `v1:` في القاعدة (لا نص صريح) · تأكيد خاطئ مرفوض · تفعيل يعيد 10 رموز مرة واحدة · **الدخول لا يُصدر جلسة قبل العامل الثاني** · رمز خاطئ/منتهي/مُعاد استخدامه مرفوض · **رمز استرداد يُستخدم مرة واحدة** · تسابق على نفس الرمز ⇒ فائز واحد · تعطيل يتطلب كلمة المرور ويُبطل الجلسات · سلسلة التدقيق سليمة.
- ✅ **MFA عبر HTTP** — 5 مسارات (`enroll/confirm/verify/recovery/disable`)، **الدخول 202 بلا كوكي قبل العامل الثاني**، `tests/m2-mfa-http.test.mjs` **10/10**: enroll/URI · تأكيد خاطئ 400 · تفعيل 201 + 10 رموز وإبطال الجلسات · 202 بلا كوكي · رمز خاطئ 400 · رمز صحيح 200 + كوكي · تحدي منتهٍ 400 · رمز استرداد مرة واحدة 400 في الثانية · تعطيل يتطلب كلمة المرور (401 ثم 200) ويُبطل الجلسة · أحداث `mfa.*` في التدقيق. عقد API **44/44**.
- ✅ **SMTP + Mailpit** — `mailer.mjs` (nodemailer) + `verify-mail.mjs` **8/8 في CI مع خدمة Mailpit**: تسليم دعوة عربية وإنجليزية لمستلم صحيح · قالب استعادة بكلمة مرور مرة واحدة · إشعارا تغيير كلمة/MFA · رفض حقن الترويسة عبر المستلم (`BAD_RECIPIENT`) · فشل SMTP ميت يُبلَّغ بلا استثناء · غياب SMTP ⇒ `configured:false` (لا ادعاء إرسال). روابط من `YOUST_PUBLIC_URL` لا من Host.
- ✅ **البريد مربوط بالمسارات (E2E)** — `tests/m2-mail-http.test.mjs` **8/8 مع Mailpit وخادم HTTP حقيقي**: دعوة تُسلَّم فعلياً بلا رمز في الاستجابة · القبول مرة واحدة (400 في الثانية) · دعوة منتهية 400 · استعادة تُسلَّم والرمز غير ظاهر · حساب مجهول بنفس الاستجابة وبلا بريد · الاستعادة مرة واحدة · كلمة قديمة تفشل والجلسات تُبطل.
- ⚠️ **إشعار تغيير كلمة المرور** غير مربوط: لا مسار `POST /auth/password` قائم في API v1 (تغيير الكلمة يحدث عبر الاستعادة/الإدارة). إشعارات MFA مربوطة.
- ✅ WP-C مكتمل عملياً (TOTP · رموز استرداد · MFA HTTP · SMTP · Mailpit).

### WP-D — قبول النشر (جزئي: 2.1 مُتحقَّق)
- ✅ **عمليتان مستقلتان على قاعدة واحدة بدور `youst_runtime`** — `tests/m2-two-server.test.mjs` **6/6 في CI**: عمليتان بمعرّفين مختلفين · دخول على A يعمل على B · `logout` على B يُبطل جلسة A · مفتاح API يعمل عبر الخادمين ويُقتل بالإلغاء من B · **قفل الحساب من A يمنع B** · تعطيل الحساب يمنع A. أصلح أثناءها 3 عيوب RLS حقيقية: كتابة مفتاح/دعوة بلا سياق مستأجر، قراءة مفتاح للمصادقة، وإلغاء/تدوير بلا مالك.
- ⬜ **2.2 عزل فعلي بموارد SEO**: مؤسستان بمواقع/صفحات/مراجعات حقيقية — لم يُنفَّذ.
- ⬜ **2.3 تزامن SEO عبر HTTP** (409 عند ECONFLICT) — لم يُنفَّذ (المستودع مُثبت بعمليتين 6/6).
- ⬜ **2.4 انقطاع القاعدة → /readyz 503 → تعافٍ** · **2.5 نسخ/استعادة** · **2.6 إعادة تشغيل** — لم تُنفَّذ.

### WP-E — تحقق نهائي
مصفوفة 35 بنداً فردية (VERIFIED/PARTIAL/NOT IMPLEMENTED/NOT VERIFIED/N/A) · قياسات p50/p95/p99 · تحديث الوثائق · `m2.1-rc` عند النجاح.

### WP-F — الانتقال إلى M3
فرع `m3-installer` من commit M2.1 المُتحقَّق · Universal Installer + SDK.

## القيود الحقيقية

- Docker daemon **متوقف محلياً** → كل تحقق PostgreSQL يجري في GitHub Actions (service `pg`).
- الدفع إلى GitHub قد يتباطأ/ينتهي بمهلة ثم ينجح في الخلفية — تحقق من `git ls-remote` قبل إعادة المحاولة.
- لا أسرار في المستودع؛ كلمة مرور CI هي `ci-postgres` للاختبار فقط.

## أوامر التحقق الناجحة الآن

```bash
npm run test:all            # exit 0 · 24 حزمة
npm run test:m2-auth        # 18/18
npm run test:m2-security    # 26/26
npm run test:m2-contract    # 3/3 (39/39 مساراً)
npm run accept:m1           # 16/16
npm run accept:m2           # 13/13
node scripts/verify-postgres.mjs   # في CI فقط
node scripts/verify-identity-pg.mjs # في CI فقط (8 فحوص)
```

## الخطوة التالية الفورية

كتابة `packages/youst-auth/migrations/001_identity.sql` ثم `PostgresIdentityStore` المطبيعي، وربطه في `server/m2.mjs`، ثم توسيع `verify-identity-pg.mjs` ليُشغَّل على الجداول الجديدة.
