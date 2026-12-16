/**
 * Arabic-aware text layer for RankMadar.
 *
 * Yoast matches the keyphrase as a plain substring of the (UTF-8) text. Arabic
 * breaks that in five predictable ways: hamza forms (أ إ آ ا), taa marbuta (ة/ه),
 * alef maqsura (ى/ي), optional diacritics (تشكيل), and the tatweel (ـ).
 * This module normalises both sides of the comparison and exposes the checks
 * that Yoast cannot do for Arabic: real word-boundary presence, density on
 * word counts, presence in the first paragraph, and subheading usage.
 *
 * Nothing here changes the HTML of a page — it only feeds the analyser.
 */

const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

/** Unify the letter variants Arabic writers use interchangeably. */
function normalize(input) {
  let s = String(input == null ? '' : input);
  s = s.replace(DIACRITICS, '');                 // tashkeel + tatweel
  s = s.replace(/[أإآٱ]/g, 'ا');                  // hamza forms → alef
  s = s.replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');     // hamza on waw/yaa
  s = s.replace(/ى/g, 'ي');                        // alef maqsura → yaa
  s = s.replace(/ة/g, 'ه');                        // taa marbuta → haa
  s = s.replace(/[ًٌٍَُِّْ]/g, '');
  s = s.replace(/[\u200c-\u200f\u202a-\u202e]/g, ''); // zero-width + bidi marks
  s = s.replace(/[^\p{L}\p{N}\s]+/gu, ' ');        // punctuation → space
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

function words(input) {
  const n = normalize(input);
  return n ? n.split(' ') : [];
}

/** Split a phrase into normalized words. */
function phraseWords(kw) {
  return words(kw).filter(Boolean);
}

/**
 * Arabic attaches short particles to words: و (and), ب/ك/ل (prepositions), ال (the).
 * "وعبوات" must match "عبوات". We strip at most two of them, never below 3 letters
 * so that real stems ("بلاستيك") are not chopped into false matches.
 */
const PREFIXES = ['وال', 'بال', 'كال', 'فال', 'ال', 'و', 'ف', 'ب', 'ك', 'ل'];

function tokenVariants(tok) {
  const out = new Set([tok]);
  let layer = [tok];
  for (let depth = 0; depth < 2; depth++) {
    const next = [];
    for (const t of layer) {
      for (const p of PREFIXES) {
        if (t.startsWith(p) && t.length - p.length >= 3) {
          const v = t.slice(p.length);
          if (!out.has(v)) { out.add(v); next.push(v); }
        }
      }
    }
    layer = next;
  }
  return out;
}

function sameWord(a, b) {
  if (a === b) return true;
  return tokenVariants(a).has(b) || tokenVariants(b).has(a);
}

/**
 * How many times the phrase occurs, respecting word boundaries and the Arabic
 * attached particles above. "عبوات" matches "وعبوات" but never "بلاستيكية".
 */
function countPhrase(text, kw) {
  const kp = phraseWords(kw);
  if (!kp.length) return 0;
  const tw = words(text);
  if (!tw.length) return 0;
  let hits = 0;
  for (let i = 0; i + kp.length <= tw.length; i++) {
    let ok = true;
    for (let j = 0; j < kp.length; j++) {
      if (!sameWord(tw[i + j], kp[j])) { ok = false; break; }
    }
    if (ok) { hits++; i += kp.length - 1; }
  }
  return hits;
}

/** Total word count of a text (Arabic-aware, ignores punctuation and numbers-only tokens). */
function wordCount(text) {
  return words(text).length;
}

/** Is the phrase present at all (any form)? */
function hasPhrase(text, kw) {
  return countPhrase(text, kw) > 0;
}

/**
 * Word-level density in percent, Yoast's definition:
 * occurrences × phrase length / total words × 100, capped sensibly.
 */
function density(text, kw) {
  const total = wordCount(text);
  const kp = phraseWords(kw);
  if (!total || !kp.length) return 0;
  return +(((countPhrase(text, kw) * kp.length) / total) * 100).toFixed(2);
}

/**
 * Approximate rendered width of a string in pixels, without a browser.
 * Latin/Arabic glyph advances are taken from Arial metrics; the result is an
 * estimate (±6 %) and must never be reported as a measured pixel width.
 */
const W = (() => {
  const latin = { ' ': .28, i: .22, l: .22, j: .24, f: .28, t: .28, r: .33, I: .28, '.': .28, ',': .28, ':': .28, ';': .28, '|': .28, '!': .28 };
  const wide = { W: .94, M: .83, m: .83, w: .72, '@': 1.0 };
  const digits = .556;
  return { latin, wide, digits };
})();

function estimateWidthPx(text, fontSize) {
  const px = Number(fontSize) || 20;
  let em = 0;
  for (const ch of String(text || '')) {
    const code = ch.codePointAt(0);
    if (ch === ' ') em += W.latin[' '];
    else if (ch >= '0' && ch <= '9') em += W.digits;
    else if (/[A-Z]/.test(ch)) em += W.wide[ch] || .66;
    else if (/[a-z]/.test(ch)) em += W.latin[ch] || .5;
    else if (code >= 0x0600 && code <= 0x06FF) em += /[\u0627\u0623\u0625\u0622]/.test(ch) ? .58 : .52;
    else em += .5;
  }
  return Math.round(em * px);
}

/**
 * The Arabic checks Yoast leaves out. Each item matches the shape the admin UI
 * already renders: { id, score, rating, text }.
 */
function arabicChecks(html, opts) {
  const o = opts || {};
  const kw = o.keyword || '';
  const text = stripTags(html || '');
  const out = [];
  if (!kw) return out;

  const kp = phraseWords(kw);
  const hits = countPhrase(text, kw);
  const dens = density(text, kw);
  const wc = wordCount(text);

  out.push(hits
    ? { id: 'ar/keyphraseFound', score: 9, rating: 'good', text: 'العبارة المفتاحية موجودة ' + hits + ' مرة في المحتوى (تطبيع عربي).' }
    : { id: 'ar/keyphraseFound', score: 2, rating: 'bad', text: 'العبارة المفتاحية غير موجودة في المحتوى — لا بالشكل الحرفي ولا بالشكل المطبَّع.' });

  if (wc > 0) {
    if (dens >= 0.5 && dens <= 3) out.push({ id: 'ar/keyphraseDensity', score: 9, rating: 'good', text: 'كثافة العبارة ' + dens + '% — داخل النطاق المقبول (0.5–3%).' });
    else if (dens === 0) out.push({ id: 'ar/keyphraseDensity', score: 3, rating: 'bad', text: 'كثافة العبارة 0% — أضف العبارة في نص حقيقي لا في قائمة كلمات.' });
    else out.push({ id: 'ar/keyphraseDensity', score: 5, rating: 'ok', text: 'كثافة العبارة ' + dens + '% — ' + (dens < 0.5 ? 'قليلة جداً' : 'مرتفعة') + ' (النطاق 0.5–3%).' });
  }

  const first = firstParagraph(text);
  if (first) {
    out.push(hasPhrase(first, kw)
      ? { id: 'ar/keyphraseInIntro', score: 9, rating: 'good', text: 'العبارة موجودة في الفقرة الأولى.' }
      : { id: 'ar/keyphraseInIntro', score: 3, rating: 'bad', text: 'العبارة غير موجودة في الفقرة الأولى — أضفها في أول 100 كلمة.' });
  }

  const subs = subheadings(html);
  if (subs.length) {
    const inSub = subs.filter((h) => hasPhrase(h, kw)).length;
    out.push(inSub
      ? { id: 'ar/keyphraseInSubheadings', score: 9, rating: 'good', text: 'العبارة في ' + inSub + ' من ' + subs.length + ' عنواناً فرعياً.' }
      : { id: 'ar/keyphraseInSubheadings', score: 5, rating: 'ok', text: 'العبارة غير موجودة في أي عنوان فرعي (' + subs.length + ' عنواناً).' });
  }

  if (o.title) {
    out.push(hasPhrase(o.title, kw)
      ? { id: 'ar/keyphraseInTitle', score: 9, rating: 'good', text: 'العبارة موجودة في عنوان SEO.' }
      : { id: 'ar/keyphraseInTitle', score: 3, rating: 'bad', text: 'العبارة غير موجودة في عنوان SEO.' });
  }

  if (o.description) {
    out.push(hasPhrase(o.description, kw)
      ? { id: 'ar/keyphraseInDescription', score: 9, rating: 'good', text: 'العبارة موجودة في الوصف التعريفي.' }
      : { id: 'ar/keyphraseInDescription', score: 3, rating: 'bad', text: 'العبارة غير موجودة في الوصف التعريفي.' });
  }

  // Visual length: an estimate, deliberately labelled as such.
  const width = estimateWidthPx(o.title || '', 20);
  out.push(width <= 560
    ? { id: 'ar/titleWidthEstimate', score: 9, rating: 'good', text: 'عرض العنوان التقديري ' + width + 'px (الحد ≈ 560px).' }
    : { id: 'ar/titleWidthEstimate', score: 5, rating: 'ok', text: 'عرض العنوان التقديري ' + width + 'px يتجاوز ≈560px — قد يُقتطع في نتائج البحث (تقدير لا قياس).' });

  return out;
}

function stripTags(html) {
  return String(html || '')
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function firstParagraph(text) {
  const t = String(text || '');
  const idx = t.search(/\n{2,}|\.\s/);
  return t.slice(0, idx > 0 ? idx : Math.min(t.length, 400)).trim();
}

function subheadings(html) {
  const out = [];
  const re = /<h([23])[^>]*>([\s\S]*?)<\/h\1>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) out.push(stripTags(m[2]).trim());
  return out.filter(Boolean);
}

module.exports = { normalize, words, countPhrase, hasPhrase, wordCount, density, estimateWidthPx, arabicChecks, stripTags, subheadings };
