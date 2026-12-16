# INSTALLATION

> ثلاث حالات: CLI لإضافة البناء · Next.js · المستودع نفسه (تطوير).


## 0) الأمر الواحد (M3 — Universal Installer)

```bash
# 1) خطّة فقط — لا يكتب شيئاً، ويعرض كل خطوة وسببها
npx rankmadar-install --root . --base https://client.example --name "اسم الموقع"

# 2) تنفيذ الخطوات الإضافية فقط
npx rankmadar-install --root . --base https://client.example --name "اسم الموقع" --apply

# 3) أو JSON للربط مع أي أداة
npx rankmadar-install --root . --base https://client.example --json
```

يكتشف المشروع بنفسه ويعرض الدليل: **WordPress** (`wp-config.php`/`wp-content`) ·
**Next.js** (`next` في الاعتماديات أو `next.config.*`) · **موقع ثابت** (`dist/out/public/_site/build`) · **عام**.

ما يكتبه (إضافي فقط، ودائماً داخل المشروع):

| المسار | لماذا |
|---|---|
| `.rankmadar/config.json` | مصدر واحد للحقيقة: النوع، الرابط الأساسي، اسم الموقع |
| `.rankmadar/ci-rankmadar.yml` | مقطع CI جاهز للصق (apply/verify أو rankmadar-next) |
| `.rankmadar/README.md` | الخطوات اليدوية المتبقية، مكتوبة حيث ستُوجد |
| `wp-content/mu-plugins/rankmadar/rankmadar.php` | (WordPress) يُدرج المحرك فقط إذا كان `youst-engine.js` موجوداً |

ما يرفضه صراحةً: تعديل ملف موجود بمحتوى مختلف (إلا بـ`--force`) · الكتابة خارج جذر المشروع ·
`baseUrl` غير مطلق أو غير http/https · مجلد غير موجود. وإعادة التشغيل **لا تُغيّر بايتاً** (idempotent).
نسخ `youst-engine.js` يبقى **خطوة يدوية** معلنة — لا يجلب المثبِّت شيئاً من الشبكة ولا يلمس موقعاً حياً.

## 1) أي موقع ثابت (الأسرع)

```bash
# من مجلد المشروع
npm i -D @rankmadar/cli @rankmadar/store @rankmadar/core      # عند نشرها على npm
# أو من tarballs محلية:
npm pack packages/rankmadar-core packages/rankmadar-store packages/rankmadar-cli
npm i ./rankmadar-core-1.0.0.tgz ./rankmadar-store-1.0.0.tgz ./rankmadar-cli-1.0.0.tgz
```

```bash
npm run build                     # أي مولّد: next export · hugo · 11ty · astro
npx rankmadar init  --site dist --store rankmadar-data --base https://client.example --name "اسم الموقع"
npx rankmadar set   --store rankmadar-data --page /about/ --title "من نحن" --description "..." --keyphrase "من نحن"
npx rankmadar apply --site dist --store rankmadar-data           # أو --dry-run أولاً
npx rankmadar verify --site dist --store rankmadar-data          # exit 0 = لا انحراف
```

أضِف في CI بعد البناء:

```yaml
- run: npx rankmadar apply --site dist --store rankmadar-data
- run: npx rankmadar verify --site dist --store rankmadar-data
```

## 2) Next.js

```js
// next.config.mjs
import { withRankMadar } from '@rankmadar/next';
export default withRankMadar({ output: 'export' }, { base: 'https://client.example', outDir: 'out' });
```

**تنبيه صادق:** خطاف Webpack `done` قد يسبق اكتمال التصدير في بعض الإصدارات.
الطريق المضمون: `npx rankmadar-next --site out --base https://client.example` بعد `next build`.

## 3) المستودع نفسه (تطوير)

```bash
git clone https://github.com/islamkhaled00/youst-seo-for-html
cd rankmadar
npm install
npm run test:all          # يجب أن يخرج 0
node server/serve.mjs --site "E:/path/to/built-site" --port 4757
# http://127.0.0.1:4757/__rankmadar/admin
```

## 4) القياس الميداني (اختياري)

```bash
node cli/psi.mjs --key AIza... --origin https://client.example
node cli/gsc.mjs --key key.json --property https://client.example/ --site ./dist --inspect 25
```

## 5) التحقق من التركيب

```bash
npx rankmadar --help 2>/dev/null || npx rankmadar        # يسرد الأوامر
npm run test:store && npm run test:ssrf          # في المستودع
node scripts/acceptance-m1.mjs .                 # 16 فحص قبول من tarballs
```

## 6) إلغاء التركيب

```bash
npm uninstall @rankmadar/cli @rankmadar/store @rankmadar/core @rankmadar/next
rm -rf rankmadar-data            # يحذف السجلات — احتفظ بـ export أولاً
npx rankmadar export --store rankmadar-data --file rankmadar-backup.json
```

## نتائج قبول المثبِّت (M3) — مُنفَّذة، لا مُعلنة

`tests/m3-install-e2e.test.mjs` لا يستورد من المستودع: يحزم الحزم الأربع بـ`npm pack`، يثبّتها في مشروع نظيف،
ثم يشغّل **نقاط الدخول الخاصة بالحزم المثبَّتة** على ملفات حقيقية.

| الهدف | ما أُثبت |
|---|---|
| موقع HTML مكتوب يدوياً | كشف `static` + `dist/` كدليل · تثبيت · `rankmadar init` → `set` → `apply` ⇒ **`<title>` و`<meta name="description">` و`canonical` و`og:*` في ملف HTML الناتج** · `rankmadar verify` بلا انحراف |
| موقع Next.js | كشف `next@15` + `next.config.mjs` · كتابة `.rankmadar` فقط · أمر ما بعد البناء · **لا `next.config` منافس** |
| مضيف PostgreSQL | يبدأ من مجلد البيانات الذي أنشأه المثبِّت · `/readyz` 200 · setup/login · قائمة صفحات مُقيَّدة بالموقع |

### التكرار والترقية والتراجع والإزالة

| العملية | السلوك المُتحقَّق |
|---|---|
| `--apply` مرة ثانية | الشجرة **بايت-ببايت** كما هي (idempotent) |
| حماية المصدر | كل ملف قائم يبقى كما هو؛ `.rankmadar/manifest.json` يسجّل بصمة كل ملف كتبه المثبِّت |
| `--upgrade` | يعيد كتابة الملفات التي **لم يلمسها المشغّل** فقط، ويأخذ نسخة احتياطية قبل الاستبدال |
| تعديل بشري | `--upgrade` **يتركه** ويُبلّغ `kept: … operator edited it` |
| `--rollback` | يستعيد أحدث نسخة احتياطية بايت-ببايت ويُحدِّث البصمة |
| `--uninstall` | يحذف ملفات المثبِّت غير المعدَّلة فقط، ويُبقي الموقع وملفات المشغّل (اختياري `--purge` لمجلد `.rankmadar`) |
| اللغة | `.rankmadar/README.md` بالعربية افتراضياً، و`--lang en` بالإنجليزية |
| غير تفاعلي | غياب `--base` ⇒ فشل واضح (`baseUrl is required`) بدل تخمين |

### غير مُتحقَّق (معلن)

- **تشغيل WordPress فعلي**: البيئة الحالية بلا WP runtime؛ المُثبت مُتحقَّق على fixtures + `php -l` + بنية الوسم فقط.
  لا ندّعي توافقاً كاملاً مع WordPress وقت التشغيل.
- **الترقية بين إصدارين حقيقيين**: الترقية مُتحقَّقة بحالات مُصنَّعة (ملف قديم بنسخة سابقة)، لا بإصدارين منشورين.

## المحرّر المدمج (M4)

`rankmadar-install --apply` يكتب أيضاً:

| المسار | الغرض |
|---|---|
| `.rankmadar/editor.html` | صفحة محرّر مستقلة (تُفتح مباشرة أو داخل iframe) |
| `.rankmadar/editor/editor.js` · `.rankmadar/editor/editor.css` | أصول المحرّر المستضافة ذاتياً (بلا CDN) |

وإذا كان الموقع يعمل بمضيف RankMadar فالمحرّر متاح على `/editor` من نفس الحزمة.
الدليل الكامل: `docs/EDITOR.md`.
