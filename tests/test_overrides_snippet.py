# -*- coding: utf-8 -*-
"""Tests the shipped Python snippet against real pages (no mocks)."""
import json
import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'docs', 'snippets'))
from rankmadar_overrides import apply_overrides, _key  # noqa: E402

SOURCE = 'E:/_rankmadar_site_out'


def read(p):
    with open(p, encoding='utf-8') as fh:
        return fh.read()


def write_json(path, data):
    with open(path, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, ensure_ascii=False)



class OverridesSnippetTest(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.mkdtemp(prefix='rankmadar-ovr-')
        self.site = os.path.join(self.work, 'site')
        self.pages = ['factories/2m-electric/index.html', 'factories/abc-egypt/index.html']
        for rel in self.pages:
            dst = os.path.join(self.site, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(os.path.join(SOURCE, rel), dst)
        self.before = {rel: read(os.path.join(self.site, rel)) for rel in self.pages}
        self.ovr = os.path.join(self.work, 'seo-overrides.json')
        write_json(self.ovr, {'version': 1, 'pages': {'/factories/2m-electric/': {
            'title': 'عنوان من الاعتماد',
            'description': 'وصف من الاعتماد',
            'robots': 'noindex,nofollow',
            'canonical': 'https://madeinegyptgate.com/factories/2m-electric/',
        }}})

    def tearDown(self):
        shutil.rmtree(self.work, ignore_errors=True)

    def test_key_derivation(self):
        self.assertEqual(_key('factories/2m-electric/index.html'), '/factories/2m-electric/')
        self.assertEqual(_key('market.html'), '/market.html')
        self.assertEqual(_key('login/index.html'), '/login/')

    def test_dry_run_writes_nothing(self):
        res = apply_overrides(self.site, self.ovr, dry_run=True)
        self.assertEqual(res['matched'], 1)
        self.assertEqual(res['changed'], 1)
        for rel in self.pages:
            self.assertEqual(read(os.path.join(self.site, rel)), self.before[rel])

    def test_apply_changes_only_the_targeted_page(self):
        res = apply_overrides(self.site, self.ovr)
        self.assertEqual(res['matched'], 1)
        self.assertEqual(res['changed'], 1)
        after = read(os.path.join(self.site, self.pages[0]))
        self.assertIn('<title>عنوان من الاعتماد</title>', after)
        self.assertIn('content="وصف من الاعتماد"', after)
        self.assertIn('content="noindex,nofollow"', after)
        self.assertNotIn('content="index,follow"', after)
        self.assertEqual(after[after.index('<body'):], self.before[self.pages[0]][self.before[self.pages[0]].index('<body'):])
        self.assertEqual(read(os.path.join(self.site, self.pages[1])), self.before[self.pages[1]])

    def test_second_run_is_idempotent(self):
        apply_overrides(self.site, self.ovr)
        first = read(os.path.join(self.site, self.pages[0]))
        res2 = apply_overrides(self.site, self.ovr)
        self.assertEqual(res2['changed'], 0)
        self.assertEqual(read(os.path.join(self.site, self.pages[0])), first)

    def test_unknown_page_is_ignored(self):
        write_json(self.ovr, {'pages': {'/nope/': {'title': 'x'}}})
        res = apply_overrides(self.site, self.ovr)
        self.assertEqual(res['matched'], 0)
        self.assertEqual(res['changed'], 0)


if __name__ == '__main__':
    if not os.path.exists(SOURCE):
        print('skip: source site missing')
        sys.exit(0)
    unittest.main(verbosity=2)
