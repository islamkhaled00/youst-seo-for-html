/* RankMadar — embedded editor.
 *
 * Plain browser JavaScript: no framework, no build step, no CDN, no inline handlers and no inline
 * style attributes (the page is served under a strict CSP). Every number this screen shows comes
 * from the authenticated API — the browser never scores anything itself.
 *
 * Layout: a top bar that stays with the page (page picker, save state, revision history, language),
 * a fields column, and an aside with the score indicators, the per-keyphrase results, the grouped
 * assessments and the desktop/mobile search previews. Switching pages happens inside the editor.
 */
(function () {
  'use strict';

  var root = document.getElementById('rankmadar-editor');
  if (!root) return;
  var API = (root.getAttribute('data-api') || '/api/v1').replace(/\/$/, '');

  /* ------------------------------------------------------------------ theme
   * The dashboard's mechanism, not an editor palette: `html.light` / `html.dark`, resolved from the
   * same `vite-ui-theme` cookie and `prefers-color-scheme`. `editor.css` carries the dashboard's own
   * token values for both themes, so the editor and the dashboard cannot drift apart.
   */
  var THEME_COOKIE = 'vite-ui-theme';
  function readThemeCookie() {
    var parts = String(document.cookie || '').split(';');
    for (var i = 0; i < parts.length; i++) {
      var kv = parts[i].split('=');
      if (kv[0].trim() === THEME_COOKIE) return decodeURIComponent((kv.slice(1).join('=') || '').trim());
    }
    return null;
  }
  function writeThemeCookie(mode) {
    try {
      document.cookie = THEME_COOKIE + '=' + encodeURIComponent(mode) + '; path=/; max-age=' + (60 * 60 * 24 * 365) + '; samesite=lax';
    } catch (e) { /* a cookie-less context still gets a working toggle for this page */ }
  }
  var THEME_MODE = (function () { var c = readThemeCookie(); return c === 'dark' || c === 'light' ? c : 'system'; })();
  function prefersDark() { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); }
  function applyTheme(mode) {
    if (mode === 'light' || mode === 'dark' || mode === 'system') THEME_MODE = mode;
    var resolved = THEME_MODE === 'system' ? (prefersDark() ? 'dark' : 'light') : THEME_MODE;
    var el = document.documentElement;
    el.classList.remove('light', 'dark');
    el.classList.add(resolved);
    return resolved;
  }
  applyTheme();
  if (window.matchMedia) {
    try {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
        if (THEME_MODE === 'system') applyTheme();
      });
    } catch (e) { /* an older MediaQueryList has no addEventListener; the toggle still works */ }
  }


  /* The engine's own thresholds, read out of the Rust assessment so the counters describe the same
   * limits the score uses. They are DISPLAY limits only: nothing here changes a score.
   *   title:       width > 600px or chars > 65   -> may be truncated   (content.rs title_assess)
   *   description: chars < 70, width > 960 or chars > 160            (content.rs description_assess)
   * The pixel model is the nominal per-character estimate the engine uses: 6.6px for an Arabic-block
   * character (U+0600–U+06FF), 7.2px otherwise (`width_px` in content.rs, mirrored by
   * `estimateTitleWidth` in packages/rankmadar-core/src/engine/html.js). */
  var LIMITS = { titleChars: 65, titlePx: 600, descChars: 160, descMinChars: 70, descPx: 960 };
  var AR_PX = 6.6, LATIN_PX = 7.2;

  var I18N = {
    ar: {
      brand: 'RankMadar', loading: 'جارٍ التحميل…',
      login: 'تسجيل الدخول', email: 'البريد الإلكتروني', password: 'كلمة المرور', signIn: 'دخول',
      needLogin: 'سجّل الدخول للمتابعة إلى المحرّر.', mfa: 'هذا الحساب يحتاج العامل الثاني — أكمل الدخول من لوحة الإدارة.',
      choosePage: 'اختيار الصفحة', site: 'الموقع', searchPages: 'ابحث في الصفحات',
      searchPagesPlaceholder: 'ابحث بالعنوان أو الرابط…', close: 'إغلاق', noMatchPages: 'لا نتائج مطابقة.',
      noSites: 'لا يوجد موقع متاح لهذا الحساب.', noPages: 'لا صفحات في هذا الموقع بعد.',
      pagesCount: 'صفحة', current: 'المفتوحة الآن',
      keyphrase: 'العبارة المفتاحية الأساسية', keyphraseHint: 'العبارة التي تريد ترتيب الصفحة عليها',
      extraKeyphrases: 'عبارات مفتاحية إضافية', extraKeyphrasesHint: 'لكل عبارة حقلها ومرادفاتها كرقائق قابلة للإضافة والحذف.',
      addKeyphrase: 'إضافة عبارة', removeKeyphrase: 'حذف العبارة', noExtra: 'لا عبارات إضافية بعد.',
      addSynonymPlaceholder: 'أضف مرادفًا واضغط Enter', add: 'إضافة',
      removeSynonym: 'إزالة المرادف', noSynonyms: 'لا مرادفات',
      title: 'عنوان SEO', slug: 'الرابط (slug)', description: 'وصف الميتا', content: 'المحتوى الذي يُحلَّل',
      contentHint: 'يُرسل للتحليل فقط ولا يُحفظ. السطور التي تبدأ بـ # أو ## تُرسَل إلى فحوص بنية الصفحة.',
      chars: 'حرفًا', px: 'بكسل', charsShort: 'حرف', words: 'كلمة',
      titleLimits: 'الحد: 65 حرفًا · 600 بكسل', descLimits: 'الموصى به: 70–160 حرفًا · 960 بكسل',
      widthApi: 'عرض من الـAPI', widthEstimate: 'عرض تقديري', overLimit: 'قد يُقتطع في النتائج',
      seoScore: 'SEO', readabilityScore: 'قابلية القراءة', score: 'الدرجة',
      unavailable: 'غير متاح', unavailableWhy: 'لا توجد فحوص قابلة للتقييم في هذه الفئة.',
      countedChecks: 'محتسبة', excludedChecks: 'غير محتسبة',
      measurements: 'قياسات التحليل', analysisFor: 'لغة التحليل',
      kpResults: 'نتائج العبارات المفتاحية', noKpResults: 'اكتب عبارة مفتاحية أو محتوى ليبدأ التحليل.',
      kpHits: 'تكرار', kpDensity: 'كثافة', kpLength: 'طول العبارة',
      inTitle: 'العنوان', inDescription: 'الوصف', inIntroduction: 'المقدمة', inHeadings: 'العناوين',
      inSlug: 'الرابط', inAlt: 'النص البديل', present: 'موجود', absent: 'غير موجود',
      assessments: 'نتائج التقييم', groupProblems: 'مشكلات', groupImprove: 'تحسينات',
      groupGood: 'نتائج جيدة', groupNa: 'لا ينطبق', refersTo: 'العبارة',
      noAssessments: 'لا نتيجة تقييم بعد — اكتب العبارة المفتاحية والمحتوى.',
      emptyGroup: 'لا شيء في هذه المجموعة.',
      preview: 'معاينة نتيجة البحث', desktop: 'سطح المكتب', mobile: 'الجوال', truncatedNote: 'سيُقتطع في النتائج',
      save: 'حفظ', saving: 'جارٍ الحفظ…', saved: 'محفوظ', savedRev: 'محفوظ · المراجعة v{v}',
      unsaved: 'تغييرات غير محفوظة', discard: 'تراجع عن التغييرات', lastSaved: 'آخر حفظ',
      notSavedYet: 'لم يُحفظ بعد', saveHint: 'Ctrl+Enter للحفظ',
      revs: 'تاريخ المراجعات', noRevs: 'لا مراجعات بعد.', rollback: 'استعادة',
      rollbackAsk: 'استعادة هذه المراجعة؟', rollbackExplain: 'الاستعادة لا تحذف التاريخ: تُنشئ مراجعة جديدة تحمل محتوى المراجعة المختارة، وتبقى المراجعة الحالية في القائمة.',
      rollbackDone: 'استُعيدت المراجعة في مراجعة جديدة', revisionNo: 'مراجعة', calendarNote: 'التواريخ بالتقويم الميلادي',
      confirm: 'تأكيد', cancel: 'إلغاء', conflict: 'عُدِّل السجل من مكان آخر. لم يُكتب شيء — راجع النص ثم أعد الحفظ.',
      reloadServer: 'تحميل النسخة المحفوظة', analysisFailed: 'تعذّر التحليل الآن.', network: 'تعذّر الاتصال بالخادم.',
      unauthorized: 'هذا الحساب لا يملك صلاحية تعديل بيانات هذه الصفحة.', forbidden: 'غير مصرَّح.',
      notFound: 'الصفحة غير موجودة في هذا الموقع.', veto: 'رفضت إضافة الإضافة هذا التعديل', empty: 'لا بيانات.',
      loginRequired: 'الجلسة منتهية — سجّل الدخول مرة أخرى.',
      pageTitle: 'تحرير بيانات SEO', analysisRunning: 'جارٍ التحليل…', analysisIdle: 'لا تحليل بعد.',
      settings: 'إعدادات الموقع العامة', siteName: 'اسم الموقع', baseUrl: 'الرابط الأساسي', sep: 'فاصل العنوان',
      defTitle: 'عنوان افتراضي', defDescription: 'وصف افتراضي', templates: 'قوالب حسب نوع المحتوى',
      previewResolved: 'المعاينة المحلولة', saveSettings: 'حفظ الإعدادات',
      settingsSaved: 'حُفظت الإعدادات', settingsError: 'تعذّر حفظ الإعدادات', readOnly: 'لا تملك صلاحية تعديل إعدادات الموقع.',
      varTitle: 'عنوان الصفحة', varSitename: 'اسم الموقع', varSep: 'الفاصل', varSlug: 'الرابط',
      varKeyphrase: 'العبارة المفتاحية', varExcerpt: 'مقتطف الوصف',
      discardAsk: 'لديك تغييرات غير محفوظة', discardExplain: 'الانتقال إلى صفحة أخرى سيتجاهل هذه التغييرات.',
      discardContinue: 'تجاهل والمتابعة', keepEditing: 'متابعة التحرير',
      stateGood: 'جيد', stateOk: 'مقبول', stateBad: 'سيء', stateMissing: 'مفقود', stateOverused: 'مكرر بإفراط',
      stateDuplicate: 'مكرر', stateEven: 'موزّعة', stateUneven: 'غير متوازنة', stateConcentrated: 'متركزة',
      stateNeedsSite: 'يحتاج بيانات الموقع', stateNotApplicable: 'لا ينطبق', stateUnsupported: 'غير مدعوم',
      stateUnavailable: 'غير متاحة', stateScored: 'محسوبة',
      assessTitle: 'عنوان SEO', assessDescription: 'وصف الميتا', assessContentLength: 'طول المحتوى',
      assessH1: 'عنوان H1', assessEmptyHeadings: 'عناوين فارغة', assessImages: 'الصور والنصوص البديلة',
      assessLinks: 'الروابط', assessReadability: 'قابلية القراءة', assessSiteWide: 'فحوص مستوى الموقع',
      assessDistribution: 'توزيع العبارة', assessKeyphrase: 'عبارة مفتاحية',
      contentH1: 'العنوان الرئيسي (H1)', contentH1Hint: 'يظهر للقارئ على الصفحة؛ منفصل عن عنوان SEO تمامًا.',
      contentBody: 'نصّ المحتوى المرئي', contentBodyHint: 'هيكل حقيقي: عناوين H2–H6، فقرات، قوائم، روابط، صور بنص بديل، جداول. يُرسل للتحليل بهيكله؛ الحفظ يعتمد على قدرة المصدر.',
      h1Missing: 'لا يوجد H1 في المستند — تحليل البنية سيعتبره مفقودًا.',
      rtToolbar: 'تنسيق النص', rtParagraph: 'فقرة', rtBold: 'عريض', rtItalic: 'مائل', rtUnderline: 'تحته خط',
      rtH2: 'عنوان H2', rtH3: 'عنوان H3', rtH4: 'عنوان H4', rtH5: 'عنوان H5', rtH6: 'عنوان H6',
      rtUl: 'قائمة نقطية', rtOl: 'قائمة مرقمة', rtLink: 'رابط', rtUnlink: 'إزالة الرابط', rtImage: 'صورة',
      rtTable: 'جدول', rtQuote: 'اقتباس', rtUndo: 'تراجع', rtRedo: 'إعادة', rtAlignStart: 'محاذاة البدء',
      rtAlignCenter: 'توسيط', rtAlignEnd: 'محاذاة النهاية', rtRtl: 'من اليمين إلى اليسار', rtLtr: 'من اليسار إلى اليمين',
      rtSource: 'وضع HTML', rtVisual: 'المحرّر المرئي', rtSourceHint: 'مصدر HTML آمن: الوسوم والسمات غير المسموح بها تُزال عند العودة للمحرّر.',
      rtModeVisual: 'مرئي', rtModeSource: 'HTML',
      rtParagraphs: 'فقرة', rtLinks: 'رابط', rtImages: 'صورة', rtAltMissing: 'بلا نص بديل', rtHeadings: 'عناوين',
      linkUrl: 'الرابط (URL)', linkText: 'نص الرابط', linkNewTab: 'فتح في تبويب جديد', linkInvalid: 'رابط غير صالح — استخدم http(s) أو بريدًا أو مسارًا نسبيًا.',
      imageUrl: 'رابط الصورة', imageAlt: 'النص البديل (alt)', imageAltRequired: 'النص البديل مطلوب لفحص الصور.', imageUpload: 'رفع صورة',
      imageUploadHint: 'الرفع متاح عبر خادم الإضافة عندما يكون المصدر ملف HTML قابلًا للكتابة.', tableRows: 'الصفوف', tableCols: 'الأعمدة',
      insert: 'إدراج', edit: 'تعديل',
      srcRecord: 'المصدر: سجل مخزَّن — المحتوى للقراءة فقط في هذا البناء.', srcRecordWhy: 'لا يوجد في هذا البناء مسار كتابة لمتن الصفحة: يُحفظ ما تملكه الواجهة (العنوان، الوصف، العبارات، العناوين) وتُحفظ مسودّة المحتوى في متصفحك.',
      srcStatic: 'المصدر: ملف HTML ثابت', srcStaticWritable: 'الحفظ يكتب منطقة المحتوى في الملف ويحتفظ بنسخة .bak.', srcStaticNoToken: 'القراءة متاحة، والكتابة تحتاج رمز خادم الإضافة الذي لم يمنحه هذا المضيف.',
      saveContent: 'حفظ المحتوى في الملف', savingContent: 'جارٍ كتابة الملف…', contentWritten: 'كُتب المحتوى في الملف',
      contentBackup: 'نسخة احتياطية', contentConflict: 'الملف تغيّر من مكان آخر منذ أن فُتح — لم يُكتب شيء. حمّل النسخة الحالية ثم أعد التطبيق.',
      metadataOnly: 'حُفظت البيانات الوصفية والهيكل فقط؛ متن الصفحة لم يُكتب',
      draftSaved: 'حُفظت المسودّة في هذا المتصفح', draftNotPublished: 'مسودّة · لم تُنشر', draftRestored: 'استُعيدت المسودّة غير المنشورة',
      draftPending: 'توجد مسودّة محلية لهذه الصفحة', draftRestore: 'استعادة المسودّة', draftDiscard: 'تجاهل المسودّة',
      draftAt: 'المسودّة من', exportPatch: 'تنزيل HTML', copyHtml: 'نسخ HTML', copied: 'نُسخ', saveDraft: 'حفظ مسودّة',
      reloadRegion: 'تحميل من الملف', reloadedRegion: 'حُمّلت منطقة الملف من جديد', notApplicable: 'لا ينطبق',
      shortcuts: 'اختصارات: Ctrl+Enter حفظ · Esc إغلاق · Ctrl+B/I/U تنسيق داخل المحتوى'
    },
    en: {
      brand: 'RankMadar', loading: 'Loading…',
      login: 'Sign in', email: 'Email', password: 'Password', signIn: 'Sign in',
      needLogin: 'Sign in to continue to the editor.', mfa: 'This account needs the second factor — finish signing in from your admin panel.',
      choosePage: 'Choose page', site: 'Website', searchPages: 'Search pages',
      searchPagesPlaceholder: 'Search by title or URL…', close: 'Close', noMatchPages: 'No matching pages.',
      noSites: 'No website is available to this account.', noPages: 'This website has no pages yet.',
      pagesCount: 'pages', current: 'Open now',
      keyphrase: 'Primary keyphrase', keyphraseHint: 'The phrase you want this page to rank for',
      extraKeyphrases: 'Additional keyphrases', extraKeyphrasesHint: 'Each phrase has its own field and synonym chips you can add and remove.',
      addKeyphrase: 'Add keyphrase', removeKeyphrase: 'Remove keyphrase', noExtra: 'No additional keyphrases yet.',
      addSynonymPlaceholder: 'Add a synonym and press Enter', add: 'Add',
      removeSynonym: 'Remove synonym', noSynonyms: 'No synonyms',
      title: 'SEO title', slug: 'Slug', description: 'Meta description', content: 'Content under analysis',
      contentHint: 'Sent for analysis only, never saved. Lines starting with # or ## are sent to the structure checks.',
      chars: 'characters', px: 'px', charsShort: 'chars', words: 'words',
      titleLimits: 'Limit: 65 characters · 600 px', descLimits: 'Recommended: 70–160 characters · 960 px',
      widthApi: 'width from the API', widthEstimate: 'estimated width', overLimit: 'may be truncated in results',
      seoScore: 'SEO', readabilityScore: 'Readability', score: 'Score',
      unavailable: 'Unavailable', unavailableWhy: 'No assessment in this category is scored.',
      countedChecks: 'counted', excludedChecks: 'excluded',
      measurements: 'Analysis measurements', analysisFor: 'Analysis language',
      kpResults: 'Keyphrase results', noKpResults: 'Add a keyphrase or content to start the analysis.',
      kpHits: 'hits', kpDensity: 'density', kpLength: 'Keyphrase length',
      inTitle: 'Title', inDescription: 'Description', inIntroduction: 'Introduction', inHeadings: 'Headings',
      inSlug: 'Slug', inAlt: 'Alt text', present: 'present', absent: 'absent',
      assessments: 'Assessment results', groupProblems: 'Problems', groupImprove: 'Improvements',
      groupGood: 'Good results', groupNa: 'Not applicable', refersTo: 'Keyphrase',
      noAssessments: 'No assessment yet — add a keyphrase and content.',
      emptyGroup: 'Nothing in this group.',
      preview: 'Search appearance', desktop: 'Desktop', mobile: 'Mobile', truncatedNote: 'truncated in results',
      save: 'Save', saving: 'Saving…', saved: 'Saved', savedRev: 'Saved · revision v{v}',
      unsaved: 'Unsaved changes', discard: 'Discard changes', lastSaved: 'Last saved',
      notSavedYet: 'Not saved yet', saveHint: 'Ctrl+Enter to save',
      revs: 'Revision history', noRevs: 'No revisions yet.', rollback: 'Restore',
      rollbackAsk: 'Restore this revision?', rollbackExplain: 'Restoring keeps the history: it creates a new revision holding the chosen content, and the current revision stays in the list.',
      rollbackDone: 'Revision restored as a new revision', revisionNo: 'Revision', calendarNote: 'Dates use the Gregorian calendar',
      confirm: 'Confirm', cancel: 'Cancel', conflict: 'The record changed elsewhere. Nothing was written — review your text and save again.',
      reloadServer: 'Load the saved version', analysisFailed: 'Analysis is unavailable right now.', network: 'Cannot reach the server.',
      unauthorized: 'This account may not edit this page.', forbidden: 'Forbidden.',
      notFound: 'That page is not in this website.', veto: 'A plugin rejected this change', empty: 'No data.',
      loginRequired: 'Session expired — sign in again.',
      pageTitle: 'Edit SEO metadata', analysisRunning: 'Analysing…', analysisIdle: 'No analysis yet.',
      settings: 'Global site settings', siteName: 'Site name', baseUrl: 'Base URL', sep: 'Title separator',
      defTitle: 'Default title', defDescription: 'Default description', templates: 'Per-content-type templates',
      previewResolved: 'Resolved preview', saveSettings: 'Save settings',
      settingsSaved: 'Settings saved', settingsError: 'Could not save the settings', readOnly: 'You cannot change this website’s settings.',
      varTitle: 'Page title', varSitename: 'Site name', varSep: 'Separator', varSlug: 'Slug',
      varKeyphrase: 'Keyphrase', varExcerpt: 'Description excerpt',
      discardAsk: 'You have unsaved changes', discardExplain: 'Opening another page discards these changes.',
      discardContinue: 'Discard and continue', keepEditing: 'Keep editing',
      stateGood: 'good', stateOk: 'ok', stateBad: 'bad', stateMissing: 'missing', stateOverused: 'overused',
      stateDuplicate: 'duplicate', stateEven: 'well distributed', stateUneven: 'uneven', stateConcentrated: 'concentrated',
      stateNeedsSite: 'needs site data', stateNotApplicable: 'not applicable', stateUnsupported: 'unsupported',
      stateUnavailable: 'unavailable', stateScored: 'scored',
      assessTitle: 'SEO title', assessDescription: 'Meta description', assessContentLength: 'Content length',
      assessH1: 'H1 heading', assessEmptyHeadings: 'Empty headings', assessImages: 'Images and alt text',
      assessLinks: 'Links', assessReadability: 'Readability', assessSiteWide: 'Site-wide checks',
      assessDistribution: 'Keyphrase distribution', assessKeyphrase: 'Keyphrase',
      contentH1: 'Primary heading (H1)', contentH1Hint: 'What the reader sees on the page; separate from the SEO title.',
      contentBody: 'Visible content', contentBodyHint: 'Real structure: H2–H6 headings, paragraphs, lists, links, images with alt text, tables. Structure is what gets analysed; what can be saved depends on the source.',
      h1Missing: 'The document has no H1 — the structure check will report it missing.',
      rtToolbar: 'Text formatting', rtParagraph: 'Paragraph', rtBold: 'Bold', rtItalic: 'Italic', rtUnderline: 'Underline',
      rtH2: 'Heading H2', rtH3: 'Heading H3', rtH4: 'Heading H4', rtH5: 'Heading H5', rtH6: 'Heading H6',
      rtUl: 'Bulleted list', rtOl: 'Numbered list', rtLink: 'Link', rtUnlink: 'Remove link', rtImage: 'Image',
      rtTable: 'Table', rtQuote: 'Quote', rtUndo: 'Undo', rtRedo: 'Redo', rtAlignStart: 'Align start',
      rtAlignCenter: 'Centre', rtAlignEnd: 'Align end', rtRtl: 'Right to left', rtLtr: 'Left to right',
      rtSource: 'HTML source', rtVisual: 'Visual editor', rtSourceHint: 'Safe HTML source: disallowed tags and attributes are removed when you return to the editor.',
      rtModeVisual: 'Visual', rtModeSource: 'HTML',
      rtParagraphs: 'paragraphs', rtLinks: 'links', rtImages: 'images', rtAltMissing: 'missing alt', rtHeadings: 'headings',
      linkUrl: 'Link URL', linkText: 'Link text', linkNewTab: 'Open in a new tab', linkInvalid: 'Unsafe URL — use http(s), mailto:, tel: or a relative path.',
      imageUrl: 'Image URL', imageAlt: 'Alt text', imageAltRequired: 'Alt text is required for the image check.', imageUpload: 'Upload image',
      imageUploadHint: 'Upload is available through the plugin server when the source is a writable HTML file.', tableRows: 'Rows', tableCols: 'Columns',
      insert: 'Insert', edit: 'Edit',
      srcRecord: 'Source: stored record — the content body is read-only in this build.', srcRecordWhy: 'This build has no write path for the page body: what the interface can persist is saved (title, description, keyphrases, headings) and the content draft stays in your browser.',
      srcStatic: 'Source: static HTML file', srcStaticWritable: 'Saving writes the page’s content region to the file and keeps one .bak per file.', srcStaticNoToken: 'Reading works; writing needs the plugin server token, which this host did not provide.',
      saveContent: 'Write content to file', savingContent: 'Writing the file…', contentWritten: 'Content written to the file',
      contentBackup: 'backup', contentConflict: 'The file changed elsewhere since it was opened — nothing was written. Load the saved version and re-apply.',
      metadataOnly: 'Only metadata and structure were saved; the page body was not written',
      draftSaved: 'Draft saved in this browser', draftNotPublished: 'draft · not published', draftRestored: 'Unsaved draft restored',
      draftPending: 'A local draft exists for this page', draftRestore: 'Restore draft', draftDiscard: 'Discard draft',
      draftAt: 'Draft from', exportPatch: 'Download HTML', copyHtml: 'Copy HTML', copied: 'Copied', saveDraft: 'Save draft',
      reloadRegion: 'Load from the file', reloadedRegion: 'The file’s region was loaded again', notApplicable: 'not applicable',
      shortcuts: 'Shortcuts: Ctrl+Enter saves · Esc closes · Ctrl+B/I/U formats inside the content'
    }
  };

  /* Strings added by the three-region workspace. Kept beside I18N rather than inside it so the
   * existing translation table stays untouched; `t()` falls through to this table. */
  var EXTRA = {
    ar: {
      previewBtn: 'معاينة', theme: 'المظهر', themeLight: 'فاتح', themeDark: 'داكن', themeSystem: 'النظام',
      tabSeo: 'SEO', tabReadability: 'القراءة', tabImages: 'الصور', tabSchema: 'البنية', tabSocial: 'التواصل', tabAdvanced: 'متقدّم',
      pageTitleLabel: 'عنوان الصفحة', titlePlaceholder: 'عنوان SEO للصفحة',
      moreKeyphrases: 'عبارات مفتاحية إضافية ونتائجها',
      imagesTitle: 'صور هذه الصفحة', imagesLoading: 'جارٍ تحميل صور الصفحة…', imagesFailed: 'تعذّر تحميل صور الموقع.',
      imagesNone: 'لا صور في هذه الصفحة.', imagesNoneWhy: 'لم يعثر الفحص على وسم <img> في صفحة هذا الموقع.',
      imagesSiteTotal: 'إجمالي الموقع', imagesPage: 'هذه الصفحة', imagesWithProblems: 'بها مشكلات',
      imageAlt: 'النص البديل', imageTitle: 'العنوان (title)', imageCaption: 'التسمية (caption)',
      imageSize: 'الحجم', imageDims: 'الأبعاد', imageFormat: 'الصيغة', imageFindings: 'النتائج',
      imageNoFindings: 'لا مشكلات في هذه الصورة.', imageAltHint: 'التعديل يُطبَّق على مستند المحرر، ويُحفظ مع الصفحة عند الحفظ.',
      imageNotInDocument: 'هذه الصورة ليست في مستند المحرر.',
      imageOptimisePreview: 'معاينة التصغير', imageOptimiseApply: 'تطبيق الكتابة', imageApplyConfirm: 'تأكيد الكتابة',
      imageOptimise: 'تصغير', imageOptimiseNA: 'التصغير غير متاح على هذا الخادم', imageOptimiseNAWhy: 'لا مكتبة sharp على هذا الخادم، فلا إعادة ترميز.',
      imageNoFile: 'الملف غير موجود داخل جذر الموقع.', imageNoRoot: 'الموقع بلا جذر ملفات مسجَّل، فلا يمكن قراءة الصور.',
      imagePlanned: 'بعد التصغير', imageSaved: 'يوفّر', imageApplied: 'كُتب الملف', imageSelectHint: 'اختر صورة في المحرر للوصول إليها هنا.',
      schemaTitle: 'البنية المنظّمة', schemaNone: 'لا بنية منظّمة محفوظة لهذه الصفحة.', schemaType: 'النوع', schemaSource: 'المصدر', schemaStored: 'المخزَّن',
      socialTitle: 'معاينة نتيجة البحث', ogTitle: 'عنوان OG', ogDescription: 'وصف OG', ogImage: 'صورة OG', twTitle: 'عنوان Twitter', twDescription: 'وصف Twitter', twCard: 'بطاقة Twitter', noValue: 'غير مضبوط',
      canonical: 'الرابط الأساسي', robots: 'توجيهات الروبوت', hreflang: 'اللغات البديلة', technical: 'تفاصيل تقنية', technicalHint: 'أسماء المحرّك والدرجات الخام — لا تظهر في أي مكان آخر من الشاشة.',
      engineName: 'المحرّك', engineVersion: 'إصدار المحرّك', scoreSource: 'مصدر الدرجة', checksCounted: 'فحوص محتسبة', checksExcluded: 'فحوص مستبعدة', analysisLang: 'لغة التحليل',
      readTitle: 'قابلية القراءة', readNone: 'لا فحوص قراءة في هذا التحليل.',
      seoTitle: 'مشكلات SEO وتحسيناته', descTitle: 'وصف الميتا',
      scoreUnavailableWhy: 'لا توجد فحوص قابلة للتقييم في هذه الفئة.',
      reanalyse: 'إعادة التحليل'
    },
    en: {
      previewBtn: 'Preview', theme: 'Theme', themeLight: 'Light', themeDark: 'Dark', themeSystem: 'System',
      tabSeo: 'SEO', tabReadability: 'Readability', tabImages: 'Images', tabSchema: 'Schema', tabSocial: 'Social', tabAdvanced: 'Advanced',
      pageTitleLabel: 'Page title', titlePlaceholder: 'SEO title for this page',
      moreKeyphrases: 'Additional keyphrases and their results',
      imagesTitle: 'Images on this page', imagesLoading: 'Loading this page’s images…', imagesFailed: 'Could not load the website’s images.',
      imagesNone: 'No images on this page.', imagesNoneWhy: 'The audit found no <img> element in this website’s page.',
      imagesSiteTotal: 'Website total', imagesPage: 'This page', imagesWithProblems: 'with problems',
      imageAlt: 'Alt text', imageTitle: 'Title', imageCaption: 'Caption',
      imageSize: 'Size', imageDims: 'Dimensions', imageFormat: 'Format', imageFindings: 'Findings',
      imageNoFindings: 'No problem found in this image.', imageAltHint: 'The edit applies to the editor’s document and is saved with the page.',
      imageNotInDocument: 'That image is not in the editor’s document.',
      imageOptimisePreview: 'Preview optimisation', imageOptimiseApply: 'Write the file', imageApplyConfirm: 'Confirm write',
      imageOptimise: 'Optimise', imageOptimiseNA: 'Optimisation is unavailable on this server', imageOptimiseNAWhy: 'sharp is not installed, so nothing can be re-encoded here.',
      imageNoFile: 'The file is not inside the website root.', imageNoRoot: 'This website has no registered filesystem root, so images cannot be read.',
      imagePlanned: 'after optimisation', imageSaved: 'saves', imageApplied: 'file written', imageSelectHint: 'Select an image in the editor to jump to it here.',
      schemaTitle: 'Structured data', schemaNone: 'No structured data is stored for this page.', schemaType: 'Type', schemaSource: 'Source', schemaStored: 'stored',
      socialTitle: 'Search appearance', ogTitle: 'OG title', ogDescription: 'OG description', ogImage: 'OG image', twTitle: 'Twitter title', twDescription: 'Twitter description', twCard: 'Twitter card', noValue: 'not set',
      canonical: 'Canonical', robots: 'Robots', hreflang: 'Hreflang', technical: 'Technical details', technicalHint: 'Engine names and raw scores — they appear nowhere else on this screen.',
      engineName: 'Engine', engineVersion: 'Engine version', scoreSource: 'Score source', checksCounted: 'counted checks', checksExcluded: 'excluded checks', analysisLang: 'Analysis language',
      readTitle: 'Readability', readNone: 'This analysis has no readability check.',
      seoTitle: 'SEO problems and improvements', descTitle: 'Meta description',
      scoreUnavailableWhy: 'No assessment in this category is scored.',
      reanalyse: 'Re-analyse'
    }
  };

  var KP_FIELDS = ['inTitle', 'inDescription', 'inIntroduction', 'inHeadings', 'inSlug', 'inAlt'];
  var ASSESS_NAMES = {
    title: 'assessTitle', description: 'assessDescription', contentLength: 'assessContentLength',
    h1: 'assessH1', emptyHeadings: 'assessEmptyHeadings', images: 'assessImages', links: 'assessLinks',
    readability: 'assessReadability', siteWideChecks: 'assessSiteWide',
    keyphraseDistribution: 'assessDistribution', keyphrase: 'assessKeyphrase'
  };
  var STATE_NAMES = {
    good: 'stateGood', ok: 'stateOk', bad: 'stateBad', missing: 'stateMissing', overused: 'stateOverused',
    duplicate: 'stateDuplicate', even: 'stateEven', uneven: 'stateUneven', concentrated: 'stateConcentrated',
    needs_site: 'stateNeedsSite', not_applicable: 'stateNotApplicable', unsupported: 'stateUnsupported'
  };

  var state = {
    lang: root.getAttribute('data-lang') === 'en' ? 'en' : 'ar',
    csrf: '', user: null, sites: [], site: null, pages: [], pagesLoadedFor: null, pageId: null, record: null,
    fields: { keyphrase: '', title: '', slug: '', description: '', h1: '' }, content: '', extraKeyphrases: [],
    // The content document: `contentHtml` is the canonical markup, `doc` its extracted structure and
    // `content` the plain projection the analysis engine reads. They are derived, never hand-edited
    // in three places — `captureDoc()` is the only writer.
    contentHtml: '', contentBaseHtml: '', doc: null, editMode: 'visual', docDir: 'rtl',
    source: null, baseRegion: null, savingContent: false, contentNotice: '', contentConflict: false,
    draft: null, draftPending: null,
    analysis: null, analysisSeq: 0, analysisTimer: null, analysisInFlight: null,
    dirty: false, saving: false, revs: [], error: '', notice: '', conflict: false,
    pickerOpen: false, pickerQuery: '',
    settings: null, settingsDraft: null, settingsOpen: false, settingsDirty: false, settingsSaving: false,
    settingsError: '', settingsNotice: '', settingsPreview: null, previewTimer: null, focusVar: null,
    tab: 'seo', images: null, imagesSeq: 0, pendingImage: null,
    modal: null, modalReturnFocus: null
  };

  /* ------------------------------------------------------------------ helpers */

  function t(k) {
    var lang = I18N[state.lang] || I18N.en;
    if (lang[k]) return lang[k];
    var more = EXTRA[state.lang] || EXTRA.en;
    return (more && more[k]) || I18N.en[k] || (EXTRA.en[k]) || k;
  }
  function tv(k, vars) {
    var s = t(k);
    if (vars) Object.keys(vars).forEach(function (name) { s = s.replace('{' + name + '}', String(vars[name])); });
    return s;
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
  function ratingOf(rating) {
    return rating === 'good' || rating === 'ok' || rating === 'bad' || rating === 'unavailable' ? rating : 'none';
  }
  function stateLabel(code) { return STATE_NAMES[code] ? t(STATE_NAMES[code]) : String(code == null ? '' : code); }
  function assessName(id) {
    var base = String(id || '');
    if (base.indexOf('keyphrase:') === 0) return t('assessKeyphrase');
    return ASSESS_NAMES[base] ? t(ASSESS_NAMES[base]) : base;
  }

  /** Gregorian dates in both languages: an Arabic interface must not silently switch to Hijri. */
  function fmtDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    try {
      return new Intl.DateTimeFormat(state.lang === 'ar' ? 'ar-EG' : 'en-GB', {
        calendar: 'gregory', numberingSystem: 'latn', dateStyle: 'medium', timeStyle: 'short'
      }).format(d);
    } catch (e) {
      return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    }
  }

  /** The engine's nominal width estimate (`width_px` in content.rs / estimateTitleWidth in html.js). */
  function widthPx(text) {
    var total = 0;
    var s = String(text == null ? '' : text);
    for (var i = 0; i < s.length; i++) {
      var cp = s.charCodeAt(i);
      total += cp >= 0x0600 && cp <= 0x06ff ? AR_PX : LATIN_PX;
    }
    return Math.round(total);
  }

  /** Cut a string at `maxPx` with an ellipsis, so a preview shows what the result would truncate. */
  function fitPx(text, maxPx) {
    var s = String(text == null ? '' : text), total = 0, out = '';
    for (var i = 0; i < s.length; i++) {
      var cp = s.charCodeAt(i);
      total += cp >= 0x0600 && cp <= 0x06ff ? AR_PX : LATIN_PX;
      if (total > maxPx) return { text: out + '…', cut: true };
      out += s[i];
    }
    return { text: out, cut: false };
  }

  /* ------------------------------------------------------------------ content document
   * One document, four projections, all derived from the same markup by `documentOf()`:
   *
   *   html      the canonical markup the editor holds (and what a writable file region stores)
   *   headings  `[{level, text}]` in document order — the stored shape the record accepts on PUT
   *   lines     `'# H1'`, `'## H2'` … — the shape the analysis route's `headings` accepts
   *   text      one line per block — what the engine tokenises for words/sentences/paragraphs
   *
   * The structure is NOT flattened before it is sent: the headings, the link anchors (each with its
   * host, so `link_assess` can count internal vs external) and the image alt texts travel as their
   * own arrays. `text` exists because the tokenizer reads it — it is an extra projection, never a
   * replacement for the three structural ones.
   */

  /** Tags the editor may keep. Everything else is unwrapped (children kept) or dropped. */
  var RT_TAGS = {
    p: 1, br: 1, h1: 1, h2: 1, h3: 1, h4: 1, h5: 1, h6: 1, strong: 1, b: 1, em: 1, i: 1, u: 1, s: 1,
    sub: 1, sup: 1, code: 1, pre: 1, blockquote: 1, ul: 1, ol: 1, li: 1, a: 1, img: 1, table: 1,
    thead: 1, tbody: 1, tfoot: 1, tr: 1, th: 1, td: 1, caption: 1, figure: 1, figcaption: 1, hr: 1, div: 1, span: 1
  };
  /** Never kept, never unwrapped: their *content* is executable or chrome, not text. */
  var RT_DROP = {
    script: 1, style: 1, iframe: 1, frame: 1, frameset: 1, object: 1, embed: 1, applet: 1, form: 1,
    input: 1, button: 1, select: 1, textarea: 1, option: 1, svg: 1, math: 1, link: 1, meta: 1,
    base: 1, noscript: 1, template: 1, audio: 1, video: 1, source: 1, track: 1, canvas: 1, map: 1, area: 1
  };
  var RT_BLOCK = { p: 1, h1: 1, h2: 1, h3: 1, h4: 1, h5: 1, h6: 1, ul: 1, ol: 1, blockquote: 1, pre: 1, table: 1, figure: 1, hr: 1, div: 1 };

  /** A URL we are willing to write into page markup. Anything else becomes '' (the node is kept,
   *  the attribute is not) — no `javascript:`, no `data:`, no `vbscript:`. */
  function safeUrl(raw, forImage) {
    var u = String(raw == null ? '' : raw).replace(/[\u0000-\u001f\u007f]+/g, '').trim();
    if (!u) return '';
    if (/^[a-z][a-z0-9+.-]*:/i.test(u)) {
      if (/^https?:/i.test(u) || (!forImage && /^(mailto|tel):/i.test(u))) return u;
      return '';
    }
    if (forImage) return /^(\/|\.{1,2}\/)/.test(u) ? u : '';
    return /^(\/|#|\.{1,2}\/)/.test(u) ? u : '';
  }

  function rtDrop(el) { if (el.parentNode) el.parentNode.removeChild(el); }
  function rtUnwrap(el) {
    if (!el.parentNode) return;
    while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
    el.parentNode.removeChild(el);
  }

  /** Allowlist sanitizer. Paste, source mode and every load pass through here, so the editor can
   *  never hold markup the product is unwilling to write into a page. */
  function sanitizeHtml(html) {
    var box = document.createElement('div');
    box.innerHTML = String(html == null ? '' : html);
    var all = Array.prototype.slice.call(box.querySelectorAll('*'));
    all.forEach(function (el) {
      if (!el.parentNode) return;                                  // removed with an ancestor
      var tag = String(el.tagName || '').toLowerCase();
      if (RT_DROP[tag]) { rtDrop(el); return; }
      if (!RT_TAGS[tag]) { rtUnwrap(el); return; }
      if (tag === 'h1') {                                          // the H1 field owns level 1
        var h2 = document.createElement('h2');
        while (el.firstChild) h2.appendChild(el.firstChild);
        if (el.parentNode) el.parentNode.replaceChild(h2, el);
        el = h2;
      }
      Array.prototype.slice.call(el.attributes).forEach(function (attr) {
        var name = String(attr.name || '').toLowerCase();
        var value = attr.value;
        var keep = false;
        if (name === 'href' && tag === 'a') { value = safeUrl(value, false); keep = !!value; }
        else if (name === 'src' && tag === 'img') { value = safeUrl(value, true); keep = !!value; }
        else if (name === 'alt' || name === 'title' || name === 'scope' || name === 'loading') keep = true;
        else if (name === 'rel') { value = String(value).toLowerCase().replace(/[^a-z_\- ]/g, '').trim(); keep = !!value; }
        else if (name === 'target') keep = /^_(blank|self)$/.test(value);
        else if (name === 'colspan' || name === 'rowspan' || name === 'width' || name === 'height') keep = /^\d{1,3}$/.test(String(value).trim());
        else if (name === 'dir') keep = /^(rtl|ltr|auto)$/i.test(value);
        else if (name === 'style') {
          var m = /text-align\s*:\s*(left|center|right|start|end|justify)/i.exec(String(value));
          value = m ? 'text-align:' + m[1].toLowerCase() : '';
          keep = !!value;
        }
        if (keep) el.setAttribute(name, value); else el.removeAttribute(name);
      });
    });
    return box.innerHTML;
  }

  function textOf(el) {
    var s = String((el && el.textContent) || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    return s;
  }

  function hasBlockChild(el) {
    for (var i = 0; i < el.children.length; i++) {
      if (RT_BLOCK[String(el.children[i].tagName || '').toLowerCase()]) return true;
    }
    return false;
  }

  /**
   * Wrap every top-level node that is not a block in a paragraph, and turn a `<div>` that holds
   * only phrasing content into a `<p>`. The result is a document the toolbar, the source view and
   * the structure extractor all agree on. Nothing inside a block is touched, so the caret survives.
   */
  function blockify(html) {
    var box = document.createElement('div');
    box.innerHTML = String(html == null ? '' : html);
    var kids = Array.prototype.slice.call(box.childNodes);
    var out = document.createDocumentFragment();
    var inline = [];
    var flush = function () {
      if (!inline.length) return;
      var p = document.createElement('p');
      var hasText = false;
      inline.forEach(function (n) {
        if (n.nodeType === 3 && !String(n.textContent || '').trim()) return;
        if (n.nodeType === 1 || String(n.textContent || '').trim()) hasText = true;
        p.appendChild(n);
      });
      if (hasText || p.firstChild) out.appendChild(p);
      inline = [];
    };
    kids.forEach(function (node) {
      if (node.nodeType === 3) {
        if (String(node.textContent || '').trim()) { inline.push(node); }
        return;
      }
      if (node.nodeType !== 1) { rtDrop(node); return; }
      var tag = String(node.tagName || '').toLowerCase();
      if (tag === 'div' && !hasBlockChild(node)) {
        var p = document.createElement('p');
        while (node.firstChild) p.appendChild(node.firstChild);
        flush(); out.appendChild(p); return;
      }
      if (RT_BLOCK[tag]) { flush(); out.appendChild(node); return; }
      inline.push(node);                                          // span/a/strong/img/br at the top
    });
    flush();
    if (!out.childNodes.length) {
      var empty = document.createElement('p');
      empty.innerHTML = '<br>';
      out.appendChild(empty);
    }
    return out;
  }

  /** `main` + body markup → the document the whole screen works with. */
  function documentOf(h1, bodyHtml) {
    var body = blockify(sanitizeHtml(bodyHtml));
    var box = document.createElement('div');
    box.appendChild(body);

    var blocks = [];
    (function walk(node) {
      Array.prototype.forEach.call(node.childNodes, function (el) {
        if (el.nodeType !== 1) return;
        var tag = String(el.tagName || '').toLowerCase();
        if (/^h[1-6]$/.test(tag)) { blocks.push({ type: 'heading', level: Number(tag.charAt(1)), text: textOf(el) }); return; }
        if (tag === 'ul' || tag === 'ol') {
          Array.prototype.forEach.call(el.children, function (li) {
            if (String(li.tagName || '').toLowerCase() === 'li') blocks.push({ type: 'item', ordered: tag === 'ol', text: textOf(li) });
          });
          return;
        }
        if (tag === 'table') {
          // Cells are separate words, not one glued string: the text projection feeds the engine's
          // tokenizer, and "الخطالطاقةحقن" is not a word anyone wrote.
          var cells = Array.prototype.map.call(el.querySelectorAll('th,td'), function (c) { return textOf(c); })
            .filter(function (s) { return s; }).join(' · ');
          blocks.push({ type: 'table', text: cells });
          return;
        }
        if (tag === 'blockquote') { blocks.push({ type: 'quote', text: textOf(el) }); return; }
        if (tag === 'pre') { blocks.push({ type: 'pre', text: textOf(el) }); return; }
        if (tag === 'hr') { return; }
        if (tag === 'div' || tag === 'figure') {
          if (hasBlockChild(el)) { walk(el); return; }
          blocks.push({ type: 'paragraph', text: textOf(el) });
          return;
        }
        blocks.push({ type: 'paragraph', text: textOf(el) });
      });
    })(box);

    var main = String(h1 == null ? '' : h1).replace(/\s+/g, ' ').trim();
    var headings = [];
    if (main) headings.push({ level: 1, text: main });
    blocks.forEach(function (b) { if (b.type === 'heading') headings.push({ level: b.level, text: b.text }); });

    var links = Array.prototype.map.call(box.querySelectorAll('a[href]'), function (a) {
      var href = String(a.getAttribute('href') || '');
      var external = /^(https?:)?\/\//i.test(href);
      var host = '';
      if (external) {
        try { host = new URL(href, location.href).origin; } catch (e) { host = href.replace(/\/.*$/, ''); }
      } else {
        host = href.split('#')[0].split('?')[0] || '/';
      }
      return { href: href, text: textOf(a), external: external, host: host, rel: a.getAttribute('rel') || '' };
    });
    var images = Array.prototype.map.call(box.querySelectorAll('img'), function (img) {
      var alt = String(img.getAttribute('alt') == null ? '' : img.getAttribute('alt'));
      return { src: String(img.getAttribute('src') || ''), alt: alt.trim(), hasAlt: !!alt.trim() };
    });

    var lines = [main].concat(blocks.map(function (b) {
      if (b.type === 'heading') return new Array(b.level + 1).join('#') + ' ' + b.text;
      return b.text;
    })).filter(function (s) { return String(s || '').trim(); });
    var text = lines.join('\n');
    var words = text.split(/\s+/).filter(Boolean).length;

    return {
      html: box.innerHTML,
      blocks: blocks,
      headings: headings,
      headingLines: headings.map(function (h) { return new Array(h.level + 1).join('#') + ' ' + h.text; }),
      links: links,
      images: images,
      paragraphs: lines.length,
      words: words,
      chars: text.length,
      text: text
    };
  }

  /** Plain text (a stored record, a paste) → markup with one paragraph per non-empty line.
   *  `#`-prefixed lines become headings, clamped to H2: the H1 field owns level 1. */
  function textToHtml(text) {
    var out = String(text == null ? '' : text).split(/\r?\n/).map(function (line) {
      var raw = line.replace(/\u00a0/g, ' ').trim();
      if (!raw) return '';
      var m = /^(#{1,6})\s+(.+)$/.exec(raw);
      if (m) {
        var level = Math.max(2, Math.min(6, m[1].length));
        return '<h' + level + '>' + esc(m[2]) + '</h' + level + '>';
      }
      return '<p>' + esc(raw) + '</p>';
    }).filter(Boolean);
    return out.join('') || '<p><br></p>';
  }

  function pageUrl() {
    var rec = state.record || {};
    var site = state.sites.filter(function (s) { return s.id === state.site; })[0];
    var base = String((site && site.baseUrl) || 'https://site.local').replace(/\/$/, '');
    var slug = state.fields.slug || '';
    // While the slug is untouched the record's own URL is the truth (a home page is "/", not "/home").
    if (rec.url && (!slug || slug === rec.slug)) return base + (rec.url === '/' ? '/' : rec.url);
    var path = slug ? (slug.charAt(0) === '/' ? slug : '/' + slug) : (rec.url || '/');
    return base + path;
  }

  function currentSite() { return state.sites.filter(function (s) { return s.id === state.site; })[0] || null; }
  function currentPage() { return state.pages.filter(function (p) { return p.id === state.pageId; })[0] || null; }

  /* ------------------------------------------------------------------ API */

  function api(path, opts) {
    opts = opts || {};
    var headers = Object.assign({ accept: 'application/json' }, opts.headers || {});
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (state.csrf && (opts.method || 'GET') !== 'GET') headers['x-csrf-token'] = state.csrf;
    return fetch(API + path, {
      method: opts.method || 'GET',
      headers: headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal
    }).then(function (res) {
      var ct = res.headers.get('content-type') || '';
      return (ct.indexOf('json') >= 0 ? res.json().catch(function () { return null; }) : Promise.resolve(null)).then(function (json) {
        return { status: res.status, json: json, headers: res.headers };
      });
    });
  }

  /* ------------------------------------------------------------------ shell
   * Three regions, one workspace: a 56px header that stays with the page, the content surface
   * (title, always-visible rich-text toolbar, the body itself) at 2fr, and the inspector at 1fr
   * with the scores and the tab strip. Nothing here is a column of stacked cards.
   */

  var TABS = ['seo', 'readability', 'images', 'schema', 'social', 'advanced'];
  var TAB_LABEL = { seo: 'tabSeo', readability: 'tabReadability', images: 'tabImages', schema: 'tabSchema', social: 'tabSocial', advanced: 'tabAdvanced' };

  function assetBase() { return String(root.getAttribute('data-assets') || '/__rankmadar/editor').replace(/\/+$/, ''); }

  function render() {
    flushEditor();                                               // a full re-render must not eat typing
    if (!state.user) return renderLogin();
    root.innerHTML = ''
      + topBarHtml()
      + pickerHtml()
      + alertsHtml()
      + '<main class="ye-workspace" id="ye-fields" aria-labelledby="ye-fields-title">'
      + '<h2 class="ye-sr" id="ye-fields-title">' + esc(t('pageTitle')) + '</h2>'
      + docHtml()
      + inspectorHtml()
      + '</main>'
      + '<div class="ye-sr" aria-live="polite" data-el="announcer"></div>';
    if (state.pickerOpen) focusPicker();
    mountContentEditor();
    applyTab();
    updateAnalysisState();
  }

  function topBarHtml() {
    var site = currentSite();
    var page = currentPage();
    var label = site ? (site.name || site.id) : t('loading');
    var sub = page ? (page.url || page.title || page.id) : (state.pageId ? String(state.pageId).slice(0, 8) : '—');
    return '<header class="ye-top">'
      + '<a class="ye-brand" href="/admin" aria-label="' + esc(t('brand')) + '">'
      + '<span class="ye-logo-mark" role="img" aria-label="' + esc(t('brand')) + '"></span>'
      + '<span class="ye-brand-text"><b>' + esc(t('brand')) + '</b><small>by Eng. Islam Khaled</small></span>'
      + '</a>'
      + '<span class="ye-top-sep" aria-hidden="true"></span>'
      + '<button type="button" class="ye-picker-btn" data-action="toggle-picker" aria-expanded="' + (state.pickerOpen ? 'true' : 'false') + '" aria-controls="ye-picker">'
      + '<span class="ye-picker-btn-label">' + esc(label) + '</span>'
      + '<span class="ye-picker-btn-url">' + esc(sub) + '</span>'
      + '<span class="ye-caret" aria-hidden="true">▾</span>'
      + '<span class="ye-sr">' + esc(t('choosePage')) + '</span>'
      + '</button>'
      + '<span class="ye-grow"></span>'
      + '<span class="ye-meta" data-el="saved-at">' + esc(state.record && state.record.modifiedAt ? t('lastSaved') + ': ' + fmtDate(state.record.modifiedAt) : t('notSavedYet')) + '</span>'
      + saveStateHtml()
      + '<button type="button" class="ye-btn ye-small" data-action="show-preview">' + esc(t('previewBtn')) + '</button>'
      + '<button type="button" class="ye-btn ye-primary ye-small" data-action="save"' + (state.saving ? ' disabled' : '') + '>' + esc(state.saving ? t('saving') : t('save')) + '</button>'
      + '<button type="button" class="ye-btn ye-small ye-icon ye-ghost" data-action="open-revs" aria-label="' + esc(t('revs')) + '" title="' + esc(t('revs')) + '">⟲</button>'
      + '<button type="button" class="ye-btn ye-small ye-icon ye-ghost" data-action="theme" aria-label="' + esc(t('theme')) + '" title="' + esc(t('theme')) + '">◐</button>'
      + '<span class="ye-lang" role="group" aria-label="' + esc(t('brand')) + '">'
      + '  <button type="button" data-action="lang" data-lang="ar" aria-pressed="' + (state.lang === 'ar') + '">العربية</button>'
      + '  <button type="button" data-action="lang" data-lang="en" aria-pressed="' + (state.lang === 'en') + '">English</button>'
      + '</span>'
      + '</header>';
  }

  /* ------------------------------------------------------------------ content region */

  function docHtml() {
    var f = state.fields;
    var h1 = f.h1 || '';
    return '<section class="ye-doc" id="ye-doc" aria-label="' + esc(t('pageTitle')) + '">'
      + '<div class="ye-doc-head">'
      + '<div class="ye-doc-title">'
      + '<label class="ye-sr" for="ye-title">' + esc(t('title')) + '</label>'
      + '<input id="ye-title" class="ye-title-input" type="text" data-f="title" autocomplete="off" placeholder="' + esc(t('titlePlaceholder')) + '" value="' + esc(f.title) + '">'
      + '<div class="ye-meters" data-el="title-meters">' + titleMetersHtml() + '</div>'
      + '</div>'
      + '</div>'
      + '<div class="ye-doc-h1">'
      + '<label class="ye-sr" for="ye-h1" id="ye-content-label">' + esc(t('contentH1')) + '</label>'
      + '<input id="ye-h1" class="ye-h1-input" type="text" data-f="h1" autocomplete="off" placeholder="' + esc(t('contentH1')) + '" value="' + esc(h1) + '">'
      + '<p class="ye-hint ye-hint-block" data-el="h1-state" data-state="' + (h1.trim() ? 'ok' : 'missing') + '">'
      + esc(h1.trim() ? t('contentBody') + ' — ' + t('contentBodyHint') : t('h1Missing')) + '</p>'
      + '</div>'
      + contentFieldHtml()
      + '</section>';
  }

  /* ------------------------------------------------------------------ inspector region */

  function inspectorHtml() {
    return '<aside class="ye-inspect" id="ye-inspect" aria-label="' + esc(t('assessments')) + '">'
      + '<div class="ye-inspect-head">'
      + '<div class="ye-inspect-scores">' + scoresHtml()
      + '<span class="ye-grow"></span><span class="ye-status" data-el="analysis-state" data-state="' + (state.analysis ? 'ready' : 'idle') + '"></span></div>'
      + '<div class="ye-kp-primary">'
      + '<label class="ye-kp-label" for="ye-keyphrase">' + esc(t('keyphrase')) + '</label>'
      + '<input id="ye-keyphrase" class="ye-input" type="text" data-f="keyphrase" autocomplete="off" placeholder="' + esc(t('keyphraseHint')) + '" value="' + esc(state.fields.keyphrase) + '">'
      + '</div>'
      + '<details class="ye-disclosure ye-extra" data-el="extra-keyphrases" open>'
      + '<summary>' + esc(t('moreKeyphrases')) + '</summary>'
      + '<div class="ye-disclosure-body">'
      + '<div id="ye-kp-block">' + kpBlockHtml() + '</div>'
      + '<section id="ye-kpresults" aria-labelledby="ye-kpresults-title">' + kpResultsHtml() + '</section>'
      + '</div></details>'
      + '</div>'
      + '<div class="ye-inspect-tabs">' + tabsHtml() + '</div>'
      + '<div class="ye-panels" id="ye-panels">' + TABS.map(panelHtml).join('') + '</div>'
      + '</aside>';
  }

  function tabsHtml() {
    return '<div class="ye-tabs" role="tablist" aria-label="' + esc(t('assessments')) + '">'
      + TABS.map(function (key) {
        var active = state.tab === key;
        return '<button type="button" class="ye-tab" role="tab" data-tab="' + esc(key) + '" id="ye-tab-' + esc(key) + '"'
          + ' aria-controls="ye-panel-' + esc(key) + '" aria-selected="' + (active ? 'true' : 'false') + '"'
          + ' tabindex="' + (active ? '0' : '-1') + '">' + esc(t(TAB_LABEL[key])) + '</button>';
      }).join('')
      + '</div>';
  }

  /** Show one panel without re-rendering the shell: the analysis layer lives inside the SEO panel. */
  function applyTab() {
    TABS.forEach(function (key) {
      var panel = root.querySelector('#ye-panel-' + key);
      if (panel) {
        var on = key === state.tab;
        panel.classList.toggle('is-active', on);
        if (on) panel.removeAttribute('hidden'); else panel.setAttribute('hidden', '');
      }
      var tab = root.querySelector('#ye-tab-' + key);
      if (tab) {
        tab.setAttribute('aria-selected', key === state.tab ? 'true' : 'false');
        tab.setAttribute('tabindex', key === state.tab ? '0' : '-1');
      }
    });
    if (state.tab === 'images') loadImages(false);
  }

  function setTab(key) {
    if (TABS.indexOf(key) < 0 || state.tab === key) return;
    state.tab = key;
    applyTab();
  }

  function panelHtml(key) {
    var active = state.tab === key;
    return '<section class="ye-panel' + (active ? ' is-active' : '') + '" id="ye-panel-' + esc(key) + '" data-panel="' + esc(key) + '"'
      + ' role="tabpanel" aria-labelledby="ye-tab-' + esc(key) + '"' + (active ? '' : ' hidden') + '>'
      + panelBodyHtml(key)
      + '</section>';
  }

  function panelBodyHtml(key) {
    if (key === 'seo') return seoPanelHtml();
    if (key === 'readability') return readabilityPanelHtml();
    if (key === 'images') return imagesPanelHtml();
    if (key === 'schema') return schemaPanelHtml();
    if (key === 'social') return socialPanelHtml();
    return advancedPanelHtml();
  }

  function seoPanelHtml() {
    return '<div class="ye-field"><label for="ye-description">' + esc(t('descTitle')) + '</label>'
      + '<textarea id="ye-description" class="ye-textarea" data-f="description" rows="3">' + esc(state.fields.description) + '</textarea>'
      + '<div class="ye-meters" data-el="desc-meters">' + descMetersHtml() + '</div></div>'
      + '<div class="ye-panel-head"><h3>' + esc(t('seoTitle')) + '</h3><span class="ye-grow"></span>'
      + '<button type="button" class="ye-btn ye-small ye-ghost" data-action="reanalyze">' + esc(t('reanalyse')) + '</button></div>'
      // The legacy grouped list stays in the DOM for the acceptance hooks and is hidden the moment the
      // analysis layer mounts (#ye-actionable lands right after it, inside this panel).
      + '<section id="ye-assessments" aria-labelledby="ye-assessments-title" aria-hidden="true">' + assessmentsHtml() + '</section>';
  }

  function readabilityPanelHtml() {
    return '<div data-el="readability-body">' + readabilityBodyHtml() + '</div>';
  }

  function readabilityBodyHtml() {
    var a = state.analysis;
    var read = a && a.scores ? a.scores.readability : null;
    var checks = (a && a.checks && a.checks.readability) || [];
    return '<div class="ye-panel-head"><h3>' + esc(t('readTitle')) + '</h3><span class="ye-grow"></span>'
      + (read && num(read.score) != null ? '<span class="ye-pill" data-rating="' + esc(ratingOf(read.rating)) + '">' + esc(Math.round(read.score)) + '/100</span>' : '')
      + '</div>'
      + (checks.length
        ? '<ul class="ye-findings">' + checks.map(function (c) {
          return '<li class="ye-finding" data-read="' + esc(c.id) + '" data-state="' + esc(c.state || '') + '">'
            + '<span class="ye-pill" data-rating="' + esc(ratingOf(c.rating)) + '">' + esc(stateLabel(c.state || c.rating)) + '</span>'
            + '<div class="ye-finding-body"><div class="ye-finding-head"><strong>' + esc(assessName(c.id)) + '</strong>'
            + '<code class="ye-assess-id">' + esc(c.id) + '</code></div>'
            + (c.text ? '<p class="ye-finding-text">' + esc(c.text) + '</p>' : '')
            + '</div></li>';
        }).join('') + '</ul>'
        : '<p class="ye-empty">' + esc(t('readNone')) + '</p>');
  }

  function factsHtml(rows) {
    return '<dl class="ye-facts">' + rows.map(function (r) {
      var empty = r.value == null || r.value === '' || r.value === false;
      var value = empty ? t('noValue') : r.value;
      return '<div><dt>' + esc(r.label) + '</dt><dd' + (empty ? ' data-empty="1"' : '') + '>'
        + (r.code ? '<bdi class="ye-code" dir="ltr">' + esc(value) + '</bdi>' : esc(value)) + '</dd></div>';
    }).join('') + '</dl>';
  }

  function schemaPanelHtml() {
    var rec = state.record || {};
    var schema = rec.schema;
    var types = [];
    if (Array.isArray(schema)) types = schema.map(function (s) { return typeof s === 'string' ? s : (s && (s['@type'] || s.type)) || ''; }).filter(Boolean);
    else if (schema && typeof schema === 'object') types = [schema['@type'] || schema.type || ''].filter(Boolean);
    return '<div class="ye-panel-head"><h3>' + esc(t('schemaTitle')) + '</h3></div>'
      + (types.length
        ? '<ul class="ye-findings">' + types.map(function (ty) {
          return '<li class="ye-finding"><span class="ye-pill" data-rating="good">' + esc(t('schemaStored')) + '</span>'
            + '<div class="ye-finding-body"><div class="ye-finding-head"><strong>' + esc(ty) + '</strong></div>'
            + '<p class="ye-finding-detail">' + esc(t('schemaSource')) + ': ' + esc(rec.origin || '—') + '</p></div></li>';
        }).join('') + '</ul>'
        : '<p class="ye-empty">' + esc(t('schemaNone')) + '</p>');
  }

  function socialPanelHtml() {
    var rec = state.record || {};
    var og = rec.og || {};
    var tw = rec.twitter || {};
    return '<div class="ye-panel-head"><h3>' + esc(t('socialTitle')) + '</h3></div>'
      + '<div class="ye-previews" data-preview>' + previewCard('desktop') + previewCard('mobile') + '</div>'
      + '<div class="ye-panel-head ye-panel-head-gap"><h3>' + esc(t('ogTitle')) + '</h3></div>'
      + factsHtml([
        { label: t('ogTitle'), value: og.title || '' },
        { label: t('ogDescription'), value: og.description || '' },
        { label: t('ogImage'), value: og.image || '', code: true },
        { label: t('twTitle'), value: tw.title || '' },
        { label: t('twDescription'), value: tw.description || '' },
        { label: t('twCard'), value: tw.card || '', code: true }
      ]);
  }

  function advancedPanelHtml() {
    var rec = state.record || {};
    var hreflang = rec.hreflang;
    var langs = [];
    if (Array.isArray(hreflang)) langs = hreflang.map(function (h) { return typeof h === 'string' ? h : (h && (h.lang || h.hreflang)) || ''; }).filter(Boolean);
    else if (hreflang && typeof hreflang === 'object') langs = Object.keys(hreflang);
    return '<div class="ye-panel-head"><h3>' + esc(t('tabAdvanced')) + '</h3></div>'
      + '<div class="ye-field"><label for="ye-slug">' + esc(t('slug')) + '</label>'
      + '<input id="ye-slug" class="ye-input ye-code" type="text" data-f="slug" autocomplete="off" value="' + esc(state.fields.slug) + '"></div>'
      + factsHtml([
        { label: t('canonical'), value: rec.canonical || '', code: true },
        { label: t('robots'), value: rec.robots || '', code: true },
        { label: t('hreflang'), value: langs.join(', '), code: true }
      ])
      + '<details class="ye-disclosure" data-el="technical">'
      + '<summary>' + esc(t('technical')) + '</summary>'
      + '<div class="ye-disclosure-body" data-el="technical-body">' + technicalBodyHtml() + '</div>'
      + '</details>'
      + '<div class="ye-row ye-advanced-actions">'
      + '<button type="button" class="ye-btn ye-small" data-action="discard"' + (state.dirty ? '' : ' disabled') + '>' + esc(t('discard')) + '</button>'
      + '<span class="ye-counter">' + esc(t('saveHint')) + '</span>'
      + '</div>'
      + settingsCard();
  }

  /** The one place engine names and raw score provenance are allowed to appear. */
  function technicalBodyHtml() {
    var rec = state.record || {};
    var a = state.analysis;
    var seoSource = a && a.scores && a.scores.seo ? a.scores.seo.source : '';
    var readSource = a && a.scores && a.scores.readability ? a.scores.readability.source : '';
    var engine = (a && ((a.scoring && a.scoring.source) || seoSource)) || '';
    return '<p class="ye-hint ye-hint-block">' + esc(t('technicalHint')) + '</p>'
      + factsHtml([
        { label: t('engineName'), value: engine || '', code: true },
        { label: t('engineVersion'), value: rec.engineVersion || '', code: true },
        { label: t('scoreSource') + ' · SEO', value: seoSource || '', code: true },
        { label: t('scoreSource') + ' · ' + t('readabilityScore'), value: readSource || '', code: true },
        { label: t('analysisLang'), value: a ? ((a.analysisLanguage || '') + (a.languageSource ? ' · ' + a.languageSource : '')) : '', code: true }
      ]);
  }


  function saveStateHtml() {
    var revision = state.record && state.record.version != null ? state.record.version : null;
    var kind = state.saving ? 'saving' : (state.dirty ? 'dirty' : 'saved');
    var text = state.saving ? t('saving')
      : state.dirty ? t('unsaved')
        : revision != null ? tv('savedRev', { v: revision }) : t('notSavedYet');
    return '<span class="ye-save" data-el="save-state" data-state="' + kind + '">'
      + '<span class="ye-dot" aria-hidden="true"></span>' + esc(text) + '</span>';
  }

  function updateSaveState() {
    var node = root.querySelector('[data-el="save-state"]');
    if (node) node.outerHTML = saveStateHtml();
    var meta = root.querySelector('[data-el="saved-at"]');
    if (meta) {
      meta.textContent = state.record && state.record.modifiedAt
        ? t('lastSaved') + ': ' + fmtDate(state.record.modifiedAt) : t('notSavedYet');
    }
    var discardBtn = root.querySelector('[data-action="discard"]');
    if (discardBtn) discardBtn.disabled = !state.dirty;
  }

  function pickerHtml() {
    if (!state.pickerOpen) return '';
    var siteOpts = state.sites.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === state.site ? ' selected' : '') + '>' + esc(s.name || s.id) + '</option>';
    }).join('');
    return '<section class="ye-picker" id="ye-picker" aria-label="' + esc(t('choosePage')) + '">'
      + '<div class="ye-picker-head">'
      + '<div class="ye-field ye-field-tight"><label for="ye-picker-site">' + esc(t('site')) + '</label>'
      + '<select id="ye-picker-site" class="ye-input" data-picker="site">' + (siteOpts || '<option value="">—</option>') + '</select></div>'
      + '<div class="ye-field ye-field-tight ye-grow"><label for="ye-picker-q">' + esc(t('searchPages')) + '</label>'
      + '<input id="ye-picker-q" class="ye-input" type="search" data-picker="query" autocomplete="off" placeholder="' + esc(t('searchPagesPlaceholder')) + '" value="' + esc(state.pickerQuery) + '"></div>'
      + '<button type="button" class="ye-btn ye-small" data-action="close-picker">' + esc(t('close')) + '</button>'
      + '</div>'
      + '<ul class="ye-picker-list" data-el="picker-list">' + pickerItemsHtml(filterPages(state.pickerQuery)) + '</ul>'
      + '<p class="ye-counter">' + esc(state.pages.length) + ' ' + esc(t('pagesCount')) + '</p>'
      + '</section>';
  }

  function pickerItemsHtml(pages) {
    if (!pages.length) return '<li class="ye-empty">' + esc(state.pagesLoadedFor ? t('noMatchPages') : t('loading')) + '</li>';
    return pages.map(function (p) {
      var active = p.id === state.pageId;
      return '<li><button type="button" class="ye-picker-item" data-action="pick-page" data-page-id="' + esc(p.id) + '"'
        + (active ? ' aria-current="true"' : '') + '>'
        + '<span class="ye-picker-item-title">' + esc(p.title || p.url || p.id) + '</span>'
        + '<span class="ye-picker-item-url">' + esc(p.url || '') + '</span>'
        + (active ? '<span class="ye-picker-item-flag">' + esc(t('current')) + '</span>' : '')
        + '</button></li>';
    }).join('');
  }

  function filterPages(query) {
    var q = String(query || '').trim().toLowerCase();
    return state.pages.filter(function (p) {
      if (!q) return true;
      return String(p.title || '').toLowerCase().indexOf(q) >= 0 || String(p.url || '').toLowerCase().indexOf(q) >= 0;
    });
  }

  function focusPicker() {
    var input = root.querySelector('#ye-picker-q');
    if (input) input.focus();
  }

  function alertsHtml() {
    var out = '';
    if (state.error) out += '<div class="ye-alert" data-kind="error" role="alert">' + esc(state.error) + '</div>';
    if (state.notice) out += '<div class="ye-alert" data-kind="ok" role="status">' + esc(state.notice) + '</div>';
    if (state.conflict) {
      out += '<div class="ye-alert" data-kind="warn" role="alert">' + esc(t('conflict'))
        + ' <button type="button" class="ye-btn ye-small" data-action="reload-server">' + esc(t('reloadServer')) + '</button></div>';
    }
    if (state.contentConflict) {
      out += '<div class="ye-alert" data-kind="warn" role="alert" data-el="content-conflict">' + esc(t('contentConflict'))
        + ' <button type="button" class="ye-btn ye-small" data-action="reload-content">' + esc(t('reloadRegion')) + '</button></div>';
    }
    if (state.draftPending) {
      out += '<div class="ye-alert" data-kind="warn" role="status" data-el="draft-pending">' + esc(t('draftPending'))
        + ' · ' + esc(t('draftAt')) + ' ' + esc(fmtDate(state.draftPending.at)) + ' · ' + esc(t('draftNotPublished'))
        + ' <button type="button" class="ye-btn ye-small" data-action="restore-draft">' + esc(t('draftRestore')) + '</button>'
        + '<button type="button" class="ye-btn ye-small ye-danger" data-action="discard-draft">' + esc(t('draftDiscard')) + '</button></div>';
    }
    return out;
  }

  function updateAlerts() {
    var top = root.querySelector('.ye-top');
    if (!top) return;
    Array.prototype.forEach.call(root.querySelectorAll('.ye-alert'), function (node) {
      if (node.parentNode === root) node.remove();               // only the page-level alerts
    });
    var anchor = root.querySelector('.ye-picker') || top;
    if (state.error || state.notice || state.conflict || state.contentConflict || state.draftPending) {
      anchor.insertAdjacentHTML('afterend', alertsHtml());
    }
  }

  /* ------------------------------------------------------------------ keyphrases */

  function kpBlockHtml() {
    var rows = state.extraKeyphrases.map(function (kp, i) { return kpRowHtml(kp, i); }).join('');
    return '<div class="ye-field ye-kp-group">'
      + '<div class="ye-row"><span class="ye-kp-group-title">' + esc(t('extraKeyphrases')) + '</span><span class="ye-grow"></span>'
      + '<button type="button" class="ye-btn ye-small" data-action="add-keyphrase">' + esc(t('addKeyphrase')) + '</button></div>'
      + '<p class="ye-hint ye-hint-block">' + esc(t('extraKeyphrasesHint')) + '</p>'
      + (rows || '<p class="ye-counter">' + esc(t('noExtra')) + '</p>')
      + '</div>';
  }

  function kpRowHtml(kp, i) {
    var chips = (kp.synonyms || []).map(function (syn, j) {
      return '<span class="ye-chip"><span class="ye-chip-text">' + esc(syn) + '</span>'
        + '<button type="button" class="ye-chip-x" data-action="del-syn" data-kpi="' + i + '" data-si="' + j + '"'
        + ' aria-label="' + esc(t('removeSynonym') + ': ' + syn) + '">×</button></span>';
    }).join('');
    return '<fieldset class="ye-kp">'
      + '<legend>' + esc(t('assessKeyphrase')) + ' ' + esc(i + 1) + '</legend>'
      + '<label class="ye-sr" for="ye-kp-' + i + '">' + esc(t('assessKeyphrase') + ' ' + (i + 1)) + '</label>'
      + '<input id="ye-kp-' + i + '" class="ye-input" type="text" data-kp-field="phrase" data-kpi="' + i + '" value="' + esc(kp.phrase || '') + '" autocomplete="off">'
      + '<div class="ye-chips">' + (chips || '<span class="ye-counter">' + esc(t('noSynonyms')) + '</span>') + '</div>'
      + '<div class="ye-row ye-kp-tools">'
      + '<label class="ye-sr" for="ye-kp-syn-' + i + '">' + esc(t('addSynonymPlaceholder')) + '</label>'
      + '<input id="ye-kp-syn-' + i + '" class="ye-input ye-input-inline" type="text" data-kp-syn="' + i + '" placeholder="' + esc(t('addSynonymPlaceholder')) + '" autocomplete="off">'
      + '<button type="button" class="ye-btn ye-small" data-action="add-syn" data-kpi="' + i + '">' + esc(t('add')) + '</button>'
      + '<button type="button" class="ye-btn ye-small ye-danger" data-action="remove-kp" data-kpi="' + i + '">' + esc(t('removeKeyphrase')) + '</button>'
      + '</div>'
      + '</fieldset>';
  }

  function metersHtml(meters) {
    return meters.map(function (m) {
      return '<span class="ye-meter-row" data-over="' + (m.over ? '1' : '0') + '">'
        + '<span class="ye-meter-label">' + esc(m.label) + '</span>'
        + '<span class="ye-meter-value">' + esc(m.value) + '</span>'
        + (m.max ? '<meter class="ye-meter" min="0" max="' + esc(m.max) + '" value="' + esc(Math.min(m.now, m.max)) + '">' + esc(m.value) + '</meter>' : '')
        + '</span>';
    }).join('');
  }

  /** The API's title width when it measured this exact title; otherwise the same nominal estimate. */
  function titleWidth() {
    var title = state.fields.title || '';
    var a = state.analysis;
    if (a && a.input && a.input.title === title && a.measurements && num(a.measurements.titleWidth) != null) {
      return { px: a.measurements.titleWidth, source: 'api', estimate: a.measurements.titleWidthEstimate !== false };
    }
    return { px: widthPx(title), source: 'local', estimate: true };
  }

  function titleMetersHtml() {
    var title = state.fields.title || '';
    var chars = title.length;
    var w = titleWidth();
    var over = chars > LIMITS.titleChars || w.px > LIMITS.titlePx;
    return metersHtml([
      { label: t('chars'), value: chars + ' / ' + LIMITS.titleChars, now: chars, max: LIMITS.titleChars, over: chars > LIMITS.titleChars },
      { label: w.source === 'api' ? t('widthApi') : t('widthEstimate'), value: w.px + ' / ' + LIMITS.titlePx + ' ' + t('px'), now: w.px, max: LIMITS.titlePx, over: w.px > LIMITS.titlePx },
      { label: '', value: over ? t('overLimit') : t('titleLimits'), now: 0, max: 0, over: over }
    ]);
  }

  function descMetersHtml() {
    var desc = state.fields.description || '';
    var chars = desc.length, w = widthPx(desc);
    var over = chars > LIMITS.descChars || w > LIMITS.descPx;
    return metersHtml([
      { label: t('chars'), value: chars + ' / ' + LIMITS.descChars, now: chars, max: LIMITS.descChars, over: chars > LIMITS.descChars },
      { label: t('widthEstimate'), value: w + ' / ' + LIMITS.descPx + ' ' + t('px'), now: w, max: LIMITS.descPx, over: w > LIMITS.descPx },
      { label: '', value: over ? t('overLimit') : t('descLimits'), now: 0, max: 0, over: over }
    ]);
  }

  function contentMetersHtml() {
    var d = state.doc;
    if (!d) return '';
    var withAlt = d.images.filter(function (i) { return i.hasAlt; }).length;
    var missing = d.images.length - withAlt;
    return metersHtml([
      { label: t('words'), value: String(d.words), now: 0, max: 0, over: false },
      { label: t('charsShort'), value: String(d.chars), now: 0, max: 0, over: false },
      { label: t('rtParagraphs'), value: String(d.paragraphs), now: 0, max: 0, over: false },
      { label: t('rtHeadings'), value: 'H1:' + (d.headings.length && d.headings[0].level === 1 ? 1 : 0) + ' · H2-6:' + d.blocks.filter(function (b) { return b.type === 'heading'; }).length, now: 0, max: 0, over: false },
      { label: t('rtLinks'), value: String(d.links.length), now: 0, max: 0, over: false },
      { label: t('rtImages'), value: d.images.length + (missing ? ' (' + missing + ' ' + t('rtAltMissing') + ')' : ''), now: 0, max: 0, over: missing > 0 }
    ]);
  }

  /* ------------------------------------------------------------------ content field
   * The body of the page. A rich text surface (contenteditable + the browser's own editing
   * commands, the same foundation the product's overlay editor uses) plus an HTML source view.
   *
   * Why not Tiptap: the editor ships as exactly two assets (`EDITOR_ASSETS` in src/index.mjs) and
   * the installer writes exactly those two files, so a bundled vendor cannot be served or installed
   * without changing packaging this session does not own. The editing core here is the same native
   * one the overlay editor already uses — with an allowlist sanitizer in front of every input, which
   * is what makes it safe to write the result into a page.
   */

  var RT_TOOLBAR = [
    ['bold', 'rtBold', 'B'], ['italic', 'rtItalic', 'I'], ['underline', 'rtUnderline', 'U'],
    '|', ['h2', 'rtH2', 'H2'], ['h3', 'rtH3', 'H3'], ['h4', 'rtH4', 'H4'], ['h5', 'rtH5', 'H5'], ['h6', 'rtH6', 'H6'], ['p', 'rtParagraph', '¶'],
    '|', ['ul', 'rtUl', '•'], ['ol', 'rtOl', '1.'], ['blockquote', 'rtQuote', '❝'],
    '|', ['link', 'rtLink', '🔗'], ['unlink', 'rtUnlink', '⛓'], ['image', 'rtImage', '🖼'], ['table', 'rtTable', '▦'],
    '|', ['align-start', 'rtAlignStart', '⇤'], ['align-center', 'rtAlignCenter', '↔'], ['align-end', 'rtAlignEnd', '⇥'],
    '|', ['dir-rtl', 'rtRtl', 'RTL'], ['dir-ltr', 'rtLtr', 'LTR'],
    '|', ['undo', 'rtUndo', '↶'], ['redo', 'rtRedo', '↷']
  ];

  function contentFieldHtml() {
    var d = state.doc || documentOf(state.fields.h1, textToHtml(state.content));
    state.doc = d;
    var src = state.editMode === 'source';
    return '<div class="ye-rt" data-el="rt" data-mode="' + (src ? 'source' : 'visual') + '">'
      + rtToolbarHtml()
      + '<div class="ye-rt-surface" id="ye-rt-surface" data-el="rt-surface" contenteditable="true" role="textbox"'
      + ' aria-multiline="true" aria-labelledby="ye-content-label" spellcheck="true" dir="' + esc(state.docDir) + '"></div>'
      + '<div class="ye-src' + (src ? '' : ' ye-rt-src-hidden') + '" data-el="source-panel">'
      + '<p class="ye-hint ye-hint-block">' + esc(t('rtSourceHint')) + '</p>'
      + '<label class="ye-sr" for="ye-content">' + esc(t('rtSource')) + '</label>'
      + '<textarea id="ye-content" class="ye-textarea ye-code ye-src-area" data-f="content" rows="12" spellcheck="false">'
      + esc(src ? state.contentHtml : '') + '</textarea>'
      + '</div>'
      + '<div class="ye-rt-foot">'
      + '<div class="ye-meters" data-el="content-meters">' + contentMetersHtml() + '</div>'
      + '<span class="ye-grow"></span>'
      + '<span class="ye-counter">' + esc(t('shortcuts')) + '</span>'
      + '</div>'
      + '</div>'
      + '<div class="ye-doc-foot">'
      + '<div class="ye-content-actions">' + contentActionsHtml() + '</div>'
      + '<span class="ye-grow"></span>'
      + contentSourceHtml()
      + '</div>';
  }

  function rtToolbarHtml() {
    var parts = RT_TOOLBAR.map(function (item) {
      if (item === '|') return '<span class="ye-rt-sep" aria-hidden="true"></span>';
      var cmd = item[0];
      return '<button type="button" class="ye-rt-btn" data-rt="' + esc(cmd) + '" aria-label="' + esc(t(item[1])) + '" title="' + esc(t(item[1])) + '"'
        + ' aria-pressed="false"><span class="ye-rt-glyph" data-glyph="' + esc(cmd) + '">' + esc(item[2]) + '</span></button>';
    }).join('');
    return '<div class="ye-rt-bar" role="toolbar" aria-label="' + esc(t('rtToolbar')) + '" data-el="rt-toolbar">'
      + parts
      + '<span class="ye-grow"></span>'
      + '<span class="ye-rt-modes" role="group" aria-label="' + esc(t('rtVisual')) + '">'
      + '<button type="button" class="ye-rt-btn ye-rt-mode" data-rt="mode-visual" data-mode="visual" aria-pressed="' + (state.editMode === 'visual') + '">' + esc(t('rtModeVisual')) + '</button>'
      + '<button type="button" class="ye-rt-btn ye-rt-mode" data-rt="mode-source" data-mode="source" aria-pressed="' + (state.editMode === 'source') + '">' + esc(t('rtModeSource')) + '</button>'
      + '</span>'
      + '</div>';
  }

  /** What this page's content can actually do here — read from the plugin server, not assumed. */
  function contentSourceHtml() {
    var s = state.source;
    if (!s) {
      return '<p class="ye-source" data-el="content-source" data-kind="probing" data-writable="0">'
        + '<span class="ye-dot" aria-hidden="true"></span>' + esc(t('loading')) + '</p>';
    }
    if (s.kind === 'static') {
      var why = s.writable ? t('srcStaticWritable') : t('srcStaticNoToken');
      return '<p class="ye-source" data-el="content-source" data-kind="static" data-writable="' + (s.writable ? '1' : '0') + '">'
        + '<span class="ye-dot" aria-hidden="true"></span><span class="ye-source-text">' + esc(t('srcStatic')) + ' · '
        + esc(why) + '</span>' + (s.file ? ' <code class="ye-source-file">' + esc(s.file) + '</code>' : '') + '</p>';
    }
    return '<p class="ye-source" data-el="content-source" data-kind="record" data-writable="0">'
      + '<span class="ye-dot" aria-hidden="true"></span><span class="ye-source-text">' + esc(t('srcRecord')) + ' '
      + esc(t('srcRecordWhy')) + '</span></p>';
  }

  function contentActionsHtml() {
    var staticSource = state.source && state.source.kind === 'static';
    var writable = staticSource && state.source.writable;
    var out = '';
    if (staticSource) {
      out += '<button type="button" class="ye-btn ye-small ye-primary" data-action="save-content"'
        + (writable && !state.savingContent ? '' : ' disabled') + '>'
        + esc(state.savingContent ? t('savingContent') : t('saveContent')) + '</button>';
    }
    out += '<button type="button" class="ye-btn ye-small" data-action="save-draft">' + esc(t('saveDraft')) + '</button>'
      + '<button type="button" class="ye-btn ye-small" data-action="copy-html">' + esc(t('copyHtml')) + '</button>'
      + '<button type="button" class="ye-btn ye-small" data-action="export-html">' + esc(t('exportPatch')) + '</button>'
      + '<span class="ye-grow"></span>'
      + contentStateHtml();
    return out;
  }

  /** The one honest sentence about where the body currently lives. */
  function contentStateHtml() {
    var changed = state.contentHtml && state.contentHtml !== state.contentBaseHtml;
    var draft = state.draft;
    var text, kind;
    if (state.contentNotice) { text = state.contentNotice; kind = 'ok'; }
    else if (state.source && state.source.kind === 'static' && state.source.writable && !changed) { text = t('saved'); kind = 'saved'; }
    else if (changed) { text = draft ? t('draftNotPublished') + ' · ' + fmtDate(draft.at) : t('unsaved'); kind = 'dirty'; }
    else { text = t('saved'); kind = 'saved'; }
    if (state.source && state.source.kind !== 'static' && changed && !draft) { kind = 'dirty'; }
    return '<span class="ye-save ye-content-state" data-el="content-state" data-state="' + kind + '">'
      + '<span class="ye-dot" aria-hidden="true"></span>' + esc(text) + '</span>';
  }

  function updateContentState() {
    var node = root.querySelector('[data-el="content-state"]');
    if (node) node.outerHTML = contentStateHtml();
    var meters = root.querySelector('[data-el="content-meters"]');
    if (meters) meters.innerHTML = contentMetersHtml();
    var src = root.querySelector('[data-el="content-source"]');
    if (src) src.outerHTML = contentSourceHtml().replace(/^<p/, '<p').replace(/<\/p>$/, '</p>');
    var h1state = root.querySelector('[data-el="h1-state"]');
    if (h1state) {
      var has = !!(state.fields.h1 || '').trim();
      h1state.setAttribute('data-state', has ? 'ok' : 'missing');
      h1state.textContent = has ? t('contentBody') + ' — ' + t('contentBodyHint') : t('h1Missing');
    }
  }

  function updateMeters() {
    var t1 = root.querySelector('[data-el="title-meters"]');
    if (t1) t1.innerHTML = titleMetersHtml();
    var d1 = root.querySelector('[data-el="desc-meters"]');
    if (d1) d1.innerHTML = descMetersHtml();
    var c1 = root.querySelector('[data-el="content-meters"]');
    if (c1) c1.innerHTML = contentMetersHtml();
  }

  /* ------------------------------------------------------------------ rich text behaviour
   * The surface holds `state.contentHtml`; every projection (structure, text, meters, analysis
   * body) is derived from it by `captureDoc()`. Nothing in this section scores anything: it edits,
   * sanitises and reports — the numbers still come from the API.
   */

  var rtRange = null;
  var rtTimer = null;

  function rtSurface() { return root.querySelector('[data-el="rt-surface"]'); }
  function sourcePanel() { return root.querySelector('[data-el="source-panel"]'); }
  function sourceArea() { return root.querySelector('#ye-content'); }
  function isRtl() { return state.docDir === 'rtl'; }

  /** The caret is not in a toolbar button or a dialog: remember where it was. */
  function rememberRange() {
    var s = rtSurface();
    if (!s || !window.getSelection) return;
    var sel = window.getSelection();
    if (!sel.rangeCount) return;
    var r = sel.getRangeAt(0);
    if (!s.contains(r.commonAncestorContainer)) return;
    rtRange = r.cloneRange();
  }

  function restoreRange() {
    var s = rtSurface();
    if (!s) return;
    s.focus();
    if (!rtRange || !window.getSelection) return;
    try {
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(rtRange);
    } catch (e) { /* the stored range died with a re-render; the caret goes to the end */ }
  }

  /** Read the surface into `state` — the only writer of contentHtml/doc/content. */
  function captureDoc() {
    var s = rtSurface();
    if (s) state.contentHtml = sanitizeHtml(s.innerHTML);
    state.doc = documentOf(state.fields.h1, state.contentHtml);
    state.content = state.doc.text;
    return state.doc;
  }

  /** Before any full re-render: whatever the two editors hold becomes the document. */
  function flushEditor() {
    var s = rtSurface();
    if (s) { captureDoc(); return; }
    var area = sourceArea();
    if (area && state.editMode === 'source') {
      var model = documentOf(state.fields.h1, area.value);
      state.contentHtml = model.html;
      state.doc = model;
      state.content = model.text;
    }
  }

  /** Sanitise + wrap in blocks, in place. Called on blur, never while typing (the caret dies). */
  function normalizeSurface() {
    var s = rtSurface();
    if (!s) return;
    var box = document.createElement('div');
    box.appendChild(blockify(sanitizeHtml(s.innerHTML)));
    if (box.innerHTML !== s.innerHTML) s.innerHTML = box.innerHTML;
  }

  function mountContentEditor() {
    var s = rtSurface();
    if (!s) return;
    s.innerHTML = state.contentHtml || textToHtml(state.content);
    s.setAttribute('dir', state.docDir);
    if (!s.getAttribute('data-bound')) {
      s.setAttribute('data-bound', '1');
      s.addEventListener('input', onSurfaceInput);
      s.addEventListener('blur', onSurfaceBlur);
      s.addEventListener('paste', onSurfacePaste);
      s.addEventListener('keyup', rememberRange);
      s.addEventListener('mouseup', rememberRange);
      s.addEventListener('keydown', onSurfaceKeydown);
      s.addEventListener('click', onSurfaceClick);
      s.addEventListener('drop', function (e) { e.preventDefault(); });   // a dropped file is not content
    }
    if (!state.doc) captureDoc();
    applyMode();
    updateContentState();
  }

  function onSurfaceInput() {
    state.contentNotice = '';
    if (rtTimer) clearTimeout(rtTimer);
    rtTimer = setTimeout(function () {
      captureDoc();
      updateContentState();
      setDirty(true);
      scheduleDraft();
      scheduleAnalysis();
    }, 180);
  }

  function onSurfaceBlur() {
    normalizeSurface();
    captureDoc();
    if (state.editMode === 'visual') syncSourceValue();
    updateContentState();
  }

  function onSurfacePaste(event) {
    var dt = event.clipboardData;
    if (!dt) return;
    event.preventDefault();
    var html = dt.getData('text/html');
    var text = dt.getData('text/plain');
    var payload = html ? sanitizeHtml(html) : textToHtml(text);
    if (!payload.trim()) return;
    try { document.execCommand('insertHTML', false, payload); } catch (e) { return; }
    onSurfaceInput();
  }

  /** A click on an image in the document selects its row in the Images tab. */
  function onSurfaceClick(event) {
    var el = event.target;
    if (!el || String(el.tagName || '').toUpperCase() !== 'IMG') return;
    var src = el.getAttribute('src') || '';
    if (!src) return;
    state.pendingImage = src;
    if (state.tab !== 'images') setTab('images');
    if (state.images && state.images.status === 'ready') {
      state.pendingImage = null;
      selectImageRow(src);
    } else {
      loadImages(false);
    }
  }

  function onSurfaceKeydown(event) {
    // Tab walks table cells instead of leaving the document, the way a table editor should.
    if (event.key !== 'Tab') return;
    var s = rtSurface();
    if (!s) return;
    var cell = selectionCell();
    if (!cell) return;
    event.preventDefault();
    var cells = Array.prototype.slice.call(s.querySelectorAll('th,td'));
    var i = cells.indexOf(cell);
    if (i < 0) return;
    var next = cells[i + (event.shiftKey ? -1 : 1)];
    if (!next) return;
    var r = document.createRange();
    r.selectNodeContents(next);
    r.collapse(true);
    var sel = window.getSelection();
    sel.removeAllRanges(); sel.addRange(r);
  }

  function selectionNode() {
    var sel = window.getSelection && window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var node = sel.getRangeAt(0).startContainer;
    return node && node.nodeType === 3 ? node.parentNode : node;
  }

  function selectionCell() {
    var node = selectionNode();
    while (node && node.nodeType === 1) {
      var tag = String(node.tagName || '').toLowerCase();
      if (tag === 'td' || tag === 'th') return node;
      node = node.parentNode;
    }
    return null;
  }

  function blockTagAtCaret() {
    var s = rtSurface();
    var node = selectionNode();
    while (node && node !== s && node.nodeType === 1) {
      var tag = String(node.tagName || '').toLowerCase();
      if (/^(p|h[1-6]|li|blockquote|pre|td|th)$/.test(tag)) return tag;
      node = node.parentNode;
    }
    return '';
  }

  function currentLink() {
    var s = rtSurface();
    var node = selectionNode();
    while (node && node !== s && node.nodeType === 1) {
      if (String(node.tagName || '').toLowerCase() === 'a') return node;
      node = node.parentNode;
    }
    return null;
  }

  function exec(cmd, value) {
    var s = rtSurface();
    if (!s) return;
    restoreRange();
    try {
      document.execCommand('defaultParagraphSeparator', false, 'p');
      document.execCommand(cmd, false, value == null ? null : value);
    } catch (e) { /* an unsupported command is a no-op, never a crash */ }
    updateToolbarState();
    onSurfaceInput();
  }

  /** Route one toolbar command. Keys come from `data-rt`, never from inline handlers. */
  function rtCommand(cmd) {
    if (cmd === 'mode-visual' || cmd === 'mode-source') { setEditMode(cmd === 'mode-source' ? 'source' : 'visual'); return; }
    if (cmd === 'dir-rtl' || cmd === 'dir-ltr') { setDocDir(cmd === 'dir-rtl' ? 'rtl' : 'ltr'); return; }
    if (cmd === 'link') { openLinkDialog(); return; }
    if (cmd === 'image') { openImageDialog(); return; }
    if (cmd === 'table') { openTableDialog(); return; }
    if (cmd === 'bold' || cmd === 'italic' || cmd === 'underline' || cmd === 'undo' || cmd === 'redo') { exec(cmd); return; }
    if (cmd === 'ul') { exec('insertUnorderedList'); return; }
    if (cmd === 'ol') { exec('insertOrderedList'); return; }
    if (cmd === 'unlink') { exec('unlink'); return; }
    if (cmd === 'blockquote') { exec('formatBlock', '<blockquote>'); return; }
    if (/^h[2-6]$/.test(cmd)) { exec('formatBlock', '<' + cmd + '>'); return; }
    if (cmd === 'p') { exec('formatBlock', '<p>'); return; }
    if (cmd === 'align-start') { exec(isRtl() ? 'justifyRight' : 'justifyLeft'); return; }
    if (cmd === 'align-center') { exec('justifyCenter'); return; }
    if (cmd === 'align-end') { exec(isRtl() ? 'justifyLeft' : 'justifyRight'); return; }
  }

  /** Which formatting the caret is inside — the toolbar tells the truth about the selection. */
  function updateToolbarState() {
    var bar = root.querySelector('[data-el="rt-toolbar"]');
    var s = rtSurface();
    if (!bar || !s) return;
    var active = {};
    var sel = window.getSelection && window.getSelection();
    var inside = sel && sel.rangeCount && s.contains(sel.getRangeAt(0).commonAncestorContainer);
    if (inside) {
      ['bold', 'italic', 'underline', 'insertUnorderedList', 'insertOrderedList'].forEach(function (c) {
        try { if (document.queryCommandState(c)) active[c] = true; } catch (e) { /* unsupported */ }
      });
      var tag = blockTagAtCaret();
      if (tag) active[tag] = true;
    }
    Array.prototype.forEach.call(bar.querySelectorAll('[data-rt]'), function (btn) {
      var cmd = btn.getAttribute('data-rt');
      var key = cmd === 'ul' ? 'insertUnorderedList' : cmd === 'ol' ? 'insertOrderedList' : cmd;
      btn.setAttribute('aria-pressed', active[key] ? 'true' : 'false');
      btn.classList.toggle('is-on', !!active[key]);
    });
  }

  function setDocDir(dir) {
    state.docDir = dir === 'ltr' ? 'ltr' : 'rtl';
    var s = rtSurface();
    if (s) s.setAttribute('dir', state.docDir);
    var area = sourceArea();
    if (area) area.setAttribute('dir', state.docDir);
    setDirty(true);
    updateContentState();
    announce(t(state.docDir === 'rtl' ? 'rtRtl' : 'rtLtr'));
  }

  function syncSourceValue() {
    var area = sourceArea();
    if (area && document.activeElement !== area) area.value = state.contentHtml;
  }

  function applyMode() {
    var wrap = root.querySelector('[data-el="rt"]');
    var s = rtSurface();
    var panel = sourcePanel();
    var area = sourceArea();
    if (!wrap || !s || !panel) return;
    wrap.setAttribute('data-mode', state.editMode);
    if (state.editMode === 'source') {
      panel.classList.remove('ye-rt-src-hidden');
      if (area) { area.value = state.contentHtml; area.setAttribute('dir', state.docDir); }
      s.setAttribute('aria-hidden', 'true');
    } else {
      panel.classList.add('ye-rt-src-hidden');
      s.removeAttribute('aria-hidden');
      if (state.contentHtml !== s.innerHTML) s.innerHTML = state.contentHtml || textToHtml(state.content);
      // The hidden textarea still carries the markup: `data-f="content"` means "the document's
      // HTML" in both modes, so every consumer of the field sees the same bytes.
      if (area && document.activeElement !== area) area.value = state.contentHtml;
    }
    Array.prototype.forEach.call(root.querySelectorAll('.ye-rt-mode'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-mode') === state.editMode ? 'true' : 'false');
    });
  }

  function setEditMode(mode) {
    if (mode === state.editMode) return;
    var area = sourceArea();
    if (mode === 'source') {
      captureDoc();
      state.editMode = 'source';
      applyMode();
      if (area) { area.focus(); try { area.setSelectionRange(area.value.length, area.value.length); } catch (e) { /* not a text control */ } }
      return;
    }
    // source → visual: what the textarea holds is the document, so it goes through the same
    // sanitiser as a paste. Disallowed markup disappears here, once, on the way back in.
    if (area) {
      var model = documentOf(state.fields.h1, area.value);
      state.contentHtml = model.html;
      state.doc = model;
      state.content = model.text;
    }
    state.editMode = 'visual';
    mountContentEditor();
    var s = rtSurface();
    if (s) s.focus();
    updateContentState();
    scheduleAnalysis();
  }

  /** Typing in the HTML source: the textarea keeps the user's bytes, the document is derived. */
  function onSourceInput(el) {
    var model = documentOf(state.fields.h1, el.value);
    state.contentHtml = model.html;
    state.doc = model;
    state.content = model.text;
    state.contentNotice = '';
    setDirty(true);
    updateContentState();
    scheduleDraft();
    scheduleAnalysis();
  }

  function setContentDocument(h1, html) {
    state.fields.h1 = h1 || '';
    var model = documentOf(state.fields.h1, html);
    state.contentHtml = model.html;
    state.doc = model;
    state.content = model.text;
    var h1Input = root.querySelector('#ye-h1');
    if (h1Input) h1Input.value = state.fields.h1;
    if (sourceArea()) syncSourceValue();
    mountContentEditor();
    updateContentState();
  }

  /* ---- link / image / table dialogs ---- */

  function openLinkDialog() {
    rememberRange();
    var existing = currentLink();
    var sel = window.getSelection && window.getSelection();
    var selected = sel && String(sel.toString() || '').trim();
    openModal('<header><h2 id="ye-modal-title">' + esc(t('rtLink')) + '</h2></header>'
      + '<div class="ye-body">'
      + '<div class="ye-field"><label for="ye-link-url">' + esc(t('linkUrl')) + '</label>'
      + '<input id="ye-link-url" class="ye-input ye-code" type="text" dir="ltr" value="' + esc(existing ? existing.getAttribute('href') : '') + '" data-autofocus></div>'
      + '<div class="ye-field"><label for="ye-link-text">' + esc(t('linkText')) + '</label>'
      + '<input id="ye-link-text" class="ye-input" type="text" value="' + esc(existing ? textOf(existing) : selected) + '"></div>'
      + '<label class="ye-row"><input type="checkbox" id="ye-link-blank"' + (existing && existing.getAttribute('target') === '_blank' ? ' checked' : '') + '> ' + esc(t('linkNewTab')) + '</label>'
      + '<p class="ye-hint ye-hint-block" data-el="link-error" data-kind="error"></p>'
      + '</div>'
      + '<div class="ye-actions">'
      + '<button type="button" class="ye-btn" data-modal-cancel>' + esc(t('cancel')) + '</button><span class="ye-grow"></span>'
      + '<button type="button" class="ye-btn ye-primary" data-modal-ok>' + esc(existing ? t('edit') : t('insert')) + '</button>'
      + '</div>', { name: 'link' });
    var wrap = state.modal;
    wrap.querySelector('[data-modal-cancel]').addEventListener('click', closeModal);
    wrap.querySelector('[data-modal-ok]').addEventListener('click', function () {
      var url = wrap.querySelector('#ye-link-url').value.trim();
      var label = wrap.querySelector('#ye-link-text').value;
      var blank = wrap.querySelector('#ye-link-blank').checked;
      var href = safeUrl(url, false);
      if (!href) { wrap.querySelector('[data-el="link-error"]').textContent = t('linkInvalid'); return; }
      var target = currentLink();
      restoreRange();
      if (target) {
        target.setAttribute('href', href);
        if (label.trim()) target.textContent = label.trim();
        if (blank) { target.setAttribute('target', '_blank'); target.setAttribute('rel', 'noopener'); }
        else { target.removeAttribute('target'); target.removeAttribute('rel'); }
      } else {
        var text = esc(label.trim() || href);
        var attrs = ' href="' + esc(href) + '"' + (blank ? ' target="_blank" rel="noopener"' : '') + (href.charAt(0) !== '/' && href.charAt(0) !== '#' ? ' rel="noopener"' : '');
        document.execCommand('insertHTML', false, '<a' + attrs + '>' + text + '</a>');
      }
      closeModal();
      onSurfaceInput();
    });
  }

  function openImageDialog() {
    rememberRange();
    var canUpload = !!(state.source && state.source.kind === 'static' && state.source.writable);
    openModal('<header><h2 id="ye-modal-title">' + esc(t('rtImage')) + '</h2></header>'
      + '<div class="ye-body">'
      + '<div class="ye-field"><label for="ye-img-src">' + esc(t('imageUrl')) + '</label>'
      + '<input id="ye-img-src" class="ye-input ye-code" type="text" dir="ltr" data-autofocus></div>'
      + '<div class="ye-field"><label for="ye-img-alt">' + esc(t('imageAlt')) + '</label>'
      + '<input id="ye-img-alt" class="ye-input" type="text"></div>'
      + (canUpload ? '<div class="ye-field"><label class="ye-row"><input type="file" id="ye-img-file" accept="image/png,image/jpeg,image/webp,image/gif"> ' + esc(t('imageUpload')) + '</label>'
        + '<p class="ye-hint ye-hint-block">' + esc(t('imageUploadHint')) + '</p></div>' : '')
      + '<p class="ye-hint ye-hint-block" data-el="image-error" data-kind="error"></p>'
      + '</div>'
      + '<div class="ye-actions">'
      + '<button type="button" class="ye-btn" data-modal-cancel>' + esc(t('cancel')) + '</button><span class="ye-grow"></span>'
      + '<button type="button" class="ye-btn ye-primary" data-modal-ok>' + esc(t('insert')) + '</button>'
      + '</div>', { name: 'image' });
    var wrap = state.modal;
    wrap.querySelector('[data-modal-cancel]').addEventListener('click', closeModal);
    var file = wrap.querySelector('#ye-img-file');
    if (file) {
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function () {
          fetch(pluginBase() + 'api/upload', {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json', 'x-rankmadar-token': writeToken(), accept: 'application/json' },
            body: JSON.stringify({ name: f.name, dataUrl: String(reader.result || '') })
          }).then(function (res) { return res.json().catch(function () { return null; }); })
            .then(function (json) {
              if (json && json.url) { wrap.querySelector('#ye-img-src').value = json.url; return; }
              wrap.querySelector('[data-el="image-error"]').textContent = (json && json.error) || t('network');
            })
            .catch(function () { wrap.querySelector('[data-el="image-error"]').textContent = t('network'); });
        };
        reader.readAsDataURL(f);
      });
    }
    wrap.querySelector('[data-modal-ok]').addEventListener('click', function () {
      var src = safeUrl(wrap.querySelector('#ye-img-src').value.trim(), true);
      var alt = wrap.querySelector('#ye-img-alt').value.trim();
      if (!src) { wrap.querySelector('[data-el="image-error"]').textContent = t('linkInvalid'); return; }
      if (!alt) { wrap.querySelector('[data-el="image-alt-note"]') || null; }
      restoreRange();
      document.execCommand('insertHTML', false, '<img src="' + esc(src) + '" alt="' + esc(alt) + '">');
      closeModal();
      onSurfaceInput();
      if (!alt) { state.error = t('imageAltRequired'); updateAlerts(); }
    });
  }

  function openTableDialog() {
    rememberRange();
    openModal('<header><h2 id="ye-modal-title">' + esc(t('rtTable')) + '</h2></header>'
      + '<div class="ye-body ye-row">'
      + '<div class="ye-field ye-grow"><label for="ye-tbl-rows">' + esc(t('tableRows')) + '</label>'
      + '<input id="ye-tbl-rows" class="ye-input" type="number" min="1" max="20" value="3" data-autofocus></div>'
      + '<div class="ye-field ye-grow"><label for="ye-tbl-cols">' + esc(t('tableCols')) + '</label>'
      + '<input id="ye-tbl-cols" class="ye-input" type="number" min="1" max="8" value="2"></div>'
      + '</div>'
      + '<div class="ye-actions">'
      + '<button type="button" class="ye-btn" data-modal-cancel>' + esc(t('cancel')) + '</button><span class="ye-grow"></span>'
      + '<button type="button" class="ye-btn ye-primary" data-modal-ok>' + esc(t('insert')) + '</button>'
      + '</div>', { name: 'table' });
    var wrap = state.modal;
    wrap.querySelector('[data-modal-cancel]').addEventListener('click', closeModal);
    wrap.querySelector('[data-modal-ok]').addEventListener('click', function () {
      var rows = Math.max(1, Math.min(20, Number(wrap.querySelector('#ye-tbl-rows').value) || 3));
      var cols = Math.max(1, Math.min(8, Number(wrap.querySelector('#ye-tbl-cols').value) || 2));
      var head = '', body = '';
      for (var c = 0; c < cols; c++) head += '<th><br></th>';
      for (var r = 0; r < rows; r++) {
        body += '<tr>';
        for (var k = 0; k < cols; k++) body += '<td><br></td>';
        body += '</tr>';
      }
      restoreRange();
      document.execCommand('insertHTML', false, '<table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table><p><br></p>');
      closeModal();
      onSurfaceInput();
    });
  }

  /* ---- content source: what this page's body can actually do ---- */

  function pluginBase() {
    var raw = String(root.getAttribute('data-plugin') || '').trim();
    if (!raw) return '/__rankmadar/';
    return raw.replace(/\/+$/, '') + '/';
  }

  /** The plugin server's per-run write token, when the hosting page injects it. Never invented. */
  function writeToken() {
    return String(root.getAttribute('data-write-token') || (typeof window !== 'undefined' && window.__RANKMADAR_WRITE_TOKEN__) || '');
  }

  function probeContentSource() {
    var rec = state.record || {};
    var p = rec.url || state.fields.slug || '/';
    state.source = { kind: 'probing', writable: false };
    return fetch(pluginBase() + 'api/page?path=' + encodeURIComponent(p), {
      headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store'
    }).then(function (res) {
      var ct = res.headers.get('content-type') || '';
      if (res.status !== 200 || ct.indexOf('json') < 0) return null;
      return res.json().catch(function () { return null; });
    }).then(function (json) {
      if (!json || !json.region || typeof json.region.html !== 'string') {
        state.source = { kind: 'record', writable: false, reason: 'no-static-file' };
        return state.source;
      }
      state.baseRegion = json.region.html;
      state.source = {
        kind: 'static', writable: !!writeToken(), file: json.file || '',
        tag: json.region.tag, reason: writeToken() ? '' : 'write-token-missing'
      };
      // A writable static file is the truth for the body: when the record carries no text, the
      // region is what the author should be editing.
      if (!String(state.content || '').trim() && json.region.html) {
        setContentDocument(state.fields.h1, json.region.html);
        state.contentBaseHtml = state.contentHtml;
      }
      return state.source;
    }).catch(function () {
      state.source = { kind: 'record', writable: false, reason: 'no-plugin-server' };
      return state.source;
    }).then(function (s) {
      if (state.user) { updateContentState(); }
      return s;
    });
  }

  /** Write the body region to the page's real file — only where that is a supportable claim. */
  function saveContent() {
    var s = state.source;
    if (!s || s.kind !== 'static' || state.savingContent) return;
    if (!s.writable) { state.error = t('srcStaticNoToken'); updateAlerts(); return; }
    var rec = state.record || {};
    var p = rec.url || state.fields.slug || '/';
    var html = state.contentHtml;
    state.savingContent = true; state.contentConflict = false; state.error = ''; state.notice = '';
    updateContentState();
    var json = function (res) { return res.json().catch(function () { return null; }); };
    fetch(pluginBase() + 'api/page?path=' + encodeURIComponent(p), {
      headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store'
    }).then(json).then(function (current) {
      var live = current && current.region ? String(current.region.html) : null;
      // Optimistic concurrency without a server header: the region we loaded must still be the
      // region on disk, otherwise this write would silently overwrite someone else's edit.
      if (live != null && state.baseRegion != null && live !== state.baseRegion) {
        state.savingContent = false; state.contentConflict = true;
        updateContentState(); updateAlerts();
        return null;
      }
      return fetch(pluginBase() + 'api/save', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'x-rankmadar-token': writeToken() },
        body: JSON.stringify({ path: p, body: html })
      }).then(function (res) { return json(res).then(function (j) { return { status: res.status, json: j }; }); });
    }).then(function (r) {
      if (!r) return;                                              // conflict path already reported
      state.savingContent = false;
      if (r.status === 401 || r.status === 403) {
        state.error = t('srcStaticNoToken'); updateContentState(); updateAlerts(); return;
      }
      if (r.status !== 200) {
        state.error = (r.json && r.json.error) || t('network');
        updateContentState(); updateAlerts(); return;
      }
      state.baseRegion = html;
      state.contentBaseHtml = html;
      state.contentNotice = (r.json && r.json.written ? t('contentWritten') : t('saved'))
        + (r.json && r.json.backup ? ' · ' + t('contentBackup') + ': ' + r.json.backup : '');
      dropDraft();
      updateContentState();
      announce(state.contentNotice);
      save();                                                      // the revision that records it
    }).catch(function () {
      state.savingContent = false; state.error = t('network'); updateContentState(); updateAlerts();
    });
  }

  /* ---- drafts (a body that has nowhere to be written yet) ---- */

  function draftKey() { return 'rankmadar.content.draft.' + (state.site || '-') + '.' + (state.pageId || '-'); }

  function readDraft() {
    try {
      var raw = window.localStorage.getItem(draftKey());
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function saveDraft(announceIt) {
    if (!state.pageId || !state.contentHtml) return;
    var payload = {
      html: state.contentHtml, dir: state.docDir, h1: state.fields.h1 || '',
      at: new Date().toISOString(), version: state.record && state.record.version
    };
    try { window.localStorage.setItem(draftKey(), JSON.stringify(payload)); } catch (e) { return; }
    state.draft = payload;
    if (announceIt) { state.contentNotice = t('draftSaved') + ' · ' + t('draftNotPublished'); announce(state.contentNotice); }
    updateContentState();
  }

  function scheduleDraft() {
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(function () { saveDraft(false); }, 1200);
  }
  var draftTimer = null;

  function dropDraft() {
    try { window.localStorage.removeItem(draftKey()); } catch (e) { /* private mode */ }
    state.draft = null; state.draftPending = null;
    updateContentState();
  }

  function exportHtml() {
    var html = '<!DOCTYPE html>\n<html>\n<head><meta charset="utf-8"><title>'
      + esc(state.fields.title || state.fields.h1 || '') + '</title></head>\n<body dir="' + state.docDir + '">\n'
      + (state.fields.h1 ? '<h1>' + esc(state.fields.h1) + '</h1>\n' : '')
      + state.contentHtml + '\n</body>\n</html>\n';
    var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (String(state.fields.slug || 'page').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'page') + '.html';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  function copyHtml() {
    var html = (state.fields.h1 ? '<h1>' + esc(state.fields.h1) + '</h1>\n' : '') + state.contentHtml;
    var done = function () { state.contentNotice = t('copied'); updateContentState(); announce(t('copied')); };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(html).then(done).catch(function () { fallbackCopy(html); done(); });
        return;
      }
    } catch (e) { /* no clipboard API: fall through */ }
    fallbackCopy(html);
    done();
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'ye-sr';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* the user still has the download */ }
    ta.remove();
  }

  function restoreDraft() {
    var d = state.draftPending;
    if (!d) return;
    state.docDir = d.dir === 'ltr' ? 'ltr' : 'rtl';
    setContentDocument(d.h1 || '', d.html || '');
    state.draft = d;
    state.draftPending = null;
    state.contentNotice = t('draftRestored') + ' · ' + t('draftNotPublished');
    state.dirty = true;
    updateSaveState();
    updateAlerts();
    scheduleAnalysis();
    announce(state.contentNotice);
  }

  /** The file changed under us: load it, and say that the draft was not applied. */
  function reloadRegion() {
    var rec = state.record || {};
    var p = rec.url || state.fields.slug || '/';
    fetch(pluginBase() + 'api/page?path=' + encodeURIComponent(p), {
      headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store'
    }).then(function (res) { return res.json().catch(function () { return null; }); })
      .then(function (json) {
        if (!json || !json.region) return;
        state.baseRegion = json.region.html;
        state.source = { kind: 'static', writable: !!writeToken(), file: json.file || '', tag: json.region.tag, reason: writeToken() ? '' : 'write-token-missing' };
        setContentDocument(state.fields.h1, json.region.html);
        state.contentBaseHtml = state.contentHtml;
        state.contentConflict = false;
        state.contentNotice = t('reloadedRegion');
        updateContentState(); updateAlerts();
      })
      .catch(function () { state.error = t('network'); updateAlerts(); });
  }

  /* ------------------------------------------------------------------ scores */

  /* A compact ring: the number in the middle, the label beside it, the state word under it, and the
   * score's own source in the last line — the editor has always said which engine produced a score,
   * and the acceptance suite reads it (`[data-score="seo"] .ye-score-src`). An unavailable score is a
   * dashed ring and an em dash — never a zero, never a blank. */
  function ringHtml(key, label, s, scoring) {
    var unavailable = !s || num(s.score) == null || s.state === 'unavailable';
    var rating = unavailable ? 'unavailable' : ratingOf(s.rating);
    var pct = unavailable ? 0 : Math.max(0, Math.min(100, Math.round(s.score)));
    var R = 16, C = 2 * Math.PI * R;
    var dash = (pct / 100 * C).toFixed(1);
    var counted = scoring && scoring[key] && Array.isArray(scoring[key].counted) ? scoring[key].counted.length : null;
    var excluded = scoring && scoring[key] && Array.isArray(scoring[key].excluded) ? scoring[key].excluded.length : null;
    var status = unavailable ? t('unavailable') : stateLabel(s.rating);
    var meta = unavailable ? t('scoreUnavailableWhy')
      : (counted != null ? t('countedChecks') + ': ' + counted : '') + (excluded ? ' · ' + t('excludedChecks') + ': ' + excluded : '');
    return '<div class="ye-ring" data-rating="' + rating + '" data-score="' + esc(key) + '" data-available="' + (unavailable ? '0' : '1') + '" title="' + esc(meta) + '">'
      + '<svg viewBox="0 0 40 40" aria-hidden="true">'
      + '<circle class="ye-ring-bg" cx="20" cy="20" r="' + R + '"></circle>'
      + '<circle class="ye-ring-fg" cx="20" cy="20" r="' + R + '" stroke-dasharray="' + dash + ' ' + (C - Number(dash)).toFixed(1) + '" transform="rotate(-90 20 20)"></circle>'
      + '</svg>'
      + '<span class="ye-ring-n ye-n">' + (unavailable ? '—' : esc(String(pct))) + '</span>'
      + '<span class="ye-ring-l">' + esc(label) + '</span>'
      + '<span class="ye-ring-r">' + esc(status) + '</span>'
      + '<span class="ye-score-src" title="' + esc(t('scoreSource')) + '">' + esc(unavailable ? '—' : ((s && s.source) || '—')) + '</span>'
      + '</div>';
  }

  function scoresHtml() {
    var a = state.analysis;
    var seo = a && a.scores ? a.scores.seo : null;
    var read = a && a.scores ? a.scores.readability : null;
    return '<div class="ye-scores" id="ye-scores">'
      + ringHtml('seo', t('seoScore'), seo, a ? a.scoring : null)
      + ringHtml('readability', t('readabilityScore'), read, a ? a.scoring : null)
      + '</div>';
  }

  /* ------------------------------------------------------------------ keyphrase results */

  function kpResultsHtml() {
    var a = state.analysis;
    var rows = a && a.keyphrases ? a.keyphrases : [];
    return '<header><h2 id="ye-kpresults-title">' + esc(t('kpResults')) + '</h2><span class="ye-grow"></span>'
      + '<span class="ye-counter">' + esc(rows.length) + '</span></header>'
      + '<div class="ye-body">'
      + (rows.length ? rows.map(kpResultHtml).join('') : '<p class="ye-empty">' + esc(t('noKpResults')) + '</p>')
      + '</div>';
  }

  function kpResultHtml(kp) {
    var rating = kp.state === 'even' || kp.state === 'good' ? 'good'
      : (kp.state === 'bad' || kp.state === 'missing' || kp.state === 'overused' || kp.state === 'duplicate') ? 'bad'
        : kp.state === 'not_applicable' ? 'unavailable' : 'ok';
    var fields = KP_FIELDS.map(function (key) {
      var on = !!kp[key];
      return '<span class="ye-kpfield" data-in="' + (on ? '1' : '0') + '">' + esc(t(key)) + ': ' + esc(on ? t('present') : t('absent')) + '</span>';
    }).join('');
    return '<article class="ye-kpresult" data-kp="' + esc(kp.phrase) + '" data-state="' + esc(kp.state) + '">'
      + '<div class="ye-kpresult-head">'
      + '<strong class="ye-kpresult-phrase">' + esc(kp.phrase) + '</strong>'
      + '<span class="ye-pill" data-rating="' + rating + '">' + esc(stateLabel(kp.state)) + '</span>'
      + (num(kp.score) != null ? '<span class="ye-counter">' + esc(kp.score) + '/100</span>' : '')
      + '</div>'
      + '<p class="ye-kpresult-meta">' + esc(t('kpHits') + ': ' + kp.hits + ' · ' + t('kpDensity') + ': ' + kp.density + '% · ' + t('kpLength') + ': ' + stateLabel(kp.length)) + '</p>'
      + '<div class="ye-kpfields">' + fields + '</div>'
      + '<p class="ye-kpresult-text">' + esc(kp.recommendation || '') + '</p>'
      + '</article>';
  }

  /* ------------------------------------------------------------------ grouped assessments */

  function collectAssessmentRows(a) {
    var byId = {};
    var checks = ((a.checks && a.checks.seo) || []).concat((a.checks && a.checks.readability) || []);
    checks.forEach(function (c) { byId[c.id] = c; });
    var rows = [];
    if (a.distribution) {
      var d = a.distribution;
      rows.push({
        id: 'keyphraseDistribution', keyphrase: null, state: d.state, score: d.score,
        detail: d.applicable === false
          ? (state.lang === 'ar' ? 'غير قابل للتقييم (N/A)' : 'N/A')
          : (d.score + '/100 · ' + d.regionsWithHit + '/' + d.regionsTotal + ' ' + (state.lang === 'ar' ? 'مناطق' : 'regions')),
        text: d.recommendation || '', engine: d.engine || '',
        rating: d.applicable === false ? 'unavailable' : (d.state === 'even' ? 'good' : 'ok')
      });
    }
    (a.keyphrases || []).forEach(function (k) {
      var check = byId['keyphrase:' + k.phrase];
      rows.push({
        id: 'keyphrase:' + k.phrase, keyphrase: k.phrase, state: k.state, score: k.score,
        detail: t('kpHits') + ': ' + k.hits + ' · ' + t('kpDensity') + ': ' + k.density + '%',
        text: k.recommendation || '', engine: 'rust-wasm',
        rating: check && check.rating ? ratingOf(check.rating)
          : (k.state === 'even' ? 'good' : k.state === 'not_applicable' ? 'unavailable' : 'ok')
      });
    });
    (a.contentAssessments || []).forEach(function (c) {
      var check = byId[c.id];
      var informational = c.state === 'needs_site' || c.state === 'not_applicable' || c.state === 'unsupported';
      rows.push({
        id: c.id, keyphrase: null, state: c.state, score: c.score, detail: c.detail || '', text: c.recommendation || '',
        engine: c.engine || '',
        rating: informational ? 'unavailable'
          : check && check.rating ? ratingOf(check.rating)
            : (c.state === 'good' ? 'good' : (c.state === 'bad' || c.state === 'missing' || c.state === 'overused') ? 'bad' : 'ok')
      });
    });
    return rows;
  }

  function assessmentRowHtml(row) {
    var idText = row.id.indexOf('keyphrase:') === 0 ? 'keyphrase' : row.id;
    return '<li class="ye-finding" data-assessment="' + esc(row.id) + '" data-state="' + esc(row.state) + '" data-rating="' + esc(row.rating) + '">'
      + '<span class="ye-pill" data-rating="' + esc(row.rating) + '">' + esc(row.rating === 'unavailable' ? t('notApplicable') : stateLabel(row.state)) + '</span>'
      + '<div class="ye-finding-body">'
      + '<div class="ye-finding-head"><strong>' + esc(assessName(row.id)) + '</strong>'
      + '<code class="ye-assess-id">' + esc(idText) + '</code>'
      + (row.keyphrase ? '<span class="ye-kp-ref">' + esc(t('refersTo')) + ': ' + esc(row.keyphrase) + '</span>' : '')
      + '</div>'
      + '<p class="ye-finding-text">' + esc(row.text) + '</p>'
      + (row.detail ? '<p class="ye-finding-detail">' + esc(row.detail) + '</p>' : '')
      + '</div></li>';
  }

  function groupHtml(key, label, rows, dot) {
    return '<section class="ye-group" data-group="' + esc(key) + '">'
      + '<h3 class="ye-group-title"><span class="ye-group-dot" data-rating="' + esc(dot) + '" aria-hidden="true"></span>'
      + esc(label) + ' <span class="ye-group-count">' + esc(rows.length) + '</span></h3>'
      + (rows.length ? '<ul class="ye-findings">' + rows.map(assessmentRowHtml).join('') + '</ul>'
        : '<p class="ye-empty ye-empty-inline">' + esc(t('emptyGroup')) + '</p>')
      + '</section>';
  }

  function assessmentsHtml() {
    var a = state.analysis;
    var rows = a ? collectAssessmentRows(a) : [];
    var problems = rows.filter(function (r) { return r.rating === 'bad'; });
    var improve = rows.filter(function (r) { return r.rating === 'ok'; });
    var good = rows.filter(function (r) { return r.rating === 'good'; });
    var na = rows.filter(function (r) { return r.rating === 'unavailable'; });
    return '<header><h2 id="ye-assessments-title">' + esc(t('assessments')) + '</h2><span class="ye-grow"></span>'
      + '<span class="ye-counter">' + esc(rows.length) + '</span></header>'
      + '<div class="ye-body ye-groups">'
      + (a ? groupHtml('problems', t('groupProblems'), problems, 'bad')
        + groupHtml('improvements', t('groupImprove'), improve, 'ok')
        + groupHtml('good', t('groupGood'), good, 'good')
        + groupHtml('na', t('groupNa'), na, 'none')
        : '<p class="ye-empty">' + esc(t('noAssessments')) + '</p>')
      + '</div>';
  }

  /* ------------------------------------------------------------------ images (M12)
   * The per-page image list comes from the product's own image audit — `GET /api/v1/images` — not
   * from a second notion of what an image is. Every row is a real occurrence on this page: the
   * thumbnail is the file the server serves, the findings are the assessments the server computed,
   * and the alt/title edits apply to the editor's document (the only body this screen can write).
   */

  function imagesStateKey() { return String(state.site) + '|' + String((state.record && state.record.url) || state.fields.slug || '/'); }

  function imagesBody() { return root.querySelector('[data-el="images-body"]'); }

  function loadImages(force) {
    if (!state.site) return;
    var key = imagesStateKey();
    if (!force && state.images && state.images.key === key && (state.images.status === 'loading' || state.images.status === 'ready')) return;
    var seq = ++state.imagesSeq;
    state.images = { key: key, status: 'loading', rows: [], totals: null, capability: null, root: null, error: '', plans: {}, confirm: {} };
    renderImagesBody();
    api('/images?websiteId=' + encodeURIComponent(state.site) + '&limit=200').then(function (r) {
      if (seq !== state.imagesSeq) return;
      if (r.status !== 200 || !r.json) {
        state.images.status = 'error';
        state.images.error = (r.json && r.json.error && r.json.error.message) || t('imagesFailed');
        renderImagesBody();
        return;
      }
      var pageUrl = String((state.record && state.record.url) || '/');
      var rows = (r.json.rows || []).filter(function (row) { return String(row.pageUrl || '') === pageUrl; });
      state.images = {
        key: key, status: 'ready', rows: rows, totals: r.json.totals || null,
        capability: r.json.capability || null, root: r.json.root || null, error: '',
        plans: (state.images && state.images.plans) || {}, confirm: {}
      };
      renderImagesBody();
      if (state.pendingImage) { var pending = state.pendingImage; state.pendingImage = null; selectImageRow(pending); }
    }).catch(function () {
      if (seq !== state.imagesSeq) return;
      state.images.status = 'error';
      state.images.error = t('network');
      renderImagesBody();
    });
  }

  function renderImagesBody() {
    var host = imagesBody();
    if (host) host.innerHTML = imagesBodyHtml();
  }

  function imagesPanelHtml() {
    return '<div class="ye-panel-head"><h3>' + esc(t('imagesTitle')) + '</h3><span class="ye-grow"></span>'
      + '<button type="button" class="ye-btn ye-small ye-ghost" data-action="images-reload" aria-label="' + esc(t('imagesLoading')) + '" title="' + esc(t('imagesLoading')) + '">⟳</button></div>'
      + '<div data-el="images-body">' + imagesBodyHtml() + '</div>';
  }

  function imagesBodyHtml() {
    var st = state.images;
    if (!st || st.status === 'loading') return '<p class="ye-empty">' + esc(t('imagesLoading')) + '</p>';
    if (st.status === 'error') return '<p class="ye-empty">' + esc(st.error || t('imagesFailed')) + '</p>';
    var totals = st.totals || {};
    var problems = st.rows.filter(function (row) { return row.severity === 'problem'; }).length;
    var head = '<div class="ye-img-toolbar"><span class="ye-counter">' + esc(t('imagesPage')) + ': ' + esc(st.rows.length)
      + (problems ? ' · ' + esc(problems + ' ' + t('imagesWithProblems')) : '')
      + '</span><span class="ye-grow"></span>'
      + '<span class="ye-counter">' + esc(t('imagesSiteTotal')) + ': ' + esc(totals.occurrences == null ? '—' : totals.occurrences) + '</span></div>';
    if (!st.root || !st.root.known) head += '<p class="ye-empty">' + esc(t('imageNoRoot')) + '</p>';
    if (!st.rows.length) {
      return head + '<p class="ye-empty">' + esc(t('imagesNone')) + '<br><span class="ye-hint">' + esc(t('imagesNoneWhy')) + '</span></p>';
    }
    return head + '<div class="ye-img-list">' + st.rows.map(imgRowHtml).join('') + '</div>'
      + '<p class="ye-img-note">' + esc(t('imageSelectHint')) + '</p>';
  }

  function bytesLabel(n) {
    var v = num(n);
    if (v == null) return '—';
    if (v < 1024) return v + ' B';
    if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
    return (v / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function docImageBySrc(src) {
    var s = rtSurface();
    if (!s) return null;
    var imgs = s.querySelectorAll('img');
    var target = String(src || '');
    var path = target.replace(/^https?:\/\/[^/]+/i, '').replace(/^\.?\//, '');
    for (var i = 0; i < imgs.length; i++) {
      var raw = String(imgs[i].getAttribute('src') || '');
      var p = raw.replace(/^https?:\/\/[^/]+/i, '').replace(/^\.?\//, '');
      if (raw === target || (p && p === path)) return imgs[i];
    }
    return null;
  }

  function captionOf(src) {
    var img = docImageBySrc(src);
    var fig = img && img.closest ? img.closest('figure') : null;
    var cap = fig ? fig.querySelector('figcaption') : null;
    return cap ? textOf(cap) : '';
  }

  function imgRowHtml(row) {
    var file = row.file || null;
    var name = file && file.rel ? file.rel.split('/').pop() : String(row.src || '').split('/').pop();
    var thumb = API + '/images/file?websiteId=' + encodeURIComponent(state.site) + '&src=' + encodeURIComponent(row.src) + '&w=96';
    var cap = captionOf(row.src);
    var plans = (state.images && state.images.plans) || {};
    var plan = plans[row.src] || null;
    var canOptimise = !!(state.images && state.images.capability && state.images.capability.canOptimise);
    var findings = (row.assessments || []).filter(function (a) { return a.state === 'problem' || a.state === 'unknown'; });
    var srcQ = esc(row.src);
    var facts = [];
    if (file) {
      facts.push('<span>' + esc(t('imageSize')) + ': ' + esc(bytesLabel(file.bytes)) + '</span>');
      facts.push('<span>' + esc(t('imageDims')) + ': ' + esc((file.width || '?') + '×' + (file.height || '?')) + '</span>');
      if (file.format) facts.push('<span>' + esc(t('imageFormat')) + ': ' + esc(file.format) + '</span>');
    }
    if (row.widthAttr || row.heightAttr) {
      facts.push('<span><bdi dir="ltr">' + esc((row.widthAttr || '?') + '×' + (row.heightAttr || '?')) + ' (attr)</bdi></span>');
    }
    return '<article class="ye-img-row" data-img-src="' + srcQ + '" data-severity="' + esc(row.severity || '') + '">'
      + '<button type="button" class="ye-img-thumb" data-action="img-select" data-img-src="' + srcQ + '" data-missing="' + (file ? '0' : '1') + '"'
      + ' aria-label="' + esc(name || row.src) + '">'
      + (file ? '<img src="' + esc(thumb) + '" alt="" loading="lazy">' : '🖼')
      + '</button>'
      + '<div class="ye-img-main">'
      + '<div class="ye-img-name"><bdi dir="ltr">' + esc(name || row.src) + '</bdi>'
      + '<span class="ye-pill" data-rating="' + esc(row.severity === 'problem' ? 'bad' : row.severity === 'unknown' ? 'ok' : row.severity === 'ok' ? 'good' : 'none') + '">'
      + esc(row.severity === 'problem' ? t('groupProblems') : row.severity === 'unknown' ? t('unavailable') : row.severity === 'ok' ? t('stateGood') : t('stateNotApplicable')) + '</span>'
      + '</div>'
      + (facts.length ? '<p class="ye-img-facts">' + facts.join('') + '</p>' : '<p class="ye-img-facts">' + esc(t('imageNoFile')) + '</p>')
      + '<div class="ye-img-field"><label for="ye-img-alt-' + esc(String(row.key || row.src).replace(/[^a-zA-Z0-9]/g, '_')) + '">' + esc(t('imageAlt')) + '</label>'
      + '<input class="ye-input" id="ye-img-alt-' + esc(String(row.key || row.src).replace(/[^a-zA-Z0-9]/g, '_')) + '" type="text" data-img-alt="' + srcQ + '" value="' + esc(row.alt == null ? '' : row.alt) + '"></div>'
      + '<div class="ye-img-field"><label for="ye-img-title-' + esc(String(row.key || row.src).replace(/[^a-zA-Z0-9]/g, '_')) + '">' + esc(t('imageTitle')) + '</label>'
      + '<input class="ye-input" id="ye-img-title-' + esc(String(row.key || row.src).replace(/[^a-zA-Z0-9]/g, '_')) + '" type="text" data-img-title="' + srcQ + '" value="' + esc(row.title || '') + '"></div>'
      + '<p class="ye-img-note">' + esc(t('imageCaption')) + ': ' + esc(cap || '—') + '</p>'
      + (findings.length
        ? '<ul class="ye-img-findings">' + findings.map(function (a) {
          return '<li data-state="' + esc(a.state) + '"><span class="ye-dot" aria-hidden="true"></span>' + esc(a.message || a.id) + '</li>';
        }).join('') + '</ul>'
        : '<p class="ye-img-note">' + esc(t('imageNoFindings')) + '</p>')
      + '<div class="ye-img-actions">'
      + (canOptimise && file
        ? '<button type="button" class="ye-btn ye-small" data-action="img-preview" data-img-src="' + srcQ + '">' + esc(t('imageOptimisePreview')) + '</button>'
        : '')
      + (plan
        ? '<button type="button" class="ye-btn ye-small' + (state.images.confirm[row.src] ? ' ye-danger' : '') + '" data-action="img-apply" data-img-src="' + srcQ + '">'
          + esc(state.images.confirm[row.src] ? t('imageApplyConfirm') : t('imageOptimiseApply')) + '</button>'
        : '')
      + '</div>'
      + (plan
        ? '<p class="ye-img-plan">' + esc(t('imagePlanned')) + ': ' + esc(plan.format && plan.format.to ? plan.format.to : 'webp') + ' · '
          + esc(bytesLabel(plan.afterBytes)) + ' · ' + esc(t('imageSaved')) + ' ' + esc(plan.savedPercent) + '% · ' + esc(plan.target || '') + '</p>'
        : (canOptimise ? '' : '<p class="ye-img-note">' + esc(t('imageOptimiseNA')) + ' · ' + esc(t('imageOptimiseNAWhy')) + '</p>'))
      + '</div></article>';
  }

  /** Scroll the Images tab to one row and mark it, opening the tab when it is closed. */
  function selectImageRow(src) {
    if (!src) return;
    if (state.tab !== 'images') setTab('images');
    var host = imagesBody();
    if (!host) return;
    Array.prototype.forEach.call(host.querySelectorAll('.ye-img-row'), function (row) {
      row.removeAttribute('data-active');
    });
    var target = host.querySelector('.ye-img-row[data-img-src="' + String(src).replace(/"/g, '\\"') + '"]');
    if (!target) {
      // the audit may normalise the path; fall back to the basename comparison
      var base = String(src).split('/').pop();
      var all = host.querySelectorAll('.ye-img-row');
      for (var i = 0; i < all.length; i++) {
        if (String(all[i].getAttribute('data-img-src') || '').split('/').pop() === base) { target = all[i]; break; }
      }
    }
    if (!target) return;
    target.setAttribute('data-active', '1');
    try { target.scrollIntoView({ block: 'center' }); } catch (e) { target.scrollIntoView(); }
    var img = docImageBySrc(src);
    if (img) img.classList.add('ye-img-picked');
  }

  /** An alt/title edit here changes the editor's document — the only body this screen can write. */
  function applyImageAttr(src, attr, value) {
    var img = docImageBySrc(src);
    if (!img) { state.error = t('imageNotInDocument'); updateAlerts(); return; }
    state.error = '';
    if (value) img.setAttribute(attr, value); else img.removeAttribute(attr);
    captureDoc();
    setDirty(true);
    updateContentState();
    updateAlerts();
    announce(t('imageAlt') + ': ' + (value || '—'));
  }

  function optimisePreview(src) {
    var row = (state.images.rows || []).filter(function (r) { return r.src === src; })[0] || {};
    api('/images/optimise?websiteId=' + encodeURIComponent(state.site), { method: 'POST', body: { src: row.src, format: 'webp', quality: 72 } }).then(function (r) {
      if (!state.images) return;
      if (r.status !== 200 || !r.json || !r.json.plan) {
        state.images.plans[src] = null;
        state.error = (r.json && r.json.refused && r.json.refused.message) || t('imagesFailed');
        renderImagesBody(); updateAlerts(); return;
      }
      state.images.plans[src] = r.json.plan;
      state.images.confirm[src] = false;
      renderImagesBody();
    }).catch(function () { state.error = t('network'); renderImagesBody(); updateAlerts(); });
  }

  function optimiseApply(src) {
    if (!state.images || !state.images.confirm[src]) {
      if (state.images) { state.images.confirm[src] = true; renderImagesBody(); }
      return;
    }
    var row = (state.images.rows || []).filter(function (r) { return r.src === src; })[0] || {};
    var plan = state.images.plans[src] || {};
    api('/images/optimise/apply?websiteId=' + encodeURIComponent(state.site), {
      method: 'POST',
      body: { src: row.src, format: 'webp', quality: 72, confirm: true, overwrite: false, confirmShared: true }
    }).then(function (r) {
      if (state.images) { state.images.confirm[src] = false; state.images.plans[src] = null; }
      if (r.status !== 200) {
        state.error = (r.json && r.json.refused && r.json.refused.message) || t('imagesFailed');
        renderImagesBody(); updateAlerts(); return;
      }
      state.notice = t('imageApplied') + (plan.target ? ' · ' + plan.target : '');
      if (state.images) state.images.status = 'loading';
      loadImages(true);
      updateAlerts();
    }).catch(function () { state.error = t('network'); updateAlerts(); });
  }

  /* ------------------------------------------------------------------ analysis state line */
  function updateAnalysisState() {
    var node = root.querySelector('[data-el="analysis-state"]');
    if (!node) return;
    node.textContent = state.analysis ? t('stateScored') : t('analysisIdle');
    node.setAttribute('data-state', state.analysis ? 'ready' : 'idle');
  }

  /* ------------------------------------------------------------------ previews */

  function previewsHtml() {
    return '<header><h2 id="ye-preview-title">' + esc(t('preview')) + '</h2></header>'
      + '<div class="ye-body ye-previews" data-preview>' + previewCard('desktop') + previewCard('mobile') + '</div>';
  }

  function previewCard(mode) {
    return '<figure class="ye-preview" data-mode="' + esc(mode) + '">'
      + '<figcaption class="ye-preview-cap">' + esc(mode === 'mobile' ? t('mobile') : t('desktop')) + '</figcaption>'
      + '<div class="ye-serp">'
      + '<div class="ye-url"><span class="ye-favicon" aria-hidden="true"></span><span data-el="pv-url">' + esc(pageUrl()) + '</span></div>'
      + '<div class="ye-title" data-el="pv-title">' + esc(state.fields.title || t('keyphrase')) + '</div>'
      + '<div class="ye-desc" data-el="pv-desc">' + esc(state.fields.description || '—') + '</div>'
      + '</div>'
      + '<div class="ye-preview-meta"><span data-el="pv-title-w"></span><span data-el="pv-desc-w"></span></div>'
      + '</figure>';
  }

  function updatePreviews() {
    var cards = root.querySelectorAll('.ye-preview');
    if (!cards.length) return;
    var url = pageUrl();
    var title = state.fields.title || t('keyphrase');
    var desc = state.fields.description || '—';
    var titleFit = fitPx(title, LIMITS.titlePx);
    var descFit = fitPx(desc, LIMITS.descPx);
    Array.prototype.forEach.call(cards, function (card) {
      var u = card.querySelector('[data-el="pv-url"]');
      if (u) u.textContent = url;
      var tEl = card.querySelector('[data-el="pv-title"]');
      if (tEl) { tEl.textContent = titleFit.text; tEl.setAttribute('data-cut', titleFit.cut ? '1' : '0'); }
      var dEl = card.querySelector('[data-el="pv-desc"]');
      if (dEl) { dEl.textContent = descFit.text; dEl.setAttribute('data-cut', descFit.cut ? '1' : '0'); }
      var tw = card.querySelector('[data-el="pv-title-w"]');
      if (tw) {
        tw.textContent = widthPx(title) + ' / ' + LIMITS.titlePx + ' ' + t('px') + (titleFit.cut ? ' · ' + t('truncatedNote') : '');
        tw.setAttribute('data-over', widthPx(title) > LIMITS.titlePx ? '1' : '0');
      }
      var dw = card.querySelector('[data-el="pv-desc-w"]');
      if (dw) {
        dw.textContent = desc.length + ' / ' + LIMITS.descChars + ' ' + t('chars') + (descFit.cut ? ' · ' + t('truncatedNote') : '');
        dw.setAttribute('data-over', desc.length > LIMITS.descChars ? '1' : '0');
      }
    });
  }

  /* ------------------------------------------------------------------ settings (site defaults) */

  var VARS = ['title', 'sitename', 'sep', 'slug', 'keyphrase', 'excerpt'];
  function varLabel(v) { return t('var' + v.charAt(0).toUpperCase() + v.slice(1)); }

  function contentTypes() {
    var set = { page: true };
    (state.pages || []).forEach(function (p) { if (p.contentType) set[p.contentType] = true; });
    var tpl = (state.settingsDraft && state.settingsDraft.templates) || {};
    Object.keys(tpl).forEach(function (k) { set[k] = true; });
    return Object.keys(set);
  }

  function settingsCard() {
    var d = state.settingsDraft;
    if (!d) return '';
    if (!state.settingsOpen) {
      return '<section class="ye-card ye-settings-summary" id="ye-settings">'
        + '<div class="ye-body ye-row"><strong>' + esc(t('settings')) + '</strong><span class="ye-grow"></span>'
        + '<span class="ye-counter">' + esc(d.name || '—') + (d.sep ? ' · ' + esc(d.sep) : '') + '</span>'
        + '<button type="button" class="ye-btn ye-small" data-action="open-settings">' + esc(t('settings')) + '</button></div></section>';
    }
    var rows = contentTypes().map(function (ty) {
      var row = (d.templates || {})[ty] || {};
      return '<div class="ye-tpl" data-type="' + esc(ty) + '">'
        + '<div class="ye-row"><strong class="ye-code">' + esc(ty) + '</strong></div>'
        + '<label class="ye-sr" for="ye-tpl-t-' + esc(ty) + '">' + esc(t('templates') + ' ' + ty) + '</label>'
        + '<input id="ye-tpl-t-' + esc(ty) + '" class="ye-input" data-sf="tpl-title" data-type="' + esc(ty) + '" placeholder="%%title%% %%sep%% %%sitename%%" value="' + esc(row.title || '') + '">'
        + '<label class="ye-sr" for="ye-tpl-d-' + esc(ty) + '">' + esc(t('defDescription') + ' ' + ty) + '</label>'
        + '<input id="ye-tpl-d-' + esc(ty) + '" class="ye-input" data-sf="tpl-desc" data-type="' + esc(ty) + '" placeholder="%%excerpt%%" value="' + esc(row.description || '') + '">'
        + '</div>';
    }).join('');
    var pv = state.settingsPreview && state.settingsPreview.preview ? state.settingsPreview.preview : null;
    return '<section class="ye-card" id="ye-settings">'
      + '<header><h2>' + esc(t('settings')) + '</h2><span class="ye-grow"></span>'
      + (state.settingsDirty ? '<span class="ye-save" data-state="dirty"><span class="ye-dot" aria-hidden="true"></span>' + esc(t('unsaved')) + '</span>' : '')
      + '<button type="button" class="ye-btn ye-small" data-action="close-settings">' + esc(t('close')) + '</button></header>'
      + '<div class="ye-body">'
      + (state.settingsError ? '<div class="ye-alert" data-kind="error">' + esc(state.settingsError) + '</div>' : '')
      + (state.settingsNotice ? '<div class="ye-alert" data-kind="ok">' + esc(state.settingsNotice) + '</div>' : '')
      + '<div class="ye-row">'
      + '<div class="ye-field ye-grow"><label for="ye-set-name">' + esc(t('siteName')) + '</label><input id="ye-set-name" class="ye-input" data-sf="name" value="' + esc(d.name || '') + '"></div>'
      + '<div class="ye-field"><label for="ye-set-sep">' + esc(t('sep')) + '</label><input id="ye-set-sep" class="ye-input ye-code" data-sf="sep" maxlength="5" value="' + esc(d.sep || ' – ') + '"></div>'
      + '</div>'
      + '<div class="ye-field"><label for="ye-set-base">' + esc(t('baseUrl')) + '</label><input id="ye-set-base" class="ye-input ye-code" data-sf="baseUrl" value="' + esc(d.baseUrl || '') + '"></div>'
      + '<div class="ye-field"><label for="ye-set-title">' + esc(t('defTitle')) + '</label><input id="ye-set-title" class="ye-input" data-sf="def-title" value="' + esc((d.defaults && d.defaults.title) || '') + '"></div>'
      + '<div class="ye-field"><label for="ye-set-desc">' + esc(t('defDescription')) + '</label><input id="ye-set-desc" class="ye-input" data-sf="def-description" value="' + esc((d.defaults && d.defaults.description) || '') + '"></div>'
      + '<div class="ye-field"><span class="ye-field-label">' + esc(t('templates')) + '</span>'
      + '<div class="ye-vars">' + VARS.map(function (v) {
        return '<button type="button" class="ye-btn ye-var" data-var="%%' + v + '%%" title="' + esc(varLabel(v)) + '">%%' + esc(v) + '%%</button>';
      }).join('') + '</div>'
      + rows + '</div>'
      + '<div class="ye-field"><span class="ye-field-label">' + esc(t('previewResolved')) + '</span>'
      + '<div class="ye-preview" data-mode="desktop" id="ye-settings-preview">'
      + '<div class="ye-url"><span data-el="svp-url">' + esc((pv && pv.canonical && pv.canonical.value) || '') + '</span></div>'
      + '<div class="ye-title" data-el="svp-title">' + esc((pv && pv.title && pv.title.value) || '—') + '</div>'
      + '<div class="ye-desc" data-el="svp-desc">' + esc((pv && pv.description && pv.description.value) || '—') + '</div>'
      + '</div></div>'
      + '<div class="ye-actions ye-actions-plain">'
      + '<button type="button" class="ye-btn ye-primary" data-action="save-settings"' + (state.settingsSaving ? ' disabled' : '') + '>' + esc(t('saveSettings')) + '</button>'
      + '</div></div></section>';
  }

  /* ------------------------------------------------------------------ login */

  function renderLogin() {
    root.innerHTML = '<div class="ye-login">'
      + '<section class="ye-card">'
      + '<header><h2>' + esc(t('login')) + '</h2></header>'
      + '<div class="ye-body">'
      + (state.error ? '<div class="ye-alert" data-kind="error" role="alert">' + esc(state.error) + '</div>' : '')
      + '<div class="ye-field"><label for="ye-email">' + esc(t('email')) + '</label><input id="ye-email" class="ye-input" type="email" autocomplete="username"></div>'
      + '<div class="ye-field"><label for="ye-password">' + esc(t('password')) + '</label><input id="ye-password" class="ye-input" type="password" autocomplete="current-password"></div>'
      + '<button type="button" class="ye-btn ye-primary" data-action="login">' + esc(t('signIn')) + '</button>'
      + '</div></section></div>';
  }

  /* ------------------------------------------------------------------ modal */

  function closeModal() {
    if (state.modal && state.modal.parentNode) state.modal.parentNode.removeChild(state.modal);
    state.modal = null;
    if (state.modalReturnFocus && state.modalReturnFocus.focus) {
      try { state.modalReturnFocus.focus(); } catch (e) { /* the opener may be gone after a re-render */ }
    }
    state.modalReturnFocus = null;
  }

  function openModal(html, opts) {
    closeModal();
    opts = opts || {};
    var wrap = document.createElement('div');
    wrap.className = 'ye-modal';
    wrap.setAttribute('data-modal', opts.name || 'dialog');
    wrap.innerHTML = '<div class="ye-card ye-modal-card" role="dialog" aria-modal="true" aria-labelledby="ye-modal-title">'
      + html + '</div>';
    state.modalReturnFocus = document.activeElement;
    document.body.appendChild(wrap);
    state.modal = wrap;
    wrap.addEventListener('click', function (e) {
      if (e.target === wrap) { closeModal(); return; }
      onDelegatedClick(e);                                       // actions inside the dialog are ours too
    });
    wrap.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
      if (e.key !== 'Tab') return;
      var focusables = wrap.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      if (!focusables.length) return;
      var first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    var target = wrap.querySelector('[data-autofocus]') || wrap.querySelector('button, input');
    if (target) target.focus();
    return wrap;
  }

  function confirmDiscard(then) {
    if (!state.dirty) return then();
    openModal('<header><h2 id="ye-modal-title">' + esc(t('discardAsk')) + '</h2></header>'
      + '<div class="ye-body"><p class="ye-modal-text">' + esc(t('discardExplain')) + '</p></div>'
      + '<div class="ye-actions">'
      + '<button type="button" class="ye-btn" data-modal-cancel data-autofocus>' + esc(t('keepEditing')) + '</button>'
      + '<span class="ye-grow"></span>'
      + '<button type="button" class="ye-btn ye-danger" data-modal-discard>' + esc(t('discardContinue')) + '</button>'
      + '</div>', { name: 'discard' });
    var wrap = state.modal;
    wrap.querySelector('[data-modal-cancel]').addEventListener('click', closeModal);
    wrap.querySelector('[data-modal-discard]').addEventListener('click', function () {
      closeModal();
      setDirty(false);
      then();
    });
  }

  /* ------------------------------------------------------------------ revisions */

  function openRevisions() {
    var rows = (state.revs || []).slice().sort(function (a, b) {
      var sa = num(a.seq) == null ? -1 : a.seq, sb = num(b.seq) == null ? -1 : b.seq;
      return sb - sa;
    });
    var body = rows.length ? '<ul class="ye-revs">' + rows.map(function (r) {
      var from = r.fromVersion != null ? r.fromVersion : (num(r.version) != null ? r.version : null);
      var to = r.toVersion != null ? r.toVersion : null;
      return '<li class="ye-rev" data-rev="' + esc(r.id) + '">'
        + '<div class="ye-rev-main">'
        + '<span class="ye-rev-when">' + esc(fmtDate(r.at || r.createdAt)) + '</span>'
        + '<span class="ye-rev-versions">' + esc(t('revisionNo')) + ' v' + esc(from == null ? '—' : from) + (to != null ? ' → v' + esc(to) : '')
        + (r.source ? ' · ' + esc(r.source) : '') + '</span>'
        + '</div>'
        + '<button type="button" class="ye-btn ye-small ye-danger" data-action="rollback" data-rev-id="' + esc(r.id) + '">' + esc(t('rollback')) + '</button>'
        + '</li>';
    }).join('') + '</ul>' : '<p class="ye-empty">' + esc(t('noRevs')) + '</p>';
    openModal('<header><h2 id="ye-modal-title">' + esc(t('revs')) + '</h2><span class="ye-grow"></span>'
      + '<span class="ye-counter">' + esc(t('calendarNote')) + '</span></header>'
      + '<div class="ye-body ye-modal-scroll">' + body + '</div>'
      + '<div class="ye-actions"><button type="button" class="ye-btn" data-modal-cancel data-autofocus>' + esc(t('close')) + '</button></div>',
      { name: 'revisions' });
    state.modal.querySelector('[data-modal-cancel]').addEventListener('click', closeModal);
  }

  function askRollback(revId) {
    var rev = (state.revs || []).filter(function (r) { return r.id === revId; })[0] || {};
    openModal('<header><h2 id="ye-modal-title">' + esc(t('rollbackAsk')) + '</h2></header>'
      + '<div class="ye-body">'
      + '<p class="ye-modal-text">' + esc(t('rollbackExplain')) + '</p>'
      + '<p class="ye-counter">' + esc(fmtDate(rev.at)) + (rev.fromVersion != null ? ' · v' + esc(rev.fromVersion) : '') + '</p>'
      + '</div>'
      + '<div class="ye-actions">'
      + '<button type="button" class="ye-btn" data-modal-cancel data-autofocus>' + esc(t('cancel')) + '</button>'
      + '<span class="ye-grow"></span>'
      + '<button type="button" class="ye-btn ye-primary" data-modal-confirm>' + esc(t('confirm')) + '</button>'
      + '</div>', { name: 'rollback' });
    var wrap = state.modal;
    wrap.querySelector('[data-modal-cancel]').addEventListener('click', closeModal);
    wrap.querySelector('[data-modal-confirm]').addEventListener('click', function () {
      var btn = wrap.querySelector('[data-modal-confirm]');
      btn.disabled = true;
      api('/websites/' + encodeURIComponent(state.site) + '/pages/' + encodeURIComponent(state.pageId) + '/rollback',
        { method: 'POST', body: { revisionId: revId } }).then(function (r) {
          closeModal();
          if (r.status !== 200) {
            state.error = (r.json && r.json.error && r.json.error.message) || t('forbidden');
            updateAlerts();
            return;
          }
          state.notice = t('rollbackDone') + (r.json && r.json.revision ? ' · ' + r.json.revision : '');
          state.dirty = false;
          loadPage(state.pageId).then(function () {
            // loadPage clears the notices, so the confirmation is announced after the record reloads.
            state.notice = t('rollbackDone') + (r.json && r.json.revision ? ' · ' + r.json.revision : '');
            updateAlerts();
            announce(state.notice);
          });
        }).catch(function () { closeModal(); state.error = t('network'); updateAlerts(); });
    });
  }

  /* ------------------------------------------------------------------ behaviour */

  function setDirty(on) {
    state.dirty = !!on;
    updateSaveState();
  }

  function announce(text) {
    var node = root.querySelector('[data-el="announcer"]');
    if (node) node.textContent = text;
  }

  function onFieldInput(el) {
    var name = el.getAttribute('data-f');
    if (name === 'content') { onSourceInput(el); return; }
    if (name === 'h1') {
      state.fields.h1 = el.value;
      state.doc = documentOf(state.fields.h1, state.contentHtml);
      state.content = state.doc.text;
      updateContentState();
      setDirty(true);
      scheduleAnalysis();
      return;
    }
    state.fields[name] = el.value;
    if (name === 'title' || name === 'description' || name === 'slug') updatePreviews();
    updateMeters();
    setDirty(true);
    scheduleAnalysis();
  }

  function onKpPhraseInput(el) {
    var i = Number(el.getAttribute('data-kpi'));
    var kp = state.extraKeyphrases[i];
    if (!kp) return;
    var value = el.value;
    // Compatibility layer: a paste like `phrase | syn1, syn2` becomes a phrase plus chips. The user
    // never has to type that syntax — it is only tolerated so notes pasted from old tools keep working.
    if (value.indexOf('|') >= 0) {
      var parts = value.split('|');
      kp.phrase = (parts.shift() || '').trim();
      parts.join('|').split(',').map(function (x) { return x.trim(); }).filter(Boolean).forEach(function (syn) {
        if (!isDuplicateSynonym(syn, i)) kp.synonyms.push(syn);
      });
      el.value = kp.phrase;
      rerenderKpBlock();
    } else {
      kp.phrase = value;
    }
    setDirty(true);
    scheduleAnalysis();
  }

  function isDuplicateSynonym(value, index) {
    var v = String(value || '').trim().toLowerCase();
    if (!v) return true;
    if ((state.fields.keyphrase || '').trim().toLowerCase() === v) return true;
    return state.extraKeyphrases.some(function (kp, idx) {
      if (idx !== index && String(kp.phrase || '').trim().toLowerCase() === v) return true;
      return (kp.synonyms || []).some(function (syn) { return String(syn).toLowerCase() === v; });
    });
  }

  function addSynonym(index) {
    var kp = state.extraKeyphrases[index];
    if (!kp) return;
    var input = root.querySelector('[data-kp-syn="' + index + '"]');
    var value = input ? input.value.trim() : '';
    if (!value) return;
    if (!isDuplicateSynonym(value, index)) kp.synonyms = (kp.synonyms || []).concat([value]);
    rerenderKpBlock();
    var next = root.querySelector('[data-kp-syn="' + index + '"]');
    if (next) next.focus();
    setDirty(true);
    scheduleAnalysis();
  }

  function delSynonym(index, synIndex) {
    var kp = state.extraKeyphrases[index];
    if (!kp || !kp.synonyms) return;
    kp.synonyms.splice(synIndex, 1);
    rerenderKpBlock();
    setDirty(true);
    scheduleAnalysis();
  }

  function addKeyphrase() {
    state.extraKeyphrases.push({ phrase: '', synonyms: [] });
    rerenderKpBlock();
    var input = root.querySelector('[data-kp-field="phrase"][data-kpi="' + (state.extraKeyphrases.length - 1) + '"]');
    if (input) input.focus();
    setDirty(true);
  }

  function removeKeyphrase(index) {
    state.extraKeyphrases.splice(index, 1);
    rerenderKpBlock();
    setDirty(true);
    scheduleAnalysis();
  }

  function rerenderKpBlock() {
    var block = root.querySelector('#ye-kp-block');
    if (block) block.innerHTML = kpBlockHtml();
  }

  function scheduleAnalysis() {
    if (state.analysisTimer) clearTimeout(state.analysisTimer);
    state.analysisTimer = setTimeout(runAnalysis, 450);
  }

  function runAnalysis() {
    if (!state.pageId || !state.site) return;
    captureDoc();
    var doc = state.doc || documentOf(state.fields.h1, textToHtml(state.content));
    if (!String(doc.text || '').trim()) return;                    // nothing to analyse: no fabricated score
    var seq = ++state.analysisSeq;
    if (state.analysisInFlight) { try { state.analysisInFlight.abort(); } catch (e) { /* already settled */ } }
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    state.analysisInFlight = ctrl;
    var body = {
      // The text projection: what the engine tokenises for words/sentences/paragraphs.
      content: doc.text,
      keyphrase: state.fields.keyphrase,
      title: state.fields.title,
      description: state.fields.description,
      slug: state.fields.slug,
      lang: state.lang,
      keyphrases: state.extraKeyphrases.filter(function (k) { return String(k.phrase || '').trim(); }),
      // Structure, not a flattened string: headings with their levels in document order, the anchor
      // text of every link (with its host, so internal/external can be counted) and the alt text of
      // every image. These are the fields the analysis route already accepts, and they are what make
      // h1 / emptyHeadings / links / images describe THIS document.
      headings: doc.headingLines,
      alts: doc.images.map(function (i) { return i.alt; }),
      anchors: doc.links.map(function (l) { return l.text; }),
      anchorHosts: doc.links.map(function (l) { return l.host; }),
      // The block structure the arrays above are derived from, sent alongside them so the request
      // itself carries paragraphs/tables/quotes rather than only text. Additive: the route reads the
      // keys it knows and ignores this one.
      structure: {
        direction: state.docDir,
        paragraphs: doc.paragraphs,
        words: doc.words,
        headings: doc.headings,
        blocks: doc.blocks,
        links: doc.links.map(function (l) { return { href: l.href, text: l.text, external: l.external, host: l.host }; }),
        images: doc.images.map(function (i) { return { src: i.src, alt: i.alt, hasAlt: i.hasAlt }; })
      }
    };
    var progress = root.querySelector('[data-el="analysis-state"]');
    if (progress) progress.textContent = t('analysisRunning');
    api('/websites/' + encodeURIComponent(state.site) + '/pages/' + encodeURIComponent(state.pageId) + '/analysis',
      { method: 'POST', body: body, signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) {
        if (seq !== state.analysisSeq) return;                    // an older response never overwrites a newer one
        if (r.status === 200 && r.json) {
          state.analysis = r.json;
          state.error = '';
          renderRegions();
        } else if (r.status === 401) {
          state.user = null; state.error = t('loginRequired'); render();
        } else if (r.status === 403) {
          state.error = (r.json && r.json.error && r.json.error.code === 'CSRF_FAILED') ? t('loginRequired') : t('forbidden');
          updateAlerts();
        } else if (r.status !== 499) {
          state.error = t('analysisFailed');
          updateAlerts();
        }
      })
      .catch(function (e) {
        if (seq !== state.analysisSeq || (e && e.name === 'AbortError')) return;
        state.error = t('network');
        updateAlerts();
      });
  }

  /** Patch the regions an analysis or a save can change, without re-rendering the inputs. */
  function renderRegions() {
    var scores = root.querySelector('#ye-scores');
    if (scores) scores.outerHTML = scoresHtml();
    var kp = root.querySelector('#ye-kpresults');
    if (kp) kp.innerHTML = kpResultsHtml();
    var assess = root.querySelector('#ye-assessments');
    if (assess) assess.innerHTML = assessmentsHtml();
    var read = root.querySelector('[data-el="readability-body"]');
    if (read) read.innerHTML = readabilityBodyHtml();
    var tech = root.querySelector('[data-el="technical-body"]');
    if (tech) tech.innerHTML = technicalBodyHtml();
    updateAnalysisState();
    updateMeters();
    updatePreviews();
    updateSaveState();
    updateContentState();
    updateAlerts();
  }

  /* ------------------------------------------------------------------ data flow */

  function login() {
    var emailEl = root.querySelector('#ye-email');
    var passEl = root.querySelector('#ye-password');
    state.error = '';
    api('/auth/login', { method: 'POST', body: { email: emailEl ? emailEl.value : '', password: passEl ? passEl.value : '' } })
      .then(function (r) {
        if (r.status === 202) { state.error = t('mfa'); return render(); }
        if (r.status !== 200 || !r.json) {
          state.error = (r.json && r.json.error && r.json.error.message) || t('unauthorized');
          return render();
        }
        state.csrf = r.json.csrf || '';
        return boot();
      })
      .catch(function () { state.error = t('network'); render(); });
  }

  function boot() {
    return api('/auth/state').then(function (s) {
      if (s.status !== 200 || (s.json && s.json.requiresAuth)) { state.user = null; return renderLogin(); }
      state.user = { id: 'session' };
      state.csrf = (s.json && s.json.csrf) || '';               // the session's token, needed for POST/PUT
      return api('/websites').then(function (w) {
        state.sites = (w.json && w.json.rows) || [];
        if (!state.sites.length) { state.error = t('noSites'); render(); return; }
        var params = new URLSearchParams(location.search);
        var wantedSite = params.get('site');
        var wantedPage = params.get('page');
        var site = state.sites.filter(function (x) { return x.id === wantedSite; })[0];
        return selectSite(site ? site.id : state.sites[0].id, wantedPage);
      });
    }).catch(function () { state.error = t('network'); render(); });
  }

  function selectSite(id, wantedPage) {
    state.site = id;
    state.pages = []; state.pagesLoadedFor = null; state.pageId = null; state.record = null; state.analysis = null;
    state.extraKeyphrases = [];
    state.fields = { keyphrase: '', title: '', slug: '', description: '', h1: '' };
    state.content = '';
    state.contentHtml = ''; state.contentBaseHtml = ''; state.doc = null;
    state.draft = null; state.draftPending = null; state.source = null; state.baseRegion = null;
    state.editMode = 'visual'; state.contentNotice = ''; state.contentConflict = false;
    setDirty(false);
    loadSettings();
    return api('/websites/' + encodeURIComponent(id) + '/pages?limit=200').then(function (r) {
      state.pages = (r.json && r.json.rows) || [];
      state.pagesLoadedFor = id;
      if (!state.pages.length) { state.error = t('noPages'); render(); return; }
      var page = state.pages.filter(function (p) { return p.id === wantedPage; })[0] || state.pages[0];
      return selectPage(page.id);
    }).catch(function () { state.error = t('network'); render(); });
  }

  function selectPage(id) {
    confirmDiscard(function () {
      state.pageId = id;
      syncUrl();
      loadPage(id);
    });
  }

  function syncUrl() {
    try {
      var url = new URL(location.href);
      if (state.site) url.searchParams.set('site', state.site);
      if (state.pageId) url.searchParams.set('page', state.pageId);
      url.searchParams.set('lang', state.lang);
      history.replaceState(null, '', url.toString());
    } catch (e) { /* history may be unavailable inside an embedded frame */ }
  }

  function loadPage(id) {
    if (!id) return Promise.resolve();
    state.images = null; state.pendingImage = null; state.imagesSeq += 1;
    return api('/websites/' + encodeURIComponent(state.site) + '/pages/' + encodeURIComponent(id)).then(function (r) {
      if (r.status === 404) { state.error = t('notFound'); return render(); }
      if (r.status === 401) { state.user = null; return renderLogin(); }
      if (r.status === 403) { state.error = t('unauthorized'); return render(); }
      if (r.status !== 200 || !r.json) { state.error = t('network'); return render(); }
      var rec = r.json.record || {};
      state.record = rec;
      state.fields = {
        keyphrase: rec.keyphrase || '',
        title: rec.title || '',
        slug: rec.slug || (rec.url || '').replace(/^\//, ''),
        description: rec.description || ''
      };
      // Persisted extra keyphrases load with the record, so editing continues where the last save left off.
      state.extraKeyphrases = Array.isArray(rec.keyphrases) ? rec.keyphrases.map(function (k) {
        return { phrase: k.phrase || '', synonyms: (k.synonyms || []).slice() };
      }).filter(function (k) { return k.phrase; }) : [];
      var storedText = rec.content || rec.text || '';
      var storedHeadings = Array.isArray(rec.headings) ? rec.headings : [];
      var h1 = '';
      storedHeadings.forEach(function (h) {
        if (!h1 && h && (Number(h.level) === 1 || h.tag === 'h1')) h1 = String(h.text || '');
      });
      state.fields.h1 = h1;
      // A scanned record's text starts with the page's H1 (the scanner stored the article text as a
      // flat string). The H1 is now its own field, so that line is dropped instead of being counted
      // twice — once as the document heading and once as the first paragraph.
      if (h1 && storedText.split(/\r?\n/).map(function (s) { return s.trim(); })[0] === h1.trim()) {
        storedText = storedText.split(/\r?\n/).slice(1).join('\n').replace(/^\s*\n/, '');
      }
      state.contentHtml = textToHtml(storedText);
      state.contentBaseHtml = state.contentHtml;
      state.content = storedText;
      state.doc = documentOf(state.fields.h1, state.contentHtml);
      state.docDir = /^ar/i.test(String(rec.locale || '')) ? 'rtl' : (/^en/i.test(String(rec.locale || '')) ? 'ltr' : (state.lang === 'ar' ? 'rtl' : 'ltr'));
      state.editMode = 'visual';
      state.source = null; state.baseRegion = null; state.contentNotice = ''; state.contentConflict = false;
      // A draft from an earlier visit is offered, never applied behind the author's back.
      var draft = readDraft();
      state.draft = draft && draft.html === state.contentBaseHtml ? null : draft;
      state.draftPending = state.draft ? state.draft : null;
      state.conflict = false; state.error = ''; state.notice = ''; state.dirty = false;
      state.pickerOpen = false;
      render();
      return loadRevisions().then(function () {
        announce(t('revs') + ': ' + state.revs.length);
        if (state.doc && state.doc.text) runAnalysis();
        return probeContentSource();
      });
    }).catch(function () { state.error = t('network'); render(); });
  }

  function loadSettings() {
    if (!state.site) return Promise.resolve();
    return api('/websites/' + encodeURIComponent(state.site) + '/settings').then(function (r) {
      if (r.status !== 200 || !r.json) return;
      state.settings = r.json.settings || {};
      state.settingsDraft = JSON.parse(JSON.stringify(state.settings));
      state.settingsDirty = false; state.settingsError = '';
      patchSettingsCard();                                       // not render(): typing must not lose focus
      previewSettings();
    }).catch(function () { /* a site without settings still edits */ });
  }

  /** Replace only the site-settings card, so an arriving response never re-renders the fields. */
  function patchSettingsCard() {
    if (!state.user) return;
    var node = root.querySelector('#ye-settings');
    if (!node) return;
    var host = document.createElement('div');
    host.innerHTML = settingsCard();
    var next = host.firstElementChild;
    if (next) node.parentNode.replaceChild(next, node);
  }

  function onSettingsInput(el) {
    var f = el.getAttribute('data-sf'), ty = el.getAttribute('data-type');
    var d = state.settingsDraft;
    if (!d) return;
    d.defaults = d.defaults || {};
    d.templates = d.templates || {};
    if (f === 'name') d.name = el.value;
    else if (f === 'baseUrl') d.baseUrl = el.value;
    else if (f === 'sep') d.sep = el.value;
    else if (f === 'def-title') d.defaults.title = el.value;
    else if (f === 'def-description') d.defaults.description = el.value;
    else if (f === 'tpl-title') { d.templates[ty] = d.templates[ty] || {}; d.templates[ty].title = el.value; }
    else if (f === 'tpl-desc') { d.templates[ty] = d.templates[ty] || {}; d.templates[ty].description = el.value; }
    state.settingsDirty = true;
    scheduleSettingsPreview();
  }

  function scheduleSettingsPreview() {
    if (state.previewTimer) clearTimeout(state.previewTimer);
    state.previewTimer = setTimeout(previewSettings, 350);
  }

  function previewSettings() {
    var d = state.settingsDraft;
    if (!d || !state.site) return;
    api('/websites/' + encodeURIComponent(state.site) + '/settings/preview', {
      method: 'POST',
      body: {
        name: d.name, baseUrl: d.baseUrl, sep: d.sep, defaults: d.defaults, templates: d.templates,
        // demonstrate what the template itself produces: a page value would (correctly) win
        sample: {
          title: '', slug: (state.record && state.record.slug) || '',
          keyphrase: state.fields.keyphrase || '',
          contentType: (state.record && state.record.contentType) || 'page', excerpt: ''
        }
      }
    }).then(function (r) {
      if (r.status !== 200 || !r.json) return;
      state.settingsPreview = r.json;
      var box = root.querySelector('#ye-settings-preview');
      if (!box) return;
      var tEl = box.querySelector('[data-el="svp-title"]');
      var dEl = box.querySelector('[data-el="svp-desc"]');
      var uEl = box.querySelector('[data-el="svp-url"]');
      if (tEl) tEl.textContent = (r.json.preview.title && r.json.preview.title.value) || '—';
      if (dEl) dEl.textContent = (r.json.preview.description && r.json.preview.description.value) || '—';
      if (uEl) uEl.textContent = (r.json.preview.canonical && r.json.preview.canonical.value) || '';
    }).catch(function () { /* the preview is an aid, not a save */ });
  }

  function saveSettings() {
    var d = state.settingsDraft;
    if (!d || state.settingsSaving) return;
    state.settingsSaving = true; state.settingsError = ''; state.settingsNotice = '';
    patchSettingsCard();
    api('/websites/' + encodeURIComponent(state.site) + '/settings', {
      method: 'PUT',
      body: { name: d.name, baseUrl: d.baseUrl, sep: d.sep, defaults: d.defaults, templates: d.templates }
    }).then(function (r) {
      state.settingsSaving = false;
      if (r.status === 403) { state.settingsError = t('readOnly'); return patchSettingsCard(); }
      if (r.status === 401) { state.user = null; return renderLogin(); }
      if (r.status === 400) { state.settingsError = (r.json && r.json.error && r.json.error.message) || t('settingsError'); return patchSettingsCard(); }
      if (r.status !== 200 || !r.json) { state.settingsError = t('settingsError'); return patchSettingsCard(); }
      state.settings = r.json.settings;
      state.settingsDraft = JSON.parse(JSON.stringify(r.json.settings));
      state.settingsDirty = false;
      state.settingsNotice = t('settingsSaved');
      patchSettingsCard();
      previewSettings();
    }).catch(function () { state.settingsSaving = false; state.settingsError = t('network'); patchSettingsCard(); });
  }

  function loadRevisions() {
    if (!state.pageId) return Promise.resolve();
    return api('/websites/' + encodeURIComponent(state.site) + '/pages/' + encodeURIComponent(state.pageId) + '/revisions').then(function (r) {
      state.revs = (r.json && r.json.rows) || [];
    }).catch(function () { state.revs = []; });
  }

  function save() {
    if (!state.pageId || state.saving) return;
    captureDoc();
    state.saving = true; state.error = ''; state.notice = ''; state.conflict = false;
    updateSaveState();
    updateAlerts();
    var version = state.record && state.record.version != null ? state.record.version : null;
    var headers = {};
    if (version != null) headers['if-match'] = '"v' + version + '"';   // an older write never wins
    // The heading outline is stored with the record (the store's WRITABLE list accepts it), so the
    // structure survives a reload and lands in the revision — the one part of the document this
    // build's API can persist. `content` is deliberately absent: there is no write path for the body.
    var headings = state.doc ? state.doc.headings : [];
    var bodyNotWritten = !!state.contentHtml && state.contentHtml !== state.contentBaseHtml;
    // The body has nowhere to be written here, so the local draft is snapshotted with the save:
    // a reload can then offer exactly the text this revision was made against.
    if (bodyNotWritten) saveDraft(false);
    api('/websites/' + encodeURIComponent(state.site) + '/pages/' + encodeURIComponent(state.pageId), {
      method: 'PUT', headers: headers,
      body: {
        title: state.fields.title,
        description: state.fields.description,
        keyphrase: state.fields.keyphrase,
        keyphrases: state.extraKeyphrases.filter(function (k) { return String(k.phrase || '').trim(); }),
        slug: state.fields.slug,
        headings: headings
      }
    }).then(function (r) {
      state.saving = false;
      if (r.status === 409) {
        state.conflict = true; state.notice = ''; state.error = '';
        updateSaveState(); updateAlerts(); return;
      }
      if (r.status === 400) {
        var msg = (r.json && r.json.error && r.json.error.message) || '';
        state.error = (/plugin/i.test(msg) ? t('veto') + ': ' : '') + msg;
        updateSaveState(); updateAlerts(); return;
      }
      if (r.status === 401) { state.user = null; return renderLogin(); }
      if (r.status === 403) {
        var c403 = r.json && r.json.error && r.json.error.code;
        state.error = c403 === 'CSRF_FAILED' ? t('loginRequired') : t('unauthorized');
        updateSaveState(); updateAlerts(); return;
      }
      if (r.status !== 200 || !r.json) {
        state.error = t('network'); updateSaveState(); updateAlerts(); return;
      }
      var rec = r.json.record || {};
      var revision = r.json.revision || null;
      state.record = Object.assign({}, state.record, rec, { version: rec.version });
      state.dirty = false;
      state.notice = (state.record.version != null ? tv('savedRev', { v: state.record.version }) : t('saved'))
        + (revision ? ' · ' + revision : '')
        // Never let "saved" mean "published": the body has no write path here, and the sentence
        // says so whenever the document differs from what the source actually holds.
        + (bodyNotWritten ? ' · ' + t('metadataOnly') : '');
      renderRegions();
      loadRevisions();
      announce(state.notice);
    }).catch(function () {
      state.saving = false; state.error = t('network'); updateSaveState(); updateAlerts();
    });
  }

  function discard() {
    state.dirty = false;
    loadPage(state.pageId);
  }

  /* ------------------------------------------------------------------ events (delegated) */

  root.addEventListener('click', onDelegatedClick);

  /** Toolbar buttons act on the selection, so a mousedown must never move the caret. */
  root.addEventListener('mousedown', function (event) {
    var el = event.target && event.target.closest ? event.target.closest('[data-rt]') : null;
    if (!el) return;
    event.preventDefault();
  });

  root.addEventListener('click', function (event) {
    var tab = event.target && event.target.closest ? event.target.closest('[data-tab]') : null;
    if (tab) { setTab(tab.getAttribute('data-tab')); return; }
    var el = event.target && event.target.closest ? event.target.closest('[data-rt]') : null;
    if (!el) return;
    rtCommand(el.getAttribute('data-rt'));
  });

  function cycleTheme() {
    var order = ['light', 'dark', 'system'];
    var next = order[(order.indexOf(THEME_MODE) + 1) % order.length];
    writeThemeCookie(next);
    applyTheme(next);
    announce(t('theme') + ': ' + t(next === 'dark' ? 'themeDark' : next === 'light' ? 'themeLight' : 'themeSystem'));
  }

  document.addEventListener('selectionchange', function () {
    var s = rtSurface();
    if (!s) return;
    var sel = window.getSelection && window.getSelection();
    if (!sel || !sel.rangeCount) return;
    if (!s.contains(sel.getRangeAt(0).commonAncestorContainer)) return;
    rememberRange();
    updateToolbarState();
  });

  function onDelegatedClick(event) {
    var el = event.target.closest('[data-action], [data-var]');
    if (!el) return;

    if (el.hasAttribute('data-var')) {
      var f = state.focusVar;
      if (!f || !f.el) return;
      var token = el.getAttribute('data-var');
      var input = f.el;
      var start = input.selectionStart == null ? input.value.length : input.selectionStart;
      var end = input.selectionEnd == null ? start : input.selectionEnd;
      input.value = input.value.slice(0, start) + token + input.value.slice(end);
      input.focus();
      if (input.setSelectionRange) input.setSelectionRange(start + token.length, start + token.length);
      onSettingsInput(input);
      return;
    }

    var action = el.getAttribute('data-action');
    if (action === 'lang') {
      var lang = el.getAttribute('data-lang');
      if (lang === state.lang) return;
      state.lang = lang === 'en' ? 'en' : 'ar';
      document.documentElement.lang = state.lang;
      document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr';
      syncUrl();
      render();
      return;
    }
    if (action === 'toggle-picker') {
      state.pickerOpen = !state.pickerOpen;
      var existing = root.querySelector('#ye-picker');
      if (state.pickerOpen && !existing) { state.pickerQuery = ''; render(); return; }
      if (state.pickerOpen) { focusPicker(); return; }
      if (existing) {
        existing.remove();
        var btn = root.querySelector('[data-action="toggle-picker"]');
        if (btn) { btn.setAttribute('aria-expanded', 'false'); btn.focus(); }
      }
      return;
    }
    if (action === 'close-picker') {
      state.pickerOpen = false;
      render();
      var trigger = root.querySelector('[data-action="toggle-picker"]');
      if (trigger) trigger.focus();
      return;
    }
    if (action === 'pick-page') { selectPage(el.getAttribute('data-page-id')); return; }
    if (action === 'save') { save(); return; }
    if (action === 'theme') { cycleTheme(); return; }
    if (action === 'show-preview') { setTab('social'); return; }
    if (action === 'reanalyze') { runAnalysis(); return; }
    if (action === 'images-reload') { loadImages(true); return; }
    if (action === 'img-select') { selectImageRow(el.getAttribute('data-img-src')); return; }
    if (action === 'img-preview') { optimisePreview(el.getAttribute('data-img-src')); return; }
    if (action === 'img-apply') { optimiseApply(el.getAttribute('data-img-src')); return; }
    if (action === 'save-content') { saveContent(); return; }
    if (action === 'save-draft') { saveDraft(true); return; }
    if (action === 'copy-html') { copyHtml(); return; }
    if (action === 'export-html') { exportHtml(); return; }
    if (action === 'restore-draft') { restoreDraft(); return; }
    if (action === 'discard-draft') { dropDraft(); updateAlerts(); return; }
    if (action === 'reload-content') { reloadRegion(); return; }
    if (action === 'discard') { discard(); return; }
    if (action === 'login') { login(); return; }
    if (action === 'reload-server') { state.dirty = false; loadPage(state.pageId); return; }
    if (action === 'open-revs') { openRevisions(); return; }
    if (action === 'rollback') { askRollback(el.getAttribute('data-rev-id')); return; }
    if (action === 'add-keyphrase') { addKeyphrase(); return; }
    if (action === 'remove-kp') { removeKeyphrase(Number(el.getAttribute('data-kpi'))); return; }
    if (action === 'add-syn') { addSynonym(Number(el.getAttribute('data-kpi'))); return; }
    if (action === 'del-syn') { delSynonym(Number(el.getAttribute('data-kpi')), Number(el.getAttribute('data-si'))); return; }
    if (action === 'open-settings') { state.settingsOpen = true; render(); return; }
    if (action === 'close-settings') { state.settingsOpen = false; render(); return; }
    if (action === 'save-settings') { saveSettings(); return; }
  }

  root.addEventListener('focusin', function (event) {
    var el = event.target;
    if (el && el.getAttribute && el.getAttribute('data-sf')) {
      state.focusVar = { kind: el.getAttribute('data-sf'), type: el.getAttribute('data-type') || null, el: el };
    }
  });

  root.addEventListener('input', function (event) {
    var el = event.target;
    if (!el || !el.getAttribute) return;
    if (el.getAttribute('data-f')) { onFieldInput(el); return; }
    if (el.getAttribute('data-kp-field') === 'phrase') { onKpPhraseInput(el); return; }
    if (el.getAttribute('data-sf')) { onSettingsInput(el); return; }
    if (el.getAttribute('data-picker') === 'query') {
      state.pickerQuery = el.value;
      var list = root.querySelector('[data-el="picker-list"]');
      if (list) list.innerHTML = pickerItemsHtml(filterPages(el.value));
    }
  });

  root.addEventListener('change', function (event) {
    var el = event.target;
    if (!el || !el.getAttribute) return;
    var altSrc = el.getAttribute('data-img-alt');
    if (altSrc != null) { applyImageAttr(altSrc, 'alt', el.value); return; }
    var titleSrc = el.getAttribute('data-img-title');
    if (titleSrc != null) { applyImageAttr(titleSrc, 'title', el.value); return; }
    if (el.getAttribute('data-picker') === 'site') {
      state.pickerQuery = '';
      selectSite(el.value);
    }
  });

  root.addEventListener('keydown', function (event) {
    var tabEl = event.target && event.target.getAttribute && event.target.getAttribute('data-tab') != null ? event.target : null;
    if (tabEl && (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End')) {
      event.preventDefault();
      var index = TABS.indexOf(tabEl.getAttribute('data-tab'));
      var rtl = document.documentElement.dir === 'rtl';
      var step = event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : event.key === 'ArrowRight' ? (rtl ? -1 : 1) : 0;
      var next = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : (index + step + TABS.length) % TABS.length;
      var target = root.querySelector('#ye-tab-' + TABS[next]);
      setTab(TABS[next]);
      if (target) target.focus();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && (event.key === 'Enter' || event.key === 's' || event.key === 'S')) {
      event.preventDefault();
      save();
      return;
    }
    if (event.key === 'Escape' && state.pickerOpen) {
      state.pickerOpen = false;
      render();
      var trigger = root.querySelector('[data-action="toggle-picker"]');
      if (trigger) trigger.focus();
      return;
    }
    var el = event.target;
    if (!el || !el.getAttribute) return;
    if (el.getAttribute('data-kp-syn') != null && event.key === 'Enter') {
      event.preventDefault();
      addSynonym(Number(el.getAttribute('data-kp-syn')));
      return;
    }
    // Arrow keys walk the page list; Enter opens the focused page.
    if (el.getAttribute('data-picker') === 'query' && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      var items = root.querySelectorAll('.ye-picker-item');
      if (!items.length) return;
      event.preventDefault();
      items[event.key === 'ArrowDown' ? 0 : items.length - 1].focus();
    }
  });

  window.addEventListener('beforeunload', function (e) {
    if (!state.dirty) return;
    e.preventDefault();
    e.returnValue = '';
  });

  boot();
})();
