/**
 * Deterministic Arabic + English content intelligence over data that was already fetched.
 *
 * Hard constraints (deliberate, not limitations to be "fixed" later):
 *   - offline: no network, no model, no AI service, no file system
 *   - deterministic: same input -> byte-identical output. No Date.now(), no Math.random(),
 *     no Intl, no localeCompare; every list is sorted with a code-unit comparator.
 *   - honest: every finding carries `state`, so a caller can tell a fact about the supplied
 *     data (confirmed) from an inference (heuristic) from a check that had no data
 *     (needs_site / not_applicable) from something that is not implemented (unsupported).
 *
 * There are no imports on purpose: this module must not depend on the engine, the server or
 * any other module, so it can run in a worker, in a test, or in a package export unchanged.
 *
 * What this module is NOT: it does not crawl, does not fetch, does not call an LLM, does not
 * do semantic / embedding similarity, does not recognise entities, does not translate and does
 * not score readability. It reads text and counts things, and says which numbers are facts.
 */

// ---------------------------------------------------------------------------
// states
// ---------------------------------------------------------------------------

export const STATE = Object.freeze({
  CONFIRMED: 'confirmed',
  HEURISTIC: 'heuristic',
  NEEDS_SITE: 'needs_site',
  NOT_APPLICABLE: 'not_applicable',
  UNSUPPORTED: 'unsupported',
});

export const STATES = Object.freeze([
  STATE.CONFIRMED, STATE.HEURISTIC, STATE.NEEDS_SITE, STATE.NOT_APPLICABLE, STATE.UNSUPPORTED,
]);

/**
 * Algorithm limits, stated once, exported so the API and the UI can show them instead of
 * re-deriving them. Anything listed here is a known boundary of the measurement, not a bug.
 */
export const LIMITS = Object.freeze([
  'lexical only: terms and phrases are surface forms after light stemming; synonyms, translations and topics expressed with other words are not matched',
  'Arabic stemming is prefix-only (ال/وال/بال/كال/فال/لل, and و/ب/ل/ك/ف on words of 4+ letters); suffixes (plural, possessive) are not stripped',
  'a single-letter Arabic prefix can over-strip (بلاغ -> لاغ); display terms keep the surface form so the report stays readable',
  'sentence splitting cannot resolve the abbreviation/sentence-end ambiguity of "Inc." or "U.S."; counts can differ by one sentence around such text',
  'near-duplicate and similar-content similarity is 3-shingle Jaccard over stems: lexical, not semantic',
  'site-wide content comparison is capped (maxCompare pages, maxShingleTokens tokens per page, maxPairs pairs) and sets truncated=true when a cap was hit',
  'repeated-paragraph detection compares at most maxRepeatParagraphs paragraphs per page',
  'sections are derived from an explicit sections[] input or from markdown headings; an HTML document without those is one section',
  'no crawl, no fetch, no LLM, no translation, no entity extraction, no readability score, no language other than Arabic and English',
]);

// ---------------------------------------------------------------------------
// small deterministic helpers
// ---------------------------------------------------------------------------

const AR_LETTER = /[\u0621-\u064A\u0671-\u06D3]/;
const LATIN_LETTER = /[A-Za-z\u00C0-\u024F]/;
const ANY_LETTER = /[A-Za-z\u00C0-\u024F\u0621-\u064A\u0671-\u06D3]/;
const NUMERIC = /^[0-9]+$/;
const TOKEN_SRC = '[A-Za-z0-9\\u00C0-\\u024F\\u0621-\\u064A\\u0660-\\u0669\\u0671-\\u06D3\\u06F0-\\u06F9]+';

const AR_MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const AR_DIGITS = (() => {
  const map = new Map();
  for (let i = 0; i < 10; i++) {
    map.set(String.fromCharCode(0x0660 + i), String(i));
    map.set(String.fromCharCode(0x06f0 + i), String(i));
  }
  return map;
})();

/** Code-unit comparison: stable on every machine, independent of locale and ICU data. */
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const round1 = (x) => Math.round(x * 10) / 10;
const round3 = (x) => Math.round(x * 1000) / 1000;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v) => (typeof v === 'string' ? v : '');

function digitsToAscii(s) {
  // Fast path: most text has no Arabic-Indic digits, and rebuilding the string per token is
  // the single most expensive part of normalisation otherwise.
  if (!/[\u0660-\u0669\u06F0-\u06F9]/.test(s)) return s;
  let out = '';
  for (const ch of s) out += AR_DIGITS.has(ch) ? AR_DIGITS.get(ch) : ch;
  return out;
}

/** Orthographic normalisation only — no stemming, no stop-word removal. */
export function normalizeWord(input) {
  let w = str(input).replace(AR_MARKS, '').replace(/\u0640/g, '');
  w = digitsToAscii(w);
  w = w.replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627'); // آ أ إ ٱ -> ا
  w = w.replace(/\u0649/g, '\u064A'); // ى -> ي
  w = w.replace(/\u0629/g, '\u0647'); // ة -> ه
  w = w.replace(/\u06A9/g, '\u0643'); // ک -> ك
  w = w.replace(/[\u06CC\u06D2]/g, '\u064A'); // ی ے -> ي
  return w.toLowerCase();
}

function hasLetter(s) {
  return ANY_LETTER.test(s);
}

function scriptOf(word) {
  if (AR_LETTER.test(word)) return 'ar';
  if (LATIN_LETTER.test(word)) return 'en';
  return 'other';
}

function normalizeSpaces(s) {
  return s.replace(/[\s\u00A0]+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

const ENTITIES = {
  '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'",
  '&#39;': "'", '&#x27;': "'", '&mdash;': '\u2014', '&ndash;': '\u2013', '&hellip;': '\u2026',
  '&rsquo;': '\u2019', '&lsquo;': '\u2018', '&rdquo;': '\u201D', '&ldquo;': '\u201C',
};

export function decodeEntities(s) {
  return str(s)
    .replace(/&#(\d+);/g, (m, d) => {
      const n = Number(d);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    })
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => {
      const n = parseInt(h, 16);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    })
    .replace(/&[a-z]+;|&#\d+;|&#x[0-9a-f]+;/gi, (m) => (m in ENTITIES ? ENTITIES[m] : m));
}

/**
 * Turn already-fetched HTML into text that keeps block boundaries as blank lines, so paragraph
 * segmentation still works. Plain text is returned untouched (a "<" comparison is not markup).
 */
export function stripHtml(input) {
  if (typeof input !== 'string') return '';
  let s = input;
  if (!/<[a-z!/][^>]*>/i.test(s)) return s;
  s = s.replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<\s*(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/blockquote|\/td)\b[^>]*>/gi, '\n\n');
  s = s.replace(/<[^>]+>/g, ' ');
  return decodeEntities(s);
}

// ---------------------------------------------------------------------------
// language
// ---------------------------------------------------------------------------

/**
 * Majority-script detection over letters only (digits and punctuation do not vote).
 * ar/en when one script holds >= 80% of the letters, mixed in between, unknown when there
 * are no letters at all. Mixed content is never an error — it just gets both stop-word sets.
 */
export function detectLanguage(input) {
  const text = str(input);
  const arabic = (text.match(/[\u0621-\u064A\u0671-\u06D3]/g) || []).length;
  const latin = (text.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
  const letters = arabic + latin;
  if (!letters) return { lang: 'unknown', script: { arabic, latin, other: 0 }, confidence: 0 };
  const arShare = arabic / letters;
  const lang = arShare >= 0.8 ? 'ar' : arShare <= 0.2 ? 'en' : 'mixed';
  return {
    lang,
    script: { arabic, latin, other: 0 },
    confidence: round3(lang === 'mixed' ? Math.max(arShare, 1 - arShare) : arShare >= 0.5 ? arShare : 1 - arShare),
  };
}

// ---------------------------------------------------------------------------
// paragraphs and sentences
// ---------------------------------------------------------------------------

export function segmentParagraphs(input) {
  const raw = stripHtml(str(input)).replace(/\r\n?/g, '\n');
  if (!raw.trim()) return [];
  const blocks = raw.split(/\n[ \t]*\n+/);
  const parts = blocks.length > 1 ? blocks : raw.split(/\n+/);
  const out = [];
  for (const p of parts) {
    const t = normalizeSpaces(p);
    if (t) out.push(t);
  }
  return out;
}

const TERMINATOR = new Set(['.', '!', '?', '\u061F', '\u06D4', '\u2026']); // . ! ? ؟ ۔ …
const CLOSER = new Set(['"', '\u201D', '\u2019', '\u00BB', ')', ']', '}', '\u201F', '\u2033']);

// Abbreviations that are followed by another sentence fragment far more often than by a
// sentence end, so they never terminate (a documented approximation).
const ABBREV_NO_END = new Set([
  'e.g', 'i.e', 'eg', 'ie', 'cf', 'ibid', 'al', 'approx', 'u.s', 'u.k', 'u.s.a', 'a.m', 'p.m',
  'no', 'nos', 'fig', 'vol', 'p', 'pp', 'ed', 'eds', 'resp',
]);
// Abbreviations that end a sentence when the next significant character starts a new one.
const ABBREV_MAY_END = new Set(['etc', 'vs', 'ch', 'sec', 'art', 'inc', 'ltd', 'co', 'corp', 'dept', 'est', 'min', 'max', 'jr', 'sr']);
// Titles: never end a sentence when a name follows.
const ABBREV_TITLE = new Set(['dr', 'mr', 'mrs', 'ms', 'prof', 'st', 'mt', 'messrs', 'gen', 'col', 'lt', 'sgt']);

function isTerminator(ch) {
  return TERMINATOR.has(ch);
}

function tokenBefore(s, i) {
  let j = i;
  while (j > 0 && /[A-Za-z0-9.\u0600-\u06FF]/.test(s[j - 1])) j--;
  return s.slice(j, i);
}

function nextSignificant(s, i) {
  let j = i;
  while (j < s.length && (/\s/.test(s[j]) || CLOSER.has(s[j]) || isTerminator(s[j]))) j++;
  return j < s.length ? s[j] : '';
}

function isDotBoundary(s, i) {
  const prev = s[i - 1];
  const next = s[i + 1];
  if (prev >= '0' && prev <= '9' && next >= '0' && next <= '9') return false; // decimal 3.5
  const word = tokenBefore(s, i).replace(/\.+$/, '').toLowerCase();
  if (!word) return true;
  const after = nextSignificant(s, i + 1);
  if (ABBREV_NO_END.has(word)) return false;
  if (ABBREV_TITLE.has(word)) return !(after && (/[A-Z\u00C0-\u024F]/.test(after) || /[0-9]/.test(after)));
  if (ABBREV_MAY_END.has(word)) return !(after && /[A-Z\u00C0-\u024F]/.test(after));
  if (word.length === 1) return !(after && /[A-Z\u00C0-\u024F]/.test(after)); // initial: J. Smith
  return true;
}

function scanSentences(paragraph) {
  const s = paragraph;
  const out = [];
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (!isTerminator(ch)) continue;
    if (ch === '.' && !isDotBoundary(s, i)) continue;
    let j = i + 1;
    while (j < s.length && (isTerminator(s[j]) || CLOSER.has(s[j]))) j++;
    if (j < s.length && !/\s/.test(s[j])) continue; // inside a token: 3.5, example.com, a.b
    const piece = normalizeSpaces(s.slice(start, j));
    if (piece && hasLetter(piece)) out.push(piece);
    start = j;
    i = j - 1;
  }
  const tail = normalizeSpaces(s.slice(start));
  if (tail && hasLetter(tail)) out.push(tail);
  return out;
}

export function segmentSentences(input) {
  const out = [];
  for (const p of segmentParagraphs(input)) {
    for (const s of scanSentences(p)) out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------------------
// stop words
// ---------------------------------------------------------------------------

const AR_STOP_SRC = `في من الى علي عن مع هذا هذه هذان هاتان ذلك تلك اولئك الذى التي الذين اللاتي اللواتي
ما ماذا لماذا كيف متى اين هل اي كل بعض غير بين عند حول خلال دون ضد نحو حتى منذ ثم او ام اما لكن بل
لا لم لن ليس ليست قد كان كانت كانوا يكون تكون كون هو هي هم هن هما انت انتم انتما انا نحن اياه
له لها لهم لهن لنا لكم لكي به بها بهم بهن بنا بكم فيه فيها فيهم فيهن فينا منا منه منها منهم منهن
عليه عليها عليهم عليهن علينا اليه اليها اليهم اليكن الي اسفل اعلي امام خلف تحت فوق ايضا ايضاً
فقط سوف الان الآن تم يتم وقد وكان وكانت وهو وهي وان وانها انه انها اذ اذا اذن الا سوي سوى
نفس ذات جميع كافه كافة عده عدة حوالي تقريبا اكثر اقل جدا حين وقت هناك هنا عليها اليه`;

const EN_STOP_SRC = `a an the and or but if then than so as of to in on at for from with by
is are was were be been being am it its it's this that these those there here
we you they he she i me us them him her his their our your my mine yours
not no nor do does did done has have had having can could will would should may might must shall
which who whom whose what when where why how all any both each every few more most much many other some such only
own same too very just also another against because while though although whether ever never always
often sometimes still yet else without within across along around behind below beside beyond despite
except inside outside since toward towards upon into over under about after before between during
through up down out off again once s t don now per via etc e g eg ie i.e e.g`;

const STOP_NORM = new Set();
const STOP_STEM = new Set();

function stemWord(word) {
  if (!word) return word;
  if (AR_LETTER.test(word)) return stemArabic(word);
  if (LATIN_LETTER.test(word)) return stemEnglish(word);
  return word;
}

const AR_LONG_PREFIX = ['وال', 'بال', 'كال', 'فال', 'ال', 'لل'];
const AR_SHORT_PREFIX = ['و', 'ب', 'ل', 'ك', 'ف'];

/** Prefix-only Arabic stemmer: strips the article and the preposition/conjunction clusters. */
function stemArabic(w) {
  let s = w;
  for (const p of AR_LONG_PREFIX) {
    if (s.startsWith(p) && s.length - p.length >= 2) { s = s.slice(p.length); break; }
  }
  if (s.length >= 4 && AR_SHORT_PREFIX.includes(s[0]) && s.length - 1 >= 3) {
    const rest = s.slice(1);
    if (!STOP_NORM.has(rest) || rest.length >= 3) s = rest;
  }
  return s;
}

/** Conservative English stemmer: plural, -ing, -ed, -ly, -ied -> -y. */
function stemEnglish(w) {
  if (w.length <= 3) return w;
  let s = w;
  if (s.length > 4 && /ied$/.test(s)) s = s.slice(0, -3) + 'y';
  else if (s.length > 4 && /(ches|shes|xes|ses|zes|oes)$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && /s$/.test(s) && !/(ss|us|is)$/.test(s)) s = s.slice(0, -1);
  if (s.length > 5 && /ing$/.test(s)) s = s.slice(0, -3);
  else if (s.length > 4 && /ed$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 5 && /ly$/.test(s)) s = s.slice(0, -2);
  return s;
}

// Built after the stemmers are declared: the stem set needs stemWord(), and stemArabic()
// reads STOP_NORM when it runs, so this must execute before any public call.
for (const w of AR_STOP_SRC.split(/\s+/).concat(EN_STOP_SRC.split(/\s+/))) {
  const n = normalizeWord(w);
  if (!n) continue;
  STOP_NORM.add(n);
  STOP_STEM.add(stemWord(n));
}

export function stem(token) {
  return stemWord(normalizeWord(token));
}

export function isStopWord(token) {
  const n = normalizeWord(token);
  if (!n) return true;
  return STOP_NORM.has(n) || STOP_STEM.has(n);
}

export function stopWords(lang) {
  const ar = AR_STOP_SRC.split(/\s+/).filter(Boolean).map(normalizeWord);
  const en = EN_STOP_SRC.split(/\s+/).filter(Boolean).map(normalizeWord);
  const pick = lang === 'ar' ? ar : lang === 'en' ? en : ar.concat(en);
  return Object.freeze([...new Set(pick)].sort(cmp));
}

// ---------------------------------------------------------------------------
// tokens
// ---------------------------------------------------------------------------

function makeToken(surface, sentenceIndex) {
  const norm = normalizeWord(surface);
  const numeric = NUMERIC.test(norm);
  const stem = numeric ? norm : stemWord(norm);
  return {
    surface,
    norm,
    stem,
    numeric,
    script: scriptOf(norm),
    stop: numeric ? false : STOP_NORM.has(norm) || STOP_STEM.has(stem) || isPrefixedStop(norm),
    sentence: sentenceIndex,
  };
}

/**
 * "وكل", "وفي", "ومن" are a conjunction plus a stop word: the whole token is a stop word even
 * though the prefix stemmer leaves it alone. Checked here rather than in the stemmer so that
 * only function words are dropped, never a real noun that happens to start with و/ب/ل.
 */
function isPrefixedStop(norm) {
  const c = norm[0];
  if (c !== '\u0648' && c !== '\u0628' && c !== '\u0644' && c !== '\u0643' && c !== '\u0641' && c !== '\u0627') return false;
  for (const p of AR_LONG_PREFIX.concat(AR_SHORT_PREFIX)) {
    if (norm.length > p.length && norm.startsWith(p) && (STOP_NORM.has(norm.slice(p.length)) || STOP_STEM.has(norm.slice(p.length)))) return true;
  }
  return false;
}

export function tokenize(input) {
  const text = stripHtml(str(input));
  const out = [];
  const sentences = segmentSentences(text);
  for (let si = 0; si < sentences.length; si++) {
    const re = new RegExp(TOKEN_SRC, 'g');
    let m;
    while ((m = re.exec(sentences[si])) !== null) {
      out.push(makeToken(m[0], si));
    }
  }
  return out;
}

function toTokens(input) {
  if (Array.isArray(input)) return input;
  return tokenize(input);
}

/**
 * Language of an already-tokenised input: counted from the token scripts, so a caller that
 * passes tokens does not pay for re-joining the text and re-running the script regexes.
 */
function langOfInput(input, tokens) {
  if (!Array.isArray(input)) return detectLanguage(str(input)).lang;
  let ar = 0;
  let en = 0;
  for (const t of tokens) {
    if (t.script === 'ar') ar++;
    else if (t.script === 'en') en++;
  }
  const letters = ar + en;
  if (!letters) return 'unknown';
  const share = ar / letters;
  return share >= 0.8 ? 'ar' : share <= 0.2 ? 'en' : 'mixed';
}

function wordCount(tokens) {
  let n = 0;
  for (const t of tokens) if (hasLetter(t.surface)) n++;
  return n;
}

// ---------------------------------------------------------------------------
// terms, phrases, topics
// ---------------------------------------------------------------------------

/**
 * Meaningful terms: stop words dropped, digits dropped, counted on the light stem, displayed
 * with the earliest surface form seen (deterministic, readable in Arabic).
 */
export function extractTerms(input, opts = {}) {
  const tokens = toTokens(input);
  const max = num(opts.maxTerms) || 30;
  const byStem = new Map();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.numeric || t.stop || !hasLetter(t.surface)) continue;
    if (t.stem.length < 2) continue;
    let row = byStem.get(t.stem);
    if (!row) {
      row = { term: t.surface, stem: t.stem, count: 0, first: i };
      byStem.set(t.stem, row);
    }
    row.count++;
  }
  const words = wordCount(tokens) || 1;
  const terms = [...byStem.values()]
    .sort((a, b) => b.count - a.count || a.first - b.first || cmp(a.stem, b.stem))
    .slice(0, max)
    .map((r) => ({ term: r.term, stem: r.stem, count: r.count, tfPct: round1((100 * r.count) / words) }));
  return { lang: langOfInput(input, tokens), terms };
}

/**
 * Repeating 2- and 3-term phrases. Windows never cross a sentence, never contain a stop word
 * or a bare number, and a shorter phrase is dropped when it is fully contained in a longer
 * phrase with the same count (so "content management system" hides "management system").
 */
export function extractPhrases(input, opts = {}) {
  const tokens = toTokens(input).filter((t) => hasLetter(t.surface) || t.numeric);
  const minCount = num(opts.minPhraseCount) || 2;
  const max = num(opts.maxPhrases) || 20;
  const counts = new Map();
  const surfaceOf = new Map();
  for (let n = 2; n <= 3; n++) {
    for (let i = 0; i + n <= tokens.length; i++) {
      const win = tokens.slice(i, i + n);
      if (win[0].sentence !== win[n - 1].sentence) continue;
      let ok = true;
      for (const t of win) {
        if (t.stop || t.numeric || t.stem.length < 2) { ok = false; break; }
      }
      if (!ok) continue;
      const key = win.map((t) => t.stem).join(' ');
      counts.set(key, (counts.get(key) || 0) + 1);
      if (!surfaceOf.has(key)) surfaceOf.set(key, win.map((t) => t.surface).join(' '));
    }
  }
  const kept = [];
  for (const [key, count] of counts) {
    if (count < minCount) continue;
    const words = key.split(' ');
    kept.push({ key, count, words: words.length, phrase: surfaceOf.get(key) });
  }
  const longer = new Map(kept.map((p) => [p.key, p]));
  const phrases = kept
    .filter((p) => {
      if (p.words !== 2) return true;
      for (const q of longer.values()) {
        if (q.words === 3 && q.count === p.count && (' ' + q.key + ' ').includes(' ' + p.key + ' ')) return false;
      }
      return true;
    })
    .sort((a, b) => b.count - a.count || b.words - a.words || cmp(a.key, b.key))
    .slice(0, max)
    .map((p) => ({ phrase: p.phrase, stem: p.key, count: p.count, words: p.words }));
  return { lang: langOfInput(input, tokens), phrases };
}

/**
 * Key topics: a deterministic ranking, so it is reported as `heuristic`. A phrase outranks a
 * single term of the same count because repeated word pairs carry the topic more often.
 */
export function extractTopics(input, opts = {}) {
  const max = num(opts.maxTopics) || 5;
  const tokens = toTokens(input);
  const { terms } = extractTerms(tokens, { maxTerms: 40 });
  const { phrases } = extractPhrases(tokens, { maxPhrases: 20 });
  const rows = [];
  for (const p of phrases) rows.push({ topic: p.phrase, kind: 'phrase', weight: p.count * 2 + p.words, stem: p.stem });
  for (const t of terms) rows.push({ topic: t.term, kind: 'term', weight: t.count, stem: t.stem });
  rows.sort((a, b) => b.weight - a.weight || (a.kind === b.kind ? 0 : a.kind === 'phrase' ? -1 : 1) || cmp(a.stem, b.stem));
  const seen = new Set();
  const topics = [];
  for (const r of rows) {
    if (seen.has(r.stem)) continue;
    seen.add(r.stem);
    topics.push({ topic: r.topic, kind: r.kind, weight: r.weight });
    if (topics.length >= max) break;
  }
  return { lang: langOfInput(input, tokens), topics };
}

// ---------------------------------------------------------------------------
// similarity
// ---------------------------------------------------------------------------

function shinglesOfStems(stems, size = 3) {
  const set = new Set();
  if (stems.length === 0) return set;
  if (stems.length < size) {
    set.add(stems.join(' '));
    return set;
  }
  for (let i = 0; i + size <= stems.length; i++) set.add(stems.slice(i, i + size).join(' '));
  return set;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const small = a.size <= b.size ? a : b;
  const big = small === a ? b : a;
  for (const x of small) if (big.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union ? inter / union : 0;
}

/** FNV-1a over UTF-16 code units: deterministic across machines and runs. */
function hash32(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Sorted 32-bit hashes of a shingle set, for the cheap intersection prefilter. */
function hashList(set) {
  const out = new Int32Array(set.size);
  let i = 0;
  for (const s of set) out[i++] = hash32(s);
  return out.sort();
}

function hashOverlap(a, b) {
  let i = 0;
  let j = 0;
  let n = 0;
  while (i < a.length && j < b.length) {
    if (a[i] < b[j]) i++;
    else if (a[i] > b[j]) j++;
    else { n++; i++; j++; }
  }
  return n;
}

/** Public: similarity of two texts on stem 3-shingles (0..1). Lexical, never semantic. */
export function similarity(a, b, size = 3) {
  return round3(jaccard(shinglesOfStems(tokenize(str(a)).map((t) => t.stem), size), shinglesOfStems(tokenize(str(b)).map((t) => t.stem), size)));
}

// ---------------------------------------------------------------------------
// findings
// ---------------------------------------------------------------------------

function finding(id, state, detail, extra = {}) {
  const out = { id, state, detail };
  if (extra.count !== undefined) out.count = extra.count;
  if (extra.edges !== undefined) out.edges = extra.edges;
  if (extra.items !== undefined) out.items = extra.items;
  if (extra.truncated === true) out.truncated = true;
  return out;
}

// ---------------------------------------------------------------------------
// single page
// ---------------------------------------------------------------------------

function splitSections(text, explicit) {
  if (Array.isArray(explicit) && explicit.length) {
    const out = [];
    for (let i = 0; i < explicit.length; i++) {
      const s = explicit[i] && typeof explicit[i] === 'object' ? explicit[i] : {};
      const name = normalizeSpaces(str(s.name || s.id || s.heading || 'section ' + (i + 1))) || 'section ' + (i + 1);
      out.push({ name, text: str(s.text || s.content || s.html) });
    }
    return out;
  }
  const lines = String(text).split('\n');
  const isHeading = (l) => /^#{1,6}\s+\S/.test(l.trim());
  if (!lines.some(isHeading)) return [{ name: 'content', text }];
  const out = [];
  let name = 'content';
  let buf = [];
  const flush = () => {
    if (buf.length) out.push({ name, text: buf.join('\n') });
    buf = [];
  };
  for (const line of lines) {
    if (isHeading(line)) {
      flush();
      name = normalizeSpaces(line.trim().replace(/^#{1,6}\s+/, '')).slice(0, 80) || 'content';
      continue;
    }
    buf.push(line);
  }
  flush();
  if (!out.length) return [{ name: 'content', text }];
  return out;
}

function sourceOf(input) {
  if (typeof input === 'string') return { ok: true, text: input, sections: null };
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const raw = typeof input.content === 'string' ? input.content : typeof input.html === 'string' ? input.html : null;
    if (raw === null) {
      return { ok: false, reason: 'content is missing: expected a string in content (or html), received ' + describe(input.content === undefined ? input.html : input.content) };
    }
    return { ok: true, text: raw, sections: input.sections || null, keyphrase: str(input.keyphrase) };
  }
  return { ok: false, reason: 'content must be a string or an object with a content string, received ' + describe(input) };
}

function describe(v) {
  if (v === null) return 'null';
  if (v === undefined) return 'undefined';
  return Array.isArray(v) ? 'an array' : 'a ' + typeof v;
}

function emptyReport(reason, extra = {}) {
  const na = STATE.NOT_APPLICABLE;
  return Object.assign({
    state: na,
    lang: 'unknown',
    language: { lang: 'unknown', script: { arabic: 0, latin: 0, other: 0 }, confidence: 0 },
    inventory: { paragraphs: 0, sentences: 0, words: 0, characters: 0, tokens: 0, sections: 0 },
    terms: [],
    phrases: [],
    topics: [],
    coverage: { primaryPhrase: null, paragraphs: 0, covered: 0, pct: 0, sections: [], byTerm: [], byPhrase: [] },
    repeats: [],
    findings: [
      finding('content/segmentation', na, reason),
      finding('content/terms', na, reason),
      finding('content/phrases', na, reason),
      finding('content/topics', na, reason),
      finding('content/coverage', na, reason),
      finding('content/repeated-paragraphs', na, reason),
      finding('content/semantic-similarity', STATE.UNSUPPORTED, 'semantic similarity (embeddings, NER, translation) is not implemented; every number here is lexical'),
    ],
  }, extra);
}

/**
 * Analyse one already-fetched page.
 *
 * @param {string|{content?:string, html?:string, keyphrase?:string, sections?:Array}} input
 * @param {{keyphrase?:string, minPhraseCount?:number, maxTerms?:number, repeatThreshold?:number, maxRepeatParagraphs?:number}} [opts]
 */
export function analyzeContent(input, opts = {}) {
  const src = sourceOf(input);
  if (!src.ok) return emptyReport(src.reason);

  const text = stripHtml(src.text).replace(/\r\n?/g, '\n');
  if (!text.trim()) return emptyReport('content is empty after normalisation, so nothing can be measured');

  const language = detectLanguage(text);
  const sections = splitSections(text, src.sections);
  const sectionParagraphs = sections.map((s) => segmentParagraphs(s.text));
  const paragraphs = [];
  const paragraphSection = [];
  const sentences = [];
  for (let si = 0; si < sectionParagraphs.length; si++) {
    for (const p of sectionParagraphs[si]) {
      paragraphSection.push(si);
      paragraphs.push(p);
      for (const s of scanSentences(p)) sentences.push(s);
    }
  }
  if (!paragraphs.length) return emptyReport('content has no paragraphs after segmentation');

  const tokens = [];
  for (let si = 0; si < sentences.length; si++) {
    const re = new RegExp(TOKEN_SRC, 'g');
    let m;
    while ((m = re.exec(sentences[si])) !== null) tokens.push(makeToken(m[0], si));
  }
  const words = wordCount(tokens);
  // Punctuation, bare numbers and emoji are not analysable content: say so instead of
  // returning a "confirmed" report full of zeros.
  if (!words) return emptyReport('content has no words after normalisation (only punctuation, digits or symbols)');

  const termRows = extractTerms(tokens, { maxTerms: num(opts.maxTerms) || 30 }).terms;
  const phraseRows = extractPhrases(tokens, { minPhraseCount: num(opts.minPhraseCount) || 2, maxPhrases: num(opts.maxPhrases) || 20 }).phrases;
  const topics = extractTopics(tokens, { maxTopics: num(opts.maxTopics) || 5 }).topics;

  const explicitKeyphrase = normalizeSpaces(str(opts.keyphrase || src.keyphrase || ''));
  const primaryPhrase = explicitKeyphrase || (phraseRows[0] && phraseRows[0].phrase) || (termRows[0] && termRows[0].term) || null;
  const paragraphsStems = paragraphs.map((p) => tokenize(p).map((t) => t.stem));

  const coverage = buildCoverage({
    paragraphs,
    paragraphSection,
    sections,
    paragraphsStems,
    primaryPhrase,
    terms: termRows,
    phrases: phraseRows,
  });

  const repeats = findRepeatedParagraphs(paragraphs, opts);

  const findings = [];
  findings.push(finding('content/language', STATE.CONFIRMED,
    'majority script is ' + language.lang + ' (' + language.script.arabic + ' Arabic letters, ' + language.script.latin + ' Latin letters)'));
  findings.push(finding('content/segmentation', STATE.CONFIRMED,
    paragraphs.length + ' paragraphs, ' + sentences.length + ' sentences, ' + words + ' words across ' + sections.length + ' section(s)',
    { count: sentences.length }));
  findings.push(finding('content/terms', STATE.CONFIRMED,
    termRows.length
      ? 'top terms: ' + termRows.slice(0, 5).map((t) => t.term + ' x' + t.count).join(', ')
      : 'no meaningful term survived stop-word and digit filtering',
    { count: termRows.length }));
  findings.push(finding('content/phrases', STATE.CONFIRMED,
    phraseRows.length
      ? 'repeating phrases: ' + phraseRows.slice(0, 3).map((p) => p.phrase + ' x' + p.count).join(', ')
      : 'no 2- or 3-term phrase repeats in this content',
    { count: phraseRows.length }));
  findings.push(finding('content/topics', STATE.HEURISTIC,
    topics.length
      ? 'ranked by repeat weight, not by meaning: ' + topics.map((t) => t.topic).join(', ')
      : 'no topic candidate: the content has no repeating meaningful term',
    { count: topics.length }));

  if (!primaryPhrase) {
    findings.push(finding('content/coverage', STATE.NOT_APPLICABLE,
      'no keyphrase was supplied and none could be derived, so coverage cannot be computed'));
  } else {
    findings.push(finding('content/coverage', STATE.CONFIRMED,
      '"' + primaryPhrase + '" appears in ' + coverage.covered + ' of ' + coverage.paragraphs + ' paragraphs (' + coverage.pct + '%)'
      + (explicitKeyphrase ? '' : ' — derived from the content, not supplied by the caller'),
      { count: coverage.covered }));
  }

  if (paragraphs.length < 2) {
    findings.push(finding('content/repeated-paragraphs', STATE.NOT_APPLICABLE,
      'repeated-paragraph detection needs at least 2 paragraphs; this content has ' + paragraphs.length));
  } else if (!repeats.rows.length) {
    findings.push(finding('content/repeated-paragraphs', STATE.CONFIRMED,
      'no paragraph repeats itself or any other paragraph above the similarity threshold', { count: 0 }));
  } else {
    const exact = repeats.rows.filter((r) => r.state === STATE.CONFIRMED).length;
    const near = repeats.rows.length - exact;
    findings.push(finding('content/repeated-paragraphs', near ? STATE.HEURISTIC : STATE.CONFIRMED,
      exact + ' identical paragraph pair(s) and ' + near + ' lexical near-duplicate pair(s); similarity is 3-shingle Jaccard over stems',
      { count: repeats.rows.length, truncated: repeats.truncated }));
  }
  findings.push(finding('content/semantic-similarity', STATE.UNSUPPORTED,
    'semantic similarity (embeddings, NER, translation) is not implemented; every number here is lexical'));

  return {
    state: STATE.CONFIRMED,
    lang: language.lang,
    language,
    inventory: {
      paragraphs: paragraphs.length,
      sentences: sentences.length,
      words,
      characters: text.length,
      tokens: tokens.length,
      sections: sections.length,
      terms: termRows.length,
      phrases: phraseRows.length,
    },
    sections: sections.map((s, i) => ({ name: s.name, paragraphs: sectionParagraphs[i].length })),
    terms: termRows,
    phrases: phraseRows,
    topics,
    coverage,
    repeats: repeats.rows,
    repeatTruncated: repeats.truncated,
    findings,
  };
}

function containsPhrase(paragraphStems, phraseStems) {
  if (!phraseStems.length) return 0;
  let hits = 0;
  for (let i = 0; i + phraseStems.length <= paragraphStems.length; i++) {
    let ok = true;
    for (let j = 0; j < phraseStems.length; j++) {
      if (paragraphStems[i + j] !== phraseStems[j]) { ok = false; break; }
    }
    if (ok) hits++;
  }
  return hits;
}

function buildCoverage(input) {
  const { paragraphs, paragraphSection, sections, paragraphsStems, primaryPhrase, terms, phrases } = input;
  const empty = { primaryPhrase, paragraphs: paragraphs.length, covered: 0, pct: 0, sections: [], byTerm: [], byPhrase: [] };
  if (!paragraphs.length) return empty;

  const kpStems = tokenize(primaryPhrase).filter((t) => !t.numeric).map((t) => t.stem);
  const coveredFlags = paragraphsStems.map((stems) => (kpStems.length ? containsPhrase(stems, kpStems) > 0 : false));
  const covered = coveredFlags.filter(Boolean).length;

  const sectionRows = sections.map((s, i) => {
    const idx = [];
    for (let p = 0; p < paragraphSection.length; p++) if (paragraphSection[p] === i) idx.push(p);
    const hit = idx.filter((p) => coveredFlags[p]).length;
    return {
      name: s.name,
      paragraphs: idx.length,
      covered: hit,
      pct: idx.length ? round1((100 * hit) / idx.length) : 0,
    };
  });

  const sectionOfParagraph = (p) => (sections[paragraphSection[p]] || { name: 'content' }).name;

  const byTerm = terms.slice(0, 8).map((t) => {
    const stem = tokenize(t.term).map((x) => x.stem);
    const idx = [];
    for (let p = 0; p < paragraphsStems.length; p++) {
      if (containsPhrase(paragraphsStems[p], stem) > 0) idx.push(p);
    }
    const names = [...new Set(idx.map(sectionOfParagraph))].sort(cmp);
    return { term: t.term, occurrences: t.count, paragraphs: idx, sections: names };
  });

  const byPhrase = phrases.slice(0, 5).map((ph) => {
    const stem = ph.stem.split(' ');
    const idx = [];
    for (let p = 0; p < paragraphsStems.length; p++) {
      if (containsPhrase(paragraphsStems[p], stem) > 0) idx.push(p);
    }
    const names = [...new Set(idx.map(sectionOfParagraph))].sort(cmp);
    return { phrase: ph.phrase, occurrences: ph.count, paragraphs: idx, sections: names };
  });

  return {
    primaryPhrase,
    paragraphs: paragraphs.length,
    covered,
    pct: round1((100 * covered) / paragraphs.length),
    sections: sectionRows,
    byTerm,
    byPhrase,
  };
}

function findRepeatedParagraphs(paragraphs, opts) {
  const threshold = typeof opts.repeatThreshold === 'number' ? opts.repeatThreshold : 0.6;
  const minWords = num(opts.minRepeatWords) || 6;
  const maxParagraphs = num(opts.maxRepeatParagraphs) || 300;
  const maxPairs = num(opts.maxRepeatPairs) || 20000;

  const pool = [];
  for (let i = 0; i < paragraphs.length && pool.length < maxParagraphs; i++) {
    const p = paragraphs[i];
    const stems = tokenize(p).map((t) => t.stem);
    if (stems.length < minWords) continue;
    pool.push({ index: i, stems, shingles: shinglesOfStems(stems), key: stems.join(' ') });
  }
  const truncated = paragraphs.length > maxParagraphs;
  const rows = [];
  let pairs = 0;
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      if (++pairs > maxPairs) {
        return { rows: finish(rows), truncated: true };
      }
      let state = null;
      let score = 0;
      if (pool[i].key === pool[j].key) {
        state = STATE.CONFIRMED;
        score = 1;
      } else {
        const sim = jaccard(pool[i].shingles, pool[j].shingles);
        if (sim >= threshold) {
          state = STATE.HEURISTIC;
          score = round3(sim);
        }
      }
      if (state) {
        rows.push({
          a: pool[i].index,
          b: pool[j].index,
          similarity: score,
          state,
          detail: state === STATE.CONFIRMED ? 'identical text after stemming' : 'lexical overlap ' + score,
        });
      }
    }
  }
  return { rows: finish(rows), truncated };

  function finish(list) {
    return list.sort((x, y) => y.similarity - x.similarity || x.a - y.a || x.b - y.b);
  }
}

// ---------------------------------------------------------------------------
// site-wide (array of already-fetched pages)
// ---------------------------------------------------------------------------

const MAX_ITEMS = 20;

function pageModel(page, index) {
  const url = normalizeSpaces(str(page.url || page.path || page.slug)) || 'page ' + (index + 1);
  const title = normalizeSpaces(str(page.title));
  const description = normalizeSpaces(str(page.description || page.metaDescription || page.meta_description));
  const rawText = typeof page.content === 'string' ? page.content : typeof page.html === 'string' ? page.html : '';
  const hasContent = Boolean(rawText && rawText.trim());
  const text = hasContent ? stripHtml(rawText) : '';
  const tokens = hasContent ? tokenize(text) : [];
  const stems = tokens.map((t) => t.stem);
  const hasLinks = Array.isArray(page.internal) || Array.isArray(page.links) || Array.isArray(page.internalLinks);
  const links = hasLinks ? (page.internal || page.links || page.internalLinks || []).map(str).filter(Boolean) : null;
  const terms = hasContent ? extractTerms(tokens, { maxTerms: 12 }).terms : [];
  const phrases = hasContent ? extractPhrases(tokens, { minPhraseCount: 2, maxPhrases: 8 }).phrases : [];
  return {
    index,
    url,
    title,
    description,
    hasTitle: Boolean(title),
    hasDescription: Boolean(description),
    hasContent,
    text,
    words: wordCount(tokens),
    stems,
    key: stems.join(' '),
    terms,
    phrases,
    topPhrase: phrases.length ? phrases[0].phrase : null,
    topics: phrases.slice(0, 3).map((p) => p.phrase),
    hasLinks,
    links,
  };
}

function keyOfUrl(href, base) {
  let path;
  try {
    path = new URL(href, 'https://youst.invalid' + (base.startsWith('/') ? base : '/' + base)).pathname;
  } catch {
    path = String(href).split('#')[0].split('?')[0];
  }
  let p;
  try { p = decodeURIComponent(path); } catch { p = path; }
  p = p.replace(/\/index\.html?$/i, '/').replace(/\/+$/, '');
  return p || '/';
}

function groupBy(rows, keyFn) {
  const m = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (!k) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return [...m.entries()].map(([key, items]) => ({ key, items }));
}

function byCountThenKey(a, b) {
  return b.items.length - a.items.length || cmp(a.key, b.key);
}

/**
 * Site-wide checks over an array of already-fetched pages.
 *
 * No crawl happens here: the caller supplies the pages and, when it wants the link graph, the
 * internal links of each page. A check that cannot run says so instead of guessing:
 *   - fewer than 2 pages -> needs_site
 *   - no page supplied a title / description / content / link list -> not_applicable for that
 *     individual check, with the missing input named in `detail`
 */
export function analyzeSite(pages, opts = {}) {
  const supplied = Array.isArray(pages) ? pages : [];
  const invalid = supplied.filter((p) => !p || typeof p !== 'object' || Array.isArray(p)).length;
  const models = supplied.map((p, i) => (p && typeof p === 'object' && !Array.isArray(p) ? pageModel(p, i) : null)).filter(Boolean);
  const enough = models.length >= 2;
  const findings = [];
  const emptyResult = {
    duplicateTitles: [], duplicateDescriptions: [], duplicateContent: [], nearDuplicateContent: [], similarContent: [],
    cannibalization: [], orphans: [], cornerstone: [], termDocumentFrequency: [],
  };

  const notEnough = (what) => finding(
    'site/' + what,
    STATE.NEEDS_SITE,
    'a site-wide ' + what.replace(/-/g, ' ') + ' check needs at least 2 pages; '
      + (models.length === 0
        ? (supplied.length ? 'the ' + supplied.length + ' supplied entr' + (supplied.length === 1 ? 'y is not a page object' : 'ies are not page objects') : 'the page inventory is empty (0 pages supplied)')
        : models.length + ' page supplied'),
    { count: 0, items: [] },
  );

  findings.push(finding('site/inventory', enough ? STATE.CONFIRMED : STATE.NEEDS_SITE,
    supplied.length === 0
      ? 'the page inventory is empty (0 pages supplied)'
      : models.length + ' usable page(s) of ' + supplied.length + ' supplied entr' + (supplied.length === 1 ? 'y' : 'ies')
        + (invalid ? ', ' + invalid + ' ignored (not a page object)' : ''),
    { count: models.length }));

  // ---- duplicate titles -----------------------------------------------------
  if (!enough) findings.push(notEnough('duplicate-titles'));
  else if (!models.some((m) => m.hasTitle)) {
    findings.push(finding('site/duplicate-titles', STATE.NOT_APPLICABLE, 'no page supplied a title, so titles cannot be compared', { count: 0, items: [] }));
  } else {
    const groups = groupBy(models, (m) => (m.hasTitle ? m.title.toLowerCase() : '')).filter((g) => g.items.length > 1).sort(byCountThenKey);
    findings.push(finding('site/duplicate-titles', STATE.CONFIRMED,
      groups.length ? groups.length + ' title(s) used by more than one page' : 'no two pages share a title',
      {
        count: groups.length,
        items: groups.slice(0, MAX_ITEMS).map((g) => ({ key: g.key, count: g.items.length, urls: g.items.map((m) => m.url) })),
      }));
  }

  // ---- duplicate descriptions ----------------------------------------------
  if (!enough) findings.push(notEnough('duplicate-descriptions'));
  else if (!models.some((m) => m.hasDescription)) {
    findings.push(finding('site/duplicate-descriptions', STATE.NOT_APPLICABLE, 'no page supplied a description, so descriptions cannot be compared', { count: 0, items: [] }));
  } else {
    const groups = groupBy(models, (m) => (m.hasDescription ? m.description.toLowerCase() : '')).filter((g) => g.items.length > 1).sort(byCountThenKey);
    findings.push(finding('site/duplicate-descriptions', STATE.CONFIRMED,
      groups.length ? groups.length + ' description(s) used by more than one page' : 'no two pages share a description',
      {
        count: groups.length,
        items: groups.slice(0, MAX_ITEMS).map((g) => ({ key: g.key, count: g.items.length, urls: g.items.map((m) => m.url) })),
      }));
  }

  // ---- exact and near duplicate content ------------------------------------
  let duplicateContent = [];
  let nearContent = [];
  let similarContent = [];
  const withContent = models.filter((m) => m.hasContent);
  if (!enough) {
    findings.push(notEnough('duplicate-content'));
    findings.push(notEnough('near-duplicate-content'));
    findings.push(notEnough('similar-content'));
  } else if (withContent.length < 2) {
    const why = 'content was supplied for ' + withContent.length + ' page(s); content comparison needs at least 2';
    findings.push(finding('site/duplicate-content', STATE.NOT_APPLICABLE, why, { count: 0, items: [] }));
    findings.push(finding('site/near-duplicate-content', STATE.NOT_APPLICABLE, why, { count: 0, items: [] }));
    findings.push(finding('site/similar-content', STATE.NOT_APPLICABLE, why, { count: 0, items: [] }));
  } else {
    const maxCompare = num(opts.maxCompare) || 800;
    const pool = withContent.slice(0, maxCompare);
    const truncated = withContent.length > pool.length;
    const exactGroups = groupBy(pool, (m) => m.key).filter((g) => g.items.length > 1).sort(byCountThenKey);
    duplicateContent = exactGroups.map((g) => ({ urls: g.items.map((m) => m.url), words: g.items[0].words, state: STATE.CONFIRMED }));
    findings.push(finding('site/duplicate-content', STATE.CONFIRMED,
      duplicateContent.length ? duplicateContent.length + ' group(s) of pages with identical content' : 'no two pages have identical content',
      { count: duplicateContent.length, items: duplicateContent.slice(0, MAX_ITEMS), truncated: truncated || undefined }));

    const shingleCache = new Map();
    const shinglesFor = (m) => {
      if (!shingleCache.has(m.index)) shingleCache.set(m.index, shinglesOfStems(m.stems, 3));
      return shingleCache.get(m.index);
    };
    const hashCache = new Map();
    const hashesFor = (m) => {
      if (!hashCache.has(m.index)) hashCache.set(m.index, hashList(shinglesFor(m)));
      return hashCache.get(m.index);
    };
    const nearT = typeof opts.nearThreshold === 'number' ? opts.nearThreshold : 0.75;
    const simT = typeof opts.similarThreshold === 'number' ? opts.similarThreshold : 0.45;
    const maxPairs = num(opts.maxPairs) || 200000;
    // Pairs are counted completely but only the strongest maxPairItems are kept: an inventory
    // where every page shares boilerplate can produce hundreds of thousands of pairs, and a
    // report has no use for all of them.
    const maxPairItems = num(opts.maxPairItems) || 200;
    let pairs = 0;
    let pairTruncated = false;
    let nearTotal = 0;
    let simTotal = 0;
    const near = [];
    const similar = [];
    for (let i = 0; i < pool.length && !pairTruncated; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        if (++pairs > maxPairs) { pairTruncated = true; break; }
        const a = pool[i];
        const b = pool[j];
        if (a.key === b.key) continue; // exact duplicates already reported
        const sa = shinglesFor(a);
        const sb = shinglesFor(b);
        if (!sa.size || !sb.size) continue;
        const bound = Math.min(sa.size, sb.size) / Math.max(sa.size, sb.size);
        if (bound < simT) continue; // Jaccard <= size ratio: cheap, exact prune
        // A pair can only reach simT when the shared shingles number at least
        // simT/(1+simT) * (|A|+|B|). Hash collisions can only inflate the count, so a short
        // count proves the pair is below the threshold and the exact Jaccard is not needed.
        const need = Math.ceil((simT / (1 + simT)) * (sa.size + sb.size));
        if (need > 0 && hashOverlap(hashesFor(a), hashesFor(b)) < need) continue;
        const sim = round3(jaccard(sa, sb));
        if (sim >= nearT) {
          nearTotal++;
          if (near.length < maxPairItems) near.push({ a: a.url, b: b.url, similarity: sim, state: STATE.HEURISTIC });
        } else if (sim >= simT) {
          simTotal++;
          if (similar.length < maxPairItems) similar.push({ a: a.url, b: b.url, similarity: sim, state: STATE.HEURISTIC });
        }
      }
    }
    const order = (x, y) => y.similarity - x.similarity || cmp(x.a, y.a) || cmp(x.b, y.b);
    nearContent = near.sort(order);
    similarContent = similar.sort(order);
    findings.push(finding('site/near-duplicate-content', STATE.HEURISTIC,
      nearTotal
        ? nearTotal + ' page pair(s) at or above ' + nearT + ' lexical similarity; 3-shingle Jaccard over stems, not semantics'
        : 'no page pair reached ' + nearT + ' lexical similarity',
      { count: nearTotal, items: nearContent.slice(0, MAX_ITEMS), truncated: (truncated || pairTruncated || nearTotal > near.length) || undefined }));
    findings.push(finding('site/similar-content', STATE.HEURISTIC,
      simTotal
        ? simTotal + ' page pair(s) between ' + simT + ' and ' + nearT + ' lexical similarity'
        : 'no page pair fell in the ' + simT + '..' + nearT + ' similarity band',
      { count: simTotal, items: similarContent.slice(0, MAX_ITEMS), truncated: (truncated || pairTruncated || simTotal > similar.length) || undefined }));
  }

  // ---- keyword cannibalization --------------------------------------------
  if (!enough) findings.push(notEnough('keyword-cannibalization'));
  else if (withContent.length < 2) {
    findings.push(finding('site/keyword-cannibalization', STATE.NOT_APPLICABLE,
      'cannibalization needs content on at least 2 pages; ' + withContent.length + ' page(s) supplied content', { count: 0, items: [] }));
  } else {
    const groups = groupBy(withContent, (m) => (m.topPhrase ? m.topPhrase.toLowerCase() : '')).filter((g) => g.items.length > 1);
    const pairs = [];
    for (const g of groups.sort(byCountThenKey)) {
      for (let i = 0; i < g.items.length; i++) {
        for (let j = i + 1; j < g.items.length; j++) {
          const a = g.items[i];
          const b = g.items[j];
          const shared = a.phrases.map((p) => p.phrase).filter((p) => b.phrases.some((q) => q.phrase === p));
          const [x, y] = cmp(a.url, b.url) <= 0 ? [a.url, b.url] : [b.url, a.url];
          pairs.push({
            a: x,
            b: y,
            shared,
            primary: g.key,
            reason: 'both pages repeat "' + g.key + '" as their strongest phrase',
            state: STATE.HEURISTIC,
          });
        }
      }
    }
    pairs.sort((p, q) => cmp(p.a, q.a) || cmp(p.b, q.b));
    findings.push(finding('site/keyword-cannibalization', STATE.HEURISTIC,
      pairs.length
        ? pairs.length + ' candidate pair(s) sharing a strongest phrase; a candidate is a hint to review, not proof of cannibalization'
        : 'no two pages share the same strongest phrase',
      { count: pairs.length, items: pairs.slice(0, MAX_ITEMS) }));
  }

  // ---- orphans and cornerstone hints --------------------------------------
  let orphans = [];
  let cornerstone = [];
  const linkPages = models.filter((m) => m.hasLinks);
  if (!enough) {
    findings.push(notEnough('orphan-pages'));
    findings.push(notEnough('cornerstone-hints'));
  } else if (!linkPages.length) {
    const why = 'internal links were supplied for 0 of ' + models.length + ' pages; without a link graph, inbound links cannot be counted';
    findings.push(finding('site/orphan-pages', STATE.NEEDS_SITE, why, { count: 0, items: [] }));
    findings.push(finding('site/cornerstone-hints', STATE.NEEDS_SITE, why.replace('inbound links', 'inbound links (cornerstone hints need the same graph)'), { count: 0, items: [] }));
  } else {
    const byKey = new Map(models.map((m) => [keyOfUrl(m.url, m.url), m]));
    const inbound = new Map();
    let edges = 0;
    for (const m of linkPages) {
      const from = keyOfUrl(m.url, m.url);
      for (const href of m.links) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^https?:/i.test(href)) continue;
        const to = keyOfUrl(href, m.url);
        if (to === from) continue;
        edges++;
        if (!inbound.has(to)) inbound.set(to, new Set());
        inbound.get(to).add(from);
      }
    }
    orphans = models
      .filter((m) => {
        const k = keyOfUrl(m.url, m.url);
        const set = inbound.get(k);
        if (!set) return true;
        for (const src of set) if (src !== k) return false;
        return true;
      })
      .map((m) => m.url)
      .sort(cmp);
    findings.push(finding('site/orphan-pages', STATE.CONFIRMED,
      orphans.length + ' page(s) with no inbound internal link from another supplied page'
        + ' (links coming from pages outside this inventory are not visible here)',
      { count: orphans.length, items: orphans.slice(0, MAX_ITEMS) }));

    const rows = models.map((m) => {
      const k = keyOfUrl(m.url, m.url);
      const set = inbound.get(k);
      const sources = set ? [...set].filter((s) => s !== k) : [];
      return { url: m.url, inbound: sources.length };
    }).filter((r) => r.inbound > 0);
    rows.sort((a, b) => b.inbound - a.inbound || cmp(a.url, b.url));
    cornerstone = rows.slice(0, 5).map((r) => ({ url: r.url, inbound: r.inbound, state: STATE.HEURISTIC }));
    findings.push(finding('site/cornerstone-hints', STATE.HEURISTIC,
      cornerstone.length
        ? 'most internally linked page(s): ' + cornerstone.map((c) => c.url + ' (' + c.inbound + ')').join(', ')
        : 'no supplied internal link points at another supplied page, so there is no cornerstone hint',
      { count: cornerstone.length, items: cornerstone, edges }));
  }

  // ---- document frequency -------------------------------------------------
  const df = new Map();
  for (const m of withContent) {
    const seen = new Set();
    for (const t of m.terms) {
      if (seen.has(t.stem)) continue;
      seen.add(t.stem);
      if (!df.has(t.stem)) df.set(t.stem, { term: t.term, stem: t.stem, df: 0 });
      df.get(t.stem).df++;
    }
  }
  const termDocumentFrequency = [...df.values()]
    .filter((r) => r.df > 1)
    .sort((a, b) => b.df - a.df || cmp(a.stem, b.stem))
    .slice(0, MAX_ITEMS);

  findings.push(finding('site/semantic-similarity', STATE.UNSUPPORTED,
    'semantic similarity (embeddings, NER, translation across languages) is not implemented; duplicate and similar content are lexical only'));

  return Object.assign(emptyResult, {
    state: enough ? STATE.CONFIRMED : STATE.NEEDS_SITE,
    pages: supplied.length,
    usablePages: models.length,
    ignoredEntries: invalid,
    linkEdges: linkPages.reduce((n, m) => n + m.links.length, 0),
    duplicateTitles: findings.find((f) => f.id === 'site/duplicate-titles').items || [],
    duplicateDescriptions: findings.find((f) => f.id === 'site/duplicate-descriptions').items || [],
    duplicateContent,
    nearDuplicateContent: nearContent,
    similarContent,
    cannibalization: (findings.find((f) => f.id === 'site/keyword-cannibalization').items) || [],
    orphans,
    cornerstone,
    termDocumentFrequency,
    findings,
  });
}

export default {
  STATE,
  STATES,
  LIMITS,
  detectLanguage,
  stripHtml,
  decodeEntities,
  normalizeWord,
  segmentParagraphs,
  segmentSentences,
  tokenize,
  stem,
  isStopWord,
  stopWords,
  extractTerms,
  extractPhrases,
  extractTopics,
  similarity,
  analyzeContent,
  analyzeSite,
};
