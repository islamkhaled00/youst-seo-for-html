/* RankMadar SEO launcher — the only thing injected into site pages.
 * A small bar (like the WordPress admin bar) with this page's SEO / readability lights and an "Edit" link.
 * The editor and the SEO box live in /__rankmadar/admin (a real page, not a side panel). */
(function () {
  'use strict';
  if (window.__rankmadarLauncher || window.top !== window) return;
  window.__rankmadarLauncher = true;
  var path = location.pathname;
  var editUrl = '/__rankmadar/admin#/edit/' + encodeURIComponent(path);
  var host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;bottom:16px;left:16px;z-index:2147483647';
  var root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<style>a{display:flex;gap:8px;align-items:center;background:#1d2327;color:#fff;text-decoration:none;border-radius:22px;padding:8px 14px;font:13px/1 system-ui,Segoe UI,Tahoma,sans-serif;box-shadow:0 3px 12px rgba(0,0,0,.35)}' +
    'b{color:#e9a3cc}i{width:10px;height:10px;border-radius:50%;background:#8c8f94;display:inline-block}</style>' +
    '<a href="' + editUrl + '" title="RankMadar SEO"><b>Y</b> تحرير الصفحة <i id="s"></i><i id="r"></i></a>';
  document.documentElement.appendChild(host);

  var color = { good: '#7ad03a', ok: '#ee7c1b', bad: '#dc3232' };
  var light = function (n) { return n >= 75 ? 'good' : n >= 50 ? 'ok' : 'bad'; };
  function paint() {
    if (!window.Youst) return;
    Promise.all([
      fetch('/__rankmadar/api/page-scan?path=' + encodeURIComponent(path), { cache: 'no-store' }).then(function (r) { return r.json(); }),
      fetch('/__rankmadar/api/seo-meta-all', { cache: 'no-store' }).then(function (r) { return r.json(); })
    ]).then(function (a) {
      var html = a[0].html; if (!html) return;
      var meta = a[1][path] || {};
      var doc = new DOMParser().parseFromString(html, 'text/html');
      var d = doc.querySelector('meta[name="description"]');
      var km = doc.querySelector('meta[name="keywords"]');
      var metaKw = km && km.content ? km.content.split(/[,،]/)[0].trim() : '';
      var res = window.Youst.analyze(html, {
        keyword: meta.keyphrase || metaKw, synonyms: meta.synonyms || '', relatedKeyphrases: meta.related || [],
        title: doc.title || '', description: d ? d.content : '', slug: path.replace(/^\/|\/$/g, ''),
        permalink: location.origin + path, locale: (doc.documentElement.lang || 'ar').split('-')[0]
      }, { premium: true });
      root.getElementById('s').style.background = color[light(res.scores.seo)];
      root.getElementById('r').style.background = color[light(res.scores.readability)];
    }).catch(function () { /* the bar still works without lights */ });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paint); else paint();
})();
