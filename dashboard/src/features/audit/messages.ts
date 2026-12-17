/**
 * Copy for the Website SEO Audit in Arabic and English.
 *
 * Kept beside the feature (the same pattern as `features/technical/messages.ts`) so this
 * workstream adds no shared file another session is editing. Flat keys, `{name}` interpolation,
 * a missing key renders its own name. Numbers are formatted by `@/lib/format` with Latin digits.
 */
import { useCallback } from 'react'
import { useI18n } from '@/i18n'

const en = {
  'audit.title': 'Website SEO audit',
  'audit.subtitle':
    'Every stored page of the selected website, classified from the record and its stored analysis. Nothing is re-scored in the browser and no row is invented.',
  'audit.endpoint': 'GET /api/v1/websites/:id/technical',
  'audit.refresh': 'Read again',
  'audit.loading': 'Reading the stored pages and their analyses from the server…',
  'audit.errorTitle': 'The audit could not be read',
  'audit.sitesNone': 'No website is readable for this account, so there is nothing to audit.',
  'audit.selectSite': 'Select a website',
  'audit.selectSiteBody':
    'The audit is per website. Pick one in the sidebar selector and every stored page of that site is read from GET /api/v1/websites/:id/technical.',

  'audit.class.critical': 'Critical technical',
  'audit.class.seo': 'SEO problems',
  'audit.class.improve': 'Needs improvement',
  'audit.class.optimized': 'Optimized',
  'audit.class.unanalysed': 'Not analysed',
  'audit.class.unavailable': 'Assessment unavailable',

  'audit.summary.total': 'Pages read',
  'audit.summary.totalHint': '{indexable} indexable · {noindex} noindex · {unstated} with no directive',
  'audit.summary.classHint': '{pct}% of the pages read',

  'audit.filter.search': 'Filter by title, path or id',
  'audit.filter.class': 'Class',
  'audit.filter.allClasses': 'All classes',
  'audit.filter.index': 'Indexability',
  'audit.filter.allIndex': 'Any indexability',
  'audit.filter.sort': 'Sort by',
  'audit.filtered': '{n} of {total} pages',

  'audit.index.noindex': 'noindex',
  'audit.index.unstated': 'no directive',
  'audit.index.indexable': 'indexable',
  'audit.index.note': 'Read from the record’s robots field, the same field /sitemap.xml excludes on.',

  'audit.col.page': 'Page',
  'audit.col.class': 'Class',
  'audit.col.score': 'SEO',
  'audit.col.readability': 'Readability',
  'audit.col.problems': 'Findings',
  'audit.col.index': 'Indexability',
  'audit.col.analysed': 'Last analysed',
  'audit.col.actions': 'Actions',

  'audit.sort.label': 'Sort by {column}, {direction}',
  'audit.sort.asc': 'ascending',
  'audit.sort.desc': 'descending',

  'audit.row.openEditor': 'Open in editor',
  'audit.row.openPage': 'Page record',
  'audit.row.jump': 'Jump to a finding',
  'audit.row.jumpHint': 'Opens this page’s open findings',
  'audit.row.noOpenFinding': 'No open finding stored on this page',
  'audit.row.details': 'Findings',
  'audit.row.hide': 'Hide',
  'audit.row.stale': 'Stale analysis',
  'audit.row.notAnalysed': 'Not analysed',
  'audit.row.noScore': 'No score',
  'audit.row.noTitle': 'Untitled record',
  'audit.row.moreActions': 'More actions for this page',
  'audit.row.technical': 'technical',

  'audit.findings.why': 'Why this class',
  'audit.findings.analysisMeta': 'Stored analysis',
  'audit.findings.note':
    'Ids, ratings, scores and texts below are the rows the last stored analysis wrote — the same rows the editor shows. Nothing is re-scored here.',
  'audit.findings.technical': 'Technical defects (engine validators)',
  'audit.findings.problems': 'Rated bad ({n})',
  'audit.findings.improve': 'Rated ok ({n})',
  'audit.findings.notAssessed': 'Not assessed by this analysis ({n})',
  'audit.findings.good': 'Rated good ({n})',
  'audit.findings.empty': 'The stored analysis holds no assessment row.',
  'audit.findings.noneBad': 'No assessment is rated bad on this page.',
  'audit.findings.jump': 'Link to this finding',
  'audit.findings.source': 'Source',

  'audit.reason.no_analysis': 'The record carries no stored analysis.',
  'audit.reason.no_score': 'The stored analysis has no numeric SEO score.',
  'audit.reason.bad_assessment': 'At least one stored assessment is rated bad.',
  'audit.reason.low_score': 'The SEO score is in the bad band (≤ 40).',
  'audit.reason.ok_score': 'The SEO score is in the ok band (41–70).',
  'audit.reason.good_score': 'The SEO score is in the good band (≥ 71) with no bad assessment.',

  'audit.empty': 'This website has no stored page',
  'audit.emptyBody':
    'The endpoint answered with zero rows. An audit row is produced from a stored page record, so there is nothing to classify until this site is imported or scanned.',
  'audit.linkedHidden':
    'The finding this link names is on a page the current filters hide. Clear the filters to show it.',
  'audit.noMatch': 'No page matches these filters',
  'audit.noMatchBody': 'Clear the search text or the class and indexability selectors to see every stored page again.',
  'audit.noMatchClass': 'No page is in this class',
  'audit.noMatchClassBody':
    'This website has {total} stored pages and none of them is {cls} under the rules shown at the foot of the screen. The class is not empty by accident — the rule is the reason.',
  'audit.clear': 'Clear filters',

  'audit.rules.title': 'How each class is computed',
  'audit.rules.intro':
    'One class per page, in this order. Every input is a field the endpoint returns: the stored record and the analysis written by POST /websites/:id/pages/:id/analysis. The 41/71 bands are the product’s own score bands.',
  'audit.rules.critical': 'robots noindex is true, or a stored JSON-LD block fails the engine validator, or hreflang reports a structural defect.',
  'audit.rules.seo': 'At least one stored assessment is rated bad, or the SEO score is 40 or below.',
  'audit.rules.improve': 'No bad assessment and an SEO score between 41 and 70.',
  'audit.rules.optimized': 'No bad assessment and an SEO score of 71 or above.',
  'audit.rules.unanalysed': 'The record has no stored analysis, so there is no score and no assessment row to read.',
  'audit.rules.unavailable':
    'An analysis is stored but carries no numeric SEO score — the analysis ran and refused to produce a number (its own scoring block says why).',
  'audit.rules.precedence':
    'Not analysed and assessment unavailable come first because a missing number must never be read as a good one. Critical technical comes next because an unindexable page is not a content problem.',
  'audit.limitations': 'What this screen cannot show',
  'audit.truncated':
    'The endpoint returned a window: these counts describe the {n} rows it sent, not the website total of {total}.',
  'audit.generatedAt': 'Read at',
  'audit.period': 'Totals are counted from the rows returned in this response.',
  'audit.openEditorNote': 'The editor is the product’s own /editor surface, opened with this site, this page and the interface language.',
}

type Dict = typeof en

const ar: Dict = {
  'audit.title': 'تدقيق SEO للموقع',
  'audit.subtitle':
    'كل صفحة مخزّنة في الموقع المحدد، مصنّفة من السجل وتحليله المخزّن. لا تُعاد أي درجة حسابها في المتصفح ولا يُختلق أي صف.',
  'audit.endpoint': 'GET /api/v1/websites/:id/technical',
  'audit.refresh': 'إعادة القراءة',
  'audit.loading': 'جارٍ قراءة الصفحات المخزّنة وتحليلاتها من الخادم…',
  'audit.errorTitle': 'تعذّرت قراءة التدقيق',
  'audit.sitesNone': 'لا يوجد موقع متاح للقراءة لهذا الحساب، لذا لا يوجد ما يُدقَّق.',
  'audit.selectSite': 'اختر موقعاً',
  'audit.selectSiteBody':
    'التدقيق لكل موقع على حدة. اختر موقعاً من محدّد الشريط الجانبي، وتُقرأ كل صفحة مخزّنة فيه من GET /api/v1/websites/:id/technical.',

  'audit.class.critical': 'مشكلة تقنية حرجة',
  'audit.class.seo': 'مشاكل SEO',
  'audit.class.improve': 'يحتاج تحسيناً',
  'audit.class.optimized': 'محسّنة',
  'audit.class.unanalysed': 'غير محلّلة',
  'audit.class.unavailable': 'التقييم غير متاح',

  'audit.summary.total': 'الصفحات المقروءة',
  'audit.summary.totalHint': '{indexable} قابلة للفهرسة · {noindex} noindex · {unstated} بلا توجيه مخزّن',
  'audit.summary.classHint': '{pct}% من الصفحات المقروءة',

  'audit.filter.search': 'تصفية بالعنوان أو المسار أو المعرّف',
  'audit.filter.class': 'التصنيف',
  'audit.filter.allClasses': 'كل التصنيفات',
  'audit.filter.index': 'قابلية الفهرسة',
  'audit.filter.allIndex': 'كل حالات الفهرسة',
  'audit.filter.sort': 'الترتيب حسب',
  'audit.filtered': '{n} من {total} صفحة',

  'audit.index.noindex': 'noindex',
  'audit.index.unstated': 'لا توجيه مخزّن',
  'audit.index.indexable': 'قابلة للفهرسة',
  'audit.index.note': 'مقروءة من حقل robots في السجل — نفس الحقل الذي تستبعده /sitemap.xml.',

  'audit.col.page': 'الصفحة',
  'audit.col.class': 'التصنيف',
  'audit.col.score': 'SEO',
  'audit.col.readability': 'سهولة القراءة',
  'audit.col.problems': 'الملاحظات',
  'audit.col.index': 'الفهرسة',
  'audit.col.analysed': 'آخر تحليل',
  'audit.col.actions': 'إجراءات',

  'audit.sort.label': 'الترتيب حسب {column}، {direction}',
  'audit.sort.asc': 'تصاعدي',
  'audit.sort.desc': 'تنازلي',

  'audit.row.openEditor': 'فتح في المحرر',
  'audit.row.openPage': 'سجل الصفحة',
  'audit.row.jump': 'الانتقال إلى ملاحظة',
  'audit.row.jumpHint': 'يفتح ملاحظات هذه الصفحة المفتوحة',
  'audit.row.noOpenFinding': 'لا ملاحظة مفتوحة مخزّنة لهذه الصفحة',
  'audit.row.details': 'الملاحظات',
  'audit.row.hide': 'إخفاء',
  'audit.row.stale': 'تحليل قديم',
  'audit.row.notAnalysed': 'غير محلّلة',
  'audit.row.noScore': 'بلا درجة',
  'audit.row.noTitle': 'سجل بلا عنوان',
  'audit.row.moreActions': 'إجراءات أخرى لهذه الصفحة',
  'audit.row.technical': 'تقنية',

  'audit.findings.why': 'لماذا هذا التصنيف',
  'audit.findings.analysisMeta': 'التحليل المخزّن',
  'audit.findings.note':
    'المعرّفات والتقديرات والدرجات والنصوص أدناه هي ما كتبه آخر تحليل مخزّن — نفس الصفوف التي يعرضها المحرر. لا يُعاد حساب أي درجة هنا.',
  'audit.findings.technical': 'عوائق تقنية (مدقّقات المحرك)',
  'audit.findings.problems': 'مصنّفة كمشكلة ({n})',
  'audit.findings.improve': 'تحتاج تحسيناً ({n})',
  'audit.findings.notAssessed': 'لم يُقيَّم في هذا التحليل ({n})',
  'audit.findings.good': 'جيدة ({n})',
  'audit.findings.empty': 'لا يحمل التحليل المخزّن أي صف تقييم.',
  'audit.findings.noneBad': 'لا يوجد تقييم مصنّف كمشكلة في هذه الصفحة.',
  'audit.findings.jump': 'رابط هذه الملاحظة',
  'audit.findings.source': 'المصدر',

  'audit.reason.no_analysis': 'السجل لا يحمل تحليلاً مخزّناً.',
  'audit.reason.no_score': 'التحليل المخزّن لا يحمل درجة SEO رقمية.',
  'audit.reason.bad_assessment': 'تقييم واحد على الأقل مخزّن كمشكلة.',
  'audit.reason.low_score': 'درجة SEO في النطاق السيّئ (٤٠ أو أقل).',
  'audit.reason.ok_score': 'درجة SEO في النطاق الوسط (٤١–٧٠).',
  'audit.reason.good_score': 'درجة SEO في النطاق الجيد (٧١ أو أكثر) بلا أي تقييم سيّئ.',

  'audit.empty': 'لا توجد صفحة مخزّنة لهذا الموقع',
  'audit.emptyBody':
    'أعادت النقطة صفر صف. صف التدقيق يُبنى من سجل صفحة مخزّن، لذا لا شيء لتصنيفه حتى يُستورد الموقع أو يُفحص.',
  'audit.linkedHidden':
    'الملاحظة التي يشير إليها هذا الرابط تقع في صفحة تخفيها التصفية الحالية. امسح التصفية لعرضها.',
  'audit.noMatch': 'لا صفحة تطابق هذه التصفية',
  'audit.noMatchBody': 'امسح نص البحث أو محدّدي التصنيف والفهرسة لعرض كل الصفحات المخزّنة مرة أخرى.',
  'audit.noMatchClass': 'لا توجد صفحة في هذا التصنيف',
  'audit.noMatchClassBody':
    'هذا الموقع يحمل {total} صفحة مخزّنة ولا واحدة منها «{cls}» وفق القواعد المعروضة أسفل الشاشة. التصنيف ليس فارغاً بالخطأ — القاعدة هي السبب.',
  'audit.clear': 'مسح التصفية',

  'audit.rules.title': 'كيف يُحسب كل تصنيف',
  'audit.rules.intro':
    'تصنيف واحد لكل صفحة، بهذا الترتيب. كل مُدخل حقل تعيده النقطة: السجل المخزّن والتحليل الذي كتبته POST /websites/:id/pages/:id/analysis. نطاقا ٤١ و٧١ هما نطاقا الدرجات في المنتج نفسه.',
  'audit.rules.critical': 'قيمة robots هي noindex، أو كتلة JSON-LD مخزّنة يرفضها مدقّق المحرك، أو hreflang يبلّغ عن خلل بنيوي.',
  'audit.rules.seo': 'تقييم مخزّن واحد على الأقل مصنّف كمشكلة، أو درجة SEO ٤٠ أو أقل.',
  'audit.rules.improve': 'لا تقييم سيّئ ودرجة SEO بين ٤١ و٧٠.',
  'audit.rules.optimized': 'لا تقييم سيّئ ودرجة SEO ٧١ أو أكثر.',
  'audit.rules.unanalysed': 'السجل بلا تحليل مخزّن، فلا درجة ولا صف تقييم ليُقرأ.',
  'audit.rules.unavailable':
    'يوجد تحليل مخزّن لكنه بلا درجة SEO رقمية — أي أن التحليل جرى وامتنع عن إنتاج رقم (كتلة scoring فيه تشرح السبب).',
  'audit.rules.precedence':
    '«غير محلّلة» و«التقييم غير متاح» تأتي أولاً لأن الرقم الغائب لا يجوز أن يُقرأ رقماً جيداً. ثم «مشكلة تقنية حرجة» لأن صفحة غير قابلة للفهرسة ليست مشكلة محتوى.',
  'audit.limitations': 'ما لا تستطيع هذه الشاشة إظهاره',
  'audit.truncated': 'أعادت النقطة نافذة محدودة: هذه الأعداد تصف {n} صفاً وصلت فعلاً، لا إجمالي الموقع {total}.',
  'audit.generatedAt': 'وقت القراءة',
  'audit.period': 'الأعداد محسوبة من الصفوف التي أعادها هذا الرد.',
  'audit.openEditorNote': 'المحرر هو سطح المنتج /editor نفسه، يُفتح بهذا الموقع وهذه الصفحة ولغة الواجهة.',
}

const dictionaries = { en, ar }

export type AuditKey = keyof typeof en

/** The audit's translator, scoped to this feature's dictionary (same shape as `@/i18n` `t`). */
export function useAuditT() {
  const { lang } = useI18n()
  return useCallback(
    (key: AuditKey, vars?: Record<string, string | number>) => {
      const raw = dictionaries[lang][key] ?? key
      if (!vars) return raw
      return Object.entries(vars).reduce(
        (out, [name, value]) => out.split('{' + name + '}').join(String(value)),
        raw
      )
    },
    [lang]
  )
}
