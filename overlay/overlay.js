/* RankMadar SEO overlay — injected by server/serve.mjs. Shadow DOM so site CSS never leaks in or out.
 * Layout follows the familiar SEO-metabox pattern (tabs, collapsible sections, traffic lights, Google preview).
 * No third-party logos or assets are used. */
(function () {
  'use strict';
  if (window.__rankmadarOverlay || window.top !== window) return;
  window.__rankmadarOverlay = true;
  var TOKEN = '__RANKMADAR_TOKEN__';
  var API = '/__rankmadar/api/';
  var PATH = location.pathname;

  var S = {
    open: false, tab: 'seo', page: null, fields: {}, kw: '', syn: '', related: [], slug: '',
    res: null, lang: 'ar', editing: false, region: null, dirty: false, prev: 'mobile', soc: 'fb', siteFilter: 'all',
    authors: [], pages: [], scan: {}, scanning: false, site: { url: '', name: '', sep: '|', logo: '', orgType: 'Organization', sameAs: [] },
    schemaOnSave: false, open_: { kw: true, gp: true, title: true, meta: true, an: true, adv: false, syn: false, rel: true, bad: true, ok: true, good: false, feedback: false }, schemaPreview: null, bulk: null
  };
  try { S.schemaOnSave = localStorage.getItem('youst:schemaOnSave') === '1'; } catch (e) { /* storage may be blocked */ }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function $(id) { return root.getElementById(id); }
  function get(u) { return fetch(u, { cache: 'no-store' }).then(function (r) { return r.json(); }); }
  function post(u, b) {
    return fetch(API + u, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RankMadar-Token': TOKEN }, body: JSON.stringify(b) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || r.status); return j; }); });
  }
  function toast(t) { var el = $('toast'); if (el) { el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(function () { el.classList.remove('on'); }, 3200); } }
  var debounce = function (fn, ms) { var t; return function () { var a = arguments; clearTimeout(t); t = setTimeout(function () { fn.apply(null, a); }, ms); }; };

  /* Inline mode: ?rankmadar=1 renders the metabox INSIDE the page flow (like WordPress), not as a drawer. */
  var INLINE = window.__RANKMADAR_INLINE === true || window.__YOUST_INLINE === true || /(?:^|[?&])rankmadar=1(?:&|$)/.test(location.search) || location.hash === '#rankmadar';
  var INLINE_CSS =
    '.panel{position:static;width:auto;max-width:1120px;height:auto;margin:26px auto;display:block;box-shadow:0 1px 4px rgba(0,0,0,.12);border:1px solid #dcdcde;border-radius:10px;overflow:hidden}' +
    '.body{flex:none;overflow:visible;max-height:none}' +
    '.fab{display:none!important}' +
    '.toast{position:fixed;bottom:16px;right:auto;left:50%;transform:translateX(-50%);max-width:min(560px,90vw)}' +
    '.inenote{background:#fff3cd;color:#664d03;font-size:12.5px;padding:6px 14px;border-bottom:1px solid #f0e0a8}' +
    '.pg{cursor:default}.pg a:hover{text-decoration:underline}' +
    '.filters{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.filters button{border:1px solid #8c8f94;background:#fff;border-radius:14px;padding:3px 11px;cursor:pointer;font:inherit;font-size:12.5px}' +
    '.filters button.on{background:#a4286a;border-color:#a4286a;color:#fff}' +
    '.wpbar{display:flex;gap:6px;align-items:center;padding:6px 10px;background:#f6f7f7;border:1px solid #dcdcde;border-radius:6px 6px 0 0;margin-top:10px;position:sticky;top:0;z-index:6}' +
    '.wpbar button{background:#fff;border:1px solid #8c8f94;border-radius:4px;padding:4px 9px;cursor:pointer;font:inherit;font-size:13px}' +
    '.wpbar .sp{flex:1}.editor{border:1px solid #dcdcde;border-top:0;border-radius:0 0 6px 6px;background:#fff;padding:18px 22px;max-height:60vh;overflow:auto;line-height:1.9}' +
    '.editor:focus{outline:2px solid #a4286a;outline-offset:-1px}.editor h2{font-size:1.35em;font-weight:700;margin:1em 0 .5em}.editor h3{font-size:1.15em;font-weight:700;margin:.9em 0 .45em}' +
    '.editor blockquote{border-inline-start:4px solid #a4286a;margin:.8em 0;padding:.2em 12px;color:#50575e;background:#fafafa}' +
    '.editor img{max-width:100%;height:auto}.editor a{color:#2271b1;text-decoration:underline}' +
    '.wpstats{display:flex;gap:12px;font-size:12px;color:#50575e;padding:4px 2px}';

  /* ---------------------------------------------------------- shell */
  var host = document.createElement('div');
  host.id = 'rankmadar-host';
  host.style.cssText = INLINE
    ? 'all:initial;display:block;position:relative;z-index:auto'
    : 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  var root = host.attachShadow({ mode: 'open' });
  root.innerHTML =
    '<style>' +
    ':host{font:14px/1.5 -apple-system,"Segoe UI",Tahoma,Arial,sans-serif}*{box-sizing:border-box}' +
    '.fab{pointer-events:auto;position:fixed;bottom:18px;left:18px;width:46px;height:46px;border-radius:50%;border:0;background:#a4286a;color:#fff;font:700 20px system-ui;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.3)}' +
    '.fab .dot{position:absolute;top:-2px;right:-2px;width:15px;height:15px;border-radius:50%;border:2px solid #fff;background:#bbb}' +
    '.panel{pointer-events:auto;position:fixed;top:0;right:0;height:100%;width:480px;max-width:100vw;background:#f0f0f1;color:#1e1e1e;direction:rtl;box-shadow:-4px 0 24px rgba(0,0,0,.25);display:none;flex-direction:column}.panel.on{display:flex}' +
    '.hd{display:flex;align-items:center;gap:8px;padding:10px 14px;background:#fff;border-bottom:1px solid #dcdcde}.hd b{flex:1;font-size:16px;color:#a4286a}.hd .sc{display:flex;gap:6px;align-items:center;font-size:12px;color:#50575e}' +
    '.hd button{background:#f6f7f7;border:1px solid #dcdcde;color:#1e1e1e;border-radius:4px;padding:3px 9px;cursor:pointer;font:inherit}' +
    '.tabs{display:flex;background:#fff;border-bottom:1px solid #dcdcde}.tabs button{flex:1;padding:11px 2px;border:0;background:none;cursor:pointer;font:inherit;border-bottom:3px solid transparent;color:#50575e;display:flex;gap:6px;align-items:center;justify-content:center}' +
    '.tabs button.on{border-color:#a4286a;color:#1e1e1e;font-weight:600}.tabs.tools{background:#f6f7f7;font-size:13px}.tabs.tools button{padding:7px 2px;border-bottom-width:2px}' +
    '.body{flex:1;overflow:auto;padding:0 0 12px}.ft{padding:10px 14px;border-top:1px solid #dcdcde;display:flex;gap:8px;background:#fff;align-items:center}.ft .grow{flex:1;font-size:12px;color:#50575e}' +
    '.sec{background:#fff;border-bottom:1px solid #dcdcde}.sh{width:100%;display:flex;align-items:center;gap:8px;padding:13px 16px;border:0;background:#fff;cursor:pointer;font:600 14px inherit;color:#1e1e1e;text-align:right}.sh .ch{margin-inline-start:auto;transition:.15s;color:#50575e}.sh.open .ch{transform:rotate(180deg)}' +
    '.sh .n{background:#f0f0f1;border-radius:10px;padding:0 8px;font-size:12px;font-weight:600}.sb{padding:2px 16px 16px}.prem{font-size:11px;background:#fff3cd;color:#664d03;border-radius:3px;padding:1px 6px;font-weight:600}' +
    'label.l{display:block;font-weight:600;margin:12px 0 5px;font-size:13px}input,textarea,select{width:100%;padding:8px 10px;border:1px solid #8c8f94;border-radius:4px;font:inherit;background:#fff;color:#1e1e1e}input:focus,textarea:focus,select:focus{outline:2px solid #a4286a;outline-offset:-1px;border-color:#a4286a}' +
    'textarea{min-height:76px;resize:vertical}.row{display:flex;gap:8px;align-items:center}.row>*{flex:1}.row>button,.row>.fx{flex:0 0 auto}' +
    '.btn{padding:7px 14px;border:1px solid #a4286a;border-radius:4px;background:#fff;color:#a4286a;cursor:pointer;font:inherit}.btn.pri{background:#a4286a;color:#fff}.btn.sm{padding:3px 10px;font-size:12.5px}.btn:disabled{opacity:.5;cursor:default}' +
    '.card{border:1px solid #e0e0e0;border-radius:6px;padding:10px 12px;margin:10px 0;background:#fff}.small{font-size:12px;color:#50575e}' +
    '.seg{display:inline-flex;border:1px solid #8c8f94;border-radius:4px;overflow:hidden}.seg button{border:0;background:#fff;padding:4px 12px;cursor:pointer;font:inherit;font-size:13px}.seg button.on{background:#a4286a;color:#fff}' +
    '.gp{background:#fff;border:1px solid #dadce0;border-radius:8px;padding:14px 16px;margin-top:8px;direction:ltr;text-align:left;font-family:arial,sans-serif}' +
    '.gp .top{display:flex;gap:10px;align-items:center;margin-bottom:6px}.gp .fav{width:28px;height:28px;border-radius:50%;background:#f1f3f4;display:grid;place-items:center;font-size:12px;color:#5f6368;flex:0 0 28px;overflow:hidden}.gp .fav img{width:18px;height:18px}' +
    '.gp .sn{font-size:14px;color:#202124;line-height:1.2}.gp .u{font-size:12px;color:#4d5156;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.gp .t{color:#1a0dab;font-size:20px;line-height:1.3;margin:2px 0 3px}.gp .d{color:#4d5156;font-size:14px;line-height:1.58}' +
    '.gp.mob{max-width:380px}.gp.mob .t{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:20px}.gp.mob .d{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;font-size:14px}' +
    '.gp.desk .t{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:600px;font-size:20px}.gp.desk .d{max-width:600px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}' +
    '.snip{position:relative}.snip .vars{display:flex;gap:6px;margin:6px 0 0;flex-wrap:wrap}.snip .vars button{border:1px solid #a4286a;background:#fff;color:#a4286a;border-radius:4px;padding:2px 8px;font:inherit;font-size:12px;cursor:pointer}' +
    '.bar{height:8px;background:#e0e0e0;border-radius:4px;margin-top:6px;overflow:hidden}.bar i{display:block;height:100%;width:0;border-radius:4px;background:#bbb;transition:width .15s}.cnt{display:flex;justify-content:space-between;font-size:12px;color:#50575e;margin-top:3px}' +
    '.tl{display:flex;align-items:center;gap:12px;padding:14px 16px}.tl .c{width:26px;height:26px;border-radius:50%;flex:0 0 26px;background:#bbb}.tl b{display:block;font-size:15px}.tl span.x{font-size:12.5px;color:#50575e}.tl .sc{margin-inline-start:auto;font:700 22px inherit;color:#1e1e1e}' +
    'ul.r{list-style:none;margin:0;padding:0}ul.r li{display:flex;gap:9px;padding:8px 0;border-bottom:1px solid #f0f0f1;font-size:13.5px;line-height:1.5}ul.r li:last-child{border:0}.d3{flex:0 0 10px;height:10px;border-radius:50%;margin-top:7px}' +
    '.good{background:#7ad03a}.ok{background:#ee7c1b}.bad{background:#dc3232}.feedback{background:#bbb}.hint{display:block;color:#7b1d52;margin-top:3px;font-size:12.5px}' +
    '.chip{display:inline-flex;gap:4px;align-items:center;background:#f3e6ee;border-radius:14px;padding:2px 10px;margin:2px;font-size:13px}.chip button{border:0;background:none;cursor:pointer;color:#a4286a}' +
    '.av{width:52px;height:52px;border-radius:50%;object-fit:cover;background:#eee;flex:0 0 52px}.al{display:flex;gap:10px;align-items:center;padding:8px;border:1px solid #e5e5e5;border-radius:8px;margin:6px 0;background:#fff}.al>div{flex:1}' +
    '.tb{display:flex;flex-wrap:wrap;gap:4px;margin:8px 0}.tb button{padding:4px 9px;border:1px solid #ccc;background:#fff;border-radius:4px;cursor:pointer;font:inherit}' +
    '.toast{position:fixed;bottom:70px;right:240px;transform:translateX(50%);background:#1e1e1e;color:#fff;padding:9px 16px;border-radius:6px;opacity:0;transition:.2s;pointer-events:none;direction:rtl;max-width:440px;z-index:5}.toast.on{opacity:1}' +
    '.pg{display:flex;gap:8px;align-items:center;padding:6px 16px;border-bottom:1px solid #f0f0f1;font-size:12.5px;direction:ltr;background:#fff}.pg a{flex:1;color:#1a0dab;text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pg .s{flex:0 0 34px;text-align:center;color:#fff;border-radius:4px;font-weight:700}' +
    '.fb{border:1px solid #dddfe2;background:#f2f3f5;border-radius:2px;overflow:hidden;direction:ltr;text-align:left;font-family:Helvetica,Arial,sans-serif}.fb .im{height:210px;background:#dfe1e5 center/cover no-repeat;display:grid;place-items:center;color:#8d949e;font-size:13px}.fb .tx{padding:10px 12px;border-top:1px solid #dddfe2}.fb .dm{font-size:12px;color:#606770;text-transform:uppercase}.fb .ti{font:600 16px Helvetica,Arial;color:#1d2129;margin:3px 0;max-height:40px;overflow:hidden}.fb .ds{font-size:14px;color:#606770;max-height:36px;overflow:hidden}' +
    '.tw{border:1px solid #cfd9de;border-radius:14px;overflow:hidden;direction:ltr;text-align:left;font-family:system-ui,Arial;background:#fff}.tw .im{height:200px;background:#e7ecf0 center/cover no-repeat;display:grid;place-items:center;color:#6b7c88;font-size:13px}.tw .tx{padding:10px 12px}.tw .ti{font-weight:700;font-size:15px;color:#0f1419}.tw .ds{font-size:14px;color:#536471}.tw .dm{font-size:13px;color:#536471}' +
    '.code{direction:ltr;text-align:left;background:#1e1e1e;color:#d4d4d4;border-radius:6px;padding:10px;font:12px/1.5 ui-monospace,Consolas,monospace;max-height:300px;overflow:auto;white-space:pre}' +
    '.tbl{width:100%;border-collapse:collapse;font-size:12.5px;direction:ltr}.tbl td,.tbl th{border-bottom:1px solid #eee;padding:4px 6px;text-align:left;vertical-align:top}.tbl th{background:#f6f7f7}' +
    '.chk{display:flex;gap:8px;align-items:center;margin:8px 0;font-size:13.5px}.chk input{width:auto}' +
    '</style>' +
    (INLINE ? '<style>' + INLINE_CSS + '</style>' : '') +
    '<button class="fab" id="fab" title="RankMadar SEO">Y<span class="dot" id="dot"></span></button>' +
    '<div class="panel" id="panel">' +
    (INLINE ? '<div class="inenote">وضع التحرير داخل الصفحة — التعديلات لا تُكتب في الملف حتى تضغط «حفظ في الملف».</div>' : '') +
    '<div class="hd"><b>RankMadar SEO</b><span class="sc" id="hdsc"></span><button id="lang">English</button><button id="close">✕</button></div>' +
    '<div class="tabs" id="tabs"><button data-t="seo"><i class="d3 feedback" id="tl-seo" style="margin:0"></i>SEO</button><button data-t="read"><i class="d3 feedback" id="tl-read" style="margin:0"></i>القراءة</button><button data-t="schema">Schema</button><button data-t="social">Social</button></div>' +
    '<div class="tabs tools" id="tools"><button data-t="content">✎ المحتوى</button><button data-t="authors">☺ المؤلفون</button><button data-t="bulk">⚙ دفعي</button><button data-t="site">▤ الموقع</button></div>' +
    '<div class="body" id="body"></div>' +
    '<div class="ft"><button class="btn pri" id="save">حفظ في الملف</button><button class="btn" id="restore" title="استرجاع النسخة الأصلية .bak">استرجاع الأصل</button><span class="grow" id="saveInfo"></span></div>' +
    '<div class="toast" id="toast"></div></div>';
  var panel = $('panel');
  if (INLINE) {
    var mountEl = document.querySelector('main') || document.querySelector('article') || document.body;
    mountEl.appendChild(host);
    S.open = true;
    panel.classList.add('on');
    var cb0 = $('close'); if (cb0) cb0.style.display = 'none';
  } else {
    document.documentElement.appendChild(host);
  }

  /* ---------------------------------------------------------- data */
  function load() {
    return Promise.all([get(API + 'page?path=' + encodeURIComponent(PATH)), get(API + 'authors'), get(API + 'site'), get(API + 'pages')]).then(function (a) {
      S.page = a[0]; S.authors = a[1].authors || []; S.site = a[2]; S.pages = (a[3] && a[3].pages) || [];
      S.fields = Object.assign({}, a[0].fields);
      S.slug = PATH.replace(/^\/|\/$/g, '');
      S.region = a[0].region ? a[0].region.html : null;
      var h1 = (S.region || '').match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      S.h1 = h1 ? h1[1].replace(/<[^>]+>/g, '').trim() : '';
      var k = document.querySelector('meta[name="keywords"]');
      if (!S.kw && k && k.content) S.kw = k.content.split(/[,،]/)[0].trim();
      render(); analyzeSoon();
    }).catch(function (e) { $('body').innerHTML = '<p style="padding:16px">تعذّر تحميل الصفحة: ' + esc(e.message) + '</p>'; });
  }

  function currentContent() {
    if (S.editing) { var el = editEl(); if (el) return cleanRegion(el); }
    return S.region || '';
  }

  function light(score) { return score >= 75 ? 'good' : score >= 50 ? 'ok' : 'bad'; }
  function analyze() {
    if (!window.Youst || !S.page) return;
    var content = currentContent();
    if (!content) { S.res = null; return render(); }
    var lang = (S.page.lang || document.documentElement.lang || 'ar').split('-')[0];
    try {
      S.res = window.Youst.analyze(content, {
        keyword: S.kw, synonyms: S.syn, relatedKeyphrases: S.related,
        title: S.fields.title || '', description: S.fields.description || '',
        slug: S.slug, permalink: S.fields.canonical || location.origin + PATH, locale: lang || 'ar'
      }, { premium: true });
    } catch (e) { toast('خطأ في التحليل: ' + e.message); return; }
    var ls = light(S.res.scores.seo), lr = light(S.res.scores.readability);
    ['seo', 'read'].forEach(function (k, i) { var e = $('tl-' + k); if (e) e.className = 'd3 ' + [ls, lr][i]; });
    $('dot').style.background = { good: '#7ad03a', ok: '#ee7c1b', bad: '#dc3232' }[ls === 'good' && lr === 'good' ? 'good' : (ls === 'bad' || lr === 'bad' ? 'bad' : 'ok')];
    $('hdsc').textContent = S.res.content.words + ' كلمة';
    if (S.tab === 'seo' || S.tab === 'read') renderAnalysis();
    if (S.tab === 'seo') renderTitleBar();
  }
  var analyzeSoon = debounce(analyze, 350);

  /* ---------------------------------------------------------- editor helpers */
  function editEl() { return document.querySelector('[data-rankmadar-editing]'); }
  function regionEl() {
    var a = document.querySelectorAll('article');
    if (a.length === 1) return a[0];
    var m = document.querySelectorAll('main');
    return m.length === 1 ? m[0] : document.body;
  }
  function cleanRegion(el) {
    var c = el.cloneNode(true);
    var h = c.querySelector && c.querySelector('#rankmadar-host'); if (h) h.remove();
    c.querySelectorAll('script[src*="__rankmadar"]').forEach(function (n) { n.remove(); });
    [c].concat([].slice.call(c.querySelectorAll('*'))).forEach(function (n) {
      n.removeAttribute('contenteditable'); n.removeAttribute('data-rankmadar-editing'); n.removeAttribute('spellcheck');
      if (n.style && !n.getAttribute('style')) n.removeAttribute('style');
    });
    return c.innerHTML;
  }
  function startEdit() {
    var el = regionEl(); if (!el) return toast('لا توجد منطقة تحرير');
    el.setAttribute('data-rankmadar-editing', '1'); el.setAttribute('contenteditable', 'true'); el.setAttribute('spellcheck', 'false');
    el.style.outline = '2px dashed #a4286a'; el.style.outlineOffset = '4px';
    el.addEventListener('input', onEdit);
    S.editing = true; render();
  }
  function stopEdit(discard) {
    var el = editEl(); if (!el) return;
    el.removeAttribute('contenteditable'); el.removeAttribute('data-rankmadar-editing'); el.style.outline = ''; el.style.outlineOffset = '';
    el.removeEventListener('input', onEdit);
    if (discard && S.page.region) el.innerHTML = S.page.region.html;
    S.editing = false; render();
  }
  function onEdit() { S.dirty = true; analyzeSoon(); var st = $('wstats'); if (st) st.textContent = editorStats(); }
  function editorStats() {
    var el = editEl(); if (!el) return '';
    var t = el.innerText || '';
    var words = t.split(/\s+/).filter(Boolean).length;
    var h = el.querySelectorAll('h1,h2,h3,h4').length;
    var a = el.querySelectorAll('a').length, img = el.querySelectorAll('img').length;
    return words + ' كلمة · ' + h + ' عنوان · ' + a + ' رابط · ' + img + ' صورة · ~' + Math.max(1, Math.round(words / 200)) + ' دقيقة قراءة';
  }
  function exec(cmd, val) { var el = editEl(); if (!el) return; el.focus(); document.execCommand(cmd, false, val || null); onEdit(); }
  function insertHtml(html) { var el = editEl(); if (!el) return toast('فعّل وضع التحرير أولاً'); el.focus(); document.execCommand('insertHTML', false, html); onEdit(); }

  /* Author box — inline styles only, so it looks right on any theme. */
  function authorBox(a) {
    var links = (a.links || []).map(function (l) { return '<a href="' + esc(l.url) + '" rel="noopener" style="margin-inline-end:10px">' + esc(l.label || l.url) + '</a>'; }).join('');
    var img = a.image ? '<img src="' + esc(a.image) + '" alt="' + esc(a.name) + '" width="72" height="72" loading="lazy" style="width:72px;height:72px;border-radius:50%;object-fit:cover;flex:0 0 72px">' : '';
    return '<aside class="rankmadar-author" data-rankmadar-author="' + esc(a.id) + '" itemscope itemtype="https://schema.org/Person" contenteditable="false" style="display:flex;gap:14px;align-items:flex-start;border:1px solid #e3e3e3;border-radius:10px;padding:14px;margin:28px 0;background:#fafafa">' +
      img + '<div><strong itemprop="name" style="font-size:1.05em">' + esc(a.name) + '</strong>' +
      (a.role ? '<div itemprop="jobTitle" style="color:#666;font-size:.9em">' + esc(a.role) + '</div>' : '') +
      (a.bio ? '<p itemprop="description" style="margin:.5em 0">' + esc(a.bio) + '</p>' : '') +
      (links ? '<div style="font-size:.9em">' + links + '</div>' : '') + '</div></aside>';
  }
  function placeAuthor(id) {
    var a = S.authors.filter(function (x) { return x.id === id; })[0]; var el = editEl();
    if (!a || !el) return toast('فعّل وضع التحرير أولاً');
    el.querySelectorAll('[data-rankmadar-author="' + id + '"]').forEach(function (n) { n.remove(); });
    el.insertAdjacentHTML('beforeend', authorBox(a)); onEdit(); toast('أُضيف صندوق المؤلف في آخر المقال');
  }
  function readFile(file) {
    return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.onerror = rej; r.readAsDataURL(file); });
  }
  function upload(file) { return readFile(file).then(function (d) { return post('upload', { name: file.name, dataUrl: d }); }); }
  function pickImage(cb) {
    var i = document.createElement('input'); i.type = 'file'; i.accept = 'image/png,image/jpeg,image/webp,image/gif';
    i.onchange = function () { if (i.files[0]) upload(i.files[0]).then(function (r) { cb(r.url); }).catch(function (e) { toast('فشل الرفع: ' + e.message); }); };
    i.click();
  }

  
  /* ---------------------------------------------------------- renderers */
  function render() {
    if (!S.page) { $('body').innerHTML = '<p style="padding:16px">جارٍ التحميل…</p>'; return; }
    root.querySelectorAll('#tabs button,#tools button').forEach(function (b) { b.classList.toggle('on', b.dataset.t === S.tab); });
    ({ seo: renderSeo, read: renderRead, schema: renderSchema, social: renderSocial, content: renderContent, authors: renderAuthors, bulk: renderBulk, site: renderSite })[S.tab]();
  }
  function sec(key, title, inner, badge) {
    var o = S.open_[key];
    return '<div class="sec"><button class="sh ' + (o ? 'open' : '') + '" data-acc="' + key + '">' + title + (badge != null ? ' <span class="n">' + badge + '</span>' : '') + '<span class="ch">⌄</span></button>' + (o ? '<div class="sb">' + inner + '</div>' : '') + '</div>';
  }
  function bindAcc() {
    root.querySelectorAll('[data-acc]').forEach(function (b) { b.onclick = function () { S.open_[b.dataset.acc] = !S.open_[b.dataset.acc]; render(); }; });
  }
  function fld(k) { return esc(S.fields[k] == null ? '' : S.fields[k]); }
  function titleWidth(t) { try { return window.Youst.measureTitleWidth(t); } catch (e) { return null; } }
  function setBar(id, pct, color) { var el = $(id); if (!el) return; el.firstElementChild.style.width = Math.min(100, pct) + '%'; el.firstElementChild.style.background = color; }

  function gpHtml() {
    var f = S.fields, t = f.title || document.title || '', d = f.description || '';
    var url = (f.canonical || location.origin + PATH).replace(/^https?:\/\//, '').replace(/\/$/, '').split('/');
    var crumb = url[0] + (url.length > 1 ? ' › ' + url.slice(1).join(' › ') : '');
    var name = S.site.name || url[0];
    var fav = S.site.logo ? '<img src="' + esc(S.site.logo) + '">' : esc((name || 'Y').charAt(0));
    return '<div class="gp ' + (S.prev === 'mobile' ? 'mob' : 'desk') + '"><div class="top"><span class="fav">' + fav + '</span><div style="min-width:0"><div class="sn">' + esc(name) + '</div><div class="u">' + esc(crumb) + '</div></div></div>' +
      '<div class="t">' + esc(t) + '</div><div class="d">' + (d ? esc(d) : '<span style="color:#9aa0a6">لا يوجد وصف — أضف وصفاً بين 120 و156 حرفاً</span>') + '</div></div>';
  }
  function updatePreview() {
    var gp = $('gpWrap'); if (gp) gp.innerHTML = gpHtml();
    var f = S.fields, tl = (f.title || '').length, dl = (f.description || '').length;
    if ($('tC')) $('tC').textContent = tl + ' حرف' + (titleWidth(f.title || '') != null ? ' · ' + Math.round(titleWidth(f.title || '')) + 'px' : '');
    if ($('dC')) $('dC').textContent = dl + ' حرف · المقترح 120–156';
    renderTitleBar();
    var w = titleWidth(f.title || '');
    var pct = (w != null ? w : tl * 9) / 6, over = (w != null ? w : tl * 9) > 600, under = (w != null ? w : tl * 9) < 400;
    setBar('tB', pct, !tl ? '#bbb' : over ? '#dc3232' : under ? '#ee7c1b' : '#7ad03a');
    setBar('dB', dl / 156 * 100, !dl ? '#bbb' : dl > 156 ? '#dc3232' : dl < 120 ? '#ee7c1b' : '#7ad03a');
  }
  function renderTitleBar() { /* bar is updated in updatePreview; kept as hook for analysis refresh */ }

  function varBtns(target) {
    return '<div class="vars">' + [['title', 'العنوان'], ['sitename', 'اسم الموقع'], ['sep', 'الفاصل'], ['excerpt', 'مقتطف'], ['h1', 'H1']].map(function (v) {
      return '<button data-ins="' + target + '|' + v[0] + '">+ ' + v[1] + '</button>';
    }).join('') + '</div>';
  }
  function varValue(k) {
    var plain = (S.region || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return { title: S.h1 || document.title, sitename: S.site.name || '', sep: S.site.sep || '|', excerpt: plain.slice(0, 150), h1: S.h1 }[k] || '';
  }

  function renderSeo() {
    var f = S.fields, rb = (f.robots || '').toLowerCase();
    var idx = rb.indexOf('noindex') < 0, fol = rb.indexOf('nofollow') < 0;
    var html =
      sec('kw', 'العبارة المفتاحية', '<input id="kw" value="' + esc(S.kw) + '" placeholder="مثال: مصانع الكابلات"><div class="small" style="margin-top:6px">العبارة التي تريد أن تظهر بها الصفحة في نتائج البحث.</div>') +
      sec('gp', 'معاينة جوجل',
        '<div class="seg" id="prevSeg"><button data-p="mobile" class="' + (S.prev === 'mobile' ? 'on' : '') + '">الموبايل</button><button data-p="desk" class="' + (S.prev === 'desk' ? 'on' : '') + '">الكمبيوتر</button></div>' +
        '<div id="gpWrap">' + gpHtml() + '</div>' +
        '<div class="snip"><label class="l">عنوان SEO</label><input id="title" value="' + fld('title') + '">' + varBtns('title') + '<div class="bar" id="tB"><i></i></div><div class="cnt"><span id="tC"></span><span>الأمثل 400–600 بكسل</span></div></div>' +
        '<label class="l">الرابط (slug)</label><input id="slug" dir="ltr" value="' + esc(S.slug) + '" disabled title="تغيير الرابط يتطلب نقل الملف">' +
        '<div class="snip"><label class="l">الوصف الوصفي</label><textarea id="description">' + fld('description') + '</textarea>' + varBtns('description') + '<div class="bar" id="dB"><i></i></div><div class="cnt"><span id="dC"></span></div></div>') +
      '<div class="sec"><div class="tl" id="tlSeo"></div><div style="padding:0 16px 8px" id="ana"></div></div>' +
      sec('syn', 'المرادفات <span class="prem">Premium</span>', '<input id="syn" value="' + esc(S.syn) + '" placeholder="كابلات كهربائية، أسلاك"><div class="small" style="margin-top:6px">تُحتسب كالعبارة المفتاحية في كل الفحوص.</div>') +
      sec('rel', 'عبارات مرتبطة <span class="prem">Premium</span>',
        '<div>' + S.related.map(function (r, i) { return '<span class="chip">' + esc(r) + '<button data-rm="' + i + '">✕</button></span>'; }).join('') + '</div>' +
        '<div class="row" style="margin-top:6px"><input id="relIn" placeholder="أضف عبارة مرتبطة (حتى 5)"><button class="btn" id="relAdd">+ إضافة</button></div><div id="relRes"></div>', S.related.length || null) +
      sec('adv', 'متقدم',
        '<label class="l">السماح لمحركات البحث بإظهار هذه الصفحة في النتائج؟</label><div class="seg" id="sIdx"><button data-v="1" class="' + (idx ? 'on' : '') + '">نعم</button><button data-v="0" class="' + (!idx ? 'on' : '') + '">لا</button></div>' +
        '<label class="l">هل تتبع محركات البحث الروابط في هذه الصفحة؟</label><div class="seg" id="sFol"><button data-v="1" class="' + (fol ? 'on' : '') + '">نعم</button><button data-v="0" class="' + (!fol ? 'on' : '') + '">لا</button></div>' +
        '<label class="l">الرابط الأساسي (Canonical)</label><input id="canonical" dir="ltr" value="' + fld('canonical') + '" placeholder="https://example.com/page/">');
    $('body').innerHTML = html; bindAcc(); updatePreview(); renderAnalysis();

    ['title', 'description', 'canonical'].forEach(function (k) {
      var e = $(k); if (!e) return; e.addEventListener('input', function () { S.fields[k] = e.value; S.dirty = true; updatePreview(); analyzeSoon(); });
    });
    var kw = $('kw'); if (kw) kw.oninput = function () { S.kw = this.value; analyzeSoon(); };
    var syn = $('syn'); if (syn) syn.oninput = function () { S.syn = this.value; analyzeSoon(); };
    root.querySelectorAll('#prevSeg button').forEach(function (b) { b.onclick = function () { S.prev = b.dataset.p; renderSeo(); }; });
    root.querySelectorAll('[data-ins]').forEach(function (b) {
      b.onclick = function () { var p = b.dataset.ins.split('|'); var e = $(p[0]); var v = varValue(p[1]); var pos = e.selectionStart == null ? e.value.length : e.selectionStart; e.value = e.value.slice(0, pos) + (pos && !/\s$/.test(e.value.slice(0, pos)) ? ' ' : '') + v + e.value.slice(pos); e.dispatchEvent(new Event('input')); e.focus(); };
    });
    var ra = $('relAdd'); if (ra) ra.onclick = function () { var v = $('relIn').value.trim(); if (v && S.related.length < 5) { S.related.push(v); S.open_.rel = true; renderSeo(); analyzeSoon(); } };
    root.querySelectorAll('[data-rm]').forEach(function (b) { b.onclick = function () { S.related.splice(+b.dataset.rm, 1); renderSeo(); analyzeSoon(); }; });
    function robots() {
      var i = root.querySelector('#sIdx .on'), fo = root.querySelector('#sFol .on');
      var v = ((i && i.dataset.v === '0') ? 'noindex' : 'index') + ',' + ((fo && fo.dataset.v === '0') ? 'nofollow' : 'follow');
      S.fields.robots = v === 'index,follow' && !S.page.fields.robots ? '' : v; S.dirty = true;
    }
    ['sIdx', 'sFol'].forEach(function (id) { var seg = $(id); if (!seg) return; seg.querySelectorAll('button').forEach(function (b) { b.onclick = function () { seg.querySelectorAll('button').forEach(function (x) { x.classList.remove('on'); }); b.classList.add('on'); robots(); }; }); });
  }

  function tr(t) { return S.lang === 'ar' && window.Youst ? window.Youst.translateText(t, 'ar') : t; }
  function plain(h) { return String(h || '').replace(/<[^>]+>/g, ''); }
  function row(r) {
    var hint = S.lang === 'ar' && window.Youst ? window.Youst.hintFor(r.id, 'ar') : '';
    return '<li><span class="d3 ' + r.rating + '"></span><div>' + esc(plain(tr(r.text))) + (hint && r.rating !== 'good' ? '<span class="hint">💡 ' + esc(hint) + '</span>' : '') + '</div></li>';
  }
  function groups(list) {
    var all = list.filter(function (r) { return r.text; });
    var names = { bad: 'المشاكل', ok: 'التحسينات', good: 'نتائج جيدة', feedback: 'غير متاح' };
    return ['bad', 'ok', 'good', 'feedback'].map(function (k) {
      var items = all.filter(function (r) { return r.rating === k; }); if (!items.length) return '';
      var o = S.open_[k];
      return '<div><button class="sh ' + (o ? 'open' : '') + '" style="padding:10px 0" data-acc="' + k + '"><i class="d3 ' + k + '" style="margin:0"></i>' + names[k] + ' <span class="n">' + items.length + '</span><span class="ch">⌄</span></button>' + (o ? '<ul class="r">' + items.map(row).join('') + '</ul>' : '') + '</div>';
    }).join('');
  }
  function tlHeader(score, title, sub) {
    var k = light(score), label = { good: 'جيد', ok: 'يحتاج تحسين', bad: 'يحتاج تغيير' }[k];
    return '<div class="c ' + k + '" style="width:26px;height:26px;border-radius:50%;flex:0 0 26px"></div><div><b>' + title + ': ' + label + '</b><span class="x">' + sub + '</span></div><span class="sc">' + score + '</span>';
  }
  function renderAnalysis() {
    var seoBox = $('ana'), tl = $('tlSeo'), rd = $('anaR'), tlr = $('tlRead');
    if (!S.res) { if (seoBox) seoBox.innerHTML = '<p class="small">لا يوجد محتوى للتحليل</p>'; return; }
    if (seoBox) {
      var n = S.res.seo.filter(function (r) { return r.text; }).length;
      tl.innerHTML = tlHeader(S.res.scores.seo, 'تحليل SEO', n + ' فحصاً');
      seoBox.innerHTML = groups(S.res.seo) + ((S.res.notes || []).length ? '<p class="small" style="direction:ltr;text-align:left">' + esc(S.res.notes.join(' · ')) + '</p>' : '');
    }
    if (rd) {
      tlr.innerHTML = tlHeader(S.res.scores.readability, 'سهولة القراءة', S.res.readability.filter(function (r) { return r.text; }).length + ' فحصاً');
      rd.innerHTML = groups(S.res.readability);
    }
    var rr = $('relRes'); if (rr) rr.innerHTML = (S.res.related || []).map(function (x) {
      return '<div class="card"><b>' + esc(x.keyword) + '</b> <span class="small">— ' + x.score + '</span><ul class="r">' + x.results.filter(function (r) { return r.text; }).map(row).join('') + '</ul></div>';
    }).join('');
    root.querySelectorAll('#ana [data-acc],#anaR [data-acc]').forEach(function (b) { b.onclick = function () { S.open_[b.dataset.acc] = !S.open_[b.dataset.acc]; renderAnalysis(); }; });
  }
  function renderRead() {
    $('body').innerHTML = '<div class="sec"><div class="tl" id="tlRead"></div><div style="padding:0 16px 8px" id="anaR"></div></div>';
    renderAnalysis();
  }

  function renderSocial() {
    var f = S.fields, fb = S.soc === 'fb';
    var title = fb ? (f.ogTitle || f.title || '') : (f.twitterTitle || f.ogTitle || f.title || '');
    var desc = fb ? (f.ogDescription || f.description || '') : (f.twitterDescription || f.ogDescription || f.description || '');
    var img = fb ? (f.ogImage || '') : (f.twitterImage || f.ogImage || '');
    var dom = location.hostname.toUpperCase();
    var im = img ? 'style="background-image:url(\'' + esc(img) + '\')"' : '';
    var prev = fb
      ? '<div class="fb"><div class="im" ' + im + '>' + (img ? '' : 'لا توجد صورة') + '</div><div class="tx"><div class="dm">' + esc(dom) + '</div><div class="ti">' + esc(title) + '</div><div class="ds">' + esc(desc) + '</div></div></div>'
      : '<div class="tw"><div class="im" ' + im + '>' + (img ? '' : 'لا توجد صورة') + '</div><div class="tx"><div class="dm">' + esc(location.hostname) + '</div><div class="ti">' + esc(title) + '</div><div class="ds">' + esc(desc) + '</div></div></div>';
    var p = fb ? 'og' : 'twitter';
    $('body').innerHTML = '<div class="sec"><div class="sb" style="padding-top:14px"><div class="seg" id="socSeg"><button data-s="fb" class="' + (fb ? 'on' : '') + '">فيسبوك</button><button data-s="x" class="' + (!fb ? 'on' : '') + '">X / تويتر</button></div><div style="margin-top:10px" id="socPrev">' + prev + '</div>' +
      '<label class="l">الصورة</label><div class="row"><input id="' + p + 'Image" dir="ltr" value="' + fld(p + 'Image') + '" placeholder="https://…"><button class="btn fx" id="socUp">رفع</button></div>' +
      '<label class="l">العنوان</label><input id="' + p + 'Title" value="' + fld(p + 'Title') + '" placeholder="افتراضياً: عنوان SEO">' +
      '<label class="l">الوصف</label><textarea id="' + p + 'Description" placeholder="افتراضياً: الوصف الوصفي">' + fld(p + 'Description') + '</textarea>' +
      (fb ? '' : '<label class="l">نوع البطاقة</label><select id="twitterCard"><option value="">—</option><option>summary</option><option>summary_large_image</option></select>') + '</div></div>';
    if (!fb && $('twitterCard')) $('twitterCard').value = f.twitterCard || '';
    root.querySelectorAll('#socSeg button').forEach(function (b) { b.onclick = function () { S.soc = b.dataset.s; renderSocial(); }; });
    [p + 'Image', p + 'Title', p + 'Description', 'twitterCard'].forEach(function (k) {
      var e = $(k); if (!e) return; e.addEventListener('input', function () { S.fields[k] = e.value; S.dirty = true; var sp = $('socPrev'); if (sp && k !== 'twitterCard') { var keep = document.activeElement; } if (k !== p + 'Image') return; renderSocial(); });
    });
    $('socUp').onclick = function () { pickImage(function (u) { S.fields[p + 'Image'] = location.origin + u; S.dirty = true; renderSocial(); toast('تم رفع الصورة'); }); };
  }

  function renderSchema() {
    var f = S.fields, st = S.site;
    if (!st.url && S.open_.site === undefined) S.open_.site = true;   // first-time setup: show the site settings
    var opts = function (list, cur, first) { return '<option value="">' + first + '</option>' + list.map(function (o) { return '<option' + (cur === o ? ' selected' : '') + '>' + o + '</option>'; }).join(''); };
    $('body').innerHTML =
      '<div class="sec"><div class="sb" style="padding-top:14px">' +
      '<label class="l">نوع الصفحة</label><select id="schemaPageType">' + opts(['WebPage', 'AboutPage', 'ContactPage', 'CollectionPage', 'ItemPage', 'FAQPage', 'ProfilePage'], f.schemaPageType, 'الافتراضي (WebPage)') + '</select>' +
      '<label class="l">نوع المقال</label><select id="schemaArticleType">' + opts(['Article', 'NewsArticle', 'BlogPosting', 'TechArticle'], f.schemaArticleType, 'لا ينطبق') + '</select>' +
      '<label class="l">عنوان مسار التنقل (Breadcrumb)</label><input id="breadcrumbTitle" value="' + fld('breadcrumbTitle') + '" placeholder="افتراضياً: عنوان SEO">' +
      '<div class="chk"><input type="checkbox" id="schOn" ' + (S.schemaOnSave ? 'checked' : '') + '><label for="schOn">إنشاء JSON-LD في &lt;head&gt; عند الحفظ</label></div>' +
      '<div class="row"><button class="btn" id="schPrev">معاينة JSON-LD</button></div><div id="schOut"></div></div></div>' +
      sec('site', 'إعدادات الموقع (للمخطط ومعاينة جوجل)',
        '<label class="l">رابط الموقع (مطلوب)</label><input id="sUrl" dir="ltr" value="' + esc(st.url) + '" placeholder="https://example.com">' +
        '<label class="l">اسم الموقع</label><input id="sName" value="' + esc(st.name) + '">' +
        '<div class="row"><div><label class="l">الفاصل</label><input id="sSep" value="' + esc(st.sep) + '"></div><div><label class="l">الجهة</label><select id="sOrg"><option' + (st.orgType !== 'Person' ? ' selected' : '') + '>Organization</option><option' + (st.orgType === 'Person' ? ' selected' : '') + '>Person</option></select></div></div>' +
        '<label class="l">الشعار</label><div class="row"><input id="sLogo" dir="ltr" value="' + esc(st.logo) + '"><button class="btn fx" id="sLogoUp">رفع</button></div>' +
        '<label class="l">حسابات التواصل (رابط في كل سطر)</label><textarea id="sSame" dir="ltr">' + esc((st.sameAs || []).join('\n')) + '</textarea>' +
        '<div style="margin-top:10px"><button class="btn pri" id="sSave">حفظ إعدادات الموقع</button></div>');
    bindAcc();
    ['schemaPageType', 'schemaArticleType', 'breadcrumbTitle'].forEach(function (k) { $(k).addEventListener('input', function () { S.fields[k] = this.value; S.dirty = true; }); });
    $('schOn').onchange = function () { S.schemaOnSave = this.checked; try { localStorage.setItem('youst:schemaOnSave', this.checked ? '1' : '0'); } catch (e) { /* ignore */ } };
    $('schPrev').onclick = function () {
      get(API + 'schema-preview?path=' + encodeURIComponent(PATH)).then(function (r) {
        $('schOut').innerHTML = r.error ? '<p class="small" style="color:#dc3232">' + esc(r.error) + '</p>' : '<p class="small">المعاينة من الملف المحفوظ على القرص (احفظ أولاً لتظهر تعديلاتك).</p><div class="code">' + esc(JSON.stringify(r.schema, null, 2)) + '</div>';
      });
    };
    $('sLogoUp').onclick = function () { pickImage(function (u) { $('sLogo').value = u; }); };
    $('sSave').onclick = function () {
      post('site', { url: $('sUrl').value.trim(), name: $('sName').value.trim(), sep: $('sSep').value.trim() || '|', orgType: $('sOrg').value, logo: $('sLogo').value.trim(), sameAs: $('sSame').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean) })
        .then(function (r) { S.site = r; toast(r.url ? 'حُفظت إعدادات الموقع' : 'تنبيه: رابط الموقع غير صالح فلم يُحفظ'); }).catch(function (e) { toast(e.message); });
    };
  }

  /* ---- bulk: whole folder at once (plan = dry run, apply = write with .bak) ---- */
  function bulkRules() {
    var v = function (id) { return ($(id) || {}).value || ''; }, c = function (id) { return !!($(id) && $(id).checked); };
    var head = { titleTemplate: v('bTitle'), descTemplate: v('bDesc'), onlyMissing: c('bMissing'), robots: v('bRobots'), canonical: c('bCanon'), ogFromSeo: c('bOg') };
    var body = { find: v('bFind'), replace: v('bRepl'), regex: c('bRegex'), fillAlt: c('bAlt'), authorId: v('bAuthor') };
    return { scope: { prefix: v('bPrefix'), include: v('bInc'), exclude: v('bExc') }, head: head, body: body, schema: c('bSchema') };
  }
  function renderBulk() {
    var B = S.bulk || {};
    $('body').innerHTML =
      '<div class="sec"><div class="sb" style="padding-top:14px"><b>النطاق</b>' +
      '<label class="l">مسار يبدأ بـ</label><input id="bPrefix" dir="ltr" value="' + esc(B.prefix || '/') + '" placeholder="/factories/">' +
      '<div class="row"><div><label class="l">يطابق (regex)</label><input id="bInc" dir="ltr" value="' + esc(B.inc || '') + '"></div><div><label class="l">يستثني (regex)</label><input id="bExc" dir="ltr" value="' + esc(B.exc || '') + '"></div></div></div></div>' +
      '<div class="sec"><div class="sb" style="padding-top:14px"><b>وسوم الرأس</b> <span class="small">المتغيرات: %%title%% %%h1%% %%sitename%% %%sep%% %%excerpt%% %%slug%%</span>' +
      '<label class="l">قالب العنوان</label><input id="bTitle" dir="auto" value="' + esc(B.title == null ? '%%title%% %%sep%% %%sitename%%' : B.title) + '">' +
      '<label class="l">قالب الوصف</label><input id="bDesc" dir="auto" value="' + esc(B.desc == null ? '%%excerpt%%' : B.desc) + '">' +
      '<div class="chk"><input type="checkbox" id="bMissing" checked><label for="bMissing">املأ الحقول الفارغة فقط (لا تستبدل الموجود)</label></div>' +
      '<div class="chk"><input type="checkbox" id="bCanon" checked><label for="bCanon">Canonical تلقائي من رابط الموقع</label></div>' +
      '<div class="chk"><input type="checkbox" id="bOg" checked><label for="bOg">Open Graph وX من عنوان ووصف SEO</label></div>' +
      '<label class="l">Robots</label><select id="bRobots"><option value="">بدون تغيير</option><option>index,follow</option><option>noindex,follow</option><option>noindex,nofollow</option></select></div></div>' +
      '<div class="sec"><div class="sb" style="padding-top:14px"><b>المحتوى</b>' +
      '<div class="row"><div><label class="l">بحث</label><input id="bFind"></div><div><label class="l">استبدال</label><input id="bRepl"></div></div>' +
      '<div class="chk"><input type="checkbox" id="bRegex"><label for="bRegex">البحث تعبير نمطي (regex)</label></div>' +
      '<div class="chk"><input type="checkbox" id="bAlt"><label for="bAlt">املأ alt المفقود من اسم ملف الصورة</label></div>' +
      '<label class="l">إدراج صندوق مؤلف في آخر كل مقال</label><select id="bAuthor"><option value="">— لا —</option>' + S.authors.map(function (a) { return '<option value="' + esc(a.id) + '">' + esc(a.name) + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="sec"><div class="sb" style="padding-top:14px"><div class="chk"><input type="checkbox" id="bSchema" checked><label for="bSchema"><b>توليد JSON-LD</b> لكل صفحة (يحتاج رابط الموقع في تبويب Schema)</label></div>' +
      '<div class="row"><button class="btn" id="bPlan">معاينة (بدون كتابة)</button><button class="btn pri" id="bApply" disabled>تطبيق على الملفات</button></div><div id="bOut"></div></div></div>';
    if (B.out) drawBulk(B.out);
    var keep = function () { var r = bulkRules(); S.bulk = Object.assign({}, S.bulk, { prefix: r.scope.prefix, inc: r.scope.include, exc: r.scope.exclude, title: r.head.titleTemplate, desc: r.head.descTemplate }); };
    $('bPlan').onclick = function () { keep(); $('bOut').innerHTML = '<p class="small">جارٍ التحليل…</p>'; post('bulk-plan', bulkRules()).then(function (r) { S.bulk.out = r; S.bulk.rules = JSON.stringify(bulkRules()); drawBulk(r); }).catch(function (e) { $('bOut').innerHTML = '<p style="color:#dc3232">' + esc(e.message) + '</p>'; }); };
    $('bApply').onclick = function () {
      var rules = bulkRules(); if (JSON.stringify(rules) !== S.bulk.rules) return toast('الإعدادات تغيّرت — اضغط «معاينة» أولاً');
      if (!confirm('سيُعدَّل ' + S.bulk.out.changed + ' ملف (نسخة .bak لكل ملف). متابعة؟')) return;
      post('bulk-apply', rules).then(function (r) { S.bulk.out = r; drawBulk(r); toast('كُتب ' + r.written + ' ملف · بلا تغيير ' + r.unchanged); }).catch(function (e) { toast(e.message); });
    };
  }
  function drawBulk(r) {
    var o = $('bOut'); if (!o) return;
    o.innerHTML = '<div class="card"><b>' + (r.applied ? 'تم التطبيق' : 'معاينة') + '</b>: ' + r.changed + ' صفحة ستتغيّر' + (r.applied ? ' · كُتب ' + r.written : '') + ' · بلا تغيير ' + r.unchanged + (r.skipped ? ' · تخطّي ' + r.skipped : '') + '</div>' +
      (r.rows.length ? '<table class="tbl"><tr><th>الصفحة</th><th>التغييرات</th></tr>' + r.rows.slice(0, 60).map(function (x) {
        return '<tr><td>' + esc(x.url) + (x.title && x.title[0] !== x.title[1] ? '<br><span style="color:#999">' + esc(x.title[0] || '—') + '</span><br><span style="color:#0a7d2c">→ ' + esc(x.title[1] || '') + '</span>' : '') + '</td><td>' + esc(x.changes.join(' ')) + '</td></tr>';
      }).join('') + '</table>' + (r.rows.length > 60 ? '<p class="small">يُعرض أول 60 من ' + r.rows.length + '</p>' : '') : '');
    var ap = $('bApply'); if (ap) ap.disabled = r.applied || !r.changed;
  }

  function renderContent() {
    var b = $('body');
    var bar = '<div class="wpbar">' +
      '<button data-b="h2" title="عنوان 2">H2</button><button data-b="h3" title="عنوان 3">H3</button><button data-b="p" title="فقرة">¶</button>' +
      '<button data-c="bold" title="عريض (Ctrl+B)"><b>B</b></button><button data-c="italic" title="مائل (Ctrl+I)"><i>I</i></button><button data-c="underline" title="تسطير (Ctrl+U)"><u>U</u></button>' +
      '<button id="lnk" title="رابط">🔗</button><button data-c="unlink" title="إزالة الرابط">⛓</button>' +
      '<button data-c="insertUnorderedList" title="قائمة نقاط">•</button><button data-c="insertOrderedList" title="قائمة أرقام">1.</button>' +
      '<button data-b="blockquote" title="اقتباس">❝</button><button id="img" title="صورة">🖼</button>' +
      '<button data-c="undo" title="تراجع">↶</button><button data-c="redo" title="إعادة">↷</button><button data-c="removeFormat" title="مسح التنسيق">✕</button>' +
      '<span class="sp"></span><button id="wpPreview" title="إخفاء التحرير دون حفظ">معاينة</button><button id="wpUpdate" class="pri" style="background:#a4286a;color:#fff;border-color:#a4286a" title="حفظ في الملف">تحديث</button></div>';

    b.innerHTML = '<div class="card"><h4>محرر المقال</h4>' +
      '<p class="small">تحرير مباشر لنص الصفحة داخل (' + esc(S.page.region ? S.page.region.tag : '—') + ') — كأنه محرر ووردبريس: اكتب، أضف عناوين H2/H3، روابط، صور، واقتباسات. الباقي في الملف لا يُمس.</p>' +
      (S.editing
        ? bar + '<div class="wpstats" id="wstats">' + editorStats() + '</div>' +
          '<label class="l">إدراج صندوق الكاتب في آخر المقال</label><div class="row"><select id="authSel">' + S.authors.map(function (a) { return '<option value="' + esc(a.id) + '">' + esc(a.name) + '</option>'; }).join('') + '</select><button class="btn" id="authAdd" ' + (S.authors.length ? '' : 'disabled') + '>إدراج</button></div>' +
          (S.authors.length ? '' : '<div class="small">أضف مؤلفاً من تبويب «المؤلفون» أولاً.</div>') +
          '<div class="row" style="margin-top:10px"><button class="btn" id="stop">إنهاء التحرير (بدون حفظ)</button><button class="btn" id="discard">تراجع عن التعديلات</button></div>'
        : '<button class="btn pri" id="start">ابدأ تحرير المحتوى</button><div class="small" style="margin-top:6px">سيصبح نص الصفحة قابلاً للتحرير في مكانه، مع شريط أدوات أعلاه.</div>') + '</div>';

    if (!S.editing) { $('start').onclick = startEdit; return; }

    b.querySelectorAll('[data-c]').forEach(function (x) { x.onmousedown = function (e) { e.preventDefault(); exec(x.dataset.c); }; });
    b.querySelectorAll('[data-b]').forEach(function (x) { x.onmousedown = function (e) { e.preventDefault(); exec('formatBlock', x.dataset.b); }; });
    $('lnk').onmousedown = function (e) { e.preventDefault(); var u = prompt('الرابط (https://…)'); if (u && /^(https?:|\/|#|mailto:)/i.test(u)) exec('createLink', u); };
    $('img').onmousedown = function (e) {
      e.preventDefault();
      pickImage(function (u) { var alt = prompt('النص البديل (alt) — مهم للـSEO', S.kw || '') || ''; insertHtml('<img src="' + esc(u) + '" alt="' + esc(alt) + '" style="max-width:100%;height:auto">'); });
    };
    $('authAdd').onclick = function () { placeAuthor($('authSel').value); };
    $('stop').onclick = function () { stopEdit(false); };
    $('discard').onclick = function () { if (confirm('تتجاهل كل تعديلات الصفحة غير المحفوظة؟')) { stopEdit(true); S.dirty = false; analyzeSoon(); } };
    $('wpPreview').onclick = function () { stopEdit(false); };
    $('wpUpdate').onclick = function () { var el = $('save'); if (el) el.click(); };
  }

  function saveAuthors() { return post('authors', { authors: S.authors }).then(function (r) { S.authors = r.authors; toast('حُفظ ملف المؤلفين'); }); }
  function renderAuthors() {
    $('body').innerHTML = '<p class="small">البروفايلات تُحفظ في <code>rankmadar-data/authors.json</code> والصور في <code>assets/rankmadar/</code>.</p>' +
      S.authors.map(function (a, i) {
        return '<div class="al">' + (a.image ? '<img class="av" src="' + esc(a.image) + '">' : '<div class="av"></div>') + '<div><b>' + esc(a.name) + '</b><div class="small">' + esc(a.role) + '</div></div><button class="btn" data-e="' + i + '">تعديل</button></div>';
      }).join('') + '<button class="btn pri" id="newA">+ مؤلف جديد</button><div id="form"></div>';
    $('newA').onclick = function () { authorForm({ id: 'a' + Math.random().toString(16).slice(2, 8), name: '', role: '', bio: '', image: '', links: [] }, -1); };
    root.querySelectorAll('[data-e]').forEach(function (b) { b.onclick = function () { authorForm(JSON.parse(JSON.stringify(S.authors[+b.dataset.e])), +b.dataset.e); }; });
  }
  function authorForm(a, idx) {
    $('form').innerHTML = '<div class="card"><h4>' + (idx < 0 ? 'مؤلف جديد' : 'تعديل المؤلف') + '</h4>' +
      '<div class="row">' + (a.image ? '<img class="av" id="aimg" src="' + esc(a.image) + '">' : '<div class="av" id="aimg"></div>') + '<button class="btn" id="aUp">رفع صورة</button></div>' +
      '<label>الاسم</label><input id="aName" value="' + esc(a.name) + '"><label>الوظيفة</label><input id="aRole" value="' + esc(a.role) + '">' +
      '<label>نبذة</label><textarea id="aBio">' + esc(a.bio) + '</textarea>' +
      '<label>روابط (سطر لكل رابط: الاسم | https://…)</label><textarea id="aLinks" dir="ltr">' + esc((a.links || []).map(function (l) { return l.label + ' | ' + l.url; }).join('\n')) + '</textarea>' +
      '<div class="row" style="margin-top:8px"><button class="btn pri" id="aSave">حفظ</button>' + (idx >= 0 ? '<button class="btn" id="aDel">حذف</button>' : '') + '</div></div>';
    $('aUp').onclick = function () { pickImage(function (u) { a.image = u; $('aimg').outerHTML = '<img class="av" id="aimg" src="' + esc(u) + '">'; }); };
    $('aSave').onclick = function () {
      a.name = $('aName').value.trim(); a.role = $('aRole').value.trim(); a.bio = $('aBio').value.trim();
      a.links = $('aLinks').value.split('\n').map(function (l) { var p = l.split('|'); return { label: (p[0] || '').trim(), url: (p[1] || p[0] || '').trim() }; }).filter(function (l) { return l.url; });
      if (!a.name) return toast('الاسم مطلوب');
      if (idx < 0) S.authors.push(a); else S.authors[idx] = a;
      saveAuthors().then(renderAuthors).catch(function (e) { toast(e.message); });
    };
    if (idx >= 0) $('aDel').onclick = function () { if (confirm('حذف ' + a.name + '؟ (الصناديق المدرجة في المقالات تبقى كما هي)')) { S.authors.splice(idx, 1); saveAuthors().then(renderAuthors); } };
  }

  /* Site scan: the engine runs here in the browser, one page at a time. */
  var SCOPES = [
    { k: 'all', label: 'الكل', test: function () { return true; } },
    { k: 'factories', label: 'المصانع', test: function (u) { return /\/factories\//.test(u); } },
    { k: 'products', label: 'المنتجات والعروض', test: function (u) { return /\/(offers|products|market)\//.test(u); } },
    { k: 'news', label: 'الأخبار والمقالات', test: function (u) { return /\/(news|articles?|blog)\//.test(u); } },
    { k: 'other', label: 'صفحات أخرى', test: function (u) { return !/\/(factories|offers|products|market|news|articles?|blog)\//.test(u); } }
  ];
  function scopeOf() { for (var i = 0; i < SCOPES.length; i++) if (SCOPES[i].k === S.siteFilter) return SCOPES[i]; return SCOPES[0]; }

  function renderSite() {
    var scoped = S.pages.filter(function (p) { return scopeOf().test(p.url); });
    var scanned = scoped.filter(function (p) { return S.scan[p.url]; });
    var bad = scanned.filter(function (p) { return S.scan[p.url].bad > 0; }).length;
    var avg = scanned.length ? Math.round(scanned.reduce(function (s, p) { return s + S.scan[p.url].seo; }, 0) / scanned.length) : 0;

    $('body').innerHTML = '<div class="card"><h4>تحسينات كل صفحة</h4>' +
      '<p class="small">كل صفحة تُحلَّل بعبارتها من <code>meta keywords</code>. اضغط رقم الصفحة لفتحها في وضع التحرير داخل الصفحة (<code>?rankmadar=1</code>).</p>' +
      '<div class="filters" id="flt">' + SCOPES.map(function (s) {
        var n = S.pages.filter(function (p) { return s.test(p.url); }).length;
        return '<button data-f="' + s.k + '" class="' + (S.siteFilter === s.k ? 'on' : '') + '">' + s.label + ' (' + n + ')</button>';
      }).join('') + '</div>' +
      '<div class="wpstats"><span>صفحات: <b>' + scoped.length + '</b></span><span>مفحوصة: <b>' + scanned.length + '</b></span>' +
      '<span>متوسط SEO: <b>' + (scanned.length ? avg : '—') + '</b></span><span>فيها مشاكل: <b>' + bad + '</b></span></div>' +
      '<div class="row" style="margin-top:8px"><button class="btn pri" id="scanBtn">' + (S.scanning ? 'جارٍ الفحص…' : (scanned.length ? 'إعادة فحص النطاق' : 'افحص النطاق')) + '</button>' +
      '<button class="btn" id="scanAll">افحص كل الموقع</button><span class="small" id="scanInfo"></span></div></div><div id="pgs"></div>';

    $('flt').onclick = function (e) {
      var b = e.target.closest && e.target.closest('button[data-f]');
      if (!b) return;
      S.siteFilter = b.dataset.f; renderSite();
    };
    $('scanBtn').onclick = function () { runScan(scopeOf()); };
    $('scanAll').onclick = function () { S.siteFilter = 'all'; runScan(SCOPES[0]); };
    drawPages();
  }

  function drawPages() {
    var el = $('pgs'); if (!el) return;
    var items = S.pages.filter(function (p) { return scopeOf().test(p.url); });
    items.sort(function (a, b) { return ((S.scan[a.url] || {}).seo || 999) - ((S.scan[b.url] || {}).seo || 999); });
    if (!items.length) { el.innerHTML = '<p class="small" style="padding:10px 16px">لا صفحات في هذا النطاق.</p>'; return; }
    el.innerHTML = items.slice(0, 400).map(function (p) {
      var r = S.scan[p.url];
      var c = !r ? '#bbb' : r.seo >= 80 ? '#7ad03a' : r.seo >= 50 ? '#ee7c1b' : '#dc3232';
      var link = p.url + (p.url.indexOf('?') === -1 ? '?rankmadar=1' : '&rankmadar=1');
      return '<div class="pg"><span class="s" style="background:' + c + '">' + (r ? r.seo : '…') + '</span>' +
        '<a href="' + esc(link) + '" title="فتح في وضع التحرير">' + esc(p.url) + '</a>' +
        '<span class="small">' + (r ? r.bad + ' ⚠ · قراءة ' + r.read : '') + '</span></div>';
    }).join('') + (items.length > 400 ? '<p class="small" style="padding:8px 16px">… و' + (items.length - 400) + ' صفحة أخرى</p>' : '');
  }

  function runScan(scope) {
    if (S.scanning) return; S.scanning = true;
    get(API + 'pages').then(function (r) {
      S.pages = r.pages;
      var queue = S.pages.filter(function (p) { return (scope || SCOPES[0]).test(p.url); });
      renderSite(); var i = 0;
      (function next() {
        if (i >= queue.length || !S.scanning || S.tab !== 'site') { S.scanning = false; if (S.tab === 'site') renderSite(); return; }
        var p = queue[i++]; var inf = $('scanInfo'); if (inf) inf.textContent = i + ' / ' + queue.length + ' — ' + p.url;
        get(API + 'page-scan?path=' + encodeURIComponent(p.url)).then(function (d) {
          var kw = ((d.html.match(/<meta\s+[^>]*name=["']keywords["'][^>]*content=["']([^"']*)/i) || [])[1] || '').split(/[,،]/)[0].trim();
          var lang = ((d.html.match(/<html[^>]*\blang=["']([^"'-]+)/i) || [])[1] || 'ar');
          try {
            var a = window.Youst.analyze(d.html, { keyword: kw, locale: lang, permalink: location.origin + p.url }, { premium: true });
            var bad = 0; a.seo.concat(a.readability).forEach(function (x) { if (x.rating === 'bad') bad++; });
            S.scan[p.url] = { seo: a.scores.seo, read: a.scores.readability, bad: bad };
          } catch (e) { S.scan[p.url] = { seo: 0, read: 0, bad: 0 }; }
          if (i % 5 === 0) drawPages();
          setTimeout(next, 0);
        }).catch(function () { setTimeout(next, 0); });
      })();
    });
  }

  
  /* ---------------------------------------------------------- wiring */
  $('fab').onclick = function () { S.open = !S.open; panel.classList.toggle('on', S.open); if (S.open && !S.page) load(); };
  $('close').onclick = function () { S.open = false; panel.classList.remove('on'); };
  $('lang').onclick = function () { S.lang = S.lang === 'ar' ? 'en' : 'ar'; this.textContent = S.lang === 'ar' ? 'English' : 'عربي'; if (S.tab === 'seo' || S.tab === 'read') renderAnalysis(); };
  function tabClick(e) { var b = e.target.closest ? e.target.closest('button[data-t]') : null; if (b) { S.tab = b.dataset.t; render(); } }
  $('tabs').onclick = tabClick; $('tools').onclick = tabClick;
  $('save').onclick = function () {
    var body = null;
    if (S.editing || S.dirty) { var el = editEl(); if (el) body = cleanRegion(el); }
    var fields = {}; Object.keys(S.fields).forEach(function (k) { if (S.fields[k] !== S.page.fields[k]) fields[k] = S.fields[k]; });
    post('save', { path: PATH, body: body, fields: fields, schema: S.schemaOnSave }).then(function (r) {
      if (!r.written) return toast('لا تغييرات للحفظ');
      S.page.fields = Object.assign({}, S.fields); if (body != null) { S.page.region.html = body; S.region = body; }
      S.dirty = false; S.page.hasBackup = true; $('saveInfo').textContent = 'حُفظ ✓';
      toast('تم الحفظ: ' + r.changes.join(', '));
    }).catch(function (e) { toast('فشل الحفظ: ' + e.message); });
  };
  $('restore').onclick = function () {
    if (!confirm('استرجاع الملف من النسخة الأصلية (.bak)؟ ستضيع كل تعديلات الحفظ.')) return;
    post('restore', { path: PATH }).then(function () { location.reload(); }).catch(function (e) { toast(e.message); });
  };
  window.addEventListener('beforeunload', function (e) { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  load();
})();
