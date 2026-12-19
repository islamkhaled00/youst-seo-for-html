/**
 * Copy for the Website SEO Audit in Arabic and English.
 *
 * Kept beside the feature (the same pattern as `features/technical/messages.ts`) so this workstream
 * adds no shared file another session is editing. Flat keys, `{name}` interpolation, a missing key
 * renders its own name. Numbers are formatted by `@/lib/format` with Latin digits.
 *
 * The dictionary carries three axis vocabularies on purpose — a page's analysis state, its indexing
 * directive and its structural defects are never collapsed into one word here either.
 */
import { useCallback } from 'react'
import { useI18n } from '@/i18n'

const en = {
  'audit.title': 'Website SEO audit',
  'audit.subtitle':
    'Every stored page of the selected website, on three separate axes: what the stored analysis says, what the record tells crawlers, and what the validators reject. Nothing is re-scored in the browser and no row is invented.',
  'audit.endpoint': 'GET /api/v1/websites/:id/technical',
  'audit.refresh': 'Read again',
  'audit.loading': 'Reading the stored pages and their analyses from the server…',
  'audit.errorTitle': 'The audit could not be read',
  'audit.sitesNone': 'No website is readable for this account, so there is nothing to audit.',
  'audit.selectSite': 'Select a website',
  'audit.selectSiteBody':
    'The audit is per website. Pick one in the sidebar selector and every stored page of that site is read from GET /api/v1/websites/:id/technical.',

  'audit.axis.analysis': 'Content analysis',
  'audit.axis.directives': 'Indexing directives',
  'audit.axis.technical': 'Technical issues',

  'audit.analysis.title': 'Content analysis',
  'audit.analysis.note': 'Did the engine read this page, and what did it say? A missing number is never read as a good one.',
  'audit.analysis.unanalysed': 'Not analysed',
  'audit.analysis.unscored': 'No score',
  'audit.analysis.bad': 'Bad band (≤ 40)',
  'audit.analysis.ok': 'Ok band (41–70)',
  'audit.analysis.good': 'Good band (≥ 71)',

  'audit.summary.total': 'Pages read',
  'audit.summary.totalHint': '{indexable} indexable · {noindex} noindex · {unstated} with no directive',
  'audit.summary.analysed': 'Analysed with a score',
  'audit.summary.analysedHint': '{bad} bad · {ok} ok · {good} good',
  'audit.summary.unanalysed': 'Never analysed',
  'audit.summary.unanalysedHint': '{unscored} more hold an analysis without a number',
  'audit.summary.bandBad': 'SEO ≤ 40',
  'audit.summary.bandBadHint': 'the product’s bad band',
  'audit.summary.bandOk': 'SEO 41–70',
  'audit.summary.bandOkHint': 'the product’s ok band',
  'audit.summary.bandGood': 'SEO ≥ 71',
  'audit.summary.bandGoodHint': 'the product’s good band',
  'audit.summary.noindex': 'Told not to index',
  'audit.summary.noindexHint': '{bad} bad assessments across this page set',
  'audit.summary.technical': 'Structural defects',
  'audit.summary.technicalHint': 'JSON-LD or hreflang the validator rejects',

  'audit.filter.search': 'Filter by title, path or id',
  'audit.filter.analysis': 'Content analysis',
  'audit.filter.allAnalysis': 'Any analysis state',
  'audit.filter.index': 'Indexability',
  'audit.filter.allIndex': 'Any indexability',
  'audit.filter.technical': 'Technical issues',
  'audit.filter.allTechnical': 'Any technical state',
  'audit.filter.techIssues': 'Has a structural defect',
  'audit.filter.techClean': 'No structural defect',
  'audit.filter.sort': 'Sort by',
  'audit.filtered': '{n} of {total} pages',

  'audit.index.noindex': 'noindex',
  'audit.index.unstated': 'no directive',
  'audit.index.indexable': 'indexable',
  'audit.index.note': 'Read from the record’s robots field — the same field /sitemap.xml excludes on.',
  'audit.directive.none': 'No robots directive is stored on this record.',
  'audit.directive.clean': 'No non-default directive: crawlers are free to index this page.',
  'audit.directive.note': 'A directive is a decision, not a defect — it is reported next to the analysis, never instead of it.',
  'audit.tech.none': 'No structural defect',
  'audit.tech.count': 'technical',
  'audit.tech.empty': 'The engine validators report no structural defect on this record.',
  'audit.tech.note': 'Only what the stored record carries: a JSON-LD block validateLd() rejects, or a structural hreflang finding.',

  'audit.col.page': 'Page',
  'audit.col.analysis': 'Content analysis',
  'audit.col.score': 'SEO',
  'audit.col.readability': 'Readability',
  'audit.col.problems': 'Rated bad',
  'audit.col.index': 'Indexability',
  'audit.col.technical': 'Technical',
  'audit.col.analysed': 'Last analysed',
  'audit.col.actions': 'Actions',

  'audit.sort.label': 'Sort by {column}, {direction}',
  'audit.sort.asc': 'ascending',
  'audit.sort.desc': 'descending',

  'audit.row.openStudio': 'Open in Content Studio',
  'audit.row.openPage': 'Page record',
  'audit.row.jump': 'Jump to a finding',
  'audit.row.jumpHint': 'Opens this page’s findings',
  'audit.row.noOpenFinding': 'No finding stored on this page',
  'audit.row.details': 'Findings',
  'audit.row.hide': 'Hide',
  'audit.row.stale': 'Stale analysis',
  'audit.row.notAnalysed': 'Not analysed',
  'audit.row.noScore': 'No score',
  'audit.row.noTitle': 'Untitled record',
  'audit.row.moreActions': 'More actions for this page',

  'audit.finding.what': 'What was discovered',
  'audit.finding.where': 'Where',
  'audit.finding.actions': 'Available action',
  'audit.finding.noAnalysis': 'No stored analysis: there is no score and no assessment row to read.',
  'audit.finding.noScore': 'An analysis is stored but carries no numeric SEO score.',
  'audit.finding.noindex': 'The record tells crawlers not to index this page (robots: {value}).',

  'audit.action.analyse': 'Analyse now',
  'audit.action.analysing': 'Analysing…',
  'audit.action.open': 'Open location',
  'audit.action.preview': 'Preview fix',
  'audit.action.apply': 'Write the record',
  'audit.action.applying': 'Writing…',
  'audit.action.close': 'Close',
  'audit.action.analyseDone': 'The server analysed {n} page(s) — this row included; the run is bounded to {limit} per call.',
  'audit.action.analyseNotThis': 'The server analysed {n} page(s); this row was not in that batch (bounded to {limit} per call).',
  'audit.action.analysePartial': '{skipped} skipped · {errors} error(s)',
  'audit.action.analyseFailed': 'The analysis run failed: {code} — {message}',

  'audit.fix.title': 'Preview of the fix',
  'audit.fix.subtitle': 'Exactly what would change, where, through which route — and what that route does not touch.',
  'audit.fix.change': 'Change',
  'audit.fix.route': 'Route',
  'audit.fix.payload': 'Payload',
  'audit.fix.unavailable': 'No write route in this build',
  'audit.fix.caveat': 'What this does not do',
  'audit.fix.nothingSent': 'This preview writes nothing.',
  'audit.fix.written': 'robots written: “{robots}” (record v{version}). The row and the counters were read again.',
  'audit.fix.writeFailed': 'The write was refused: {code} — {message}',

  'audit.findings.problems': 'Rated bad by the analysis ({n})',
  'audit.findings.improve': '{n} rated ok',
  'audit.findings.notAssessed': '{n} not assessed',
  'audit.findings.good': '{n} rated good',
  'audit.findings.noneBad': 'No assessment is rated bad on this page.',
  'audit.findings.analysisMeta': 'Stored analysis',
  'audit.findings.jump': 'Link to this finding',
  'audit.findings.source': 'Source',
  'audit.findings.note':
    'Ids, ratings, scores and texts above are the rows the last stored analysis wrote — the same rows the editor shows. Nothing is re-scored here.',

  'audit.empty': 'This website has no stored page',
  'audit.emptyBody':
    'The endpoint answered with zero rows. An audit row is produced from a stored page record, so there is nothing to classify until this site is imported or scanned.',
  'audit.linkedHidden':
    'The finding this link names is on a page the current filters hide. Clear the filters to show it.',
  'audit.noMatch': 'No page matches these filters',
  'audit.noMatchBody': 'Clear the search text or the selectors to see every stored page again.',
  'audit.noMatchAxis': 'No page matches this combination',
  'audit.noMatchAxisBody':
    'This website has {total} stored pages and none of them matches the analysis, indexability and technical filters together. The axes are independent: clear one of them to see the pages the other still describes.',
  'audit.clear': 'Clear filters',

  'audit.rules.title': 'How the three axes are computed',
  'audit.rules.intro':
    'Every input is a field the endpoint returns: the stored record and the analysis written by POST /websites/:id/pages/:id/analysis. Nothing here re-scores a page.',
  'audit.rules.analysis':
    'Not analysed = no stored analysis. No score = an analysis without a numeric SEO score. Scored = the stored number, in the product’s own band. Bad assessments are counted separately and are never erased by a high average.',
  'audit.rules.directives':
    'The record’s robots field: noindex, indexable, or nothing stored. A directive is reported next to the analysis state, never instead of it.',
  'audit.rules.technical':
    'A stored JSON-LD block the engine validator rejects, or an hreflang structural finding. The indexing directive is not counted here.',
  'audit.rules.bands': 'Bands: SEO ≤ 40 is bad, 41–70 is ok, ≥ 71 is good — `scoreRating` in server/api-v1.mjs.',
  'audit.rules.precedence':
    'A page can carry all three axes at once, and the row shows all three: never analysed, carrying noindex, with a broken JSON-LD block is three facts, and the screen states each one.',
  'audit.limitations': 'What this screen cannot show',
  'audit.truncated':
    'The endpoint returned a window: these counts describe the {n} rows it sent, not the website total of {total}.',
  'audit.generatedAt': 'Read at',
  'audit.period': 'Totals are counted from the rows returned in this response.',
  'audit.studioNote':
    'Every page-level action opens the Content Studio for the same website and page (/studio/{siteId}/{pageId}).',
}

type Dict = typeof en

const ar: Dict = {
  'audit.title': 'تدقيق SEO للموقع',
  'audit.subtitle':
    'كل صفحة مخزّنة في الموقع المحدد، على ثلاثة محاور منفصلة: ما يقوله التحليل المخزّن، وما يخبر به السجل محركات البحث، وما يرفضه المدقّق. لا تُعاد أي درجة حسابها في المتصفح ولا يُختلق أي صف.',
  'audit.endpoint': 'GET /api/v1/websites/:id/technical',
  'audit.refresh': 'إعادة القراءة',
  'audit.loading': 'جارٍ قراءة الصفحات المخزّنة وتحليلاتها من الخادم…',
  'audit.errorTitle': 'تعذّرت قراءة التدقيق',
  'audit.sitesNone': 'لا يوجد موقع متاح للقراءة لهذا الحساب، لذا لا يوجد ما يُدقَّق.',
  'audit.selectSite': 'اختر موقعاً',
  'audit.selectSiteBody':
    'التدقيق لكل موقع على حدة. اختر موقعاً من محدّد الشريط الجانبي، وتُقرأ كل صفحة مخزّنة فيه من GET /api/v1/websites/:id/technical.',

  'audit.axis.analysis': 'تحليل المحتوى',
  'audit.axis.directives': 'توجيهات الفهرسة',
  'audit.axis.technical': 'المشاكل التقنية',

  'audit.analysis.title': 'تحليل المحتوى',
  'audit.analysis.note': 'هل قرأ المحرك هذه الصفحة، وماذا قال؟ الرقم الغائب لا يُقرأ رقماً جيداً أبداً.',
  'audit.analysis.unanalysed': 'لم تُحلَّل',
  'audit.analysis.unscored': 'بلا درجة',
  'audit.analysis.bad': 'النطاق السيّئ (٤٠ أو أقل)',
  'audit.analysis.ok': 'النطاق الوسط (٤١–٧٠)',
  'audit.analysis.good': 'النطاق الجيد (٧١ أو أكثر)',

  'audit.summary.total': 'الصفحات المقروءة',
  'audit.summary.totalHint': '{indexable} قابلة للفهرسة · {noindex} noindex · {unstated} بلا توجيه مخزّن',
  'audit.summary.analysed': 'محلّلة بدرجة',
  'audit.summary.analysedHint': '{bad} سيّئة · {ok} وسط · {good} جيدة',
  'audit.summary.unanalysed': 'لم تُحلَّل قط',
  'audit.summary.unanalysedHint': '{unscored} أخرى بتحليل بلا رقم',
  'audit.summary.bandBad': 'SEO ≤ ٤٠',
  'audit.summary.bandBadHint': 'النطاق السيّئ في المنتج',
  'audit.summary.bandOk': 'SEO ٤١–٧٠',
  'audit.summary.bandOkHint': 'النطاق الوسط في المنتج',
  'audit.summary.bandGood': 'SEO ≥ ٧١',
  'audit.summary.bandGoodHint': 'النطاق الجيد في المنتج',
  'audit.summary.noindex': 'ممنوعة من الفهرسة',
  'audit.summary.noindexHint': '{bad} تقييماً سيّئاً في هذه الصفحات',
  'audit.summary.technical': 'عوائق بنيوية',
  'audit.summary.technicalHint': 'JSON-LD أو hreflang يرفضه المدقّق',

  'audit.filter.search': 'تصفية بالعنوان أو المسار أو المعرّف',
  'audit.filter.analysis': 'تحليل المحتوى',
  'audit.filter.allAnalysis': 'أي حالة تحليل',
  'audit.filter.index': 'قابلية الفهرسة',
  'audit.filter.allIndex': 'كل حالات الفهرسة',
  'audit.filter.technical': 'المشاكل التقنية',
  'audit.filter.allTechnical': 'أي حالة تقنية',
  'audit.filter.techIssues': 'بها خلل بنيوي',
  'audit.filter.techClean': 'بلا خلل بنيوي',
  'audit.filter.sort': 'الترتيب حسب',
  'audit.filtered': '{n} من {total} صفحة',

  'audit.index.noindex': 'noindex',
  'audit.index.unstated': 'لا توجيه مخزّن',
  'audit.index.indexable': 'قابلة للفهرسة',
  'audit.index.note': 'مقروءة من حقل robots في السجل — نفس الحقل الذي تستبعده /sitemap.xml.',
  'audit.directive.none': 'لا يوجد توجيه robots مخزّن في هذا السجل.',
  'audit.directive.clean': 'لا توجيه غير افتراضي: محركات البحث حرة في فهرسة هذه الصفحة.',
  'audit.directive.note': 'التوجيه قرار لا خلل — يُعرض بجانب التحليل، لا بدلاً منه.',
  'audit.tech.none': 'بلا خلل بنيوي',
  'audit.tech.count': 'تقنية',
  'audit.tech.empty': 'لا يبلّغ مدقّق المحرك عن أي خلل بنيوي في هذا السجل.',
  'audit.tech.note': 'فقط ما يحمله السجل المخزّن: كتلة JSON-LD يرفضها validateLd()، أو خلل بنيوي في hreflang.',

  'audit.col.page': 'الصفحة',
  'audit.col.analysis': 'تحليل المحتوى',
  'audit.col.score': 'SEO',
  'audit.col.readability': 'سهولة القراءة',
  'audit.col.problems': 'مصنّفة كمشكلة',
  'audit.col.index': 'الفهرسة',
  'audit.col.technical': 'تقنية',
  'audit.col.analysed': 'آخر تحليل',
  'audit.col.actions': 'إجراءات',

  'audit.sort.label': 'الترتيب حسب {column}، {direction}',
  'audit.sort.asc': 'تصاعدي',
  'audit.sort.desc': 'تنازلي',

  'audit.row.openStudio': 'فتح في استوديو المحتوى',
  'audit.row.openPage': 'سجل الصفحة',
  'audit.row.jump': 'الانتقال إلى ملاحظة',
  'audit.row.jumpHint': 'يفتح ملاحظات هذه الصفحة',
  'audit.row.noOpenFinding': 'لا ملاحظة مخزّنة لهذه الصفحة',
  'audit.row.details': 'الملاحظات',
  'audit.row.hide': 'إخفاء',
  'audit.row.stale': 'تحليل قديم',
  'audit.row.notAnalysed': 'لم تُحلَّل',
  'audit.row.noScore': 'بلا درجة',
  'audit.row.noTitle': 'سجل بلا عنوان',
  'audit.row.moreActions': 'إجراءات أخرى لهذه الصفحة',

  'audit.finding.what': 'ما تم اكتشافه',
  'audit.finding.where': 'أين',
  'audit.finding.actions': 'الإجراء المتاح',
  'audit.finding.noAnalysis': 'لا يوجد تحليل مخزّن: لا درجة ولا صف تقييم ليُقرأ.',
  'audit.finding.noScore': 'يوجد تحليل مخزّن لكنه بلا درجة SEO رقمية.',
  'audit.finding.noindex': 'السجل يطلب من محركات البحث عدم فهرسة هذه الصفحة (robots: {value}).',

  'audit.action.analyse': 'تحليل الآن',
  'audit.action.analysing': 'جارٍ التحليل…',
  'audit.action.open': 'فتح الموضع',
  'audit.action.preview': 'معاينة الإصلاح',
  'audit.action.apply': 'تطبيق على السجل',
  'audit.action.applying': 'جارٍ الكتابة…',
  'audit.action.close': 'إغلاق',
  'audit.action.analyseDone': 'حلّل الخادم {n} صفحة — هذه إحداها؛ والدفعة محدودة بـ {limit} في النداء الواحد.',
  'audit.action.analyseNotThis': 'حلّل الخادم {n} صفحة، ولم تكن هذه الصفحة في تلك الدفعة (حدّ النداء {limit} صفحة).',
  'audit.action.analysePartial': '{skipped} متجاوَزة · {errors} خطأ',
  'audit.action.analyseFailed': 'فشل تشغيل التحليل: {code} — {message}',

  'audit.fix.title': 'معاينة الإصلاح',
  'audit.fix.subtitle': 'بالضبط ما سيتغيّر، وأين، وعبر أي مسار — وما لا يلمسه ذلك المسار.',
  'audit.fix.change': 'التغيير',
  'audit.fix.route': 'المسار',
  'audit.fix.payload': 'الحمولة',
  'audit.fix.unavailable': 'لا مسار كتابة في هذه النسخة',
  'audit.fix.caveat': 'ما لا يفعله هذا الإصلاح',
  'audit.fix.nothingSent': 'هذه المعاينة لا تكتب شيئاً.',
  'audit.fix.written': 'كُتب robots: «{robots}» (السجل v{version}). أعيدت قراءة الصف والعدّادات.',
  'audit.fix.writeFailed': 'رُفضت الكتابة: {code} — {message}',

  'audit.findings.problems': 'مصنّفة كمشكلة بواسطة التحليل ({n})',
  'audit.findings.improve': '{n} مصنّفة وسطاً',
  'audit.findings.notAssessed': '{n} لم تُقيَّم',
  'audit.findings.good': '{n} مصنّفة جيدة',
  'audit.findings.noneBad': 'لا يوجد تقييم مصنّف كمشكلة في هذه الصفحة.',
  'audit.findings.analysisMeta': 'التحليل المخزّن',
  'audit.findings.jump': 'رابط هذه الملاحظة',
  'audit.findings.source': 'المصدر',
  'audit.findings.note':
    'المعرّفات والتقديرات والدرجات والنصوص أعلاه هي ما كتبه آخر تحليل مخزّن — نفس الصفوف التي يعرضها المحرر. لا يُعاد حساب أي درجة هنا.',

  'audit.empty': 'لا توجد صفحة مخزّنة لهذا الموقع',
  'audit.emptyBody':
    'أعادت النقطة صفر صف. صف التدقيق يُبنى من سجل صفحة مخزّن، لذا لا شيء لتصنيفه حتى يُستورد الموقع أو يُفحص.',
  'audit.linkedHidden':
    'الملاحظة التي يشير إليها هذا الرابط تقع في صفحة تخفيها التصفية الحالية. امسح التصفية لعرضها.',
  'audit.noMatch': 'لا صفحة تطابق هذه التصفية',
  'audit.noMatchBody': 'امسح نص البحث أو المحدّدات لعرض كل الصفحات المخزّنة مرة أخرى.',
  'audit.noMatchAxis': 'لا صفحة تطابق هذا التوليف',
  'audit.noMatchAxisBody':
    'هذا الموقع يحمل {total} صفحة مخزّنة ولا واحدة منها تطابق محاور التحليل والفهرسة والمشاكل التقنية معاً. المحاور مستقلة: امسح أحدها لترى الصفحات التي يصفها الآخر.',
  'audit.clear': 'مسح التصفية',

  'audit.rules.title': 'كيف تُحسب المحاور الثلاثة',
  'audit.rules.intro':
    'كل مُدخل حقل تعيده النقطة: السجل المخزّن والتحليل الذي كتبته POST /websites/:id/pages/:id/analysis. لا يُعاد حساب أي درجة هنا.',
  'audit.rules.analysis':
    '«لم تُحلَّل» = لا تحليل مخزّن. «بلا درجة» = تحليل بلا درجة SEO رقمية. «محلّلة» = الرقم المخزّن في نطاق المنتج نفسه. والتقييمات السيّئة تُعدّ منفصلة ولا يمحوها متوسط مرتفع.',
  'audit.rules.directives':
    'حقل robots في السجل: noindex، أو قابلة للفهرسة، أو لا شيء مخزّن. التوجيه يُعرض بجانب حالة التحليل لا بدلاً منها.',
  'audit.rules.technical':
    'كتلة JSON-LD مخزّنة يرفضها مدقّق المحرك، أو خلل بنيوي في hreflang. توجيه الفهرسة لا يُحتسب هنا.',
  'audit.rules.bands': 'النطاقات: SEO ≤ ٤٠ سيّئ، ٤١–٧٠ وسط، ≥ ٧١ جيد — `scoreRating` في server/api-v1.mjs.',
  'audit.rules.precedence':
    'قد تحمل الصفحة المحاور الثلاثة معاً، ويعرض الصف الثلاثة: صفحة لم تُحلَّل قط، وتحمل noindex، وكتلة JSON-LD مكسورة هي ثلاثة وقائع، وتعرض الشاشة كل واحدة منها.',
  'audit.limitations': 'ما لا تستطيع هذه الشاشة إظهاره',
  'audit.truncated': 'أعادت النقطة نافذة محدودة: هذه الأعداد تصف {n} صفاً وصلت فعلاً، لا إجمالي الموقع {total}.',
  'audit.generatedAt': 'وقت القراءة',
  'audit.period': 'الأعداد محسوبة من الصفوف التي أعادها هذا الرد.',
  'audit.studioNote':
    'كل إجراء على مستوى الصفحة يفتح استوديو المحتوى للموقع والصفحة نفسيهما (/studio/{siteId}/{pageId}).',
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
      return Object.entries(vars).reduce((out, [name, value]) => out.split('{' + name + '}').join(String(value)), raw)
    },
    [lang]
  )
}
