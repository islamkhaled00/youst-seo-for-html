# INSTALLATION

> ثلاث حالات: CLI لإضافة البناء · Next.js · المستودع نفسه (تطوير).

## 1) أي موقع ثابت (الأسرع)

```bash
# من مجلد المشروع
npm i -D @youst/cli @youst/store @youst/core      # عند نشرها على npm
# أو من tarballs محلية:
npm pack packages/youst-core packages/youst-store packages/youst-cli
npm i ./youst-core-1.0.0.tgz ./youst-store-1.0.0.tgz ./youst-cli-1.0.0.tgz
```

```bash
npm run build                     # أي مولّد: next export · hugo · 11ty · astro
npx youst init  --site dist --store youst-data --base https://client.example --name "اسم الموقع"
npx youst set   --store youst-data --page /about/ --title "من نحن" --description "..." --keyphrase "من نحن"
npx youst apply --site dist --store youst-data           # أو --dry-run أولاً
npx youst verify --site dist --store youst-data          # exit 0 = لا انحراف
```

أضِف في CI بعد البناء:

```yaml
- run: npx youst apply --site dist --store youst-data
- run: npx youst verify --site dist --store youst-data
```

## 2) Next.js

```js
// next.config.mjs
import { withYoust } from '@youst/next';
export default withYoust({ output: 'export' }, { base: 'https://client.example', outDir: 'out' });
```

**تنبيه صادق:** خطاف Webpack `done` قد يسبق اكتمال التصدير في بعض الإصدارات.
الطريق المضمون: `npx youst-next --site out --base https://client.example` بعد `next build`.

## 3) المستودع نفسه (تطوير)

```bash
git clone https://github.com/islamkhaled00/youst-seo-for-html
cd youst-seo-for-html
npm install
npm run test:all          # يجب أن يخرج 0
node server/serve.mjs --site "E:/path/to/built-site" --port 4757
# http://127.0.0.1:4757/__youst/admin
```

## 4) القياس الميداني (اختياري)

```bash
node cli/psi.mjs --key AIza... --origin https://client.example
node cli/gsc.mjs --key key.json --property https://client.example/ --site ./dist --inspect 25
```

## 5) التحقق من التركيب

```bash
npx youst --help 2>/dev/null || npx youst        # يسرد الأوامر
npm run test:store && npm run test:ssrf          # في المستودع
node scripts/acceptance-m1.mjs .                 # 16 فحص قبول من tarballs
```

## 6) إلغاء التركيب

```bash
npm uninstall @youst/cli @youst/store @youst/core @youst/next
rm -rf youst-data            # يحذف السجلات — احتفظ بـ export أولاً
npx youst export --store youst-data --file youst-backup.json
```
