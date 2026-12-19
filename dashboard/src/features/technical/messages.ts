/**
 * Copy for the technical sections in Arabic and English.
 *
 * These keys live beside the features that use them (not in `src/i18n/messages.ts`) so this
 * workstream adds no shared file that another session is editing at the same time. Same rules as
 * the app dictionary: flat keys, a missing key renders its own name, `{name}` is interpolated.
 */
import { useCallback } from 'react'
import { useI18n } from '@/i18n'

const en = {
  'tech.title': 'Technical SEO',
  'tech.subtitle':
    'One row per stored page: the technical fields the record actually carries, the real length of its title and description, and the assessment ids of its stored analysis.',
  'tech.sitesNone': 'No website is readable for this account, so there is nothing to list.',
  'tech.pages': 'Pages',
  'tech.withCanonical': 'Canonical set',
  'tech.withRobots': 'robots meta set',
  'tech.withHreflang': 'hreflang list',
  'tech.withJsonLd': 'JSON-LD block',
  'tech.analysed': 'Stored analysis',
  'tech.search': 'Filter by title, path or id',
  'tech.filterJsonLd': 'JSON-LD',
  'tech.filterCanonical': 'Canonical',
  'tech.any': 'Any',
  'tech.jsonLdStored': 'Has a block',
  'tech.jsonLdNone': 'No block',
  'tech.jsonLdIssues': 'Block with issues',
  'tech.canonicalSet': 'Set',
  'tech.canonicalUnset': 'Missing',
  'tech.page': 'Page',
  'tech.score': 'SEO',
  'tech.titleLen': 'Title',
  'tech.metaLen': 'Meta',
  'tech.canonical': 'Canonical',
  'tech.robots': 'robots',
  'tech.hreflang': 'hreflang',
  'tech.jsonLd': 'JSON-LD',
  'tech.details': 'Details',
  'tech.hide': 'Hide',
  'tech.characters': '{n} chars',
  'tech.notSet': 'not in the record',
  'tech.none': 'none',
  'tech.noAnalysis': 'Not analysed',
  'tech.stale': 'Stale',
  'tech.filtered': '{n} of {total}',
  'tech.empty': 'This website has no stored page',
  'tech.emptyBody':
    'The endpoint answered with zero rows. A technical row is only produced from a stored page record, so there is nothing to assess until the site is imported or scanned.',
  'tech.noMatch': 'No page matches the filter',
  'tech.noMatchBody': 'Clear the text filter or the two selectors to see every stored page again.',
  'tech.assessments': 'Stored assessment ids ({n})',
  'tech.assessmentsNote':
    'The ids and ratings below are the rows the last stored analysis wrote — the same ids the editor shows. Nothing is re-scored in the browser.',
  'tech.readability': 'Readability',
  'tech.hreflangFindings': 'hreflang findings (engine)',
  'tech.jsonLdFindings': 'JSON-LD issues (engine)',
  'tech.noIssues': 'No issue reported by the validator.',
  'tech.analysisMeta': 'Stored analysis',
  'tech.engine': 'Engine',
  'tech.language': 'Analysed language',
  'tech.analysedAt': 'Analysis time',
  'tech.measured': 'Measured',
  'tech.limitations': 'What this row cannot show',
  'tech.endpoint': 'GET /api/v1/websites/:id/technical',
  'tech.counted': 'Counted in the score',
  'tech.excluded': 'Excluded from the score',
  'tech.pageEndpoint': 'Stored record',
  'tech.openPage': 'Open page',

  'schema.title': 'Schema',
  'schema.subtitle':
    'The JSON-LD that is actually stored on the page records, read by the engine’s own validator — not a preview assembled in the browser.',
  'schema.pages': 'Pages read',
  'schema.withBlock': 'With a stored block',
  'schema.types': 'Distinct @type values',
  'schema.withIssues': 'With validator issues',
  'schema.page': 'Page',
  'schema.detected': 'Detected types',
  'schema.noBlock': 'No JSON-LD block stored on this page',
  'schema.issues': 'Issues',
  'schema.issue': 'This @type is missing: {fields}',
  'schema.missing': 'missing',
  'schema.parseIssue': 'The stored block is not valid JSON',
  'schema.empty': 'No stored page carries a JSON-LD block',
  'schema.emptyBody':
    'The stored records are the source here, and none of them has a `schema` value. Nothing is generated in the browser to fill the gap — see the note below about generation in this build.',
  'schema.noPages': 'This website has no stored page',
  'schema.noPagesBody': 'The endpoint answered with zero rows, so there is no record to read a block from.',
  'schema.typesNote': '@types come from the stored block; the validator table is packages/youst-core/src/lib/schema-validate.mjs.',
  'schema.valid': 'No missing required property',
  'schema.generation': 'Generation in this build',
  'schema.generationOff':
    'Not implemented in this build — no preview is shown. The product does contain a generator (buildSchema in packages/youst-core/src/engine/schema.js, a Yoast-style @graph with Organization · WebSite · WebPage · BreadcrumbList · Article · Person), but the only route that runs it belongs to the single-site plugin server (GET /__youst/api/schema-preview?path=), which reads HTML files from a site directory. The multi-site API that feeds this dashboard has no schema-generation endpoint and no stored-page preview, so this screen shows detection only.',
  'schema.generationWhat': 'What would it take?',
  'schema.generationWhatBody':
    'A read-only route that calls buildSchema with the stored record and the website baseUrl. That is a product change, not a UI change, so it is not invented here.',
  'schema.endpoint': 'GET /api/v1/websites/:id/technical · jsonLd field',
  'schema.openPage': 'Open page',

  'map.title': 'Sitemaps & robots',
  'map.subtitle':
    'The public documents the server actually serves, plus the structure it built them from. Nothing is fetched from the live website and no value is guessed.',
  'map.config': 'Where each URL comes from',
  'map.configBody':
    'The documents are built from the website record\u2019s base URL; the settings screen stores its own base URL, which the record overrides while it has one. Both are listed with their source so a host that does not match cannot hide.',
  'map.baseUrl': 'Host used in the documents',
  'map.srcDocs': 'Source: the website record (GET /api/v1/websites), read by the server\u2019s baseUrlFor before the settings are consulted.',
  'map.srcSettings': 'Source: GET /api/v1/websites/:id/settings \u2014 the value the Settings screen edits.',
  'map.srcRobots': 'Source: the robots.txt Sitemap line, built from the same base URL as the sitemap.',
  'map.settingsBaseUrl': 'Base URL in the website settings',
  'map.settingsNotUsed': 'Not used: the website record wins',
  'map.robotsSitemapLine': 'Sitemap line in robots.txt',
  'map.hostsMismatch':
    'These two hosts differ. A crawler reads sitemap.xml and robots.txt on the host the documents use; the settings value is ignored until the record has no base URL.',
  'map.hostsAgree': 'The settings value and the document host agree.',
  'map.noBaseUrl': 'No base URL is configured for this website',
  'map.noBaseUrlBody':
    'Without an absolute origin the server cannot put absolute <loc> values in a sitemap: GET /sitemap.xml answers 503 NOT_CONFIGURED. Set the base URL through the website settings (PUT /api/v1/websites/:id/settings) — this read-only section does not write it.',
  'map.baseUrlReadonly':
    'Changing it is a permissioned write (PUT /api/v1/websites/:id/settings, website.manage), which this read-only section does not perform.',
  'map.sitemap': 'sitemap.xml',
  'map.robots': 'robots.txt',
  'map.kind': 'Document',
  'map.urlset': 'urlset',
  'map.index': 'sitemap index',
  'map.urls': 'URLs in the sitemap',
  'map.parts': 'Parts',
  'map.excluded': 'Excluded records',
  'map.excludedNone': 'No stored record was excluded',
  'map.excludedBody': 'Each exclusion carries the server’s reason, never a silent drop.',
  'map.reasonCanonical':
    'canonicalised_elsewhere: the page file declares its own <link rel="canonical"> on a different host than the document host above, so the server keeps that URL out of the sitemap. The value comes from the page, not from a setting.',
  'map.reason': 'Reason',
  'map.raw': 'Served document',
  'map.rawNote': 'Exactly the bytes the server returned',
  'map.refused': 'The document was refused',
  'map.robotsValid': 'Settings validate',
  'map.robotsInvalid': 'Stored settings are invalid',
  'map.robotsErrors': 'Validation errors',
  'map.robotsWarnings': 'Warnings',
  'map.robotsSitemaps': 'Sitemap lines',
  'map.robotsGroups': 'User-agent groups',
  'map.robotsRules': 'Rules',
  'map.robotsDefault':
    'No robots settings are stored for this website, so the server emitted its documented default: allow everything and point at the sitemap.',
  'map.robotsStored': 'These settings are stored for this website.',
  'map.bytes': '{n} lines',
  'map.emptyDoc': 'The server answered with an empty body',
  'map.status': 'HTTP {status} · {type}',
  'map.endpoint': 'GET /sitemap.xml · GET /robots.txt · GET /api/v1/integrations/{sitemap|robots}',
  'map.loading': 'Reading the document from the server…',
  'map.reload': 'Read again',
  'map.errorTitle': 'The document could not be read',
  'map.openDoc': 'Open in a new tab',
  'map.publicNote':
    'These two documents are public by design (a crawler has no session), so they are fetched without the session cookie.',
}

type Dict = typeof en

const ar: Dict = {
  'tech.title': 'SEO التقني',
  'tech.subtitle':
    'صف واحد لكل صفحة مخزّنة: الحقول التقنية التي يحملها السجل فعلاً، والطول الحقيقي للعنوان والوصف، ومعرّفات التقييم من التحليل المخزّن.',
  'tech.sitesNone': 'لا يوجد موقع متاح للقراءة لهذا الحساب، لذا لا توجد قائمة.',
  'tech.pages': 'الصفحات',
  'tech.withCanonical': 'رابط أساسي مضبوط',
  'tech.withRobots': 'وسم robots مضبوط',
  'tech.withHreflang': 'قائمة hreflang',
  'tech.withJsonLd': 'كتلة JSON-LD',
  'tech.analysed': 'تحليل مخزّن',
  'tech.search': 'تصفية بالعنوان أو المسار أو المعرّف',
  'tech.filterJsonLd': 'JSON-LD',
  'tech.filterCanonical': 'الرابط الأساسي',
  'tech.any': 'الكل',
  'tech.jsonLdStored': 'توجد كتلة',
  'tech.jsonLdNone': 'لا توجد كتلة',
  'tech.jsonLdIssues': 'كتلة بها ملاحظات',
  'tech.canonicalSet': 'مضبوط',
  'tech.canonicalUnset': 'مفقود',
  'tech.page': 'الصفحة',
  'tech.score': 'SEO',
  'tech.titleLen': 'العنوان',
  'tech.metaLen': 'الوصف',
  'tech.canonical': 'الرابط الأساسي',
  'tech.robots': 'robots',
  'tech.hreflang': 'hreflang',
  'tech.jsonLd': 'JSON-LD',
  'tech.details': 'التفاصيل',
  'tech.hide': 'إخفاء',
  'tech.characters': '{n} حرفاً',
  'tech.notSet': 'غير موجود في السجل',
  'tech.none': 'لا شيء',
  'tech.noAnalysis': 'بلا تحليل',
  'tech.stale': 'قديم',
  'tech.filtered': '{n} من {total}',
  'tech.empty': 'لا توجد صفحة مخزّنة لهذا الموقع',
  'tech.emptyBody':
    'أعادت النقطة صفر صف. الصف التقني يُبنى من سجل صفحة مخزّن فقط، لذا لا شيء لتقييمه حتى يُستورد الموقع أو يُفحص.',
  'tech.noMatch': 'لا صفحة تطابق التصفية',
  'tech.noMatchBody': 'امسح نص التصفية أو أحد المحددين لعرض كل الصفحات المخزّنة مرة أخرى.',
  'tech.assessments': 'معرّفات التقييم المخزّنة ({n})',
  'tech.assessmentsNote':
    'المعرّفات والتقديرات أدناه هي ما كتبه آخر تحليل مخزّن — نفس المعرّفات التي يعرضها المحرر. لا يُعاد حساب أي درجة في المتصفح.',
  'tech.readability': 'سهولة القراءة',
  'tech.hreflangFindings': 'نتائج hreflang (المحرك)',
  'tech.jsonLdFindings': 'ملاحظات JSON-LD (المحرك)',
  'tech.noIssues': 'لا ملاحظة من المدقّق.',
  'tech.analysisMeta': 'التحليل المخزّن',
  'tech.engine': 'المحرك',
  'tech.language': 'لغة التحليل',
  'tech.analysedAt': 'وقت التحليل',
  'tech.measured': 'القياسات',
  'tech.limitations': 'ما لا يستطيع هذا الصف إظهاره',
  'tech.endpoint': 'GET /api/v1/websites/:id/technical',
  'tech.counted': 'محسوب في الدرجة',
  'tech.excluded': 'مستبعد من الدرجة',
  'tech.pageEndpoint': 'السجل المخزّن',
  'tech.openPage': 'فتح الصفحة',

  'schema.title': 'المخطط',
  'schema.subtitle':
    'بيانات JSON-LD المخزّنة فعلاً في سجلات الصفحات، يقرأها مدقّق المحرك نفسه — لا معاينة تُبنى في المتصفح.',
  'schema.pages': 'الصفحات المقروءة',
  'schema.withBlock': 'بها كتلة مخزّنة',
  'schema.types': 'قيم @type المختلفة',
  'schema.withIssues': 'بها ملاحظات المدقّق',
  'schema.page': 'الصفحة',
  'schema.detected': 'الأنواع المكتشفة',
  'schema.noBlock': 'لا توجد كتلة JSON-LD مخزّنة لهذه الصفحة',
  'schema.issues': 'الملاحظات',
  'schema.issue': 'هذا النوع @type ينقصه: {fields}',
  'schema.missing': 'مفقود',
  'schema.parseIssue': 'الكتلة المخزّنة ليست JSON صالحاً',
  'schema.empty': 'لا توجد صفحة مخزّنة تحمل كتلة JSON-LD',
  'schema.emptyBody':
    'المصدر هنا هو السجلات المخزّنة، ولا يحمل أي منها قيمة `schema`. لا يُولَّد شيء في المتصفح لملء الفراغ — راجع الملاحظة أدناه عن التوليد في هذا الإصدار.',
  'schema.noPages': 'لا توجد صفحة مخزّنة لهذا الموقع',
  'schema.noPagesBody': 'أعادت النقطة صفر صف، فلا يوجد سجل لقراءة كتلة منه.',
  'schema.typesNote': 'الأنواع تأتي من الكتلة المخزّنة، وجدول المدقّق من packages/youst-core/src/lib/schema-validate.mjs.',
  'schema.valid': 'لا توجد خاصية مطلوبة ناقصة',
  'schema.generation': 'التوليد في هذا الإصدار',
  'schema.generationOff':
    'غير منفّذ في هذا الإصدار — لا تُعرض معاينة. المنتج يحتوي مولّداً فعلاً (buildSchema في packages/youst-core/src/engine/schema.js، رسم @graph على نمط Yoast: Organization · WebSite · WebPage · BreadcrumbList · Article · Person)، لكن المسار الوحيد الذي يشغّله يخص سيرفر الإضافة أحادي الموقع (GET /__youst/api/schema-preview?path=) ويقرأ ملفات HTML من مجلد الموقع. واجهة المواقع المتعددة التي تغذّي هذه اللوحة لا تحتوي نقطة توليد مخطط ولا معاينة لسجل مخزّن، لذا تعرض هذه الشاشة الكشف فقط.',
  'schema.generationWhat': 'ما المطلوب إذاً؟',
  'schema.generationWhatBody':
    'نقطة قراءة تستدعي buildSchema بالسجل المخزّن ورابط الموقع الأساسي. هذا تغيير في المنتج لا في الواجهة، ولا يُختلق هنا.',
  'schema.endpoint': 'GET /api/v1/websites/:id/technical · حقل jsonLd',
  'schema.openPage': 'فتح الصفحة',

  'map.title': 'خرائط الموقع و robots',
  'map.subtitle':
    'المستندات العامة التي يخدمها الخادم فعلاً، والبنية التي بُنيَت منها. لا شيء يُجلب من الموقع الحقيقي ولا قيمة تُخمَّن.',
  'map.config': 'من أين يأتي كل رابط',
  'map.configBody':
    'يُبنى المستندان من الرابط الأساسي في سجل الموقع، بينما تحفظ شاشة الإعدادات رابطاً أساسياً خاصاً بها يتجاوزه السجل ما دام له رابط. كلاهما معروض مع مصدره كي لا يختفي اختلاف النطاق.',
  'map.baseUrl': 'النطاق المستخدم في المستندات',
  'map.srcDocs': 'المصدر: سجل الموقع (GET /api/v1/websites) — يقرأه الخادم في baseUrlFor قبل الإعدادات.',
  'map.srcSettings': 'المصدر: GET /api/v1/websites/:id/settings — القيمة التي تحرّرها شاشة الإعدادات.',
  'map.srcRobots': 'المصدر: سطر Sitemap في robots.txt، ويُبنى من نفس رابط الخريطة.',
  'map.settingsBaseUrl': 'الرابط الأساسي في إعدادات الموقع',
  'map.settingsNotUsed': 'غير مستخدم: سجل الموقع يسبقه',
  'map.robotsSitemapLine': 'سطر Sitemap في robots.txt',
  'map.hostsMismatch':
    'النطاقان مختلفان. الزاحف يقرأ sitemap.xml و robots.txt على النطاق الذي تستخدمه المستندات، وقيمة الإعدادات مُهمَلة ما دام للسجل رابط أساسي.',
  'map.hostsAgree': 'قيمة الإعدادات ونطاق المستندات متطابقان.',
  'map.noBaseUrl': 'لا يوجد رابط أساسي مضبوط لهذا الموقع',
  'map.noBaseUrlBody':
    'بدون أصل مطلق لا يستطيع الخادم كتابة قيم <loc> مطلقة: يرد /sitemap.xml بالحالة 503 NOT_CONFIGURED. اضبط الرابط الأساسي من إعدادات الموقع (PUT /api/v1/websites/:id/settings) — هذا القسم للقراءة فقط ولا يكتبه.',
  'map.baseUrlReadonly':
    'تغييره كتابة تتطلب صلاحية (PUT /api/v1/websites/:id/settings، website.manage)، وهذا القسم للقراءة فقط ولا ينفّذها.',
  'map.sitemap': 'sitemap.xml',
  'map.robots': 'robots.txt',
  'map.kind': 'المستند',
  'map.urlset': 'urlset',
  'map.index': 'فهرس خرائط',
  'map.urls': 'عدد الروابط في الخريطة',
  'map.parts': 'الأجزاء',
  'map.excluded': 'سجلات مستبعدة',
  'map.excludedNone': 'لم يُستبعد أي سجل مخزّن',
  'map.excludedBody': 'كل استبعاد يحمل سبب الخادم، ولا يُسقط شيء بصمت.',
  'map.reasonCanonical':
    'السبب canonicalised_elsewhere: ملف الصفحة يعلن <link rel="canonical"> على نطاق مختلف عن نطاق المستند أعلاه، فيُبقي الخادم هذا الرابط خارج الخريطة. القيمة تأتي من الصفحة لا من إعداد.',
  'map.reason': 'السبب',
  'map.raw': 'المستند المخدوم',
  'map.rawNote': 'نفس البايتات التي أعادها الخادم',
  'map.refused': 'رُفض إنشاء المستند',
  'map.robotsValid': 'الإعدادات صالحة',
  'map.robotsInvalid': 'الإعدادات المخزّنة غير صالحة',
  'map.robotsErrors': 'أخطاء التحقق',
  'map.robotsWarnings': 'تحذيرات',
  'map.robotsSitemaps': 'أسطر Sitemap',
  'map.robotsGroups': 'مجموعات User-agent',
  'map.robotsRules': 'القواعد',
  'map.robotsDefault':
    'لا توجد إعدادات robots مخزّنة لهذا الموقع، لذا أصدر الخادم الافتراضي الموثّق: اسمح بكل شيء وأشر إلى الخريطة.',
  'map.robotsStored': 'هذه الإعدادات مخزّنة لهذا الموقع.',
  'map.bytes': '{n} سطراً',
  'map.emptyDoc': 'أعاد الخادم جسماً فارغاً',
  'map.status': 'HTTP {status} · {type}',
  'map.endpoint': 'GET /sitemap.xml · GET /robots.txt · GET /api/v1/integrations/{sitemap|robots}',
  'map.loading': 'جارٍ قراءة المستند من الخادم…',
  'map.reload': 'إعادة القراءة',
  'map.errorTitle': 'تعذّرت قراءة المستند',
  'map.openDoc': 'فتح في تبويب جديد',
  'map.publicNote':
    'هذان المستندان عامّان بالتصميم (الزاحف لا يملك جلسة)، لذا يُقرآن دون كوكي الجلسة.',
}

const dictionaries = { en, ar }

export type TechKey = keyof typeof en

/** The section translator. Same shape as `t()` from `@/i18n`, scoped to these three sections. */
export function useTechT() {
  const { lang } = useI18n()
  return useCallback(
    (key: TechKey, vars?: Record<string, string | number>) => {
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
