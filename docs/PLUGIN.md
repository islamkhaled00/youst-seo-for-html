# التركيب — كيف تضيف RankMadar إلى موقع برمجة خاصة

ثلاثة أشكال، بنفس المحرك. اختر واحداً:

---

## 1) Next.js — إضافة بناء (بدون تغيير صفحة واحدة)

```bash
npm i -D @rankmadar/next        # من هذا المستودع (workspace) حتى يُنشر على npm
```

`next.config.mjs`:

```js
import { withRankMadar } from '@rankmadar/next';

export default withRankMadar({
  output: 'export',            // static export
}, {
  base: 'https://client.example',
  outDir: 'out',
  onlyMissing: true,           // لا يلمس أي وسم موجود
  schema: false,               // JSON-LD العام (WebPage) — اختياري
});
```

ثم:

```bash
next build
```

**مُثبت على Next 15 (`output:'export'`):** خطاف `done` يعمل **قبل** كتابة `out/`،
فلا يجد ملفات ولا يطبّق شيئاً. لذلك `withRankMadar` احتياطي فقط والطريق المدعوم هو الأمر بعد البناء:

```bash
npx rankmadar-next --site out --base https://client.example
```

## 2) أي مولّد (Hugo · 11ty · Jekyll · HTML يدوي · Astro)

```bash
npx rankmadar-next --site dist --base https://client.example [--schema] [--overwrite] [--no-sitemap]
```

في GitHub Actions:

```yaml
- run: npm ci && npm run build
- run: npx rankmadar-next --site dist --base ${{ vars.SITE_URL }}
- uses: actions/upload-artifact@v4
  with: { name: rankmadar-report, path: dist/rankmadar-report.json }
```

## 3) GitHub App — «إضافة» بلا أي تشغيل عند العميل

يصبح الوكيل يقرأ المستودع، يحلّل الصفحات، ويفتح **Pull Request** بالتعديلات.
هذا الجزء لم يُبنَ بعد (المرحلة التالية في `docs/AGENT-BRIEF.md`).

---

## ما يفعله بالضبط

| يضيف إن كان ناقصاً | من أين القيمة |
|---|---|
| `<title>` | نص `<h1>` (لا اختراع كلمات) |
| `meta description` | أول جملة من نص الصفحة، بحد 158 حرفاً |
| `link rel=canonical` | `base` + مسار الملف |
| `og:title/description/type/url` + `twitter:card` | من نفس القيم |
| `sitemap.xml` | كل `index.html` + `lastmod` من تاريخ الملف |
| `rankmadar-report.json` | ما تغيّر في كل صفحة |

**لا يفعل:** لا يلمس وسمًا موجودًا (إلا `--overwrite`) · لا يكتب `.bak` (المخرجات تُعاد بناؤها) ·
لا يعدّل `<body>` · لا يخترع وصفًا من خارج الصفحة.

## نتائج مقيسة (لا تقديرات)

| الحالة | النتيجة |
|---|---|
| 60 صفحة حقيقية بعد تجريد وسوم SEO (محاكاة تصدير Next خام) | **60/60** تغيّرت · 8 وسوم لكل صفحة · **4.0s** |
| تشغيل ثانٍ على نفس الملفات | **0** تغييرات (idempotent) |
| 300 صفحة من موقع محسَّن مسبقاً | **0** تغييرات (لا يعبث بما هو سليم) |
| الاختبارات | `rankmadar-core` 5 ✓ · `rankmadar-next` 8 ✓ |

---

## Plugin SDK (M3)

حزمة `@rankmadar/plugin-sdk` تعرّف عقد الإضافة: بيانات (manifest) + معالجات (handlers)، والخطافات ثابتة ومغلقة.

```js
import { definePlugin, createRegistry, loadPlugin } from '@rankmadar/plugin-sdk';

const registry = createRegistry({ timeoutMs: 2000, maxPlugins: 50 });

registry.register(definePlugin({
  name: 'title-guard',            // 3–40 حرفاً: a-z 0-9 -
  version: '1.0.0',               // semver
  hooks: ['metadata:validate'],
  permissions: ['metadata.read'],
  order: 10,                      // الأصغر أولاً، ثم الاسم
  handlers: {
    'metadata:validate': async (page) => ({ ok: true }),
  },
}));

const results = await registry.run('metadata:validate', { page: { id: 'p1' } });
// [{ plugin: 'title-guard', ok: true, ms: 3, output: {...} }]
```

### الخطافات المسموحة (لا تُوسَّع من الإضافة)

`install:afterPlan` · `page:beforeRender` · `page:afterRender` · `metadata:validate` ·
`analysis:afterRun` · `audit:append`

### الضمانات

1. **التحقق أولاً:** `validateManifest` يفحص الاسم/الإصدار/`main`/الخطافات/الصلاحيات ويعيد قائمة أخطاء دقيقة.
2. **الصلاحيات بلا تفويض:** الإضافة لا تحصل على صلاحية لم يمنحها المضيف (`allowedPermissions`, والافتراضي هو كتالوج محدود).
3. **الحِمل مجمَّد:** كل معالج يستلم نسخة عميقة مجمَّدة — محاولة التعديل لا تمس حالة المضيف.
4. **العزل:** إضافة تُرمي استثناءً أو تعلّق ⇒ نتيجة `ok:false` مع `error.code`، وبقية الإضافات والمضيف يكملون العمل (`EPLUGIN_TIMEOUT` عند تجاوز المهلة).
5. **لا هروب من المسار:** `loadPlugin` يرفض `main` خارج مجلد الإضافة ويقرأ `rankmadar-plugin.json` فقط منه.
6. **الترتيب حتمي:** (`order`, ثم الاسم) — نفس النتيجة في كل تشغيل.

### ملف `rankmadar-plugin.json`

```json
{
  "name": "title-guard",
  "version": "1.0.0",
  "main": "index.mjs",
  "hooks": ["metadata:validate"],
  "permissions": ["metadata.read"],
  "order": 10
}
```

---

## ربط الإضافة بالمضيف (M3 — مكتمل)

الإضافات اختيارية تماماً: بلا إعداد لا يُشغَّل أي كود إضافة.

```bash
RANKMADAR_PLUGIN_DIRS=/srv/plugins/title-guard,/srv/plugins/link-audit \
RANKMADAR_PLUGIN_PERMISSIONS=metadata.read,audit.read \
  node server/m2.mjs
```

- **`RANKMADAR_PLUGIN_DIRS`** — قائمة مجلدات؛ كل مجلد فيه `rankmadar-plugin.json` + وحدة المعالجات.
- **`RANKMADAR_PLUGIN_PERMISSIONS`** — الصلاحيات المسموح بها (القائمة الافتراضية `metadata.read` فقط عند ضبط مجلدات).
- إضافة لا تُحمَّل ⇒ **الخادم لا يبدأ** ويطبع السبب (`plugin "…" refused: …`)، لا تشغيل نصف مسلَّح.
- عند بدء ناجح: `[plugins] loaded N from M directory(ies)` في السجل.

### نقطة الاعتراض الحقيقية: `metadata:validate`

قبل كتابة أي تعديل على بيانات صفحة (`PUT /websites/:wid/pages/:pid`) يُستدعى الخطاف بحِمل مجمَّد:

```js
{ websiteId, pageId, fields: { title, description, ... }, current: { title, description } }
```

- `{ ok: false, reason }` من إضافة ⇒ **400 `EVALID`** ولا يُكتب شيء (لا نسخة جديدة، لا تغيير إصدار) — قرار المضيف، والإضافة تُشير فقط.
- إضافة تُرمي أو تتجاوز 500ms ⇒ تُسجَّل في نتيجة الخطاف ولا تمنع الكتابة.

هذا مُثبت على خادم حقيقي في `tests/m3-plugin-host.test.mjs` **5/5**: تحميل الإضافة · اعتراض يمنع الكتابة ويُبقي السجل بلا تغيير · نفس الكتابة تمرّ عند الموافقة بإصدار واحد جديد · إضافة معطوبة توقف بدء الخادم.

---

## قبول PostgreSQL (M3)

`tests/m3-plugin-pg.test.mjs` يشغّل المضيف الحقيقي بدور `rankmadar_runtime` على جداول حقيقية:

- **التحميل:** خمس إضافات من خمسة مجلدات تُحمَّل عند البدء.
- **الاعتراض قبل الحفظ:** إضافة ترتّب أولاً (`order: 1`) ترفض ⇒ **400 `EVALID`** باسمها، وصفر تغيير في السجل،
  **صفر نسخة جديدة**، ونفس رقم الإصدار.
- **العزل:** إضافة تُرمي وأخرى تتجاوز المهلة (5 ثوانٍ مقابل مهلة 500ms) ⇒ الكتابة تنجح مرة واحدة، بإصدار واحد ونسخة واحدة.
- **الحتمية:** الإضافة ذات الترتيب الأدنى هي التي تُذكر في الرفض، لا الأخرى.
- **نطاق المستأجر:** الحِمل يحمل `websiteId` الخاص بالطلب؛ كتابة المستأجر B لا تلمس صفوف A.
- **الصلاحيات:** إضافة تطلب `audit.read` دون منح ⇒ **الخادم لا يبدأ** ويطبع السبب.

### وضع الأمان

الإضافة **لا تحصل على اتصال قاعدة بيانات ولا على كائن مستودع**: تستلم حِملاً مجمَّداً (بيانات) وتُرجع حكماً.
كل كتابة يقوم بها المضيف بعد الفحص، وداخل نطاق الموقع المُصادق، ومع معاملة واحدة. الرفض يسبق أي كتابة.
