# التركيب — كيف تضيف Youst إلى موقع برمجة خاصة

ثلاثة أشكال، بنفس المحرك. اختر واحداً:

---

## 1) Next.js — إضافة بناء (بدون تغيير صفحة واحدة)

```bash
npm i -D @youst/next        # من هذا المستودع (workspace) حتى يُنشر على npm
```

`next.config.mjs`:

```js
import { withYoust } from '@youst/next';

export default withYoust({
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
فلا يجد ملفات ولا يطبّق شيئاً. لذلك `withYoust` احتياطي فقط والطريق المدعوم هو الأمر بعد البناء:

```bash
npx youst-next --site out --base https://client.example
```

## 2) أي مولّد (Hugo · 11ty · Jekyll · HTML يدوي · Astro)

```bash
npx youst-next --site dist --base https://client.example [--schema] [--overwrite] [--no-sitemap]
```

في GitHub Actions:

```yaml
- run: npm ci && npm run build
- run: npx youst-next --site dist --base ${{ vars.SITE_URL }}
- uses: actions/upload-artifact@v4
  with: { name: youst-report, path: dist/youst-report.json }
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
| `youst-report.json` | ما تغيّر في كل صفحة |

**لا يفعل:** لا يلمس وسمًا موجودًا (إلا `--overwrite`) · لا يكتب `.bak` (المخرجات تُعاد بناؤها) ·
لا يعدّل `<body>` · لا يخترع وصفًا من خارج الصفحة.

## نتائج مقيسة (لا تقديرات)

| الحالة | النتيجة |
|---|---|
| 60 صفحة حقيقية بعد تجريد وسوم SEO (محاكاة تصدير Next خام) | **60/60** تغيّرت · 8 وسوم لكل صفحة · **4.0s** |
| تشغيل ثانٍ على نفس الملفات | **0** تغييرات (idempotent) |
| 300 صفحة من موقع محسَّن مسبقاً | **0** تغييرات (لا يعبث بما هو سليم) |
| الاختبارات | `youst-core` 5 ✓ · `youst-next` 8 ✓ |
