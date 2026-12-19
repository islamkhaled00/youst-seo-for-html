/** Copy for the schema preview card (section-local, like the redirects dictionary). */
import { useCallback } from 'react'
import { useI18n } from '@/i18n'

const en = {
  'schemaPreview.title': 'Preview the schema',
  'schemaPreview.body':
    'Generated now by the existing buildSchema() from the stored record. It is a preview: nothing is written, and a saved block is left exactly as it is.',
  'schemaPreview.page': 'Page',
  'schemaPreview.action': 'Preview schema',
  'schemaPreview.building': 'Building…',
  'schemaPreview.generated': 'Generated now',
  'schemaPreview.saved': 'Saved JSON-LD',
  'schemaPreview.noSaved': 'No JSON-LD block is stored on this record',
  'schemaPreview.wroteNothing': 'wrote: false — the record, its version and the store file are unchanged',
  'schemaPreview.source': 'Generator',
  'schemaPreview.origin': 'Origin',
  'schemaPreview.revision': 'Record revision',
  'schemaPreview.failed': 'The server refused to build a preview',
  'schemaPreview.pick': 'Choose a page to preview',
  'schemaPreview.differs': 'Preview and saved block differ',
  'schemaPreview.same': 'Preview and saved block are identical',
}

const ar = {
  'schemaPreview.title': 'معاينة المخطط',
  'schemaPreview.body':
    'تُبنى الآن بالدالة الموجودة buildSchema() من السجل المحفوظ. هذه معاينة: لا يُكتب شيء، والمخطط المحفوظ يبقى كما هو تماماً.',
  'schemaPreview.page': 'الصفحة',
  'schemaPreview.action': 'معاينة المخطط',
  'schemaPreview.building': 'جارٍ البناء…',
  'schemaPreview.generated': 'مُولَّد الآن',
  'schemaPreview.saved': 'JSON-LD المحفوظ',
  'schemaPreview.noSaved': 'لا يوجد كتلة JSON-LD محفوظة على هذا السجل',
  'schemaPreview.wroteNothing': 'wrote: false — السجل ونسخته وملف المخزن لم تتغير',
  'schemaPreview.source': 'المولّد',
  'schemaPreview.origin': 'الأصل',
  'schemaPreview.revision': 'نسخة السجل',
  'schemaPreview.failed': 'رفض الخادم بناء المعاينة',
  'schemaPreview.pick': 'اختر صفحة للمعاينة',
  'schemaPreview.differs': 'المعاينة والمخطط المحفوظ مختلفان',
  'schemaPreview.same': 'المعاينة والمخطط المحفوظ متطابقان',
}

const dictionaries = { en, ar }
export type SchemaPreviewKey = keyof typeof en

export function useSchemaPreviewT() {
  const { lang } = useI18n()
  return useCallback(
    (key: SchemaPreviewKey, vars?: Record<string, string | number>) => {
      const raw = dictionaries[lang][key] ?? key
      if (!vars) return raw
      return Object.entries(vars).reduce((out, [name, value]) => out.split('{' + name + '}').join(String(value)), raw)
    },
    [lang]
  )
}
