/**
 * Localisation layer for assessment texts.
 *
 * The engine keeps emitting Yoast's official English. This module renders the same verdicts in
 * Arabic from engine/i18n/ar.js (a tool glossary, declared as such) and never invents a verdict:
 * if a message has no rule, the English text is returned unchanged so the reader still sees the
 * real check result.
 */
const ar = require('./i18n/ar.js');

const DICTS = { ar };

const ANCHOR = /^(<a\s[^>]*>)([\s\S]*?)(<\/a>)(:\s*)([\s\S]*)$/;

function applyRules(message, dict) {
  for (const [re, replacement] of dict.rules) {
    if (re.test(message)) return message.replace(re, replacement);
  }
  return null;
}

function translateCta(inner, dict) {
  if (dict.labels[inner]) return dict.labels[inner];
  if (dict.cta && dict.cta[inner]) return dict.cta[inner];
  const ruled = applyRules(inner, dict);
  return ruled === null ? inner : ruled;
}

/** Translates every anchor text inside a message, keeping href/target intact. */
function translateAnchors(html, dict) {
  return String(html).replace(/(<a\s[^>]*>)([\s\S]*?)(<\/a>)/g, (all, open, inner, close) => open + translateCta(inner, dict) + close);
}

function translateText(text, lang) {
  if (!text || !lang || lang === 'en') return text;
  const dict = DICTS[lang];
  if (!dict) return text;

  const m = String(text).match(ANCHOR);
  if (!m) {
    const only = applyRules(String(text), dict);
    return translateAnchors(only === null ? text : only, dict);
  }

  const label = dict.labels[m[2]] || m[2];
  const message = applyRules(m[5], dict);
  return m[1] + label + m[3] + m[4] + translateAnchors(message === null ? m[5] : message, dict);
}

/** Translates the texts of one analyze() payload in place-safe fashion. */
function localize(result, lang) {
  if (!result || !lang || lang === 'en') return result;
  const map = (r) => Object.assign({}, r, { text: translateText(r.text, lang), textEn: r.text });
  return Object.assign({}, result, {
    seo: (result.seo || []).map(map),
    readability: (result.readability || []).map(map),
    related: (result.related || []).map((rel) => Object.assign({}, rel, {
      results: (rel.results || []).map(map),
    })),
    language: lang,
    textSource: DICTS[lang] ? DICTS[lang].source : 'engine',
  });
}

/** True when every message in the payload renders without leftover English (used by tests). */
function coverage(texts, lang) {
  const missed = [];
  const allowed = /^(SEO|H\d|nofollow|follow|index|noindex|URL|URLs|JSON-LD|HTML|CSS|Yoast|yoa|st|https?)$/i;
  for (const t of texts) {
    if (!t) continue;
    const arabic = translateText(t, lang || 'ar');
    // quoted fragments («Image of», file names, URLs) are literal examples, not untranslated text
    const plain = String(arabic).replace(/«[^»]*»/g, ' ').replace(/<[^>]+>/g, ' ');
    const latin = (plain.match(/[A-Za-z]{3,}/g) || []).filter((w) => !allowed.test(w));
    if (latin.length) missed.push(t);
  }
  return missed;
}

/** Short Arabic "how to fix" advice for a check id (empty string when unknown). */
function hintFor(id, lang) {
  const dict = DICTS[lang || 'ar'];
  if (!dict || !dict.hints) return '';
  return dict.hints[id] || '';
}

module.exports = { translateText, localize, coverage, hintFor, DICTS };
