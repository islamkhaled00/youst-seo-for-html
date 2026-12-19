/**
 * AR/EN copy for the four integration surfaces in this area (reports, GitHub App, Google,
 * IndexNow) and the typed-state vocabulary they share.
 *
 * It lives here, next to the kit, because all four screens are one deliverable owned by one area:
 * every screen has to say the same thing about `needs_credentials`, and a second dictionary would
 * drift. `src/i18n/messages.ts` remains the product-wide dictionary — nothing here overrides it.
 *
 * `en` is the source of truth for the key set; `ar` is typed against it, so a missing Arabic
 * string is a build error rather than an English leak.
 */
import { useCallback } from 'react'
import { useI18n } from '@/i18n'

const en = {
  /* ---- shared ---- */
  'common.refresh': 'Refresh',
  'common.loading': 'Loading…',
  'common.endpoint': 'Endpoint',
  'common.siteScope': 'Website',
  'common.noSite': 'Pick a website in the sidebar to see its data.',
  'common.openSection': 'Open',
  'common.none': '—',
  'common.forbidden': 'Your account is not allowed to read this.',
  'common.rows': 'rows',

  /* ---- typed provider state ---- */
  'state.ok': 'ok',
  'state.okTitle': 'Answered by the provider',
  'state.okBody': 'The values below were returned by the provider for this request.',
  'state.needs_credentials': 'needs credentials',
  'state.needsCredentialsTitle': 'Requires configuration',
  'state.rate_limited': 'rate limited',
  'state.rateLimitedTitle': 'Provider quota exhausted',
  'state.unavailable': 'unavailable',
  'state.unavailableTitle': 'The provider could not answer',
  'state.missingTitle': 'What has to be configured',
  'state.missingKey': 'Missing key',
  'state.retryIn': 'retry after about {seconds}s',
  'state.lastKnown': 'A previous answer is kept only as history ("as of …") and is never shown as the current value.',
  'state.reason': 'Reason code',
  'state.withheld': 'No provider number is rendered while the state is not ok: a missing credential is not a zero.',
  'state.failed': 'The server did not answer with a provider state',
  'state.unreachable': 'This screen never reached a provider answer',
  'missing.gsc_service_account':
    'A Google service-account JSON key, added as a user of the Search Console property (read is enough).',
  'missing.psi_api_key': 'A Google API key with PageSpeed Insights and Chrome UX Report enabled.',
  'missing.gsc_property':
    'Which Search Console property to read: sc-domain:example.com, or https://example.com/ with the trailing slash.',
  'missing.indexnow_key': 'An IndexNow key, served at /<key>.txt with the key as its only content.',
  'missing.host': 'The exact host the submitted URLs belong to.',

  /* ---- setup panels: names of environment variables, never a value ---- */
  'setup.envTitle': 'Environment variables this server reads — names only, never a value',
  'setup.required': 'required',
  'setup.fallback': 'fallback',
  'setup.optional': 'optional',
  'goog.setupGscPurpose': 'Search Console reads',
  'goog.setupPsiPurpose': 'PageSpeed Insights + CrUX',
  'goog.setupVaultPurpose': 'encrypts per-website secrets',
  'goog.setupNote':
    'Read at start-up from the process environment — docs/EXTERNAL-CREDENTIALS.md §2, §3 and §5. Nothing is typed into this screen and no endpoint returns a value.',
  'goog.propertiesEmpty': 'This service account can read no Search Console property.',
  'goog.propertiesEmptyBody':
    'Add the service-account e-mail as a user of the property (Search Console → Settings → Users and permissions). Until then the report answers needs_credentials, not "no rows".',
  'in.setupKeyPurpose': 'the key itself, 8–128 characters of [A-Za-z0-9-]',
  'in.setupVaultPurpose': 'encrypts a key generated here',
  'in.setupNote':
    'The key has to be served at https://<host>/<key>.txt containing only the key, and <host> is the website base URL — docs/EXTERNAL-CREDENTIALS.md §4. This server serves that path only when YOUST_INDEXNOW_KEY is set.',
  'gh.pendingLabel': 'Unclaimed webhooks',
  'gh.installationsLabel': 'Installations',

  /* ---- reports ---- */
  'rep.title': 'Reports',
  'rep.subtitle':
    'Opportunities the product derives from the stored records and the Search Console report for the selected website. Each card is labelled as a fact about the data or as a judgement call, and carries the limitation of that judgement.',
  'rep.gscTitle': 'Search Console data for this report',
  'rep.gscBody':
    'The builders in packages/youst-core/src/lib/opportunities.mjs only consume a report that is already stored or fetched. Without credentials the answer is needs_credentials — not "no opportunities found".',
  'rep.dimension': 'Dimension',
  'rep.dimensionQuery': 'Queries',
  'rep.dimensionPage': 'Pages',
  'rep.notConfiguredTitle': 'Search Console is not connected for this website',
  'rep.notConfiguredBody':
    'Nothing was estimated to fill the gap. Connect a service account in the Google section and these cards report real clicks, impressions, CTR and position.',
  'rep.filter': 'Show',
  'rep.filterAll': 'All types',
  'rep.total': 'Opportunities',
  'rep.checked': 'Rows evaluated',
  'rep.range': 'Report range',
  'rep.thresholds': 'Thresholds returned with this report',
  'rep.thresholdsNote':
    'These numbers come from the API response, not from this screen — a report is a rule set that can be recomputed, not magic.',
  'rep.none': 'No row matched the thresholds for this range.',
  'rep.noneBody':
    'That is a real result: the report was fetched and evaluated. It is not the same as "no data".',
  'rep.skipped': '{count} rows could not be evaluated',
  'rep.skippedReason.incomplete_row': 'the provider row had no impressions or no CTR',
  'rep.skippedReason.no_stored_record': 'no stored record matches this URL',
  'rep.skippedReason.other': 'other reason',
  'rep.evidence': 'Evidence from the provider',
  'rep.clicks': 'Clicks',
  'rep.impressions': 'Impressions',
  'rep.ctr': 'CTR',
  'rep.position': 'Position',
  'rep.recommendation': 'What to do',
  'rep.limitation': 'Limitation of this judgement',
  'rep.judgement.confirmed': 'fact from the data',
  'rep.judgement.heuristic': 'judgement call',
  'rep.severity.high': 'high',
  'rep.severity.medium': 'medium',
  'rep.severity.low': 'low',
  'rep.type.low_ctr_high_impressions': 'High impressions, low CTR',
  'rep.type.striking_distance': 'Striking distance (page two)',
  'rep.type.no_clicks_with_impressions': 'Impressions with no clicks',
  'rep.type.missing_title': 'Missing title',
  'rep.type.missing_description': 'Missing meta description',
  'rep.type.noindex_with_impressions': 'Noindex with impressions',
  'rep.type.query_cannibalisation': 'Query cannibalisation',
  'rep.type.other': 'Other rule',
  'rep.gapTitle': 'One builder is not reachable from this dashboard',
  'rep.gapBody':
    'buildOpportunities() implements query cannibalisation for dimension "queryPage". GET /api/v1/integrations/opportunities does not forward that dimension — it coerces everything except "page" to a plain query report — so the rule exists in the engine and cannot be requested. A server change is needed: accept dimension=querypage and pass "queryPage" to the builder. This section does not fake it.',
  'rep.gapEndpoint': 'missing: dimension=querypage on GET /api/v1/integrations/opportunities',
  'rep.joinNote':
    'The missing-title, missing-description and noindex rules compare the stored record with the URL the provider reports. A stored record whose url is relative (for example "/about/") never matches an absolute Search Console URL, and the row is reported as skipped instead of being guessed at.',

  /* ---- github ---- */
  'gh.title': 'GitHub App',
  'gh.subtitle':
    'A repo-level App that proposes SEO metadata changes as a pull request. Every value on this screen comes from GET /api/v1/github/installations; when the App is not configured the server says so and this screen shows the exact setup it needs.',
  'gh.configured': 'Configured on this server',
  'gh.notConfigured': 'Not configured on this server',
  'gh.notConfiguredBody':
    'The App is a disabled feature, not a broken one: the server runs, the webhook refuses every delivery and no screen claims a connection.',
  'gh.setupTitle': 'What this server needs before anything here works',
  'gh.setupEnv': 'Environment variables (docs/EXTERNAL-CREDENTIALS.md §1.1) — names only, never values',
  'gh.setupPerms': 'App permissions this code requests (least privilege)',
  'gh.setupEvents': 'Webhook events',
  'gh.setupWebhook': 'Webhook endpoint',
  'gh.setupKeyNote':
    'The private key stays outside the repository: .gitignore refuses *.pem, *.p8 and github-app.private-key, and the scanner refuses a PEM block in the tree.',
  'gh.installations': 'Installations claimed by your organization',
  'gh.installationsEmpty':
    'No installation has been claimed yet. An installation exists only after GitHub delivers the installation webhook to this server over https.',
  'gh.pending': '{count} unclaimed installation webhook(s) are waiting. Claiming binds one to your organization.',
  'gh.storage': 'Storage adapter',
  'gh.account': 'Account',
  'gh.selection': 'Repository access',
  'gh.repos': 'Repositories',
  'gh.reposNone': 'Show the live grant list',
  'gh.reposNote':
    'The list is asked of GitHub on every call and never read from a cache, so a repository removed from the installation disappears immediately.',
  'gh.suspended': 'suspended',
  'gh.claimTitle': 'Claim an installation',
  'gh.claimBody':
    'A webhook creates the record with no organization, because a webhook carries no tenant. Claiming binds it; a second organization gets a conflict.',
  'gh.claimId': 'Installation id',
  'gh.claimOrg': 'Organization',
  'gh.claimAction': 'Claim',
  'gh.prTitle': 'Open an SEO pull request',
  'gh.prBody':
    'The workflow analyses the repository with the existing analyser, then opens one pull request on a new branch. It never writes to the default or a protected branch.',
  'gh.repo': 'Repository (owner/name)',
  'gh.keyphrase': 'Keyphrase',
  'gh.prAction': 'Open pull request',
  'gh.prBlocked': 'Select an installation first — the workflow needs the installation id.',
  'gh.prResultOpened': 'Pull request opened',
  'gh.prResultUnchanged': 'Nothing to change — no branch, no commit',
  'gh.prResultRefused': 'Refused before writing',
  'gh.prUrl': 'Pull request',
  'gh.branch': 'Branch',
  'gh.files': 'Files in the proposal',
  'gh.tokenNote':
    'No installation token, App JWT or private key is returned by these endpoints; the browser never holds one.',
  'gh.needsPermission': 'This action needs the apply.run permission.',
  'gh.created': 'Recorded at',
  'gh.claimed': 'Claimed by an organization',
  'gh.yes': 'yes',
  'gh.no': 'no',

  /* ---- google ---- */
  'goog.title': 'Google',
  'goog.subtitle':
    'Search Console performance and the two different performance questions Google answers: a Lighthouse run in a datacenter (lab) and the 75th percentile of real Chrome users (field). They are never merged into one score.',
  'goog.gscTitle': 'Search Console',
  'goog.gscConfigured': 'Service account and property are usable',
  'goog.gscMissing': 'Search Console answers needs_credentials for this website',
  'goog.properties': 'Properties this service account can read',
  'goog.propertiesAction': 'Ask Google for the property list',
  'goog.property': 'Property',
  'goog.setProperty': 'Use this property',
  'goog.propertySaved': 'Property saved for this website',
  'goog.propertyNeedsPermission': 'Saving a property needs the website.manage permission.',
  'goog.reportTitle': 'Performance report',
  'goog.reportBody':
    'One searchAnalytics.query call per dimension. A property with no rows in the range returns an empty row list — which is a measurement, not a missing key.',
  'goog.labTitle': 'PageSpeed Insights (lab)',
  'goog.fieldTitle': 'Chrome UX Report (field)',
  'goog.labBody': 'A single Lighthouse run for one URL. Google’s own lab environment, not your users’ devices.',
  'goog.fieldBody': 'The 75th percentile of real Chrome users in the CrUX dataset. Field data is missing for low-traffic URLs.',
  'goog.noFieldData': 'CrUX has no field data for this target. That is "unknown", never a zero.',
  'goog.strategy': 'Strategy',
  'goog.mobile': 'Mobile',
  'goog.desktop': 'Desktop',
  'goog.scope': 'Scope',
  'goog.scopePage': 'This URL',
  'goog.scopeOrigin': 'Whole origin',
  'goog.runAction': 'Run',
  'goog.labMetrics': 'Lab metrics',
  'goog.fieldMetrics': 'Field metrics (p75)',
  'goog.missingMetrics': 'Metrics the run did not produce',
  'goog.scores': 'Category scores',
  'goog.performance': 'Performance',
  'goog.seo': 'SEO',
  'goog.accessibility': 'Accessibility',
  'goog.bestPractices': 'Best practices',
  'goog.collected': 'Collection period',
  'goog.rating.good': 'good',
  'goog.rating.needs-improvement': 'needs improvement',
  'goog.rating.poor': 'poor',
  'goog.rating.unknown': 'unknown',
  'goog.configTitle': 'Where this is configured',
  'goog.configGsc': 'Search Console: YOUST_GSC_SERVICE_ACCOUNT (or GOOGLE_APPLICATION_CREDENTIALS), plus the property itself.',
  'goog.configPsi': 'PageSpeed and CrUX: YOUST_PSI_API_KEY (PSI_API_KEY and GOOGLE_API_KEY are accepted fallbacks).',
  'goog.configProperty':
    'The property is not guessed. Select it above, or POST /api/v1/integrations/search-console/property; until then the answer is needs_credentials with missing ["gsc_property"].',
  'goog.vaultNote':
    'Per-website credentials are encrypted with YOUST_INTEGRATIONS_KEY. Without it only process environment credentials are used, and the vault refuses to store a secret unencrypted.',

  /* ---- indexnow ---- */
  'in.title': 'IndexNow',
  'in.subtitle':
    'A notification channel to Bing, Yandex, Seznam and Naver. A successful submission means the URL list was accepted — it never means the page is indexed.',
  'in.keyTitle': 'Key state',
  'in.keyBody':
    'The key is only useful if the site serves it at /<key>.txt containing exactly the key. Generating one here does not publish it.',
  'in.host': 'Host',
  'in.keyLocation': 'Key file location',
  'in.keyLength': 'Key length',
  'in.endpoint': 'Submission endpoint',
  'in.generate': 'Generate a key',
  'in.generateNote':
    'Storing a key needs YOUST_INTEGRATIONS_KEY. Without it the server refuses with ENOKEY rather than writing a secret in clear text — that refusal is shown here as it comes.',
  'in.verify': 'Check the served key file',
  'in.verifyNote': 'Fetches <keyLocation> and compares its content with the configured key.',
  'in.submitTitle': 'Submit URLs',
  'in.submitBody':
    'One URL per line. Every URL must belong to the configured host; the server rejects the list instead of dropping the mismatched entries.',
  'in.urls': 'URLs',
  'in.submit': 'Submit',
  'in.accepted': 'Accepted by IndexNow',
  'in.httpStatus': 'Provider status',
  'in.keyValidationPending': 'Key validation still pending at the provider (202)',
  'in.urlCount': 'URLs submitted',
  'in.auditTitle': 'Submission audit',
  'in.auditBody':
    'One entry per submission attempt-series: state, host, key location, URL count, HTTP status, attempts. No key material is recorded.',
  'in.auditSessionOnly':
    'These entries come from this browser session. No endpoint exposes a stored audit trail — that is a gap, not a cache: the client keeps its audit in memory per request.',
  'in.auditGap': 'missing: GET /api/v1/integrations/indexnow/audit',
  'in.notIndexed':
    'A successful submission does not mean the URL is indexed. IndexNow is a notification channel: the search engine still crawls, evaluates and decides. Nothing on this screen may be read as "this page is now indexed".',
  'in.googleNote':
    'Google does not participate in IndexNow. Use Search Console sitemaps for Google; this channel covers Bing, Yandex, Seznam and Naver.',
  'in.hostNote':
    'The host has to be verified by the search engine before IndexNow accepts submissions. That verification is external and cannot be automated from here.',
  'in.kvFileGapTitle': 'A generated key is not published by this server',
  'in.kvFileGap':
    'POST /api/v1/integrations/indexnow/key stores the key encrypted for submissions, but the public route that serves /<key>.txt reads only the YOUST_INDEXNOW_KEY environment variable (or a settings record that no screen writes). So a key generated here is usable for submissions and still not served — and without YOUST_INDEXNOW_KEY the /<key>.txt path is not routed at all. The file has to be published by the site owner.',
  'in.kvFileGapEndpoint': 'gap: GET /<key>.txt answers only with YOUST_INDEXNOW_KEY set',
  'in.empty': 'No submission has been attempted from this session.',
} as const

export type CopyKey = keyof typeof en

const ar: Record<CopyKey, string> = {
  'common.refresh': 'تحديث',
  'common.loading': 'جارٍ التحميل…',
  'common.endpoint': 'نقطة النهاية',
  'common.siteScope': 'الموقع',
  'common.noSite': 'اختر موقعًا من الشريط الجانبي لعرض بياناته.',
  'common.openSection': 'فتح',
  'common.none': '—',
  'common.forbidden': 'حسابك لا يملك صلاحية قراءة هذا.',
  'common.rows': 'صفوف',

  'state.ok': 'ok',
  'state.okTitle': 'المزوّد أجاب',
  'state.okBody': 'القيم أدناه أعادها المزوّد لهذا الطلب.',
  'state.needs_credentials': 'needs credentials',
  'state.needsCredentialsTitle': 'يحتاج إعدادًا',
  'state.rate_limited': 'rate limited',
  'state.rateLimitedTitle': 'حصة المزوّد مستهلكة',
  'state.unavailable': 'unavailable',
  'state.unavailableTitle': 'المزوّد لم يستطع الإجابة',
  'state.missingTitle': 'ما يجب إعداده',
  'state.missingKey': 'المفتاح الناقص',
  'state.retryIn': 'أعد المحاولة بعد نحو {seconds} ثانية',
  'state.lastKnown': 'الإجابة السابقة تُحفظ كسجل تاريخي فقط («حتى …») ولا تُعرض أبدًا كقيمة حالية.',
  'state.reason': 'رمز السبب',
  'state.withheld': 'لا يُعرض أي رقم من المزوّد ما دامت الحالة ليست ok: انعدام بيانات الاعتماد ليس صفرًا.',
  'state.failed': 'الخادم لم يجب بحالة مزوّد',
  'state.unreachable': 'هذه الشاشة لم تصل إلى إجابة مزوّد',
  'missing.gsc_service_account': 'مفتاح JSON لحساب خدمة من Google، مضافًا كمستخدم في خاصية Search Console (القراءة تكفي).',
  'missing.psi_api_key': 'مفتاح API من Google مع تفعيل PageSpeed Insights و Chrome UX Report.',
  'missing.gsc_property': 'أي خاصية Search Console تُقرأ: sc-domain:example.com، أو https://example.com/ مع الشرطة المائلة الأخيرة.',
  'missing.indexnow_key': 'مفتاح IndexNow، مخدوم على /<key>.txt والمفتاح وحده محتواه.',
  'missing.host': 'المضيف الدقيق الذي تنتمي إليه الروابط المُرسلة.',

  'setup.envTitle': 'متغيرات البيئة التي يقرأها هذا الخادم — أسماء فقط، ولا قيم أبدًا',
  'setup.required': 'مطلوب',
  'setup.fallback': 'بديل',
  'setup.optional': 'اختياري',
  'goog.setupGscPurpose': 'قراءات Search Console',
  'goog.setupPsiPurpose': 'PageSpeed Insights و CrUX',
  'goog.setupVaultPurpose': 'تشفير أسرار كل موقع',
  'goog.setupNote':
    'تُقرأ عند بدء التشغيل من بيئة العملية — docs/EXTERNAL-CREDENTIALS.md §2 و§3 و§5. لا يُكتب شيء في هذه الشاشة ولا تُعيد أي نقطة نهاية قيمة.',
  'goog.propertiesEmpty': 'حساب الخدمة هذا لا يقرأ أي خاصية في Search Console.',
  'goog.propertiesEmptyBody':
    'أضف بريد حساب الخدمة مستخدمًا في الخاصية (Search Console ← الإعدادات ← المستخدمون والصلاحيات). وقبل ذلك يجيب التقرير needs_credentials وليس «لا صفوف».',
  'in.setupKeyPurpose': 'المفتاح نفسه، من 8 إلى 128 محرفًا من [A-Za-z0-9-]',
  'in.setupVaultPurpose': 'تشفير مفتاح مُولَّد هنا',
  'in.setupNote':
    'يجب خدمة المفتاح على https://<host>/<key>.txt ولا يحتوي سوى المفتاح، و<host> هو عنوان الموقع الأساسي — docs/EXTERNAL-CREDENTIALS.md §4. وهذا الخادم يخدم ذلك المسار فقط عند ضبط YOUST_INDEXNOW_KEY.',
  'gh.pendingLabel': 'أحداث webhook غير مُطالَب بها',
  'gh.installationsLabel': 'التثبيتات',

  'rep.title': 'التقارير',
  'rep.subtitle':
    'الفرص التي يستخرجها المنتج من السجلات المحفوظة وتقرير Search Console للموقع المحدد. كل بطاقة موسومة: حقيقة من البيانات أم حكم تقديري، ومحمّلة بحدود ذلك الحكم.',
  'rep.gscTitle': 'بيانات Search Console لهذا التقرير',
  'rep.gscBody':
    'دوال البناء في packages/youst-core/src/lib/opportunities.mjs تستهلك تقريرًا محفوظًا أو مجلوبًا فقط. بلا بيانات اعتماد تكون الإجابة needs_credentials وليس «لا توجد فرص».',
  'rep.dimension': 'البُعد',
  'rep.dimensionQuery': 'الاستعلامات',
  'rep.dimensionPage': 'الصفحات',
  'rep.notConfiguredTitle': 'Search Console غير مربوط بهذا الموقع',
  'rep.notConfiguredBody':
    'لم يُقدَّر أي رقم لسدّ الفراغ. اربط حساب خدمة من قسم Google لتعرض هذه البطاقات نقرات وانطباعات ونسبة نقر وموضعًا حقيقية.',
  'rep.filter': 'إظهار',
  'rep.filterAll': 'كل الأنواع',
  'rep.total': 'الفرص',
  'rep.checked': 'الصفوف المفحوصة',
  'rep.range': 'مدى التقرير',
  'rep.thresholds': 'الحدود المعادة مع هذا التقرير',
  'rep.thresholdsNote': 'هذه الأرقام من استجابة الـ API لا من هذه الشاشة — التقرير مجموعة قواعد قابلة لإعادة الحساب وليس سحرًا.',
  'rep.none': 'لا يوجد صف يطابق الحدود في هذا المدى.',
  'rep.noneBody': 'هذه نتيجة حقيقية: التقرير جُلب وفُحص. وهي ليست مثل «لا توجد بيانات».',
  'rep.skipped': '{count} صفوف تعذّر تقييمها',
  'rep.skippedReason.incomplete_row': 'صف المزوّد بلا انطباعات أو بلا نسبة نقر',
  'rep.skippedReason.no_stored_record': 'لا سجل محفوظ يطابق هذا الرابط',
  'rep.skippedReason.other': 'سبب آخر',
  'rep.evidence': 'الدليل من المزوّد',
  'rep.clicks': 'النقرات',
  'rep.impressions': 'الانطباعات',
  'rep.ctr': 'نسبة النقر',
  'rep.position': 'الموضع',
  'rep.recommendation': 'ما العمل',
  'rep.limitation': 'حدود هذا الحكم',
  'rep.judgement.confirmed': 'حقيقة من البيانات',
  'rep.judgement.heuristic': 'حكم تقديري',
  'rep.severity.high': 'عالية',
  'rep.severity.medium': 'متوسطة',
  'rep.severity.low': 'منخفضة',
  'rep.type.low_ctr_high_impressions': 'انطباعات عالية ونسبة نقر منخفضة',
  'rep.type.striking_distance': 'على مسافة النتائج (الصفحة الثانية)',
  'rep.type.no_clicks_with_impressions': 'انطباعات بلا نقرات',
  'rep.type.missing_title': 'عنوان ناقص',
  'rep.type.missing_description': 'وصف ميتا ناقص',
  'rep.type.noindex_with_impressions': 'noindex مع انطباعات',
  'rep.type.query_cannibalisation': 'تنازع الاستعلامات',
  'rep.type.other': 'قاعدة أخرى',
  'rep.gapTitle': 'قاعدة واحدة غير متاحة من هذه اللوحة',
  'rep.gapBody':
    'دالة buildOpportunities() تنفّذ تنازع الاستعلامات عند البُعد "queryPage". نقطة GET /api/v1/integrations/opportunities لا تمرّر هذا البُعد — تحوّل كل ما ليس "page" إلى تقرير استعلامات — فالقاعدة موجودة في المحرّك ولا يمكن طلبها. المطلوب تغيير في الخادم: قبول dimension=querypage وتمرير "queryPage" إلى الدالة. هذا القسم لا يزوّرها.',
  'rep.gapEndpoint': 'ناقص: dimension=querypage في GET /api/v1/integrations/opportunities',
  'rep.joinNote':
    'قواعد العنوان والوصف الناقصين و noindex تقارن السجل المحفوظ بالرابط الذي يبلّغ به المزوّد. السجل الذي حقل url فيه نسبي (مثل "/about/") لا يطابق رابط Search Console المطلق، فيُبلَّغ عن الصف كمتجاوَز بدل التخمين.',

  'gh.title': 'تطبيق GitHub',
  'gh.subtitle':
    'تطبيق على مستوى المستودع يقترح تعديلات بيانات SEO كطلب سحب. كل قيمة في هذه الشاشة من GET /api/v1/github/installations؛ وحين لا يكون التطبيق مُعدًّا يقول الخادم ذلك وتعرض الشاشة الإعداد المطلوب بالضبط.',
  'gh.configured': 'مُعدّ على هذا الخادم',
  'gh.notConfigured': 'غير مُعدّ على هذا الخادم',
  'gh.notConfiguredBody':
    'التطبيق ميزة معطّلة لا مكسورة: الخادم يعمل، والـ webhook يرفض كل تسليم، ولا شاشة تدّعي اتصالًا.',
  'gh.setupTitle': 'ما يحتاجه هذا الخادم قبل أن يعمل أي شيء هنا',
  'gh.setupEnv': 'متغيرات البيئة (docs/EXTERNAL-CREDENTIALS.md §1.1) — أسماء فقط، ولا قيم أبدًا',
  'gh.setupPerms': 'صلاحيات التطبيق التي يطلبها هذا الكود (أقل صلاحية)',
  'gh.setupEvents': 'أحداث الـ webhook',
  'gh.setupWebhook': 'نقطة الـ webhook',
  'gh.setupKeyNote':
    'المفتاح الخاص يبقى خارج المستودع: .gitignore يرفض *.pem و *.p8 و github-app.private-key، والفحص يرفض أي كتلة PEM داخل الشجرة.',
  'gh.installations': 'التثبيتات التي طالبت بها مؤسستك',
  'gh.installationsEmpty':
    'لا يوجد تثبيت مُطالَب به بعد. التثبيت يوجد فقط بعد أن يسلّم GitHub حدث installation إلى هذا الخادم عبر https.',
  'gh.pending': '{count} حدث تثبيت غير مُطالَب به في الانتظار. المطالبة تربط واحدًا بمؤسستك.',
  'gh.storage': 'مشغّل التخزين',
  'gh.account': 'الحساب',
  'gh.selection': 'وصول المستودعات',
  'gh.repos': 'المستودعات',
  'gh.reposNone': 'اعرض قائمة الصلاحيات الحيّة',
  'gh.reposNote': 'القائمة تُسأل من GitHub في كل نداء ولا تُقرأ من ذاكرة مؤقتة، فالمستودع المُزال من التثبيت يختفي فورًا.',
  'gh.suspended': 'موقوف',
  'gh.claimTitle': 'طالب بتثبيت',
  'gh.claimBody':
    'الـ webhook ينشئ السجل بلا مؤسسة، لأنه لا يحمل سياق مستأجر. المطالبة تربطه، ومؤسسة ثانية تحصل على تعارض.',
  'gh.claimId': 'معرّف التثبيت',
  'gh.claimOrg': 'المؤسسة',
  'gh.claimAction': 'طالب',
  'gh.prTitle': 'افتح طلب سحب SEO',
  'gh.prBody':
    'سير العمل يحلّل المستودع بالمحلّل الحالي ثم يفتح طلب سحب واحدًا على فرع جديد. لا يكتب أبدًا على الفرع الافتراضي أو فرع محمي.',
  'gh.repo': 'المستودع (owner/name)',
  'gh.keyphrase': 'العبارة المفتاحية',
  'gh.prAction': 'افتح طلب السحب',
  'gh.prBlocked': 'اختر مستودعاً أولًا — سير العمل يحتاج مستودعاً يمنحه التثبيت.',
  'gh.prResultOpened': 'تم فتح طلب السحب',
  'gh.prResultUnchanged': 'لا شيء يحتاج تغييرًا — لا فرع ولا التزام',
  'gh.prResultRefused': 'رُفض قبل أي كتابة',
  'gh.prUrl': 'طلب السحب',
  'gh.branch': 'الفرع',
  'gh.files': 'ملفات المقترح',
  'gh.tokenNote': 'لا تُعيد هذه النقاط أي رمز تثبيت أو JWT أو مفتاح خاص؛ المتصفح لا يحمل أيًا منها.',
  'gh.needsPermission': 'هذا الإجراء يحتاج صلاحية apply.run.',
  'gh.created': 'تاريخ التسجيل',
  'gh.claimed': 'مُطالَب به من مؤسسة',
  'gh.yes': 'نعم',
  'gh.no': 'لا',

  'goog.title': 'Google',
  'goog.subtitle':
    'أداء Search Console والسؤالان المختلفان اللذان يجيب عنهما Google: تشغيل Lighthouse في مركز بيانات (المختبر) والمئين الخامس والسبعون لمستخدمي Chrome الحقيقيين (الميدان). لا يُدمجان في درجة واحدة أبدًا.',
  'goog.gscTitle': 'Search Console',
  'goog.gscConfigured': 'حساب الخدمة والخاصية صالحان',
  'goog.gscMissing': 'Search Console يجيب needs_credentials لهذا الموقع',
  'goog.properties': 'الخصائص التي يقرأها حساب الخدمة',
  'goog.propertiesAction': 'اطلب قائمة الخصائص من Google',
  'goog.property': 'الخاصية',
  'goog.setProperty': 'استخدم هذه الخاصية',
  'goog.propertySaved': 'حُفظت الخاصية لهذا الموقع',
  'goog.propertyNeedsPermission': 'حفظ الخاصية يحتاج صلاحية website.manage.',
  'goog.reportTitle': 'تقرير الأداء',
  'goog.reportBody':
    'نداء searchAnalytics.query واحد لكل بُعد. الخاصية التي لا صفوف لها في المدى تُعيد قائمة فارغة — وهذا قياس، لا مفتاح ناقص.',
  'goog.labTitle': 'PageSpeed Insights (المختبر)',
  'goog.fieldTitle': 'Chrome UX Report (الميدان)',
  'goog.labBody': 'تشغيل Lighthouse واحد لرابط واحد. بيئة Google المخبرية، لا أجهزة مستخدميك.',
  'goog.fieldBody': 'المئين الخامس والسبعون لمستخدمي Chrome الحقيقيين في مجموعة CrUX. بيانات الميدان تغيب للروابط قليلة الزيارات.',
  'goog.noFieldData': 'لا توجد بيانات ميدان من CrUX لهذا الهدف. هذا «مجهول» وليس صفرًا أبدًا.',
  'goog.strategy': 'الاستراتيجية',
  'goog.mobile': 'الجوال',
  'goog.desktop': 'سطح المكتب',
  'goog.scope': 'النطاق',
  'goog.scopePage': 'هذا الرابط',
  'goog.scopeOrigin': 'الأصل كاملًا',
  'goog.runAction': 'شغّل',
  'goog.labMetrics': 'مقاييس المختبر',
  'goog.fieldMetrics': 'مقاييس الميدان (p75)',
  'goog.missingMetrics': 'مقاييس لم ينتجها التشغيل',
  'goog.scores': 'درجات الفئات',
  'goog.performance': 'الأداء',
  'goog.seo': 'SEO',
  'goog.accessibility': 'إمكانية الوصول',
  'goog.bestPractices': 'أفضل الممارسات',
  'goog.collected': 'فترة الجمع',
  'goog.rating.good': 'جيد',
  'goog.rating.needs-improvement': 'يحتاج تحسينًا',
  'goog.rating.poor': 'ضعيف',
  'goog.rating.unknown': 'مجهول',
  'goog.configTitle': 'أين يُعدّ هذا',
  'goog.configGsc': 'Search Console: YOUST_GSC_SERVICE_ACCOUNT (أو GOOGLE_APPLICATION_CREDENTIALS)، إضافةً إلى الخاصية نفسها.',
  'goog.configPsi': 'PageSpeed و CrUX: YOUST_PSI_API_KEY (و PSI_API_KEY و GOOGLE_API_KEY بدائل مقبولة).',
  'goog.configProperty':
    'الخاصية لا تُخمَّن. اخترها أعلاه، أو استخدم POST /api/v1/integrations/search-console/property؛ وقبل ذلك تكون الإجابة needs_credentials مع missing ["gsc_property"].',
  'goog.vaultNote':
    'بيانات الاعتماد لكل موقع مشفّرة بـ YOUST_INTEGRATIONS_KEY. بدونها تُستخدم بيانات بيئة العملية فقط، ويرفض الخزان تخزين سرّ غير مشفّر.',

  'in.title': 'IndexNow',
  'in.subtitle':
    'قناة إشعار إلى Bing و Yandex و Seznam و Naver. نجاح الإرسال يعني أن قائمة الروابط قُبلت — ولا يعني أبدًا أن الصفحة مُفهرسة.',
  'in.keyTitle': 'حالة المفتاح',
  'in.keyBody': 'المفتاح مفيد فقط إذا خدمه الموقع على /<key>.txt ويحتوي المفتاح نفسه بالضبط. توليده هنا لا ينشره.',
  'in.host': 'المضيف',
  'in.keyLocation': 'موقع ملف المفتاح',
  'in.keyLength': 'طول المفتاح',
  'in.endpoint': 'نقطة الإرسال',
  'in.generate': 'ولّد مفتاحًا',
  'in.generateNote':
    'تخزين المفتاح يحتاج YOUST_INTEGRATIONS_KEY. بدونها يرفض الخادم بـ ENOKEY بدل كتابة سرّ بصيغة مقروءة — ويُعرض الرفض كما هو.',
  'in.verify': 'افحص ملف المفتاح المخدوم',
  'in.verifyNote': 'يجلب <keyLocation> ويقارن محتواه بالمفتاح المُعدّ.',
  'in.submitTitle': 'أرسل روابط',
  'in.submitBody': 'رابط واحد في كل سطر. كل رابط يجب أن ينتمي إلى المضيف المُعدّ؛ والخادم يرفض القائمة بدل إسقاط العناصر غير المطابقة.',
  'in.urls': 'الروابط',
  'in.submit': 'أرسل',
  'in.accepted': 'قبِلها IndexNow',
  'in.httpStatus': 'حالة المزوّد',
  'in.keyValidationPending': 'التحقق من المفتاح ما زال معلّقًا عند المزوّد (202)',
  'in.urlCount': 'الروابط المُرسلة',
  'in.auditTitle': 'سجل الإرسال',
  'in.auditBody':
    'مدخل لكل سلسلة محاولات إرسال: الحالة، المضيف، موقع المفتاح، عدد الروابط، حالة HTTP، المحاولات. ولا يُسجَّل أي جزء من المفتاح.',
  'in.auditSessionOnly':
    'هذه المداخل من جلسة هذا المتصفح. لا توجد نقطة نهاية تعرض سجلًا محفوظًا — وهذا نقص لا ذاكرة مؤقتة: العميل يحتفظ بالسجل في الذاكرة لكل طلب.',
  'in.auditGap': 'ناقص: GET /api/v1/integrations/indexnow/audit',
  'in.notIndexed':
    'نجاح الإرسال لا يعني أن الرابط مُفهرس. IndexNow قناة إشعار: محرك البحث ما زال يزحف ويقيّم ويقرّر. لا شيء في هذه الشاشة يُقرأ كأن «هذه الصفحة صارت مُفهرسة».',
  'in.googleNote':
    'Google لا يشارك في IndexNow. استخدم خرائط موقع Search Console لـ Google؛ وهذه القناة تغطي Bing و Yandex و Seznam و Naver.',
  'in.hostNote': 'يجب أن يتحقق محرك البحث من المضيف قبل أن يقبل IndexNow الإرسال. هذا التحقق خارجي ولا يمكن أتمتته من هنا.',
  'in.kvFileGapTitle': 'المفتاح المُولَّد هنا لا ينشره هذا الخادم',
  'in.kvFileGap':
    'POST /api/v1/integrations/indexnow/key يخزّن المفتاح مشفّرًا للإرسال، لكن المسار العام الذي يخدم /<key>.txt يقرأ فقط متغيّر البيئة YOUST_INDEXNOW_KEY (أو سجل settings لا تكتبه أي شاشة). فالمفتاح المُولَّد هنا صالح للإرسال وغير مخدوم، وبدون YOUST_INDEXNOW_KEY لا يُوجَّه المسار /<key>.txt أصلًا. على مالك الموقع نشر الملف.',
  'in.kvFileGapEndpoint': 'ناقص: GET /<key>.txt يجيب فقط عند ضبط YOUST_INDEXNOW_KEY',
  'in.empty': 'لم تُجرَّب أي عملية إرسال من هذه الجلسة.',
}

export function interpolate(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text
  return Object.entries(vars).reduce((out, [name, value]) => out.split('{' + name + '}').join(String(value)), text)
}

/** The dictionary for the active language, plus a `c(key, vars)` translator. */
export function useCopy() {
  const { lang } = useI18n()
  const c = useCallback(
    (key: CopyKey, vars?: Record<string, string | number>) => interpolate((lang === 'ar' ? ar : en)[key], vars),
    [lang]
  )
  return { lang, c }
}

export const copy = { en, ar }
