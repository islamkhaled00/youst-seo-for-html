# -*- coding: utf-8 -*-
"""Apply RankMadar SEO overrides to a built static site (tested, see docs/site-integration.md).

Usage as a module:
    import sys; sys.path.insert(0, r"E:/rankmadar seo plugin/rankmadar plugin for html/docs/snippets")
    from rankmadar_overrides import apply_overrides
    print(apply_overrides(OUT, "seo-overrides.json"))

Or from the command line:
    python rankmadar_overrides.py <site_dir> [overrides.json]
"""
import json
import html as _html
import os
import re
import sys


def _key(rel_path):
    clean = rel_path.replace(os.sep, '/').replace('\\', '/')
    clean = re.sub(r'(^|/)index\.html?$', r'\1', clean)
    return '/' + clean.lstrip('/')


def _set_tag(src, pattern, tag):
    if re.search(pattern, src, re.I):
        return re.sub(pattern, tag, src, count=1, flags=re.I)
    return src.replace('</head>', '  ' + tag + '\n</head>', 1)


def apply_overrides(site_dir, overrides_path='seo-overrides.json', dry_run=False):
    if not os.path.exists(overrides_path):
        return {'matched': 0, 'changed': 0, 'reason': 'no overrides file'}
    with open(overrides_path, encoding='utf-8') as fh:
        pages = json.load(fh).get('pages', {})
    if not pages:
        return {'matched': 0, 'changed': 0, 'reason': 'empty'}

    matched = changed = 0
    for root, _dirs, files in os.walk(site_dir):
        for name in files:
            if not name.endswith('.html'):
                continue
            fp = os.path.join(root, name)
            rel = os.path.relpath(fp, site_dir)
            entry = pages.get(_key(rel))
            if not entry:
                continue
            matched += 1
            with open(fp, encoding='utf-8') as fh:
                src = fh.read()
            out = src
            if entry.get('title'):
                out = _set_tag(out, r'<title[^>]*>[\s\S]*?</title>',
                               '<title>%s</title>' % _html.escape(entry['title']))
            if entry.get('description'):
                out = _set_tag(out, r'<meta\s+[^>]*name=["\']description["\'][^>]*>',
                               '<meta name="description" content="%s">'
                               % _html.escape(entry['description'], quote=True))
            if entry.get('robots'):
                out = _set_tag(out, r'<meta\s+[^>]*name=["\']robots["\'][^>]*>',
                               '<meta name="robots" content="%s">'
                               % _html.escape(entry['robots'], quote=True))
            if entry.get('canonical'):
                out = _set_tag(out, r'<link\s+[^>]*rel=["\']canonical["\'][^>]*>',
                               '<link rel="canonical" href="%s">'
                               % _html.escape(entry['canonical'], quote=True))
            if out != src:
                changed += 1
                if not dry_run:
                    with open(fp, 'w', encoding='utf-8') as fh:
                        fh.write(out)
    return {'matched': matched, 'changed': changed, 'dry_run': dry_run}


if __name__ == '__main__':
    site = sys.argv[1] if len(sys.argv) > 1 else '.'
    ovr = sys.argv[2] if len(sys.argv) > 2 else 'seo-overrides.json'
    print(apply_overrides(site, ovr, dry_run='--dry-run' in sys.argv))
