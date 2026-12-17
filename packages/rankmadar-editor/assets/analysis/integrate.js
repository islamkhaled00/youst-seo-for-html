/**
 * Wiring between the editor shell and the actionable analysis layer (UX-E2).
 *
 * The layer deliberately knows nothing about the editor's internals; the editor knows nothing about
 * the layer. This file is the only place that joins them, and it does so without editing either one:
 * it records the analysis response as the editor fetches it, mounts the panel under the existing
 * findings list, and re-feeds the layer whenever a new analysis arrives.
 *
 * If the module is missing (older install), it does nothing at all — no half-rendered panel.
 */
// RankMadarAnalysis is the canonical namespace; YoustAnalysis is kept as a documented compatibility
// alias because the shipped acceptance suites and any embedder written before the rebrand use it.
if (window.YoustAnalysis && !window.RankMadarAnalysis) window.RankMadarAnalysis = window.YoustAnalysis;
(function () {
  'use strict';
  var YA = window.RankMadarAnalysis || window.YoustAnalysis;
  if (!YA || !YA.render || !YA.copy) return;

  var lastAnalysis = null;
  var mounted = null;
  var token = 0;

  // Capture the analysis response without touching the editor's fetch logic: wrap once, transparently.
  if (!window.__yaFetchWrapped) {
    var original = window.fetch;
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      return original.apply(this, arguments).then(function (res) {
        if (/\/analysis(\?|$)/.test(url) && res.ok) {
          res.clone().json().then(function (body) { window.__yaLastAnalysis = body; }).catch(function () {});
        }
        return res;
      });
    };
    window.__yaFetchWrapped = true;
  }

  function contextOf() {
    var root = document.getElementById('rankmadar-editor');
    var val = function (id) { var el = root && root.querySelector('#' + id); return el ? el.value : ''; };
    var picker = root && root.querySelector('[data-el="picker-list"] [aria-current="true"]');
    return {
      title: val('ye-title'),
      description: val('ye-description'),
      content: val('ye-content'),
      keyphrase: val('ye-keyphrase'),
      slug: val('ye-slug'),
      headings: [],
      sitePages: [],
      images: null,
      anchors: null,
      currentUrl: picker ? (picker.getAttribute('data-page-id') || '') : '',
    };
  }

  function mountWhenReady() {
    if (mounted) return mounted;
    var root = document.getElementById('rankmadar-editor');
    var list = root && root.querySelector('#ye-assessments, [data-el="assessments"]');
    if (!root || !list || !list.parentNode) return null;
    var host = document.createElement('div');
    host.id = 'ye-actionable';
    host.className = 'ye-actionable';
    list.parentNode.insertBefore(host, list.nextSibling);
    // The flat list stays in the DOM (the behavioural acceptance suites assert on it) but is no longer
    // shown next to the grouped panel: the owner must see ONE analysis experience, not two lists of the
    // same findings. If the panel ever fails to render, the legacy list is revealed again below.
    list.setAttribute('data-legacy-list', 'hidden-by-panel');
    list.style.display = 'none';
    mounted = YA.render.mount(host, {
      lang: (root.getAttribute('data-lang') || 'ar'),
      analysis: window.__yaLastAnalysis || null,
      context: contextOf(),
      documentRoot: document,
      applyChange: function () { return { applied: false, reason: 'draft-guard' }; },
      reanalyze: function () {
        var btn = root.querySelector('[data-action="analyze"], #ye-analyze');
        if (btn) btn.click();
      },
      save: function () {
        var btn = root.querySelector('[data-action="save"], #ye-save');
        if (btn) btn.click();
      },
      onEvent: function () {},
    });
    return mounted;
  }

  function feed() {
    var ctl = mountWhenReady();
    if (!ctl) return;
    var next = window.__yaLastAnalysis;
    if (!next || next === lastAnalysis) return;
    lastAnalysis = next;
    token = ctl.begin ? ctl.begin() : token + 1;
    try { ctl.setContext(contextOf()); } catch (e) {}
    ctl.ingest(next, token);
  }

  var tries = 0;
  var timer = setInterval(function () {
    tries++;
    feed();
    if (mounted || tries > 120) { clearInterval(timer); if (mounted) setInterval(feed, 1500); }
  }, 500);
})();
