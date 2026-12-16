/* RankMadar SEO admin — a WordPress-style admin served by server/serve.mjs at /__rankmadar/admin.
 * Screens: all pages (per-page SEO/readability), page editor (visual/HTML editor + SEO box underneath), authors, bulk, settings.
 * Analysis: server-side (the independent Rust/WASM engine). The bundle (dist/youst-engine.js)
 * carries the head-tag helpers and localisation only. No third-party logos or assets. */
(function () {
  'use strict';
  var TOKEN = '__RANKMADAR_TOKEN__';
  var API = '/__rankmadar/api/';
  var PATH = '/';
  var root = document;

  var S = {
    screen: 'pages', tab: 'seo', page: null, fields: {}, kw: '', syn: '', related: [], slug: '', h1: '',
    res: null, lang: 'ar', dirty: false, contentDirty: false, prev: 'mobile', soc: 'fb', region: '', mode: 'data',
    authors: [], site: { url: '', name: '', sep: '|', logo: '', orgType: 'Organization', sameAs: [] }, media: [], mediaQ: '', mediaSel: '',
    schemaOnSave: false, bulk: null, info: null, sec: 'all', q: '', limit: 150, scan: {}, scanning: false, exp: {}, saved: '',
    fac: null, facSec: 'all', facQ: '', facLimit: 150, device: 'desktop', prod: null, prodQ: '', prodLimit: 150
  , open_: { kw: true, gp: true, title: true, meta: true, an: true, adv: false, syn: false, rel: true, bad: true, ok: true, good: false, feedback: false }
  };
  try { S.schemaOnSave = localStorage.getItem('youst:schemaOnSave') === '1'; } catch (e) { /* storage may be blocked */ }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function $(id) { return document.getElementById(id); }
  function view() { return $(S.screen === 'edit' ? 'mbbody' : 'body'); }
  function get(u) { return fetch(u, { cache: 'no-store' }).then(function (r) { return r.json(); }); }
  function post(u, b) {
    return fetch(API + u, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RankMadar-Token': TOKEN }, body: JSON.stringify(b) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || r.status); return j; }); });
  }
  function toast(t) { var el = $('toast'); if (el) { el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(function () { el.classList.remove('on'); }, 3200); } }
  var debounce = function (fn, ms) { var t; return function () { var a = arguments; clearTimeout(t); t = setTimeout(function () { fn.apply(null, a); }, ms); }; };
  function light(score) { return score >= 75 ? 'good' : score >= 50 ? 'ok' : 'bad'; }
  var COLOR = { good: '#7ad03a', ok: '#ee7c1b', bad: '#dc3232' };


  /* ============================ editor (WordPress classic-style: Visual / HTML) ============================ */
  var frame = null;
  function fdoc() { return frame && frame.contentDocument; }
  function regionIn(doc) {
    var a = doc.querySelectorAll('article'); if (a.length === 1) return a[0];
    var m = doc.querySelectorAll('main'); if (m.length === 1) return m[0];
    return doc.body;
  }
  function edRegion() { var d = fdoc(); return d ? d.querySelector('[data-rankmadar-editing]') : null; }
  function cleanNode(el) {
    var c = el.cloneNode(true);
    [c].concat([].slice.call(c.querySelectorAll('*'))).forEach(function (n) {
      n.removeAttribute('contenteditable'); n.removeAttribute('data-rankmadar-editing'); n.removeAttribute('spellcheck');
      if (n.getAttribute && n.getAttribute('style') === '') n.removeAttribute('style');
    });
    return c.innerHTML;
  }
  function currentContent() {
    if (S.mode === 'code' && $('edCode')) return $('edCode').value;
    var r = edRegion(); return r ? cleanNode(r) : (S.page && S.page.region ? S.page.region.html : '');
  }
  function h1Text(html) { var m = String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i); return m ? m[1].replace(/<[^>]+>/g, '').trim() : ''; }

  /* content used for SEO/word counting: template chrome (header/nav/crumbs/buttons) is excluded */
  function seoContent(html) {
    var src = html == null ? currentContent() : String(html);
    var d = new DOMParser().parseFromString('<div id="yw">' + src + '</div>', 'text/html');
    d.querySelectorAll('[data-ignore-seo]').forEach(function (n) { n.remove(); });
    var w = d.getElementById('yw');
    return w ? w.innerHTML : src;
  }

  function onEdit() {
    S.dirty = true; S.contentDirty = true; markDirty();
    var r = edRegion(); var h = r && r.querySelector('h1');
    if (h && $('edTitle') && document.activeElement !== $('edTitle')) $('edTitle').value = h.textContent;
    fitFrame(); analyzeSoon();
    clearTimeout(S._imgT); S._imgT = setTimeout(renderImgs, 400);
  }
  function markDirty() { var b = $('saveInfo'); if (b) b.textContent = S.dirty ? 'تغييرات غير محفوظة' : S.saved; }
  function fitFrame() {
    if (!frame || !frame.parentNode) return;
    var box = frame.parentNode.clientWidth || 800;
    var W = S.device === 'mobile' ? 390 : 1200;
    var k = Math.min(1, Math.max(0.45, box / W));
    frame.style.width = W + 'px';
    frame.style.transform = 'scale(' + k + ')';
    frame.style.height = Math.round(640 / k) + 'px';
    frame.parentNode.style.height = '640px';
  }

  function exec(cmd, val) { var d = fdoc(); if (!d || S.mode !== 'visual') return; frame.contentWindow.focus(); d.execCommand(cmd, false, val == null ? null : val); onEdit(); }
  function insertHtml(html) {
    var d = fdoc(); if (!d || S.mode !== 'visual') return;
    var reg = edRegion(); if (!reg) return;
    var sel = d.getSelection();
    var inside = sel && sel.rangeCount && reg.contains(sel.getRangeAt(0).commonAncestorContainer);
    if (!inside) {
      // no caret in the article (e.g. inserted from the media modal) → append at the end
      reg.focus();
      var r = d.createRange(); r.selectNodeContents(reg); r.collapse(false);
      sel.removeAllRanges(); sel.addRange(r);
    }
    d.execCommand('insertHTML', false, html);
    onEdit();
  }

  /* paste: drop Word/web junk (styles, classes, scripts) but keep structure */
  function sanitizePaste(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,meta,link,title,xml,o\\:p').forEach(function (n) { n.remove(); });
    var it = doc.createTreeWalker(doc.body, NodeFilter.SHOW_COMMENT), cs = []; while (it.nextNode()) cs.push(it.currentNode); cs.forEach(function (c) { c.remove(); });
    doc.body.querySelectorAll('*').forEach(function (n) {
      [].slice.call(n.attributes).forEach(function (a) {
        var keep = (a.name === 'href' && /^(https?:|\/|#|mailto:)/i.test(a.value)) || (n.tagName === 'IMG' && (a.name === 'src' || a.name === 'alt')) || a.name === 'colspan' || a.name === 'rowspan';
        if (!keep) n.removeAttribute(a.name);
      });
    });
    return doc.body.innerHTML;
  }

  function setupFrame() {
    var d = fdoc(); if (!d || !d.body) return;
    var reg = regionIn(d);
    reg.innerHTML = S.page.region ? S.page.region.html : '';
    reg.setAttribute('data-rankmadar-editing', '1'); reg.setAttribute('contenteditable', 'true'); reg.setAttribute('spellcheck', 'false');
    var st = d.createElement('style');
    st.textContent = '[data-rankmadar-editing]{outline:2px dashed #a4286a;outline-offset:6px;min-height:240px}[data-rankmadar-editing]:focus{outline-style:solid}'
      + '[data-rankmadar-editing]>*{transition:outline-color .12s}[data-rankmadar-editing]>*:hover{outline:1px dashed rgba(164,40,106,.45);outline-offset:4px;border-radius:3px}'
      + '[data-rankmadar-editing] img{cursor:pointer}[data-rankmadar-editing] a{cursor:default}'
      + '[data-ignore-seo]{opacity:.75;outline:1px dotted #c3c4c7 !important;outline-offset:0}'
      + 'header,footer,nav,.fp-hero,.ftr-partners,.sx-crumbs,.crumbs-row,.acts,.filter{display:none !important}'
      + 'aside[data-rankmadar-author]{user-select:none}img{max-width:100%}';
    d.head.appendChild(st);
    // template chrome stays outside editing and outside SEO/word counts
    d.querySelectorAll('[data-rankmadar-editing] header, [data-rankmadar-editing] nav, [data-rankmadar-editing] footer, [data-rankmadar-editing] aside, [data-rankmadar-editing] .sx-crumbs, [data-rankmadar-editing] .crumbs-row, [data-rankmadar-editing] .acts, [data-rankmadar-editing] .filter')
      .forEach(function (n) { n.setAttribute('data-ignore-seo', '1'); n.setAttribute('contenteditable', 'false'); });
    reg.addEventListener('input', onEdit);
    reg.addEventListener('paste', function (e) {
      var cd = e.clipboardData; if (!cd) return; e.preventDefault();
      var h = cd.getData('text/html'); var t = cd.getData('text/plain');
      d.execCommand('insertHTML', false, h ? sanitizePaste(h) : esc(t).replace(/\n/g, '<br>'));
    });
    reg.addEventListener('keyup', function () { statBar(); });
    renderImgs();
    renderProfile();
    renderProducts();
    syncAbout();
    d.addEventListener('click', function (e) {
      var t = e.target;
      var a = t.closest && t.closest('a'); if (a) e.preventDefault();
      if (t && t.tagName === 'IMG' && !(t.closest && t.closest('[data-rankmadar-author]'))) { e.preventDefault(); imgDialog(t); }
    });
    setTimeout(function () { try { reg.scrollIntoView({ block: 'start' }); } catch (e) { /* ignore */ } }, 50);
    S.h1 = h1Text(reg.innerHTML); var t = $('edTitle'); if (t) { t.value = S.h1; }
    fitFrame();
    analyze();
  }
  function statBar() {
    var el = $('edStat'); if (!el) return;
    var txt = seoContent().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    var w = txt ? txt.split(' ').length : 0;
    el.firstElementChild.textContent = 'الكلمات: ' + w;
    var dw = $('d_words'); if (dw) dw.textContent = w + ' كلمة في المحتوى (بدون الهيدر/الفتات)';
  }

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
    var a = S.authors.filter(function (x) { return x.id === id; })[0]; var r = edRegion();
    if (!a || !r || S.mode !== 'visual') return toast('اختر مؤلفاً وتأكد أنك في وضع «مرئي»');
    r.querySelectorAll('[data-rankmadar-author="' + id + '"]').forEach(function (n) { n.remove(); });
    r.insertAdjacentHTML('beforeend', authorBox(a)); onEdit(); toast('أُضيف صندوق المؤلف في آخر المقال');
  }

    function readFile(file) {
    return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.onerror = rej; r.readAsDataURL(file); });
  }
  function upload(file) { return readFile(file).then(function (d) { return post('upload', { name: file.name, dataUrl: d }); }); }
  function uploadMany(files) {
    var list = Array.prototype.slice.call(files || []).slice(0, 20), done = 0, out = [];
    return list.reduce(function (chain, f) {
      return chain.then(function () { return upload(f).then(function (r) { out.push(r); done++; toast('رُفع ' + done + '/' + list.length); }).catch(function (e) { toast('تعذّر رفع ' + f.name + ': ' + e.message); }); });
    }, Promise.resolve()).then(function () { return out; });
  }
  var MB = function (n) { return n > 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB'; };
  var isImg = function (m) { return /^image\//.test(m || ''); };
  function loadMedia() { return get(API + 'media').then(function (r) { S.media = r.media || []; return S.media; }); }

  /* WordPress-style media picker: choose an existing file or upload a new one. */
  function pickMedia(cb, opts) {
    opts = opts || {};
    var close = function () { ov.parentNode && ov.parentNode.removeChild(ov); };
    var ov = document.createElement('div'); ov.className = 'ov';
    ov.innerHTML = '<div class="ovbox"><div class="ovh"><b>' + (opts.title || 'مكتبة الوسائط') + '</b><button class="btn sm" id="ovX">✕</button></div>' +
      '<div class="row" style="margin:10px 0"><button class="btn pri" id="ovUp">⬆ رفع ملف</button><input id="ovQ" placeholder="ابحث بالاسم أو النص البديل…" style="flex:1">' +
      '<label class="small" style="display:flex;gap:4px;align-items:center"><input type="checkbox" id="ovOnly"' + (opts.imagesOnly === false ? '' : ' checked') + '> صور فقط</label></div>' +
      '<div class="medgrid" id="ovGrid"></div><div class="small" id="ovMsg" style="margin-top:8px"></div></div>';
    document.body.appendChild(ov);
    var draw = function () {
      var q = ($('ovQ').value || '').toLowerCase(), only = $('ovOnly').checked;
      var list = S.media.filter(function (m) { return (!only || isImg(m.mime)) && (!q || (m.name + ' ' + m.alt + ' ' + m.title).toLowerCase().indexOf(q) >= 0); });
      $('ovGrid').innerHTML = list.length ? list.map(function (m) {
        return '<div class="mitem" data-u="' + esc(m.url) + '">' + (isImg(m.mime) ? '<img src="' + esc(m.url) + '" alt="">' : '<div class="mfile">' + esc((m.name.split('.').pop() || '').toUpperCase()) + '</div>') +
          '<div class="mname">' + esc(m.title || m.name) + '</div><div class="msize">' + MB(m.size) + (m.alt ? ' · alt ✓' : '') + '</div></div>';
      }).join('') : '<div class="small">لا ملفات — ارفع ملفاً.</div>';
      $('ovGrid').querySelectorAll('[data-u]').forEach(function (d) {
        d.onclick = function () { var m = S.media.filter(function (x) { return x.url === d.dataset.u; })[0]; close(); cb(m || { url: d.dataset.u }); };
      });
    };
    $('ovX').onclick = close;
    $('ovQ').oninput = draw;
    $('ovOnly').onchange = draw;
    $('ovUp').onclick = function () {
      var i = document.createElement('input'); i.type = 'file'; i.multiple = true;
      if (opts.imagesOnly !== false) i.accept = 'image/png,image/jpeg,image/webp,image/gif';
      i.onchange = function () { $('ovMsg').textContent = 'جارٍ الرفع…'; uploadMany(i.files).then(function (r) { return loadMedia(); }).then(function () { $('ovMsg').textContent = ''; draw(); }); };
      i.click();
    };
    loadMedia().then(draw).catch(function () { draw(); });
  }
  function pickImage(cb) { pickMedia(function (m) { cb(m.url); }); }

  /* Insert an image at the caret (or the end) with the media library's alt. */
  function addImage() {
    pickMedia(function (m) {
      insertHtml('<img src="' + esc(m.url) + '" alt="' + esc(m.alt || S.kw || '') + '"' + (m.title ? ' title="' + esc(m.title) + '"' : '') + ' style="max-width:100%;height:auto">');
      toast(m.alt ? 'أُدرجت الصورة بنصها البديل' : 'أُدرجت — اضغطها داخل المقال لإضافة alt');
      return null;
    }, { title: 'إدراج صورة من مكتبة الوسائط' });
  }

  /* The sidebar list of images in this article, with an alt warning per image. */
  function renderImgs() {
    var r = edRegion(); if (!r) return;
    var imgs = [].slice.call(r.querySelectorAll('img')).filter(function (im) { return !(im.closest && im.closest('[data-rankmadar-author]')); });
    var missing = imgs.filter(function (im) { return !(im.getAttribute('alt') || '').trim(); }).length;
    var c = $('imgCount'); if (c) c.textContent = imgs.length ? imgs.length + ' · ' + (missing ? missing + ' بلا alt' : 'كلها بوصف') : 'لا صور';
    var box = $('imgStrip'); if (!box) return;
    box.innerHTML = imgs.length ? imgs.map(function (im, i) {
      var alt = (im.getAttribute('alt') || '').trim();
      return '<div class="ithumb' + (alt ? '' : ' noalt') + '" data-i="' + i + '" title="' + esc(alt || 'بلا alt') + '"><img src="' + esc(im.getAttribute('src') || '') + '" alt="">' +
        '<span class="itxt">' + (alt ? esc(alt.slice(0, 22)) : 'بلا alt') + '</span></div>';
    }).join('') : '<div class="small">لا صور داخل المقال بعد.</div>';
    box.querySelectorAll('[data-i]').forEach(function (d) { d.onclick = function () { imgDialog(imgs[+d.dataset.i]); }; });
  }

  /* In-editor image dialog: alt/title are the SEO fields Google reads. */
  function imgDialog(img) {
    var ov = document.createElement('div'); ov.className = 'ov';
    ov.innerHTML = '<div class="ovbox" style="max-width:480px"><div class="ovh"><b>خصائص الصورة</b><button class="btn sm" id="ixX">✕</button></div>' +
      '<img src="' + esc(img.getAttribute('src') || '') + '" alt="" style="max-width:100%;max-height:190px;display:block;margin:10px auto;border-radius:6px">' +
      '<label>النص البديل (alt) — أهم حقل للصور في البحث ولقارئ الشاشة</label><input id="ixAlt" value="' + esc(img.getAttribute('alt') || '') + '" placeholder="ماذا تُظهر الصورة فعلياً؟">' +
      '<label>العنوان (title)</label><input id="ixTitle" value="' + esc(img.getAttribute('title') || '') + '">' +
      '<div class="row" style="margin-top:12px"><button class="btn pri" id="ixSave">حفظ</button><button class="btn" id="ixDel">حذف الصورة</button></div>' +
      '<div class="small">الجداول والصور تُحفظ داخل نص المقال، ويُعيد المحرك حساب فحوص الصور فوراً.</div></div>';
    document.body.appendChild(ov);
    var close = function () { ov.parentNode && ov.parentNode.removeChild(ov); };
    $('ixX').onclick = close;
    $('ixSave').onclick = function () {
      var alt = $('ixAlt').value.trim(), t = $('ixTitle').value.trim();
      img.setAttribute('alt', alt);
      if (t) img.setAttribute('title', t); else img.removeAttribute('title');
      onEdit(); close(); toast(alt ? 'حُفظ نص الصورة البديل' : 'حُفظت بلا alt — سيظهر كتحسين مطلوب');
    };
    $('ixDel').onclick = function () { img.parentNode && img.parentNode.removeChild(img); onEdit(); close(); toast('حُذفت الصورة من المقال'); };
  }

  
  

  /* ============================ data / analysis for the open page ============================ */
  function loadPage(path) {
    PATH = path;
    return Promise.all([get(API + 'page?path=' + encodeURIComponent(path)), get(API + 'authors'), get(API + 'site')]).then(function (a) {
      if (a[0].error) throw new Error(a[0].error);
      S.page = a[0]; S.authors = a[1].authors || []; S.site = a[2];
      S.fields = Object.assign({}, a[0].fields);
      S.slug = path.replace(/^\/|\/$/g, '');
      S.kw = (a[0].seo || {}).keyphrase || ''; S.syn = (a[0].seo || {}).synonyms || ''; S.related = ((a[0].seo || {}).related || []).slice();
      S.dirty = false; S.contentDirty = false; S.mode = 'data'; S.saved = '';
      S.region = a[0].region ? a[0].region.html : ''; S.h1 = h1Text(S.region); S.res = null;
    });
  }
  function analyze() {
    if (!S.page || S.screen !== 'edit') return;
    // The bundle ships the head-tag helpers only: analysis runs on the server (the editor calls
    // POST /api/v1/websites/:wid/pages/:pid/analysis). Say so instead of rendering nothing.
    if (!window.Youst || typeof window.Youst.analyze !== 'function') {
      var note = $('hdsc'); if (note) note.textContent = 'التحليل يجري على الخادم';
      return;
    }
    var content = currentContent(); S.region = content; S.h1 = h1Text(content) || S.h1;
    if (!content) { S.res = null; return; }
    var seoHtml = seoContent(content);
    var lang = (S.page.lang || 'ar').split('-')[0];
    try {
      S.res = window.Youst.analyze(seoHtml, {
        keyword: S.kw, synonyms: S.syn, relatedKeyphrases: S.related,
        title: S.fields.title || '', description: S.fields.description || '',
        slug: S.slug, permalink: S.fields.canonical || location.origin + PATH, locale: lang || 'ar'
      }, { premium: true });
    } catch (e) { toast('خطأ في التحليل: ' + e.message); return; }
    var ls = light(S.res.scores.seo), lr = light(S.res.scores.readability);
    ['seo', 'read'].forEach(function (k, i) { var e = $('tl-' + k); if (e) e.className = 'd3 ' + [ls, lr][i]; });
    var hs = $('hdsc'); if (hs) hs.textContent = 'SEO ' + S.res.scores.seo + ' · قراءة ' + S.res.scores.readability;
    if (S.tab === 'seo' || S.tab === 'read') renderAnalysis();
    statBar();
  }
  var analyzeSoon = debounce(analyze, 350);

  /* ---- shared SEO box renderers (same engine/fields as the panel) ---- */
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
    view().innerHTML = html; bindAcc(); updatePreview(); renderAnalysis();

    ['title', 'description', 'canonical'].forEach(function (k) {
      var e = $(k); if (!e) return; e.addEventListener('input', function () {
        S.fields[k] = e.value; S.dirty = true;
        var dp = $('d_' + k); if (dp && dp !== document.activeElement) dp.value = e.value;
        counters(); updatePreview(); analyzeSoon();
      });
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
    if ($('seoCard')) renderSeoCard();
  }
  function renderRead() {
    view().innerHTML = '<div class="sec"><div class="tl" id="tlRead"></div><div style="padding:0 16px 8px" id="anaR"></div></div>';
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
    view().innerHTML = '<div class="sec"><div class="sb" style="padding-top:14px"><div class="seg" id="socSeg"><button data-s="fb" class="' + (fb ? 'on' : '') + '">فيسبوك</button><button data-s="x" class="' + (!fb ? 'on' : '') + '">X / تويتر</button></div><div style="margin-top:10px" id="socPrev">' + prev + '</div>' +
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
    view().innerHTML =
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
    var body = { find: v('bFind'), replace: v('bRepl'), regex: c('bRegex'), fillAlt: c('bAlt'), authorId: ($('bAuthor') ? v('bAuthor') : '') };
    return { scope: { prefix: v('bPrefix'), include: v('bInc'), exclude: v('bExc') }, head: head, body: body, schema: c('bSchema') };
  }
  function renderBulk() {
    var B = S.bulk || {};
    view().innerHTML =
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
      '<div class="chk"><input type="checkbox" id="bAlt"><label for="bAlt">املأ alt المفقود من اسم ملف الصورة</label></div></div></div>' +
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


  function saveAuthors() { return post('authors', { authors: S.authors }).then(function (r) { S.authors = r.authors; toast('حُفظ ملف المؤلفين'); }); }
  /* ---- factories: one row per company (WordPress-style list of posts) ---- */
  function renderFactories() {
    var F = S.fac;
    if (!F) { view().innerHTML = '<p class="small">جارٍ التحميل…</p>'; return; }
    var q = (S.facQ || '').trim().toLowerCase();
    var rows = F.rows.filter(function (r) {
      if (S.facSec !== 'all' && r.sector !== S.facSec) return false;
      return !q || (r.title + ' ' + r.url + ' ' + r.keyphrase + ' ' + (r.sectorLabel || '')).toLowerCase().indexOf(q) >= 0;
    });
    var shown = rows.slice(0, S.facLimit || 150);
    view().innerHTML = '<div class="wrap"><h1 class="wph">المصانع والشركات</h1>' +
      '<div class="small">كل صف = <b>صفحة مستقلة</b> لشركة واحدة (ملف HTML خاص بها) تُحرَّر وحدها كما في ووردبريس — وليس كل الشركات في صفحة واحدة. الإجمالي: <b>' + F.count + '</b>.</div>' +
      '<div class="subsubsub" style="margin-top:10px"><button data-fs="all" class="' + (S.facSec === 'all' ? 'on' : '') + '">الكل <span class="c">(' + F.count + ')</span></button>' +
      F.sectors.slice(0, 12).map(function (s) { return '| <button data-fs="' + esc(s.slug) + '" class="' + (S.facSec === s.slug ? 'on' : '') + '">' + esc(s.label) + ' <span class="c">(' + s.count + ')</span></button>'; }).join('') + '</div>' +
      '<div class="tools"><input id="fq" placeholder="ابحث باسم الشركة أو العبارة…" value="' + esc(S.facQ || '') + '"><span class="small">' + rows.length + ' نتيجة · يُعرض ' + shown.length + '</span></div>' +
      '<div class="table-wrap"><table class="wp"><tr><th>الشركة</th><th style="width:190px">القطاع</th><th style="width:210px">العبارة المفتاحية</th><th style="width:70px">الوصف</th><th style="width:120px"></th></tr>' +
      shown.map(function (r) {
        var edit = '#/edit/' + encodeURIComponent(r.url);
        return '<tr><td class="ttl"><a href="' + edit + '">' + esc(r.title) + '</a><div class="small" dir="ltr" style="text-align:right">' + esc(r.url) + '</div></td>' +
          '<td>' + (r.sectorLabel ? esc(r.sectorLabel) : '<span class="small">—</span>') + '</td>' +
          '<td>' + (r.keyphrase ? esc(r.keyphrase) : '<span class="warn">لم تُحدَّد</span>') + '</td>' +
          '<td>' + (r.hasDescription ? '✓' : '<span class="warn">—</span>') + '</td>' +
          '<td><a href="' + edit + '">تحرير</a> · <a href="' + esc(r.url) + '?norankmadar" target="_blank" rel="noopener">عرض</a></td></tr>';
      }).join('') + '</table>' + (rows.length > shown.length ? '<div class="row" style="margin-top:10px"><button class="btn" id="fMore">عرض المزيد (' + shown.length + ' من ' + rows.length + ')</button></div>' : '') + '</div></div>';
    view().querySelectorAll('[data-fs]').forEach(function (b) { b.onclick = function () { S.facSec = b.dataset.fs; S.facLimit = 150; renderFactories(); }; });
    var fq = $('fq');
    if (fq) fq.oninput = function () { S.facQ = this.value; S.facLimit = 150; var pos = this.selectionStart; renderFactories(); var n = $('fq'); n.focus(); n.setSelectionRange(pos, pos); };
    if ($('fMore')) $('fMore').onclick = function () { S.facLimit = (S.facLimit || 150) + 300; renderFactories(); };
  }

  /* ---- products: one row per product page ---- */
  /* ---- typed lists: products (pages) and projects ---- */
  function listState(kind) { S.lists = S.lists || {}; if (!S.lists[kind]) S.lists[kind] = { data: null, q: '', limit: 150 }; return S.lists[kind]; }
  function renderTypedList(kind) {
    var st = listState(kind), P = st.data;
    var meta = { products: { t: 'المنتجات', p: '/industrial_products/&lt;slug&gt;/' }, projects: { t: 'المشاريع', p: '/projects/&lt;slug&gt;/' } }[kind];
    if (!P) { view().innerHTML = '<p class="small">جارٍ التحميل…</p>'; return; }
    var q = (st.q || '').trim().toLowerCase();
    var rows = P.rows.filter(function (r) { return !q || (r.title + ' ' + r.url + ' ' + (r.keyphrase || '')).toLowerCase().indexOf(q) >= 0; });
    var shown = rows.slice(0, st.limit || 150);
    view().innerHTML = '<div class="wrap"><h1 class="wph">' + meta.t + '</h1>' +
      '<div class="small">كل عنصر <b>صفحة مستقلة</b> <code>' + meta.p + '</code> تُحرَّر وتُحلَّل وحدها. الإجمالي: <b>' + P.count + '</b>' +
      (kind === 'products' ? ' — منها <b>' + P.rows.filter(function (r) { return r.kind === 'draft'; }).length + '</b> مسودات مكتوبة في اللوحة (تُنشر بـ build:products)' : '') + '.</div>' +
      '<div class="tools"><input id="tlq" placeholder="بحث…" value="' + esc(st.q) + '"><span class="small">' + rows.length + ' نتيجة · يُعرض ' + shown.length + '</span></div>' +
      '<div class="table-wrap"><table class="wp"><tr><th>العنصر</th>' + (kind === 'projects' ? '<th style="width:200px">القطاع</th>' : '') + '<th style="width:240px">العبارة المفتاحية</th><th style="width:70px">وصف</th><th style="width:150px"></th></tr>' +
      shown.map(function (r) {
        var isDraft = r.kind === 'draft';
        var edit = isDraft ? '#/edit/' + encodeURIComponent(r.company || '/') : '#/edit/' + encodeURIComponent(r.url);
        return '<tr><td class="ttl">' + (isDraft ? esc(r.title) : '<a href="' + edit + '">' + esc(r.title) + '</a>') +
          '<div class="small" dir="ltr" style="text-align:right">' + esc(isDraft ? (r.company || '') : r.url) + '</div></td>' +
          (kind === 'projects' ? '<td>' + (r.sectorLabel ? esc(r.sectorLabel) : '<span class="small">—</span>') + '</td>' : '') +
          '<td>' + (r.keyphrase ? esc(r.keyphrase) : '<span class="warn">لم تُحدَّد</span>') + '</td>' +
          '<td>' + (r.hasDescription ? '✓' : '<span class="warn">—</span>') + '</td>' +
          '<td>' + (isDraft ? '<a href="' + edit + '">افتح الشركة</a>' : '<a href="' + edit + '">تحرير</a> · <a href="' + esc(r.url) + '?norankmadar" target="_blank" rel="noopener">عرض</a>') + '</td></tr>';
      }).join('') + '</table>' + (rows.length > shown.length ? '<div class="row" style="margin-top:10px"><button class="btn" id="tlMore">عرض المزيد (' + shown.length + ' من ' + rows.length + ')</button></div>' : '') + '</div></div>';
    var i = $('tlq'); if (i) i.oninput = function () { st.q = this.value; st.limit = 150; var pos = this.selectionStart; renderTypedList(kind); var n = $('tlq'); n.focus(); n.setSelectionRange(pos, pos); };
    if ($('tlMore')) $('tlMore').onclick = function () { st.limit = (st.limit || 150) + 300; renderTypedList(kind); };
  }
  function renderProductList() { return renderTypedList('products'); }
  function renderProjectList() { return renderTypedList('projects'); }

  /* Company profile facts: the <dl> in the page, editable as fields (not prose). */
  function profileFields() {
    var r = edRegion(); if (!r) return [];
    var dl = r.querySelector('dl.dl') || r.querySelector('dl');
    if (!dl) return [];
    var out = [];
    [].slice.call(dl.children).forEach(function (n) {
      if (n.tagName === 'DT') out.push({ label: n.textContent.trim(), dd: null });
      else if (n.tagName === 'DD' && out.length && !out[out.length - 1].dd) out[out.length - 1].dd = n;
    });
    return out.filter(function (x) { return x.dd; }).map(function (x) {
      x.text = x.dd.textContent.trim();
      x.link = !!x.dd.querySelector('a');
      x.span = x.dd.querySelector('span');
      return x;
    });
  }
  function renderProfile() {
    var box = $('profBox'); if (!box) return;
    var f = profileFields();
    var c = $('profCount'); if (c) c.textContent = f.length ? f.length + ' حقول' : '';
    if (!f.length) { box.innerHTML = '<div class="small">لا جدول بيانات شركة في هذه الصفحة (المقالات العادية بلا حقول).</div>'; return; }
    box.innerHTML = f.map(function (x, i) {
      var lbl = '<label>' + esc(x.label) + '</label>';
      if (x.link) {
        var a = x.dd.querySelector('a');
        return lbl + '<input data-pf="' + i + '" value="' + esc(x.text) + '" placeholder="نص الرابط">' +
          '<input data-pfu="' + i + '" value="' + esc(a ? (a.getAttribute('href') || '') : '') + '" dir="ltr" placeholder="https://…" style="margin-top:4px">';
      }
      return lbl + '<input data-pf="' + i + '" value="' + esc(x.text) + '">';
    }).join('') + '<div class="small">تُكتب داخل جدول البيانات في الصفحة وتُحفظ مع المحتوى.</div>';
    box.querySelectorAll('[data-pf]').forEach(function (inp) {
      inp.oninput = function () {
        var list = profileFields(); var x = list[+inp.dataset.pf]; if (!x) return;
        var a = x.dd.querySelector('a');
        if (a) a.textContent = inp.value; else (x.span || x.dd).textContent = inp.value;
        onEdit();
      };
    });
    box.querySelectorAll('[data-pfu]').forEach(function (inp) {
      inp.oninput = function () {
        var list = profileFields(); var x = list[+inp.dataset.pfu]; if (!x) return;
        var a = x.dd.querySelector('a'); if (!a) return;
        var v = inp.value.trim();
        if (!v) { onEdit(); return; }
        if (!/^https?:\/\//i.test(v) && !v.startsWith('/')) return toast('الرابط يجب أن يبدأ بـhttps:// أو /');
        a.setAttribute('href', v); onEdit();
      };
    });
  }

  /* Products are separate items inside a company page: each one gets its own fields + micro-SEO. */
  function productNodes() {
    var r = edRegion(); if (!r) return [];
    return [].slice.call(r.querySelectorAll('article.prod, .prod.mini, [data-prod]')).filter(function (n) { return n.querySelector('h3'); });
  }
  function prodDesc(card) { var p = card.querySelector('.b p.pd') || card.querySelector('p.pd'); return p || null; }
  function prodScore(name, desc, kw) {
    var s = 0;
    if (name && name.trim().length >= 10 && name.trim().length <= 70) s++;
    if (desc && desc.trim().length >= 40) s++;
    if (desc && kw && desc.indexOf(kw) >= 0) s++;
    return s;
  }
  function prodRecords() { return (S.page && S.page.prods) || []; }
  function renderProducts() {
    var box = $('prodList'); if (!box) return;
    var cards = productNodes();
    var recs = prodRecords();
    var c = $('prodCount'); if (c) c.textContent = cards.length ? cards.length + ' منتج' : '';
    if (!cards.length) { box.innerHTML = '<div class="small">لا منتجات داخل هذه الصفحة.</div>'; return; }
    box.innerHTML = cards.map(function (card, i) {
      var h = card.querySelector('h3');
      var name = (h.textContent || '').trim();
      var d = prodDesc(card);
      var desc = d ? (d.textContent || '').trim() : '';
      var s = prodScore(name, desc, S.kw || '');
      var cls = s >= 3 ? 'ok' : s === 2 ? 'mid' : 'low';
      var link = card.querySelector('a[href^="/industrial_products/"], a[href^="/products/"]');
      var rec = recs.filter(function (r) { return r.id === name; })[0] || null;
      var words = rec ? (rec.desc || '').trim().split(/\s+/).filter(Boolean).length : 0;
      var st = rec ? (words >= 120 ? 'صفحة جاهزة (' + words + ' كلمة)' : 'مسودة (' + words + ' كلمة)') : 'بلا صفحة';
      var stc = rec ? (words >= 120 ? 'ok' : 'mid') : '';
      var open = S.prodOpen && S.prodOpen[i];
      return '<div class="pitem" data-p="' + i + '"><div class="phead"><span class="pbadge ' + cls + '" title="تحسين البطاقة: ' + s + '/3">' + s + '/3</span>' +
        '<span class="pst ' + stc + '">' + st + '</span>' +
        (link ? '<a class="plink" href="' + esc(link.getAttribute('href')) + '" target="_blank" rel="noopener">↗</a>' : '') +
        '<button class="pdel" data-del="' + i + '" title="حذف المنتج">✕</button></div>' +
        '<input data-pn="' + i + '" value="' + esc(name) + '" placeholder="اسم المنتج">' +
        '<textarea data-pd="' + i + '" placeholder="وصف قصير يظهر في البطاقة (40+ حرفاً)">' + esc(desc) + '</textarea>' +
        '<button class="popen" data-open="' + i + '">' + (open ? '▾' : '▸') + ' صفحة المنتج (محتوى وSEO)</button>' +
        '<div class="pgeo" data-geo="' + i + '"' + (open ? '' : ' hidden') + '>' +
        '<label>عنوان SEO</label><input data-pt="' + i + '" dir="auto" value="' + esc(rec ? rec.title : '') + '" placeholder="≤60 حرفاً">' +
        '<label>العبارة المفتاحية</label><input data-pk="' + i + '" value="' + esc(rec ? rec.keyphrase : '') + '">' +
        '<label>وصف صفحة المنتج <span class="small" data-pw="' + i + '">' + words + ' كلمة</span></label>' +
        '<textarea data-pg="' + i + '" rows="6" placeholder="محتوى كتابي للمنتج — 120 كلمة على الأقل لتصبح الصفحة جاهزة للنشر">' + esc(rec ? rec.desc : '') + '</textarea>' +
        '<div class="row"><button class="btn pri" data-psave="' + i + '">حفظ صفحة المنتج</button><span class="small" data-pst2="' + i + '"></span></div>' +
        '</div></div>';
    }).join('') + '<button class="btn" id="prodAdd" style="margin-top:8px">+ منتج جديد</button>';
    box.querySelectorAll('[data-pn]').forEach(function (inp) {
      inp.oninput = function () {
        var card = productNodes()[+inp.dataset.pn]; if (!card) return;
        card.querySelector('h3').textContent = inp.value; onEdit(); refreshProdBadge(inp.dataset.pn);
      };
    });
    box.querySelectorAll('[data-pd]').forEach(function (ta) {
      ta.oninput = function () {
        var card = productNodes()[+ta.dataset.pd]; if (!card) return;
        var b = card.querySelector('.b') || card;
        var p = prodDesc(card);
        if (!p) { p = fdoc().createElement('p'); p.className = 'pd'; p.setAttribute('style', 'margin:6px 0 0;font-size:13px;color:#50575e'); b.appendChild(p); }
        p.textContent = ta.value; onEdit(); refreshProdBadge(ta.dataset.pd);
      };
    });
    box.querySelectorAll('[data-open]').forEach(function (b) {
      b.onclick = function () { var i = +b.dataset.open; S.prodOpen = S.prodOpen || {}; S.prodOpen[i] = !S.prodOpen[i]; renderProducts(); };
    });
    box.querySelectorAll('[data-pg]').forEach(function (ta) {
      ta.oninput = function () {
        var w = document.querySelector('[data-pw="' + ta.dataset.pg + '"]');
        if (w) w.textContent = ta.value.trim().split(/\s+/).filter(Boolean).length + ' كلمة';
      };
    });
    box.querySelectorAll('[data-psave]').forEach(function (b) {
      b.onclick = function () {
        var i = +b.dataset.psave; var card = productNodes()[i]; if (!card) return;
        var name = (card.querySelector('h3').textContent || '').trim();
        var payload = {
          company: PATH, id: name, name: name,
          title: (document.querySelector('[data-pt="' + i + '"]') || {}).value || '',
          keyphrase: (document.querySelector('[data-pk="' + i + '"]') || {}).value || '',
          desc: (document.querySelector('[data-pg="' + i + '"]') || {}).value || '',
        };
        post('product-save', payload).then(function () {
          S.page.prods = (S.page.prods || []).filter(function (x) { return x.id !== name; }).concat([payload]);
          var msg = document.querySelector('[data-pst2="' + i + '"]'); if (msg) msg.textContent = 'حُفظ ✓ — يظهر بعد تشغيل build-products';
          toast('حُفظت بيانات صفحة المنتج');
          renderProducts();
        }).catch(function (e) { toast(e.message); });
      };
    });
    box.querySelectorAll('[data-del]').forEach(function (b) {
      b.onclick = function () {
        var card = productNodes()[+b.dataset.del]; if (!card) return;
        card.parentNode.removeChild(card); onEdit(); renderProducts(); toast('حُذف المنتج');
      };
    });
    if ($('prodAdd')) $('prodAdd').onclick = function () {
      var cards2 = productNodes(); var host = cards2.length ? cards2[cards2.length - 1].parentNode : null;
      if (!host) return toast('لا حاوية منتجات في هذه الصفحة');
      var d = fdoc();
      var a = d.createElement('article'); a.className = 'prod mini';
      a.innerHTML = '<div class="b"><h3>منتج جديد</h3><p class="pd"></p></div>';
      host.appendChild(a); onEdit(); renderProducts(); toast('أُضيف منتج — اكتب اسمه ووصفه');
    };
  }
  function refreshProdBadge(i) {
    var card = productNodes()[+i]; var box = document.querySelector('#prodList [data-p="' + i + '"] .pbadge'); if (!card || !box) return;
    var name = (card.querySelector('h3').textContent || '').trim(), d = prodDesc(card), desc = d ? d.textContent.trim() : '';
    var s = prodScore(name, desc, S.kw || '');
    box.textContent = s + '/3'; box.className = 'pbadge ' + (s >= 3 ? 'ok' : s === 2 ? 'mid' : 'low');
  }

  function setField(k, v) {
    S.fields[k] = v; S.dirty = true; markDirty();
    var seo = $(k); if (seo && seo !== document.activeElement) seo.value = v;
    updatePreview(); counters(); analyzeSoon();
  }
  function counters() {
    var t = (S.fields.title || '').length, d = (S.fields.description || '').length;
    var ct = $('c_title'), cd = $('c_desc');
    if (ct) { ct.textContent = t + ' حرف'; ct.className = 'cnt ' + (t >= 40 && t <= 60 ? 'ok' : t ? 'mid' : ''); }
    if (cd) { cd.textContent = d + ' حرف'; cd.className = 'cnt ' + (d >= 120 && d <= 160 ? 'ok' : d ? 'mid' : ''); }
  }
  function syncData() {
    var map = { d_title: 'title', d_description: 'description', d_canonical: 'canonical' };
    Object.keys(map).forEach(function (id) { var el = $(id); if (el && el !== document.activeElement) el.value = S.fields[map[id]] || ''; });
    var k = $('d_kw'); if (k && k !== document.activeElement) k.value = S.kw || '';
    var r = $('d_robots'); if (r) r.value = S.fields.robots || '';
    var h = $('d_h1'); if (h && h !== document.activeElement) h.value = S.h1 || '';
    counters();
  }

  /* The company description paragraph: the 「عن المنشأة」 card, else the first real paragraph. */
  function aboutNode() {
    var r = edRegion(); if (!r) return null;
    var h = [].slice.call(r.querySelectorAll('h2, h3')).filter(function (x) { return /عن المنشأة/.test(x.textContent); })[0];
    var box = h ? (h.closest('section, .card') || h.parentNode) : r;
    // the SEO intro block is the editable description; the short summary line stays as it is
    var lead = box.querySelector('p.lead, p[data-seo="intro"]');
    if (lead) return lead;
    if (h) {
      var p = box.querySelector('p:not(.ph-note):not(.note):not(.pubtag)');
      if (p) return p;
    }
    return [].slice.call(r.querySelectorAll('p')).filter(function (p) {
      return !/(ph-note|note|pubtag)/.test(p.className || '') && p.textContent.trim().length >= 60;
    })[0] || null;
  }
  function syncAbout() {
    var rt = $('d_about_rt'), ta = $('d_about');
    if (!rt && !ta) return;
    var n = aboutNode();
    var html = n ? n.innerHTML.trim() : '';
    var plain = n ? n.textContent.trim() : '';
    if (rt) rt.innerHTML = html;
    if (ta) ta.value = html;
    var vis = S.aboutMode !== 'html';
    if (rt) rt.hidden = !vis;
    if (ta) ta.hidden = vis;
    var btn = $('rtMode'); if (btn) btn.textContent = vis ? 'HTML' : 'مرئي';
    var w = $('d_aboutw');
    if (w) w.textContent = n ? (plain.split(/\s+/).filter(Boolean).length + ' كلمة') : 'لا وصف في هذه الصفحة — استخدم HTML';
    var bar = document.querySelector('.rtbar'); if (bar) bar.style.opacity = n ? 1 : .4;
  }
  function aboutCounter() {
    var rt = $('d_about_rt'), ta = $('d_about'), w = $('d_aboutw');
    var txt = (S.aboutMode === 'html' ? (ta ? ta.value : '') : (rt ? rt.textContent : ''));
    if (w) w.textContent = txt.trim().split(/\s+/).filter(Boolean).length + ' كلمة';
  }

  /* Card 5: the classified analysis, next to the fields (bad / warning / good). */
  function renderSeoCard() {
    var box = $('seoGroups'); if (!box) return;
    var ml = $('metricsLine');
    if (ml && S.page && S.page.metrics) {
      var m = S.page.metrics;
      ml.textContent = 'محتوى: ' + m.words + ' كلمة · الصفحة: ' + (m.pageWords == null ? '—' : m.pageWords) +
        ' · مخفي: ' + m.hiddenWords + ' (' + Math.round((m.hiddenRatio || 0) * 100) + '%) · المنطقة: ' + m.region + ' [' + m.source + ']';
    }
    var s1 = $('scSeo'), s2 = $('scRead');
    if (!S.res) { box.innerHTML = '<div class="small">لا يوجد محتوى للتحليل بعد.</div>'; return; }
    var sc = S.res.scores || {};
    var col = function (v) { return v >= 70 ? '#2c6e49' : v >= 45 ? '#b8860b' : '#b32d2e'; };
    if (s1) { s1.textContent = 'SEO: ' + (sc.seo == null ? '—' : sc.seo); s1.style.borderColor = col(sc.seo || 0); }
    if (s2) { s2.textContent = 'القراءة: ' + (sc.readability == null ? '—' : sc.readability); s2.style.borderColor = col(sc.readability || 0); }
    var list = S.seoCardTab === 'read' ? (S.res.readability || []) : (S.res.seo || []);
    box.innerHTML = groups(list) + ((S.res.notes || []).length && S.seoCardTab !== 'read'
      ? '<p class="small" style="direction:ltr;text-align:left">' + esc(S.res.notes.join(' · ')) + '</p>' : '');
    root.querySelectorAll('#seoCard [data-acc]').forEach(function (b) {
      b.onclick = function () { S.open_[b.dataset.acc] = !S.open_[b.dataset.acc]; renderSeoCard(); };
    });
    root.querySelectorAll('#seoCard [data-st]').forEach(function (b) {
      b.classList.toggle('on', (b.dataset.st === 'read' ? 'read' : 'seo') === (S.seoCardTab || 'seo'));
      b.onclick = function () { S.seoCardTab = b.dataset.st; renderSeoCard(); };
    });
  }

  /* ---- media library screen ---- */
  function mediaCard(m) {
    return '<div class="mitem' + (m.url === S.mediaSel ? ' on' : '') + '" data-u="' + esc(m.url) + '">' +
      (isImg(m.mime) ? '<img src="' + esc(m.url) + '" alt="' + esc(m.alt) + '" loading="lazy">' : '<div class="mfile">' + esc((m.name.split('.').pop() || '').toUpperCase()) + '</div>') +
      '<div class="mname" title="' + esc(m.title || m.name) + '">' + esc(m.title || m.name) + '</div>' +
      '<div class="msize">' + MB(m.size) + (isImg(m.mime) && !m.alt ? ' · <span class="warn">بلا alt</span>' : '') + '</div></div>';
  }
  function renderMedia() {
    var q = (S.mediaQ || '').toLowerCase();
    var list = S.media.filter(function (m) { return !q || (m.name + ' ' + m.alt + ' ' + m.title + ' ' + m.caption).toLowerCase().indexOf(q) >= 0; });
    var sel = S.media.filter(function (m) { return m.url === S.mediaSel; })[0];
    view().innerHTML =
      '<div class="medhead"><h2 style="margin:0 0 6px">الوسائط</h2><div class="small">الصور والملفات المرفوعة إلى <code>assets/rankmadar/</code>. النص البديل (alt) يُحفظ لكل ملف ويُستخدم تلقائياً عند إدراجه في مقال — وهذا أهم ما يقرأه جوجل في الصور.</div>' +
      '<div class="row" style="margin:12px 0"><button class="btn pri" id="mUp">⬆ رفع ملفات</button><input id="mQ" placeholder="ابحث…" value="' + esc(S.mediaQ || '') + '" style="flex:1;max-width:320px"><span class="small">' + S.media.length + ' ملف · ' + S.media.filter(function (m) { return isImg(m.mime) && !m.alt; }).length + ' صورة بلا alt</span></div></div>' +
      '<div class="medwrap"><div class="medgrid">' + (list.length ? list.map(mediaCard).join('') : '<div class="small">لا ملفات بعد — ارفع صورة أو ملفاً (PDF/Word/Excel).</div>') + '</div>' +
      (sel ? '<aside class="medside"><div class="small" dir="ltr">' + esc(sel.url) + '</div>' +
        (isImg(sel.mime) ? '<img class="mprev" src="' + esc(sel.url) + '" alt="">' : '<div class="mfile big">' + esc((sel.name.split('.').pop() || '').toUpperCase()) + '</div>') +
        '<label>النص البديل (alt)</label><input id="mAlt" value="' + esc(sel.alt) + '" placeholder="وصف الصورة للبحث ولقارئ الشاشة">' +
        '<label>العنوان</label><input id="mTitle" value="' + esc(sel.title) + '">' +
        '<label>التعليق (caption)</label><input id="mCap" value="' + esc(sel.caption) + '">' +
        '<div class="row" style="margin-top:10px"><button class="btn pri" id="mSave">حفظ</button><button class="btn" id="mCopy">نسخ الرابط</button></div>' +
        '<div class="row" style="margin-top:6px"><a class="btn sm" href="' + esc(sel.url) + '" target="_blank" rel="noopener">فتح</a><button class="btn sm" id="mDel">حذف</button></div>' +
        '<div class="small">' + MB(sel.size) + ' · ' + esc(sel.mime) + '</div></aside>'
        : '<aside class="medside small">اختر ملفاً لتعديل نصه البديل وعنوانه، أو ارفع ملفاً جديداً.</aside>') + '</div>';

    $('mQ').oninput = function () { S.mediaQ = this.value; var l = view().querySelector('.medgrid'); var qq = this.value.toLowerCase(); l.innerHTML = S.media.filter(function (m) { return !qq || (m.name + ' ' + m.alt + ' ' + m.title + ' ' + m.caption).toLowerCase().indexOf(qq) >= 0; }).map(mediaCard).join('') || '<div class="small">لا نتائج.</div>'; bindCards(); };
    $('mUp').onclick = function () {
      var i = document.createElement('input'); i.type = 'file'; i.multiple = true;
      i.onchange = function () { toast('جارٍ الرفع…'); uploadMany(i.files).then(function () { return loadMedia(); }).then(function () { renderMedia(); toast('تم الرفع'); }); };
      i.click();
    };
    function bindCards() {
      view().querySelectorAll('.mitem[data-u]').forEach(function (d) { d.onclick = function () { S.mediaSel = d.dataset.u; renderMedia(); }; });
    }
    bindCards();
    if (sel) {
      $('mSave').onclick = function () {
        post('media-meta', { url: sel.url, alt: $('mAlt').value.trim(), title: $('mTitle').value.trim(), caption: $('mCap').value.trim() })
          .then(function () { toast('حُفظت تفاصيل الملف'); return loadMedia(); }).then(renderMedia).catch(function (e) { toast(e.message); });
      };
      $('mCopy').onclick = function () { navigator.clipboard.writeText(location.origin + sel.url).then(function () { toast('نُسخ الرابط'); }, function () { prompt('انسخ الرابط', location.origin + sel.url); }); };
      $('mDel').onclick = function () {
        if (!confirm('حذف ' + sel.name + '؟ إن كان مستخدمة في مقال سيبقى مسارها مكسوراً.')) return;
        post('media-del', { url: sel.url }).then(function () { S.mediaSel = ''; return loadMedia(); }).then(renderMedia).catch(function (e) { toast(e.message); });
      };
    }
  }


  function renderAuthors() {
    view().innerHTML = '<p class="small">البروفايلات تُحفظ في <code>rankmadar-data/authors.json</code> والصور في <code>assets/rankmadar/</code>.</p>' +
      (S.authors.length ? '' : '<div class="card"><b>لا يوجد مؤلف بعد.</b><div class="small">هذا ليس مستخدماً للدخول — هو <b>بروفايل مؤلف</b> يُدرج داخل المقال (صندوق في آخر المقال + بيانات <code>Person</code> للمخطط) لتقوية E-E-A-T. أنشئ بروفايلاً هنا ثم أدرجه من محرر الصفحة عبر «صندوق المؤلف».</div></div>') +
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



  /* ============================ screens ============================ */
  function render() {
    if (S.screen === 'edit') return mbRender();
    if (S.screen === 'bulk') return renderBulk();
    if (S.screen === 'media') return renderMedia();
    if (S.screen === 'factories') return renderFactories();
    if (S.screen === 'products') return renderProductList();
    if (S.screen === 'projects') return renderProjectList();
    if (S.screen === 'authors') return renderAuthors();
    if (S.screen === 'settings') return renderSettings();
    return renderPages();
  }
  function mbRender() {
    root.querySelectorAll('#tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.t === S.tab); });
    ({ seo: renderSeo, read: renderRead, schema: renderSchema, social: renderSocial })[S.tab]();
  }

  /* ---- all pages (per-page SEO + readability, grouped by section) ---- */
  function renderPages() {
    $('body').innerHTML = '<h1 class="wph">الصفحات</h1><p class="small">جارٍ التحميل…</p>';
    return Promise.all([get(API + 'pages-info'), get(API + 'seo-meta-all')]).then(function (a) {
      S.info = a[0]; drawPages();
    });
  }
  function secCounts() {
    var c = { all: S.info.pages.length };
    S.info.pages.forEach(function (p) { c[p.section] = (c[p.section] || 0) + 1; });
    return c;
  }
  function drawPages() {
    var I = S.info; if (!I) return;
    var counts = secCounts(), names = I.sections;
    var keysAll = Object.keys(names).sort(function (a, b) { return (counts[b] || 0) - (counts[a] || 0) || String(names[a]).localeCompare(String(names[b])); });
    var keys = keysAll.slice(0, 12);
    if (S.sec !== 'all' && keys.indexOf(S.sec) < 0) keys.push(S.sec);
    var rows = I.pages.filter(function (p) {
      if (S.sec !== 'all' && p.section !== S.sec) return false;
      var q = S.q.trim().toLowerCase(); return !q || (p.title + ' ' + p.url + ' ' + p.keyphrase).toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { var x = S.scan[a.url], y = S.scan[b.url]; return (x ? x.seo : 999) - (y ? y.seo : 999) || a.url.localeCompare(b.url); });
    var scanned = Object.keys(S.scan).length;
    var shown = rows.slice(0, S.limit || 150);
    var h = '<div class="wrap"><h1 class="wph">الصفحات</h1> <a class="btn sm" href="#/bulk">تحرير دفعي</a>' +
      '<div class="subsubsub"><button data-s="all" class="' + (S.sec === 'all' ? 'on' : '') + '">الكل <span class="c">(' + counts.all + ')</span></button>' +
      keys.map(function (k) { return '| <button data-s="' + esc(k) + '" class="' + (S.sec === k ? 'on' : '') + '">' + esc(names[k]) + ' <span class="c">(' + (counts[k] || 0) + ')</span></button>'; }).join('') + '</div>' +
      '<div class="tools"><input id="pq" placeholder="بحث في العنوان أو المسار أو العبارة" value="' + esc(S.q) + '"><button class="btn pri" id="scanBtn">' + (S.scanning ? 'جارٍ الفحص…' : (scanned ? 'إعادة فحص النتائج' : 'فحص SEO لكل الصفحات')) + '</button><span class="small" id="scanInfo">' + (scanned ? 'تم فحص ' + scanned + ' من ' + I.pages.length : 'اضغط لعرض نتائج كل صفحة') + '</span></div>' +
      '<div class="table-wrap"><table class="wp"><tr><th style="width:62px">SEO</th><th style="width:62px">القراءة</th><th>الصفحة</th><th>العبارة المفتاحية</th><th style="width:110px">التحسينات</th><th style="width:120px"></th></tr>' +
      shown.map(function (p) {
        var r = S.scan[p.url], ds = r ? light(r.seo) : '', dr = r ? light(r.read) : '';
        var prob = r ? '<button class="badge ' + (r.bad ? 'bad' : r.ok ? 'ok' : '') + '" data-ex="' + esc(p.url) + '">' + r.bad + ' مشكلة · ' + r.ok + ' تحسين</button>' : '<span class="small">—</span>';
        var edit = '#/edit/' + encodeURIComponent(p.url);
        var line = '<tr><td><span class="dotc" style="background:' + (ds ? COLOR[ds] : '#bbb') + '"></span><span class="dotn">' + (r ? r.seo : '') + '</span></td>' +
          '<td><span class="dotc" style="background:' + (dr ? COLOR[dr] : '#bbb') + '"></span><span class="dotn">' + (r ? r.read : '') + '</span></td>' +
          '<td class="ttl"><a href="' + edit + '">' + esc(p.title) + '</a><div class="small" dir="ltr" style="text-align:right">' + esc(p.url) + (p.hasDescription ? '' : ' <span class="warn">· بلا وصف</span>') + '</div></td>' +
          '<td>' + (p.keyphrase ? esc(p.keyphrase) : '<span class="warn">لم تُحدَّد</span>') + '</td><td>' + prob + '</td>' +
          '<td><a href="' + edit + '">تحرير</a> · <a href="' + esc(p.url) + '?norankmadar" target="_blank" rel="noopener">عرض</a></td></tr>';
        if (S.exp[p.url] && r) {
          var items = (r.items || []).filter(function (x) { return x.rating === 'bad' || x.rating === 'ok'; });
          line += '<tr class="detail"><td colspan="6"><ul class="r">' + (items.length ? items.map(row).join('') : '<li>لا مشاكل ✓</li>') + '</ul><a class="btn sm" href="' + edit + '">افتح المحرر لإصلاحها</a></td></tr>';
        }
        return line;
      }).join('') + '</table>' + (rows.length > shown.length ? '<div class="row" style="margin-top:10px"><button class="btn" id="moreRows">عرض المزيد (' + shown.length + ' من ' + rows.length + ')</button></div>' : '') + '</div></div>';
    $('body').innerHTML = h;
    if ($('moreRows')) $('moreRows').onclick = function () { S.limit = (S.limit || 150) + 300; drawPages(); };
    root.querySelectorAll('.subsubsub [data-s]').forEach(function (b) { b.onclick = function () { S.sec = b.dataset.s; S.limit = 150; drawPages(); }; });
    root.querySelectorAll('[data-ex]').forEach(function (b) { b.onclick = function () { S.exp[b.dataset.ex] = !S.exp[b.dataset.ex]; drawPages(); }; });
    var q = $('pq'); q.oninput = function () { S.q = q.value; S.limit = 150; var pos = q.selectionStart; drawPages(); var n = $('pq'); n.focus(); n.setSelectionRange(pos, pos); };
    $('scanBtn').onclick = scanAll;
  }
  function scanAll() {
    if (S.scanning) return;
    if (!window.Youst || typeof window.Youst.analyze !== 'function') {
      toast('الفحص داخل المتصفح لم يعد متاحاً — التحليل يجري على الخادم');
      return;
    }
    var list = S.info.pages.filter(function (p) { return S.sec === 'all' || p.section === S.sec; });
    if (list.length > 300 && !confirm('فحص ' + list.length + ' صفحة داخل المتصفح يستغرق تقديرياً ' + Math.round(list.length / 60) + ' دقيقة. تريد المتابعة؟ (يمكنك الفحص لقطاع واحد من الفلاتر)')) return;
    S.scanning = true;
    var i = 0;
    get(API + 'seo-meta-all').then(function (metaAll) {
      (function next() {
        if (i >= list.length || S.screen !== 'pages') { S.scanning = false; if (S.screen === 'pages') drawPages(); return; }
        var p = list[i++]; var inf = $('scanInfo'); if (inf) inf.textContent = i + ' / ' + list.length;
        get(API + 'page-scan?path=' + encodeURIComponent(p.url)).then(function (d) {
          var doc = new DOMParser().parseFromString(d.html, 'text/html'), md = doc.querySelector('meta[name="description"]'), cn = doc.querySelector('link[rel="canonical"]');
          var m = metaAll[p.url] || {};
          // keyphrase precedence: what the owner saved → the page's own meta keywords → p.keyphrase from the index
          var km = doc.querySelector('meta[name="keywords"]');
          var metaKw = km && km.content ? km.content.split(/[,،]/)[0].trim() : '';
          try {
            var a = window.Youst.analyze(d.html, {
              keyword: m.keyphrase || metaKw || p.keyphrase || '', synonyms: m.synonyms || '', relatedKeyphrases: m.related || [],
              title: doc.title || '', description: md ? md.content : '', slug: p.url.replace(/^\/|\/$/g, ''),
              permalink: cn ? cn.href : location.origin + p.url, locale: (doc.documentElement.lang || 'ar').split('-')[0]
            }, { premium: true });
            var items = a.seo.concat(a.readability).filter(function (x) { return x.text; }).map(function (x) { return { id: x.id, text: x.text, rating: x.rating }; });
            S.scan[p.url] = { seo: a.scores.seo, read: a.scores.readability, bad: items.filter(function (x) { return x.rating === 'bad'; }).length, ok: items.filter(function (x) { return x.rating === 'ok'; }).length, items: items };
          } catch (e) { S.scan[p.url] = { seo: 0, read: 0, bad: 0, ok: 0, items: [] }; }
          if (i % 4 === 0 && S.screen === 'pages') drawPages();
          setTimeout(next, 0);
        }).catch(function () { setTimeout(next, 0); });
      })();
    });
  }

  /* ---- editor screen ---- */
  function renderEdit(path) {
    $('body').innerHTML = '<p class="small">جارٍ التحميل…</p>';
    loadPage(path).then(buildEditor).catch(function (e) { $('body').innerHTML = '<p style="color:#b32d2e">تعذّر فتح الصفحة: ' + esc(e.message) + '</p><a href="#/pages">← كل الصفحات</a>'; });
  }
  function tbBtn(label, cmd, title, val) { return '<button type="button" data-c="' + cmd + '"' + (val ? ' data-v="' + val + '"' : '') + ' title="' + title + '">' + label + '</button>'; }
  function buildEditor() {
    var p = S.page;
    var TYPE = /^\/factories\//.test(PATH) ? 'مصنع' : /^\/projects\//.test(PATH) ? 'مشروع' : /^\/(industrial_products|products)\//.test(PATH) ? 'منتج' : 'صفحة';
    var TYPE_LABEL = { 'مصنع': 'بيانات المصنع', 'مشروع': 'تفاصيل المشروع', 'منتج': 'مواصفات المنتج', 'صفحة': 'حقول إضافية' }[TYPE];
    $('body').innerHTML =
      '<div class="edhead"><a class="back" href="#/pages">← كل الصفحات</a><h1 class="wph">تحرير ' + esc(TYPE) + '</h1><span class="small" dir="ltr">' + esc(PATH) + '</span><span class="tbadge">النوع: ' + esc(TYPE) + '</span></div>' +
      (function () {
        var n = ((p.region && p.region.html) || '').match(/href="\/factories\/[^"\/]+\/"/g);
        n = n ? n.length : 0;
        return n > 30 ? '<div class="notice">هذه صفحة <b>دليل تجميعية</b> (' + n + ' رابط شركة) — تعديلها هنا يعدّل الصفحة نفسها فقط، وكل شركة لها صفحة مستقلة. <a href="#/factories">افتح شاشة المصانع</a> لتعديل كل شركة منفصلة.</div>' : '';
      })() +
      '<div class="ed"><div class="edmain">' +
      '<input id="edTitle" class="edtitle" placeholder="العنوان (H1)" ' + (S.h1 ? '' : 'title="لا يوجد H1 في الصفحة؛ اكتب عنواناً لإضافته"') + '>' +
      '<div class="edbox"><div class="edtabs"><button data-m="data" class="on">بيانات</button><button data-m="code">HTML</button><button data-m="visual" title="تحرير مباشر على الصفحة بتصميم الموقع">تحرير مرئي</button>' +
      '<div class="devbtns"><button data-dv="desktop" class="' + (S.device === 'desktop' ? 'on' : '') + '">سطح المكتب</button><button data-dv="mobile" class="' + (S.device === 'mobile' ? 'on' : '') + '">جوال</button></div></div>' +
      '<div id="dataPane" class="dform">' +
      '<section class="dcard" style="order:2"><h4>2 · بيانات SEO والرابط</h4><div class="dgrid">' +
      '<div class="wide"><label>عنوان SEO <span class="cnt" id="c_title"></span> <span class="small" id="tWidth"></span></label><input id="d_title" dir="auto" value="' + fld('title') + '" placeholder="55–60 حرفاً"></div>' +
      '<div class="wide"><label>الوصف التعريفي (meta description) <span class="cnt" id="c_desc"></span></label><textarea id="d_description" rows="2" placeholder="120–156 حرفاً">' + fld('description') + '</textarea></div>' +
      '<div><label>العبارة المفتاحية</label><input id="d_kw" value="' + esc(S.kw) + '"></div>' +
      '<div><label>الظهور في محركات البحث</label><select id="d_robots"><option value="">افتراضي (index, follow)</option><option value="noindex, follow">noindex, follow</option><option value="index, nofollow">index, nofollow</option><option value="noindex, nofollow">noindex, nofollow</option></select></div>' +
      '<div><label>الرابط (Slug)</label><input id="d_slug" dir="ltr" readonly value="' + esc(PATH) + '" title="ثابت — يُشتق من ملف الصفحة"></div>' +
      '<div><label>الرابط الأساسي (canonical)</label><input id="d_canonical" dir="ltr" value="' + fld('canonical') + '"></div>' +
      '</div></section>' +
      '<section class="dcard" style="order:1"><h4>1 · العنوان والمحتوى</h4>' +
      '<label>العنوان الرئيسي (H1)</label><input id="d_h1" value="' + esc(S.h1) + '">' +
      '<label style="margin-top:8px">وصف «عن المنشأة» (محرر غني) <span class="small" id="d_aboutw"></span></label>' +
      '<div class="rt"><div class="rtbar">' +
      '<button type="button" data-rt="h2">H2</button><button type="button" data-rt="h3">H3</button><span class="sp"></span>' +
      '<button type="button" data-rt="bold"><b>B</b></button><button type="button" data-rt="italic"><i>I</i></button><button type="button" data-rt="underline"><u>U</u></button><span class="sp"></span>' +
      '<button type="button" data-rt="insertUnorderedList">• ≡</button><button type="button" data-rt="insertOrderedList">1. ≡</button><span class="sp"></span>' +
      '<button type="button" data-rt="link">🔗 رابط</button><button type="button" data-rt="img">🖼 صورة</button>' +
      '<button type="button" id="rtMode" class="rtmode">HTML</button></div>' +
      '<div id="d_about_rt" class="rtarea" contenteditable="true" spellcheck="false"></div>' +
      '<textarea id="d_about" class="rtarea" spellcheck="false" hidden></textarea></div>' +
      '<div class="row" style="margin-top:8px"><button class="btn sm" id="toContent">HTML (تحكم كامل)</button><button class="btn sm pri" id="toPreview">تحرير مرئي على الصفحة</button><span class="small" id="d_words"></span></div>' +
      '</section>' +
      '<section class="dcard" style="order:3"><h4>3 · ' + TYPE_LABEL + '</h4><div id="profBox"></div><div id="prodList" style="margin-top:10px"></div></section>' +
      '<section class="dcard" style="order:4"><h4>4 · الصور والنصوص البديلة</h4><div id="imgStrip" class="istrip"></div>' +
      '<div class="row" style="margin-top:8px"><button class="btn sm" id="addImg">🖼 إدراج صورة</button><a class="btn sm" href="#/media">مكتبة الوسائط</a><span class="small" id="imgCount"></span></div></section>' +
      '<section class="dcard" id="seoCard" style="order:5"><h4>5 · تحليل SEO للعنصر</h4>' +
      '<div class="seohead"><span class="scorechip" id="scSeo">—</span><span class="scorechip" id="scRead">—</span>' +
      '<div class="seotabs"><button data-st="seo" class="on">تحليل SEO</button><button data-st="read">قابلية القراءة</button></div></div>' +
      '<div id="seoGroups" class="seogroups"></div><div class="small" id="metricsLine"></div></section>' +
      '<section class="dcard" style="order:6"><h4>6 · اقتراحات الربط الداخلي</h4><div id="linkBox" class="small">جارٍ التحميل…</div></section>' +
      '</div>' +
      '<div class="edtb" id="edTb">' +
      '<select id="edFmt" title="التنسيق"><option value="p">فقرة</option><option value="h2">عنوان 2</option><option value="h3">عنوان 3</option><option value="h4">عنوان 4</option><option value="blockquote">اقتباس</option></select>' +
      tbBtn('<b>B</b>', 'bold', 'عريض') + tbBtn('<i>I</i>', 'italic', 'مائل') + tbBtn('<u>U</u>', 'underline', 'تسطير') + tbBtn('<s>S</s>', 'strikeThrough', 'يتوسطه خط') + '<span class="sp"></span>' +
      tbBtn('• ≡', 'insertUnorderedList', 'قائمة نقطية') + tbBtn('1. ≡', 'insertOrderedList', 'قائمة رقمية') + tbBtn('❝', 'fmt', 'اقتباس', 'blockquote') + '<span class="sp"></span>' +
      tbBtn('⇤', 'justifyLeft', 'محاذاة لليسار') + tbBtn('≡', 'justifyCenter', 'توسيط') + tbBtn('⇥', 'justifyRight', 'محاذاة لليمين') + '<span class="sp"></span>' +
      '<button type="button" id="edLink" title="رابط">🔗</button>' + tbBtn('⛓︎✕', 'unlink', 'إزالة الرابط') + '<button type="button" id="edImg" title="صورة">🖼</button><button type="button" id="edTbl" title="جدول">▦</button>' + tbBtn('―', 'insertHorizontalRule', 'خط فاصل') + '<span class="sp"></span>' +
      tbBtn('↶', 'undo', 'تراجع') + tbBtn('↷', 'redo', 'إعادة') + tbBtn('Tx', 'removeFormat', 'مسح التنسيق') + '</div>' +
      '<div class="edframe-wrap" id="edWrap"><iframe id="edFrame" class="edframe" sandbox="allow-same-origin" title="محرر الصفحة"></iframe></div>' +
      '<textarea id="edCode" class="edcode" hidden spellcheck="false"></textarea>' +
      '<div class="edstat" id="edStat"><span></span><span>' + (p.region ? 'تحرير: &lt;' + esc(p.region.tag) + '&gt;' : 'لا توجد منطقة تحرير') + '</span></div></div>' +
      '<div class="mb"><div class="mbh"><b>RankMadar SEO</b><span class="small" id="hdsc"></span></div>' +
      '<div class="tabs" id="tabs"><button data-t="seo"><i class="d3 feedback" id="tl-seo" style="margin:0"></i>SEO</button><button data-t="read"><i class="d3 feedback" id="tl-read" style="margin:0"></i>القراءة</button><button data-t="schema">Schema</button><button data-t="social">Social</button></div>' +
      '<div id="mbbody"></div></div></div>' +
      '<aside class="edside"><div class="pub"><h3>نشر</h3><div class="in"><button class="btn pri big" id="save">حفظ في الملف</button>' +
      '<div class="small" id="saveInfo"></div><div class="small">' + (p.hasBackup ? 'توجد نسخة أصلية (.bak)' : 'لا نسخة أصلية بعد — تُنشأ عند أول حفظ') + '</div>' +
      '<div><a class="btn sm" href="' + esc(PATH) + '?norankmadar" target="_blank" rel="noopener">عرض الصفحة</a> <button class="btn sm" id="restore">استرجاع الأصل</button></div></div></div>' +
      '</aside></div>';

    frame = $('edFrame');
    // Fill the frame with the real page (styles + layout) but no plugin scripts.
    // Navigating a sandboxed frame is blocked in Chrome ("about:blank#blocked"), so we write the HTML in,
    // retrying until the frame has a same-origin document.
    var pageUrl = location.origin + PATH + (PATH.indexOf('?') < 0 ? '?norankmadar' : '&norankmadar');
    fetch(pageUrl, { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (html) {
      var tries = 0;
      (function paint() {
        var d = frame && frame.contentDocument;
        if (!d || !d.body) { if (++tries < 40) return setTimeout(paint, 50); toast('تعذّر الوصول لإطار المحرر'); return; }
        try { d.open(); d.write(html); d.close(); } catch (e) { if (++tries < 40) return setTimeout(paint, 50); return toast('تعذّر تحميل الصفحة في المحرر: ' + e.message); }
        setTimeout(setupFrame, 80);
      })();
    }).catch(function (e) { toast('تعذّر تحميل الصفحة في المحرر: ' + e.message); });
    $('edTitle').value = S.h1;
    if ($('dataPane')) $('dataPane').hidden = S.mode !== 'data';
    if ($('edCode')) $('edCode').hidden = S.mode !== 'code';
    if ($('edWrap')) $('edWrap').hidden = S.mode !== 'visual';
    if ($('edTb')) { $('edTb').style.opacity = S.mode === 'visual' ? 1 : .35; $('edTb').style.pointerEvents = S.mode === 'visual' ? '' : 'none'; }
    (function () {
      var map = { d_title: 'title', d_description: 'description', d_canonical: 'canonical' };
      Object.keys(map).forEach(function (id) {
        var el = $(id); if (!el) return;
        el.addEventListener('input', function () { setField(map[id], el.value); });
      });
      var kw = $('d_kw'); if (kw) kw.addEventListener('input', function () {
        S.kw = this.value; var box = $('kw'); if (box && box !== document.activeElement) box.value = this.value; analyzeSoon();
      });
      var h1 = $('d_h1'); if (h1) h1.addEventListener('input', function () {
        var v = this.value, r = edRegion(); S.h1 = v;
        if (r) { var h = r.querySelector('h1'); if (!h) { h = fdoc().createElement('h1'); r.insertBefore(h, r.firstChild); } h.textContent = v; onEdit(); }
        var t = $('edTitle'); if (t && t !== document.activeElement) t.value = v;
      });
      var rb = $('d_robots'); if (rb) rb.addEventListener('change', function () {
        S.fields.robots = this.value; S.dirty = true; markDirty();
        var b = root.querySelector('#sIdx [data-v="' + (/noindex/.test(this.value) ? '0' : '1') + '"]'); if (b) b.click();
        analyzeSoon();
      });
      syncData();
      var twEl = $('tWidth');
      if (twEl) {
        var tw = S.page && S.page.titleWidth;
        if (tw && tw.measured) {
          twEl.textContent = '· العرض المقاس: ' + tw.px + 'px (' + tw.verdict + ')';
          twEl.style.color = tw.px > (tw.max || 600) ? '#b32d2e' : (tw.px > 558 ? '#b8860b' : '#2c6e49');
        } else {
          twEl.textContent = '· العرض غير مقاس (شغّل npm run title-width)';
          twEl.style.color = '#666';
        }
      }
      var rt = $('d_about_rt'), ta = $('d_about');
      function pushAbout(html) { var n = aboutNode(); if (!n) return; n.innerHTML = html; onEdit(); }
      if (rt) rt.addEventListener('input', function () { pushAbout(this.innerHTML); aboutCounter(); });
      if (ta) ta.addEventListener('input', function () { pushAbout(this.value); aboutCounter(); });
      root.querySelectorAll('.rtbar [data-rt]').forEach(function (b) {
        b.onmousedown = function (e) {
          e.preventDefault();
          var c = b.dataset.rt;
          if (!rt) return;
          rt.focus();
          if (c === 'link') { var u = prompt('الرابط (https://… أو /مسار)'); if (u && /^(https?:|\/|#|mailto:|tel:)/i.test(u)) document.execCommand('createLink', false, u); return; }
          if (c === 'img') { var src = prompt('رابط الصورة (/img/… أو https://…)'); if (!src) return; var alt = prompt('النص البديل (alt)') || ''; document.execCommand('insertHTML', false, '<img src="' + esc(src) + '" alt="' + esc(alt) + '" style="max-width:100%;height:auto">'); pushAbout(rt.innerHTML); return; }
          if (c === 'h2' || c === 'h3') { document.execCommand('formatBlock', false, c); return; }
          document.execCommand(c, false, null);
        };
      });
      var rm = $('rtMode');
      if (rm) rm.onclick = function () {
        S.aboutMode = S.aboutMode === 'html' ? 'visual' : 'html';
        if (S.aboutMode === 'html') { if (ta && rt) ta.value = rt.innerHTML; } else if (rt && ta) { rt.innerHTML = ta.value; }
        syncAbout(); aboutCounter();
      };
      syncAbout();
      loadLinks();
    })();
    $('edTitle').addEventListener('input', function () {
      var r = edRegion(); if (!r) return; var h = r.querySelector('h1');
      if (!h) { h = fdoc().createElement('h1'); r.insertBefore(h, r.firstChild); }
      h.textContent = this.value; onEdit();
    });
    root.querySelectorAll('#edTb [data-c]').forEach(function (b) {
      b.onmousedown = function (e) { e.preventDefault(); if (b.dataset.c === 'fmt') exec('formatBlock', b.dataset.v); else exec(b.dataset.c); };
    });
    $('edFmt').onchange = function () { exec('formatBlock', this.value); };
    $('edLink').onmousedown = function (e) { e.preventDefault(); var u = prompt('الرابط (https://… أو /مسار)'); if (u && /^(https?:|\/|#|mailto:|tel:)/i.test(u)) exec('createLink', u); };
    $('edImg').onmousedown = function (e) { e.preventDefault(); addImage(); };
    if ($('addImg')) $('addImg').onclick = function () { addImage(); };
    if ($('toContent')) $('toContent').onclick = function () { var b = root.querySelector('.edtabs [data-m="code"]'); if (b) b.click(); };
    if ($('toPreview')) $('toPreview').onclick = function () { var b = root.querySelector('.edtabs [data-m="visual"]'); if (b) b.click(); };
    root.querySelectorAll('[data-dv]').forEach(function (b) {
      b.onclick = function () {
        S.device = b.dataset.dv;
        root.querySelectorAll('[data-dv]').forEach(function (x) { x.classList.toggle('on', x === b); });
        fitFrame();
      };
    });
    $('edTbl').onmousedown = function (e) {
      e.preventDefault(); var r = +prompt('عدد الصفوف', '3'), c = +prompt('عدد الأعمدة', '3'); if (!(r > 0 && c > 0 && r <= 30 && c <= 12)) return;
      var h = '<table style="border-collapse:collapse;width:100%"><tbody>'; for (var i = 0; i < r; i++) { h += '<tr>'; for (var j = 0; j < c; j++) h += (i ? '<td' : '<th') + ' style="border:1px solid #ccc;padding:6px">&nbsp;' + (i ? '</td>' : '</th>'); h += '</tr>'; } insertHtml(h + '</tbody></table><p><br></p>');
    };
    root.querySelectorAll('.edtabs button').forEach(function (b) {
      b.onclick = function () {
        var to = b.dataset.m; if (to === S.mode) return;
        if (S.mode === 'code' && to !== 'code' && edRegion() && $('edCode').value !== currentContent()) { edRegion().innerHTML = $('edCode').value; onEdit(); }
        if (to === 'code') $('edCode').value = currentContent();
        $('edCode').hidden = to !== 'code';
        $('dataPane').hidden = to !== 'data';
        $('edWrap').hidden = to !== 'visual';
        $('edTb').style.opacity = to === 'visual' ? 1 : .35;
        $('edTb').style.pointerEvents = to === 'visual' ? '' : 'none';
        S.mode = to;
        root.querySelectorAll('.edtabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
        if (to === 'data') { syncData(); syncAbout(); }
        analyze();
      };
    });
    $('edCode').addEventListener('input', function () { S.dirty = true; S.contentDirty = true; markDirty(); analyzeSoon(); });
    if ($('authAdd')) $('authAdd').onclick = function () { placeAuthor($('authSel').value); };
    $('tabs').onclick = function (e) { var b = e.target.closest('button[data-t]'); if (b) { S.tab = b.dataset.t; mbRender(); } };
    $('save').onclick = savePage;
    $('restore').onclick = function () {
      if (!confirm('استرجاع الملف من النسخة الأصلية (.bak)؟ ستضيع كل تعديلات الحفظ.')) return;
      post('restore', { path: PATH }).then(function () { S.dirty = false; renderEdit(PATH); toast('تم الاسترجاع'); }).catch(function (e) { toast(e.message); });
    };
    mbRender();
  }
  function savePage() {
    var body = null; if (S.contentDirty) body = currentContent();
    var fields = {}; Object.keys(S.fields).forEach(function (k) { if (S.fields[k] !== S.page.fields[k]) fields[k] = S.fields[k]; });
    post('save', { path: PATH, body: body, fields: fields, schema: S.schemaOnSave, seo: { keyphrase: S.kw, synonyms: S.syn, related: S.related } }).then(function (r) {
      S.page.fields = Object.assign({}, S.fields); if (body != null && S.page.region) S.page.region.html = body;
      S.dirty = false; S.contentDirty = false; S.page.hasBackup = S.page.hasBackup || r.written; S.saved = 'حُفظ ✓';
      markDirty(); delete S.scan[PATH];
      toast(r.written || r.changes.length ? 'تم الحفظ: ' + r.changes.join(', ') : 'لا تغييرات للحفظ');
    }).catch(function (e) { toast('فشل الحفظ: ' + e.message); });
  }

  /* ---- site settings ---- */
  /* ---- redirects: the _redirects file + the 404 log ---- */
  function renderRedirects(d) {
    d = d || { rules: [], problems: [], notFound: [] };
    var bad = (d.problems || []).length;
    view().innerHTML =
      '<h1 class="wph">التحويلات</h1>' +
      '<div class="sec"><div class="sb" style="padding-top:12px">' +
      '<div class="row" style="gap:10px;flex-wrap:wrap"><span class="chip">' + (d.rules || []).length + ' تحويل</span>' +
      '<span class="chip" style="' + (bad ? 'color:#b32d2e;border-color:#b32d2e' : '') + '">' + bad + ' مشكلة</span>' +
      '<span class="chip">' + (d.notFound || []).length + ' رابط 404 مسجّل</span></div>' +
      '<div class="row" style="margin-top:10px;gap:6px;flex-wrap:wrap">' +
      '<input id="rFrom" dir="ltr" placeholder="/old-path/" style="flex:1;min-width:180px">' +
      '<input id="rTo" dir="ltr" placeholder="/new-path/" style="flex:1;min-width:180px">' +
      '<select id="rStatus" style="max-width:120px"><option>301</option><option>302</option><option>410</option></select>' +
      '<button class="btn pri" id="rAdd">إضافة</button></div>' +
      '<div class="small" id="rInfo" style="margin-top:6px">يُكتب في <code>_redirects</code> مع نسخة <code>.bak</code> — يُفحص تلقائياً من الحلقات والسلاسل.</div>' +
      '</div></div>' +
      (bad ? '<div class="sec"><div class="sb" style="padding-top:12px"><b>مشاكل</b><ul class="r">' +
        d.problems.slice(0, 50).map(function (p) { return '<li><code dir="ltr">' + esc(p.from) + '</code> — ' + esc(p.problem) + '</li>'; }).join('') + '</ul></div></div>' : '') +
      '<div class="sec"><div class="sb" style="padding-top:12px"><b>القواعد</b>' +
      '<table class="tbl"><tr><th>من</th><th>إلى</th><th>الحالة</th></tr>' +
      (d.rules || []).slice(0, 300).map(function (r) {
        return '<tr><td><code dir="ltr">' + esc(r.from) + '</code></td><td><code dir="ltr">' + esc(r.to || '—') + '</code></td><td>' + r.status + '</td></tr>';
      }).join('') + '</table></div></div>' +
      ((d.notFound || []).length ? '<div class="sec"><div class="sb" style="padding-top:12px"><b>آخر 404</b>' +
        '<table class="tbl"><tr><th>المسار</th><th>وقت</th></tr>' +
        d.notFound.slice(-40).reverse().map(function (x) { return '<tr><td><code dir="ltr">' + esc(x.url) + '</code></td><td class="small">' + esc(String(x.at || '').replace('T', ' ').slice(0, 16)) + '</td></tr>'; }).join('') +
        '</table></div></div>' : '');
    $('rAdd').onclick = function () {
      var body = { from: $('rFrom').value.trim(), to: $('rTo').value.trim(), status: Number($('rStatus').value) };
      if (!body.from) return toast('اكتب المسار القديم');
      post('redirects', body).then(function () { toast('أُضيف التحويل'); route(); }).catch(function (e) { toast(e.message); });
    };
  }

  /* ---- cross-page audit: the checks a single page cannot answer ---- */
  function renderCross(d) {
    d = d || {};
    var n = function (v) { return v == null ? '—' : Number(v).toLocaleString('en'); };
    var tile = function (label, value, hint, bad) {
      return '<div class="dcard" style="flex:1;min-width:170px"><div class="small">' + label + '</div>' +
        '<div style="font-size:22px;font-weight:700;color:' + (bad ? '#b32d2e' : '#2c6e49') + '">' + value + '</div>' +
        '<div class="small">' + hint + '</div></div>';
    };
    var t = d.samples || {};
    view().innerHTML =
      '<h1 class="wph">الفحص الشامل</h1>' +
      '<div class="sec"><div class="sb" style="padding:12px"><div class="row" style="gap:8px;flex-wrap:wrap">' +
      '<button class="btn pri" id="cRun">تشغيل فحص جديد</button>' +
      '<span class="small">' + (d.at ? 'آخر فحص: ' + esc(d.at.replace('T', ' ').slice(0, 16)) + ' · ' + n(d.pages) + ' صفحة' : 'لا يوجد فحص محفوظ') + '</span></div></div></div>' +
      '<div class="sec"><div class="sb" style="padding:12px;display:flex;gap:10px;flex-wrap:wrap">' +
      tile('عناوين مكررة', n(d.duplicateTitles) + ' مجموعة', n(d.duplicateTitlePages) + ' صفحة', d.duplicateTitles > 0) +
      tile('أوصاف مكررة', n(d.duplicateDescriptions) + ' مجموعة', n(d.duplicateDescriptionPages) + ' صفحة', d.duplicateDescriptions > 0) +
      tile('صفحات يتيمة', n(d.orphans), 'بلا رابط داخلي وارد', d.orphans > 0) +
      tile('hreflang غير تبادلي', n(d.hreflangBroken), 'روابط لغات لا تعود', d.hreflangBroken > 0) +
      tile('محتوى متشابه', n(d.nearDuplicates), 'أزواج ≥ 0.8 تشابه', d.nearDuplicates > 0) +
      tile('صور بلا alt', n(d.imagesNoAlt), 'من ' + n(d.images), d.imagesNoAlt > 0) +
      tile('صفحات noindex', n(d.noindex), 'مستبعدة من جوجل', d.noindex > 0) +
      tile('محتوى رقيق <300', n(d.thin), 'كلمات داخل main', d.thin > 0) +
      tile('خارج sitemap', n(d.sitemap && d.sitemap.missing), d.sitemap && d.sitemap.dir ? 'من ' + n(d.sitemap.urls) + ' رابط' : 'لا يوجد مجلد sitemaps', !!(d.sitemap && d.sitemap.missing)) +
      (function () {
        var sc = S.schema || {}; var tw = S.tw || {}; var g = S.gsc || {};
        var badTypes = Object.keys(sc.byType || {}).filter(function (t) { return Object.keys((sc.byType[t] || {}).missing || {}).length; });
        return tile('Schema ناقص', n(badTypes.length) + ' نوع', (sc.pagesInvalidJson || 0) + ' JSON معطوب', badTypes.length > 0) +
          tile('عناوين > 600px', n(tw.over), 'مقاس من ' + n(tw.measured) + ' صفحة', (tw.over || 0) > 0) +
          tile('عناوين قريبة', n(tw.near), '558–600px', false) +
          (g.configured
            ? tile('فهرسة Google', n(g.verdicts && (g.verdicts.PASS || g.verdicts.PASSED)) , 'من ' + n(g.inspected) + ' رابط مفحوص', false)
            : tile('فهرسة Google', 'غير متصل', 'أضف مفتاح Search Console', false)) +
          (function () {
            var ps = S.psi || {};
            if (!ps.configured) return tile('CWV ميداني', 'غير متصل', 'أضف مفتاح PageSpeed', false);
            var lcp = ps.LCP ? (ps.LCP.p75 / 1000).toFixed(1) + 's' : '—';
            return tile('CWV ميداني', 'LCP ' + lcp, 'CLS ' + (ps.CLS ? ps.CLS.p75 : '—') + ' · ' + (ps.LCP ? ps.LCP.rating : ''), ps.LCP && ps.LCP.rating !== 'good');
          })() +
          (function () {
            var cr = S.crawl || {};
            if (!cr.configured) return tile('زحف حقيقي', 'غير متصل', 'شغّل cli/crawl.mjs', false);
            return tile('زحف حقيقي', n(cr.broken) + ' مكسور', 'من ' + n(cr.urls) + ' رابط · ttfb ' + n(cr.avgTtfb) + 'ms', cr.broken > 0);
          })();
      })() +
      '</div></div>' +
      (function () {
        var sc = S.schema || {};
        var rows = Object.keys(sc.byType || {}).map(function (t) {
          var miss = (sc.byType[t] || {}).missing || {}; var ks = Object.keys(miss);
          return ks.length ? '<tr><td><code>' + esc(t) + '</code></td><td>' + (sc.byType[t].pages || 0) + '</td><td class="small">' + esc(ks.map(function (k) { return k + ' ×' + miss[k]; }).join(' · ')) + '</td></tr>' : '';
        }).filter(Boolean).join('');
        return rows ? '<div class="sec"><div class="sb" style="padding:12px"><b>حقول Schema ناقصة</b><table class="tbl">' +
          '<tr><th>النوع</th><th>صفحات</th><th>ناقص</th></tr>' + rows + '</table></div></div>' : '';
      })() +
      ((t.titles || []).length ? '<div class="sec"><div class="sb" style="padding:12px"><b>عناوين مكررة</b><table class="tbl">' +
        t.titles.map(function (g) { return '<tr><td>' + esc(g.title) + '</td><td>' + g.count + '</td><td class="small" dir="ltr">' + g.urls.map(esc).join('<br>') + '</td></tr>'; }).join('') +
        '</table></div></div>' : '') +
      ((t.orphans || []).length ? '<div class="sec"><div class="sb" style="padding:12px"><b>أمثلة صفحات يتيمة</b><div class="small" dir="ltr" style="text-align:left">' +
        t.orphans.map(esc).join('<br>') + '</div></div></div>' : '');
    $('cRun').onclick = function () {
      $('cRun').disabled = true; $('cRun').textContent = 'جارٍ الفحص…';
      get(API + 'cross?run=1').then(function (r) { renderCross(r); toast('انتهى الفحص'); }).catch(function (e) { toast(e.message); $('cRun').disabled = false; });
    };
  }

  /* Card 6: internal-link suggestions from the server's page index. */
  function loadLinks() {
    var b = $('linkBox'); if (!b) return;
    get(API + 'link-suggest?path=' + encodeURIComponent(PATH)).then(function (r) {
      var s = (r && r.suggestions) || [];
      if (!s.length) { b.innerHTML = '<div class="small">لا اقتراحات — الوصف قصير أو لا تشابه مع صفحات أخرى.</div>'; return; }
      b.innerHTML = '<div class="small" style="margin-bottom:6px">«إدراج» يضيف الرابط في نهاية الوصف. الاقتراحات من نفس القسم.</div>' +
        s.map(function (x) {
          return '<div class="row" style="gap:6px;align-items:center;margin:4px 0">' +
            '<button class="btn sm" data-iu="' + esc(x.url) + '" data-ia="' + esc(x.anchor) + '">إدراج</button>' +
            '<span class="small" style="flex:1;text-align:right">' + esc(x.title) + ' <code dir="ltr">' + esc(x.url) + '</code></span></div>';
        }).join('');
      b.querySelectorAll('[data-iu]').forEach(function (btn) {
        btn.onclick = function () { insertAboutLink(this.getAttribute('data-iu'), this.getAttribute('data-ia')); };
      });
    }).catch(function () { b.innerHTML = '<div class="small">تعذّر تحميل الاقتراحات.</div>'; });
  }

  function insertAboutLink(url, anchor) {
    var n = aboutNode(); if (!n) return toast('لا يوجد وصف لربطه');
    n.insertAdjacentHTML('beforeend', ' <a href="' + esc(url) + '">' + esc(anchor) + '</a>');
    syncAbout(); S.dirty = true; markDirty(); analyzeSoon();
    toast('أُضيف رابط داخلي');
  }

  function renderSettings() {
    get(API + 'site').then(function (st) {
      S.site = st;
      $('body').innerHTML = '<h1 class="wph">إعدادات الموقع</h1><div class="sec" style="max-width:560px;padding:6px 18px 18px"><p class="small">تُستخدم في معاينة جوجل وقوالب العناوين ومخطط JSON-LD.</p>' +
        '<label class="l">رابط الموقع (مطلوب للـ JSON-LD)</label><input id="sUrl" dir="ltr" value="' + esc(st.url) + '" placeholder="https://example.com">' +
        '<label class="l">اسم الموقع</label><input id="sName" value="' + esc(st.name) + '">' +
        '<div class="row"><div><label class="l">الفاصل</label><input id="sSep" value="' + esc(st.sep) + '"></div><div><label class="l">الجهة</label><select id="sOrg"><option' + (st.orgType !== 'Person' ? ' selected' : '') + '>Organization</option><option' + (st.orgType === 'Person' ? ' selected' : '') + '>Person</option></select></div></div>' +
        '<label class="l">الشعار</label><div class="row"><input id="sLogo" dir="ltr" value="' + esc(st.logo) + '"><button class="btn fx" id="sLogoUp">رفع</button></div>' +
        '<label class="l">حسابات التواصل (رابط في كل سطر)</label><textarea id="sSame" dir="ltr">' + esc((st.sameAs || []).join('\n')) + '</textarea>' +
        '<div style="margin-top:12px"><button class="btn pri" id="sSave">حفظ</button></div></div>';
      $('sLogoUp').onclick = function () { pickImage(function (u) { $('sLogo').value = u; }); };
      $('sSave').onclick = function () {
        post('site', { url: $('sUrl').value.trim(), name: $('sName').value.trim(), sep: $('sSep').value.trim() || '|', orgType: $('sOrg').value, logo: $('sLogo').value.trim(), sameAs: $('sSame').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean) })
          .then(function (r) { S.site = r; toast(r.url ? 'حُفظت الإعدادات' : 'تنبيه: رابط الموقع غير صالح فلم يُحفظ'); }).catch(function (e) { toast(e.message); });
      };
    });
  }

  /* ============================ router ============================ */
  var lastHash = '';
  function route() {
    var h = location.hash || '#/pages';
    if (S.screen === 'edit' && S.dirty && h !== lastHash && !confirm('لديك تغييرات غير محفوظة. تتجاهلها وتغادر؟')) { history.replaceState(null, '', lastHash); return; }
    lastHash = h; S.dirty = false;
    var m = h.match(/^#\/(\w+)(?:\/(.*))?$/) || [];
    var name = m[1] || 'pages';
    S.screen = ({ edit: 'edit', authors: 'authors', bulk: 'bulk', media: 'media', factories: 'factories', products: 'products', projects: 'projects', settings: 'settings', redirects: 'redirects', cross: 'cross' })[name] || 'pages';
    root.querySelectorAll('#menu [data-r]').forEach(function (a) { a.classList.toggle('on', a.dataset.r === (S.screen === 'edit' ? 'pages' : S.screen)); });
    window.scrollTo(0, 0);
    if (S.screen === 'edit') {
      var p = decodeURIComponent(m[2] || '/');
      if (p.charAt(0) !== '/') p = '/' + p;   // #/edit/factories/x/ → /factories/x/
      return renderEdit(p);
    }
    if (S.screen === 'authors') return get(API + 'authors').then(function (r) { S.authors = r.authors || []; renderAuthors(); });
    if (S.screen === 'media') return loadMedia().then(renderMedia);
    if (S.screen === 'factories') return get(API + 'factories').then(function (r) { S.fac = r; renderFactories(); });
    if (S.screen === 'products') return get(API + 'products').then(function (r) { listState('products').data = r; renderProductList(); });
    if (S.screen === 'projects') return get(API + 'projects').then(function (r) { listState('projects').data = r; renderProjectList(); });
    if (S.screen === 'bulk') return get(API + 'authors').then(function (r) { S.authors = r.authors || []; return get(API + 'site'); }).then(function (st) { S.site = st; renderBulk(); });
    if (S.screen === 'redirects') return get(API + 'redirects').then(renderRedirects);
    if (S.screen === 'cross') return Promise.all([get(API + 'cross'), get(API + 'schema'), get(API + 'title-width'), get(API + 'gsc'), get(API + 'psi'), get(API + 'crawl')])
      .then(function (a) { S.schema = a[1]; S.tw = a[2]; S.gsc = a[3]; S.psi = a[4]; S.crawl = a[5]; renderCross(a[0]); });
    if (S.screen === 'settings') return renderSettings();
    renderPages();
  }
  window.addEventListener('hashchange', route);
  try { var _lg = document.querySelector('#menu .logo'); if (_lg) _lg.insertAdjacentHTML('beforeend', ' <span class="small" style="opacity:.55" title="نسخة الواجهة">v28</span>'); } catch (e) { /* ignore */ }
  window.addEventListener('resize', function () { if (S.screen === 'edit') fitFrame(); });
  window.addEventListener('beforeunload', function (e) { if (S.screen === 'edit' && S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  route();
})();
