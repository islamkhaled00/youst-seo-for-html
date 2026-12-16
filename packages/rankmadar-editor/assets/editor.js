/* RankMadar SEO — embedded editor.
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
      brand: 'RankMadar SEO', loading: 'جارٍ التحميل…',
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
      notApplicable: 'لا ينطبق', shortcuts: 'اختصارات: Ctrl+Enter حفظ · Esc إغلاق'
    },
    en: {
      brand: 'RankMadar SEO', loading: 'Loading…',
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
      notApplicable: 'not applicable', shortcuts: 'Shortcuts: Ctrl+Enter saves · Esc closes'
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
    fields: { keyphrase: '', title: '', slug: '', description: '' }, content: '', extraKeyphrases: [],
    analysis: null, analysisSeq: 0, analysisTimer: null, analysisInFlight: null,
    dirty: false, saving: false, revs: [], error: '', notice: '', conflict: false,
    pickerOpen: false, pickerQuery: '',
    settings: null, settingsDraft: null, settingsOpen: false, settingsDirty: false, settingsSaving: false,
    settingsError: '', settingsNotice: '', settingsPreview: null, previewTimer: null, focusVar: null,
    modal: null, modalReturnFocus: null
  };

  /* ------------------------------------------------------------------ helpers */

  function t(k) { return (I18N[state.lang] && I18N[state.lang][k]) || I18N.en[k] || k; }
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

  /** Headings for the structure assessments: `# `-prefixed lines (and <hN> tags) in the analysed text.
   *  The API accepts `headings: string[]` where an H1 is an entry starting with "# ": sending it is
   *  what makes the h1/emptyHeadings rows describe the page instead of an empty list. */
  function headingsFrom(text) {
    var out = [], seen = {};
    var push = function (level, value) {
      var clean = String(value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (!clean) return;
      var line = new Array(level + 1).join('#') + ' ' + clean;
      if (seen[line.toLowerCase()]) return;
      seen[line.toLowerCase()] = true;
      out.push(line);
    };
    String(text || '').split('\n').forEach(function (line) {
      var m = /^\s*(#{1,6})\s+(.+?)\s*$/.exec(line);
      if (m) push(m[1].length, m[2]);
    });
    var re = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, hit;
    while ((hit = re.exec(String(text || ''))) !== null) push(Number(hit[1]), hit[2]);
    return out;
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

  /* ------------------------------------------------------------------ shell */

  function render() {
    if (!state.user) return renderLogin();
    root.innerHTML = ''
      + topBarHtml()
      + pickerHtml()
      + alertsHtml()
      + '<main class="ye-grid">'
      + '  <div class="ye-col">'
      + '    <section class="ye-card" id="ye-fields" aria-labelledby="ye-fields-title">' + fieldsHtml() + '</section>'
      + settingsCard()
      + '  </div>'
      + '  <aside class="ye-col">'
      + '    <section class="ye-card" id="ye-scores" aria-labelledby="ye-scores-title">' + scoresHtml() + '</section>'
      + '    <section class="ye-card" id="ye-kpresults" aria-labelledby="ye-kpresults-title">' + kpResultsHtml() + '</section>'
      + '    <section class="ye-card" id="ye-assessments" aria-labelledby="ye-assessments-title">' + assessmentsHtml() + '</section>'
      + '    <section class="ye-card" id="ye-preview" aria-labelledby="ye-preview-title">' + previewsHtml() + '</section>'
      + '  </aside>'
      + '</main>'
      + '<p class="ye-shortcuts">' + esc(t('shortcuts')) + '</p>'
      + '<div class="ye-sr" aria-live="polite" data-el="announcer"></div>';
    if (state.pickerOpen) focusPicker();
  }

  function topBarHtml() {
    var site = currentSite();
    var page = currentPage();
    var label = site ? (site.name || site.id) : t('loading');
    var sub = page ? (page.url || page.title || page.id) : (state.pageId ? String(state.pageId).slice(0, 8) : '—');
    return '<header class="ye-top">'
      + '<a class="ye-logo" href="/admin"><b>Y</b><span>' + esc(t('brand')) + '</span></a>'
      + '<button type="button" class="ye-picker-btn" data-action="toggle-picker" aria-expanded="' + (state.pickerOpen ? 'true' : 'false') + '" aria-controls="ye-picker">'
      + '<span class="ye-picker-btn-label">' + esc(label) + '</span>'
      + '<span class="ye-picker-btn-url">' + esc(sub) + '</span>'
      + '<span class="ye-caret" aria-hidden="true">▾</span>'
      + '<span class="ye-sr">' + esc(t('choosePage')) + '</span>'
      + '</button>'
      + '<span class="ye-grow"></span>'
      + saveStateHtml()
      + '<button type="button" class="ye-btn ye-small" data-action="open-revs">' + esc(t('revs')) + '</button>'
      + '<span class="ye-lang" role="group" aria-label="' + esc(t('brand')) + '">'
      + '  <button type="button" data-action="lang" data-lang="ar" aria-pressed="' + (state.lang === 'ar') + '">العربية</button>'
      + '  <button type="button" data-action="lang" data-lang="en" aria-pressed="' + (state.lang === 'en') + '">English</button>'
      + '</span>'
      + '</header>';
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
    return out;
  }

  function updateAlerts() {
    var top = root.querySelector('.ye-top');
    if (!top) return;
    Array.prototype.forEach.call(root.querySelectorAll('.ye-alert'), function (node) {
      if (node.parentNode === root) node.remove();               // only the page-level alerts
    });
    var anchor = root.querySelector('.ye-picker') || top;
    if (state.error || state.notice || state.conflict) anchor.insertAdjacentHTML('afterend', alertsHtml());
  }

  /* ------------------------------------------------------------------ fields */

  function fieldsHtml() {
    var f = state.fields;
    return '<header><h2 id="ye-fields-title">' + esc(t('pageTitle')) + '</h2><span class="ye-grow"></span>'
      + '<span class="ye-counter" data-el="saved-at">' + esc(state.record && state.record.modifiedAt ? t('lastSaved') + ': ' + fmtDate(state.record.modifiedAt) : t('notSavedYet')) + '</span>'
      + '</header>'
      + '<div class="ye-body">'
      + '<div class="ye-field"><label for="ye-keyphrase">' + esc(t('keyphrase')) + '<span class="ye-hint">' + esc(t('keyphraseHint')) + '</span></label>'
      + '<input id="ye-keyphrase" class="ye-input" type="text" data-f="keyphrase" value="' + esc(f.keyphrase) + '" autocomplete="off"></div>'
      + '<div id="ye-kp-block">' + kpBlockHtml() + '</div>'
      + '<div class="ye-field"><label for="ye-title">' + esc(t('title')) + '</label>'
      + '<input id="ye-title" class="ye-input" type="text" data-f="title" value="' + esc(f.title) + '" autocomplete="off">'
      + '<div class="ye-meters" data-el="title-meters">' + titleMetersHtml() + '</div></div>'
      + '<div class="ye-field"><label for="ye-slug">' + esc(t('slug')) + '</label>'
      + '<input id="ye-slug" class="ye-input ye-code" type="text" data-f="slug" value="' + esc(f.slug) + '" autocomplete="off"></div>'
      + '<div class="ye-field"><label for="ye-description">' + esc(t('description')) + '</label>'
      + '<textarea id="ye-description" class="ye-textarea ye-textarea-short" data-f="description" rows="3">' + esc(f.description) + '</textarea>'
      + '<div class="ye-meters" data-el="desc-meters">' + descMetersHtml() + '</div></div>'
      + '<div class="ye-field"><label for="ye-content">' + esc(t('content')) + '<span class="ye-hint">' + esc(t('contentHint')) + '</span></label>'
      + '<textarea id="ye-content" class="ye-textarea" data-f="content" rows="8">' + esc(state.content) + '</textarea>'
      + '<div class="ye-meters" data-el="content-meters">' + contentMetersHtml() + '</div></div>'
      + '</div>'
      + '<div class="ye-actions">'
      + '<button type="button" class="ye-btn ye-primary" data-action="save"' + (state.saving ? ' disabled' : '') + '>' + esc(state.saving ? t('saving') : t('save')) + '</button>'
      + '<button type="button" class="ye-btn" data-action="discard"' + (state.dirty ? '' : ' disabled') + '>' + esc(t('discard')) + '</button>'
      + '<span class="ye-grow"></span>'
      + '<span class="ye-counter">' + esc(t('saveHint')) + '</span>'
      + '</div>';
  }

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
    var a = state.analysis;
    var words = a && a.measurements ? a.measurements.words : null;
    var chars = (state.content || '').length;
    var headings = headingsFrom(state.content).length;
    return metersHtml([
      { label: t('charsShort'), value: String(chars), now: 0, max: 0, over: false },
      { label: t('words'), value: words == null ? '—' : String(words), now: 0, max: 0, over: false },
      { label: 'H1/H2', value: String(headings), now: 0, max: 0, over: false }
    ]);
  }

  function updateMeters() {
    var t1 = root.querySelector('[data-el="title-meters"]');
    if (t1) t1.innerHTML = titleMetersHtml();
    var d1 = root.querySelector('[data-el="desc-meters"]');
    if (d1) d1.innerHTML = descMetersHtml();
    var c1 = root.querySelector('[data-el="content-meters"]');
    if (c1) c1.innerHTML = contentMetersHtml();
  }

  /* ------------------------------------------------------------------ scores */

  function scoreCard(key, label, s, scoring) {
    var unavailable = !s || num(s.score) == null || s.state === 'unavailable';
    var rating = unavailable ? 'unavailable' : ratingOf(s.rating);
    var counted = scoring && scoring[key] && Array.isArray(scoring[key].counted) ? scoring[key].counted : null;
    var excluded = scoring && scoring[key] && Array.isArray(scoring[key].excluded) ? scoring[key].excluded : null;
    return '<div class="ye-score" data-rating="' + rating + '" data-score="' + esc(key) + '">'
      + '<div class="ye-n">' + (unavailable ? '—' : esc(String(Math.round(s.score)))) + '</div>'
      + '<div class="ye-l">' + esc(label) + '</div>'
      + '<div class="ye-score-rating">' + esc(unavailable ? t('unavailable') : stateLabel(s.rating)) + '</div>'
      + '<div class="ye-score-meta">'
      + (unavailable
        ? esc(t('unavailableWhy'))
        : (counted ? esc(t('countedChecks') + ': ' + counted.length) : '')
          + (excluded && excluded.length ? ' · ' + esc(t('excludedChecks') + ': ' + excluded.length) : ''))
      + '</div>'
      + '<div class="ye-score-src">' + esc((s && s.source) || '—') + (s && s.state ? ' · ' + esc(stateLabel(s.state)) : '') + '</div>'
      + '</div>';
  }

  function scoresHtml() {
    var a = state.analysis;
    var seo = a && a.scores ? a.scores.seo : null;
    var read = a && a.scores ? a.scores.readability : null;
    var scoring = a ? a.scoring : null;
    var m = a && a.measurements ? a.measurements : null;
    return '<header><h2 id="ye-scores-title">' + esc(t('score')) + '</h2><span class="ye-grow"></span>'
      + '<span class="ye-counter" data-el="analysis-state">' + esc(a ? '' : t('analysisIdle')) + '</span></header>'
      + '<div class="ye-body">'
      + '<div class="ye-scores">' + scoreCard('seo', t('seoScore'), seo, scoring) + scoreCard('readability', t('readabilityScore'), read, scoring) + '</div>'
      + (a && m ? '<dl class="ye-measure">'
        + '<dt>' + esc(t('measurements')) + '</dt>'
        + '<dd>' + esc(m.words) + ' ' + esc(t('words')) + ' · ' + esc(m.characters) + ' ' + esc(t('charsShort'))
        + (num(m.titleWidth) != null ? ' · ' + esc(t('title')) + ': ' + esc(m.titleWidth) + ' ' + esc(t('px')) : '') + '</dd>'
        + (a.analysisLanguage ? '<dt>' + esc(t('analysisFor')) + '</dt><dd>' + esc(a.analysisLanguage) + ' · ' + esc(a.languageSource || '') + '</dd>' : '')
        + '</dl>' : '')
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
    if (name === 'content') state.content = el.value;
    else state.fields[name] = el.value;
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
    if (!String(state.content || '').trim()) return;               // nothing to analyse: no fabricated score
    var seq = ++state.analysisSeq;
    if (state.analysisInFlight) { try { state.analysisInFlight.abort(); } catch (e) { /* already settled */ } }
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    state.analysisInFlight = ctrl;
    var body = {
      content: state.content,
      keyphrase: state.fields.keyphrase,
      title: state.fields.title,
      description: state.fields.description,
      slug: state.fields.slug,
      lang: state.lang,
      keyphrases: state.extraKeyphrases.filter(function (k) { return String(k.phrase || '').trim(); }),
      // The page's headings, derived from the analysed text: without them the structure assessments
      // (h1, emptyHeadings) see an empty list and report a missing H1 for a page that has one.
      headings: headingsFrom(state.content)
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
    if (scores) scores.innerHTML = scoresHtml();
    var kp = root.querySelector('#ye-kpresults');
    if (kp) kp.innerHTML = kpResultsHtml();
    var assess = root.querySelector('#ye-assessments');
    if (assess) assess.innerHTML = assessmentsHtml();
    var progress = root.querySelector('[data-el="analysis-state"]');
    if (progress) progress.textContent = state.analysis ? '' : t('analysisIdle');
    updateMeters();
    updatePreviews();
    updateSaveState();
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
    state.fields = { keyphrase: '', title: '', slug: '', description: '' };
    state.content = '';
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
      state.content = rec.content || rec.text || '';
      state.conflict = false; state.error = ''; state.notice = ''; state.dirty = false;
      state.pickerOpen = false;
      render();
      return loadRevisions().then(function () {
        announce(t('revs') + ': ' + state.revs.length);
        if (state.content) runAnalysis();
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
    state.saving = true; state.error = ''; state.notice = ''; state.conflict = false;
    updateSaveState();
    updateAlerts();
    var version = state.record && state.record.version != null ? state.record.version : null;
    var headers = {};
    if (version != null) headers['if-match'] = '"v' + version + '"';   // an older write never wins
    api('/websites/' + encodeURIComponent(state.site) + '/pages/' + encodeURIComponent(state.pageId), {
      method: 'PUT', headers: headers,
      body: {
        title: state.fields.title,
        description: state.fields.description,
        keyphrase: state.fields.keyphrase,
        keyphrases: state.extraKeyphrases.filter(function (k) { return String(k.phrase || '').trim(); }),
        slug: state.fields.slug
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
        + (revision ? ' · ' + revision : '');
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
    if (el && el.getAttribute && el.getAttribute('data-picker') === 'site') {
      state.pickerQuery = '';
      selectSite(el.value);
    }
  });

  root.addEventListener('keydown', function (event) {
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
