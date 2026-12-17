/**
 * UX-E2 — the actionable analysis layer: grouping, per-finding context and evidence, jump-to,
 * deterministic suggested fixes and the stale-response guard.
 *
 * This file is deliberately self-contained (classic script, no imports) because the editor shell
 * loads plain files: `copy.js` → `recommend.js` → `render.js`, in that order, and this module reads
 * the other two off `globalThis.YoustAnalysis`. In Node the test wraps each file, so the same code
 * runs uncompiled in both places.
 *
 * The editor owns `editor.js`; this module owns nothing but its own subtree. It renders into a
 * container the editor hands it, emits events for the four editor actions, and never writes to the
 * draft itself — `apply` hands the proposed value to `opts.applyChange` (and to a `ya:apply`
 * event), and the editor decides what a draft change means.
 *
 * What it will not do: invent a score (`unavailable` and `not_applicable` render as states, never as
 * 0), invent page text, invent a URL, or claim a fix exists when the response carries no inventory
 * to compute one from.
 */
(function (global) {
  'use strict';

  var NS = global && global.YoustAnalysis ? global.YoustAnalysis : null;
  var COPY = (typeof module !== 'undefined' && module.exports) ? require('./copy.js') : (NS && NS.copy);
  var RECOMMEND = (typeof module !== 'undefined' && module.exports) ? require('./recommend.js') : (NS && NS.recommend);
  if (!COPY || !RECOMMEND) throw new Error('youst analysis: copy.js and recommend.js must load before render.js');

  var t = COPY.copy;
  var stateLabel = COPY.stateLabel;
  var catalog = COPY.catalog;

  var FIELD_SELECTOR = { title: '#ye-title', description: '#ye-description', slug: '#ye-slug', content: '#ye-content', keyphrase: '#ye-keyphrase' };
  var FIELD_LABEL = { title: 'locTitle', description: 'locDescription', slug: 'locSlug', content: 'locContentPlain', keyphrase: 'contentLabel' };

  /* ------------------------------------------------------------------ small helpers */

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function slugOf(id) {
    return 'ya-f-' + String(id).replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  }

  function numberOrNull(v) { return typeof v === 'number' && isFinite(v) ? v : null; }

  /** Accept the route's body directly, or a `{data: …}` envelope: both are the same analysis. */
  function analysisOf(a) {
    if (!a || typeof a !== 'object') return null;
    if (a.checks || a.contentAssessments || a.scores || a.distribution) return a;
    if (a.data && typeof a.data === 'object' && (a.data.checks || a.data.contentAssessments || a.data.scores)) return a.data;
    return null;
  }

  /* ------------------------------------------------------------------ rows → groups */

  /** Which group a row belongs to. State wins over rating: `needs_site` is never an "improvement". */
  function groupOf(row) {
    var s = row.state;
    if (s === 'needs_site' || s === 'unsupported' || s === 'unavailable') return 'needs_info';
    if (s === 'not_applicable') return 'not_applicable';
    if (s === 'good' || s === 'even') return 'good';
    if (s === 'bad' || s === 'missing' || s === 'overused' || s === 'duplicate') return 'problems';
    if (s === 'ok' || s === 'uneven' || s === 'concentrated') return 'improvements';
    if (!s) {
      if (row.rating === 'bad') return 'problems';
      if (row.rating === 'good') return 'good';
      if (row.rating === 'unavailable') return 'needs_info';
      if (row.rating === 'ok') return 'improvements';
    }
    return 'needs_info';
  }

  function baseIdOf(id) {
    var s = String(id || '');
    if (s.indexOf('keyphrase:') === 0) return 'keyphrase';
    return s;
  }

  /** Every row the response carries, one per assessment id, with state and detail joined in. */
  function rowsOf(a) {
    var rows = [], seen = Object.create(null);
    var contentById = Object.create(null);
    (a.contentAssessments || []).forEach(function (c) { if (c && c.id) contentById[c.id] = c; });
    var kpById = Object.create(null);
    (a.keyphrases || []).forEach(function (k) { if (k && k.phrase) kpById['keyphrase:' + k.phrase] = k; });

    function add(row) {
      if (!row || !row.id || seen[row.id]) return;
      seen[row.id] = true;
      rows.push(row);
    }

    function fromCheck(c, scope) {
      var c2 = contentById[c.id] || null;
      var kp = kpById[c.id] || null;
      var state = (c2 && c2.state) || (kp && kp.state) || c.state || null;
      return {
        id: c.id,
        baseId: baseIdOf(c.id),
        scope: c.id === 'readability' ? 'readability' : scope,
        state: state,
        rating: c.rating || null,
        score: numberOrNull(c.score),
        hasScore: c.hasScore !== false && numberOrNull(c.score) != null,
        source: c.source || (c2 && c2.engine) || null,
        text: String(c.text || (c2 && c2.recommendation) || ''),
        detail: String((c2 && c2.detail) || c.detail || ''),
        keyphrase: kp ? kp.phrase : null,
        keyphraseRow: kp,
        distribution: null,
      };
    }

    ((a.checks && a.checks.seo) || []).forEach(function (c) { add(fromCheck(c, 'seo')); });
    ((a.checks && a.checks.readability) || []).forEach(function (c) { add(fromCheck(c, 'readability')); });

    if (a.distribution) {
      var d = a.distribution;
      var applicable = d.applicable !== false;
      add({
        id: 'keyphraseDistribution',
        baseId: 'keyphraseDistribution',
        scope: 'seo',
        state: applicable ? (d.state === 'even' ? 'even' : d.state) : 'not_applicable',
        rating: applicable ? (d.state === 'even' ? 'good' : 'ok') : 'unavailable',
        score: applicable ? numberOrNull(d.score) : null,
        hasScore: applicable && numberOrNull(d.score) != null,
        source: d.engine || null,
        text: String(d.recommendation || ''),
        detail: '',
        keyphrase: null,
        keyphraseRow: null,
        distribution: d,
      });
    }

    Object.keys(contentById).forEach(function (id) {
      if (seen[id]) return;
      var c = contentById[id];
      add({
        id: id,
        baseId: baseIdOf(id),
        scope: id === 'readability' ? 'readability' : 'seo',
        state: c.state || null,
        rating: null,
        score: numberOrNull(c.score),
        hasScore: c.state !== 'needs_site' && c.state !== 'not_applicable' && numberOrNull(c.score) != null,
        source: c.engine || null,
        text: String(c.recommendation || ''),
        detail: String(c.detail || ''),
        keyphrase: null,
        keyphraseRow: null,
        distribution: null,
      });
    });

    (a.keyphrases || []).forEach(function (k) {
      var id = 'keyphrase:' + k.phrase;
      if (seen[id]) return;
      add({
        id: id, baseId: 'keyphrase', scope: 'seo', state: k.state || null, rating: null,
        score: numberOrNull(k.score), hasScore: numberOrNull(k.score) != null, source: 'rust-wasm',
        text: String(k.recommendation || ''), detail: '', keyphrase: k.phrase, keyphraseRow: k, distribution: null,
      });
    });

    return rows;
  }

  /* ------------------------------------------------------------------ evidence */

  function unitKeyOf(text) {
    var key = String(text || '').trim().toLowerCase();
    return COPY.UNITS[key] || null;
  }

  /**
   * Parse the engine's `detail` string ("120 chars · 864 px · kp=1") into labelled facts. A fragment
   * this module does not recognise is shown verbatim instead of being dropped or reworded.
   */
  function parseDetail(detail) {
    var s = String(detail || '').trim();
    if (!s) return [];
    var out = [];
    s.split('\u00b7').forEach(function (fragment) {
      var f = fragment.trim();
      if (!f) return;
      var m;
      if ((m = /^kp=([01])$/.exec(f))) {
        out.push({ kind: 'unit', labelKey: 'uKp', valueKey: m[1] === '1' ? 'present' : 'absent', value: m[1] });
        return;
      }
      if ((m = /^avg\s+([\d.]+)\s+words$/i.exec(f))) {
        out.push({ kind: 'unit', labelKey: 'uAvgWords', value: m[1] });
        return;
      }
      if ((m = /^([\d.]+)%\s+complex words$/i.exec(f))) {
        out.push({ kind: 'unit', labelKey: 'uComplex', value: m[1] });
        return;
      }
      if ((m = /^(\d+)\s+(.+)$/.exec(f))) {
        var key = unitKeyOf(m[2]);
        if (key) out.push({ kind: 'unit', labelKey: key, value: m[1] });
        else out.push({ kind: 'raw', text: f });
        return;
      }
      out.push({ kind: 'raw', text: f });
    });
    return out;
  }

  function evidenceOf(row, lang) {
    var items = [];
    parseDetail(row.detail).forEach(function (e) {
      if (e.kind === 'unit') items.push({ label: t(lang, e.labelKey), value: e.valueKey ? t(lang, e.valueKey) : e.value });
      else if (/^\d+$/.test(e.text) && (row.baseId === 'title' || row.baseId === 'description')) {
        // `content.rs` reports a missing title/description as its character count, `detail: "0"`.
        items.push({ label: t(lang, 'uChars'), value: e.text });
      } else items.push({ label: '', value: e.text, raw: true });
    });
    if (row.keyphraseRow) {
      var kp = row.keyphraseRow;
      [['rowTitle', kp.inTitle], ['rowDescription', kp.inDescription], ['contentLabel', kp.inIntroduction],
        ['placeHeadings', kp.inHeadings], ['rowSlug', kp.inSlug], ['nameImages', kp.inAlt]].forEach(function (pair) {
          items.push({ label: t(lang, pair[0]), value: t(lang, pair[1] ? 'present' : 'absent') });
        });
    }
    if (row.distribution) {
      var d = row.distribution;
      items.push({ label: t(lang, 'uRegions'), value: (d.regionsWithHit || 0) + '/' + (d.regionsTotal || 0) });
      items.push({ label: t(lang, 'uHits'), value: String(d.hits || 0) });
      if (d.words) items.push({ label: t(lang, 'uWords'), value: String(d.words) });
    }
    return items;
  }

  /* ------------------------------------------------------------------ location */

  function locate(content, needle) {
    var src = String(content || '');
    var probe = String(needle == null ? '' : needle);
    if (!probe) return null;
    var idx = src.indexOf(probe);
    if (idx < 0) return null;
    var before = src.slice(0, idx);
    return {
      start: idx,
      end: idx + probe.length,
      line: before.split('\n').length,
      paragraph: 1 + (before.match(/<\/p\s*>|\n\s*\n/gi) || []).length,
    };
  }

  function fieldLocation(field, lang, line, paragraph) {
    var label;
    if (field === 'content') {
      label = line
        ? t(lang, 'locContent', { line: line, paragraph: paragraph || 1 })
        : t(lang, 'locContentPlain', { paragraph: paragraph || 1 });
    } else {
      label = t(lang, FIELD_LABEL[field] || 'contentLabel');
    }
    return { kind: field === 'content' ? 'content' : 'field', field: field, selector: FIELD_SELECTOR[field] || null, label: label, line: line || null, paragraph: paragraph || null };
  }

  /**
   * Where on this page the engine's sentence is about. Every branch either names a real place in
   * the draft (a field, a line, a heading, an image) or returns `null`, which the view states.
   */
  function locationOf(row, ctx, lang) {
    var content = String(ctx.content || '');
    var base = row.baseId;
    if (base === 'title') return fieldLocation('title', lang);
    if (base === 'description') return fieldLocation('description', lang);
    if (base === 'slug') return fieldLocation('slug', lang);
    if (base === 'siteWideChecks') return null;
    if (base === 'images') {
      if (Array.isArray(ctx.images)) {
        var idx = -1;
        ctx.images.forEach(function (img, i) {
          if (idx < 0 && !String(img && img.alt || '').trim()) idx = i;
        });
        if (idx >= 0) {
          var img = ctx.images[idx] || {};
          // `altSelector` is the host's alt control for that image, when it has one: the jump
          // selects the image and then focuses the field the author has to type in.
          return { kind: 'image', index: idx, selector: img.selector || null, altSelector: img.altSelector || null, label: t(lang, 'locImage', { n: idx + 1 }) };
        }
      }
      return null;
    }
    if (base === 'h1') {
      var h1s = RECOMMEND.blocks(content).filter(function (b) { return b.kind === 'heading' && b.level === 1; });
      // Missing: the H1 belongs at the top of the content. Several: point at the second one.
      var at = h1s.length > 1 ? locate(content, h1s[1].raw.trim()) : null;
      if (at) return fieldLocation('content', lang, at.line, at.paragraph);
      return fieldLocation('content', lang, 1, 1);
    }
    if (base === 'emptyHeadings') {
      var blocks = RECOMMEND.blocks(content);
      var empty = blocks.filter(function (b) { return b.kind === 'heading' && !b.text.trim(); })[0];
      if (empty) {
        var at = locate(content, empty.raw.trim());
        if (at) return fieldLocation('content', lang, at.line, at.paragraph);
      }
      return fieldLocation('content', lang);
    }
    if (base === 'readability') {
      var longest = null;
      RECOMMEND.blocks(content).filter(function (b) { return b.kind === 'para'; }).forEach(function (b) {
        RECOMMEND.sentences(b.text).forEach(function (s) {
          var n = s.split(/\s+/).filter(Boolean).length;
          if (!longest || n > longest.n) longest = { text: s, n: n };
        });
      });
      var hit = longest ? locate(content, longest.text.slice(0, 40)) : null;
      if (hit) return fieldLocation('content', lang, hit.line, hit.paragraph);
      return fieldLocation('content', lang);
    }
    if (base === 'keyphraseDistribution') {
      var phrase = String(ctx.keyphrase || '').trim();
      var lacking = null;
      if (phrase) {
        RECOMMEND.sections(content).forEach(function (s) {
          if (lacking) return;
          if (RECOMMEND.countPhrase((s.heading || '') + ' ' + s.text, phrase) === 0) lacking = s;
        });
      }
      if (lacking) {
        var lh = locate(content, lacking.heading || lacking.text.slice(0, 30));
        if (lh) {
          if (lacking.heading) {
            return {
              kind: 'content', field: 'content', selector: FIELD_SELECTOR.content, line: lh.line, paragraph: lh.paragraph,
              heading: lacking.heading, label: t(lang, 'locHeading', { heading: lacking.heading, line: lh.line }),
            };
          }
          return fieldLocation('content', lang, lh.line, lh.paragraph);
        }
      }
      return fieldLocation('content', lang);
    }
    // contentLength, keyphrase rows, links: the content as a whole
    return fieldLocation('content', lang);
  }

  /* ------------------------------------------------------------------ model */

  function sortRows(list) {
    return list.slice().sort(function (a, b) {
      var sa = COPY.STATE_SEVERITY[a.state] == null ? 9 : COPY.STATE_SEVERITY[a.state];
      var sb = COPY.STATE_SEVERITY[b.state] == null ? 9 : COPY.STATE_SEVERITY[b.state];
      if (sa !== sb) return sa - sb;
      var oa = COPY.ID_ORDER.indexOf(a.baseId);
      var ob = COPY.ID_ORDER.indexOf(b.baseId);
      if (oa !== ob) return (oa < 0 ? 99 : oa) - (ob < 0 ? 99 : ob);
      return String(a.id).localeCompare(String(b.id));
    });
  }

  /**
   * The whole renderable model. Pure: same analysis + same context + same language → same model.
   * Counts are computed from the findings, never decreed.
   */
  function model(analysis, ctx) {
    var lang = (ctx && ctx.lang) === 'ar' ? 'ar' : 'en';
    var a = analysisOf(analysis);
    var out = {
      lang: lang,
      direction: lang === 'ar' ? 'rtl' : 'ltr',
      available: !!a,
      scopes: [],
      counts: { problems: 0, improvements: 0, good: 0, not_applicable: 0, needs_info: 0, total: 0 },
      findings: [],
      scores: { seo: null, readability: null },
      analysis: a,
    };
    if (!a) return out;

    var rows = rowsOf(a);
    var notCounted = Object.create(null);
    ['seo', 'readability'].forEach(function (k) {
      var s = a.scoring && a.scoring[k];
      if (s && Array.isArray(s.excluded)) s.excluded.forEach(function (x) { notCounted[String(x).split(':')[0]] = true; });
    });

    var build = function (scope) {
      var scopeRows = rows.filter(function (r) { return r.scope === scope; });
      var findings = scopeRows.map(function (row) {
        var group = groupOf(row);
        var cat = catalog(row.baseId) || { category: scope, nameKey: null, whyKey: null, fix: null };
        var fixCtx = Object.assign({}, ctx, { lang: lang, distribution: row.distribution || (ctx && ctx.distribution), keyphraseRow: row.keyphraseRow || null, keyphrase: row.keyphrase || (ctx && ctx.keyphrase) });
        var fix = null;
        try { fix = RECOMMEND.fixFor({ baseId: row.baseId, group: group, fixKind: cat.fix, row: row, id: row.id }, fixCtx); } catch (e) { fix = { kind: cat.fix, available: false, reason: { key: 'nothingToChange', params: {} }, target: { type: 'none' } }; }
        var location = locationOf(row, ctx || {}, lang);
        return {
          id: row.id,
          baseId: row.baseId,
          scope: scope,
          state: row.state,
          rating: row.rating,
          score: row.score,
          hasScore: row.hasScore,
          notCounted: !!notCounted[row.id.split(':')[0]],
          source: row.source,
          group: group,
          tone: (COPY.GROUPS.filter(function (g) { return g.key === group; })[0] || {}).tone || 'none',
          name: cat.nameKey ? t(lang, cat.nameKey, { phrase: row.keyphrase || '' }) : String(row.id),
          why: cat.whyKey ? t(lang, cat.whyKey) : '',
          result: row.text,
          evidence: evidenceOf(row, lang),
          location: location,
          fix: fix,
        };
      });
      // clarity: keep the arrays sorted deterministically, once, here
      var order = COPY.GROUPS.map(function (g) { return g.key; });
      var problems = findings.filter(function (f) { return f.group === 'problems'; }).length;
      var improve = findings.filter(function (f) { return f.group === 'improvements'; }).length;
      var quiet = problems === 0 && improve === 0;
      var groups = order.map(function (key) {
        var def = COPY.GROUPS.filter(function (g) { return g.key === key; })[0];
        var list = sortRows(findings.filter(function (f) { return f.group === key; }));
        return {
          key: key,
          tone: def.tone,
          label: t(lang, def.labelKey),
          hint: t(lang, def.hintKey),
          count: list.length,
          collapsed: def.collapsed && !quiet,
          defaultExpanded: !(def.collapsed && !quiet),
          findings: list,
        };
      });
      var counts = { problems: 0, improvements: 0, good: 0, not_applicable: 0, needs_info: 0, total: findings.length };
      order.forEach(function (key) { counts[key] = groups.filter(function (g) { return g.key === key; })[0].count; });
      var scoreIn = a.scores && a.scores[scope] ? a.scores[scope] : null;
      var scoreValue = scoreIn ? numberOrNull(scoreIn.score) : null;
      var scoreState = scoreIn ? (scoreIn.state || null) : null;
      var score = {
        scope: scope,
        label: t(lang, scope === 'readability' ? 'scoreReadability' : 'scoreSeo'),
        value: scoreValue,
        // A null score is unavailable, not zero: the engine said nothing, so the view says "—".
        available: scoreValue != null && scoreState !== 'unavailable',
        state: scoreState,
        rating: scoreIn ? scoreIn.rating : null,
        source: scoreIn ? scoreIn.source : null,
      };
      var scopeCounts = { problems: counts.problems, improvements: counts.improvements, good: counts.good, not_applicable: counts.not_applicable, needs_info: counts.needs_info, total: counts.total };
      out.counts.problems += counts.problems;
      out.counts.improvements += counts.improvements;
      out.counts.good += counts.good;
      out.counts.not_applicable += counts.not_applicable;
      out.counts.needs_info += counts.needs_info;
      out.counts.total += counts.total;
      out.scores[scope] = score;
      findings.forEach(function (f) { out.findings.push(f); });
      return { key: scope, label: t(lang, scope === 'readability' ? 'scopeReadability' : 'scopeSeo'), hint: t(lang, scope === 'readability' ? 'scopeReadabilityHint' : 'scopeSeoHint'), score: score, groups: groups, counts: scopeCounts };
    };

    out.scopes = [build('seo'), build('readability')];
    return out;
  }

  /* ------------------------------------------------------------------ view */

  function pill(finding, lang) {
    return '<span class="ya-pill" data-tone="' + esc(finding.tone) + '">' + esc(stateLabel(lang, finding.state)) + '</span>';
  }

  function countChip(key, label, n, tone) {
    return '<span class="ya-chip" data-ya-chip="' + esc(key) + '" data-tone="' + esc(tone) + '" data-count="' + esc(n) + '">'
      + '<span class="ya-chip-dot" data-tone="' + esc(tone) + '" aria-hidden="true"></span>'
      + '<span class="ya-chip-label">' + esc(label) + '</span>'
      + '<b class="ya-chip-n">' + esc(n) + '</b></span>';
  }

  function scoreBlock(score, lang) {
    var value = score.available ? String(Math.round(score.value)) : '\u2014';
    var stateText = score.available ? stateLabel(lang, score.rating || 'stateOk') : t(lang, 'scoreUnavailable');
    return '<div class="ya-score" data-ya-score="' + esc(score.scope) + '" data-available="' + (score.available ? '1' : '0') + '" data-tone="' + esc(score.available ? (score.rating || 'ok') : 'none') + '">'
      + '<span class="ya-score-n">' + esc(value) + '</span>'
      + '<span class="ya-score-l">' + esc(score.label) + '</span>'
      + '<span class="ya-score-s">' + esc(stateText) + '</span>'
      + (score.source ? '<span class="ya-score-src">' + esc(t(lang, 'scoreBy', { source: score.source })) + '</span>' : '')
      + '</div>';
  }

  function evidenceHtml(finding, lang) {
    if (!finding.evidence.length) {
      return '<p class="ya-f-none" data-ya="no-evidence">' + esc(t(lang, 'detectedNone')) + '</p>';
    }
    return '<ul class="ya-ev">' + finding.evidence.map(function (e) {
      return '<li>' + (e.raw ? '' : '<span class="ya-ev-l">' + esc(e.label) + '</span> ') + '<b class="ya-ev-v">' + esc(e.value) + '</b></li>';
    }).join('') + '</ul>';
  }

  function paramsOf(step, lang) {
    var params = {};
    Object.keys(step.params || {}).forEach(function (k) {
      var v = step.params[k];
      // A `…Key` parameter names another copy entry, resolved here so recommend.js stays language-free.
      params[k] = (k.slice(-3) === 'Key' && typeof v === 'string') ? t(lang, v) : v;
    });
    return params;
  }

  function stepsHtml(fix, lang) {
    if (!fix) return '';
    var items = [];
    (fix.steps || []).forEach(function (step) { items.push(t(lang, step.key, paramsOf(step, lang))); });
    if (fix.links && fix.links.length) {
      items.push('<span class="ya-links">' + fix.links.map(function (l) {
        return '<a class="ya-link" href="' + esc(l.url || '#') + '" data-ya-link>' + esc(l.url || l.id) + (l.title ? ' \u2014 ' + esc(l.title) : '') + '</a>';
      }).join(' ') + '</span>');
    }
    if (fix.facts && fix.facts.length) {
      var facts = fix.facts.map(function (f) { return t(lang, f.key, paramsOf(f, lang)); });
      items.push('<span class="ya-facts">' + facts.join(' \u00b7 ') + '</span>');
    }
    if (!items.length) return '';
    return '<ul class="ya-steps">' + items.map(function (i) {
      return (String(i).charAt(0) === '<') ? '<li class="ya-step-raw">' + i + '</li>' : '<li>' + esc(i) + '</li>';
    }).join('') + '</ul>';
  }

  function fixHtml(finding, lang, opts) {
    var fix = finding.fix;
    var head = '<div class="ya-fix-head"><span class="ya-fix-title">' + esc(t(lang, 'fix')) + '</span>'
      + (fix && fix.kind ? '<span class="ya-fix-kind">' + esc(t(lang, 'fix' + fix.kind.charAt(0).toUpperCase() + fix.kind.slice(1))) + '</span>' : '')
      + '</div>';
    if (!fix) {
      return '<div class="ya-fix" data-ya-fix-state="none">' + head
        + '<p class="ya-f-none">' + esc(finding.group === 'good' ? t(lang, 'nothingToChange') : t(lang, 'fixNone')) + '</p></div>';
    }
    if (!fix.available) {
      var reason = fix.reason ? t(lang, fix.reason.key, paramsOf(fix.reason, lang)) : t(lang, 'fixNone');
      return '<div class="ya-fix" data-ya-fix-state="unavailable" data-ya-fix-kind="' + esc(fix.kind) + '">' + head
        + '<p class="ya-f-none" data-ya="fix-none">' + esc(reason) + '</p>'
        + stepsHtml(fix, lang)
        + '<p class="ya-f-hint">' + esc(t(lang, 'producedBy')) + '</p>'
        + '</div>';
    }
    var previewOpen = opts && opts.previewId === finding.id;
    return '<div class="ya-fix" data-ya-fix-state="available" data-ya-fix-kind="' + esc(fix.kind) + '">' + head
      + '<pre class="ya-fix-value" data-ya="fix-value" dir="auto">' + esc(fix.value) + '</pre>'
      + stepsHtml(fix, lang)
      + '<div class="ya-fix-actions">'
      + '<button type="button" class="ya-btn" data-ya-action="preview" data-ya-id="' + esc(finding.id) + '">' + esc(t(lang, 'previewChange')) + '</button>'
      + '<button type="button" class="ya-btn ya-btn-go" data-ya-action="apply" data-ya-id="' + esc(finding.id) + '">' + esc(t(lang, 'applyChange')) + '</button>'
      + '</div>'
      + '<p class="ya-f-hint">' + esc(t(lang, 'producedBy')) + '</p>'
      + (previewOpen
        ? '<div class="ya-preview" data-ya-preview="' + esc(finding.id) + '">'
        + '<p class="ya-preview-note">' + esc(t(lang, 'previewing')) + '</p>'
        + '<pre class="ya-preview-value" dir="auto">' + esc(fix.value) + '</pre></div>'
        : '')
      + '</div>';
  }

  function findingHtml(finding, lang, opts) {
    var id = slugOf(finding.id);
    var jumpable = !!finding.location;
    return '<li class="ya-finding" id="' + esc(id) + '" data-ya-finding="' + esc(finding.id) + '"'
      + ' data-ya-base="' + esc(finding.baseId) + '" data-ya-state="' + esc(finding.state) + '"'
      // `data-ya-member`, not `data-ya-group`: the group <section> owns that attribute, and one
      // attribute must not name two different things.
      + ' data-ya-member="' + esc(finding.group) + '" data-ya-tone="' + esc(finding.tone) + '"'
      + (finding.fix && finding.fix.kind ? ' data-ya-fix="' + esc(finding.fix.kind) + '"' : '') + '>'
      + '<div class="ya-f-head">'
      + pill(finding, lang)
      + '<strong class="ya-f-name">' + esc(finding.name) + '</strong>'
      + '<code class="ya-f-id" data-ya="assessment-id">' + esc(finding.id) + '</code>'
      + (finding.source ? '<span class="ya-f-src">' + esc(finding.source) + '</span>' : '')
      + (!finding.hasScore && finding.score != null ? '<span class="ya-f-nc">' + esc(t(lang, 'scoreNotCounted')) + '</span>' : '')
      + '<span class="ya-grow"></span>'
      + (jumpable
        ? '<button type="button" class="ya-btn ya-btn-quiet" data-ya-action="jump" data-ya-id="' + esc(finding.id) + '">' + esc(t(lang, 'jumpTo')) + '</button>'
        : '<span class="ya-f-nojump" data-ya="no-jump">' + esc(t(lang, 'noJump')) + '</span>')
      + '</div>'
      + '<p class="ya-f-result" data-ya="result">' + esc(finding.result) + '</p>'
      + '<div class="ya-f-context">'
      + (finding.why ? '<dl class="ya-f-why"><dt>' + esc(t(lang, 'why')) + '</dt><dd>' + esc(finding.why) + '</dd></dl>' : '')
      + '<div class="ya-f-evidence"><span class="ya-label">' + esc(t(lang, 'detected')) + '</span>' + evidenceHtml(finding, lang) + '</div>'
      + '<p class="ya-f-loc" data-ya="location"><span class="ya-label">' + esc(t(lang, 'location')) + '</span> '
      + esc(finding.location ? finding.location.label : t(lang, 'locationNone')) + '</p>'
      + '</div>'
      + fixHtml(finding, lang, opts)
      + '</li>';
  }

  function groupHtml(group, lang, opts, scopeKey) {
    var openKey = scopeKey + ':' + group.key;
    var open = opts && opts.expanded && Object.prototype.hasOwnProperty.call(opts.expanded, openKey)
      ? !!opts.expanded[openKey]
      : group.defaultExpanded;
    var listId = 'ya-g-' + esc(scopeKey) + '-' + esc(group.key);
    return '<section class="ya-group" data-ya-group="' + esc(group.key) + '" data-tone="' + esc(group.tone) + '"'
      + ' data-count="' + esc(group.count) + '" aria-expanded="' + (open ? 'true' : 'false') + '">'
      + '<button type="button" class="ya-group-head" data-ya-action="toggle-group" data-ya-key="' + esc(openKey) + '" aria-expanded="' + (open ? 'true' : 'false') + '" aria-controls="' + listId + '">'
      + '<span class="ya-dot" data-tone="' + esc(group.tone) + '" aria-hidden="true"></span>'
      + '<span class="ya-group-label">' + esc(group.label) + '</span>'
      + '<span class="ya-group-hint">' + esc(group.hint) + '</span>'
      + '<b class="ya-group-count" data-ya-count="' + esc(group.key) + '">' + esc(group.count) + '</b>'
      + '<span class="ya-caret" aria-hidden="true">' + (open ? '\u25be' : '\u25b8') + '</span>'
      + '</button>'
      + (group.count
        ? '<ul class="ya-findings" id="' + listId + '"' + (open ? '' : ' hidden') + '>'
        + group.findings.map(function (f) { return findingHtml(f, lang, opts); }).join('') + '</ul>'
        // An empty group is a zero in the count, not a paragraph of apology in every scope.
        : (open ? '<p class="ya-empty">' + esc(t(lang, 'noFindings')) + '</p>' : ''))
      + '</section>';
  }

  /** The whole subtree as a string: what the browser gets, and what the Node test asserts on. */
  function html(m, opts) {
    opts = opts || {};
    var lang = m.lang;
    if (!m.available) {
      return '<section class="ya" data-ya-root data-lang="' + esc(lang) + '" dir="' + esc(m.direction) + '">'
        + '<p class="ya-empty" data-ya="no-analysis">' + esc(t(lang, 'noAnalysis')) + '</p></section>';
    }
    var status = '';
    if (opts.pending && opts.pending.message) {
      status = '<p class="ya-status" data-ya="status" role="status">' + esc(opts.pending.message) + '</p>';
    } else if (opts.status) {
      status = '<p class="ya-status" data-ya="status" role="status">' + esc(opts.status) + '</p>';
    }
    return '<section class="ya" data-ya-root data-lang="' + esc(lang) + '" dir="' + esc(m.direction) + '">'
      + '<header class="ya-head">'
      + '<div class="ya-title"><h2>' + esc(t(lang, 'title')) + '</h2><p class="ya-sub">' + esc(t(lang, 'subtitle')) + '</p></div>'
      + '<div class="ya-chips" data-ya="counts">'
      + COPY.GROUPS.map(function (g) { return countChip(g.key, t(lang, g.labelKey), m.counts[g.key] || 0, g.tone); }).join('')
      + '</div>'
      + '<div class="ya-actions">'
      + '<button type="button" class="ya-btn" data-ya-action="reanalyze">' + esc(t(lang, 'reanalyze')) + '</button>'
      + '<button type="button" class="ya-btn ya-btn-go" data-ya-action="save">' + esc(t(lang, 'save')) + '</button>'
      + '</div>'
      + '</header>'
      + status
      + '<div class="ya-scopes">'
      + m.scopes.map(function (scope) {
        return '<section class="ya-scope" data-ya-scope="' + esc(scope.key) + '">'
          + '<header class="ya-scope-head">'
          + '<h3>' + esc(scope.label) + '</h3>'
          + '<span class="ya-scope-hint">' + esc(scope.hint) + '</span>'
          + scoreBlock(scope.score, lang)
          + '</header>'
          + '<div class="ya-groups">'
          + scope.groups.map(function (g) { return groupHtml(g, lang, opts, scope.key); }).join('')
          + '</div></section>';
      }).join('')
      + '</div></section>';
  }

  /* ------------------------------------------------------------------ styles */

  var STYLE_ID = 'ya-analysis-css';
  var STYLES = [
    '.ya{--ya-line:var(--ye-line,#dfe6e2);--ya-ink:var(--ye-ink,#14231c);--ya-muted:var(--ye-muted,#5b6b63);--ya-panel:var(--ye-panel,#f6f8f7);--ya-good:var(--ye-good,#12865a);--ya-ok:var(--ye-ok,#b26b00);--ya-bad:var(--ye-bad,#c0392b);--ya-info:var(--ye-info,#4a6b8a);color:var(--ya-ink);font:inherit;box-sizing:border-box}',
    '.ya *{box-sizing:border-box}',
    '.ya-head{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:flex-start;padding:10px 12px;border-block-end:1px solid var(--ya-line)}',
    '.ya-title h2{margin:0;font-size:15px}.ya-sub{margin:4px 0 0;font-size:12px;color:var(--ya-muted);max-width:52ch}',
    '.ya-chips{display:flex;flex-wrap:wrap;gap:6px;align-items:center}',
    '.ya-chip{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;border-radius:999px;border:1px solid var(--ya-line);font-size:12px;background:#fff}',
    '.ya-chip-dot{inline-size:8px;block-size:8px;border-radius:50%;background:var(--ya-muted)}',
    '.ya-chip-dot[data-tone="bad"]{background:var(--ya-bad)}.ya-chip-dot[data-tone="ok"]{background:var(--ya-ok)}',
    '.ya-chip-dot[data-tone="good"]{background:var(--ya-good)}.ya-chip-dot[data-tone="info"]{background:var(--ya-info)}',
    '.ya-chip[data-count="0"]{opacity:.55}.ya-chip-n{font-variant-numeric:tabular-nums}',
    '.ya-actions{margin-inline-start:auto;display:flex;gap:6px}',
    '.ya-btn{font:inherit;font-size:12px;padding:4px 10px;border-radius:7px;border:1px solid var(--ya-line);background:#fff;color:var(--ya-ink);cursor:pointer}',
    '.ya-btn:hover{border-color:var(--ya-muted)}.ya-btn-go{background:var(--ye-brand,#0f7b52);border-color:transparent;color:#fff}',
    '.ya-btn-quiet{border-style:dashed}',
    '.ya-status{margin:0;padding:6px 12px;font-size:12px;background:#fdf3e2;border-block-end:1px solid var(--ya-line)}',
    '.ya-scopes{display:grid;gap:0}.ya-scope{border-block-end:1px solid var(--ya-line)}',
    '.ya-scope-head{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:baseline;padding:8px 12px 4px}',
    '.ya-scope-head h3{margin:0;font-size:13.5px;letter-spacing:.02em}',
    '.ya-scope-hint{font-size:11.5px;color:var(--ya-muted)}',
    '.ya-score{margin-inline-start:auto;display:flex;align-items:baseline;gap:6px;font-size:12px}',
    '.ya-score-n{font-size:17px;font-weight:700;font-variant-numeric:tabular-nums}',
    '.ya-score-s{color:var(--ya-muted)}.ya-score[data-tone="bad"] .ya-score-n{color:var(--ya-bad)}',
    '.ya-score[data-tone="ok"] .ya-score-n{color:var(--ya-ok)}.ya-score[data-tone="good"] .ya-score-n{color:var(--ya-good)}',
    '.ya-score[data-available="0"] .ya-score-n{color:var(--ya-muted)}',
    '.ya-score-src{font-size:11px;color:var(--ya-muted)}',
    '.ya-groups{display:grid;gap:8px;padding:6px 12px 12px}',
    '.ya-group{border:1px solid var(--ya-line);border-radius:9px;overflow:hidden}',
    '.ya-group-head{display:flex;align-items:center;gap:8px;width:100%;padding:7px 10px;background:var(--ya-panel);border:0;border-block-end:1px solid transparent;font:inherit;font-size:13px;cursor:pointer;text-align:start;color:inherit}',
    '.ya-group[aria-expanded="true"] .ya-group-head{border-block-end-color:var(--ya-line)}',
    '.ya-dot{inline-size:9px;block-size:9px;border-radius:50%;background:var(--ya-muted);flex:0 0 auto}',
    '.ya-dot[data-tone="bad"]{background:var(--ya-bad)}.ya-dot[data-tone="ok"]{background:var(--ya-ok)}',
    '.ya-dot[data-tone="good"]{background:var(--ya-good)}.ya-dot[data-tone="info"]{background:var(--ya-info)}',
    '.ya-group-label{font-weight:600}.ya-group-hint{font-size:11.5px;color:var(--ya-muted)}',
    '.ya-group-count{margin-inline-start:auto;font-variant-numeric:tabular-nums;font-size:12px;color:var(--ya-muted)}',
    '.ya-caret{color:var(--ya-muted);font-size:11px}',
    '.ya-findings{list-style:none;margin:0;padding:0 10px}',
    '.ya-finding{padding:9px 0;border-block-end:1px dashed var(--ya-line)}.ya-finding:last-child{border-block-end:0}',
    '.ya-f-head{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center}',
    '.ya-f-name{font-size:13.5px}.ya-f-id{font-size:11px;color:var(--ya-muted);background:var(--ya-panel);padding:1px 5px;border-radius:5px}',
    '.ya-f-src{font-size:11px;color:var(--ya-muted)}.ya-f-nc{font-size:11px;color:var(--ya-muted)}',
    '.ya-f-nojump{font-size:11px;color:var(--ya-muted)}.ya-grow{flex:1 1 auto}',
    '.ya-pill{display:inline-flex;padding:1px 8px;border-radius:999px;font-size:11.5px;font-weight:600;border:1px solid transparent;white-space:nowrap}',
    '.ya-pill[data-tone="bad"]{color:var(--ya-bad);background:#fdecea;border-color:#f5c6c0}',
    '.ya-pill[data-tone="ok"]{color:var(--ya-ok);background:#fdf3e2;border-color:#f3ddb4}',
    '.ya-pill[data-tone="good"]{color:var(--ya-good);background:#e8f6ef;border-color:#c6e9d8}',
    '.ya-pill[data-tone="none"],.ya-pill[data-tone="info"]{color:var(--ya-muted);background:#f1f4f2;border-color:var(--ya-line)}',
    '.ya-f-result{margin:5px 0 0;font-size:13px}',
    '.ya-f-context{display:grid;gap:4px;margin-top:7px}',
    '.ya-f-why{margin:0;font-size:12px}.ya-f-why dt{font-weight:600;color:var(--ya-muted);font-size:11.5px}',
    '.ya-f-why dd{margin:0 0 3px}',
    '.ya-label{font-size:11.5px;font-weight:600;color:var(--ya-muted)}',
    '.ya-ev{list-style:none;margin:3px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:4px 10px;font-size:12px}',
    '.ya-ev-l{color:var(--ya-muted)}.ya-ev-v{font-variant-numeric:tabular-nums}',
    '.ya-f-loc{margin:0;font-size:12px}',
    '.ya-f-fix{margin-top:8px;padding:8px 10px;border:1px solid var(--ya-line);border-radius:8px;background:#fcfdfc}',
    '.ya-f-fix[data-ya-fix-state="unavailable"]{background:var(--ya-panel)}',
    '.ya-fix-head{display:flex;gap:8px;align-items:baseline}',
    '.ya-fix-title{font-size:11.5px;font-weight:700;color:var(--ya-muted);text-transform:uppercase;letter-spacing:.04em}',
    '.ya-fix-kind{font-size:12px}',
    '.ya-fix-value{margin:6px 0 0;padding:6px 8px;background:#fff;border:1px dashed var(--ya-line);border-radius:6px;font-size:12.5px;white-space:pre-wrap;overflow-wrap:anywhere}',
    '.ya-steps{margin:6px 0 0;padding-inline-start:18px;font-size:12px}',
    '.ya-step-raw{list-style:none;margin-inline-start:-18px}',
    '.ya-links .ya-link{display:inline-block;margin-inline-end:6px}',
    '.ya-facts{display:block;font-size:11.5px;color:var(--ya-muted);margin-top:4px}',
    '.ya-fix-actions{display:flex;gap:6px;margin-top:7px}',
    '.ya-f-hint{margin:5px 0 0;font-size:11px;color:var(--ya-muted)}',
    '.ya-f-none{margin:5px 0 0;font-size:12px;color:var(--ya-muted)}',
    '.ya-preview{margin-top:7px;padding:7px 9px;border:1px solid #f3ddb4;background:#fdf8ee;border-radius:7px}',
    '.ya-preview-note{margin:0 0 4px;font-size:11.5px;color:#8a6a1f}',
    '.ya-preview-value{margin:0;font-size:12.5px;white-space:pre-wrap;overflow-wrap:anywhere}',
    '.ya-empty{margin:0;padding:8px 12px;font-size:12px;color:var(--ya-muted)}',
    '.ya-hit{outline:2px solid var(--ya-ok,#b26b00);outline-offset:2px;transition:outline-color .2s}',
    '@media (max-width:520px){.ya-actions{margin-inline-start:0;width:100%}.ya-group-hint{display:none}}',
  ].join('\n');

  function injectStyles(doc) {
    if (!doc || !doc.head) return;
    if (doc.getElementById(STYLE_ID)) return;
    var el = doc.createElement('style');
    el.id = STYLE_ID;
    el.textContent = STYLES;
    doc.head.appendChild(el);
  }

  /* ------------------------------------------------------------------ controller */

  /**
   * Mount the module on a container and return the controller.
   *
   * opts = {
   *   lang: 'ar' | 'en',
   *   analysis: the API response (optional; `ingest` sets it),
   *   context: { title, description, content, keyphrase, slug, headings, images, anchors,
   *              linkInventory, sitePages, currentUrl },
   *   documentRoot: where `jump` looks for images/fields (default: the edited document),
   *   applyChange: function (patch) — the editor writes the draft,
   *   reanalyze: function () — the editor re-runs the analysis,
   *   save: function () — the editor saves the draft,
   *   onEvent: function (name, detail) — optional observer for the same events,
   * }
   */
  function mount(el, opts) {
    if (!el) throw new Error('youst analysis: mount() needs a container element');
    opts = opts || {};
    var doc = el.ownerDocument;
    injectStyles(doc);

    var ctrl = {
      el: el,
      _lang: opts.lang === 'ar' ? 'ar' : 'en',
      _analysis: opts.analysis || null,
      _ctx: Object.assign({}, opts.context || {}),
      _token: 0,
      _accepted: 0,
      _dropped: 0,
      _expanded: Object.create(null),
      _previewId: null,
      _pending: null,
      _status: '',
      _highlightTimer: null,
    };

    function ctx() { return Object.assign({}, ctrl._ctx, { lang: ctrl._lang }); }
    function currentModel() { return model(ctrl._analysis, ctx()); }

    function render() {
      el.innerHTML = html(currentModel(), { expanded: ctrl._expanded, previewId: ctrl._previewId, pending: ctrl._pending, status: ctrl._status });
      el.setAttribute('data-ya-mounted', '1');
      emit('ya:render', { token: ctrl._accepted });
      return ctrl;
    }

    function emit(name, detail) {
      if (typeof opts.onEvent === 'function') { try { opts.onEvent(name, detail); } catch (e) { /* an observer must not break the layer */ } }
      if (typeof CustomEvent === 'function' && el.dispatchEvent) {
        el.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: detail || {} }));
      }
    }

    function findingById(id) {
      var m = currentModel();
      for (var i = 0; i < m.findings.length; i++) if (m.findings[i].id === String(id)) return m.findings[i];
      return null;
    }

    /* ---- stale-response guard: a token that only moves forward, late answers dropped ---- */

    ctrl.begin = function () { ctrl._token += 1; return ctrl._token; };
    ctrl.token = function () { return ctrl._token; };
    ctrl.staleLog = function () { return { accepted: ctrl._accepted, dropped: ctrl._dropped, latest: ctrl._token }; };

    ctrl.ingest = function (analysis, token) {
      var tkn = token == null ? ctrl._token : Number(token);
      if (!isFinite(tkn) || tkn < 1) tkn = ctrl._token;
      if (tkn <= ctrl._accepted || tkn < ctrl._token) {
        ctrl._dropped += 1;
        ctrl._status = t(ctrl._lang, 'staleDropped');
        // Re-render the analysis already on screen, with the drop stated: a late answer is not
        // applied, and the reader is told so instead of watching numbers change backwards.
        render();
        return { accepted: false, reason: 'stale', token: tkn, kept: ctrl._accepted };
      }
      ctrl._accepted = tkn;
      ctrl._analysis = analysis;
      ctrl._pending = null;
      ctrl._previewId = null;
      ctrl._status = '';
      render();
      return { accepted: true, token: tkn };
    };

    /** Record a rejected request without overwriting a newer one. */
    ctrl.reject = function (token) {
      if (Number(token) < ctrl._accepted) return { ignored: true, reason: 'stale' };
      ctrl._status = t(ctrl._lang, 'staleDropped');
      render();
      return { ignored: false };
    };

    /* ---- data ---- */

    ctrl.setAnalysis = function (analysis) { ctrl._analysis = analysis; return render(); };
    ctrl.analysis = function () { return ctrl._analysis; };
    ctrl.setContext = function (patch) { Object.assign(ctrl._ctx, patch || {}); return render(); };
    ctrl.context = ctx;
    ctrl.setLang = function (lang) { ctrl._lang = lang === 'ar' ? 'ar' : 'en'; return render(); };
    ctrl.model = currentModel;
    ctrl.findings = function () { return currentModel().findings; };
    ctrl.counts = function () { return currentModel().counts; };
    ctrl.html = function () { return html(currentModel(), { expanded: ctrl._expanded, previewId: ctrl._previewId, pending: ctrl._pending, status: ctrl._status }); };

    /* ---- fix lifecycle: preview → apply → (editor re-analyzes) → (editor saves) ---- */

    ctrl.fix = function (id) {
      var f = findingById(id);
      return f ? f.fix : null;
    };

    ctrl.preview = function (id) {
      var f = findingById(id);
      if (!f || !f.fix || !f.fix.available || f.fix.value == null) {
        ctrl._previewId = null;
        render();
        return { previewed: false, fix: f ? f.fix : null };
      }
      ctrl._previewId = f.id;
      render();
      emit('ya:preview', { findingId: f.id, value: f.fix.value, target: f.fix.target });
      return { previewed: true, findingId: f.id, value: f.fix.value, target: f.fix.target };
    };

    ctrl.apply = function (id) {
      var f = findingById(id);
      if (!f || !f.fix || !f.fix.available || f.fix.value == null) {
        return { applied: false, reason: f && f.fix && f.fix.reason ? f.fix.reason : { key: 'nothingToChange', params: {} } };
      }
      var patch = { findingId: f.id, target: f.fix.target, value: f.fix.value, kind: f.fix.kind };
      if (typeof opts.applyChange === 'function') opts.applyChange(patch);
      ctrl._pending = { findingId: f.id, message: t(ctrl._lang, 'applied') };
      // The draft, not the view, is what changed: the analysis is now stale by definition.
      render();
      emit('ya:apply', patch);
      return { applied: true, patch: patch };
    };

    ctrl.reanalyze = function () {
      var done = typeof opts.reanalyze === 'function' ? opts.reanalyze() : null;
      emit('ya:reanalyze', { token: ctrl._token, pending: ctrl._pending });
      return done;
    };

    ctrl.save = function () {
      var done = typeof opts.save === 'function' ? opts.save() : null;
      emit('ya:save', { pending: ctrl._pending });
      return done;
    };

    /* ---- jump / highlight ---- */

    ctrl.jump = function (id) {
      var f = findingById(id);
      if (!f || !f.location) return { jumped: false, reason: 'no-location' };
      var scope = opts.documentRoot || doc;
      var loc = f.location;
      var node = null;
      if (loc.kind === 'image') {
        if (loc.selector) node = scope.querySelector(loc.selector);
        if (!node) {
          var imgs = scope.querySelectorAll('img');
          node = imgs[loc.index] || null;
        }
      } else if (loc.selector) {
        node = scope.querySelector(loc.selector);
      }
      if (!node) return { jumped: false, reason: 'not-in-dom', selector: loc.selector || null };
      if (typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'center', inline: 'nearest' });
      if (typeof node.focus === 'function') { try { node.focus({ preventScroll: true }); } catch (e) { try { node.focus(); } catch (e2) { /* not focusable */ } } }
      var altField = null;
      if (loc.kind === 'image' && loc.altSelector) {
        altField = scope.querySelector(loc.altSelector);
        if (altField && typeof altField.focus === 'function') {
          try { altField.focus({ preventScroll: true }); } catch (e2) { /* not focusable */ }
          if (typeof altField.select === 'function') altField.select();
          altField.classList.add('ya-hit');
        }
      }
      if (loc.kind === 'content' && typeof node.setSelectionRange === 'function' && loc.start != null && loc.end != null) {
        try { node.setSelectionRange(loc.start, loc.end); } catch (e) { /* a textarea that refuses a range is still focused */ }
      }
      node.classList.add('ya-hit');
      if (ctrl._highlightTimer) clearTimeout(ctrl._highlightTimer);
      ctrl._highlightTimer = setTimeout(function () {
        node.classList.remove('ya-hit');
        ctrl._highlightTimer = null;
      }, 2400);
      emit('ya:jump', { findingId: f.id, location: loc });
      return {
        jumped: true, selector: loc.selector || null, line: loc.line || null, paragraph: loc.paragraph || null,
        image: loc.index == null ? null : loc.index, altSelector: loc.altSelector || null, altFocused: !!altField,
      };
    };

    /* ---- events ---- */

    var onClick = function (event) {
      var target = event.target && event.target.closest ? event.target.closest('[data-ya-action]') : null;
      if (!target || !el.contains(target)) return;
      var action = target.getAttribute('data-ya-action');
      if (action === 'toggle-group') {
        var key = target.getAttribute('data-ya-key');
        var open = target.getAttribute('aria-expanded') === 'true';
        ctrl._expanded[key] = !open;
        render();
        return;
      }
      if (action === 'preview') { ctrl.preview(target.getAttribute('data-ya-id')); return; }
      if (action === 'apply') { ctrl.apply(target.getAttribute('data-ya-id')); return; }
      if (action === 'jump') { ctrl.jump(target.getAttribute('data-ya-id')); return; }
      if (action === 'reanalyze') { ctrl.reanalyze(); return; }
      if (action === 'save') { ctrl.save(); return; }
    };
    el.addEventListener('click', onClick);

    ctrl.destroy = function () {
      el.removeEventListener('click', onClick);
      if (ctrl._highlightTimer) clearTimeout(ctrl._highlightTimer);
      el.innerHTML = '';
      el.removeAttribute('data-ya-mounted');
    };

    render();
    return ctrl;
  }

  var api = {
    model: model,
    html: html,
    mount: mount,
    groupOf: groupOf,
    rowsOf: rowsOf,
    parseDetail: parseDetail,
    locate: locate,
    STYLES: STYLES,
    VERSION: '1.0.0',
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) (global.YoustAnalysis = global.YoustAnalysis || {}).render = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
