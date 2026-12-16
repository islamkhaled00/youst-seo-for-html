# ربط الأداة بمولّد الموقع (`site.py`)

موقعك لا يحفظ صفحاته يدوياً: `site.py` يعيد بناء `OUT/` في كل تشغيل. لذلك أي تعديل مباشر على HTML
سيُمسح في البناء القادم. الحل المعتمد هنا: **ملف اعتمادات لكل صفحة** (`seo-overrides.json`)
يُطبَّق بعد البناء، ويبقى المصدر الوحيد للحقيقة.

## الطريقة الموصى بها: تطبيق بعد البناء (بلا تعديل المولّد)

```bash
# 1) بناء الموقع كما هو
MIG_OUT=/path/to/site/ python site.py

# 2) معاينة ما سيتغيّر (لا يكتب شيئاً)
node "E:/rankmadar seo plugin/rankmadar plugin for html/cli/overrides.mjs" apply \
     --site /path/to/site --overrides seo-overrides.json --dry-run

# 3) التطبيق الفعلي (نسخة .bak مرة واحدة لكل صفحة)
node "E:/rankmadar seo plugin/rankmadar plugin for html/cli/overrides.mjs" apply \
     --site /path/to/site --overrides seo-overrides.json
```

الناتج: الصفحات المكتوب لها اعتماد فقط تُعدَّل في `<head>`، والبقية تبقى بايت-مطابقة.
تشغيل ثانٍ بلا تغيير = `written: 0 · unchanged: N`.

في CI (GitHub Actions) ضع الخطوة بعد البناء:

```yaml
- name: Apply RankMadar SEO overrides
  run: node "E:/rankmadar seo plugin/rankmadar plugin for html/cli/overrides.mjs" apply --site public --overrides seo-overrides.json
```

## الشكل

```json
{
  "version": 1,
  "site": "/path/to/site",
  "pages": {
    "/factories/2m-electric/": {
      "title": "تو إم إلكتريك — كابلات وأسلاك | صنع في مصر",
      "description": "…",
      "robots": "index,follow",
      "canonical": "https://madeinegyptgate.com/factories/2m-electric/",
      "updated": "2026-12-06T17:00:00.000Z"
    }
  }
}
```

المفتاح = مسار الصفحة (`/factories/2m-electric/`)، مأخوذ من `canonical` إن وُجد، وإلا من موقع الملف
نسبةً لجذر الموقع. هذا يجعل المفتاح مستقلاً عن اسم الدليل المحلي.

## إضافة اعتماد لصفحة

```bash
node cli/overrides.mjs add --site /path/to/site \
  --page factories/2m-electric/index.html \
  --title "…" --description "…" --robots "index,follow"
node cli/overrides.mjs list
```

## البديل: تمرير الاعتمادات إلى المولّد نفسه

إن رغبت في أن يكتب `site.py` القيم من البداية (بلا خطوة تطبيق)، أضف في نهايته — بعد أن تُكتب كل الصفحات — حلقة تقرأ الملف نفسه:

```python
# after the page loop, before/after seo_files(OUT, ...)
import json as _json, os as _os, re as _re, html as _html

def _apply_rankmadar_overrides(out_dir, overrides_path='seo-overrides.json'):
    if not _os.path.exists(overrides_path):
        return 0
    pages = _json.load(open(overrides_path, encoding='utf-8')).get('pages', {})
    if not pages:
        return 0
    changed = 0
    for root, _dirs, files in _os.walk(out_dir):
        for name in files:
            if not name.endswith('.html'):
                continue
            fp = _os.path.join(root, name)
            rel = _os.path.relpath(fp, out_dir).replace(_os.sep, '/')
            key = '/' + _re.sub(r'(^|/)index\.html?$', r'\1', rel)
            entry = pages.get(key) or pages.get(key.rstrip('/') + '/')
            if not entry:
                continue
            src = open(fp, encoding='utf-8').read()
            out = src
            if entry.get('title'):
                out = _re.sub(r'<title[^>]*>[\s\S]*?</title>',
                              '<title>%s</title>' % _html.escape(entry['title']), out, count=1)
            if entry.get('description'):
                tag = '<meta name="description" content="%s">' % _html.escape(entry['description'], quote=True)
                if _re.search(r'<meta\s+[^>]*name="description"[^>]*>', out, _re.I):
                    out = _re.sub(r'<meta\s+[^>]*name="description"[^>]*>', tag, out, count=1, flags=_re.I)
                elif entry.get('robots'):
                    out = out.replace('</head>', '  %s\n</head>' % tag, 1)
                else:
                    out = out.replace('</head>', '  %s\n</head>' % tag, 1)
            if entry.get('robots'):
                tag = '<meta name="robots" content="%s">' % _html.escape(entry['robots'], quote=True)
                if _re.search(r'<meta\s+[^>]*name="robots"[^>]*>', out, _re.I):
                    out = _re.sub(r'<meta\s+[^>]*name="robots"[^>]*>', tag, out, count=1, flags=_re.I)
                else:
                    out = out.replace('</head>', '  %s\n</head>' % tag, 1)
            if out != src:
                open(fp, 'w', encoding='utf-8').write(out)
                changed += 1
    return changed

# print('rankmadar overrides applied:', _apply_rankmadar_overrides(OUT))
```

ملاحظات على هذا البديل:
- لا يحفظ نسخة `.bak` (البناء نفسه هو النسخة الاحتياطية)؛ لذا استخدمه بعد أن تستقرّ قيم الاعتمادات.
- لا يضيف `og:`/`twitter:`؛ الـ CLI يفعل ذلك ويبقى الخيار الأدق.
- تعديل `site.py` قرارك: الأداة لا تعدّله.

## أي الطريقين تختار؟

| الحالة | الطريق |
|---|---|
| تريد صفر تغيير في المولّد، ومراجعة الفرق قبل الكتابة | `cli/overrides.mjs apply` بعد البناء (موصى) |
| تريد أن تكون القيم داخل البناء نفسه (منشور واحد بلا خطوة إضافية) | الحلقة أعلاه في `site.py` |
| تريد تعديل صفحة واحدة الآن بلا اعتماد | `cli/apply.mjs` مباشرة على ملف HTML |
