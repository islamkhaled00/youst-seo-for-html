/**
 * Copy for the SEO Assistant *shell* — the part that is not the analysis layer's own vocabulary.
 *
 * Group labels, finding names, the "why", state names, fix captions and fix instructions all come
 * from `RankMadarAnalysis.copy` (see `analysis-layer.ts`), so they stay identical to the editor's.
 * Only the wrapper speaks from here: the header, the search-appearance preview, the transient
 * states (loading / unavailable / after-apply), and the button captions.
 *
 * Kept beside the feature for the same reason the technical sections and the image screen do it:
 * this workstream does not edit the shared dictionary another session may be editing.
 */
import { useCallback } from 'react'
import { useI18n } from '@/i18n'

const en = {
  'as.title': 'SEO Assistant',
  'as.subtitle': 'Search appearance, then SEO and readability as separate scopes — problems, improvements and what already passes, with the count for each.',
  'as.endpoint': 'POST /api/v1/websites/:wid/pages/:pid/analysis · RankMadarAnalysis',

  'as.idle': 'No analysis yet',
  'as.idleBody': 'This panel renders findings only from a real analysis response. Nothing here is computed in the browser.',
  'as.loading': 'Running the analysis…',
  'as.loadingBody': 'Waiting for the engine. No score is shown until it answers.',
  'as.unavailable': 'The analysis API is not answering',
  'as.unavailableBody': 'Nothing is rendered in place of the findings: an empty list would read as "no problems", which is not what a 503 means.',
  'as.forbidden': 'This role cannot run the analysis',
  'as.forbiddenBody': 'The server refused the request for your membership. Ask an owner or an admin for the analysis permission.',
  'as.error': 'The analysis failed',
  'as.retry': 'Try again',

  'as.reanalyse': 'Re-analyse',
  'as.reanalysing': 'Re-analysing…',
  'as.applied': 'Applied to the draft — re-analysing.',
  'as.appliedStale': 'Applied to the draft. The findings below are from before that change.',
  'as.draftOnly': 'Changes go to the draft only. Nothing here publishes a page.',
  'as.field.keyphrase': 'Keyphrase',
  'as.field.content': 'Content',
  'as.appliedCount': '{n} suggestion(s) applied to the draft',

  'as.appearance.title': 'Search appearance',
  'as.appearance.hint': 'How this draft would read in a result: the title, the URL and the description as the page carries them right now.',
  'as.appearance.titleField': 'Title',
  'as.appearance.descriptionField': 'Description',
  'as.appearance.urlField': 'URL',
  'as.appearance.missing': 'not set',
  'as.appearance.chars': '{n} characters',
  'as.appearance.width': 'Title width {px} px of {limit} px',
  'as.appearance.widthUnknown': 'This response carries no measured title width, so the preview is not cut.',
  'as.appearance.cut': 'The title would be cut in a result.',
  'as.appearance.fits': 'The title fits.',
  'as.appearance.descShort': 'The description is shorter than the {min} characters a result shows.',
  'as.appearance.descLong': 'The description is longer than the {max} characters a result shows.',
  'as.appearance.descFit': 'The description fits the {min}–{max} characters a result shows.',

  'as.scope.seo': 'SEO',
  'as.scope.readability': 'Readability',
  'as.scope.counts': '{problems} problems · {improvements} improvements · {good} good',
  'as.score.unavailable': '—',
  'as.score.by': 'from {source}',

  'as.group.show': 'Show {n}',
  'as.group.hide': 'Hide {n}',
  'as.group.empty': 'No finding in this group.',
  'as.group.problems': 'Problems',
  'as.group.improvements': 'Improvements',
  'as.group.good': 'Good',
  'as.group.not_applicable': 'Not applicable',
  'as.group.needs_info': 'Needs site data',

  'as.finding.check': 'Check',
  'as.finding.current': 'Current value',
  'as.finding.detected': 'Detected',
  'as.finding.none': 'the engine reported no measurement for this check',
  'as.finding.fix': 'Suggested fix',
  'as.finding.noFix': 'This check has no deterministic fix — the instruction below is the whole answer.',
  'as.finding.preview': 'Preview',
  'as.finding.previewHide': 'Hide preview',
  'as.finding.apply': 'Apply to draft',
  'as.finding.applyBlocked': 'This fix is an instruction, not a value — there is nothing to apply.',
  'as.finding.highlight': 'Highlight',
  'as.finding.jump': 'Jump to field',
  'as.finding.noJump': 'Not locatable in this draft',
  'as.finding.instructions': 'What to change',
  'as.finding.facts': 'Measured',
  'as.finding.links': 'Pages from this site',

  'as.empty.total': 'No assessment ran',
  'as.empty.totalBody': 'The response carried no rows. That is a different answer from "everything passes".',
}

const ar: Record<keyof typeof en, string> = {
  'as.title': 'مساعد SEO',
  'as.subtitle': 'مظهر نتيجة البحث، ثم SEO وقابلية القراءة كنطاقين منفصلين — مشكلات، تحسينات، وما يجتاز فعلاً، مع عدد كل مجموعة.',
  'as.endpoint': 'POST /api/v1/websites/:wid/pages/:pid/analysis · RankMadarAnalysis',

  'as.idle': 'لا يوجد تحليل بعد',
  'as.idleBody': 'هذه اللوحة تعرض النتائج من استجابة تحليل حقيقية فقط. لا شيء هنا يُحسب داخل المتصفح.',
  'as.loading': 'جارٍ تنفيذ التحليل…',
  'as.loadingBody': 'بانتظار المحرّك. لا تُعرض درجة قبل أن يجيب.',
  'as.unavailable': 'واجهة التحليل لا تجيب',
  'as.unavailableBody': 'لا يُعرض شيء بدلاً من النتائج: قائمة فارغة تُقرأ كـ«لا مشكلات»، وهذا ليس معنى 503.',
  'as.forbidden': 'هذا الدور لا يستطيع تشغيل التحليل',
  'as.forbiddenBody': 'الخادم رفض الطلب بحسب عضويتك. اطلب إذن التحليل من مالك أو مدير.',
  'as.error': 'فشل التحليل',
  'as.retry': 'إعادة المحاولة',

  'as.reanalyse': 'إعادة التحليل',
  'as.reanalysing': 'جارٍ إعادة التحليل…',
  'as.applied': 'طُبّق على المسودة — جارٍ إعادة التحليل.',
  'as.appliedStale': 'طُبّق على المسودة. النتائج أدناه تعود إلى ما قبل هذا التغيير.',
  'as.draftOnly': 'التغييرات تذهب إلى المسودة فقط. لا شيء هنا ينشر صفحة.',
  'as.field.keyphrase': 'الكلمة المفتاحية',
  'as.field.content': 'المحتوى',
  'as.appliedCount': 'طُبّق {n} اقتراحاً على المسودة',

  'as.appearance.title': 'مظهر نتيجة البحث',
  'as.appearance.hint': 'كيف تُقرأ هذه المسودة في نتيجة بحث: العنوان والرابط والوصف كما تحملها الصفحة الآن.',
  'as.appearance.titleField': 'العنوان',
  'as.appearance.descriptionField': 'الوصف',
  'as.appearance.urlField': 'الرابط',
  'as.appearance.missing': 'غير محدد',
  'as.appearance.chars': '{n} حرفاً',
  'as.appearance.width': 'عرض العنوان {px} بكسل من {limit}',
  'as.appearance.widthUnknown': 'هذه الاستجابة لا تحمل عرض عنوان مقيساً، فلا يُقصّ العرض.',
  'as.appearance.cut': 'سيُقصّ العنوان في نتيجة البحث.',
  'as.appearance.fits': 'العنوان يتسع.',
  'as.appearance.descShort': 'الوصف أقصر من {min} حرفاً التي تعرضها النتيجة.',
  'as.appearance.descLong': 'الوصف أطول من {max} حرفاً التي تعرضها النتيجة.',
  'as.appearance.descFit': 'الوصف داخل حدّ {min}–{max} حرفاً الذي تعرضه النتيجة.',

  'as.scope.seo': 'SEO',
  'as.scope.readability': 'قابلية القراءة',
  'as.scope.counts': '{problems} مشكلة · {improvements} تحسيناً · {good} سليم',
  'as.score.unavailable': '—',
  'as.score.by': 'من {source}',

  'as.group.show': 'إظهار {n}',
  'as.group.hide': 'إخفاء {n}',
  'as.group.empty': 'لا نتيجة في هذه المجموعة.',
  'as.group.problems': 'مشكلات',
  'as.group.improvements': 'تحسينات',
  'as.group.good': 'سليم',
  'as.group.not_applicable': 'لا ينطبق',
  'as.group.needs_info': 'يحتاج بيانات الموقع',

  'as.finding.check': 'الفحص',
  'as.finding.current': 'القيمة الحالية',
  'as.finding.detected': 'ما قيس',
  'as.finding.none': 'لم يبلّغ المحرّك عن قياس لهذا الفحص',
  'as.finding.fix': 'الإصلاح المقترح',
  'as.finding.noFix': 'هذا الفحص بلا إصلاح حتمي — التعليمات أدناه هي الجواب كاملاً.',
  'as.finding.preview': 'معاينة',
  'as.finding.previewHide': 'إخفاء المعاينة',
  'as.finding.apply': 'طبّق على المسودة',
  'as.finding.applyBlocked': 'هذا الإصلاح تعليمات لا قيمة — لا شيء قابل للتطبيق.',
  'as.finding.highlight': 'إبراز',
  'as.finding.jump': 'انتقل إلى الحقل',
  'as.finding.noJump': 'لا موضع له في هذه المسودة',
  'as.finding.instructions': 'ما يجب تغييره',
  'as.finding.facts': 'مقاييس',
  'as.finding.links': 'صفحات من هذا الموقع',

  'as.empty.total': 'لم يُنفَّذ أي فحص',
  'as.empty.totalBody': 'الاستجابة بلا صفوف. هذا جواب مختلف عن «كل شيء ناجح».',
}

const dictionaries = { en, ar }

export type AssistantKey = keyof typeof en

export function useAssistantT() {
  const { lang } = useI18n()
  return useCallback(
    (key: AssistantKey, vars?: Record<string, string | number>) => {
      const raw = dictionaries[lang][key] ?? key
      if (!vars) return raw
      return Object.entries(vars).reduce(
        (out, [name, value]) => out.split('{' + name + '}').join(String(value)),
        raw,
      )
    },
    [lang],
  )
}
