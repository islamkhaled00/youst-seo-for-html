/**
 * UX-E2 — the analysis layer's copy: AR + EN strings, the assessment catalogue and the state
 * vocabulary. Loaded as a classic script by the editor (no bundler, no import), so it registers
 * `globalThis.YoustAnalysis.copy` and also exports through `module.exports` when a test wraps it.
 *
 * Three rules this file exists to keep:
 *   1. Every string a reader sees is here, in both languages. `recommend.js` is language-free: it
 *      returns keys and parameters, never prose, so a new language never means a code change.
 *   2. The catalogue states *why* an assessment exists. The engine's own sentence says what is
 *      wrong; the catalogue says why the reader should care — two different jobs.
 *   3. `unavailable` and `not_applicable` are states with their own label, never a zero.
 */
(function (global) {
  'use strict';

  /** Engine states, verbatim from `rust/rankmadar-keyphrase-distribution/src/content.rs`. */
  var STATE_KEYS = {
    good: 'stateGood',
    ok: 'stateOk',
    bad: 'stateBad',
    missing: 'stateMissing',
    overused: 'stateOverused',
    duplicate: 'stateDuplicate',
    needs_site: 'stateNeedsSite',
    not_applicable: 'stateNotApplicable',
    unsupported: 'stateUnsupported',
    unavailable: 'stateUnavailable',
    even: 'stateEven',
    uneven: 'stateUneven',
    concentrated: 'stateConcentrated',
  };

  /**
   * The groups, in render order. `tone` is the palette key the CSS and the tests read.
   * `collapsed` is the default: a collapsed group is one the reader did not ask for — good results
   * once there is something to fix, and the two groups that describe missing data rather than a
   * verdict.
   */
  var GROUPS = [
    { key: 'problems', tone: 'bad', labelKey: 'groupProblems', hintKey: 'groupProblemsHint', collapsed: false },
    { key: 'improvements', tone: 'ok', labelKey: 'groupImprovements', hintKey: 'groupImprovementsHint', collapsed: false },
    { key: 'good', tone: 'good', labelKey: 'groupGood', hintKey: 'groupGoodHint', collapsed: true },
    { key: 'not_applicable', tone: 'none', labelKey: 'groupNa', hintKey: 'groupNaHint', collapsed: true },
    { key: 'needs_info', tone: 'info', labelKey: 'groupNeedsInfo', hintKey: 'groupNeedsInfoHint', collapsed: true },
  ];

  /**
   * The assessment catalogue: category, display name, why it matters, and which deterministic fix
   * (if any) `recommend.js` knows how to compute for it.
   */
  var CATALOG = {
    title: { category: 'seo', nameKey: 'nameTitle', whyKey: 'whyTitle', fix: 'shorterTitle' },
    description: { category: 'seo', nameKey: 'nameDescription', whyKey: 'whyDescription', fix: 'descriptionDraft' },
    keyphraseDistribution: { category: 'seo', nameKey: 'nameDistribution', whyKey: 'whyDistribution', fix: 'distributionSections' },
    keyphrase: { category: 'seo', nameKey: 'nameKeyphrase', whyKey: 'whyKeyphrase', fix: 'keyphraseCoverage' },
    contentLength: { category: 'seo', nameKey: 'nameContentLength', whyKey: 'whyContentLength', fix: 'expandSections' },
    h1: { category: 'seo', nameKey: 'nameH1', whyKey: 'whyH1', fix: 'h1Draft' },
    emptyHeadings: { category: 'seo', nameKey: 'nameEmptyHeadings', whyKey: 'whyEmptyHeadings', fix: 'emptyHeadingLines' },
    images: { category: 'seo', nameKey: 'nameImages', whyKey: 'whyImages', fix: 'altInventory' },
    links: { category: 'seo', nameKey: 'nameLinks', whyKey: 'whyLinks', fix: 'linksFix' },
    siteWideChecks: { category: 'seo', nameKey: 'nameSiteWide', whyKey: 'whySiteWide', fix: 'siteWide' },
    readability: { category: 'readability', nameKey: 'nameReadability', whyKey: 'whyReadability', fix: 'sentenceSplits' },
  };

  /**
   * Deterministic within-group ordering. Not by score — a score is a number the engine chose, and
   * ordering by it would let one weight change reorder the list between two runs of the same page.
   * A state's own severity comes first, then this fixed catalogue order, then the id.
   */
  var STATE_SEVERITY = {
    missing: 0,
    bad: 1,
    overused: 2,
    duplicate: 3,
    uneven: 0,
    ok: 1,
    concentrated: 2,
    good: 0,
    even: 1,
    needs_site: 0,
    unsupported: 1,
    unavailable: 2,
    not_applicable: 0,
  };
  var ID_ORDER = ['title', 'description', 'keyphraseDistribution', 'keyphrase', 'contentLength', 'h1', 'emptyHeadings', 'images', 'links', 'siteWideChecks', 'readability'];

  /** Units the engine prints in `detail`, and how each reads in each language. */
  var UNITS = {
    chars: 'uChars', px: 'uPx', words: 'uWords', paragraphs: 'uParagraphs', h1: 'uH1', headings: 'uHeadings',
    images: 'uImages', empty: 'uEmpty', duplicate: 'uDuplicate', links: 'uLinks', internal: 'uInternal',
    external: 'uExternal', vague: 'uVague', sentences: 'uSentences', long: 'uLong', 'repeated openings': 'uRepeated',
    transitions: 'uTransitions', regions: 'uRegions', hits: 'uHits', density: 'uDensity', wordsNoun: 'uWordsNoun',
  };

  var STRINGS = {
    en: {
      title: 'Analysis',
      subtitle: 'Problems first, good results folded away. Every suggestion is computed here from this page.',
      groups: 'Findings',
      groupProblems: 'Problems', groupProblemsHint: 'a real defect in this page',
      groupImprovements: 'Improvements', groupImprovementsHint: 'works, but leaves something on the table',
      groupGood: 'Good results', groupGoodHint: 'nothing to do',
      groupNa: 'Not applicable', groupNaHint: 'this page has nothing for the check to measure',
      groupNeedsInfo: 'Needs more information', groupNeedsInfoHint: 'the check needs the site, not this page',
      scopeSeo: 'SEO', scopeReadability: 'Readability',
      scopeSeoHint: 'content, metadata, structure, images and links',
      scopeReadabilityHint: 'sentence length and variety, scored separately from SEO',
      scoreSeo: 'SEO score', scoreReadability: 'Readability score',
      scoreUnavailable: 'No score', scoreBy: 'scored by {source}',
      scoreNotCounted: 'not counted in the score',
      noAnalysis: 'No analysis yet — add a keyphrase and content, then analyze.',
      noFindings: 'Nothing in this group.',
      findingCount: '{n} finding', findingCountPlural: '{n} findings',
      expand: 'Show', collapse: 'Hide',
      stateGood: 'Good', stateOk: 'Improvement', stateBad: 'Problem', stateMissing: 'Missing',
      stateOverused: 'Overused', stateDuplicate: 'Duplicate', stateNeedsSite: 'Needs the site',
      stateNotApplicable: 'Not applicable', stateUnsupported: 'Not supported',
      stateUnavailable: 'Unavailable', stateEven: 'Even', stateUneven: 'Uneven', stateConcentrated: 'Concentrated',
      why: 'Why it matters', detected: 'Detected by the engine', detectedNone: 'The engine gave no measured value for this result.',
      location: 'Page location', locationNone: 'No single place on the page: this check needs the site inventory.',
      fix: 'Suggested fix', fixNone: 'No local fix', details: 'Details',
      previewChange: 'Preview change', applyChange: 'Apply to draft', jumpTo: 'Jump to location',
      reanalyze: 'Re-analyze', save: 'Save',
      previewing: 'Preview — nothing has changed yet.', applied: 'Applied to the draft. Nothing is published: re-analyze, then save.',
      appliedThen: 'Applied to {field}. Re-analyze to see it scored, then save.',
      rowTitle: 'SEO title', rowDescription: 'Meta description', rowSlug: 'Slug',
      fieldLabel: 'field', contentLabel: 'content',
      locTitle: 'the SEO title field', locDescription: 'the meta description field', locSlug: 'the slug field',
      locContent: 'the content, line {line}, paragraph {paragraph}', locContentPlain: 'the content, paragraph {paragraph}',
      locImage: 'image {n} of this page', locLink: 'link {n}', locHeading: 'the heading “{heading}” (line {line})',
      noJump: 'Nothing to jump to.',
      sourceEngine: 'source',
      staleDropped: 'A late response was dropped: the page changed after the request that produced it.',
      staleKept: 'Kept the newest analysis.',
      appliesTo: 'This fix changes: {what}',
      producedBy: 'Computed locally from this page’s own text. No model was consulted.',
      nameTitle: 'SEO title', whyTitle: 'The title is the first line of the search result and the label on a browser tab. If it is truncated or does not carry the phrase, the result competes with every other result for the same click.',
      nameDescription: 'Meta description', whyDescription: 'The description is the summary under the title. It does not decide the ranking, but it decides whether a reader believes the page answers the query.',
      nameDistribution: 'Keyphrase distribution', whyDistribution: 'A page that mentions its keyphrase in one paragraph and nowhere else reads as if it is about something else — to a reader, and to a search engine that sees the same text.',
      nameKeyphrase: 'Keyphrase: {phrase}', whyKeyphrase: 'Where the phrase appears decides what the page is understood to be about: title, description, introduction, headings, slug, image alt.',
      nameContentLength: 'Content length', whyContentLength: 'A short page rarely answers a specific query; the engine cannot assess what is not written.',
      nameH1: 'H1 heading', whyH1: 'One H1 names the topic of the page. None leaves the reader guessing; two compete with each other.',
      nameEmptyHeadings: 'Empty headings', whyEmptyHeadings: 'An empty heading is a hole in the outline: it promises a section and delivers nothing.',
      nameImages: 'Image alt text', whyImages: 'Alt text is what a screen reader says, what shows when the image fails, and what image search indexes.',
      nameLinks: 'Links', whyLinks: 'Internal links move a reader (and a crawler) to the next page. An anchor that says “click here” describes nothing.',
      nameSiteWide: 'Site-wide checks', whySiteWide: 'Duplicate titles, broken links and orphans are properties of the whole site, not of one page. They are reported, never guessed from this page alone.',
      nameReadability: 'Readability', whyReadability: 'Long sentences and sentences that all start the same way make a page harder to read, which costs the reader’s attention.',
      uChars: 'characters', uPx: 'px (estimated width)', uWords: 'words', uParagraphs: 'paragraphs', uH1: 'H1 headings',
      uHeadings: 'headings', uImages: 'images', uEmpty: 'with empty alt', uDuplicate: 'duplicate alt', uLinks: 'links',
      uInternal: 'internal', uExternal: 'external', uVague: 'vague anchors', uSentences: 'sentences', uLong: 'long sentences',
      uRepeated: 'repeated openings', uTransitions: 'transitions', uRegions: 'regions with the keyphrase', uHits: 'occurrences',
      uDensity: 'density %', uWordsNoun: 'words', uComplex: '% long words',
      uKp: 'keyphrase', uAvgWords: 'average words per sentence', placeHeadings: 'headings',
      present: 'present', absent: 'absent',
      fixShorterTitle: 'Shorten the title', fixTitleDraft: 'Draft a title from the page',
      fixDescriptionDraft: 'Draft a description from the page’s own text',
      fixDistributionSections: 'Name the sections that lack the keyphrase',
      fixKeyphraseCoverage: 'Name where the phrase is missing',
      fixParagraphBreaks: 'Suggest break points for the long paragraphs',
      fixSentenceSplits: 'Suggest where to split the long sentences',
      fixAltInventory: 'Point at the images with empty alt text',
      fixInternalLinks: 'Link to real pages from the site inventory',
      fixH1Draft: 'Use the page’s own words as the H1', fixDemoteH1: 'Name the extra H1s',
      fixExpandSections: 'Name what to expand', fixEmptyHeadingLines: 'Name the empty heading lines',
      fixVagueAnchors: 'Name the vague anchors',
      fixSiteWide: 'Run the checks that need the site',
      noSitePages: 'The page list for this site was not supplied, so no real internal link can be suggested.',
      noLinkInventory: 'This response carried no link inventory: the engine counted {vague} vague and {empty} empty anchors but not their text.',
      noAltInventory: 'This response carried no image inventory, so the specific images cannot be named.',
      noContent: 'The page has no text to derive a value from.',
      noPhrase: 'No keyphrase was supplied, so this page cannot be checked against one.',
      alreadyShort: 'The title already fits inside the result width.',
      nothingToCut: 'Every word of the title carries meaning; shorten it by rewriting, not by cutting.',
      nothingToChange: 'Nothing to change here.',
      keepsKeyphrase: 'Keeps the keyphrase: it appears in the shortened title.',
      droppedPhrase: 'The keyphrase is not in the original title, so a shorter title cannot add it.',
      sourceText: 'Only words already in this page were used.',
      truncated: 'Cut at a word boundary to fit the result width.',
      sectionsLack: 'Sections without the keyphrase: {sections}.',
      sectionsNone: 'Every section already carries the keyphrase; the imbalance is in the length, not the coverage.',
      regionsLack: 'The engine counted the phrase in {hit} of {total} regions; locally, these sections have none: {sections}.',
      busySection: 'Most mentions sit in “{section}” ({n}).',
      paragraphsLong: 'Long paragraphs: {paragraphs}.',
      breakAfter: 'Break paragraph {paragraph} after “{sentence}”.',
      breakAtClause: 'Paragraph {paragraph} is a single sentence: break it at “{clause}”.',
      noLongParagraphs: 'No paragraph is long enough to need a break.',
      sentencesLong: 'Longest sentences: {n}.',
      splitAfter: 'Sentence {i} ({words} words) ends at “{tail}”; split it there.',
      h1Missing: 'The page has no H1. The title reads: “{title}”.',
      h1Multiple: 'H1s present: {n}. Keep one and demote the rest.',
      h1Lines: 'H1 lines: {lines}.',
      expandNeeded: '{need} more words to reach the engine’s 150-word floor. Sections that can carry them: {sections}.',
      emptyLines: 'Empty heading lines: {lines}.',
      altEmptyList: 'Images with no alt text: {images}.',
      altFields: 'Select the image, then write what it shows — the suggested text is not invented here.',
      linkCandidates: 'Pages in this site’s inventory that match the page topic: {pages}.',
      linkNone: 'No page in the inventory matches this page’s topic closely enough to suggest a link.',
      linkMeta: '{url} — {title}',
      noLongSentences: 'No sentence is longer than the engine’s limit of {max} words.',
      missingSlot: 'No keyphrase in {slot}.',
      keyphraseMissing: 'The phrase “{phrase}” is missing from {n} of the six placements the engine checks.',
      vagueList: 'Anchors that describe nothing: {anchors}.',
      noSiteInventory: 'This check needs the whole site’s page inventory, which this response did not carry.',
      factBefore: 'before: {chars} characters · {px} px',
      factAfter: 'after: {chars} characters · {px} px',
      factRegions: 'regions with the phrase: {hit}/{total}',
      factHits: 'occurrences: {n}',
      factDensity: 'density: {n}%',
      factSentencesUsed: 'sentences taken from the page: {used}',
      factSentencesOver: 'sentences over the limit: {n}',
      factLongest: 'longest sentences quoted: {n}',
      factWords: 'words now: {n}',
      factImages: 'images on the page: {n}',
      factEmptyAlt: 'with no alt text: {n}',
      factLongParagraphs: 'long paragraphs: {n}',
      contexts: 'contexts',
    },
    ar: {
      title: 'التحليل',
      subtitle: 'المشكلات أولًا، والنتائج الجيدة مطويّة. كل اقتراح محسوب من هذه الصفحة نفسها.',
      groups: 'النتائج',
      groupProblems: 'مشكلات', groupProblemsHint: 'خلل فعلي في هذه الصفحة',
      groupImprovements: 'تحسينات', groupImprovementsHint: 'يعمل، لكنه يترك شيئًا على الطاولة',
      groupGood: 'نتائج جيدة', groupGoodHint: 'لا شيء مطلوب',
      groupNa: 'لا ينطبق', groupNaHint: 'لا يوجد في الصفحة ما يقيسه هذا الفحص',
      groupNeedsInfo: 'يحتاج معلومات إضافية', groupNeedsInfoHint: 'الفحص يحتاج الموقع لا الصفحة',
      scopeSeo: 'SEO', scopeReadability: 'سهولة القراءة',
      scopeSeoHint: 'المحتوى والبيانات الوصفية والبنية والصور والروابط',
      scopeReadabilityHint: 'طول الجمل وتنوّعها، وتُقاس منفصلة عن SEO',
      scoreSeo: 'درجة SEO', scoreReadability: 'درجة سهولة القراءة',
      scoreUnavailable: 'بلا درجة', scoreBy: 'محسوبة بواسطة {source}',
      scoreNotCounted: 'لا تُحتسب في الدرجة',
      noAnalysis: 'لا تحليل بعد — أضف عبارة مفتاحية ومحتوى ثم حلّل.',
      noFindings: 'لا شيء في هذه المجموعة.',
      findingCount: 'نتيجة واحدة', findingCountPlural: '{n} نتيجة',
      expand: 'إظهار', collapse: 'طيّ',
      stateGood: 'جيد', stateOk: 'قابل للتحسين', stateBad: 'مشكلة', stateMissing: 'مفقود',
      stateOverused: 'مفرط', stateDuplicate: 'مكرّر', stateNeedsSite: 'يحتاج الموقع',
      stateNotApplicable: 'لا ينطبق', stateUnsupported: 'غير مدعوم',
      stateUnavailable: 'غير متاح', stateEven: 'متوازن', stateUneven: 'غير متوازن', stateConcentrated: 'متمركز',
      why: 'لماذا يهم', detected: 'ما قاسه المحرك', detectedNone: 'لم يعطِ المحرك قيمة مقيسة لهذه النتيجة.',
      location: 'موضع الصفحة', locationNone: 'لا موضع واحد في الصفحة: هذا الفحص يحتاج جرد الموقع.',
      fix: 'الإصلاح المقترح', fixNone: 'لا إصلاح محلي', details: 'التفاصيل',
      previewChange: 'معاينة التغيير', applyChange: 'تطبيق على المسودة', jumpTo: 'الانتقال إلى الموضع',
      reanalyze: 'إعادة التحليل', save: 'حفظ',
      previewing: 'معاينة — لم يتغيّر شيء بعد.', applied: 'تم التطبيق على المسودة. لم يُنشر شيء: أعد التحليل ثم احفظ.',
      appliedThen: 'طُبِّق على {field}. أعد التحليل لترى الدرجة، ثم احفظ.',
      rowTitle: 'عنوان SEO', rowDescription: 'وصف الميتا', rowSlug: 'الرابط المختصر',
      fieldLabel: 'الحقل', contentLabel: 'المحتوى',
      locTitle: 'حقل عنوان SEO', locDescription: 'حقل وصف الميتا', locSlug: 'حقل الرابط المختصر',
      locContent: 'المحتوى، السطر {line}، الفقرة {paragraph}', locContentPlain: 'المحتوى، الفقرة {paragraph}',
      locImage: 'الصورة {n} في هذه الصفحة', locLink: 'الرابط {n}', locHeading: 'العنوان «{heading}» (السطر {line})',
      noJump: 'لا شيء للانتقال إليه.',
      sourceEngine: 'المصدر',
      staleDropped: 'أُسقط ردّ متأخر: تغيّرت الصفحة بعد الطلب الذي أنتجه.',
      staleKept: 'أُبقيت أحدث نتيجة تحليل.',
      appliesTo: 'هذا الإصلاح يغيّر: {what}',
      producedBy: 'محسوب محليًا من نص هذه الصفحة. لم يُستخدم أي نموذج.',
      nameTitle: 'عنوان SEO', whyTitle: 'العنوان هو أول سطر في نتيجة البحث واسم التبويب. إن اقتُطع أو خلا من العبارة، ينافس النتيجة كل نتيجة أخرى على النقرة نفسها.',
      nameDescription: 'وصف الميتا', whyDescription: 'الوصف هو الملخّص تحت العنوان. لا يحدد الترتيب، لكنه يحدد هل يثق القارئ أن الصفحة تجيب عن سؤاله.',
      nameDistribution: 'توزيع العبارة', whyDistribution: 'صفحة تذكر عبارتها في فقرة واحدة ولا تذكرها بعدها تُقرأ كأنها عن شيء آخر — للقارئ وللمحرك الذي يرى النص نفسه.',
      nameKeyphrase: 'العبارة المفتاحية: {phrase}', whyKeyphrase: 'مواضع ظهور العبارة تحدد ما تُفهم الصفحة أنه موضوعها: العنوان، الوصف، المقدمة، العناوين، الرابط، النص البديل.',
      nameContentLength: 'طول المحتوى', whyContentLength: 'الصفحة القصيرة نادرًا ما تجيب عن سؤال محدد؛ والمحرك لا يستطيع تقييم ما لم يُكتب.',
      nameH1: 'عنوان H1', whyH1: 'عنوان H1 واحد يسمّي موضوع الصفحة. غيابه يترك القارئ يخمّن، ووجود اثنين يجعلهما يتنافسان.',
      nameEmptyHeadings: 'عناوين فارغة', whyEmptyHeadings: 'العنوان الفارغ ثقب في المخطط: يوعد بقسم ولا يقدّم شيئًا.',
      nameImages: 'النص البديل للصور', whyImages: 'النص البديل هو ما يقوله قارئ الشاشة، وما يظهر عند فشل الصورة، وماتفهرسه صور البحث.',
      nameLinks: 'الروابط', whyLinks: 'الروابط الداخلية تنقل القارئ (والزاحف) إلى الصفحة التالية. ونص مثل «اضغط هنا» لا يصف شيئًا.',
      nameSiteWide: 'فحوص على مستوى الموقع', whySiteWide: 'العناوين المكرّرة والروابط المكسورة والصفحات اليتيمة خصائص للموقع كله لا لصفحة واحدة. تُبلَّغ ولا تُخمَّن من صفحة واحدة.',
      nameReadability: 'سهولة القراءة', whyReadability: 'الجمل الطويلة والجمل التي تبدأ بالكلمة نفسها تجعل الصفحة أصعب قراءة، وهذا يكلّف انتباه القارئ.',
      uChars: 'حرفًا', uPx: 'بكسل (عرض مقدّر)', uWords: 'كلمة', uParagraphs: 'فقرة', uH1: 'عنوان H1',
      uHeadings: 'عنوانًا', uImages: 'صورة', uEmpty: 'بلا نص بديل', uDuplicate: 'نص بديل مكرّر', uLinks: 'رابطًا',
      uInternal: 'داخلي', uExternal: 'خارجي', uVague: 'نص غامض', uSentences: 'جملة', uLong: 'جملة طويلة',
      uRepeated: 'بداية مكرّرة', uTransitions: 'رابط لغوي', uRegions: 'منطقة تحمل العبارة', uHits: 'تكرار',
      uDensity: 'الكثافة ٪', uWordsNoun: 'كلمة', uComplex: '٪ كلمات طويلة',
      uKp: 'العبارة', uAvgWords: 'متوسط الكلمات في الجملة', placeHeadings: 'العناوين',
      present: 'موجودة', absent: 'غائبة',
      fixShorterTitle: 'اختصار العنوان', fixTitleDraft: 'صياغة عنوان من الصفحة',
      fixDescriptionDraft: 'صياغة وصف من نص الصفحة نفسه',
      fixDistributionSections: 'تحديد الأقسام التي تفتقر إلى العبارة',
      fixKeyphraseCoverage: 'تحديد أين تغيب العبارة',
      fixParagraphBreaks: 'اقتراح مواضع تقسيم الفقرات الطويلة',
      fixSentenceSplits: 'اقتراح مواضع تقسيم الجمل الطويلة',
      fixAltInventory: 'تحديد الصور التي بلا نص بديل',
      fixInternalLinks: 'ربط بصفحات حقيقية من جرد الموقع',
      fixH1Draft: 'استخدام كلمات الصفحة نفسها كعنوان H1', fixDemoteH1: 'تحديد عناوين H1 الزائدة',
      fixExpandSections: 'تحديد ما يمكن توسيعه', fixEmptyHeadingLines: 'تحديد أسطر العناوين الفارغة',
      fixVagueAnchors: 'تحديد النصوص الغامضة',
      fixSiteWide: 'تشغيل الفحوص التي تحتاج الموقع',
      noSitePages: 'لم يُمرَّر جرد صفحات الموقع، فلا يمكن اقتراح رابط داخلي حقيقي.',
      noLinkInventory: 'هذا الرد لا يحمل جرد الروابط: أحصى المحرك {vague} نصًا غامضًا و{empty} رابطًا بلا نص، لكن ليس نصوصها.',
      noAltInventory: 'هذا الرد لا يحمل جرد الصور، فلا يمكن تسمية الصور المعنية.',
      noContent: 'لا يوجد نص في الصفحة لاستخراج قيمة منه.',
      noPhrase: 'لم تُمرَّر عبارة مفتاحية، فلا يمكن فحص الصفحة مقابل واحدة.',
      alreadyShort: 'العنوان يتّسع أصلًا داخل عرض النتيجة.',
      nothingToCut: 'كل كلمة في العنوان تحمل معنى؛ اختصره بإعادة الصياغة لا بالقطع.',
      nothingToChange: 'لا شيء لتغييره هنا.',
      keepsKeyphrase: 'يحتفظ بالعبارة: تظهر في العنوان المختصر.',
      droppedPhrase: 'العبارة غير موجودة في العنوان الأصلي، فلا يمكن لعنوان أقصر أن يضيفها.',
      sourceText: 'استُخدمت كلمات موجودة في هذه الصفحة فقط.',
      truncated: 'قُطع عند حدّ كلمة ليتّسع داخل عرض النتيجة.',
      sectionsLack: 'أقسام بلا العبارة: {sections}.',
      sectionsNone: 'كل الأقسام تحمل العبارة أصلًا؛ الاختلال في الطول لا في التغطية.',
      regionsLack: 'أحصى المحرك العبارة في {hit} من {total} منطقة؛ ومحليًا هذه الأقسام بلا ذكر: {sections}.',
      busySection: 'أكثر الذكر في «{section}» ({n}).',
      paragraphsLong: 'فقرات طويلة: {paragraphs}.',
      breakAfter: 'اقسم الفقرة {paragraph} بعد «{sentence}».',
      breakAtClause: 'الفقرة {paragraph} جملة واحدة: اقسِمها عند «{clause}».',
      noLongParagraphs: 'لا فقرة طويلة بما يحتاج تقسيمًا.',
      sentencesLong: 'أطول الجمل: {n}.',
      splitAfter: 'الجملة {i} ({words} كلمة) تنتهي عند «{tail}»؛ اقسِمها هناك.',
      h1Missing: 'لا يوجد H1 في الصفحة. العنوان الحالي: «{title}».',
      h1Multiple: 'عدد عناوين H1: {n}. أبقِ واحدًا وخفّض الباقي.',
      h1Lines: 'أسطر H1: {lines}.',
      expandNeeded: 'تحتاج {need} كلمة للوصول إلى حد المحرك (150 كلمة). أقسام يمكن أن تحملها: {sections}.',
      emptyLines: 'أسطر العناوين الفارغة: {lines}.',
      altEmptyList: 'صور بلا نص بديل: {images}.',
      altFields: 'اختر الصورة ثم اكتب ما تُظهره — النص المقترح لا يُختلق هنا.',
      linkCandidates: 'صفحات في جرد الموقع تطابق موضوع الصفحة: {pages}.',
      linkNone: 'لا صفحة في الجرد تطابق موضوع هذه الصفحة بما يكفي لاقتراح رابط.',
      linkMeta: '{url} — {title}',
      noLongSentences: 'لا جملة أطول من حد المحرك ({max} كلمة).',
      missingSlot: 'لا عبارة في {slot}.',
      keyphraseMissing: 'العبارة «{phrase}» غائبة من {n} من المواضع الستة التي يفحصها المحرك.',
      vagueList: 'نصوص لا تصف شيئًا: {anchors}.',
      noSiteInventory: 'هذا الفحص يحتاج جرد صفحات الموقع كله، وهو غير موجود في هذا الرد.',
      factBefore: 'قبل: {chars} حرفًا · {px} بكسل',
      factAfter: 'بعد: {chars} حرفًا · {px} بكسل',
      factRegions: 'مناطق تحمل العبارة: {hit}/{total}',
      factHits: 'التكرار: {n}',
      factDensity: 'الكثافة: {n}٪',
      factSentencesUsed: 'جمل مأخوذة من الصفحة: {used}',
      factSentencesOver: 'جمل فوق الحد: {n}',
      factLongest: 'أطول الجمل المقتسبة: {n}',
      factWords: 'الكلمات الآن: {n}',
      factImages: 'صور في الصفحة: {n}',
      factEmptyAlt: 'بلا نص بديل: {n}',
      factLongParagraphs: 'فقرات طويلة: {n}',
      contexts: 'سياقات',
    },
  };

  /** Fill `{name}` placeholders. Missing variables are left visible rather than silently blanked. */
  function fill(text, vars) {
    if (!vars) return text;
    return String(text).replace(/\{(\w+)\}/g, function (all, key) {
      return vars[key] == null ? all : String(vars[key]);
    });
  }

  function copy(lang, key, vars) {
    var table = STRINGS[lang === 'ar' ? 'ar' : 'en'];
    var raw = table[key];
    if (raw == null) raw = STRINGS.en[key];
    if (raw == null) return key;
    return fill(raw, vars);
  }

  function plural(lang, n, oneKey, manyKey) {
    var key = n === 1 ? oneKey : manyKey;
    return copy(lang, key, { n: n });
  }

  var api = {
    LANGUAGES: ['ar', 'en'],
    STRINGS: STRINGS,
    GROUPS: GROUPS,
    CATALOG: CATALOG,
    UNITS: UNITS,
    STATE_KEYS: STATE_KEYS,
    STATE_SEVERITY: STATE_SEVERITY,
    ID_ORDER: ID_ORDER,
    copy: copy,
    fill: fill,
    plural: plural,
    stateLabel: function (lang, state) { return copy(lang, STATE_KEYS[state] || 'stateUnavailable'); },
    catalog: function (baseId) { return CATALOG[baseId] || null; },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) (global.YoustAnalysis = global.YoustAnalysis || {}).copy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
