/**
 * Youst SEO — engine entry
 * Wraps the official Yoast SEO analysis package (yoastseo 3.7.0, GPL-3.0)
 * so it can run on static HTML pages, in the browser or in Node.
 */
const { Paper, SeoAssessor, ContentAssessor } = require('yoastseo');
const getResearcher = require('yoastseo/build/languageProcessing/getResearcher').default;
const scoreToRating = require('yoastseo/build/scoring/interpreters/scoreToRating').default;
const A = require('yoastseo/build/scoring/assessments');
const RelatedKeywordAssessor = require('yoastseo/build/scoring/assessors/relatedKeywordAssessor').default;
const wordComplexityResearch = require('yoastseo/build/languageProcessing/researches/wordComplexity').default;
const centerAlignedResearch = require('yoastseo/build/languageProcessing/researches/getLongCenterAlignedTexts').default;
const getWordComplexityConfig = require('yoastseo/build/helpers/getWordComplexityConfig').default;
const { patchHtml, readFields } = require('./patch.js');
const i18n = require('./i18n.js');
const ar = require('./ar.js');
const disablePerf = typeof process !== 'undefined' && process.env && process.env.YOUST_NO_PERF;
if (!disablePerf) require('./perf.js').install();

const ADMIN_FONT = '20px "Open Sans", "Segoe UI", Arial, sans-serif';
const LANGS_WITH_WORD_COMPLEXITY = ['en', 'de', 'es', 'fr'];

/* ---------------------------------------------------------------- helpers */

function stripToText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Yoast measures the SEO title in pixels (Paper.titleWidth), not in characters.
 * In a browser we measure exactly like the admin does; elsewhere we return null
 * and the caller must show "needs a browser" instead of inventing a verdict.
 */
function measureTitleWidth(text, font) {
  if (!text) return 0;
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.font = font || ADMIN_FONT;
    return Math.ceil(ctx.measureText(text).width);
  } catch (e) {
    return null;
  }
}

/** Exact copy of yoastseo's scoreToRating, plus the "no score" case. */
function rate(score, hasScore) {
  if (hasScore === false) return 'feedback';
  if (score === -1) return 'error';
  if (score === 0) return 'feedback';
  if (score <= 4) return 'bad';
  if (score <= 7) return 'ok';
  return 'good';
}

/**
 * Overall score from the scored checks only, with negative sentinel scores
 * (e.g. -50 overuse, -10000 missing title) clamped to 0 so one hard failure
 * cannot produce an absurd number. Documented deviation — see docs/limits.md.
 */
function aggregate(results) {
  const valid = results.filter((r) => r.hasScore !== false);
  if (!valid.length) return 0;
  const total = valid.reduce((sum, r) => sum + Math.min(Math.max(r.score, 0), 9), 0);
  return Math.round((total / (valid.length * 9)) * 100);
}

function pickMeta(html) {
  const get = (re) => { const m = String(html).match(re); return m ? m[1].trim() : ''; };
  return {
    title: get(/<title[^>]*>([\s\S]*?)<\/title>/i),
    description: get(/<meta\s+[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i) ||
                 get(/<meta\s+[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i),
    canonical: get(/<link\s+[^>]*rel=["']canonical["'][^>]*href=["']([^"']*)["']/i),
    robots: get(/<meta\s+[^>]*name=["']robots["'][^>]*content=["']([^"']*)["']/i),
    keywords: get(/<meta\s+[^>]*name=["']keywords["'][^>]*content=["']([^"']*)["']/i),
  };
}

function contentRoot(html) {
  const s = String(html);
  const body = s.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  let inner = body ? body[1] : s;
  inner = inner.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const main = inner.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  return main ? main[1] : inner;
}

/* ---------------------------------------------------------------- analyze */

/** Yoast Premium registers these researches before analysis; without them the checks vanish. */
function premiumResearcher(researcher, language, notes) {
  if (LANGS_WITH_WORD_COMPLEXITY.indexOf(language) !== -1) {
    try {
      const config = getWordComplexityConfig(language);
      if (config) {
        researcher.addConfig('wordComplexity', config);
        researcher.addResearch('wordComplexity', wordComplexityResearch);
      }
    } catch (e) { notes.push('wordComplexity: ' + e.message); }
  } else {
    notes.push('wordComplexity غير مدعوم في اللغة "' + language + '" (Yoast يوفّره لـ en/de/es/fr)');
  }
  try { researcher.addResearch('getLongCenterAlignedTexts', centerAlignedResearch); }
  catch (e) { notes.push('textAlignment: ' + e.message); }
  return researcher;
}

/**
 * @param {string} html  the full page HTML, or just the content HTML
 * @param {object} options keyphrase, synonyms, title, description, slug, permalink, locale, titleWidth
 * @param {object} mode    { premium:boolean }
 */
function analyze(html, options, mode) {
  const o = options || {};
  const m = mode || {};

  const fullPage = /<html[\s>]/i.test(String(html));
  const auto = fullPage ? pickMeta(html) : { title: '', description: '', canonical: '', robots: '' };
  const contentHtml = fullPage ? contentRoot(html) : String(html);

  const title = o.title != null ? o.title : auto.title;
  const description = o.description != null ? o.description : auto.description;
  const locale = o.locale || 'ar';
  const language = String(locale).split(/[-_]/)[0].toLowerCase();
  const permalink = o.permalink || '';
  // Yoast's slug check reads the path, not the whole URL: derive it when only a permalink is given.
  const slug = o.slug || (permalink ? permalink.replace(/^https?:\/\/[^/]+/i, '').replace(/[/?#].*$/, '').replace(/^\/|\/$/g, '') || permalink : '');
  const width = o.titleWidth != null ? o.titleWidth : measureTitleWidth(title);
  const h1 = (String(contentHtml).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
  const textTitle = o.textTitle != null ? o.textTitle : stripToText(h1 || title);

  const attributes = {
    keyword: o.keyword || '',
    synonyms: o.synonyms || '',
    title,
    textTitle,
    description,
    slug: slug || permalink,
    permalink,
    locale,
  };
  if (typeof width === 'number') attributes.titleWidth = width;

  const paper = new Paper(contentHtml, attributes);
  const Research = getResearcher(locale);
  const researcher = new Research(paper);

  const seo = new SeoAssessor(researcher);
  const content = new ContentAssessor(researcher);

  const notes = [];

  // Without a browser the SEO title cannot be measured in pixels. WordPress measures it;
  // dropping the check is honest, inventing pixels would fake a verdict.
  if (typeof width !== 'number') {
    seo.removeAssessment('titleWidth');
    notes.push('titleWidth غير مقاس في وضع الطرفية — الفحص مستبعد من النتيجة');
  }
  if (m.premium) {
    premiumResearcher(researcher, language, notes);
    try { seo.addAssessment('keyphraseDistribution', new A.seo.KeyphraseDistributionAssessment()); }
    catch (e) { notes.push('keyphraseDistribution: ' + e.message); }
    try { seo.addAssessment('textTitleAssessment', new A.seo.TextTitleAssessment()); }
    catch (e) { notes.push('textTitleAssessment: ' + e.message); }
    try { content.addAssessment('textAlignment', new A.readability.TextAlignmentAssessment()); }
    catch (e) { notes.push('textAlignment: ' + e.message); }
    try { content.addAssessment('wordComplexity', new A.readability.WordComplexityAssessment()); }
    catch (e) { notes.push('wordComplexity: ' + e.message); }
  }

  seo.assess(paper);
  content.assess(paper);

  const pack = (r) => ({
    id: r.getIdentifier(),
    score: r.getScore(),
    rating: rate(r.getScore(), r.hasScore ? r.hasScore() : true),
    hasScore: r.hasScore ? r.hasScore() : true,
    text: r.getText(),
  });

  const seoResults = seo.results.map(pack);
  const readabilityResults = content.results.map(pack);
  const plain = stripToText(contentHtml);

  // Arabic layer: Yoast compares the keyphrase as a raw substring, which fails on
  // hamza/taa-marbuta/yaa variants. These checks normalise both sides and are
  // reported separately so the Yoast verdicts stay untouched and comparable.
  const arabicResults = (m.arabic !== false && language === 'ar')
    ? ar.arabicChecks(contentHtml, { keyword: attributes.keyword, title, description })
    : [];

  // Premium: "Add related keyphrase" — a smaller assessor per extra keyphrase.
  const related = [];
  const relatedInput = Array.isArray(o.relatedKeyphrases) ? o.relatedKeyphrases : [];
  if (m.premium && m.related !== false && relatedInput.length) {
    for (const raw of relatedInput.slice(0, 5)) {
      const phrase = String(raw || '').trim();
      if (!phrase) continue;
      try {
        const relPaper = new Paper(contentHtml, Object.assign({}, attributes, { keyword: phrase, synonyms: '' }));
        const relResearcher = new Research(relPaper);
        premiumResearcher(relResearcher, language, []);
        const assessor = new RelatedKeywordAssessor(relResearcher);
        assessor.assess(relPaper);
        const results = assessor.results.map(pack);
        related.push({ keyword: phrase, results, score: aggregate(results), engineScore: assessor.calculateOverallScore() });
      } catch (e) {
        related.push({ keyword: phrase, error: e.message, results: [], score: 0 });
      }
    }
  }

  return {
    meta: { title, description, canonical: auto.canonical, robots: auto.robots, keywords: auto.keywords },
    content: { words: plain ? plain.split(/\s+/).filter(Boolean).length : 0, characters: plain.length },
    language,
    titleWidth: width,
    seo: seoResults,
    readability: readabilityResults,
    arabic: arabicResults,
    related,
    scores: {
      seo: aggregate(seoResults),
      readability: aggregate(readabilityResults),
      seoEngine: seo.calculateOverallScore(),
      readabilityEngine: content.calculateOverallScore(),
    },
    premium: {
      keyphraseDistribution: seoResults.some((r) => r.id === 'keyphraseDistribution'),
      textTitle: seoResults.some((r) => r.id === 'textTitleAssessment'),
      wordComplexity: readabilityResults.some((r) => r.id === 'wordComplexity'),
      textAlignment: readabilityResults.some((r) => r.id === 'textAlignment'),
      relatedKeyphrases: related.length,
    },
    notes,
  };
}

const api = {
  analyze, rate, aggregate, measureTitleWidth, stripToText, pickMeta, contentRoot, patchHtml, readFields,
  translateText: i18n.translateText, localize: i18n.localize, i18nCoverage: i18n.coverage, hintFor: i18n.hintFor,
  ar: { normalize: ar.normalize, countPhrase: ar.countPhrase, density: ar.density, arabicChecks: ar.arabicChecks, estimateWidthPx: ar.estimateWidthPx },
};

if (typeof window !== 'undefined') { window.Youst = api; window.YoustEngine = api; }
if (typeof module !== 'undefined' && module.exports) module.exports = api;
