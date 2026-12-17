/**
 * UX-E2 — deterministic, local recommendations.
 *
 * Every function here reads the page's own words and the engine's own numbers. There is no model,
 * no network call and no invented text: a suggested value is either a substring of something the
 * page already contains, a copy of an existing field, or it does not exist and the finding says so.
 *
 * Language-free on purpose: this module returns copy KEYS and parameters; `copy.js` turns them into
 * Arabic or English. That is what keeps a third language from being a code change.
 *
 * Loaded as a classic script: registers `globalThis.YoustAnalysis.recommend`, also exports through
 * `module.exports` for the Node test.
 */
(function (global) {
  'use strict';

  var AR_PX = 6.6;
  var LATIN_PX = 7.2;

  /** Mirrors `width_px` in `rust/rankmadar-keyphrase-distribution/src/content.rs`. */
  function widthPx(text) {
    var s = String(text == null ? '' : text), total = 0;
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i);
      total += code >= 0x0600 && code <= 0x06ff ? AR_PX : LATIN_PX;
    }
    return Math.round(total);
  }

  /** Engine limits, copied from the Rust assessments so a fix targets the same numbers. */
  var LIMITS = { titlePx: 600, titleChars: 65, descPx: 960, descMinChars: 70, descMaxChars: 160, wordsFloor: 150, paraWords: 60 };

  /* ------------------------------------------------------------------ text helpers */

  function decodeEntities(s) {
    return String(s == null ? '' : s)
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/g, "'");
  }

  function stripTags(s) {
    return decodeEntities(String(s == null ? '' : s).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  }

  /** Arabic-friendly normalisation for phrase counting: no diacritics, no tatweel, alef/ya/ta unified. */
  function normalise(s) {
    return decodeEntities(String(s == null ? '' : s))
      .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '')
      .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064a')
      .replace(/\u0629/g, '\u0647')
      .replace(/[\u200e\u200f\u202a-\u202e]/g, '')
      .replace(/[\u2018\u2019\u201c\u201d\u00ab\u00bb]/g, ' ')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function RECOMMEND_WORDS(s) { return stripTags(s).split(/\s+/).filter(Boolean); }

  function countPhrase(haystack, phrase) {
    var h = ' ' + normalise(haystack) + ' ';
    var p = normalise(phrase);
    if (!p) return 0;
    var n = 0, from = 0, at;
    while ((at = h.indexOf(' ' + p + ' ', from)) !== -1) { n++; from = at + 1; }
    return n;
  }

  function words(s) { return stripTags(s).split(/\s+/).filter(Boolean); }

  /**
   * Blocks: headings and paragraphs, with their offsets in the ORIGINAL content string.
   * A fix that writes back into the draft needs the original substring, not a re-serialised page,
   * so offsets are carried here and used by `find` in the patch.
   */
  function blocks(content) {
    var src = String(content == null ? '' : content);
    var parts = [];
    // `\n` is a block boundary too: the engine's own regions are newline-separated lines
    // (`regions()` in `lib.rs`), so naming "the section that lacks the phrase" has to follow the
    // same unit, not a blank-line convention the engine does not use.
    var re = /(<\/p\s*>|<br\s*\/?>|<\/h[1-6]\s*>|<\/li\s*>|<\/div\s*>|\n+)/gi;
    var last = 0, m, out = [];
    while ((m = re.exec(src)) !== null) {
      out.push({ raw: src.slice(last, m.index), start: last });
      last = m.index + m[0].length;
    }
    out.push({ raw: src.slice(last), start: last });
    for (var i = 0; i < out.length; i++) {
      var chunk = out[i];
      var raw = String(chunk.raw || '');
      var level = 0;
      var head = /^\s*<h([1-6])\b/i.exec(raw);
      if (head) level = Number(head[1]);
      else {
        var md = /^\s*(#{1,6})\s+/.exec(raw);
        if (md) level = md[1].length;
      }
      // A chunk may itself contain a heading plus text; in that case split it once more.
      var text = stripTags(raw.replace(/^\s*<h[1-6]\b[^>]*>/i, '').replace(/^\s*#{1,6}\s+/, ''));
      if (!text) continue;
      parts.push({
        raw: raw,
        start: chunk.start,
        end: chunk.start + raw.length,
        text: text,
        level: level,
        kind: level ? 'heading' : 'para',
        words: words(text).length,
      });
    }
    return parts;
  }

  /**
   * Sections: a heading (when the page has any) plus the paragraphs under it, else one section per
   * paragraph block. Used to NAME the sections a keyphrase is missing from — the engine reports
   * how many regions carried the phrase, not which ones.
   */
  function sections(content) {
    var list = blocks(content);
    var hasHeadings = list.some(function (b) { return b.kind === 'heading'; });
    var out = [], current = null;
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      if (!hasHeadings) {
        if (b.kind !== 'para') continue;
        out.push({ index: out.length + 1, heading: null, level: 0, text: b.text, words: b.words, start: b.start, end: b.end });
        continue;
      }
      if (b.kind === 'heading') {
        if (current && current.text.trim()) out.push(current);
        current = { index: out.length + 1, heading: b.text, level: b.level, text: '', words: 0, start: b.start, end: b.end };
        continue;
      }
      if (!current) { current = { index: 1, heading: null, level: 0, text: '', words: 0, start: b.start, end: b.end }; }
      current.text = (current.text ? current.text + ' ' : '') + b.text;
      current.words += b.words;
      current.end = b.end;
    }
    if (current && (current.text.trim() || current.heading)) out.push(current);
    return out;
  }

  /** Sentences, split exactly where the Rust readability assessment splits (`content.rs`). */
  function sentences(text) {
    return String(text == null ? '' : text)
      .split(/[.!?\u061f\u06d4\n]/)
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return s.length > 0; });
  }

  /** Trim to `maxPx` and `maxChars` at a word boundary. Returns `{text, cut}` — never a fabricated word. */
  function trimTo(text, maxPx, maxChars) {
    var s = String(text == null ? '' : text).trim();
    if (!s) return { text: '', cut: false };
    if (widthPx(s) <= maxPx && s.length <= maxChars) return { text: s, cut: false };
    var pieces = s.split(/(\s+)/);
    var acc = '';
    for (var i = 0; i < pieces.length; i++) {
      var next = acc + pieces[i];
      if (widthPx(next) > maxPx || next.replace(/\s+$/, '').length > maxChars) break;
      acc = next;
    }
    acc = acc.replace(/[\s,;:.\-\u060c\u061b]+$/, '');
    if (!acc) return { text: '', cut: true };
    return { text: acc, cut: true };
  }

  /* ------------------------------------------------------------------ fixes */

  function unavailable(kind, key, params, target) {
    return { kind: kind, available: false, reason: { key: key, params: params || {} }, target: target || { type: 'none' } };
  }

  /** Long title → a shorter title cut at a word boundary, keeping the keyphrase. */
  function shorterTitle(ctx) {
    var title = String(ctx.title || '').trim();
    var kind = 'shorterTitle';
    if (!title) return titleDraft(ctx);
    if (widthPx(title) <= LIMITS.titlePx && title.length <= LIMITS.titleChars) {
      return unavailable(kind, 'alreadyShort', {}, { type: 'field', field: 'title' });
    }
    var cut = trimTo(title, LIMITS.titlePx, LIMITS.titleChars);
    if (!cut.text) return unavailable(kind, 'nothingToCut', {}, { type: 'field', field: 'title' });
    var phrase = String(ctx.keyphrase || '').trim();
    var keptPhrase = phrase ? countPhrase(cut.text, phrase) > 0 : true;
    if (phrase && countPhrase(title, phrase) > 0 && !keptPhrase) {
      return unavailable(kind, 'droppedPhrase', {}, { type: 'field', field: 'title' });
    }
    return {
      kind: kind,
      available: true,
      target: { type: 'field', field: 'title' },
      value: cut.text,
      facts: [
        { key: 'factBefore', params: { chars: title.length, px: widthPx(title) } },
        { key: 'factAfter', params: { chars: cut.text.length, px: widthPx(cut.text) } },
      ],
      notes: [
        { key: 'truncated', params: {} },
        keptPhrase && phrase ? { key: 'keepsKeyphrase', params: {} } : { key: 'droppedPhrase', params: {} },
        { key: 'sourceText', params: {} },
      ],
    };
  }

  /** Missing title → the page's own H1, else its first sentence. No new words. */
  function titleDraft(ctx) {
    var kind = 'titleDraft';
    var list = blocks(ctx.content);
    var h1 = list.filter(function (b) { return b.kind === 'heading' && b.level === 1; })[0];
    var source = h1 ? h1.text : (list.filter(function (b) { return b.kind === 'para'; })[0] || {}).text;
    if (!source) return unavailable(kind, 'noContent', {}, { type: 'field', field: 'title' });
    var cut = trimTo(source, LIMITS.titlePx, LIMITS.titleChars);
    if (!cut.text) return unavailable(kind, 'noContent', {}, { type: 'field', field: 'title' });
    return {
      kind: kind,
      available: true,
      target: { type: 'field', field: 'title' },
      value: cut.text,
      facts: [{ key: 'factAfter', params: { chars: cut.text.length, px: widthPx(cut.text) } }],
      notes: [{ key: h1 ? 'h1Missing' : 'sourceText', params: { title: cut.text } }, { key: 'sourceText', params: {} }],
    };
  }

  /**
   * Missing (or too short) meta description → a draft built from the page's FIRST paragraph only:
   * its opening sentences, accumulated to the engine's 70-character floor and cut at a word
   * boundary at the 160-character ceiling. A description is the opening of the page; taking a
   * sentence from the middle of section four would describe the page badly even though it is real.
   */
  function descriptionDraft(ctx) {
    var kind = 'descriptionDraft';
    var first = blocks(ctx.content).filter(function (b) { return b.kind === 'para' && b.text; })[0];
    if (!first) return unavailable(kind, 'noContent', {}, { type: 'field', field: 'description' });
    var sents = sentences(first.text);
    if (!sents.length) return unavailable(kind, 'noContent', {}, { type: 'field', field: 'description' });
    var phrase = String(ctx.keyphrase || '').trim();
    var acc = '', used = 0, truncated = false;
    for (var i = 0; i < sents.length; i++) {
      var next = acc ? acc + ' ' + sents[i] : sents[i];
      if (next.length > LIMITS.descMaxChars || widthPx(next) > LIMITS.descPx) {
        if (!acc) {
          var cut = trimTo(sents[i], LIMITS.descPx, LIMITS.descMaxChars - 5);
          if (!cut.text) return unavailable(kind, 'noContent', {}, { type: 'field', field: 'description' });
          acc = cut.text;
          used = 1;
          truncated = cut.cut;
        }
        break;
      }
      acc = next;
      used++;
      if (acc.length >= LIMITS.descMinChars) break;
    }
    if (!acc) return unavailable(kind, 'noContent', {}, { type: 'field', field: 'description' });
    if (truncated) {
      // A cut inside a sentence should end somewhere the prose already pauses: the last clause
      // boundary that still leaves a long enough description. No word is added or reordered.
      var marks = [',', '\u060c', ';', '\u061b', ':'];
      var at = -1;
      for (var k = 0; k < marks.length; k++) {
        var idx = acc.lastIndexOf(marks[k]);
        if (idx > at) at = idx;
      }
      if (at >= LIMITS.descMinChars - 1) acc = acc.slice(0, at).replace(/[\s,\u060c;:\u061b]+$/, '');
    }
    if (!/[.!?\u061f]$/.test(acc)) acc += '.';   // the sentence's own terminator, restored
    var hit = phrase ? countPhrase(acc, phrase) > 0 : false;
    return {
      kind: kind,
      available: true,
      target: { type: 'field', field: 'description' },
      value: acc,
      facts: [
        { key: 'factAfter', params: { chars: acc.length, px: widthPx(acc) } },
        { key: 'factSentencesUsed', params: { used: used } },
      ],
      notes: [
        { key: 'sourceText', params: {} },
        truncated ? { key: 'truncated', params: {} } : null,
        hit ? { key: 'keepsKeyphrase', params: {} } : { key: 'droppedPhrase', params: {} },
      ].filter(Boolean),
    };
  }

  /** Uneven distribution → the sections that do not mention the phrase, named. */
  function distributionSections(ctx) {
    var kind = 'distributionSections';
    var phrase = String(ctx.keyphrase || '').trim();
    if (!phrase) return unavailable(kind, 'noPhrase', {}, { type: 'field', field: 'content' });
    var list = sections(ctx.content);
    if (!list.length) return unavailable(kind, 'noContent', {}, { type: 'field', field: 'content' });
    var named = list.map(function (s) {
      return { s: s, hits: countPhrase((s.heading || '') + ' ' + s.text, phrase) };
    });
    var lacking = named.filter(function (r) { return r.hits === 0; });
    var busiest = named.slice().sort(function (a, b) { return b.hits - a.hits || a.s.index - b.s.index; })[0];
    // A section is named by its heading; a heading-less block by its own first words (verbatim).
    var label = function (r) {
      if (r.s.heading) return r.s.heading;
      var head = RECOMMEND_WORDS(r.s.text).slice(0, 6).join(' ');
      return head ? head + '\u2026' : ('\u00b6' + r.s.index);
    };
    var dist = ctx.distribution || {};
    var names = lacking.map(label).join(' | ');
    var steps = [
      lacking.length
        ? { key: 'sectionsLack', params: { sections: names } }
        : { key: 'sectionsNone', params: {} },
      dist && dist.regionsTotal
        ? { key: 'regionsLack', params: { hit: dist.regionsWithHit, total: dist.regionsTotal, sections: names || '\u2014' } }
        : null,
      busiest && busiest.hits > 1 ? { key: 'busySection', params: { section: label(busiest), n: busiest.hits } } : null,
    ].filter(Boolean);
    return {
      kind: kind,
      available: false,
      target: lacking.length
        ? { type: 'content', field: 'content', anchor: lacking[0].s.heading || null }
        : { type: 'field', field: 'content' },
      reason: lacking.length
        ? { key: 'sectionsLack', params: { sections: names } }
        : { key: 'sectionsNone', params: {} },
      steps: steps,
      facts: [
        { key: 'factRegions', params: { hit: dist.regionsWithHit || 0, total: dist.regionsTotal || 0 } },
        { key: 'factHits', params: { n: dist.hits || 0 } },
      ],
      expected: 'instructions',
    };
  }

  /** Keyphrase row → which of the six placements already carry the phrase. */
  function keyphraseCoverage(ctx) {
    var kind = 'keyphraseCoverage';
    var row = ctx.keyphraseRow || null;
    var phrase = String(ctx.keyphrase || (row && row.phrase) || '').trim();
    if (!row) return unavailable(kind, 'noPhrase', {}, { type: 'none' });
    var slots = [
      { on: row.inTitle, labelKey: 'rowTitle', field: 'title' },
      { on: row.inDescription, labelKey: 'rowDescription', field: 'description' },
      { on: row.inHeadings, labelKey: 'rowTitle', field: 'content' },
      { on: row.inIntroduction, labelKey: 'contentLabel', field: 'content' },
      { on: row.inSlug, labelKey: 'rowSlug', field: 'slug' },
      { on: row.inAlt, labelKey: 'nameImages', field: 'content' },
    ];
    var missing = slots.filter(function (s) { return !s.on; });
    var steps = missing.map(function (s) { return { key: 'missingSlot', params: { slotKey: s.labelKey } }; });
    return {
      kind: kind,
      available: false,
      target: missing.length ? { type: 'field', field: missing[0].field } : { type: 'none' },
      reason: missing.length
        ? { key: 'keyphraseMissing', params: { phrase: phrase, n: missing.length } }
        : { key: 'nothingToChange', params: {} },
      steps: steps,
      facts: [
        { key: 'factHits', params: { n: row.hits } },
        { key: 'factDensity', params: { n: row.density } },
      ],
      expected: 'instructions',
      slots: slots.map(function (s) { return { labelKey: s.labelKey, on: !!s.on }; }),
    };
  }

  /** Long paragraphs → where to break them, quoted from the paragraph itself. */
  function paragraphBreaks(ctx) {
    var kind = 'paragraphBreaks';
    var isAr = String(ctx.lang || '') === 'ar';
    var max = isAr ? 25 : 20;
    // A paragraph is long when it is long by the engine's own measure: it carries more than one
    // sentence over the language's limit, or it passes the paragraph word floor.
    var rows = blocks(ctx.content).filter(function (b) {
      if (b.kind !== 'para') return false;
      if (b.words >= LIMITS.paraWords) return true;
      return sentences(b.text).filter(function (s) { return words(s).length > max; }).length >= 2;
    });
    if (!rows.length) return Object.assign(unavailable(kind, 'noLongParagraphs', {}, { type: 'field', field: 'content' }), { steps: [] });
    var content = String(ctx.content || '');
    var plans = rows.map(function (r, i) {
      var sents = sentences(r.text);
      var total = words(r.text).length;
      var acc = 0, at = -1;
      // The break lands after the sentence that crosses the paragraph's midpoint.
      for (var j = 0; j < sents.length - 1; j++) {
        acc += words(sents[j]).length;
        if (acc >= total / 2) { at = j; break; }
      }
      if (at < 0) {
        // One sentence, no sentence boundary to break at: name the clause instead of inventing one.
        var marks = (r.text.match(/[,\u060c;\u061b]/g) || []).length;
        var clause = null;
        if (marks) {
          var toks = words(r.text);
          clause = toks.slice(Math.max(0, Math.floor(toks.length * 0.45) - 5), Math.floor(toks.length * 0.45) + 1).join(' ');
        }
        return { paragraph: i + 1, words: total, sentences: sents.length, splitAfter: null, tail: null, clause: clause, proposal: null };
      }
      var sentence = sents[at];
      var unique = content.indexOf(sentence) > -1 && content.indexOf(sentence) === content.lastIndexOf(sentence);
      return {
        paragraph: i + 1,
        words: total,
        sentences: sents.length,
        splitAfter: sentence,
        tail: words(sentence).slice(-6).join(' '),
        proposal: unique
          // Only the sentence text is replaced, so the paragraph's markup survives untouched.
          ? { value: sentence + '\n\n', op: 'replace', find: sentence, target: { type: 'content', field: 'content', op: 'replace', find: sentence } }
          : null,
      };
    });
    return {
      kind: kind,
      available: false,
      target: { type: 'field', field: 'content' },
      reason: { key: 'paragraphsLong', params: { paragraphs: plans.map(function (p) { return p.paragraph; }).join(', ') } },
      steps: plans.map(function (p) {
        return p.splitAfter
          ? { key: 'breakAfter', params: { paragraph: p.paragraph, sentence: p.tail } }
          : { key: 'breakAtClause', params: { paragraph: p.paragraph, clause: p.clause || '\u2014' } };
      }),
      proposals: plans.filter(function (p) { return p.proposal; }).map(function (p) { return p.proposal; }),
      facts: [{ key: 'factLongParagraphs', params: { n: plans.length } }],
      expected: 'instructions',
    };
  }

  /** Long sentences → the three longest, with the tail to split after. */
  function sentenceSplits(ctx) {
    var kind = 'sentenceSplits';
    var isAr = String(ctx.lang || '') === 'ar';
    var max = isAr ? 25 : 20;
    var all = [];
    blocks(ctx.content).filter(function (b) { return b.kind === 'para'; }).forEach(function (b) {
      sentences(b.text).forEach(function (s) {
        var n = words(s).length;
        if (n > max) all.push({ text: s, words: n });
      });
    });
    if (!all.length) return unavailable(kind, 'noLongSentences', { max: max }, { type: 'field', field: 'content' });
    var ranked = all.slice().sort(function (a, b) { return b.words - a.words; }).slice(0, 3);
    return {
      kind: kind,
      available: false,
      target: { type: 'field', field: 'content' },
      reason: { key: 'sentencesLong', params: { n: all.length } },
      steps: ranked.map(function (s, i) {
        return {
          key: 'splitAfter', params: {
            i: i + 1, words: s.words,
            tail: words(s.text).slice(-7).join(' '),
          },
        };
      }),
      facts: [{ key: 'factSentencesOver', params: { n: all.length } }, { key: 'factLongest', params: { n: ranked.length } }],
      expected: 'instructions',
    };
  }

  /** Images with empty alt → that image, by index, and its alt field. No invented alt text. */
  function altInventory(ctx) {
    var kind = 'altInventory';
    var images = Array.isArray(ctx.images) ? ctx.images : null;
    if (!images) return unavailable(kind, 'noAltInventory', {}, { type: 'none' });
    var empty = [];
    images.forEach(function (img, i) {
      if (!String(img && img.alt != null ? img.alt : '').trim()) empty.push({ index: i, src: (img && img.src) || '', selector: img && img.selector || null });
    });
    if (!empty.length) return unavailable(kind, 'nothingToChange', {}, { type: 'none' });
    return {
      kind: kind,
      available: false,
      target: { type: 'image', index: empty[0].index, selector: empty[0].selector || null, field: 'alt' },
      reason: { key: 'altEmptyList', params: { images: empty.map(function (e) { return '#' + (e.index + 1) + (e.src ? ' (' + e.src + ')' : ''); }).join(', ') } },
      steps: [{ key: 'altFields', params: {} }],
      facts: [{ key: 'factImages', params: { n: images.length } }, { key: 'factEmptyAlt', params: { n: empty.length } }],
      expected: 'instructions',
    };
  }

  var STOPWORDS = ('a an the and or of for to in on at with by from is are was were be been this that these those your you our we it its as not no ' +
    '\u0641\u064a \u0645\u0646 \u0639\u0644\u0649 \u0627\u0644\u0649 \u0639\u0646 \u0645\u0639 \u0647\u0630\u0627 \u0647\u0630\u0647 \u0627\u0644\u062a\u064a \u0627\u0644\u0630\u064a \u0648 \u0623\u0648 \u062b\u0645 \u0643\u0645\u0627 \u0647\u0648 \u0647\u064a').split(/\s+/);

  function tokens(s) {
    return normalise(s).split(/[^\p{L}\p{N}]+/u).filter(function (w) { return w.length > 2 && STOPWORDS.indexOf(w) === -1; });
  }

  /** Real pages from the site inventory, ranked by token overlap. Never a URL that is not in the list. */
  function internalLinks(ctx) {
    var kind = 'internalLinks';
    var pages = Array.isArray(ctx.sitePages) ? ctx.sitePages.filter(function (p) { return p && (p.url || p.id); }) : null;
    if (!pages || !pages.length) return unavailable(kind, 'noSitePages', {}, { type: 'field', field: 'content' });
    var topic = tokens(String(ctx.keyphrase || '') + ' ' + String(ctx.title || '') + ' ' + (ctx.headings || []).join(' '));
    var uniq = {};
    topic.forEach(function (t) { uniq[t] = true; });
    var scored = pages.map(function (p) {
      var bag = tokens((p.title || '') + ' ' + (p.url || ''));
      var hit = bag.filter(function (w) { return uniq[w]; });
      var score = bag.length ? hit.length / Math.sqrt(bag.length) : 0;
      return { page: p, score: score, hit: hit };
    }).filter(function (r) {
      return r.score > 0 && (!ctx.currentUrl || String(r.page.url) !== String(ctx.currentUrl));
    }).sort(function (a, b) { return b.score - a.score || String(a.page.url).localeCompare(String(b.page.url)); });
    if (!scored.length) return unavailable(kind, 'linkNone', {}, { type: 'field', field: 'content' });
    var top = scored.slice(0, 3);
    return {
      kind: kind,
      available: false,
      target: { type: 'field', field: 'content' },
      reason: {
        key: 'linkCandidates', params: {
          pages: top.map(function (r) { return (r.page.url || r.page.id) + (r.page.title ? ' (' + r.page.title + ')' : ''); }).join(', '),
        },
      },
      links: top.map(function (r) { return { url: r.page.url || null, title: r.page.title || null, id: r.page.id || null }; }),
      steps: [],
      facts: [],
      expected: 'links',
    };
  }

  /** No H1 → the title already on the page becomes the H1. Several → named. */
  function h1Draft(ctx) {
    var kind = 'h1Draft';
    var rows = blocks(ctx.content);
    var h1s = rows.filter(function (b) { return b.kind === 'heading' && b.level === 1; });
    if (h1s.length === 1) return unavailable(kind, 'nothingToChange', {}, { type: 'field', field: 'content' });
    if (h1s.length > 1) {
      return {
        kind: 'demoteH1',
        available: false,
        target: { type: 'field', field: 'content' },
        reason: { key: 'h1Multiple', params: { n: h1s.length } },
        steps: [{ key: 'h1Lines', params: { lines: h1s.map(function (h) { return h.text; }).join(' | ') } }],
        expected: 'instructions',
      };
    }
    var title = String(ctx.title || '').trim();
    if (!title) return unavailable(kind, 'noContent', {}, { type: 'field', field: 'content' });
    return {
      kind: kind,
      available: true,
      target: { type: 'content', field: 'content', op: 'insert', at: 'start' },
      value: '# ' + title + '\n\n',
      facts: [],
      notes: [{ key: 'h1Missing', params: { title: title } }, { key: 'sourceText', params: {} }],
    };
  }

  /** Thin content → how many words short, and which sections could carry them. */
  function expandSections(ctx) {
    var kind = 'expandSections';
    var count = Number(ctx.words || 0);
    if (count >= LIMITS.wordsFloor) return unavailable(kind, 'nothingToChange', {}, { type: 'field', field: 'content' });
    var heads = sections(ctx.content).map(function (s) { return s.heading; }).filter(Boolean);
    return {
      kind: kind,
      available: false,
      target: { type: 'field', field: 'content' },
      reason: {
        key: 'expandNeeded', params: {
          need: LIMITS.wordsFloor - count,
          sections: heads.length ? heads.join(', ') : '\u2014',
        },
      },
      steps: heads.map(function (h) { return { key: 'h1Lines', params: { lines: h } }; }),
      facts: [{ key: 'factWords', params: { n: count } }],
      expected: 'instructions',
    };
  }

  function emptyHeadingLines(ctx) {
    var kind = 'emptyHeadingLines';
    var hits = blocks(ctx.content).filter(function (b) { return b.kind === 'heading' && !b.text.trim(); });
    if (!hits.length) return unavailable(kind, 'nothingToChange', {}, { type: 'field', field: 'content' });
    return {
      kind: kind,
      available: false,
      target: { type: 'field', field: 'content' },
      reason: { key: 'emptyLines', params: { lines: hits.map(function (h) { return h.start; }).join(', ') } },
      steps: [],
      facts: [{ key: 'factEmptyAlt', params: { n: hits.length } }],
      expected: 'instructions',
    };
  }

  function vagueAnchors(ctx) {
    var kind = 'vagueAnchors';
    var anchors = Array.isArray(ctx.anchors) ? ctx.anchors : null;
    if (!anchors) {
      var inv = ctx.linkInventory || {};
      return unavailable(kind, 'noLinkInventory', { vague: inv.vague == null ? 0 : inv.vague, empty: inv.empty == null ? 0 : inv.empty }, { type: 'none' });
    }
    var vagueWords = ['click here', 'read more', 'here', 'more', '\u0627\u0636\u063a\u0637 \u0647\u0646\u0627', '\u0627\u0642\u0631\u0623 \u0627\u0644\u0645\u0632\u064a\u062f'];
    var bad = anchors.map(function (a, i) { return { a: a, i: i }; }).filter(function (r) {
      var n = normalise(r.a);
      return !n || vagueWords.indexOf(n) !== -1;
    });
    if (!bad.length) return unavailable(kind, 'nothingToChange', {}, { type: 'none' });
    return {
      kind: kind,
      available: false,
      target: { type: 'field', field: 'content' },
      reason: { key: 'vagueList', params: { anchors: bad.map(function (r) { return '#' + (r.i + 1) + ' “' + (r.a || '\u2014') + '”'; }).join(', ') } },
      steps: [],
      expected: 'instructions',
    };
  }

  /** Site-wide checks cannot be answered from one page: the finding says so instead of guessing. */
  function siteWide() {
    return unavailable('siteWide', 'noSiteInventory', {}, { type: 'none' });
  }

  /**
   * A link finding is two different problems: no links at all (pick real pages from the inventory)
   * and links whose anchor says nothing (`click here`). The row's own counts decide which.
   */
  function linksFix(ctx) {
    var inv = ctx.linkInventory || {};
    if ((inv.vague || 0) + (inv.empty || 0) > 0) return vagueAnchors(ctx);
    return internalLinks(ctx);
  }

  var FIXES = {
    shorterTitle: shorterTitle,
    titleDraft: titleDraft,
    descriptionDraft: descriptionDraft,
    distributionSections: distributionSections,
    keyphraseCoverage: keyphraseCoverage,
    paragraphBreaks: paragraphBreaks,
    sentenceSplits: sentenceSplits,
    altInventory: altInventory,
    internalLinks: internalLinks,
    linksFix: linksFix,
    h1Draft: h1Draft,
    siteWide: siteWide,
    expandSections: expandSections,
    emptyHeadingLines: emptyHeadingLines,
    vagueAnchors: vagueAnchors,
  };

  /**
   * The fix for one finding, or `null` when nothing should be suggested (a good result, or a check
   * that is not applicable). A `null` is never rendered as an empty control: the view shows why.
   */
  function fixFor(finding, ctx) {
    if (!finding) return null;
    if (finding.group === 'good' || finding.group === 'not_applicable') return null;
    var kind = finding.fixKind;
    if (!kind) return null;
    var fn = FIXES[kind === 'shorterTitle' && !String(ctx.title || '').trim() ? 'titleDraft' : kind];
    if (!fn) return null;
    if (finding.group === 'needs_info') {
      var byBase = {
        images: ['noAltInventory', {}],
        links: ['noLinkInventory', { vague: 0, empty: 0 }],
        siteWideChecks: ['noSiteInventory', {}],
      };
      var r = byBase[finding.baseId] || ['noSiteInventory', {}];
      return unavailable(kind, r[0], r[1], { type: 'none' });
    }
    var scoped = Object.assign({}, ctx);
    if (finding.baseId === 'keyphrase') scoped.keyphraseRow = finding.row && finding.row.keyphraseRow || scoped.keyphraseRow;
    if (finding.baseId === 'keyphraseDistribution') scoped.distribution = finding.row && finding.row.distribution || scoped.distribution;
    return fn(scoped);
  }

  var api = {
    LIMITS: LIMITS,
    widthPx: widthPx,
    normalise: normalise,
    countPhrase: countPhrase,
    blocks: blocks,
    sections: sections,
    sentences: sentences,
    stripTags: stripTags,
    trimTo: trimTo,
    tokens: tokens,
    fixes: FIXES,
    fixFor: fixFor,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) (global.YoustAnalysis = global.YoustAnalysis || {}).recommend = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
