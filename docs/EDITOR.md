# المحرّر المدمج — RankMadar SEO Editor

حزمة `@rankmadar/editor` تعطي واجهة تحرير SEO حقيقية فوق API RankMadar المُصادق. لا تحلّل الواجهة شيئاً بنفسها:
كل درجة وكل فحص يأتي من المحرك عبر `POST /websites/:wid/pages/:pid/analysis`.

## كيف تفتحه

| الحالة | الطريق |
|---|---|
| موقع يعمل بمضيف RankMadar | `https://<host>/editor` (أو `/editor?lang=en`) |
| لوحة إدارة خاصة بك | انسخ `.rankmadar/editor/` التي يكتبها المثبِّت، أو ضع `<iframe src="https://<host>/editor">` |
| صفحة مستقلة بعد التثبيت | `.rankmadar/editor.html` (تشير إلى `./editor/editor.js` و`./editor/editor.css`) |

لا CDN ولا خدمة مدفوعة: الملفات تُقدَّم من نفس الحزمة/المضيف، والتحليل من نفس الـAPI.

## الشاشة

- **الهوية:** الموقع الحالي · مسار الصفحة · رقم الإصدار.
- **الحقول:** العبارة المفتاحية · عنوان SEO · الرابط (slug) · وصف الميتا · المحتوى الذي يُحلَّل
  (يُرسل للتحليل فقط، ولا يُحفظ).
- **الدرجات:** SEO وقابلية القراءة (0–100) مع مؤشر أخضر/برتقالي/أحمر/معلوماتي.
- **التحليل:** تبويبان (SEO · قابلية القراءة) وقائمة فحوص بنصوص مُعرَّبة، وطبقة عربية إضافية عندما تكون اللغة عربية.
- **التوصيات:** لكل فحص مُقيَّم غير أخضر توصية واحدة قابلة للتنفيذ.
- **المعاينة:** مقتطف نتيجة البحث في وضعي سطح المكتب والجوال، مع عدّاد طول العنوان (60) والوصف (160).
- **الحفظ:** زر حفظ + مؤشر تغييرات غير محفوظة + تحذير عند مغادرة الصفحة.
- **المراجعات:** قائمة كاملة، واستعادة بتأكيد صريح — الاستعادة تُنشئ مراجعة جديدة ولا تمحو التاريخ.

## السلوك المُتحقَّق في متصفح حقيقي

| السيناريو | النتيجة |
|---|---|
| تسجيل الدخول من داخل المحرّر | يعمل، ويُخزَّن رمز CSRF من `/auth/state` |
| تحرير العبارة المفتاحية | تحليل مباشر بعد 400ms، الدرجة تتغيّر فعلياً (58 → 52) |
| تبديل العربية/الإنجليزية | الاتجاه والوسوم تتغيّر، **والنص غير المحفوظ يبقى** |
| الحفظ | 200 ⇒ `Saved · v2` وإصدار جديد ومراجعة واحدة |
| إعادة التحميل | البيانات والإصدار والمراجعات تبقى |
| الاستعادة | رجوع القيمة، **إصدار جديد v3** |
| كتابة قديمة (If-Match قديم) | **409**، لا كتابة، ويبقى نصك + زر «تحميل النسخة المحفوظة» |
| تحليل فقط | صفر كتابة (لا إصدار ولا مراجعة) |
| مفاتيح API | بلا `analysis.run`/`metadata.edit` ⇒ 403 (ولا 500) |
| موقع آخر | 404 |
| الجوال (390px) | عمود واحد، بلا قصّ |

## الأمان

- الجلسة عبر كوكي `rm_sid` (HttpOnly) + رمز CSRF لكل طلب كاتب.
- الصلاحيات: `metadata.read` للقراءة، `metadata.edit` للحفظ، `analysis.run` للتحليل، `revision.read/rollback` للمراجعات.
- نطاق الموقع يُفحص في كل نداء (`websiteScope`) — 404 لا 403 كي لا يُكشف وجود معرّفات موقع آخر.
- لا يُخزَّن أي شيء من التحليل؛ الحفظ وحده يكتب.

## التثبيت

```bash
npx rankmadar-install --root . --base https://client.example --apply
# يكتب: .rankmadar/editor.html · .rankmadar/editor/editor.js · .rankmadar/editor/editor.css
```

`--upgrade` يحدّث ملفات المحرّر غير المعدَّلة فقط ويأخذ نسخة احتياطية، و`--uninstall` يحذف ما كتبه المثبِّت فقط.

## Global settings (M5)

The editor carries the website-level settings card: name, base URL, title separator, default title/description and one
template per content type that actually exists on the site (never invented types). Templates offer the six validated
variables — `%%title%% %%sitename%% %%sep%% %%slug%% %%keyphrase%% %%excerpt%%` — with Arabic/English explanations, and a live
resolved preview produced by `POST /websites/:wid/settings/preview` (the same `resolveMetadata` used by the API and the CLI;
the preview never writes).

Saving requires `website.manage`: a 403 is shown as read-only, a 400 surfaces the server's validation message, an
unexpected 500 is reported without pretending success. The unsaved-changes indicator lives in the card header.
