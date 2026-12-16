/* RankMadar SEO — central multi-site dashboard.
 *
 * Plain browser JavaScript: no framework, no build step, no CDN, no inline styles (the page is
 * served under a strict CSP). Every number on this screen comes from the authenticated admin API —
 * the browser never scores anything itself.
 *
 * Screens: inventory (search · status filter · pagination · bulk selection), per-site drill-down
 * (settings summary, health per assessment, revisions, page sample), sign-in when the session is
 * gone. Arabic RTL and English LTR share one layout built from logical CSS properties.
 */
(function () {
  'use strict';

  var root = document.getElementById('rankmadar-admin');
  if (!root) return;

  var API = root.getAttribute('data-api') || '/api/admin';
  var AUTH = '/api/v1';
  var MAX_PAGES = Number(root.getAttribute('data-max-pages')) || 25;
  var MAX_CONC = Number(root.getAttribute('data-max-concurrency')) || 4;
  var DEF_PAGES = Number(root.getAttribute('data-default-pages')) || 5;

  /* ------------------------------------------------------------------ i18n */

  var I18N = {
    ar: {
      brand: 'RankMadar SEO', tagline: 'الإدارة المركزية للمواقع',
      signOut: 'خروج', langLabel: 'اللغة',
      search: 'بحث', searchPlaceholder: 'ابحث بالاسم أو الرابط…',
      status: 'الحالة', all: 'الكل', ok: 'سليم', partial: 'جزئي', stale: 'قديم', empty: 'فارغ',
      refresh: 'تحديث', selectAll: 'تحديد الكل', selected: 'محدد',
      sites: 'مواقع', pagesCount: 'الصفحات', analysed: 'محلَّلة', seo: 'SEO', readability: 'قابلية القراءة',
      issues: 'ملاحظات', lastAnalysed: 'آخر تحليل', never: 'لم يُحلَّل',
      open: 'تفاصيل', analyse: 'تحليل', back: 'رجوع',
      of: 'من', page: 'صفحة', maxPerPage: 'الحد الأقصى لكل صفحة',
      overview: 'نظرة عامة', settings: 'إعدادات الموقع', health: 'توزيع الملاحظات حسب الفحص',
      revisions: 'المراجعات', recentRevisions: 'مراجعة خلال {days} يوم', totalRevisions: 'إجمالي المراجعات',
      revisionScope: 'الصفحات المفحوصة', revisionWindowOff: 'التواريخ غير متاحة في هذا المخزن — العدد إجمالي',
      pageSample: 'عينة من الصفحات', url: 'الرابط', title: 'العنوان', state: 'الحالة',
      assessment: 'الفحص', good: 'جيد', bad: 'سيئ', notAnalysed: 'غير محللة', analysedShort: 'محللة',
      unavailable: 'غير متاح', na: 'لا ينطبق', keyphrase: 'عبارة مفتاحية', assessId: 'معرّف الفحص',
      statesBreakdown: 'توزيع الحالات', calendarNote: 'التواريخ بالتقويم الميلادي',
      openInEditor: 'افتح في المحرّر', editor: 'المحرّر', coverage: 'الصفحات ذات درجة',
      name: 'الاسم', baseUrl: 'الرابط الأساسي', sep: 'الفاصل', defaults: 'الحقول الافتراضية',
      templates: 'القوالب', none: '—', capabilities: 'الصلاحيات', canAnalyse: 'تحليل', canRead: 'قراءة',
      bulkTitle: 'تحليل دفعي', bulkRun: 'تحليل المحدد', bulkCancel: 'إلغاء',
      bulkProgress: 'جارٍ التحليل… {done} من {total}', bulkDone: 'انتهى: {n} صفحة — {e} خطأ',
      bulkNothing: 'كل الصفحات محلَّلة بالفعل.',
      selectHint: 'حدّد موقعاً واحداً على الأقل.',
      noSites: 'لا توجد مواقع بعد', noSitesHint: 'أنشئ موقعاً من واجهة البرمجة أو من المحرر ليظهر هنا.',
      noMatch: 'لا نتائج مطابقة', noMatchHint: 'جرّب كلمة بحث أخرى أو أزل عامل التصفية.', clear: 'مسح الفلاتر',
      loadError: 'تعذّر تحميل البيانات', retry: 'إعادة المحاولة',
      login: 'تسجيل الدخول', loginHint: 'هذه اللوحة تعرض بيانات المستأجرين — سجّل الدخول للمتابعة.',
      email: 'البريد الإلكتروني', password: 'كلمة المرور', signIn: 'دخول',
      forbidden: 'لا تملك صلاحية عرض هذه البيانات.', sessionExpired: 'انتهت الجلسة — سجّل الدخول مرة أخرى.',
      loading: 'جارٍ التحميل…', limitsNote: 'الحد الأقصى {max} موقعاً في الصفحة · حتى {pages} صفحة و{conc} تحليلاً متوازياً في الطلب الواحد',
      truncated: 'اقتُطع العدّ عند حد المتجر', orgs: 'المؤسسات', csrfMissing: 'تعذّر إرسال الطلب — أعد تحميل الصفحة.',
      emptySiteHint: 'لا صفحات محفوظة لهذا الموقع بعد.'
    },
    en: {
      brand: 'RankMadar SEO', tagline: 'Central site management',
      signOut: 'Sign out', langLabel: 'Language',
      search: 'Search', searchPlaceholder: 'Search by name or URL…',
      status: 'Status', all: 'All', ok: 'Healthy', partial: 'Partial', stale: 'Stale', empty: 'Empty',
      refresh: 'Refresh', selectAll: 'Select all', selected: 'selected',
      sites: 'sites', pagesCount: 'Pages', analysed: 'Analysed', seo: 'SEO', readability: 'Readability',
      issues: 'Issues', lastAnalysed: 'Last analysed', never: 'Never analysed',
      open: 'Details', analyse: 'Analyse', back: 'Back',
      of: 'of', page: 'page', maxPerPage: 'max per page',
      overview: 'Overview', settings: 'Site settings', health: 'Findings by assessment',
      revisions: 'Revisions', recentRevisions: '{days}-day revisions', totalRevisions: 'Total revisions',
      revisionScope: 'Pages scanned', revisionWindowOff: 'This store exposes no timestamps — the count is the total',
      pageSample: 'Page sample', url: 'URL', title: 'Title', state: 'State',
      assessment: 'Assessment', good: 'Good', bad: 'Bad', notAnalysed: 'not analysed', analysedShort: 'analysed',
      unavailable: 'unavailable', na: 'not applicable', keyphrase: 'keyphrase', assessId: 'assessment id',
      statesBreakdown: 'States', calendarNote: 'Dates use the Gregorian calendar',
      openInEditor: 'Open in the editor', editor: 'Editor', coverage: 'Pages with a score',
      name: 'Name', baseUrl: 'Base URL', sep: 'Separator', defaults: 'Default fields',
      templates: 'Templates', none: '—', capabilities: 'Capabilities', canAnalyse: 'analyse', canRead: 'read',
      bulkTitle: 'Bulk analysis', bulkRun: 'Analyse selected', bulkCancel: 'Cancel',
      bulkProgress: 'Analysing… {done} of {total}', bulkDone: 'Finished: {n} pages — {e} errors',
      bulkNothing: 'Every page is already analysed.',
      selectHint: 'Select at least one site.',
      noSites: 'No sites yet', noSitesHint: 'Create a website through the API or the editor and it appears here.',
      noMatch: 'No matching sites', noMatchHint: 'Try another search term or clear the filters.', clear: 'Clear filters',
      loadError: 'Could not load the data', retry: 'Retry',
      login: 'Sign in', loginHint: 'This dashboard shows tenant data — sign in to continue.',
      email: 'Email', password: 'Password', signIn: 'Sign in',
      forbidden: 'You do not have permission to read this data.', sessionExpired: 'Session expired — sign in again.',
      loading: 'Loading…', limitsNote: 'At most {max} sites per page · up to {pages} pages and {conc} parallel analyses per request',
      truncated: 'The count stopped at the store limit', orgs: 'Organizations', csrfMissing: 'Could not send the request — reload the page.',
      emptySiteHint: 'This site has no stored pages yet.'
    }
  };

  var text = function (key, vars) {
    var table = I18N[state.lang] || I18N.ar;
    var s = table[key] != null ? table[key] : (I18N.en[key] != null ? I18N.en[key] : key);
    if (vars) Object.keys(vars).forEach(function (k) { s = s.replace('{' + k + '}', String(vars[k])); });
    return s;
  };

  /* ------------------------------------------------------------------ state */

  var stored = null;
  try { stored = localStorage.getItem('rankmadar:admin:lang') || localStorage.getItem('youst:admin:lang'); } catch (e) { /* storage may be blocked */ }

  var state = {
    lang: stored === 'en' || stored === 'ar' ? stored : (root.getAttribute('data-lang') === 'en' ? 'en' : 'ar'),
    view: 'list',            // list | detail | login
    loading: true, error: null, fatal: null,
    me: null,
    sites: [], total: 0, limit: 20, offset: 0, hasMore: false, counts: null,
    q: '', status: '',
    detail: null,
    selection: {},
    job: null,
    hint: ''
  };

  /* ------------------------------------------------------------------ helpers */

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
  function ratingOf(score) {
    var n = num(score);
    if (n === null) return 'unavailable';
    return n >= 75 ? 'good' : n >= 50 ? 'ok' : 'bad';
  }
  function scoreText(score) {
    var n = num(score);
    return n === null ? text('unavailable') : String(Math.round(n));
  }
  /** Gregorian dates with Latin digits in both languages: an Arabic UI must not switch to Hijri. */
  function when(iso) {
    if (!iso) return text('never');
    var d = new Date(iso);
    if (isNaN(d.getTime())) return text('none');
    try {
      return new Intl.DateTimeFormat(state.lang === 'ar' ? 'ar-EG' : 'en-GB', {
        calendar: 'gregory', numberingSystem: 'latn', dateStyle: 'medium', timeStyle: 'short'
      }).format(d);
    } catch (e) { return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC'; }
  }
  /** The assessment ids the API returns, named for the reader; the raw id stays visible next to it. */
  var ASSESS_NAMES = {
    ar: {
      title: 'عنوان SEO', description: 'وصف الميتا', contentLength: 'طول المحتوى', h1: 'عنوان H1',
      emptyHeadings: 'عناوين فارغة', images: 'الصور والنصوص البديلة', links: 'الروابط',
      readability: 'قابلية القراءة', siteWideChecks: 'فحوص مستوى الموقع', keyphraseDistribution: 'توزيع العبارة'
    },
    en: {
      title: 'SEO title', description: 'Meta description', contentLength: 'Content length', h1: 'H1 heading',
      emptyHeadings: 'Empty headings', images: 'Images and alt text', links: 'Links',
      readability: 'Readability', siteWideChecks: 'Site-wide checks', keyphraseDistribution: 'Keyphrase distribution'
    }
  };
  function assessName(id) {
    var table = ASSESS_NAMES[state.lang] || ASSESS_NAMES.en;
    var base = String(id || '');
    if (base.indexOf('keyphrase:') === 0) return table.keyphrase || 'keyphrase';
    return table[base] || base;
  }
  function isKeyphraseId(id) { return String(id || '').indexOf('keyphrase:') === 0; }
  /** Group the API's state counters into the four buckets the UI talks about. */
  function groupedStates(states) {
    var s = states || {};
    return {
      good: (s.good || 0) + (s.even || 0),
      ok: (s.ok || 0) + (s.uneven || 0) + (s.concentrated || 0) + (s.duplicate || 0),
      bad: (s.bad || 0) + (s.missing || 0) + (s.overused || 0),
      na: (s.needs_site || 0) + (s.not_applicable || 0) + (s.unsupported || 0)
    };
  }

  function statusPill(status) {
    var key = status === 'ok' || status === 'partial' || status === 'stale' || status === 'empty' ? status : 'empty';
    return '<span class="ya-pill" data-state="' + key + '">' + esc(text(key)) + '</span>';
  }
  function selectedIds() { return Object.keys(state.selection).filter(function (k) { return state.selection[k]; }); }

  /* ------------------------------------------------------------------ API */

  function request(path, opts) {
    opts = opts || {};
    var headers = {};
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (opts.csrf && state.me && state.me.csrf) headers['x-csrf-token'] = state.me.csrf;
    return fetch(path, {
      method: opts.method || 'GET',
      headers: headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (json) {
        if (!res.ok) {
          var err = new Error((json && json.error && json.error.message) || ('HTTP ' + res.status));
          err.status = res.status;
          err.code = json && json.error ? json.error.code : null;
          throw err;
        }
        return json;
      });
    });
  }

  function errorText(err) {
    if (!err) return text('loadError');
    if (err.status === 401) return text('sessionExpired');
    if (err.status === 403) return err.code === 'CSRF_FAILED' ? text('csrfMissing') : text('forbidden');
    return err.message || text('loadError');
  }

  /* ------------------------------------------------------------------ shell */

  function renderShell(inner) {
    var dir = state.lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = state.lang;
    document.documentElement.dir = dir;
    var who = state.me && state.me.user
      ? '<span class="ya-ident"><strong>' + esc(state.me.user.email) + '</strong>'
        + (state.me.organizations && state.me.organizations.length ? ' · ' + esc(text('orgs')) + ': ' + esc(state.me.organizations.length) : '')
        + '</span>'
      : '';
    root.innerHTML =
      '<header class="ya-top">'
      + '<a class="ya-logo" href="/admin"><b>Y</b><span>' + esc(text('brand')) + '<small>' + esc(text('tagline')) + '</small></span></a>'
      + '<span class="ya-grow"></span>'
      + who
      + '<a class="ya-btn ya-small ya-link" href="/editor?lang=' + esc(state.lang) + '">' + esc(text('editor')) + '</a>'
      + '<div class="ya-lang" role="group" aria-label="' + esc(text('langLabel')) + '">'
      + '<button type="button" data-action="lang" data-lang="ar" aria-pressed="' + (state.lang === 'ar') + '">العربية</button>'
      + '<button type="button" data-action="lang" data-lang="en" aria-pressed="' + (state.lang === 'en') + '">English</button>'
      + '</div>'
      + (state.me && state.me.user ? '<button type="button" class="ya-btn ya-small" data-action="signout">' + esc(text('signOut')) + '</button>' : '')
      + '</header>'
      + '<main id="ya-main">' + inner + '</main>';
  }

  function render() {
    if (state.fatal) return renderShell(stateView(state.fatal));
    if (state.view === 'login') return renderShell(loginView());
    renderShell(state.view === 'detail' ? detailView() : listView());
    updateProgressNode();
  }

  function stateView(message) {
    return '<div class="ya-state ya-error" role="alert"><h2>' + esc(text('loadError')) + '</h2><p>' + esc(message) + '</p>'
      + '<button type="button" class="ya-btn ya-primary" data-action="boot">' + esc(text('retry')) + '</button></div>';
  }

  /* ------------------------------------------------------------------ login */

  function loginView() {
    return '<section class="ya-login"><header><h2>' + esc(text('login')) + '</h2></header>'
      + '<div class="ya-body">'
      + '<p class="ya-muted ya-small">' + esc(text('loginHint')) + '</p>'
      + '<div class="ya-field"><label for="ya-email">' + esc(text('email')) + '</label>'
      + '<input id="ya-email" class="ya-input" type="email" autocomplete="username" required></div>'
      + '<div class="ya-field"><label for="ya-password">' + esc(text('password')) + '</label>'
      + '<input id="ya-password" class="ya-input" type="password" autocomplete="current-password" required></div>'
      + '<div id="ya-login-error" class="ya-error-text" role="alert"></div>'
      + '<button type="button" class="ya-btn ya-primary" data-action="login">' + esc(text('signIn')) + '</button>'
      + '</div></section>';
  }

  /* ------------------------------------------------------------------ inventory */

  function listView() {
    var body;
    if (state.loading) {
      body = '<div class="ya-boot"><span class="ya-spinner" aria-hidden="true"></span><span>' + esc(text('loading')) + '</span></div>';
    } else if (state.error) {
      body = '<div class="ya-state ya-error" role="alert"><h2>' + esc(text('loadError')) + '</h2><p>' + esc(errorText(state.error)) + '</p>'
        + '<button type="button" class="ya-btn ya-primary" data-action="reload">' + esc(text('retry')) + '</button></div>';
    } else if (!state.sites.length) {
      var filtered = !!(state.q || state.status);
      body = filtered
        ? '<div class="ya-state"><h2>' + esc(text('noMatch')) + '</h2><p>' + esc(text('noMatchHint')) + '</p>'
          + '<button type="button" class="ya-btn" data-action="clear">' + esc(text('clear')) + '</button></div>'
        : '<div class="ya-state"><h2>' + esc(text('noSites')) + '</h2><p>' + esc(text('noSitesHint')) + '</p></div>';
    } else {
      body = '<div class="ya-list">' + state.sites.map(siteCard).join('') + '</div>';
    }

    var from = state.sites.length ? state.offset + 1 : 0;
    var to = state.offset + state.sites.length;
    var counts = state.counts || {};
    var byStatus = counts.byStatus || {};
    var summary = [
      '<span><b>' + esc(state.total) + '</b> ' + esc(text('sites')) + '</span>',
      '<span>' + esc(text('ok')) + ': <b>' + esc(byStatus.ok || 0) + '</b></span>',
      '<span>' + esc(text('partial')) + ': <b>' + esc(byStatus.partial || 0) + '</b></span>',
      '<span>' + esc(text('stale')) + ': <b>' + esc(byStatus.stale || 0) + '</b></span>',
      '<span>' + esc(text('empty')) + ': <b>' + esc(byStatus.empty || 0) + '</b></span>'
    ].join('');

    return '<div class="ya-toolbar">'
      + '<label class="ya-visually-hidden" for="ya-q">' + esc(text('search')) + '</label>'
      + '<input id="ya-q" class="ya-input" type="search" placeholder="' + esc(text('searchPlaceholder')) + '" value="' + esc(state.q) + '">'
      + '<label class="ya-visually-hidden" for="ya-status">' + esc(text('status')) + '</label>'
      + '<select id="ya-status" class="ya-select">'
      + [['', 'all'], ['ok', 'ok'], ['partial', 'partial'], ['stale', 'stale'], ['empty', 'empty']].map(function (pair) {
        return '<option value="' + pair[0] + '"' + (state.status === pair[0] ? ' selected' : '') + '>' + esc(text(pair[1])) + '</option>';
      }).join('')
      + '</select>'
      + '<label class="ya-check"><input type="checkbox" data-action="selectall"' + (allSelected() ? ' checked' : '') + '> ' + esc(text('selectAll')) + '</label>'
      + '<button type="button" class="ya-btn" data-action="reload">' + esc(text('refresh')) + '</button>'
      + '</div>'
      + '<div class="ya-count">' + summary + '</div>'
      + (state.hint ? '<p class="ya-hint" role="status">' + esc(state.hint) + '</p>' : '')
      + body
      + (state.sites.length ? '<div class="ya-count ya-pager">'
        + '<span>' + esc(from) + '–' + esc(to) + ' ' + esc(text('of')) + ' ' + esc(state.total) + '</span>'
        + '<span class="ya-grow"></span>'
        + '<button type="button" class="ya-btn ya-small" data-action="prev"' + (state.offset > 0 ? '' : ' disabled') + '>‹</button>'
        + '<span class="ya-small ya-muted">' + esc(state.limit) + ' ' + esc(text('maxPerPage')) + '</span>'
        + '<button type="button" class="ya-btn ya-small" data-action="next"' + (state.hasMore ? '' : ' disabled') + '>›</button>'
        + '</div>' : '')
      + bulkBar();
  }

  function siteCard(site) {
    var caps = site.capabilities || {};
    var isSel = !!state.selection[site.id];
    var checked = caps.selectable
      ? '<input type="checkbox" data-action="select" data-id="' + esc(site.id) + '"' + (isSel ? ' checked' : '') + ' aria-label="' + esc(site.name) + '">'
      : '<input type="checkbox" disabled aria-label="' + esc(site.name) + '">';
    return '<article class="ya-card' + (isSel ? ' ya-selected' : '') + '" data-id="' + esc(site.id) + '">'
      + '<div class="ya-card-head">'
      + checked
      + '<div class="ya-card-title"><h2>' + esc(site.name || text('none')) + '</h2>'
      + '<p>' + esc(site.baseUrl || text('none')) + '</p></div>'
      + '<span class="ya-grow"></span>'
      + statusPill(site.status)
      + '</div>'
      + '<div class="ya-metrics">'
      + metric('pagesCount', site.pages ? site.pages.total : 0, 'none')
      + metric('seo', scoreText(site.scores && site.scores.seo), ratingOf(site.scores && site.scores.seo))
      + metric('issues', site.issues ? site.issues.bad : 0, (site.issues && site.issues.bad) ? 'bad' : 'good')
      + '</div>'
      + statesRow(site.states)
      + '<div class="ya-meta">'
      + '<span>' + esc(text('analysed')) + ': <b>' + esc((site.pages && site.pages.analysed) || 0) + '/' + esc((site.pages && site.pages.total) || 0) + '</b></span>'
      + '<span>' + esc(text('readability')) + ': <b>' + esc(scoreText(site.scores && site.scores.readability)) + '</b></span>'
      + '<span>' + esc(text('lastAnalysed')) + ': <b>' + esc(when(site.lastAnalysedAt)) + '</b></span>'
      + '</div>'
      + '<div class="ya-actions">'
      + '<button type="button" class="ya-btn ya-small" data-action="detail" data-id="' + esc(site.id) + '">' + esc(text('open')) + '</button>'
      + (caps.analyse ? '<button type="button" class="ya-btn ya-primary ya-small" data-action="analyse" data-id="' + esc(site.id) + '">' + esc(text('analyse')) + '</button>' : '')
      + '</div>'
      + '</article>';
  }

  function metric(label, value, rating) {
    return '<div class="ya-metric" data-rating="' + esc(rating || 'none') + '">'
      + '<div class="ya-n">' + esc(value) + '</div><div class="ya-l">' + esc(text(label)) + '</div></div>';
  }

  /** The site's assessment states, grouped the way the editor groups them (good / ok / bad / N-A). */
  function statesRow(states) {
    if (!states) return '';
    var g = groupedStates(states);
    return '<div class="ya-states" aria-label="' + esc(text('statesBreakdown')) + '">'
      + '<span class="ya-state-chip" data-rating="good">' + esc(text('good')) + ' <b>' + esc(g.good) + '</b></span>'
      + '<span class="ya-state-chip" data-rating="ok">' + esc(text('ok')) + ' <b>' + esc(g.ok) + '</b></span>'
      + '<span class="ya-state-chip" data-rating="bad">' + esc(text('bad')) + ' <b>' + esc(g.bad) + '</b></span>'
      + '<span class="ya-state-chip" data-rating="na">' + esc(text('na')) + ' <b>' + esc(g.na) + '</b></span>'
      + '</div>';
  }

  function allSelected() {
    var selectable = state.sites.filter(function (s) { return s.capabilities && s.capabilities.selectable; });
    if (!selectable.length) return false;
    return selectable.every(function (s) { return state.selection[s.id]; });
  }

  function bulkBar() {
    var job = state.job;
    var ids = selectedIds();
    if (!job && !ids.length) return '';
    var percent = 0;
    var label = '';
    if (job) {
      percent = job.expected ? Math.min(100, Math.round((job.analysed / job.expected) * 100)) : 0;
      label = job.running
        ? text('bulkProgress', { done: job.analysed, total: job.expected || '…' })
        : text('bulkDone', { n: job.analysed, e: job.errors });
    } else {
      label = ids.length + ' ' + text('selected');
    }
    return '<div class="ya-bulk" role="region" aria-label="' + esc(text('bulkTitle')) + '">'
      + '<button type="button" class="ya-btn ya-primary" data-action="run"' + (job && job.running ? ' disabled' : '') + '>'
      + esc(text('bulkRun')) + '</button>'
      + (job && job.running ? '<button type="button" class="ya-btn" data-action="cancel">' + esc(text('bulkCancel')) + '</button>' : '')
      + '<progress class="ya-progress" id="ya-bar" max="100" value="' + percent + '" aria-label="' + esc(text('bulkTitle')) + '"></progress>'
      + '<span class="ya-small" id="ya-progress" aria-live="polite">' + esc(label) + '</span>'
      + '</div>';
  }

  function updateProgressNode() {
    var bar = root.querySelector('#ya-bar');
    var job = state.job;
    if (bar && job) {
      var percent = job.expected ? Math.min(100, Math.round((job.analysed / job.expected) * 100)) : 0;
      bar.value = percent;                                        // native <progress>: no inline styles
      bar.setAttribute('aria-valuetext', percent + '%');
    }
    var label = root.querySelector('#ya-progress');
    if (label && job) {
      label.textContent = job.running
        ? text('bulkProgress', { done: job.analysed, total: job.expected || '…' })
        : text('bulkDone', { n: job.analysed, e: job.errors });
    }
  }

  /* ------------------------------------------------------------------ detail */

  function detailView() {
    var d = state.detail;
    if (!d) return '<div class="ya-boot"><span class="ya-spinner" aria-hidden="true"></span><span>' + esc(text('loading')) + '</span></div>';
    var caps = d.capabilities || {};
    var settings = d.settings || {};
    var revisions = d.revisions || {};
    var health = d.health || { assessments: [], totals: {} };

    var overview = '<section class="ya-panel"><header><h2>' + esc(text('overview')) + '</h2>' + statusPill(d.siteStatus) + '</header>'
      + '<div class="ya-body"><div class="ya-metrics">'
      + metric('pagesCount', d.pages ? d.pages.total : 0, 'none')
      + metric('analysed', (d.pages ? d.pages.analysed : 0) + '/' + (d.pages ? d.pages.total : 0), 'none')
      + metric('seo', scoreText(d.scores && d.scores.seo), ratingOf(d.scores && d.scores.seo))
      + '</div>'
      + statesRow(d.states)
      + '<dl class="ya-kv ya-kv-spaced">'
      + '<dt>' + esc(text('readability')) + '</dt><dd>' + esc(scoreText(d.scores && d.scores.readability))
      + (d.scores && num(d.scores.readabilityPages) != null ? ' · ' + esc(text('coverage')) + ': ' + esc(d.scores.readabilityPages) + '/' + esc(d.pages ? d.pages.total : 0) : '') + '</dd>'
      + '<dt>' + esc(text('issues')) + '</dt><dd>' + esc((d.issues && d.issues.bad) || 0) + ' ' + esc(text('bad'))
      + ' · ' + esc((d.issues && d.issues.ok) || 0) + ' ' + esc(text('ok'))
      + ' · ' + esc((d.issues && d.issues.good) || 0) + ' ' + esc(text('good')) + '</dd>'
      + '<dt>' + esc(text('lastAnalysed')) + '</dt><dd>' + esc(when(d.lastAnalysedAt)) + '</dd>'
      + '<dt>' + esc(text('calendarNote')) + '</dt><dd class="ya-muted ya-small">' + esc(when(d.generatedAt)) + '</dd>'
      + '<dt>' + esc(text('capabilities')) + '</dt><dd>' + esc(text('canRead')) + ': ' + (caps.read ? '✓' : '✗')
      + ' · ' + esc(text('canAnalyse')) + ': ' + (caps.analyse ? '✓' : '✗') + '</dd>'
      + '</dl></div></section>';

    var settingsPanel = '<section class="ya-panel"><header><h2>' + esc(text('settings')) + '</h2></header>'
      + '<div class="ya-body"><dl class="ya-kv">'
      + '<dt>' + esc(text('name')) + '</dt><dd>' + esc(settings.name || text('none')) + '</dd>'
      + '<dt>' + esc(text('baseUrl')) + '</dt><dd class="ya-code">' + esc(settings.baseUrl || text('none')) + '</dd>'
      + '<dt>' + esc(text('sep')) + '</dt><dd class="ya-code">' + esc(settings.sep || text('none')) + '</dd>'
      + '<dt>' + esc(text('defaults')) + '</dt><dd>' + esc((settings.defaults || []).length ? settings.defaults.join(', ') : text('none')) + '</dd>'
      + '<dt>' + esc(text('templates')) + '</dt><dd>' + esc((settings.templates || []).length ? settings.templates.join(', ') : text('none')) + '</dd>'
      + '</dl></div></section>';

    var revisionsPanel = '<section class="ya-panel"><header><h2>' + esc(text('revisions')) + '</h2></header>'
      + '<div class="ya-body"><dl class="ya-kv">'
      + '<dt>' + esc(text('recentRevisions', { days: revisions.windowDays || 7 })) + '</dt><dd><b>' + esc(revisions.recent || 0) + '</b></dd>'
      + '<dt>' + esc(text('totalRevisions')) + '</dt><dd>' + esc(revisions.total || 0) + '</dd>'
      + '<dt>' + esc(text('revisionScope')) + '</dt><dd>' + esc(revisions.scannedPages || 0) + (revisions.truncated ? ' (' + esc(text('truncated')) + ')' : '') + '</dd>'
      + '</dl>'
      + (revisions.windowApplied === false ? '<p class="ya-note">' + esc(text('revisionWindowOff')) + '</p>' : '')
      + '</div></section>';

    var healthRows = (health.assessments || []).slice(0, 40).map(function (row) {
      return '<tr><td class="ya-id-cell"><span class="ya-assess-name">' + esc(assessName(row.id)) + '</span>'
        + '<code class="ya-assess-id">' + esc(isKeyphraseId(row.id) ? text('keyphrase') : row.id) + '</code>'
        + (isKeyphraseId(row.id) ? '<span class="ya-assess-kp">' + esc(String(row.id).replace(/^keyphrase:/, '')) + '</span>' : '')
        + '</td>'
        + '<td class="ya-num ya-bad">' + esc(row.bad) + '</td>'
        + '<td class="ya-num ya-ok">' + esc(row.ok) + '</td>'
        + '<td class="ya-num ya-good">' + esc(row.good) + '</td>'
        + '<td class="ya-num">' + esc(row.pages) + '</td></tr>';
    }).join('');

    var healthPanel = '<section class="ya-panel ya-wide"><header><h2>' + esc(text('health')) + '</h2>'
      + '<span class="ya-small ya-muted">' + esc((health.totals && health.totals.bad) || 0) + ' ' + esc(text('bad')) + '</span></header>'
      + '<div class="ya-body">'
      + (healthRows
        ? '<div class="ya-scroll"><table class="ya-table"><thead><tr>'
          + '<th>' + esc(text('assessment')) + '</th><th>' + esc(text('bad')) + '</th><th>' + esc(text('ok')) + '</th><th>' + esc(text('good')) + '</th><th>' + esc(text('pagesCount')) + '</th>'
          + '</tr></thead><tbody>' + healthRows + '</tbody></table></div>'
        : '<p class="ya-note">' + esc(text('emptySiteHint')) + '</p>')
      + '</div></section>';

    var pageRows = (d.pageRows || []).map(function (p) {
      var editorHref = '/editor?lang=' + encodeURIComponent(state.lang)
        + (d.site && d.site.id ? '&site=' + encodeURIComponent(d.site.id) : '')
        + (p.id ? '&page=' + encodeURIComponent(p.id) : '');
      return '<tr>'
        + '<td data-label="' + esc(text('url')) + '" class="ya-url">' + esc(p.url || text('none'))
        + ' <a class="ya-link ya-small" href="' + esc(editorHref) + '">' + esc(text('openInEditor')) + '</a></td>'
        + '<td data-label="' + esc(text('title')) + '">' + esc(p.title || text('none')) + '</td>'
        + '<td data-label="' + esc(text('seo')) + '" class="ya-num">' + esc(scoreText(p.seo !== undefined ? p.seo : null)) + '</td>'
        + '<td data-label="' + esc(text('readability')) + '" class="ya-num">' + esc(scoreText(p.readability !== undefined ? p.readability : null)) + '</td>'
        + '<td data-label="' + esc(text('state')) + '">' + (p.stale ? '<span class="ya-pill" data-state="stale">' + esc(text('stale')) + '</span>'
          : p.analysed ? '<span class="ya-pill" data-state="ok">' + esc(text('analysedShort')) + '</span>'
            : '<span class="ya-pill" data-state="empty">' + esc(text('notAnalysed')) + '</span>') + '</td></tr>';
    }).join('');

    var pagesPanel = '<section class="ya-panel ya-wide"><header><h2>' + esc(text('pageSample')) + '</h2>'
      + '<span class="ya-small ya-muted">' + esc(d.pageRowCount || 0) + ' / ' + esc(d.pages ? d.pages.total : 0) + '</span></header>'
      + '<div class="ya-body">'
      + (pageRows
        ? '<div class="ya-scroll"><table class="ya-table ya-table-cards"><thead><tr>'
          + '<th>' + esc(text('url')) + '</th><th>' + esc(text('title')) + '</th><th>' + esc(text('seo')) + '</th><th>' + esc(text('readability')) + '</th><th>' + esc(text('state')) + '</th>'
          + '</tr></thead><tbody>' + pageRows + '</tbody></table></div>'
        : '<p class="ya-note">' + esc(text('emptySiteHint')) + '</p>')
      + '</div></section>';

    return '<div class="ya-detail-head">'
      + '<button type="button" class="ya-btn ya-small" data-action="back">← ' + esc(text('back')) + '</button>'
      + '<div><h1>' + esc((d.site && d.site.name) || text('none')) + '</h1><div class="ya-url">' + esc((d.site && d.site.baseUrl) || '') + '</div></div>'
      + '<span class="ya-grow"></span>'
      + (d.site && d.site.id ? '<a class="ya-btn ya-small ya-link" href="/editor?lang=' + esc(state.lang) + '&site=' + esc(d.site.id) + '">' + esc(text('openInEditor')) + '</a>' : '')
      + (caps.analyse ? '<button type="button" class="ya-btn ya-primary" data-action="analyse" data-id="' + esc(d.site && d.site.id) + '">' + esc(text('analyse')) + '</button>' : '')
      + '</div>'
      + '<div class="ya-panels">' + overview + settingsPanel + revisionsPanel + healthPanel + pagesPanel + '</div>'
      + bulkBar();
  }

  /* ------------------------------------------------------------------ data flow */

  function boot() {
    state.fatal = null;
    state.loading = true;
    state.error = null;
    render();
    request(API + '/me').then(function (me) {
      state.me = me;
      state.limit = (me.limits && me.limits.inventory && me.limits.inventory.defaultLimit) || 20;
      state.view = 'list';
      return loadList();
    }).catch(function (err) {
      if (err.status === 401) { state.view = 'login'; state.loading = false; render(); return; }
      state.fatal = errorText(err);
      state.loading = false;
      render();
    });
  }

  function loadList() {
    state.loading = true;
    state.error = null;
    render();
    var qs = '?limit=' + state.limit + '&offset=' + state.offset
      + (state.q ? '&q=' + encodeURIComponent(state.q) : '')
      + (state.status ? '&status=' + encodeURIComponent(state.status) : '');
    return request(API + '/sites' + qs).then(function (out) {
      state.sites = out.rows || [];
      state.total = out.total || 0;
      state.hasMore = !!out.hasMore;
      state.counts = out.counts || null;
      state.loading = false;
      state.view = 'list';
      // Drop selections that are no longer on screen; keep the ones the user can still act on.
      var visible = {};
      state.sites.forEach(function (s) { if (state.selection[s.id]) visible[s.id] = true; });
      state.selection = visible;
      render();
    }).catch(function (err) {
      state.loading = false;
      state.error = err;
      if (err.status === 401) state.view = 'login';
      render();
    });
  }

  function openDetail(id) {
    state.view = 'detail';
    state.detail = null;
    render();
    return request(API + '/sites/' + encodeURIComponent(id)).then(function (d) {
      state.detail = d;
      render();
    }).catch(function (err) {
      state.view = 'list';
      state.error = err;
      render();
    });
  }

  function analyse(ids) {
    if (!ids.length || (state.job && state.job.running)) return;
    var job = { running: true, ids: ids.slice(), index: 0, analysed: 0, skipped: 0, errors: 0, expected: 0, cancel: false };
    state.job = job;
    render();

    function stepSite() {
      if (job.cancel || job.index >= job.ids.length) return finish();
      return stepPage(job.ids[job.index], null);
    }

    function stepPage(wid, cursor) {
      if (job.cancel) return finish();
      return request(API + '/sites/' + encodeURIComponent(wid) + '/bulk-analysis', {
        method: 'POST', csrf: true,
        body: { cursor: cursor, maxPages: DEF_PAGES, concurrency: Math.min(2, MAX_CONC) }
      }).then(function (out) {
        if (!cursor) {
          // First answer for this site: how many pages actually needed work.
          var needed = Math.max(0, ((out.totals && out.totals.pages) || 0) - ((out.totals && out.totals.analysedBefore) || 0));
          job.expected += needed;
        }
        job.analysed += (out.analysed || []).length;
        job.skipped += (out.skipped || []).length;
        job.errors += (out.errors || []).length;
        render();
        if (out.cursor) return stepPage(wid, out.cursor);
        job.index++;
        return stepSite();
      }).catch(function (err) {
        job.errors++;
        job.index++;
        state.error = err;
        return stepSite();
      });
    }

    function finish() {
      job.running = false;
      render();
      if (state.view === 'detail' && state.detail && state.detail.site) openDetail(state.detail.site.id);
      else loadList();
    }

    stepSite();
  }

  function signOut() {
    request(AUTH + '/auth/logout', { method: 'POST', csrf: true }).catch(function () { /* the cookie is cleared server-side anyway */ })
      .then(function () { state.me = null; state.view = 'login'; state.sites = []; render(); });
  }

  /* ------------------------------------------------------------------ events */

  var debounce = function (fn, ms) {
    var t = null;
    return function () {
      var args = arguments;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(null, args); }, ms);
    };
  };

  var searchSoon = debounce(function (value) {
    state.q = value;
    state.offset = 0;
    loadList();
  }, 250);

  root.addEventListener('click', function (event) {
    var el = event.target.closest('[data-action]');
    if (!el) return;
    var action = el.getAttribute('data-action');
    var id = el.getAttribute('data-id');

    if (action === 'lang') {
      var lang = el.getAttribute('data-lang');
      if (lang === state.lang) return;
      state.lang = lang;
      try { localStorage.setItem('rankmadar:admin:lang', lang); } catch (e) { /* ignore */ }
      render();
      return;
    }
    if (action === 'boot' || action === 'reload') { event.preventDefault(); boot(); return; }
    if (action === 'prev') { state.offset = Math.max(0, state.offset - state.limit); loadList(); return; }
    if (action === 'next') { if (state.hasMore) { state.offset += state.limit; loadList(); } return; }
    if (action === 'detail') { openDetail(id); return; }
    if (action === 'back') { state.view = 'list'; state.detail = null; loadList(); return; }
    if (action === 'clear') { state.q = ''; state.status = ''; state.offset = 0; loadList(); return; }
    if (action === 'analyse') { analyse([id]); return; }
    if (action === 'run') {
      var ids = selectedIds();
      if (!ids.length) { state.hint = text('selectHint'); render(); return; }
      state.hint = '';
      analyse(ids);
      return;
    }
    if (action === 'cancel') { if (state.job) { state.job.cancel = true; updateProgressNode(); } return; }
    if (action === 'signout') { signOut(); return; }
    if (action === 'login') {
      var email = (root.querySelector('#ya-email') || {}).value || '';
      var password = (root.querySelector('#ya-password') || {}).value || '';
      var box = root.querySelector('#ya-login-error');
      request(AUTH + '/auth/login', { method: 'POST', body: { email: email, password: password } })
        .then(function (out) { state.me = null; state.csrf = out.csrf; boot(); })
        .catch(function (err) { if (box) box.textContent = err.status === 429 ? text('retry') : (err.message || text('forbidden')); });
      return;
    }
  });

  root.addEventListener('change', function (event) {
    var el = event.target;
    if (!el || !el.getAttribute) return;
    var action = el.getAttribute('data-action');
    if (action === 'select') {
      var id = el.getAttribute('data-id');
      state.selection[id] = !!el.checked;
      render();
      return;
    }
    if (action === 'selectall') {
      var on = !!el.checked;
      state.sites.forEach(function (s) {
        if (s.capabilities && s.capabilities.selectable) state.selection[s.id] = on;
      });
      render();
      return;
    }
    if (el.id === 'ya-status') { state.status = el.value; state.offset = 0; loadList(); }
  });

  root.addEventListener('input', function (event) {
    var el = event.target;
    if (el && el.id === 'ya-q') searchSoon(el.value);
  });

  root.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && event.target && event.target.id === 'ya-q') {
      event.preventDefault();
      state.q = event.target.value;
      state.offset = 0;
      loadList();
    }
  });

  boot();
})();
