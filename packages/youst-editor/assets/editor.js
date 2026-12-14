(function () {
  'use strict';
  var root = document.getElementById('youst-editor');
  if (!root) return;
  var API = (root.getAttribute('data-api') || '/api/v1').replace(/\/$/, '');

  var I18N = {
    ar: {
      loading: 'جارٍ التحميل…', login: 'تسجيل الدخول', email: 'البريد الإلكتروني', password: 'كلمة المرور',
      signIn: 'دخول', needLogin: 'سجّل الدخول للمتابعة إلى المحرّر.', mfa: 'هذا الحساب يحتاج العامل الثاني — أكمل الدخول من لوحة الإدارة.',
      sites: 'الموقع', pages: 'الصفحة', noSites: 'لا يوجد موقع متاح لهذا الحساب.', noPages: 'لا صفحات في هذا الموقع بعد.',
      keyphrase: 'العبارة المفتاحية', keyphraseHint: 'العبارة التي تريد ترتيب الصفحة عليها', title: 'عنوان SEO', slug: 'الرابط (slug)',
      moreKeyphrases: 'عبارات إضافية', moreKeyphrasesHint: 'عبارة في كل سطر: العبارة | مرادف، مرادف',
      description: 'وصف الميتا', content: 'المحتوى الذي يُحلَّل', contentHint: 'يُرسل للتحليل فقط ولا يُحفظ',
      chars: 'حرفًا', over: 'أطول من الموصى به', seoScore: 'SEO', readabilityScore: 'قابلية القراءة',
      tabSeo: 'تحليل SEO', tabReadability: 'قابلية القراءة', noAnalysis: 'لا تحليل بعد — اكتب العبارة المفتاحية والمحتوى.',
      recs: 'توصيات قابلة للتنفيذ', noRecs: 'لا توصيات: كل الفحوص المُقيَّمة خضراء.',
      preview: 'معاينة نتيجة البحث', desktop: 'سطح المكتب', mobile: 'الجوال',
      save: 'حفظ', saving: 'جارٍ الحفظ…', saved: 'حُفظ', unsaved: 'تغييرات غير محفوظة', discard: 'تراجع عن التغييرات',
      revisions: 'تاريخ المراجعات', noRevs: 'لا مراجعات بعد.', rollback: 'استعادة', rollbackAsk: 'استعادة هذه المراجعة؟ ستُنشئ مراجعة جديدة.',
      confirm: 'تأكيد', cancel: 'إلغاء', conflict: 'عُدِّل السجل من مكان آخر. لم يُكتب شيء — راجع النص ثم أعد الحفظ.',
      reloadServer: 'تحميل النسخة المحفوظة', analysisFailed: 'تعذّر التحليل الآن.', network: 'تعذّر الاتصال بالخادم.',
      unauthorized: 'هذا الحساب لا يملك صلاحية تعديل بيانات هذه الصفحة.', forbidden: 'غير مصرَّح.', notFound: 'الصفحة غير موجودة في هذا الموقع.',
      veto: 'رفضت إضافة الإضافة هذا التعديل', empty: 'لا بيانات.', stale: 'التحليل لا يطابق الحقول الحالية بعد…',
      words: 'كلمة', analysisFor: 'المحتوى المحلَّل', unavailable: '—', loginRequired: 'الجلسة منتهية — سجّل الدخول مرة أخرى.',
      pageTitle: 'تحرير بيانات SEO', analysisRunning: 'جارٍ التحليل…', score: 'الدرجة',
      settings: 'إعدادات الموقع العامة', siteName: 'اسم الموقع', baseUrl: 'الرابط الأساسي', sep: 'فاصل العنوان',
      defTitle: 'عنوان افتراضي', defDescription: 'وصف افتراضي', templates: 'قوالب حسب نوع المحتوى', contentType: 'نوع المحتوى',
      addType: 'إضافة نوع', variables: 'المتغيرات', previewResolved: 'المعاينة المحلولة', saveSettings: 'حفظ الإعدادات',
      settingsSaved: 'حُفظت الإعدادات', settingsError: 'تعذّر حفظ الإعدادات', readOnly: 'لا تملك صلاحية تعديل إعدادات الموقع.',
      openSettings: 'إعدادات الموقع', closeSettings: 'إغلاق', typePlaceholder: 'مثال: page', noTemplates: 'لا قوالب بعد',
      varTitle: 'عنوان الصفحة', varSitename: 'اسم الموقع', varSep: 'الفاصل', varSlug: 'الرابط', varKeyphrase: 'العبارة المفتاحية', varExcerpt: 'مقتطف الوصف'
    },
    en: {
      loading: 'Loading…', login: 'Sign in', email: 'Email', password: 'Password',
      signIn: 'Sign in', needLogin: 'Sign in to continue to the editor.', mfa: 'This account needs the second factor — finish signing in from your admin panel.',
      sites: 'Website', pages: 'Page', noSites: 'No website is available to this account.', noPages: 'This website has no pages yet.',
      keyphrase: 'Focus keyphrase', keyphraseHint: 'The phrase you want this page to rank for', title: 'SEO title', slug: 'Slug',
      description: 'Meta description', content: 'Content under analysis', contentHint: 'Sent for analysis only, never saved',
      chars: 'characters', over: 'longer than recommended', seoScore: 'SEO', readabilityScore: 'Readability',
      tabSeo: 'SEO analysis', tabReadability: 'Readability', noAnalysis: 'No analysis yet — add a keyphrase and content.',
      moreKeyphrases: 'Additional keyphrases', moreKeyphrasesHint: 'One per line: phrase | synonym, synonym',
      recs: 'Actionable recommendations', noRecs: 'No recommendations: every scored check is green.',
      preview: 'Search appearance', desktop: 'Desktop', mobile: 'Mobile',
      save: 'Save', saving: 'Saving…', saved: 'Saved', unsaved: 'Unsaved changes', discard: 'Discard changes',
      revisions: 'Revision history', noRevs: 'No revisions yet.', rollback: 'Restore', rollbackAsk: 'Restore this revision? It creates a new revision.',
      confirm: 'Confirm', cancel: 'Cancel', conflict: 'The record changed elsewhere. Nothing was written — review your text and save again.',
      reloadServer: 'Load the saved version', analysisFailed: 'Analysis is unavailable right now.', network: 'Cannot reach the server.',
      unauthorized: 'This account may not edit this page.', forbidden: 'Forbidden.', notFound: 'That page is not in this website.',
      veto: 'A plugin rejected this change', empty: 'No data.', stale: 'Analysis does not match the current fields yet…',
      words: 'words', analysisFor: 'Content analysed', unavailable: '—', loginRequired: 'Session expired — sign in again.',
      pageTitle: 'Edit SEO metadata', analysisRunning: 'Analysing…', score: 'Score',
      settings: 'Global site settings', siteName: 'Site name', baseUrl: 'Base URL', sep: 'Title separator',
      defTitle: 'Default title', defDescription: 'Default description', templates: 'Per-content-type templates', contentType: 'Content type',
      addType: 'Add type', variables: 'Variables', previewResolved: 'Resolved preview', saveSettings: 'Save settings',
      settingsSaved: 'Settings saved', settingsError: 'Could not save the settings', readOnly: 'You cannot change this website’s settings.',
      openSettings: 'Site settings', closeSettings: 'Close', typePlaceholder: 'e.g. page', noTemplates: 'No templates yet',
      varTitle: 'Page title', varSitename: 'Site name', varSep: 'Separator', varSlug: 'Slug', varKeyphrase: 'Keyphrase', varExcerpt: 'Description excerpt'
    }
  };

  var state = {
    lang: root.getAttribute('data-lang') === 'en' ? 'en' : 'ar',
    csrf: '', user: null, sites: [], site: null, pages: [], pageId: null, record: null,
    fields: { keyphrase: '', title: '', slug: '', description: '' }, content: '', extraKeyphrases: [],
    analysis: null, analysisSeq: 0, analysisTimer: null, analysisInFlight: null,
    tab: 'seo', preview: 'desktop', dirty: false, saving: false, revs: [], error: '', notice: '', conflict: false,
    settings: null, settingsDraft: null, settingsOpen: false, settingsDirty: false, settingsSaving: false,
    settingsError: '', settingsNotice: '', settingsPreview: null, previewTimer: null, focusVar: null, contentTypes: []
  };

  function t(k) { return (I18N[state.lang] && I18N[state.lang][k]) || I18N.en[k] || k; }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function ratingOf(r) { return ['good', 'ok', 'bad', 'feedback'].indexOf(r) >= 0 ? r : 'none'; }

  function api(path, opts) {
    opts = opts || {};
    var headers = Object.assign({ accept: 'application/json' }, opts.headers || {});
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (state.csrf && (opts.method || 'GET') !== 'GET') headers['x-csrf-token'] = state.csrf;
    return fetch(API + path, {
      method: opts.method || 'GET',
      headers: headers,
      credentials: 'same-origin',
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal
    }).then(function (res) {
      var ct = res.headers.get('content-type') || '';
      return (ct.indexOf('json') >= 0 ? res.json().catch(function () { return null; }) : Promise.resolve(null)).then(function (json) {
        return { status: res.status, json: json, headers: res.headers };
      });
    });
  }

  function applyLang(lang) {
    state.lang = lang === 'en' ? 'en' : 'ar';
    document.documentElement.lang = state.lang;
    document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr';
    render();
  }

  /* ---------------- shell ---------------- */
  function render() {
    if (!state.user) return renderLogin();
    root.innerHTML = ''
      + '<header class="ye-top">'
      + '  <span class="ye-logo"><b>Y</b> Youst SEO</span>'
      + '  <span class="ye-ident" data-el="ident">' + identText() + '</span>'
      + '  <span class="ye-grow"></span>'
      + '  <span class="ye-dirty" data-el="dirty" data-on="' + (state.dirty ? 1 : 0) + '">' + esc(t('unsaved')) + '</span>'
      + '  <span class="ye-lang">'
      + '    <button type="button" data-lang="ar" aria-pressed="' + (state.lang === 'ar') + '">العربية</button>'
      + '    <button type="button" data-lang="en" aria-pressed="' + (state.lang === 'en') + '">English</button>'
      + '  </span>'
      + '</header>'
      + alertsHtml()
      + settingsCard()
      + '<main class="ye-grid">'
      + '  <section class="ye-card" id="ye-fields">' + fieldsHtml() + '</section>'
      + '  <aside>'
      + '    <section class="ye-card" id="ye-scores">' + scoresHtml() + '</section>'
      + '    <section class="ye-card" id="ye-analysis" style="margin-top:16px">' + analysisHtml() + '</section>'
      + '    <section class="ye-card" id="ye-preview" style="margin-top:16px">' + previewHtml() + '</section>'
      + '    <section class="ye-card" id="ye-revs" style="margin-top:16px">' + revsHtml() + '</section>'
      + '  </aside>'
      + '</main>';
    bind();
  }

  function identText() {
    var site = state.sites.filter(function (s) { return s.id === state.site; })[0];
    var page = state.record || {};
    var bits = [];
    if (site) bits.push('<strong>' + esc(site.name || site.id) + '</strong>');
    if (page.url) bits.push('<span class="ye-code">' + esc(page.url) + '</span>');
    if (!bits.length) bits.push(esc(t('loading')));
    return bits.join(' · ');
  }

  function alertsHtml() {
    var out = '';
    if (state.error) out += '<div class="ye-alert" data-kind="error" role="alert">' + esc(state.error) + '</div>';
    if (state.notice) out += '<div class="ye-alert" data-kind="ok" role="status">' + esc(state.notice) + '</div>';
    if (state.conflict) {
      out += '<div class="ye-alert" data-kind="warn" role="alert">' + esc(t('conflict'))
        + ' <button type="button" class="ye-btn" data-action="reload-server" style="margin-inline-start:8px">' + esc(t('reloadServer')) + '</button></div>';
    }
    return out;
  }

  /** `phrase | syn1, syn2` per line: the storage format, kept deliberately boring. */
  function parseKeyphrases(text) {
    return String(text || '').split('\n').map(function (line) { return line.trim(); }).filter(Boolean).map(function (line) {
      var parts = line.split('|');
      var phrase = (parts.shift() || '').trim();
      var synonyms = parts.join('|').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      return { phrase: phrase, synonyms: synonyms };
    }).filter(function (k) { return k.phrase; });
  }
  function formatKeyphrases(list) {
    return (list || []).map(function (k) {
      return k.phrase + (k.synonyms && k.synonyms.length ? ' | ' + k.synonyms.join(', ') : '');
    }).join('\n');
  }

  function fieldsHtml() {
    var f = state.fields;
    var rec = state.record || {};
    var titleLen = (f.title || '').length, descLen = (f.description || '').length;
    return '<header><h2>' + esc(t('pageTitle')) + '</h2>'
      + '<span class="ye-grow"></span>'
      + '<span class="ye-pill" data-rating="feedback">v' + esc(rec.version == null ? '—' : rec.version) + '</span></header>'
      + '<div class="ye-body">'
      + field('keyphrase', t('keyphrase'), 'text', f.keyphrase, t('keyphraseHint'))
      + textarea('keyphrases', t('moreKeyphrases'), formatKeyphrases(state.extraKeyphrases), null, null, t('moreKeyphrasesHint'))
      + field('title', t('title'), 'text', f.title, null, titleLen, 60)
      + field('slug', t('slug'), 'text', f.slug, null, null, null, 'ye-code')
      + textarea('description', t('description'), f.description, descLen, 160)
      + textarea('content', t('content'), state.content, null, null, t('contentHint'))
      + '</div>'
      + '<div class="ye-actions">'
      + '  <button type="button" class="ye-btn ye-primary" data-action="save"' + (state.saving ? ' disabled' : '') + '>' + esc(state.saving ? t('saving') : t('save')) + '</button>'
      + '  <button type="button" class="ye-btn" data-action="discard"' + (state.dirty ? '' : ' disabled') + '>' + esc(t('discard')) + '</button>'
      + '  <span class="ye-grow"></span>'
      + '  <span class="ye-counter" data-el="status">' + esc(state.saving ? t('saving') : (state.dirty ? t('unsaved') : '')) + '</span>'
      + '</div>';
  }

  function field(name, label, type, value, hint, len, limit, extra) {
    return '<div class="ye-field"><label for="ye-' + name + '">' + esc(label)
      + (hint ? '<span class="ye-hint">' + esc(hint) + '</span>' : '') + '</label>'
      + '<input id="ye-' + name + '" class="ye-input ' + (extra || '') + '" type="' + type + '" data-f="' + name + '" value="' + esc(value) + '" autocomplete="off" spellcheck="false">'
      + (len == null ? '' : '<div class="ye-row"><span class="ye-counter' + (limit && len > limit ? ' ye-over' : '') + '" data-count="' + name + '">'
        + esc(len + ' / ' + limit + ' ' + t('chars')) + (limit && len > limit ? ' · ' + esc(t('over')) : '') + '</span></div>')
      + '</div>';
  }

  function textarea(name, label, value, len, limit, hint) {
    return '<div class="ye-field"><label for="ye-' + name + '">' + esc(label)
      + (hint ? '<span class="ye-hint">' + esc(hint) + '</span>' : '') + '</label>'
      + '<textarea id="ye-' + name + '" class="ye-textarea" data-f="' + name + '">' + esc(value) + '</textarea>'
      + (len == null ? '' : '<div class="ye-row"><span class="ye-counter' + (limit && len > limit ? ' ye-over' : '') + '" data-count="' + name + '">'
        + esc(len + ' / ' + limit + ' ' + t('chars')) + (limit && len > limit ? ' · ' + esc(t('over')) : '') + '</span></div>')
      + '</div>';
  }

  const VARS = ['title', 'sitename', 'sep', 'slug', 'keyphrase', 'excerpt'];
  const varLabel = (v) => t('var' + v.charAt(0).toUpperCase() + v.slice(1));

  function contentTypes() {
    const set = new Set(['page']);
    for (const pg of state.pages || []) if (pg.contentType) set.add(pg.contentType);
    for (const ty of Object.keys((state.settingsDraft && state.settingsDraft.templates) || {})) set.add(ty);
    return [...set];
  }

  function settingsCard() {
    const d = state.settingsDraft;
    if (!d) return '';
    if (!state.settingsOpen) {
      return '<section class="ye-card" id="ye-settings" style="margin-top:16px"><div class="ye-body ye-row">'
        + '<strong>' + esc(t('settings')) + '</strong><span class="ye-grow"></span>'
        + '<span class="ye-counter">' + esc(d.name || '—') + (d.sep ? ' · ' + esc(d.sep) : '') + '</span>'
        + '<button type="button" class="ye-btn" data-action="open-settings">' + esc(t('openSettings')) + '</button></div></section>';
    }
    const types = contentTypes();
    const tpl = d.templates || {};
    const rows = types.map(function (ty) {
      const row = tpl[ty] || {};
      return '<div class="ye-tpl" data-type="' + esc(ty) + '">'
        + '<div class="ye-row"><strong class="ye-code">' + esc(ty) + '</strong></div>'
        + '<input class="ye-input" data-sf="tpl-title" data-type="' + esc(ty) + '" placeholder="' + esc('%%title%% %%sep%% %%sitename%%') + '" value="' + esc(row.title || '') + '">'
        + '<input class="ye-input" style="margin-top:6px" data-sf="tpl-desc" data-type="' + esc(ty) + '" placeholder="' + esc('%%excerpt%%') + '" value="' + esc(row.description || '') + '">'
        + '</div>';
    }).join('');
    const pv = state.settingsPreview;
    return '<section class="ye-card" id="ye-settings" style="margin-top:16px">'
      + '<header><h2>' + esc(t('settings')) + '</h2><span class="ye-grow"></span>'
      + '<span class="ye-counter" data-el="settings-dirty" style="color:var(--ye-ok);display:' + (state.settingsDirty ? 'inline' : 'none') + '">' + esc(t('unsaved')) + '</span>'
      + '<button type="button" class="ye-btn" data-action="close-settings">' + esc(t('closeSettings')) + '</button></header>'
      + '<div class="ye-body">'
      + (state.settingsError ? '<div class="ye-alert" data-kind="error">' + esc(state.settingsError) + '</div>' : '')
      + (state.settingsNotice ? '<div class="ye-alert" data-kind="ok">' + esc(state.settingsNotice) + '</div>' : '')
      + '<div class="ye-row">'
      + '<div class="ye-field" style="flex:1 1 240px"><label>' + esc(t('siteName')) + '</label><input class="ye-input" data-sf="name" value="' + esc(d.name || '') + '"></div>'
      + '<div class="ye-field" style="flex:1 1 120px"><label>' + esc(t('sep')) + '</label><input class="ye-input ye-code" data-sf="sep" maxlength="5" value="' + esc(d.sep || ' – ') + '"></div>'
      + '</div>'
      + '<div class="ye-field"><label>' + esc(t('baseUrl')) + '</label><input class="ye-input ye-code" data-sf="baseUrl" value="' + esc(d.baseUrl || '') + '"></div>'
      + '<div class="ye-field"><label>' + esc(t('defTitle')) + '</label><input class="ye-input" data-sf="def-title" value="' + esc((d.defaults && d.defaults.title) || '') + '"></div>'
      + '<div class="ye-field"><label>' + esc(t('defDescription')) + '</label><input class="ye-input" data-sf="def-description" value="' + esc((d.defaults && d.defaults.description) || '') + '"></div>'
      + '<div class="ye-field"><label>' + esc(t('templates')) + '</label>'
      + '<div class="ye-vars">' + VARS.map(function (v) {
        return '<button type="button" class="ye-btn ye-var" data-var="%%' + v + '%%" title="' + esc(varLabel(v)) + '">%%' + esc(v) + '%%</button>';
      }).join('') + '</div>'
      + rows + '</div>'
      + '<div class="ye-field"><label>' + esc(t('previewResolved')) + '</label>'
      + '<div class="ye-preview" data-mode="desktop" id="ye-settings-preview">'
      + '<div class="ye-title" data-svp-title>' + esc((pv && pv.preview && pv.preview.title && pv.preview.title.value) || '—') + '</div>'
      + '<div class="ye-desc" data-svp-desc>' + esc((pv && pv.preview && pv.preview.description && pv.preview.description.value) || '—') + '</div>'
      + '<div class="ye-url" data-svp-url>' + esc((pv && pv.preview && pv.preview.canonical && pv.preview.canonical.value) || '') + '</div>'
      + '</div></div>'
      + '<div class="ye-actions" style="padding:0;border:0">'
      + '<button type="button" class="ye-btn ye-primary" data-action="save-settings"' + (state.settingsSaving ? ' disabled' : '') + '>' + esc(t('saveSettings')) + '</button>'
      + '</div></div></section>';
  }

  function scoresHtml() {
    var a = state.analysis;
    var seo = a && a.scores ? a.scores.seo : null;
    var read = a && a.scores ? a.scores.readability : null;
    var card = function (label, s, key) {
      var r = s ? ratingOf(s.rating) : 'none';
      return '<div class="ye-score" data-rating="' + r + '" data-score="' + key + '">'
        + '<div class="ye-n">' + (s ? esc(String(Math.round(s.score))) : '—') + '</div>'
        + '<div class="ye-l">' + esc(label) + '</div></div>';
    };
    return '<div class="ye-body"><div class="ye-scores">'
      + card(t('seoScore'), seo, 'seo') + card(t('readabilityScore'), read, 'readability')
      + '</div>'
      + (a ? '<div class="ye-row" style="margin-top:10px"><span class="ye-counter">' + esc(t('words')) + ': ' + esc(a.measurements ? a.measurements.words : '—')
        + (a.measurements && a.measurements.titleWidth ? ' · px: ' + esc(a.measurements.titleWidth) : '') + '</span></div>' : '')
      + '</div>';
  }

  function analysisHtml() {
    var a = state.analysis;
    var tabs = '<header><h2>' + esc(t('tabSeo')) + '</h2></header>';
    if (!a) return '<header><h2>' + esc(t('tabSeo')) + '</h2></header><div class="ye-empty">' + esc(t('noAnalysis')) + '</div>';
    var seo = a.checks.seo || [], read = a.checks.readability || [], ar = a.checks.arabic || [];
    var list = state.tab === 'readability' ? read : seo;
    var head = '<div class="ye-tabs" role="tablist">'
      + '<button type="button" role="tab" data-tab="seo" aria-selected="' + (state.tab === 'seo') + '">' + esc(t('tabSeo')) + '</button>'
      + '<button type="button" role="tab" data-tab="readability" aria-selected="' + (state.tab === 'readability') + '">' + esc(t('tabReadability')) + '</button>'
      + '</div>';
    var rows = list.map(function (c) {
      return '<div class="ye-finding" data-finding="' + esc(c.id) + '">'
        + '<span class="ye-pill" data-rating="' + ratingOf(c.rating) + '">' + esc(c.rating || 'info') + '</span>'
        + '<span class="ye-text">' + esc(c.text) + '</span></div>';
    }).join('');
    if (!rows) rows = '<div class="ye-empty">' + esc(t('empty')) + '</div>';
    if (state.tab === 'seo' && ar.length) {
      rows += '<div class="ye-empty" style="padding:10px 0">' + esc(state.lang === 'ar' ? 'فحوص عربية إضافية' : 'Extra Arabic checks') + '</div>'
        + ar.map(function (c) {
          return '<div class="ye-finding" data-finding="ar-' + esc(c.id) + '"><span class="ye-pill" data-rating="feedback">ar</span><span class="ye-text">' + esc(c.text) + '</span></div>';
        }).join('');
    }
    // The independent Rust assessment. The API returns one `distribution` object; the editor
    // renders it as one finding so a legacy verdict can never appear beside it.
    var dist = a.distribution;
    if (state.tab === 'seo' && dist) {
      var label = dist.state === 'not_applicable'
        ? (state.lang === 'ar' ? 'غير قابل للتقييم' : 'not applicable')
        : dist.state;
      rows += '<div class="ye-finding" data-finding="keyphraseDistribution" data-engine="' + esc(dist.engine || '') + '" data-state="' + esc(dist.state) + '">'
        + '<span class="ye-pill" data-rating="' + ratingOf(dist.state === 'even' ? 'good' : dist.state === 'missing' ? 'bad' : 'ok') + '">'
        + esc(label) + '</span>'
        + '<span class="ye-text">' + esc(dist.recommendation || '') + '</span>'
        + '<span class="ye-counter" data-el="dist-metrics">'
        + esc(dist.applicable === false
          ? (state.lang === 'ar' ? 'غير قابل للتقييم (N/A)' : 'N/A')
          : dist.score + '/100 · ' + dist.regionsWithHit + '/' + dist.regionsTotal)
        + '</span></div>';
    }
    // The keyphrase group: one row per keyphrase, diagnostics only. These rows carry a different
    // attribute than the distribution finding so the matrix assertions stay unambiguous.
    var kpRows = (a.keyphrases || []);
    if (state.tab === 'seo' && kpRows.length >= 1) {
      rows += '<div class="ye-empty" style="padding:8px 0">'
        + esc(state.lang === 'ar' ? 'تحليل العبارات المفتاحية' : 'Keyphrase analysis') + '</div>';
      for (var ki = 0; ki < kpRows.length; ki++) {
        var k = kpRows[ki];
        var checks = [];
        if (k.inTitle) checks.push(state.lang === 'ar' ? 'العنوان' : 'title');
        if (k.inDescription) checks.push(state.lang === 'ar' ? 'الوصف' : 'description');
        if (k.inIntroduction) checks.push(state.lang === 'ar' ? 'المقدمة' : 'intro');
        if (k.inHeadings) checks.push(state.lang === 'ar' ? 'العناوين' : 'headings');
        if (k.inSlug) checks.push('slug');
        if (k.inAlt) checks.push(state.lang === 'ar' ? 'البديل' : 'alt');
        rows += '<div class="ye-finding" data-finding="keyphrase" data-kp="' + esc(k.phrase) + '" data-state="' + esc(k.state) + '" data-length="' + esc(k.length) + '">'
          + '<span class="ye-pill" data-rating="' + ratingOf(k.state === 'even' ? 'good' : (k.state === 'missing' || k.state === 'overused') ? 'bad' : 'ok') + '">'
          + esc(k.state === 'not_applicable' ? (state.lang === 'ar' ? 'غير قابل للتقييم' : 'N/A') : k.state) + '</span>'
          + '<span class="ye-text">' + esc(k.phrase + ' · ' + k.hits + (state.lang === 'ar' ? ' مرة · ' : ' hits · ') + k.density + '%') + '</span>'
          + '<span class="ye-counter" data-el="kp-checks">' + esc((k.length || '') + (checks.length ? ' · ' + checks.join(', ') : '')) + '</span></div>';
      }
    }
    // Content, metadata, structure, image, link and readability findings from the independent
    // engine. `needs_site` is rendered as information, never as a confirmed problem.
    var contentRows = (a.contentAssessments || []);
    if (state.tab === 'seo' && contentRows.length) {
      rows += '<div class="ye-empty" style="padding:8px 0">'
        + esc(state.lang === 'ar' ? 'فحوص المحتوى وبيانات الميتا' : 'Content and metadata checks') + '</div>';
      for (var ci = 0; ci < contentRows.length; ci++) {
        var c = contentRows[ci];
        var isInfo = c.state === 'needs_site' || c.state === 'not_applicable';
        var label = c.state === 'needs_site'
          ? (state.lang === 'ar' ? 'يحتاج بيانات الموقع' : 'needs site data')
          : c.state === 'not_applicable'
            ? (state.lang === 'ar' ? 'غير قابل للتقييم' : 'N/A')
            : c.state;
        rows += '<div class="ye-finding" data-finding="content" data-assessment="' + esc(c.id) + '" data-state="' + esc(c.state) + '" data-engine="' + esc(c.engine || '') + '"'
          + (isInfo ? ' data-informational="1"' : '') + '>'
          + '<span class="ye-pill" data-rating="' + ratingOf(isInfo ? 'ok' : (c.state === 'good' ? 'good' : c.state === 'bad' || c.state === 'missing' ? 'bad' : 'ok')) + '">'
          + esc(label) + '</span>'
          + '<span class="ye-text">' + esc(c.recommendation || '') + '</span>'
          + '<span class="ye-counter" data-el="content-metrics">' + esc((c.score != null && !isInfo ? c.score + '/100 · ' : '') + (c.detail || '')) + '</span></div>';
      }
    }
    var recs = (a.recommendations || []);
    var recHtml = '<div class="ye-body" style="border-top:1px solid var(--ye-line)"><strong>' + esc(t('recs')) + '</strong>'
      + (recs.length ? '<ul class="ye-recs">' + recs.map(function (r) {
        return '<li><span class="ye-pill" data-rating="' + ratingOf(r.rating) + '">' + esc(r.rating) + '</span> ' + esc(r.hint || r.id) + '</li>';
      }).join('') + '</ul>' : '<div class="ye-counter" style="margin-top:6px">' + esc(t('noRecs')) + '</div>')
      + '</div>';
    return head + '<div class="ye-findings" role="tabpanel">' + rows + '</div>' + recHtml;
  }

  function previewHtml() {
    var f = state.fields;
    var url = pageUrl();
    return '<header><h2>' + esc(t('preview')) + '</h2><span class="ye-grow"></span>'
      + '<span class="ye-lang"><button type="button" data-preview="desktop" aria-pressed="' + (state.preview === 'desktop') + '">' + esc(t('desktop')) + '</button>'
      + '<button type="button" data-preview="mobile" aria-pressed="' + (state.preview === 'mobile') + '">' + esc(t('mobile')) + '</button></span></header>'
      + '<div class="ye-body"><div class="ye-preview" data-mode="' + esc(state.preview) + '">'
      + '<div class="ye-url"><span class="ye-favicon"></span>' + esc(url) + '</div>'
      + '<div class="ye-title" data-preview-title>' + esc(f.title || t('keyphrase')) + '</div>'
      + '<div class="ye-desc" data-preview-desc>' + esc(f.description || '—') + '</div>'
      + '</div></div>';
  }

  function revsHtml() {
    var rows = state.revs || [];
    return '<header><h2>' + esc(t('revisions')) + '</h2><span class="ye-grow"></span>'
      + '<span class="ye-counter">' + rows.length + '</span></header>'
      + '<div class="ye-body"><div class="ye-revs">'
      + (rows.length ? rows.map(function (r) {
        return '<div class="ye-rev" data-rev="' + esc(r.id) + '"><span class="ye-meta">'
          + esc((r.at || r.createdAt || '').toString().slice(0, 19).replace('T', ' ')) + ' · v' + esc(r.version == null ? '—' : r.version)
          + '</span><button type="button" class="ye-btn ye-danger" data-action="rollback" data-rev-id="' + esc(r.id) + '">' + esc(t('rollback')) + '</button></div>';
      }).join('') : '<div class="ye-empty">' + esc(t('noRevs')) + '</div>')
      + '</div></div>';
  }

  function pageUrl() {
    var rec = state.record || {};
    var site = state.sites.filter(function (s) { return s.id === state.site; })[0];
    var base = (site && site.baseUrl) || 'https://site.local';
    var path = state.fields.slug ? (state.fields.slug.charAt(0) === '/' ? state.fields.slug : '/' + state.fields.slug) : (rec.url || '/');
    return base.replace(/\/$/, '') + path;
  }

  function showPicker() {
    var siteOpts = state.sites.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === state.site ? ' selected' : '') + '>' + esc(s.name || s.id) + '</option>';
    }).join('');
    var pageOpts = state.pages.map(function (p) {
      return '<option value="' + esc(p.id) + '"' + (p.id === state.pageId ? ' selected' : '') + '>' + esc(p.title || p.url || p.id) + '</option>';
    }).join('');
    return '<div class="ye-row" style="margin-bottom:12px">'
      + '<label class="ye-counter" for="ye-site">' + esc(t('sites')) + '</label>'
      + '<select id="ye-site" class="ye-input" data-picker="site" style="max-width:260px">' + (siteOpts || '<option>—</option>') + '</select>'
      + '<label class="ye-counter" for="ye-page">' + esc(t('pages')) + '</label>'
      + '<select id="ye-page" class="ye-input" data-picker="page" style="max-width:320px">' + (pageOpts || '<option>—</option>') + '</select>'
      + '</div>';
  }

  function renderLogin() {
    root.innerHTML = '<div class="ye-card" style="max-width:420px;margin:40px auto"><header><h2>' + esc(t('login')) + '</h2></header>'
      + '<div class="ye-body">' + (state.error ? '<div class="ye-alert" data-kind="error">' + esc(state.error) + '</div>' : '')
      + '<div class="ye-field"><label for="ye-email">' + esc(t('email')) + '</label><input id="ye-email" class="ye-input" type="email" autocomplete="username"></div>'
      + '<div class="ye-field"><label for="ye-password">' + esc(t('password')) + '</label><input id="ye-password" class="ye-input" type="password" autocomplete="current-password"></div>'
      + '<button type="button" class="ye-btn ye-primary" data-action="login">' + esc(t('signIn')) + '</button>'
      + '</div></div>';
    bind();
  }

  /* ---------------- behaviour ---------------- */
  function bind() {
    root.querySelectorAll('[data-lang]').forEach(function (b) {
      b.onclick = function () { applyLang(b.getAttribute('data-lang')); };           // keeps state.fields untouched
    });
    root.querySelectorAll('[data-tab]').forEach(function (b) {
      b.onclick = function () { state.tab = b.getAttribute('data-tab'); render(); };
    });
    root.querySelectorAll('[data-preview]').forEach(function (b) {
      b.onclick = function () { state.preview = b.getAttribute('data-preview'); render(); };
    });
    root.querySelectorAll('[data-f]').forEach(function (el) {
      el.oninput = onFieldInput;
    });
    root.querySelectorAll('[data-picker]').forEach(function (el) {
      el.onchange = function () {
        if (el.getAttribute('data-picker') === 'site') selectSite(el.value);
        else selectPage(el.value);
      };
    });
    root.querySelectorAll('[data-sf]').forEach(function (el) {
      el.oninput = onSettingsInput;
      el.onfocus = function () { state.focusVar = { kind: el.getAttribute('data-sf'), type: el.getAttribute('data-type') || null, el: el }; };
    });
    root.querySelectorAll('[data-var]').forEach(function (b) {
      b.onclick = function () {
        var token = b.getAttribute('data-var');
        var f = state.focusVar;
        if (!f || !f.el) return;
        var el = f.el, start = el.selectionStart == null ? el.value.length : el.selectionStart;
        el.value = el.value.slice(0, start) + token + el.value.slice(el.selectionEnd == null ? start : el.selectionEnd);
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
        onSettingsInput({ target: el });
      };
    });
    root.querySelectorAll('[data-action]').forEach(function (b) {
      b.onclick = function () {
        var a = b.getAttribute('data-action');
        if (a === 'save') save();
        else if (a === 'discard') discard();
        else if (a === 'login') login();
        else if (a === 'reload-server') loadPage(state.pageId, { force: true });
        else if (a === 'rollback') askRollback(b.getAttribute('data-rev-id'));
        else if (a === 'open-settings') { state.settingsOpen = true; render(); }
        else if (a === 'close-settings') { state.settingsOpen = false; render(); }
        else if (a === 'save-settings') saveSettings();
      };
    });
  }

  function setDirty(on) {
    state.dirty = !!on;
    var d = root.querySelector('[data-el="dirty"]');
    if (d) d.setAttribute('data-on', state.dirty ? '1' : '0');
    var s = root.querySelector('[data-el="status"]');
    if (s) s.textContent = state.saving ? t('saving') : (state.dirty ? t('unsaved') : '');
  }

  function onFieldInput(e) {
    var el = e.target, name = el.getAttribute('data-f');
    if (name === 'content') state.content = el.value;
    else if (name === 'keyphrases') state.extraKeyphrases = parseKeyphrases(el.value);
    else state.fields[name] = el.value;
    if (name === 'description' || name === 'content') {
      var counter = root.querySelector('[data-count="' + name + '"]');
      if (counter) {
        var limit = name === 'description' ? 160 : null;
        counter.textContent = el.value.length + (limit ? ' / ' + limit + ' ' + t('chars') : ' ' + t('chars'));
        counter.classList.toggle('ye-over', !!limit && el.value.length > limit);
      }
    }
    if (name === 'title') {
      var c2 = root.querySelector('[data-count="title"]');
      if (c2) {
        c2.textContent = el.value.length + ' / 60 ' + t('chars') + (el.value.length > 60 ? ' · ' + t('over') : '');
        c2.classList.toggle('ye-over', el.value.length > 60);
      }
    }
    var pt = root.querySelector('[data-preview-title]');
    if (pt) pt.textContent = state.fields.title || t('keyphrase');
    var pd = root.querySelector('[data-preview-desc]');
    if (pd) pd.textContent = state.fields.description || '—';
    setDirty(true);
    scheduleAnalysis();
  }

  function scheduleAnalysis() {
    if (state.analysisTimer) clearTimeout(state.analysisTimer);
    state.analysisTimer = setTimeout(runAnalysis, 400);           // debounce: typing never floods the API
  }

  function runAnalysis() {
    if (!state.pageId || !state.site) return;
    if (!state.content.trim()) return;                            // nothing to analyse: no fabricated score
    var seq = ++state.analysisSeq;
    if (state.analysisInFlight) { try { state.analysisInFlight.abort(); } catch (e) {} }
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    state.analysisInFlight = ctrl;
    var body = {
      content: state.content, keyphrase: state.fields.keyphrase, title: state.fields.title,
      description: state.fields.description, slug: state.fields.slug, lang: state.lang === 'en' ? 'en' : 'ar',
      keyphrases: state.extraKeyphrases
    };
    api('/websites/' + encodeURIComponent(state.site) + '/pages/' + encodeURIComponent(state.pageId) + '/analysis',
      { method: 'POST', body: body, signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) {
        if (seq !== state.analysisSeq) return;                    // an older response never overwrites a newer one
        if (r.status === 200 && r.json) { state.analysis = r.json; state.error = ''; render(); }
        else if (r.status === 401) { state.user = null; state.error = t('loginRequired'); render(); }
        else if (r.status === 403) {
          state.error = (r.json && r.json.error && r.json.error.code === 'CSRF_FAILED') ? t('loginRequired') : t('forbidden');
          render();
        }
        else if (r.status === 413) { /* too large: keep the previous analysis */ }
        else if (r.status !== 499) { state.error = t('analysisFailed'); render(); }
      })
      .catch(function (e) {
        if (seq !== state.analysisSeq || (e && e.name === 'AbortError')) return;
        state.error = t('network'); render();
      });
  }

  function login() {
    var email = (root.querySelector('#ye-email') || {}).value || '';
    var password = (root.querySelector('#ye-password') || {}).value || '';
    state.error = '';
    api('/auth/login', { method: 'POST', body: { email: email, password: password } })
      .then(function (r) {
        if (r.status === 202) { state.error = t('mfa'); return render(); }
        if (r.status !== 200 || !r.json) { state.error = (r.json && r.json.error && r.json.error.message) || t('unauthorized'); return render(); }
        state.csrf = r.json.csrf || '';
        return boot();
      })
      .catch(function () { state.error = t('network'); render(); });
  }

  function boot() {
    return api('/auth/state').then(function (s) {
      if (s.status !== 200) { state.user = null; return renderLogin(); }
      if (s.json && s.json.requiresAuth) { state.user = null; return renderLogin(); }
      state.user = { id: 'session' };
      state.csrf = (s.json && s.json.csrf) || '';          // the session's token, needed for POST/PUT
      return api('/websites').then(function (w) {
        state.sites = (w.json && w.json.rows) || [];
        if (!state.sites.length) { state.error = t('noSites'); render(); return; }
        return selectSite(state.sites[0].id);
      });
    }).catch(function () { state.error = t('network'); render(); });
  }

  function selectSite(id) {
    state.site = id;
    state.pages = []; state.pageId = null; state.record = null; state.analysis = null;
    state.fields = { keyphrase: '', title: '', slug: '', description: '' }; state.content = '';
    setDirty(false);
    return api('/websites/' + encodeURIComponent(id) + '/pages?limit=200').then(function (r) {
      state.pages = (r.json && r.json.rows) || [];
      loadSettings();
      if (!state.pages.length) { state.error = t('noPages'); render(); return; }
      return selectPage(state.pages[0].id);
    }).catch(function () { state.error = t('network'); render(); });
  }

  function selectPage(id) {
    state.pageId = id;
    return loadPage(id, { force: true });
  }

  function loadPage(id, opts) {
    opts = opts || {};
    if (!id) return Promise.resolve();
    return api('/websites/' + encodeURIComponent(state.site) + '/pages/' + encodeURIComponent(id)).then(function (r) {
      if (r.status === 404) { state.error = t('notFound'); return render(); }
      if (r.status === 401) { state.user = null; return renderLogin(); }
      if (r.status === 403) { state.error = t('unauthorized'); return render(); }
      if (r.status !== 200 || !r.json) { state.error = t('network'); return render(); }
      var rec = r.json.record || {};
      state.record = rec;
      state.fields = {
        keyphrase: rec.keyphrase || '', title: rec.title || '',
        slug: rec.slug || (rec.url || '').replace(/^\//, ''), description: rec.description || ''
      };
      // Persisted extra keyphrases load with the record, so editing continues where the last save left off.
      state.extraKeyphrases = Array.isArray(rec.keyphrases) ? rec.keyphrases.map(function (k) {
        return { phrase: k.phrase || '', synonyms: (k.synonyms || []).slice() };
      }).filter(function (k) { return k.phrase; }) : [];
      state.content = rec.content || rec.text || '';
      state.conflict = false; state.error = ''; state.notice = '';
      setDirty(false);
      render();
      loadRevisions();
      if (state.content) runAnalysis();
    }).catch(function () { state.error = t('network'); render(); });
  }

  function loadSettings() {
    if (!state.site) return Promise.resolve();
    return api('/websites/' + encodeURIComponent(state.site) + '/settings').then(function (r) {
      if (r.status !== 200 || !r.json) return;
      state.settings = r.json.settings || {};
      state.settingsDraft = JSON.parse(JSON.stringify(state.settings));
      state.settingsDirty = false; state.settingsError = '';
      render();
      previewSettings();
    }).catch(function () {});
  }

  function onSettingsInput(e) {
    var el = e.target, f = el.getAttribute('data-sf'), ty = el.getAttribute('data-type');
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
    var dirty = root.querySelector('[data-el="settings-dirty"]');
    if (dirty) { dirty.textContent = t('unsaved'); dirty.style.display = 'inline'; }
    scheduleSettingsPreview();
  }

  function scheduleSettingsPreview() {
    if (state.previewTimer) clearTimeout(state.previewTimer);
    state.previewTimer = setTimeout(previewSettings, 350);
  }

  function previewSettings() {
    var d = state.settingsDraft;
    if (!d || !state.site) return;
    api('/websites/' + encodeURIComponent(state.site) + '/settings/preview', { method: 'POST', body: {
      name: d.name, baseUrl: d.baseUrl, sep: d.sep, defaults: d.defaults, templates: d.templates,
      // demonstrate what the template itself produces: a page value would (correctly) win
      sample: { title: '', slug: (state.record && state.record.slug) || '', keyphrase: (state.fields && state.fields.keyphrase) || '', contentType: (state.record && state.record.contentType) || 'page', excerpt: '' }
    } }).then(function (r) {
      if (r.status !== 200 || !r.json) return;
      state.settingsPreview = r.json;
      var box = root.querySelector('#ye-settings-preview');
      if (!box) return;
      var tEl = box.querySelector('[data-svp-title]'), dEl = box.querySelector('[data-svp-desc]'), uEl = box.querySelector('[data-svp-url]');
      if (tEl) tEl.textContent = (r.json.preview.title && r.json.preview.title.value) || '—';
      if (dEl) dEl.textContent = (r.json.preview.description && r.json.preview.description.value) || '—';
      if (uEl) uEl.textContent = (r.json.preview.canonical && r.json.preview.canonical.value) || '';
    }).catch(function () {});
  }

  function saveSettings() {
    var d = state.settingsDraft;
    if (!d || state.settingsSaving) return;
    state.settingsSaving = true; state.settingsError = ''; state.settingsNotice = '';
    render();
    api('/websites/' + encodeURIComponent(state.site) + '/settings', { method: 'PUT', body: {
      name: d.name, baseUrl: d.baseUrl, sep: d.sep, defaults: d.defaults, templates: d.templates
    } }).then(function (r) {
      state.settingsSaving = false;
      if (r.status === 403) { state.settingsError = t('readOnly'); return render(); }
      if (r.status === 401) { state.user = null; return renderLogin(); }
      if (r.status === 400) { state.settingsError = (r.json && r.json.error && r.json.error.message) || t('settingsError'); return render(); }
      if (r.status !== 200 || !r.json) { state.settingsError = t('settingsError'); return render(); }
      state.settings = r.json.settings;
      state.settingsDraft = JSON.parse(JSON.stringify(r.json.settings));
      state.settingsDirty = false;
      state.settingsNotice = t('settingsSaved');
      render();
      previewSettings();
    }).catch(function () { state.settingsSaving = false; state.settingsError = t('network'); render(); });
  }

  function loadRevisions() {
    if (!state.pageId) return;
    api('/websites/' + encodeURIComponent(state.site) + '/pages/' + encodeURIComponent(state.pageId) + '/revisions').then(function (r) {
      state.revs = (r.json && r.json.rows) || [];
      var box = root.querySelector('#ye-revs');
      if (box) { box.outerHTML = '<section class="ye-card" id="ye-revs" style="margin-top:16px">' + revsHtml() + '</section>'; bind(); }
    }).catch(function () {});
  }

  function save() {
    if (!state.pageId || state.saving) return;
    state.saving = true; state.error = ''; state.notice = ''; state.conflict = false;
    render();
    var version = state.record && state.record.version != null ? state.record.version : null;
    var headers = {};
    if (version != null) headers['if-match'] = '"v' + version + '"';
    api('/websites/' + encodeURIComponent(state.site) + '/pages/' + encodeURIComponent(state.pageId), {
      method: 'PUT', headers: headers,
      body: { title: state.fields.title, description: state.fields.description, keyphrase: state.fields.keyphrase, keyphrases: state.extraKeyphrases, slug: state.fields.slug }
    }).then(function (r) {
      state.saving = false;
      if (r.status === 409) {                                        // never overwrite a newer revision
        state.conflict = true; state.notice = ''; state.error = ''; render(); return;
      }
      if (r.status === 400) {
        var msg = (r.json && r.json.error && r.json.error.message) || '';
        state.error = (/plugin/i.test(msg) ? t('veto') + ': ' : '') + msg;
        render(); return;
      }
      if (r.status === 401) { state.user = null; return renderLogin(); }
      if (r.status === 403) {
        var c403 = r.json && r.json.error && r.json.error.code;
        state.error = c403 === 'CSRF_FAILED' ? t('loginRequired') : t('unauthorized');
        return render();
      }
      if (r.status !== 200 || !r.json) { state.error = t('network'); return render(); }
      state.record = Object.assign({}, state.record, r.json.record || {}, { version: (r.json.record && r.json.record.version) });
      state.notice = t('saved') + ' · v' + (state.record.version == null ? '—' : state.record.version);
      setDirty(false);
      render();
      loadRevisions();
    }).catch(function () { state.saving = false; state.error = t('network'); render(); });
  }

  function discard() {
    return loadPage(state.pageId, { force: true });
  }

  function askRollback(revId) {
    var wrap = document.createElement('div');
    wrap.className = 'ye-modal';
    wrap.setAttribute('data-modal', 'rollback');
    wrap.innerHTML = '<div class="ye-card"><header><h2>' + esc(t('rollbackAsk')) + '</h2></header>'
      + '<div class="ye-actions"><button type="button" class="ye-btn" data-modal-cancel>' + esc(t('cancel')) + '</button>'
      + '<button type="button" class="ye-btn ye-primary" data-modal-confirm>' + esc(t('confirm')) + '</button></div></div>';
    document.body.appendChild(wrap);
    wrap.querySelector('[data-modal-cancel]').onclick = function () { wrap.remove(); };
    wrap.querySelector('[data-modal-confirm]').onclick = function () {
      wrap.remove();
      api('/websites/' + encodeURIComponent(state.site) + '/pages/' + encodeURIComponent(state.pageId) + '/rollback', { method: 'POST', body: { revisionId: revId } })
        .then(function (r) {
          if (r.status !== 200) { state.error = (r.json && r.json.error && r.json.error.message) || t('forbidden'); return render(); }
          state.notice = t('rollback');
          loadPage(state.pageId, { force: true });
        })
        .catch(function () { state.error = t('network'); render(); });
    };
  }

  window.addEventListener('beforeunload', function (e) {
    if (!state.dirty) return;
    e.preventDefault();
    e.returnValue = '';
  });

  boot();
})();
